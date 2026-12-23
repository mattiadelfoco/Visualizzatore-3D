// Foto e bollettini fatti senza rete: restano sul telefono e partono da soli appena c'è segnale.
import { useSyncExternalStore } from 'react';
import { ambiente } from './ambiente.ts';
import { chiama, ErroreApi, rinfresca, senzaRete } from './api.ts';

export interface InAttesa { uuid: string; utente: number; quando: string; tipo: 'foto' | 'bollettino'; foto?: Blob[]; intervento_id?: number | null; dati?: unknown; errore?: string }

let elenco: InAttesa[] = [];
const ascolta = new Set<() => void>();
const avvisa = () => { elenco = [...elenco]; ascolta.forEach((f) => f()); };
export const useCoda = () => useSyncExternalStore((f) => { ascolta.add(f); return () => { ascolta.delete(f); }; }, () => elenco);

const apri = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('idroore', 1); r.onupgradeneeded = () => r.result.createObjectStore('coda', { keyPath: 'uuid' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function con<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await apri();
  try { return await new Promise<T>((ok, no) => { const t = d.transaction('coda', modo), r = f(t.objectStore('coda')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); }
}

export const nuovoUuid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');

async function invia(x: InAttesa): Promise<{ id: number; giaCaricato?: boolean }> {
  if (x.tipo === 'bollettino') return chiama('POST', '/bollettini', { ...(x.dati as object), uuid: x.uuid });
  const f = new FormData();
  x.foto!.forEach((b, i) => f.append('foto', b, `foto-${i + 1}.jpg`));
  f.append('uuid', x.uuid);
  if (x.intervento_id) f.append('intervento_id', String(x.intervento_id));
  return chiama('POST', '/bollettini/foto', f);
}

/**
 * Prima si mette al sicuro sul telefono, poi si spedisce. Se l'invio riesce restituisce il bollettino,
 * se manca la rete restituisce null e ci penserà `svuota`.
 */
export async function spedisci(x: Omit<InAttesa, 'uuid' | 'quando'>): Promise<{ id: number; giaCaricato?: boolean } | null> {
  const v: InAttesa = { ...x, uuid: nuovoUuid(), quando: new Date().toISOString() };
  let salvata = false;
  if (ambiente.coda) try { await con('readwrite', (s) => s.put(v)); salvata = true; } catch { /* memoria piena o navigazione privata: si prova comunque a spedire */ }
  try {
    const r = await invia(v);
    if (salvata) await con('readwrite', (s) => s.delete(v.uuid));
    rinfresca();
    return r;
  } catch (e) {
    if (salvata && (senzaRete(e) || (e instanceof ErroreApi && e.stato >= 500))) { elenco.push(v); avvisa(); return null; }
    if (salvata) await con('readwrite', (s) => s.delete(v.uuid));
    throw e;
  }
}

let occupato = false;
export async function svuota(utente: number) {
  if (!ambiente.coda || occupato) return;
  occupato = true;
  try {
    elenco = (await con('readonly', (s) => s.getAll() as IDBRequest<InAttesa[]>)).filter((x) => x.utente === utente).sort((a, b) => a.quando.localeCompare(b.quando));
    avvisa();
    let partiti = 0;
    for (const x of [...elenco]) try {
      await invia(x);
      await con('readwrite', (s) => s.delete(x.uuid));
      elenco = elenco.filter((y) => y.uuid !== x.uuid);
      partiti++;
      avvisa();
    } catch (e) {
      if (senzaRete(e) || (e instanceof ErroreApi && (e.stato >= 500 || e.stato === 401))) break;
      // Il server l'ha rifiutato: si tiene e si mostra il motivo, così la foto non va persa.
      x.errore = (e as Error).message;
      avvisa();
    }
    if (partiti) rinfresca();
  } catch { /* IndexedDB non disponibile */ } finally { occupato = false; }
}
export async function scarta(uuid: string) { await con('readwrite', (s) => s.delete(uuid)); elenco = elenco.filter((x) => x.uuid !== uuid); avvisa(); }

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
