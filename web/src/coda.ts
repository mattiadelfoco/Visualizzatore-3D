// Tutto quello che il tecnico inserisce passa di qui: prima resta al sicuro sul telefono, poi parte verso l'ufficio.
// Senza rete aspetta, e parte da solo appena c'è segnale.
import { useSyncExternalStore } from 'react';
import type { Destinazione, LuogoPranzo } from '../../shared/tipi.ts';
import { ambiente } from './ambiente.ts';
import { chiama, ErroreApi, rinfresca, senzaRete } from './api.ts';

type Contenuto =
  | { tipo: 'foto'; foto: Blob[]; intervento_id?: number | null }
  | { tipo: 'bollettino'; dati: object; foto?: Blob[] }
  | { tipo: 'pranzo'; dati: { utente_id: number; data: string; dove: LuogoPranzo | null; pagato_da: string } }
  | { tipo: 'ore'; dati: object }
  | { tipo: 'destinazione'; dati: Destinazione & { data: string; ora: string | null; descrizione: string; nota: string } }
  | { tipo: 'cambio'; intervento_id: number; dati: Destinazione & { nota: string } }
  | { tipo: 'foto-appuntamento'; intervento_id: number; foto: Blob[] };
export type InAttesa = Contenuto & {
  uuid: string; utente: number; quando: string; errore?: string;
  /** come si chiama nell'elenco di ciò che aspetta la rete */
  titolo: string;
  /** chi ha la stessa chiave sostituisce quello di prima: conta l'ultimo pranzo segnato, non tutti */
  chiave?: string;
};
type Esito = { id?: number; giaCaricato?: boolean };

let elenco: InAttesa[] = [];
const ascolta = new Set<() => void>();
const avvisa = () => { elenco = [...elenco]; ascolta.forEach((f) => f()); };
export const useCoda = () => useSyncExternalStore((f) => { ascolta.add(f); return () => { ascolta.delete(f); }; }, () => elenco);

const apri = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('idroore', 1); r.onupgradeneeded = () => r.result.createObjectStore('coda', { keyPath: 'uuid' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function con<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await apri();
  try { return await new Promise<T>((ok, no) => { const t = d.transaction('coda', modo), r = f(t.objectStore('coda')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); }
}
const togli = (uuid: string) => con('readwrite', (s) => s.delete(uuid));

export const nuovoUuid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');

/** Con poco segnale una richiesta può restare appesa per minuti: dopo un po' si lascia in coda. Rispedirla non crea doppioni. */
const conLimite = <T>(p: Promise<T>, secondi = 45) => new Promise<T>((ok, no) => { const t = setTimeout(() => no(new ErroreApi(0, 'La rete è troppo lenta.')), secondi * 1000); p.then(ok, no).finally(() => clearTimeout(t)); });
const modulo = (foto: Blob[]) => { const f = new FormData(); foto.forEach((b, i) => f.append('foto', b, `foto-${i + 1}.jpg`)); return f; };

async function invia(x: InAttesa): Promise<Esito> {
  switch (x.tipo) {
    case 'foto': {
      const f = modulo(x.foto);
      f.append('uuid', x.uuid);
      if (x.intervento_id) f.append('intervento_id', String(x.intervento_id));
      return conLimite(chiama('POST', '/bollettini/foto', f));
    }
    case 'bollettino': {
      const r = await conLimite(chiama<{ id: number }>('POST', '/bollettini', { ...x.dati, uuid: x.uuid }));
      if (x.foto?.length) await conLimite(chiama('POST', `/bollettini/${r.id}/foto`, modulo(x.foto)));
      return r;
    }
    case 'pranzo': return conLimite(chiama('PUT', '/pranzo', x.dati));
    case 'ore': return conLimite(chiama('POST', '/ore', { ...x.dati, uuid: x.uuid }));
    case 'destinazione': return conLimite(chiama('POST', '/destinazioni', { ...x.dati, uuid: x.uuid }));
    case 'cambio': return conLimite(chiama('PUT', `/destinazioni/${x.intervento_id}`, x.dati));
    case 'foto-appuntamento': return conLimite(chiama('POST', `/interventi/${x.intervento_id}/foto`, modulo(x.foto)));
  }
}
const daRiprovare = (e: unknown) => senzaRete(e) || (e instanceof ErroreApi && e.stato >= 500);

/** quelli che `spedisci` sta già mandando: `svuota` non li tocca */
const inCorso = new Set<string>();
/** la chiave di quello che `svuota` sta mandando in questo momento */
let inVolo: string | undefined;

/** Se l'invio riesce restituisce la risposta del server; se manca la rete restituisce null e ci penserà `svuota`. */
export async function spedisci(x: Contenuto & Pick<InAttesa, 'utente' | 'titolo' | 'chiave'>): Promise<Esito | null> {
  const v = { ...x, uuid: nuovoUuid(), quando: new Date().toISOString() } as InAttesa;
  let salvata = false;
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
    if (salvata && daRiprovare(e)) { elenco.push(v); avvisa(); return null; }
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
        if (daRiprovare(e) || (e instanceof ErroreApi && e.stato === 401)) break;
        // Il server l'ha rifiutato: si tiene e si mostra il motivo, così non va perso niente.
        x.errore = (e as Error).message;
        avvisa();
      }
    }
    if (partiti) rinfresca();
  } catch { /* IndexedDB non disponibile */ } finally { occupato = false; inVolo = undefined; }
}
export async function scarta(uuid: string) { await togli(uuid); elenco = elenco.filter((x) => x.uuid !== uuid); avvisa(); }

/** Riduce la foto a 2200 px: il bollettino resta leggibile e parte anche con poco segnale. */
export async function preparaFoto(f: Blob): Promise<Blob> {
  try {
    const img = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2200 / Math.max(img.width, img.height));
    if (k === 1 && f.size < 1_500_000 && f.type === 'image/jpeg') return f;
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? f), 'image/jpeg', 0.85));
  } catch { return f; }
}
