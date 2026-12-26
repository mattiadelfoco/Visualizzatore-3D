// Tutto quello che il tecnico inserisce passa di qui: prima resta al sicuro sul telefono, poi parte verso l'ufficio.
// Senza rete aspetta, e parte da solo appena c'è segnale.
import { useSyncExternalStore } from 'react';
import type { Destinazione, LuogoPranzo, Momento, Posizione } from '../../shared/tipi.ts';
import { ambiente } from './ambiente.ts';
import { chiama, ErroreApi, rinfresca, senzaRete } from './api.ts';
import { conFoto, type Scatto } from './foto.ts';
import { avvisa as mostra } from './ui/base.tsx';

/** Le code scritte dalle versioni precedenti hanno la foto da sola, senza il momento dello scatto. */
type Foto = (Blob | Scatto)[];
const scatti = (f: Foto | undefined): Scatto[] => (f ?? []).map((x) => (x instanceof Blob ? { file: x, scattata: null } : x));

type Contenuto =
  | { tipo: 'foto'; foto: Foto; intervento_id?: number | null; /** di chi sono le ore, se carica l'ufficio */ operaio?: number | null; cartella_id?: number | null; posizione?: Posizione | null; /** ogni pagina del PDF è un bollettino */ dividi?: boolean }
  | { tipo: 'bollettino'; dati: object; foto?: Foto; prima?: Foto; dopo?: Foto; /** manda subito una copia al cliente */ email?: string }
  | { tipo: 'foto-bollettino'; bollettino_id: number; momento: Momento; foto: Foto }
  | { tipo: 'nota'; bollettino_id: number; momento: Momento; testo: string }
  | { tipo: 'email'; bollettino_id: number; dati: { a: string; oggetto: string; messaggio: string; originale: boolean; foto: boolean } }
  | { tipo: 'pranzo'; dati: { utente_id: number; data: string; dove: LuogoPranzo | null; pagato_da: string } }
  | { tipo: 'ore'; dati: object }
  | { tipo: 'destinazione'; dati: Destinazione & { data: string; ora: string | null; descrizione: string; nota: string } }
  | { tipo: 'cambio'; intervento_id: number; dati: Destinazione & { nota: string } }
  | { tipo: 'foto-appuntamento'; intervento_id: number; foto: Foto };
export type InAttesa = Contenuto & {
  uuid: string; utente: number; quando: string; errore?: string;
  /** come si chiama nell'elenco di ciò che aspetta la rete */
  titolo: string;
  /** chi ha la stessa chiave sostituisce quello di prima: conta l'ultimo pranzo segnato, non tutti */
  chiave?: string;
};
export type Esito = { id?: number; ids?: number[]; giaCaricato?: boolean };

let elenco: InAttesa[] = [];
const ascolta = new Set<() => void>();
const avvisa = () => { elenco = [...elenco]; ascolta.forEach((f) => f()); };
export const useCoda = () => useSyncExternalStore((f) => { ascolta.add(f); return () => { ascolta.delete(f); }; }, () => elenco);

const apri = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('mexia', 2);
  r.onupgradeneeded = () => { const n = r.result.objectStoreNames; if (!n.contains('coda')) r.result.createObjectStore('coda', { keyPath: 'uuid' }); if (!n.contains('bozze')) r.result.createObjectStore('bozze', { keyPath: 'chiave' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function con<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>, dove = 'coda'): Promise<T> {
  const d = await apri();
  try { return await new Promise<T>((ok, no) => { const t = d.transaction(dove, modo), r = f(t.objectStore(dove)); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); }
}
const togli = (uuid: string) => con('readwrite', (s) => s.delete(uuid));

export const nuovoUuid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');

/** Con poco segnale una richiesta può restare appesa per minuti: dopo un po' si lascia in coda. Rispedirla non crea doppioni. */
const conLimite = <T>(p: Promise<T>, secondi = 45) => new Promise<T>((ok, no) => { const t = setTimeout(() => no(new ErroreApi(0, 'La rete è troppo lenta.')), secondi * 1000); p.then(ok, no).finally(() => clearTimeout(t)); });
/** Più pesano le foto, più si aspetta: con poco segnale passano una cinquantina di KB al secondo. */
const carica = <T,>(url: string, foto: Scatto[], altro: Parameters<typeof conFoto>[1] = {}) => conLimite(chiama<T>('POST', url, conFoto(foto, altro)), 45 + foto.reduce((t, x) => t + x.file.size, 0) / 50_000);

async function invia(x: InAttesa): Promise<Esito> {
  switch (x.tipo) {
    case 'foto': return carica<Esito>('/bollettini/foto', scatti(x.foto), { uuid: x.uuid, intervento_id: x.intervento_id, operaio: x.operaio, cartella_id: x.cartella_id, posizione: x.posizione && JSON.stringify(x.posizione), dividi: x.dividi ? 1 : null });
    case 'bollettino': {
      const r = await conLimite(chiama<{ id: number }>('POST', '/bollettini', { ...x.dati, uuid: x.uuid }));
      for (const [momento, foto] of [['', x.foto], ['prima', x.prima], ['dopo', x.dopo]] as const) if (foto?.length) await carica(`/bollettini/${r.id}/foto`, scatti(foto), { momento });
      // Il bollettino è arrivato: se il cliente non riceve la copia lo si dice, ma non si torna indietro.
      if (x.email) await manda(r.id, x.uuid, { a: x.email, oggetto: '', messaggio: '', originale: false, foto: false }).catch((e) => { if (senzaRete(e)) throw e; mostra(`Bollettino registrato, ma l’email al cliente non è partita: ${(e as Error).message}`, 'errore'); });
      return r;
    }
    case 'foto-bollettino': return carica(`/bollettini/${x.bollettino_id}/foto`, scatti(x.foto), { momento: x.momento });
    case 'nota': return conLimite(chiama('POST', `/bollettini/${x.bollettino_id}/note`, { testo: x.testo, momento: x.momento, uuid: x.uuid }));
    case 'email': return manda(x.bollettino_id, x.uuid, x.dati);
    case 'pranzo': return conLimite(chiama('PUT', '/pranzo', x.dati));
    case 'ore': return conLimite(chiama('POST', '/ore', { ...x.dati, uuid: x.uuid }));
    case 'destinazione': return conLimite(chiama('POST', '/destinazioni', { ...x.dati, uuid: x.uuid }));
    case 'cambio': return conLimite(chiama('PUT', `/destinazioni/${x.intervento_id}`, x.dati));
    case 'foto-appuntamento': return carica(`/interventi/${x.intervento_id}/foto`, scatti(x.foto));
  }
}
const manda = (id: number, uuid: string, dati: object) => conLimite(chiama<Esito>('POST', `/bollettini/${id}/email`, { ...dati, uuid }), 90);
/** Un'email rifiutata dalla casella non si ritenta da sola: il motivo lo deve vedere chi l'ha mandata. */
const daRiprovare = (e: unknown, x: InAttesa) => senzaRete(e) || (e instanceof ErroreApi && e.stato >= 500 && x.tipo !== 'email');

/** quelli che `spedisci` sta già mandando: `svuota` non li tocca */
const inCorso = new Set<string>();
/** la chiave di quello che `svuota` sta mandando in questo momento */
let inVolo: string | undefined;

/** Se l'invio riesce restituisce la risposta del server; se manca la rete restituisce null e ci penserà `svuota`. */
export async function spedisci(x: Contenuto & Pick<InAttesa, 'utente' | 'titolo' | 'chiave'> & { uuid?: string }): Promise<Esito | null> {
  const v = { ...x, uuid: x.uuid ?? nuovoUuid(), quando: new Date().toISOString() } as InAttesa;
  let salvata = false;
  elenco = elenco.filter((z) => z.uuid !== v.uuid);
  if (ambiente.coda) try {
    if (v.chiave) for (const y of elenco.filter((z) => z.chiave === v.chiave)) { await togli(y.uuid); elenco = elenco.filter((z) => z !== y); }
    await con('readwrite', (s) => s.put(v));
    salvata = true;
  } catch { /* memoria piena o navigazione privata: si prova comunque a spedire */ }
  // Uno uguale è già in viaggio: questo parte dopo, altrimenti potrebbe arrivare prima e vincerebbe quello vecchio.
  if (salvata && v.chiave && inVolo === v.chiave) { elenco.push(v); avvisa(); return null; }
  inCorso.add(v.uuid);
  try {
    const r = await invia(v);
    if (salvata) await togli(v.uuid);
    avvisa();
    rinfresca();
    return r;
  } catch (e) {
    if (salvata && daRiprovare(e, v)) { elenco.push(v); avvisa(); return null; }
    if (salvata) await togli(v.uuid);
    avvisa();
    throw e;
  } finally { inCorso.delete(v.uuid); }
}

let occupato = false;
export async function svuota(utente: number) {
  if (!ambiente.coda || occupato) return;
  occupato = true;
  try {
    elenco = (await con('readonly', (s) => s.getAll() as IDBRequest<InAttesa[]>)).filter((x) => x.utente === utente && !inCorso.has(x.uuid)).sort((a, b) => a.quando.localeCompare(b.quando));
    avvisa();
    let partiti = 0;
    for (const x of [...elenco]) {
      if (!elenco.includes(x)) continue;
      inVolo = x.chiave;
      try {
        await invia(x);
        await togli(x.uuid);
        elenco = elenco.filter((y) => y.uuid !== x.uuid);
        partiti++;
        avvisa();
      } catch (e) {
        if (daRiprovare(e, x) || (e instanceof ErroreApi && e.stato === 401)) break;
        // Il server l'ha rifiutato: si tiene e si mostra il motivo, così non va perso niente.
        x.errore = (e as Error).message;
        avvisa();
      }
    }
    if (partiti) rinfresca();
  } catch { /* IndexedDB non disponibile */ } finally { occupato = false; inVolo = undefined; }
}
export async function scarta(uuid: string) { await togli(uuid); elenco = elenco.filter((x) => x.uuid !== uuid); avvisa(); }

// ---- bozze: il bollettino iniziato e non ancora mandato ----

/** Si salva da solo mentre si scrive: le foto "prima" si fanno all'inizio, la firma alla fine, e in mezzo il telefono si può spegnere. */
export interface Bozza { chiave: string; utente: number; quando: string; titolo: string; intervento: number | null; stato: unknown; prima: Scatto[]; dopo: Scatto[] }
let bozze: Bozza[] = [], caricate: Promise<void> | undefined;
const ascoltaBozze = new Set<() => void>();
const cambiate = (b: Bozza[]) => { bozze = b; ascoltaBozze.forEach((f) => f()); };
export const pronteLeBozze = () => (caricate ??= (ambiente.coda ? con('readonly', (s) => s.getAll() as IDBRequest<Bozza[]>, 'bozze') : Promise.resolve([])).then((b) => cambiate(b), () => {}));
export const useBozze = (utente: number) => { const b = useSyncExternalStore((f) => { ascoltaBozze.add(f); void pronteLeBozze(); return () => { ascoltaBozze.delete(f); }; }, () => bozze); return b.filter((x) => x.utente === utente).sort((x, y) => y.quando.localeCompare(x.quando)); };
export const bozzaDi = (chiave: string) => bozze.find((x) => x.chiave === chiave);
export async function salvaBozza(b: Bozza) { cambiate([...bozze.filter((x) => x.chiave !== b.chiave), b]); if (ambiente.coda) await con('readwrite', (s) => s.put(b), 'bozze').catch(() => {}); }
export async function togliBozza(chiave: string) { cambiate(bozze.filter((x) => x.chiave !== chiave)); if (ambiente.coda) await con('readwrite', (s) => s.delete(chiave), 'bozze').catch(() => {}); }
