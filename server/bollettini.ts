import { z } from 'zod';
import { aggiungiGiorni, aggiungiMesi, dataBreve, dataValida, giorniTra, orarioValido, ore } from '../shared/date.ts';
import { festivo } from '../shared/festivita.ts';
import { calcolaGiorno, minutiVoce } from '../shared/ore.ts';
import { LUOGHI_PRANZO, TIPI_ASSENZA, TIPI_LAVORO, TIPI_ORA, MOMENTI, type Allegato, type Bollettino, type BollettinoRiga, type DaConfermare, type LuogoPranzo, type Momento, type Posizione, type Segnalazione, type TipoAssenza, type TipoLavoro, type TipoOra, type VoceOre } from '../shared/tipi.ts';
import { casuale, Errore, eUfficio, sha256, type Servizi, type UtenteCorrente } from './contesto.ts';
import { tx, type Valore } from './db.ts';
import { emailValida, interpreta, istruzioni } from './lettura.ts';
import { pagineSeparate } from './foglio.ts';
import type { Mensili } from './mensile.ts';

export const zData = z.string().refine(dataValida, 'Data non valida');
const zOrario = z.string().refine(orarioValido, 'Orario non valido');
export const zVoce = z.object({
  utente_id: z.number().int(), tipo: z.enum(Object.keys(TIPI_ORA) as [TipoOra, ...TipoOra[]]),
  inizio: zOrario.nullable(), fine: zOrario.nullable(), pausa_min: z.number().int().min(0).max(600), minuti: z.number().int().min(0).max(1440),
}).transform((v) => (v.inizio && v.fine ? { ...v, minuti: minutiVoce(v) } : { ...v, inizio: null, fine: null, pausa_min: 0 }));

export const zBollettino = z.object({
  data: zData, numero_cartaceo: z.string().trim().max(40).default(''), cliente_id: z.number().int().nullable().default(null), cliente_testo: z.string().trim().max(200).default(''),
  indirizzo: z.string().trim().max(300).default(''), commessa_id: z.number().int().nullable().default(null), impianto_id: z.number().int().nullable().default(null), intervento_id: z.number().int().nullable().default(null),
  telefono: z.string().trim().max(60).default(''), email: z.string().trim().max(200).refine((v) => !v || emailValida(v), 'L’email del cliente non è scritta bene').default(''), cartella_id: z.number().int().nullable().optional(),
  tipo_lavoro: z.enum(Object.keys(TIPI_LAVORO) as [TipoLavoro, ...TipoLavoro[]]), descrizione: z.string().trim().max(4000).default(''), note: z.string().trim().max(4000).default(''),
  /** dove ha pranzato ognuno; chi non è nell'elenco resta com'era */
  pranzi: z.array(z.object({ utente_id: z.number().int(), dove: z.enum(Object.keys(LUOGHI_PRANZO) as [LuogoPranzo, ...LuogoPranzo[]]).nullable(), pagato_da: z.string().trim().max(120).default('') })).max(60).default([]), firmatario: z.string().trim().max(120).default(''),
  voci: z.array(zVoce).min(1, 'Aggiungi almeno una persona con le sue ore').max(60),
  materiali: z.array(z.object({ descrizione: z.string().trim().min(1).max(300), /** 0 = sul foglio la quantità non c'è */ quantita: z.number().min(0).max(100000), um: z.string().trim().max(12).default('pz'), prezzo: z.number().min(0).nullable().default(null) })).max(200).default([]),
  /** firma disegnata sullo schermo, PNG in data URL */
  firma: z.string().max(600_000).regex(/^data:image\/png;base64,/).nullable().optional(),
  firma_operaio: z.string().max(600_000).regex(/^data:image\/png;base64,/).nullable().optional(),
});
/** Quello che si manda solo alla creazione: dove si era, e le note di prima e dopo il lavoro. */
export const zNuovo = zBollettino.extend({ posizione: z.lazy(() => zPosizione).nullable().optional(), nota_prima: z.string().trim().max(4000).default(''), nota_dopo: z.string().trim().max(4000).default('') });
export const zPosizione = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), precisione: z.number().min(0).max(1e6).transform(Math.round), quando: z.string().datetime({ offset: true }) });
export const zMomento = z.enum(['', ...Object.keys(MOMENTI)] as ['', 'prima', 'dopo']);
export type BollettinoInput = z.infer<typeof zBollettino>;

const MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const senzaSpazi = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const MAX_FOTO = 12 * 1024 * 1024, MAX_PDF = 20 * 1024 * 1024;
/** Un file arrivato dal telefono o dal PC. `scattata`: data e ora della foto, senza fuso (AAAA-MM-GGTHH:MM). */
export interface FileArrivato { dati: Uint8Array; scattata: string | null }

/** Il tipo si decide dai primi byte, non da ciò che dichiara il telefono. */
export function tipoFile(d: Uint8Array): string | null {
  // Alcuni scanner scrivono qualche byte prima dell'intestazione del PDF.
  if (String.fromCharCode(...d.slice(0, 1024)).includes('%PDF-')) return 'application/pdf';
  if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
  if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return 'image/png';
  if (String.fromCharCode(...d.slice(0, 4)) === 'RIFF' && String.fromCharCode(...d.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** Distanza sul terreno, buona per qualche chilometro. */
const metriTra = (a: number, b: number, c: number, d: number) => Math.hypot((c - a) * 111_195, (d - b) * 111_195 * Math.cos((a * Math.PI) / 180));
export interface ExtraFoto { intervento?: number | null; /** di chi sono le ore, se carica l'ufficio */ operaio?: number | null; cartella?: number | null; posizione?: Posizione | null }
const numero = (r: { anno: number; progressivo: number }) => `${r.anno}/${String(r.progressivo).padStart(4, '0')}`;

export class Bollettini {
  constructor(private s: Servizi, private men: Mensili) {}
  private get db() { return this.s.db; }

  // ---- lettura ----

  puoVedere(id: number, io: UtenteCorrente): boolean {
    if (eUfficio(io)) return true;
    return !!this.db.get('SELECT 1 FROM bollettini b WHERE id = ? AND (creato_da = ? OR (? AND cartella_id IS NOT NULL) OR EXISTS (SELECT 1 FROM voci_ore v WHERE v.bollettino_id = b.id AND v.utente_id = ?))', id, io.id, this.s.impostazioni().bollettini.archivioTecnici ? 1 : 0, io.id);
  }

  elenco(io: UtenteCorrente, f: { stato?: string; utente?: number; cliente?: number; commessa?: number; /** 0 = quelli non ancora messi in una cartella */ cartella?: number; dal?: string; al?: string; q?: string; pagina?: number; perPagina?: number }): { righe: BollettinoRiga[]; totale: number } {
    const dove: string[] = ['1=1'];
    const p: Valore[] = [];
    const comune = f.cartella && this.s.impostazioni().bollettini.archivioTecnici;
    if (!eUfficio(io) && !comune) f = { ...f, utente: io.id };
    if (f.cartella === 0) dove.push("b.cartella_id IS NULL AND b.stato IN ('registrato','approvato')");
    else if (f.cartella) { dove.push('b.cartella_id = ?'); p.push(f.cartella); }
    if (f.stato === 'da_controllare') dove.push("b.stato = 'registrato'");
    else if (f.stato) { dove.push('b.stato = ?'); p.push(f.stato); }
    else dove.push("b.stato <> 'annullato'");
    if (f.utente) { dove.push('(b.creato_da = ? OR EXISTS (SELECT 1 FROM voci_ore v WHERE v.bollettino_id = b.id AND v.utente_id = ?))'); p.push(f.utente, f.utente); }
    if (f.cliente) { dove.push('b.cliente_id = ?'); p.push(f.cliente); }
    if (f.commessa) { dove.push('b.commessa_id = ?'); p.push(f.commessa); }
    if (f.dal) { dove.push('(b.data >= ? OR b.data IS NULL)'); p.push(f.dal); }
    if (f.al) { dove.push('(b.data <= ? OR b.data IS NULL)'); p.push(f.al); }
    if (f.q) {
      const q = `%${f.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
      dove.push(`(coalesce(c.nome,'') LIKE ? ESCAPE '\\' OR b.cliente_testo LIKE ? ESCAPE '\\' OR b.descrizione LIKE ? ESCAPE '\\' OR b.indirizzo LIKE ? ESCAPE '\\' OR b.numero_cartaceo LIKE ? ESCAPE '\\' OR b.nome_file LIKE ? ESCAPE '\\' OR (b.anno || '/' || printf('%04d', b.progressivo)) LIKE ? ESCAPE '\\')`);
      p.push(q, q, q, q, q, q, q);
    }
    const da = `FROM bollettini b LEFT JOIN clienti c ON c.id = b.cliente_id WHERE ${dove.join(' AND ')}`;
    const per = Math.min(f.perPagina ?? 50, 200);
    const totale = this.db.get<{ n: number }>(`SELECT count(*) n ${da}`, ...p)!.n;
    const righe = this.db.all(`SELECT b.*, c.nome AS c_nome ${da} ORDER BY b.data IS NOT NULL, b.data DESC, b.id DESC LIMIT ? OFFSET ?`, ...p, per, ((f.pagina ?? 1) - 1) * per);
    return { righe: righe.map((r) => this.riga(r)), totale };
  }

  /** Quello che l'ufficio deve guardare, con tutto quello che serve per confermare senza aprire ogni bollettino. */
  daConfermare(): DaConfermare['bollettini'] {
    return this.db.all("SELECT b.*, c.nome AS c_nome FROM bollettini b LEFT JOIN clienti c ON c.id = b.cliente_id WHERE b.stato IN ('in_lettura','da_completare','registrato') ORDER BY b.data IS NOT NULL, b.data DESC, b.id DESC LIMIT 300").map((r) => {
      const riga = this.riga(r), voci = this.db.all<VoceOre>('SELECT * FROM voci_ore WHERE bollettino_id = ? ORDER BY utente_id, inizio, id', r.id);
      return { ...riga, indirizzo: r.indirizzo, note: r.note, voci, pranzi: r.data ? riga.operai.map((utente_id) => ({ utente_id, ...this.men.pranzo(utente_id, r.data) })) : [], foto: this.db.all("SELECT id, mime, tipo, momento FROM allegati WHERE bollettino_id = ? AND tipo IN ('bollettino','lavoro') ORDER BY tipo <> 'bollettino', momento = 'dopo', id", r.id) };
    });
  }

  private riga(r: Record<string, any>): BollettinoRiga {
    const voci = this.db.all<VoceOre>('SELECT * FROM voci_ore WHERE bollettino_id = ? ORDER BY utente_id, inizio, id', r.id);
    const foto = this.db.get<{ id: number; mime: string }>("SELECT id, mime FROM allegati WHERE bollettino_id = ? AND tipo IN ('bollettino','lavoro') ORDER BY tipo <> 'bollettino', momento = 'dopo', id LIMIT 1", r.id);
    return {
      id: r.id, numero: numero(r as any), numero_cartaceo: r.numero_cartaceo, data: r.data, stato: r.stato, origine: r.origine, cliente_id: r.cliente_id, cliente: r.c_nome ?? r.cliente_testo,
      tipo_lavoro: r.tipo_lavoro, descrizione: r.descrizione, minuti: voci.reduce((s, v) => s + v.minuti, 0), operai: [...new Set(voci.map((v) => v.utente_id))],
      creato_da: r.creato_da, creato_il: r.creato_il,
      foto_id: foto?.id ?? null, foto_mime: foto?.mime ?? null, cartella_id: r.cartella_id, nome_file: this.nomeFile(r),
      inviato_il: this.db.get<{ q: string }>("SELECT max(quando) q FROM invii WHERE bollettino_id = ? AND errore = ''", r.id)?.q ?? null,
      segnalazioni: this.segnalazioni(r, voci),
    };
  }

  /** Nell'archivio un bollettino si chiama con il giorno della foto e il cliente, se nessuno gli ha dato un altro nome. */
  nomeFile(r: Record<string, any>): string {
    if (r.nome_file) return r.nome_file;
    const foto = r.origine === 'foto' ? this.db.get<{ g: string | null }>("SELECT min(scattata) g FROM allegati WHERE bollettino_id = ? AND tipo = 'bollettino'", r.id)?.g?.slice(0, 10) : null;
    const cliente = (r.c_nome ?? r.cliente_testo ?? '').trim() || numero(r as any);
    return `${foto ?? r.data ?? r.creato_il.slice(0, 10)} ${cliente}`;
  }

  dettaglio(id: number, io: UtenteCorrente): Bollettino {
    const r = this.db.get('SELECT b.*, c.nome AS c_nome FROM bollettini b LEFT JOIN clienti c ON c.id = b.cliente_id WHERE b.id = ?', id);
    if (!r || !this.puoVedere(id, io)) throw new Errore(404, 'Bollettino non trovato.');
    const chiuso = this.s.meseChiuso(r.data);
    const voci = this.db.all<VoceOre>('SELECT * FROM voci_ore WHERE bollettino_id = ? ORDER BY utente_id, inizio, id', id);
    return {
      ...this.riga(r), cliente_testo: r.cliente_testo, indirizzo: r.indirizzo, telefono: r.telefono, email: r.email, commessa_id: r.commessa_id, impianto_id: r.impianto_id, intervento_id: r.intervento_id, note: r.note,
      pranzi: voci.length && r.data ? [...new Set(voci.map((v) => v.utente_id))].map((utente_id) => ({ utente_id, ...this.men.pranzo(utente_id, r.data) })) : [], firmatario: r.firmatario, approvato_da: r.approvato_da, approvato_il: r.approvato_il,
      voci,
      posizione: r.lat === null ? null : { lat: r.lat, lon: r.lon, precisione: r.precisione, quando: r.posizione_il, via: r.posizione_via },
      annotazioni: this.db.all('SELECT id, utente_id, momento, testo, creato_il FROM note_bollettini WHERE bollettino_id = ? ORDER BY id', id),
      invii: this.db.all('SELECT id, utente_id, destinatario, quando, errore FROM invii WHERE bollettino_id = ? ORDER BY id DESC', id),
      materiali: this.db.all('SELECT descrizione, quantita, um, prezzo FROM materiali WHERE bollettino_id = ? ORDER BY id', id),
      allegati: this.db.all<Allegato>('SELECT id, tipo, mime, momento, utente_id, creato_il, scattata FROM allegati WHERE bollettino_id = ? ORDER BY id', id),
      lettura: r.lettura ? JSON.parse(r.lettura) : null, mese_chiuso: chiuso, modificabile: !chiuso && this.modificabile(r, io),
    };
  }

  private modificabile(r: Record<string, any>, io: UtenteCorrente): boolean {
    if (r.stato === 'annullato' || r.stato === 'in_lettura') return false;
    return eUfficio(io) || (r.stato !== 'approvato' && r.creato_da === io.id);
  }

  private segnalazioni(b: Record<string, any>, voci: VoceOre[]): Segnalazione[] {
    const out: Segnalazione[] = [];
    if (b.stato === 'in_lettura' || b.stato === 'annullato') return out;
    const lettura = b.lettura ? JSON.parse(b.lettura) : null;
    if (b.stato === 'da_completare') {
      const avvisi: string[] = lettura?.avvisi ?? [];
      if (lettura?.errore) out.push({ livello: 'errore', testo: lettura.errore });
      for (const a of avvisi) out.push({ livello: 'attenzione', testo: a });
      return out;
    }
    if (b.stato === 'approvato' || !b.data) return out;
    const imp = this.s.impostazioni();
    for (const id of new Set(voci.map((v) => v.utente_id))) {
      const giorno = this.db.all<VoceOre>(`SELECT v.* FROM voci_ore v LEFT JOIN bollettini b ON b.id = v.bollettino_id WHERE v.utente_id = ? AND v.data = ? AND (v.bollettino_id IS NULL OR b.stato IN ('registrato','approvato'))`, id, b.data);
      const r = calcolaGiorno({ data: b.data, oggi: b.data, voci: giorno, assenze: [], orario: null }, imp);
      const u = this.db.get<{ nome: string; cognome: string }>('SELECT nome, cognome FROM utenti WHERE id = ?', id)!;
      if (r.sovrapposti) out.push({ livello: 'attenzione', testo: `${u.cognome}: ${ore(r.sovrapposti)} si sovrappongono a un altro lavoro` });
      if (r.lavorati > 10 * 60) out.push({ livello: r.lavorati > 12.5 * 60 ? 'errore' : 'attenzione', testo: `${u.cognome}: ${ore(r.lavorati)} nella giornata` });
      const ass = this.db.get<{ tipo: TipoAssenza }>("SELECT tipo FROM assenze WHERE utente_id = ? AND stato = 'approvata' AND minuti IS NULL AND ? BETWEEN dal AND al", id, b.data);
      if (ass) out.push({ livello: 'attenzione', testo: `${u.cognome} risulta assente quel giorno (${TIPI_ASSENZA[ass.tipo].nome.toLowerCase()})` });
    }
    if (festivo(b.data, imp.orario.festePagate)) out.push({ livello: 'info', testo: 'Lavoro di domenica o in un giorno festivo' });
    if (b.numero_cartaceo && this.db.get("SELECT 1 FROM bollettini WHERE numero_cartaceo = ? AND id <> ? AND stato <> 'annullato' AND data BETWEEN ? AND ?", b.numero_cartaceo, b.id, aggiungiGiorni(b.data, -60), aggiungiGiorni(b.data, 60)))
      out.push({ livello: 'attenzione', testo: `Il numero ${b.numero_cartaceo} è già su un altro bollettino` });
    // Il tecnico è andato altrove rispetto all'appuntamento. Non vale per le foto: lì l'indirizzo può essere solo letto male.
    const app = b.intervento_id && b.origine !== 'foto' ? this.db.get('SELECT i.indirizzo, c.indirizzo AS c_ind, c.citta AS c_citta FROM interventi i LEFT JOIN clienti c ON c.id = i.cliente_id WHERE i.id = ?', b.intervento_id) : null;
    const previsto = app ? app.indirizzo || [app.c_ind, app.c_citta].filter(Boolean).join(', ') : '';
    if (previsto && b.indirizzo && senzaSpazi(previsto) !== senzaSpazi(b.indirizzo)) out.push({ livello: 'attenzione', testo: `Destinazione cambiata: l’appuntamento era in ${previsto}` });
    if (!b.cliente_id) out.push({ livello: 'info', testo: b.cliente_testo ? `“${b.cliente_testo}” non è in anagrafica` : 'Manca il cliente' });
    if (lettura?.avvisi?.includes('Manca la firma del cliente.')) out.push({ livello: 'info', testo: 'Manca la firma del cliente' });
    const ritardo = giorniTra(b.data, b.creato_il.slice(0, 10));
    if (ritardo > 3) out.push({ livello: 'info', testo: `Caricato ${ritardo} giorni dopo` });
    return out;
  }

  // ---- scrittura ----

  private nuovo(io: UtenteCorrente, uuid: string | null, stato: string, origine: string): number {
    const anno = +this.s.oggi().slice(0, 4);
    return this.db.run(`INSERT INTO bollettini (client_uuid, anno, progressivo, stato, origine, creato_da, creato_il) VALUES (?, ?, (SELECT coalesce(max(progressivo),0)+1 FROM bollettini WHERE anno = ?), ?, ?, ?, ?)`,
      uuid, anno, anno, stato, origine, io.id, this.s.ora()).id;
  }

  /** Un invio ripetuto dal telefono (rete caduta a metà) non crea un secondo bollettino. */
  giaInviato(uuid: string | null, io: UtenteCorrente): number | null {
    return uuid ? this.db.get<{ id: number }>('SELECT id FROM bollettini WHERE client_uuid = ? AND creato_da = ?', uuid, io.id)?.id ?? null : null;
  }

  private controllaDate(io: UtenteCorrente, data: string) {
    this.s.pretendiAperto(data);
    if (data > this.s.oggi()) throw new Errore(400, 'Non si possono registrare ore nel futuro.');
    const limite = this.s.impostazioni().bollettini.giorniIndietro;
    if (!eUfficio(io) && giorniTra(data, this.s.oggi()) > limite) throw new Errore(400, `Sono passati più di ${limite} giorni: chiedi all’ufficio di inserirlo.`);
  }

  private controllaVoci(voci: BollettinoInput['voci']) {
    if (voci.every((v) => v.minuti === 0)) throw new Errore(400, 'Scrivi le ore lavorate.');
    for (const id of new Set(voci.map((v) => v.utente_id))) {
      if (!this.db.get('SELECT 1 FROM utenti WHERE id = ?', id)) throw new Errore(400, 'Una delle persone non esiste più.');
      if (voci.filter((v) => v.utente_id === id).reduce((s, v) => s + v.minuti, 0) > 1440) throw new Errore(400, 'Più di 24 ore in un giorno per la stessa persona.');
    }
  }

  private scrivi(id: number, d: BollettinoInput) {
    const prima = this.db.get<{ data: string | null }>('SELECT data FROM bollettini WHERE id = ?', id)!.data;
    const persone = this.db.all<{ utente_id: number }>('SELECT DISTINCT utente_id FROM voci_ore WHERE bollettino_id = ?', id);
    const testo = d.cliente_id ? '' : d.cliente_testo;
    this.db.run(`UPDATE bollettini SET data=?, numero_cartaceo=?, cliente_id=?, cliente_testo=?, indirizzo=?, telefono=?, email=?, commessa_id=?, impianto_id=?, intervento_id=?, tipo_lavoro=?, descrizione=?, note=?, firmatario=? WHERE id=?`,
      d.data, d.numero_cartaceo, d.cliente_id, testo, d.indirizzo, d.telefono, d.email, d.commessa_id, d.impianto_id, d.intervento_id, d.tipo_lavoro, d.descrizione, d.note, d.firmatario, id);
    if (d.cartella_id !== undefined) this.db.run('UPDATE bollettini SET cartella_id = ? WHERE id = ?', d.cartella_id, id);
    // Una commessa con la sua cartella: il bollettino ci va da solo, se nessuno l'ha già messo altrove.
    if (d.commessa_id) this.db.run('UPDATE bollettini SET cartella_id = (SELECT id FROM cartelle WHERE commessa_id = ? ORDER BY id LIMIT 1) WHERE id = ? AND cartella_id IS NULL', d.commessa_id, id);
    this.db.run('DELETE FROM voci_ore WHERE bollettino_id = ?', id);
    for (const v of d.voci) if (v.minuti > 0) this.db.run('INSERT INTO voci_ore (utente_id, data, tipo, inizio, fine, pausa_min, minuti, bollettino_id) VALUES (?,?,?,?,?,?,?,?)', v.utente_id, d.data, v.tipo, v.inizio, v.fine, v.pausa_min, v.minuti, id);
    // Se il bollettino cambia giorno, il pranzo non resta su un giorno rimasto vuoto.
    if (prima && prima !== d.data) for (const p of persone) this.db.run('DELETE FROM pranzi WHERE utente_id = ? AND data = ? AND NOT EXISTS (SELECT 1 FROM voci_ore v WHERE v.utente_id = pranzi.utente_id AND v.data = pranzi.data)', p.utente_id, prima);
    // «Nessun pranzo» lo toglie solo chi corregge quel giorno: un bollettino nuovo non cancella il pranzo già segnato a parte.
    for (const p of d.pranzi) if ((p.dove || prima === d.data) && d.voci.some((v) => v.utente_id === p.utente_id)) this.men.segnaPranzo(p.utente_id, d.data, p.dove, p.pagato_da);
    this.db.run('DELETE FROM materiali WHERE bollettino_id = ?', id);
    for (const m of d.materiali) this.db.run('INSERT INTO materiali (bollettino_id, descrizione, quantita, um, prezzo) VALUES (?,?,?,?,?)', id, m.descrizione, m.quantita, m.um || 'pz', m.prezzo);
  }

  /** Effetti di un bollettino che entra nel mensile: intervento fatto e manutenzione aggiornata. */
  private conseguenze(id: number) {
    const b = this.db.get('SELECT * FROM bollettini WHERE id = ?', id)!;
    if (b.intervento_id) this.db.run("UPDATE interventi SET stato = 'fatto' WHERE id = ? AND stato = 'pianificato'", b.intervento_id);
    if (b.impianto_id && b.tipo_lavoro === 'manutenzione') {
      const i = this.db.get('SELECT * FROM impianti WHERE id = ?', b.impianto_id);
      if (i && (!i.ultima_manutenzione || i.ultima_manutenzione < b.data)) this.db.run('UPDATE impianti SET ultima_manutenzione = ?, prossima_manutenzione = ? WHERE id = ?', b.data, i.periodicita_mesi ? aggiungiMesi(b.data, i.periodicita_mesi) : null, i.id);
    }
  }

  async crea(io: UtenteCorrente, uuid: string | null, d: z.output<typeof zNuovo>, origine: 'digitale' | 'manuale'): Promise<number> {
    const gia = this.giaInviato(uuid, io);
    if (gia) return gia;
    this.controllaDate(io, d.data);
    this.controllaVoci(d.voci);
    const id = tx(this.db, () => {
      const n = this.nuovo(io, uuid, 'registrato', origine);
      this.scrivi(n, d);
      this.conseguenze(n);
      this.s.annota(io, 'creato', 'bollettino', n, { data: d.data, voci: d.voci });
      if (d.posizione) this.segnaPosizione(n, d.posizione);
      for (const [momento, testo] of [['prima', d.nota_prima], ['dopo', d.nota_dopo]] as const) if (testo) this.db.run('INSERT INTO note_bollettini (bollettino_id, utente_id, momento, testo, creato_il) VALUES (?,?,?,?,?)', n, io.id, momento, testo, this.s.ora());
      return n;
    });
    await this.salvaFirme(id, d);
    if (d.posizione) this.s.p.dopo(() => this.completaVia(id));
    return id;
  }

  async modifica(id: number, io: UtenteCorrente, d: BollettinoInput): Promise<void> {
    const prima = this.dettaglio(id, io);
    if (!prima.modificabile) throw new Errore(prima.mese_chiuso ? 409 : 403, prima.mese_chiuso ? 'Il mese è chiuso.' : prima.stato === 'approvato' ? 'L’ufficio l’ha già confermato: per correggerlo chiama l’ufficio.' : 'Non puoi modificare questo bollettino.');
    this.controllaDate(io, d.data);
    this.controllaVoci(d.voci);
    tx(this.db, () => {
      this.scrivi(id, d);
      if (prima.stato === 'da_completare') this.db.run("UPDATE bollettini SET stato = 'registrato' WHERE id = ?", id);
      // Gli avvisi della lettura valgono finché nessuno guarda; dopo una conferma resta solo la firma mancante.
      if (prima.lettura) this.db.run('UPDATE bollettini SET lettura = ? WHERE id = ?', JSON.stringify({ incerti: [], nomiNonTrovati: [], avvisi: prima.lettura.avvisi.filter((a) => a.startsWith('Manca la firma') && !d.firma) }), id);
      this.conseguenze(id);
      this.s.annota(io, prima.stato === 'da_completare' ? 'completato' : 'modificato', 'bollettino', id, {
        prima: { data: prima.data, voci: prima.voci.map(({ id: _i, bollettino_id: _b, note: _n, data: _d, ...v }) => v) }, dopo: { data: d.data, voci: d.voci },
      });
    });
    await this.salvaFirme(id, d);
  }

  private async salvaFirme(id: number, d: BollettinoInput) {
    if (d.firma) await this.salvaFirma(id, 'firma', d.firma);
    if (d.firma_operaio) await this.salvaFirma(id, 'firma_operaio', d.firma_operaio);
  }
  private async salvaFirma(id: number, tipo: 'firma' | 'firma_operaio', dataUrl: string) {
    const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const dati = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    if (tipoFile(dati) !== 'image/png') throw new Errore(400, 'Firma non valida.');
    this.db.run("DELETE FROM allegati WHERE bollettino_id = ? AND tipo = ?", id, tipo);
    await this.allega(id, tipo, dati);
  }

  /** Controlla il file e lo mette al sicuro; la riga nel database la scrive chi chiama. */
  async archivia(dati: Uint8Array, anchePdf = false): Promise<{ mime: string; chiave: string; sha: string }> {
    const mime = this.controllaFile(dati, anchePdf);
    const chiave = `${this.s.oggi().slice(0, 7)}/${casuale(16)}.${MIME[mime]}`;
    await this.s.p.file.salva(chiave, dati, mime);
    return { mime, chiave, sha: await sha256(dati) };
  }
  private controllaFile(dati: Uint8Array, anchePdf: boolean): string {
    const mime = tipoFile(dati), pdf = mime === 'application/pdf';
    if (!mime || (pdf && !anchePdf)) throw new Errore(400, anchePdf ? 'Il file non è una foto (JPG, PNG o WebP) né un PDF.' : 'Il file non è una foto (JPG, PNG o WebP).');
    if (dati.length > (pdf ? MAX_PDF : MAX_FOTO)) throw new Errore(413, pdf ? 'Il PDF è troppo pesante (massimo 20 MB).' : 'La foto è troppo pesante (massimo 12 MB).');
    return mime;
  }

  private async allega(id: number, tipo: Allegato['tipo'], dati: Uint8Array, extra: { io?: number; momento?: Momento; scattata?: string | null } = {}): Promise<void> {
    const f = await this.archivia(dati, tipo === 'bollettino');
    this.db.run('INSERT INTO allegati (bollettino_id, tipo, mime, chiave, sha256, creato_il, momento, utente_id, scattata) VALUES (?,?,?,?,?,?,?,?,?)', id, tipo, f.mime, f.chiave, f.sha, this.s.ora(), extra.momento ?? '', extra.io ?? null, extra.scattata ?? null);
  }

  /** Un PDF con tanti bollettini, uno per pagina, come esce dallo scanner dell'ufficio. */
  async creaDaPagine(io: UtenteCorrente, uuid: string | null, file: FileArrivato[], extra: ExtraFoto): Promise<{ id: number; giaCaricato: boolean; ids: number[] }> {
    const fogli = (await Promise.all(file.map(async (f) => (this.controllaFile(f.dati, true) === 'application/pdf' ? (await pagineSeparate(f.dati)).map((dati) => ({ ...f, dati })) : [f])))).flat();
    if (fogli.length > 60) throw new Errore(400, 'Sono più di 60 bollettini: dividi il PDF.');
    const fatti: { id: number; giaCaricato: boolean }[] = [];
    for (const [i, f] of fogli.entries()) fatti.push(await this.creaDaFoto(io, uuid && `${uuid}-${i + 1}`.slice(-64), [f], extra));
    return { id: fatti[0].id, giaCaricato: fatti.every((x) => x.giaCaricato), ids: fatti.map((x) => x.id) };
  }

  async creaDaFoto(io: UtenteCorrente, uuid: string | null, foto: FileArrivato[], extra: ExtraFoto = {}): Promise<{ id: number; giaCaricato: boolean }> {
    const gia = this.giaInviato(uuid, io);
    if (gia) return { id: gia, giaCaricato: false };
    if (!foto.length || foto.length > 6) throw new Errore(400, 'Allega da 1 a 6 file.');
    for (const f of foto) this.controllaFile(f.dati, true);
    const doppia = this.db.get<{ id: number }>("SELECT b.id FROM allegati a JOIN bollettini b ON b.id = a.bollettino_id WHERE a.sha256 = ? AND a.tipo = 'bollettino' AND b.stato <> 'annullato'", await sha256(foto[0].dati));
    if (doppia) {
      if (this.puoVedere(doppia.id, io)) return { id: doppia.id, giaCaricato: true };
      throw new Errore(409, 'Questo bollettino è già stato caricato da un collega.');
    }
    const id = tx(this.db, () => {
      const n = this.nuovo(io, uuid, 'in_lettura', 'foto');
      // Le ore vanno a chi ha fatto il lavoro: se carica l'ufficio, lo dice l'ufficio.
      const operaio = eUfficio(io) ? extra.operaio ?? null : io.id;
      if (operaio && this.db.get('SELECT 1 FROM utenti WHERE id = ? AND in_mensile = 1', operaio)) this.db.run('UPDATE bollettini SET lettura = ? WHERE id = ?', JSON.stringify({ incerti: [], avvisi: [], nomiNonTrovati: [], operaio }), n);
      if (extra.cartella && eUfficio(io) && this.db.get('SELECT 1 FROM cartelle WHERE id = ?', extra.cartella)) this.db.run('UPDATE bollettini SET cartella_id = ? WHERE id = ?', extra.cartella, n);
      if (extra.posizione) this.segnaPosizione(n, extra.posizione);
      const interventoId = extra.intervento, i = interventoId ? this.db.get('SELECT i.* FROM interventi i JOIN intervento_tecnici t ON t.intervento_id = i.id WHERE i.id = ? AND (t.utente_id = ? OR ?)', interventoId, io.id, eUfficio(io) ? 1 : 0) : null;
      if (i) this.db.run('UPDATE bollettini SET intervento_id=?, cliente_id=?, cliente_testo=?, indirizzo=?, impianto_id=?, commessa_id=?, tipo_lavoro=? WHERE id=?', i.id, i.cliente_id, i.cliente_testo, i.indirizzo, i.impianto_id, i.commessa_id, i.tipo_lavoro, n);
      this.s.annota(io, tipoFile(foto[0].dati) === 'application/pdf' ? 'PDF caricato' : 'foto caricata', 'bollettino', n);
      return n;
    });
    for (const f of foto) await this.allega(id, 'bollettino', f.dati, { io: io.id, scattata: f.scattata });
    this.s.p.dopo(() => this.leggi(id));
    return { id, giaCaricato: false };
  }

  // ---- foto e note del lavoro: si aggiungono anche dopo, e resta scritto chi e quando ----

  private pretendiAggiungere(id: number, io: UtenteCorrente) {
    if (this.dettaglio(id, io).stato === 'annullato') throw new Errore(409, 'Il bollettino è annullato.');
  }
  async aggiungiFoto(id: number, io: UtenteCorrente, foto: FileArrivato[], momento: Momento): Promise<void> {
    this.pretendiAggiungere(id, io);
    if (this.db.get<{ n: number }>("SELECT count(*) n FROM allegati WHERE bollettino_id = ? AND tipo = 'lavoro'", id)!.n + foto.length > 60) throw new Errore(400, 'Ci sono già troppe foto su questo bollettino.');
    // Se l'invio si ripete perché la rete è caduta a metà, le foto già arrivate non si doppiano.
    for (const f of foto) if (!this.db.get('SELECT 1 FROM allegati WHERE bollettino_id = ? AND sha256 = ? AND momento = ?', id, await sha256(f.dati), momento)) await this.allega(id, 'lavoro', f.dati, { io: io.id, momento, scattata: f.scattata });
    this.s.annota(io, momento ? `foto aggiunta (${MOMENTI[momento].toLowerCase()})` : 'foto aggiunta', 'bollettino', id);
  }
  togliFoto(id: number, io: UtenteCorrente) {
    const a = this.db.get('SELECT * FROM allegati WHERE id = ?', id);
    if (!a || a.tipo !== 'lavoro' || !this.puoVedere(a.bollettino_id, io)) throw new Errore(404, 'Foto non trovata.');
    if (!eUfficio(io) && a.utente_id !== io.id) throw new Errore(403, 'Puoi togliere solo le foto che hai messo tu.');
    this.db.run('DELETE FROM allegati WHERE id = ?', id);
    this.s.annota(io, 'foto tolta', 'bollettino', a.bollettino_id);
  }
  aggiungiNota(id: number, io: UtenteCorrente, uuid: string | null, momento: Momento, testo: string): void {
    this.pretendiAggiungere(id, io);
    if (uuid && this.db.get('SELECT 1 FROM note_bollettini WHERE client_uuid = ?', uuid)) return;
    this.db.run('INSERT INTO note_bollettini (bollettino_id, utente_id, momento, testo, creato_il, client_uuid) VALUES (?,?,?,?,?,?)', id, io.id, momento, testo, this.s.ora(), uuid);
    this.s.annota(io, 'nota aggiunta', 'bollettino', id, { testo });
  }
  togliNota(id: number, io: UtenteCorrente) {
    const n = this.db.get('SELECT * FROM note_bollettini WHERE id = ?', id);
    if (!n || !this.puoVedere(n.bollettino_id, io)) throw new Errore(404, 'Nota non trovata.');
    if (!eUfficio(io) && n.utente_id !== io.id) throw new Errore(403, 'Puoi togliere solo le note che hai scritto tu.');
    this.db.run('DELETE FROM note_bollettini WHERE id = ?', id);
    this.s.annota(io, 'nota tolta', 'bollettino', n.bollettino_id, { testo: n.testo });
  }

  // ---- posizione ----

  private segnaPosizione(id: number, p: Posizione) {
    if (this.s.impostazioni().bollettini.posizione) this.db.run('UPDATE bollettini SET lat = ?, lon = ?, precisione = ?, posizione_il = ? WHERE id = ?', p.lat, p.lon, p.precisione, p.quando, id);
  }
  /** La via del punto in cui è stato fatto il bollettino: resta come prova, e riempie l'indirizzo se manca. */
  async completaVia(id: number): Promise<void> {
    const b = this.db.get('SELECT lat, lon, posizione_via FROM bollettini WHERE id = ?', id);
    if (!b || b.lat === null || b.posizione_via || !this.s.p.luoghi) return;
    const l = await this.s.p.luoghi.via(b.lat, b.lon).catch(() => null);
    if (!l) return;
    this.db.run('UPDATE bollettini SET posizione_via = ? WHERE id = ?', l.indirizzo, id);
    this.db.run("UPDATE bollettini SET indirizzo = ? WHERE id = ? AND indirizzo = '' AND stato IN ('da_completare','registrato')", l.indirizzo, id);
  }
  /** I clienti di qui: quelli con un bollettino già fatto a pochi metri, o con la stessa via in anagrafica. */
  clientiVicini(lat: number, lon: number, via: string): { id: number; nome: string; metri: number }[] {
    const trovati = new Map<number, { id: number; nome: string; metri: number }>();
    for (const r of this.db.all('SELECT b.cliente_id AS id, c.nome, b.lat, b.lon FROM bollettini b JOIN clienti c ON c.id = b.cliente_id WHERE b.lat BETWEEN ? AND ? AND b.lon BETWEEN ? AND ? AND c.attivo = 1', lat - 0.002, lat + 0.002, lon - 0.003, lon + 0.003)) {
      const m = Math.round(metriTra(lat, lon, r.lat, r.lon));
      if (m <= 80 && m < (trovati.get(r.id)?.metri ?? 999)) trovati.set(r.id, { id: r.id, nome: r.nome, metri: m });
    }
    const [strada, luogo = ''] = via.split(', ').map(senzaSpazi);
    if (strada) for (const c of this.db.all("SELECT id, nome, indirizzo, citta FROM clienti WHERE attivo = 1 AND indirizzo <> ''")) {
      const suo = senzaSpazi(c.indirizzo), paese = senzaSpazi(c.citta);
      if (suo.startsWith(strada) && !/^\d/.test(suo.slice(strada.length)) && (!paese || !luogo || luogo.includes(paese.replace(/^\d+/, '')))) trovati.set(c.id, { id: c.id, nome: c.nome, metri: 0 });
    }
    return [...trovati.values()].sort((a, b) => a.metri - b.metri).slice(0, 4);
  }

  rileggi(id: number, io: UtenteCorrente) {
    const b = this.dettaglio(id, io);
    if (!b.foto_id || b.stato !== 'da_completare') throw new Errore(400, 'Questo bollettino non si può rileggere.');
    if (!this.s.p.lettore.attivo()) throw new Errore(400, 'La lettura automatica è spenta: si accende dalle impostazioni.');
    this.db.run("UPDATE bollettini SET stato = 'in_lettura' WHERE id = ?", id);
    this.s.p.dopo(() => this.leggi(id));
  }

  /** Legge la foto e, se tutto torna, registra subito le ore nel mensile. */
  async leggi(id: number): Promise<void> {
    const b = this.db.get('SELECT * FROM bollettini WHERE id = ?', id);
    if (!b || b.stato !== 'in_lettura') return;
    const lascia = (lettura: unknown) => this.db.run("UPDATE bollettini SET stato = 'da_completare', lettura = ? WHERE id = ? AND stato = 'in_lettura'", JSON.stringify(lettura), id);
    const operaio: number | null = (b.lettura && JSON.parse(b.lettura).operaio) || null, vuota = { incerti: [], avvisi: [], nomiNonTrovati: [], ...(operaio ? { operaio } : {}) };
    if (!this.s.p.lettore.attivo()) { lascia(vuota); await this.completaVia(id); return; }

    try {
      const imp = this.s.impostazioni();
      const autore = this.db.get<UtenteCorrente>('SELECT * FROM utenti WHERE id = ?', b.creato_da)!;
      const persone = this.db.all<{ id: number; nome: string; cognome: string; alias: string }>('SELECT id, nome, cognome, alias FROM utenti WHERE attivo = 1 AND in_mensile = 1');
      const immagini = [];
      for (const a of this.db.all("SELECT * FROM allegati WHERE bollettino_id = ? AND tipo = 'bollettino' ORDER BY id", id)) {
        const dati = await this.s.p.file.leggi(a.chiave);
        if (dati) immagini.push({ mime: a.mime, dati });
      }
      if (!immagini.length) throw new Errore(404, 'Il bollettino caricato non è più disponibile.');
      const grezza = await this.s.p.lettore.leggi({ immagini, modello: imp.ai.modello, istruzioni: istruzioni({ oggi: this.s.oggi(), caricatoDa: operaio && operaio !== b.creato_da ? `${autore.nome} ${autore.cognome} (ufficio) per ${persone.filter((p) => p.id === operaio).map((p) => `${p.nome} ${p.cognome}`)}` : `${autore.nome} ${autore.cognome}`, operai: persone.map((p) => `${p.nome} ${p.cognome}`) }) });
      const r = interpreta(grezza, { oggi: this.s.oggi(), caricatoDa: operaio, persone, clienti: this.db.all('SELECT id, nome FROM clienti WHERE attivo = 1'), commesse: this.db.all("SELECT id, codice FROM commesse WHERE stato = 'aperta'"), imp });
      if (this.s.meseChiuso(r.data)) { r.completa = false; r.esito.avvisi.unshift(`Il mese del ${dataBreve(r.data!)} è già chiuso.`); }

      tx(this.db, () => {
        if (this.db.get<{ stato: string }>('SELECT stato FROM bollettini WHERE id = ?', id)?.stato !== 'in_lettura') return;
        // Se si parte da un intervento in agenda, cliente e indirizzo buoni sono i suoi.
        const daAgenda = !!b.intervento_id;
        this.scrivi(id, {
          data: r.data ?? this.s.oggi(), numero_cartaceo: r.numero_cartaceo, cliente_id: daAgenda && b.cliente_id ? b.cliente_id : r.cliente_id, cliente_testo: daAgenda && b.cliente_testo ? b.cliente_testo : r.cliente_testo,
          indirizzo: (daAgenda && b.indirizzo) || r.indirizzo, telefono: r.telefono, email: r.email, commessa_id: b.commessa_id ?? r.commessa_id, impianto_id: b.impianto_id, intervento_id: b.intervento_id,
          tipo_lavoro: daAgenda ? b.tipo_lavoro : r.tipo_lavoro, descrizione: r.descrizione, note: r.note,
          // Il pranzo già segnato a mano vince su quello letto dalla foto.
          pranzi: r.pranzo && r.data ? r.voci.filter((v) => !this.db.get('SELECT 1 FROM pranzi WHERE utente_id = ? AND data = ?', v.utente_id, r.data)).map((v) => ({ utente_id: v.utente_id, dove: r.pranzo, pagato_da: r.pagatoDa })) : [], firmatario: r.firmatario, voci: r.voci, materiali: r.materiali,
        });
        if (!r.data) this.db.run('UPDATE bollettini SET data = NULL WHERE id = ?', id);
        const registra = r.completa && imp.bollettini.registrazioneAutomatica;
        this.db.run('UPDATE bollettini SET stato = ?, lettura = ? WHERE id = ?', registra ? 'registrato' : 'da_completare', JSON.stringify({ ...r.esito, ...(operaio ? { operaio } : {}) }), id);
        if (registra) this.conseguenze(id);
        this.s.annota(null, registra ? 'letto e registrato' : 'letto, da completare', 'bollettino', id, { data: r.data, voci: r.voci, avvisi: r.esito.avvisi });
      });
      await this.completaVia(id);
    } catch (e) {
      console.error(`Lettura del bollettino ${id} non riuscita:`, e instanceof Error ? e.message : e);
      lascia({ ...vuota, errore: e instanceof Errore ? e.message : 'La lettura automatica non è riuscita: scrivi tu le ore guardando il bollettino.' });
      await this.completaVia(id);
    }
  }

  /** Alla partenza riprende le letture interrotte da un riavvio. */
  riprendi() {
    for (const { id } of this.db.all<{ id: number }>("SELECT id FROM bollettini WHERE stato = 'in_lettura'")) this.s.p.dopo(() => this.leggi(id));
  }

  approva(ids: number[], io: UtenteCorrente): number {
    return tx(this.db, () => {
      let n = 0;
      for (const id of ids) {
        const b = this.db.get('SELECT stato, data FROM bollettini WHERE id = ?', id);
        if (b?.stato !== 'registrato') continue;
        this.s.pretendiAperto(b.data);
        this.db.run("UPDATE bollettini SET stato = 'approvato', approvato_da = ?, approvato_il = ? WHERE id = ?", io.id, this.s.ora(), id);
        this.s.annota(io, 'approvato', 'bollettino', id);
        n++;
      }
      return n;
    });
  }

  riapri(id: number, io: UtenteCorrente) {
    const b = this.dettaglio(id, io);
    this.s.pretendiAperto(b.data);
    if (b.stato !== 'approvato') throw new Errore(400, 'Il bollettino non è approvato.');
    this.db.run("UPDATE bollettini SET stato = 'registrato', approvato_da = NULL, approvato_il = NULL WHERE id = ?", id);
    this.s.annota(io, 'approvazione tolta', 'bollettino', id);
  }

  annulla(id: number, io: UtenteCorrente) {
    const b = this.dettaglio(id, io);
    if (!b.modificabile) throw new Errore(b.mese_chiuso ? 409 : 403, b.mese_chiuso ? 'Il mese è chiuso.' : 'Non puoi annullare questo bollettino.');
    this.db.run("UPDATE bollettini SET stato = 'annullato' WHERE id = ?", id);
    if (b.intervento_id && !this.db.get("SELECT 1 FROM bollettini WHERE intervento_id = ? AND stato <> 'annullato'", b.intervento_id)) this.db.run("UPDATE interventi SET stato = 'pianificato' WHERE id = ? AND stato = 'fatto'", b.intervento_id);
    this.s.annota(io, 'annullato', 'bollettino', id, { data: b.data, minuti: b.minuti });
  }
}
