import { aggiungiGiorni, giorniTra, intervallo, lunediDi, spostaMese, giorniDelMese } from '../shared/date.ts';
import { calcolaGiorno, controlliMese, settimaneDi, totalizza } from '../shared/ore.ts';
import { TIPI_ASSENZA, type Assenza, type LuogoPranzo, type Mensile, type MensileUtente, type Movimento, type Riga, type Saldo, type Settimana, type UtenteBreve, type VoceOre } from '../shared/tipi.ts';
import { Errore, type Servizi, type UtenteCorrente } from './contesto.ts';
import type { Valore } from './db.ts';

interface RigaUtente extends UtenteBreve { matricola: string; orario: string | null; data_assunzione: string | null; data_cessazione: string | null; saldo_dal: string }

export class Mensili {
  constructor(private s: Servizi) {}
  private get db() { return this.s.db; }

  /** Voci che contano davvero: quelle senza bollettino e quelle di bollettini confermati. */
  voci(dal: string, al: string, utente?: number): VoceOre[] {
    const p: Valore[] = [dal, al];
    if (utente) p.push(utente);
    return this.db.all(`SELECT v.* FROM voci_ore v LEFT JOIN bollettini b ON b.id = v.bollettino_id
      WHERE v.data BETWEEN ? AND ? AND (v.bollettino_id IS NULL OR b.stato IN ('registrato','approvato')) ${utente ? 'AND v.utente_id = ?' : ''} ORDER BY v.data, v.inizio, v.id`, ...p);
  }

  /** Un pranzo per persona e per giorno, anche con più bollettini nello stesso giorno. */
  segnaPranzo(utente: number, data: string, dove: LuogoPranzo | null, pagatoDa = '') {
    if (dove) this.db.run('INSERT INTO pranzi (utente_id, data, dove, pagato_da) VALUES (?,?,?,?) ON CONFLICT(utente_id, data) DO UPDATE SET dove = excluded.dove, pagato_da = excluded.pagato_da', utente, data, dove, dove === 'ristorante' ? pagatoDa : '');
    else this.db.run('DELETE FROM pranzi WHERE utente_id = ? AND data = ?', utente, data);
  }

  pranzo(utente: number, data: string): { dove: LuogoPranzo | null; pagato_da: string } {
    return this.db.get<{ dove: LuogoPranzo; pagato_da: string }>('SELECT dove, pagato_da FROM pranzi WHERE utente_id = ? AND data = ?', utente, data) ?? { dove: null, pagato_da: '' };
  }

  /** Giorni dal–al, e le settimane che finiscono in quel periodo (anche se iniziano prima). */
  calcola(dal: string, al: string, utente?: number): MensileUtente[] {
    const inizio = lunediDi(dal), giorni = intervallo(inizio, al);
    const imp = this.s.impostazioni(), oggi = this.s.oggi();
    const voci = Map.groupBy(this.voci(aggiungiGiorni(inizio, -1), aggiungiGiorni(al, 1), utente), (v) => v.utente_id);
    const assenze = Map.groupBy(this.db.all<Assenza>("SELECT * FROM assenze WHERE stato = 'approvata' AND al >= ? AND dal <= ?", inizio, al), (a) => a.utente_id);
    const picchetto = Map.groupBy(this.db.all<{ utente_id: number; dal: string; al: string }>('SELECT * FROM picchetto WHERE al >= ? AND dal <= ?', inizio, al), (r) => r.utente_id);
    const pranzi = new Map(this.db.all<{ utente_id: number; data: string; dove: LuogoPranzo; pagato_da: string }>('SELECT * FROM pranzi WHERE data BETWEEN ? AND ?', inizio, al).map((x) => [`${x.utente_id} ${x.data}`, x]));
    const attesa = this.db.all<{ creato_da: number; data: string }>("SELECT creato_da, coalesce(data, substr(creato_il,1,10)) AS data FROM bollettini WHERE stato IN ('in_lettura','da_completare')");
    const utenti = this.db.all<RigaUtente>(`SELECT id, nome, cognome, colore, ruolo, attivo, matricola, orario, data_assunzione, data_cessazione, saldo_dal FROM utenti WHERE in_mensile = 1 ${utente ? 'AND id = ?' : ''} ORDER BY cognome, nome`, ...(utente ? [utente] : []));

    return utenti
      .filter((u) => utente || voci.get(u.id)?.some((v) => v.data >= dal && v.data <= al) || (u.attivo && (!u.data_assunzione || u.data_assunzione <= al) && (!u.data_cessazione || u.data_cessazione >= dal)))
      .map((u) => {
        const perGiorno = Map.groupBy(voci.get(u.id) ?? [], (v) => v.data);
        const orario = u.orario ? (JSON.parse(u.orario) as number[]) : null;
        const tutti: Riga[] = giorni.map((data) => {
          const vv = perGiorno.get(data) ?? [];
          return calcolaGiorno({
            data, oggi, voci: vv, orario, assenze: assenze.get(u.id) ?? [],
            picchetto: picchetto.get(u.id)?.some((r) => r.dal <= data && r.al >= data), pranzo: pranzi.get(`${u.id} ${data}`)?.dove ?? null, pagatoDa: pranzi.get(`${u.id} ${data}`)?.pagato_da,
            inAttesa: attesa.filter((a) => a.creato_da === u.id && a.data === data).length,
            // Prima della data d'inizio dei saldi i giorni vuoti non sono ore mancanti: il programma non c'era ancora.
            inForza: (!u.data_assunzione || u.data_assunzione <= data) && (!u.data_cessazione || u.data_cessazione >= data) && (data >= u.saldo_dal || vv.length > 0),
          }, imp);
        });
        const righe = tutti.filter((r) => r.data >= dal), settimane = settimaneDi(tutti, oggi, imp).filter((x) => aggiungiGiorni(x.lunedi, 6) >= dal && aggiungiGiorni(x.lunedi, 6) <= al);
        return {
          utente: { id: u.id, nome: u.nome, cognome: u.cognome, colore: u.colore, ruolo: u.ruolo, attivo: !!u.attivo, matricola: u.matricola },
          giorni: righe, settimane, totali: totalizza(righe, settimane), segnalazioni: controlliMese(righe, settimane, perGiorno).filter((x) => x.data <= al), confermato_il: null,
        };
      });
  }

  /** La settimana in corso, tutta intera. */
  settimana(utente?: number): Map<number, Settimana> {
    const lun = lunediDi(this.s.oggi());
    return new Map(this.calcola(lun, aggiungiGiorni(lun, 6), utente).map((u) => [u.utente.id, u.settimane[0]]));
  }

  private chiusi(utente?: number) {
    return this.db.all<{ mese: string; fotografia: string; chiuso_il: string; nome: string; cognome: string }>('SELECT m.*, u.nome, u.cognome FROM mesi_chiusi m JOIN utenti u ON u.id = m.chiuso_da')
      .map((c) => ({ ...c, utenti: (JSON.parse(c.fotografia) as MensileUtente[]).filter((u) => !utente || u.utente.id === utente) }));
  }

  mese(mese: string, utente?: number): Mensile {
    const chiuso = this.chiusi(utente).find((c) => c.mese === mese), giorni = giorniDelMese(mese);
    const utenti = chiuso?.utenti ?? this.calcola(giorni[0], giorni.at(-1)!, utente);
    const conferme = new Map(this.db.all<{ utente_id: number; confermato_il: string; minuti: number }>('SELECT * FROM conferme_mese WHERE mese = ?', mese).map((c) => [c.utente_id, c]));
    // Se dopo la conferma le ore cambiano, la conferma non vale più.
    for (const u of utenti) { const c = conferme.get(u.utente.id); u.confermato_il = c && c.minuti === u.totali.lavorati ? c.confermato_il : null; }
    return { mese, chiuso: chiuso ? { da: `${chiuso.nome} ${chiuso.cognome}`, il: chiuso.chiuso_il } : null, utenti };
  }

  chiudi(mese: string, io: UtenteCorrente) {
    if (this.db.get('SELECT 1 FROM mesi_chiusi WHERE mese = ?', mese)) throw new Errore(409, 'Il mese è già chiuso.');
    if (mese >= this.s.oggi().slice(0, 7)) throw new Errore(400, 'Si può chiudere solo un mese finito.');
    const aperti = this.db.get<{ n: number }>("SELECT count(*) n FROM bollettini WHERE stato IN ('in_lettura','da_completare') AND substr(coalesce(data, substr(creato_il,1,10)),1,7) = ?", mese)!.n;
    if (aperti) throw new Errore(409, aperti === 1 ? 'C’è ancora un bollettino da completare in questo mese.' : `Ci sono ancora ${aperti} bollettini da completare in questo mese.`);
    const richieste = this.db.get<{ n: number }>("SELECT count(*) n FROM assenze WHERE stato = 'richiesta' AND dal <= ? AND al >= ?", `${mese}-31`, `${mese}-01`)!.n;
    if (richieste) throw new Errore(409, 'Ci sono richieste di assenza senza risposta in questo mese.');
    const foto = this.mese(mese).utenti;
    this.db.run('INSERT INTO mesi_chiusi (mese, chiuso_da, chiuso_il, fotografia) VALUES (?,?,?,?)', mese, io.id, this.s.ora(), JSON.stringify(foto));
    this.s.annota(io, 'chiuso', 'mese', null, { mese });
  }

  riapri(mese: string, io: UtenteCorrente) {
    if (!this.db.run('DELETE FROM mesi_chiusi WHERE mese = ?', mese).changes) throw new Errore(404, 'Il mese non è chiuso.');
    this.s.annota(io, 'riaperto', 'mese', null, { mese });
  }

  conferma(mese: string, io: UtenteCorrente) {
    if (mese > this.s.oggi().slice(0, 7)) throw new Errore(400, 'Il mese non è ancora iniziato.');
    const m = this.mese(mese, io.id).utenti[0];
    if (!m) throw new Errore(404, 'Non hai ore in questo mese.');
    this.db.run('INSERT INTO conferme_mese (mese, utente_id, confermato_il, minuti) VALUES (?,?,?,?) ON CONFLICT(mese, utente_id) DO UPDATE SET confermato_il = excluded.confermato_il, minuti = excluded.minuti', mese, io.id, this.s.ora(), m.totali.lavorati);
    this.s.annota(io, 'confermato', 'mese', null, { mese, minuti: m.totali.lavorati });
  }

  /** Il mese appena finito, se la persona non l'ha ancora confermato. */
  daConfermare(io: UtenteCorrente): string | null {
    const scorso = spostaMese(this.s.oggi().slice(0, 7), -1);
    const m = this.mese(scorso, io.id).utenti[0];
    return m && m.totali.lavorati > 0 && !m.confermato_il ? scorso : null;
  }

  saldi(utente?: number): Saldo[] {
    const oggi = this.s.oggi(), anno = +oggi.slice(0, 4), standard = this.s.impostazioni().orario.standard;
    const utenti = this.db.all<{ id: number; orario: string | null; vacanze_giorni: number; vacanze_iniziali: number; ore_iniziali: number; saldo_dal: string; data_cessazione: string | null }>(`SELECT id, orario, vacanze_giorni, vacanze_iniziali, ore_iniziali, saldo_dal, data_cessazione FROM utenti WHERE in_mensile = 1 AND ${utente ? 'id = ?' : 'attivo = 1'}`, ...(utente ? [utente] : []));
    if (!utenti.length) return [];
    const dal = utenti.reduce((m, u) => (u.saldo_dal < m ? u.saldo_dal : m), oggi);
    // Le assenze già approvate contano fino all'ultima, anche se è l'anno prossimo.
    const ultima = this.db.get<{ m: string | null }>("SELECT max(al) m FROM assenze WHERE stato = 'approvata'")!.m ?? oggi, domenica = aggiungiGiorni(lunediDi(oggi), 6);
    const calcolati = new Map(this.calcola(dal, ultima > domenica ? ultima : domenica, utente).map((u) => [u.utente.id, u]));
    // Nei mesi chiusi vale la fotografia: un cambio di orario o di regole non riscrive il passato.
    const giorniChiusi = new Map<string, Riga>(), settimaneChiuse = new Map<string, Settimana>();
    for (const c of this.chiusi(utente)) for (const u of c.utenti) {
      for (const g of u.giorni) giorniChiusi.set(`${u.utente.id} ${g.data}`, g);
      for (const x of u.settimane) settimaneChiuse.set(`${u.utente.id} ${x.lunedi}`, x);
    }
    const movimenti = Map.groupBy(this.db.all<Movimento>('SELECT * FROM movimenti'), (m) => m.utente_id);

    return utenti.map((u) => {
      const o: number[] = u.orario ? JSON.parse(u.orario) : standard, settimanali = o.reduce((s, x) => s + x, 0);
      const minutiGiorno = Math.round(settimanali / Math.max(1, o.filter((x) => x > 0).length)) || 480;
      const c = calcolati.get(u.id);
      const mov = (conto: Movimento['conto']) => (movimenti.get(u.id) ?? []).filter((m) => m.conto === conto).reduce((s, m) => s + m.minuti, 0);

      let godute = 0, prenotate = 0, compensate = 0;
      for (const g of c?.giorni ?? []) {
        if (g.data < u.saldo_dal) continue;
        for (const a of (giorniChiusi.get(`${u.id} ${g.data}`) ?? g).assenze) {
          const scala = TIPI_ASSENZA[a.tipo].scala;
          if (scala === 'ore') compensate += a.minuti;
          else if (scala === 'vacanze') { if (g.data <= oggi) godute += a.minuti; else prenotate += a.minuti; }
        }
      }
      let contatoreA = 0, contatoreB = 0, mancanti = 0;
      for (const w of c?.settimane ?? []) {
        if (aggiungiGiorni(w.lunedi, 6) < u.saldo_dal || w.lunedi > oggi) continue;
        const x = settimaneChiuse.get(`${u.id} ${w.lunedi}`) ?? w;
        contatoreA += x.contatoreA; contatoreB += x.contatoreB; mancanti += x.mancanti;
      }
      // I giorni iniziali comprendono già l'anno di partenza; ogni 1° gennaio si aggiunge il diritto del nuovo anno.
      let spettanti = 0;
      for (let y = +u.saldo_dal.slice(0, 4) + 1; y <= anno; y++) {
        const tutto = giorniTra(`${y}-01-01`, `${y}-12-31`) + 1, fine = u.data_cessazione && u.data_cessazione < `${y}-12-31` ? u.data_cessazione : `${y}-12-31`;
        spettanti += (u.vacanze_giorni / 5) * settimanali * Math.max(0, Math.min(1, (giorniTra(`${y}-01-01`, fine) + 1) / tutto));
      }
      spettanti = Math.round(spettanti);
      const vi = Math.round(u.vacanze_iniziali * minutiGiorno), oi = Math.round(u.ore_iniziali * 60), mv = mov('vacanze'), ma = mov('A'), mb = mov('B');
      return {
        utente_id: u.id, minutiGiorno,
        vacanze: { iniziali: vi, spettanti, movimenti: mv, godute, prenotate, residue: vi + spettanti + mv - godute - prenotate },
        ore: { iniziali: oi, contatoreA, movimenti: ma, compensate, mancanti, residue: oi + contatoreA + ma - compensate - mancanti },
        contatoreB: { maturate: contatoreB, movimenti: mb, residue: contatoreB + mb },
      };
    });
  }
}
