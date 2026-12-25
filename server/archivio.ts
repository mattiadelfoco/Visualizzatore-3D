// L'archivio comune: cartelle create dall'ufficio, bollettini messi dentro, e i documenti in PDF che ne escono.
import { dataBreve } from '../shared/date.ts';
import type { Allegato, Bollettino, Cartella, Modello } from '../shared/tipi.ts';
import type { Bollettini } from './bollettini.ts';
import { casuale, Errore, sha256, type Servizi, type UtenteCorrente, type Voluto } from './contesto.ts';
import { componi, type Documento } from './foglio.ts';

const DA_ARCHIVIARE = 'Da archiviare';
/** Windows non accetta alcuni segni nei nomi, né punti o spazi in fondo. */
export const nomeWindows = (s: string) => { const n = s.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[. ]+$/, ''); return !n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? `${n || 'Senza nome'}_` : n; };
const oraLocale = (iso: string) => new Date(iso).toLocaleString('it-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
/** Due righe del modello e del logo: servono a ogni PDF, si rileggono solo se cambiano. */
interface ModelloSalvato extends Modello { foglio: string; logo: string | null }

export class Archivio {
  constructor(private s: Servizi, private bol: Bollettini) {}
  private get db() { return this.s.db; }

  // ---- cartelle ----

  cartelle(): Cartella[] {
    return this.db.all<Cartella>("SELECT c.id, c.nome, c.genitore_id, c.commessa_id, (SELECT count(*) FROM bollettini b WHERE b.cartella_id = c.id AND b.stato <> 'annullato') AS bollettini FROM cartelle c ORDER BY c.nome COLLATE NOCASE");
  }
  daArchiviare(): number { return this.db.get<{ n: number }>("SELECT count(*) n FROM bollettini WHERE cartella_id IS NULL AND stato IN ('registrato','approvato')")!.n; }
  quanti(): number { return this.db.get<{ n: number }>("SELECT count(*) n FROM bollettini WHERE stato IN ('registrato','approvato')")!.n; }

  scriviCartella(io: UtenteCorrente, id: number | null, d: { nome: string; genitore_id: number | null; commessa_id: number | null }): number {
    const tutte = this.cartelle();
    if (id && !tutte.some((c) => c.id === id)) throw new Errore(404, 'Cartella non trovata.');
    if (d.genitore_id && !tutte.some((c) => c.id === d.genitore_id)) throw new Errore(400, 'La cartella che la contiene non esiste più.');
    // Una cartella non può finire dentro sé stessa o dentro una sua sottocartella.
    for (let g = d.genitore_id, passi = 0; g; g = tutte.find((c) => c.id === g)?.genitore_id ?? null) if (g === id || ++passi > 20) throw new Errore(400, 'Una cartella non può stare dentro sé stessa.');
    const uguale = (a: string) => nomeWindows(a).toLowerCase();
    if (tutte.some((c) => c.id !== id && c.genitore_id === d.genitore_id && uguale(c.nome) === uguale(d.nome)) || (!d.genitore_id && uguale(d.nome) === uguale(DA_ARCHIVIARE))) throw new Errore(409, `C’è già una cartella “${d.nome}”.`);
    if (d.commessa_id && tutte.some((c) => c.id !== id && c.commessa_id === d.commessa_id)) throw new Errore(409, 'Questa commessa ha già la sua cartella.');
    if (id) this.db.run('UPDATE cartelle SET nome = ?, genitore_id = ?, commessa_id = ? WHERE id = ?', d.nome, d.genitore_id, d.commessa_id, id);
    else id = this.db.run('INSERT INTO cartelle (nome, genitore_id, commessa_id, creata_da, creata_il) VALUES (?,?,?,?,?)', d.nome, d.genitore_id, d.commessa_id, io.id, this.s.ora()).id;
    // I bollettini di quella commessa ancora da sistemare ci vanno subito.
    if (d.commessa_id) this.db.run("UPDATE bollettini SET cartella_id = ? WHERE commessa_id = ? AND cartella_id IS NULL AND stato <> 'annullato'", id, d.commessa_id);
    this.s.annota(io, tutte.some((c) => c.id === id) ? 'modificata' : 'creata', 'cartella', id, d);
    return id;
  }
  togliCartella(io: UtenteCorrente, id: number) {
    const c = this.cartelle().find((x) => x.id === id);
    if (!c) throw new Errore(404, 'Cartella non trovata.');
    if (this.db.get('SELECT 1 FROM cartelle WHERE genitore_id = ?', id)) throw new Errore(409, 'Dentro ci sono altre cartelle: prima toglile o spostale.');
    const n = this.db.run('UPDATE bollettini SET cartella_id = NULL WHERE cartella_id = ?', id).changes;
    this.db.run('DELETE FROM cartelle WHERE id = ?', id);
    this.s.annota(io, 'eliminata', 'cartella', id, { nome: c.nome, bollettini: n });
  }
  sposta(io: UtenteCorrente, ids: number[], cartella: number | null): number {
    const c = cartella ? this.cartelle().find((x) => x.id === cartella) : null;
    if (cartella && !c) throw new Errore(404, 'Cartella non trovata.');
    let n = 0;
    for (const id of new Set(ids)) if (this.db.run("UPDATE bollettini SET cartella_id = ? WHERE id = ? AND stato <> 'annullato' AND cartella_id IS NOT ?", cartella, id, cartella).changes) { n++; this.s.annota(io, c ? `messo nella cartella ${c.nome}` : 'tolto dalla cartella', 'bollettino', id); }
    return n;
  }
  rinomina(io: UtenteCorrente, id: number, nome: string) {
    const b = this.bol.dettaglio(id, io);
    this.db.run('UPDATE bollettini SET nome_file = ? WHERE id = ?', nome, id);
    this.s.annota(io, 'rinominato', 'bollettino', id, { prima: b.nome_file, dopo: nome || 'nome automatico' });
  }

  // ---- modello di carta ----

  private salvato(): ModelloSalvato | null { const r = this.db.get<{ valore: string }>("SELECT valore FROM impostazioni WHERE chiave = 'modello'"); return r ? (JSON.parse(r.valore) as ModelloSalvato) : null; }
  modello(): Modello | null { const m = this.salvato(); return m && { righe: m.righe, versione: m.versione }; }
  async logo(): Promise<Uint8Array | null> { const m = this.salvato(); return m?.logo ? this.s.p.file.leggi(m.logo) : null; }
  async salvaModello(io: UtenteCorrente, foglio: Uint8Array, logo: Uint8Array | null, righe: string[]) {
    const versione = casuale(4), m: ModelloSalvato = { versione, righe: righe.filter(Boolean), foglio: `modello/${versione}.pdf`, logo: logo && logo[0] === 0x89 ? `modello/${versione}.png` : null };
    await this.s.p.file.salva(m.foglio, foglio, 'application/pdf');
    if (m.logo) await this.s.p.file.salva(m.logo, logo!, 'image/png');
    this.s.scriviImpostazione('modello', m);
    this.s.annota(io, 'modello del bollettino caricato', 'impostazioni', null);
  }
  togliModello(io: UtenteCorrente) { this.db.run("DELETE FROM impostazioni WHERE chiave = 'modello'"); this.s.annota(io, 'modello del bollettino tolto', 'impostazioni', null); }

  // ---- documenti ----

  /** `originale`: quello fotografato o arrivato in PDF, se c'è; altrimenti il foglio compilato dal programma. */
  async documento(b: Bollettino, o: { originale: boolean; foto: boolean }): Promise<Uint8Array> {
    const persone = new Map(this.db.all<{ id: number; nome: string; cognome: string }>('SELECT id, nome, cognome FROM utenti').map((u) => [u.id, u])), persona = (id: number) => { const u = persone.get(id); return u ? `${u.nome} ${u.cognome}` : ''; };
    const chiavi = new Map(this.db.all<{ id: number; chiave: string }>('SELECT id, chiave FROM allegati WHERE bollettino_id = ?', b.id).map((a) => [a.id, a.chiave]));
    const leggi = async (a: Allegato | undefined) => (a ? this.s.p.file.leggi(chiavi.get(a.id)!) : null);
    const originali: Documento[] = [];
    if (o.originale) for (const a of b.allegati.filter((x) => x.tipo === 'bollettino')) { const dati = await leggi(a); if (dati) originali.push({ mime: a.mime, dati }); }
    const m = originali.length ? null : this.salvato();
    const foto = [];
    if (o.foto) for (const a of b.allegati.filter((x) => x.tipo === 'lavoro')) { const dati = await leggi(a); if (dati) foto.push({ momento: a.momento, mime: a.mime, dati, didascalia: [a.scattata ? `${dataBreve(a.scattata.slice(0, 10))} ${a.scattata.slice(11)}` : oraLocale(a.creato_il), a.utente_id ? persona(a.utente_id) : ''].filter(Boolean).join(', ') }); }
    return componi({
      titolo: `Bollettino ${b.numero}${b.cliente ? `, ${b.cliente}` : ''}`,
      originali,
      ...(originali.length ? {} : { foglio: { b, imp: this.s.impostazioni(), persona, modello: m && { pdf: await this.s.p.file.leggi(m.foglio), logo: await this.logo(), righe: m.righe }, firma: await leggi(b.allegati.find((a) => a.tipo === 'firma')), firmaOperaio: await leggi(b.allegati.find((a) => a.tipo === 'firma_operaio')) } }),
      foto, note: o.foto ? b.annotazioni.map((n) => ({ momento: n.momento, testo: n.testo, didascalia: `${oraLocale(n.creato_il)}, ${persona(n.utente_id)}` })) : [],
    });
  }

  /** Come deve essere la cartella sul disco: le cartelle del programma, e "Da archiviare" per il resto. */
  async voluto(): Promise<Voluto> {
    const tutte = this.cartelle(), percorso = (id: number): string => { const c = tutte.find((x) => x.id === id)!; return (c.genitore_id ? `${percorso(c.genitore_id)}/` : '') + nomeWindows(c.nome); };
    const cartelle = [...tutte.map((c) => percorso(c.id)), DA_ARCHIVIARE], usati = new Set<string>(), file: Voluto['file'] = [];
    const io = { id: 0, ruolo: 'titolare' } as UtenteCorrente, comune = JSON.stringify([this.modello(), this.s.impostazioni().azienda]);
    for (const { id } of this.db.all<{ id: number }>("SELECT id FROM bollettini WHERE stato IN ('registrato','approvato') ORDER BY id")) {
      const b = this.bol.dettaglio(id, io), base = `${b.cartella_id ? percorso(b.cartella_id) : DA_ARCHIVIARE}/${nomeWindows(b.nome_file)}`;
      let nome = base;
      for (let i = 2; usati.has(nome.toLowerCase()); i++) nome = `${base} (${i})`;
      usati.add(nome.toLowerCase());
      const contenuto = { b: { ...b, stato: '', segnalazioni: [], invii: [], inviato_il: null, cartella_id: null, nome_file: '', lettura: null, approvato_da: null, approvato_il: null, modificabile: false, mese_chiuso: false, posizione: null }, comune };
      file.push({ percorso: `${nome}.pdf`, impronta: `${id}-${(await sha256(JSON.stringify(contenuto))).slice(0, 16)}`, dati: () => this.documento(b, { originale: true, foto: true }) });
    }
    return { cartelle, file };
  }
}
