import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { ambiente } from './ambiente.ts';

export class ErroreApi extends Error { constructor(public stato: number, m: string, public dati: any = {}) { super(m); } }
export const senzaRete = (e: unknown) => e instanceof ErroreApi && e.stato === 0;

export async function chiama<T = any>(metodo: string, url: string, corpo?: unknown): Promise<T> {
  const init: RequestInit = { method: metodo, headers: metodo === 'GET' ? {} : { 'X-MexiA': '1' } };
  if (corpo instanceof FormData) init.body = corpo;
  else if (corpo !== undefined) { init.body = JSON.stringify(corpo); (init.headers as Record<string, string>)['Content-Type'] = 'application/json'; }
  let r: Response;
  try { r = await ambiente.chiama(url, init); } catch { throw new ErroreApi(0, 'Non c’è rete. Riprova quando torna il segnale.'); }
  const json = (r.headers.get('content-type') ?? '').includes('json');
  // Senza una risposta nostra (JSON) l'errore è di chi sta in mezzo: il PC dell'ufficio è spento o si sta riavviando.
  if (r.status >= 500 && !json) throw new ErroreApi(0, 'L’ufficio non risponde. Riprova tra poco.');
  if (!r.ok) {
    const d = json ? await r.json().catch(() => ({})) : {};
    if (r.status === 401 && !/^\/(entra|invito)/.test(url)) uscito.forEach((f) => f());
    throw new ErroreApi(r.status, d.errore ?? 'Non è riuscito: riprova tra poco.', d);
  }
  return (json ? r.json() : r.blob()) as Promise<T>;
}

/** Chi vuole sapere che la sessione è finita. */
export const uscito = new Set<() => void>();

const memoria = new Map<string, unknown>();
let versione = 0;
const ascolta = new Set<() => void>();
const iscrivi = (f: () => void) => { ascolta.add(f); return () => { ascolta.delete(f); }; };

/** Ricarica tutto quello che si vede: si chiama dopo ogni modifica, così nessuna schermata resta indietro. */
export function rinfresca() { versione++; ascolta.forEach((f) => f()); }
export function dimentica() { memoria.clear(); rinfresca(); }

export function useDati<T>(url: string | null, ogniSecondi = 0): { dati: T | undefined; errore: string } {
  const [, ridisegna] = useReducer((x: number) => x + 1, 0);
  const [errore, setErrore] = useState('');
  const v = useSyncExternalStore(iscrivi, () => versione);
  useEffect(() => {
    if (!url) return;
    let vivo = true;
    const carica = () => chiama<T>('GET', url).then((d) => { memoria.set(url, d); if (vivo) { setErrore(''); ridisegna(); } }, (e) => { if (vivo) setErrore(e.message); });
    void carica();
    const t = ogniSecondi ? setInterval(() => { if (!document.hidden) void carica(); }, ogniSecondi * 1000) : undefined;
    return () => { vivo = false; clearInterval(t); };
  }, [url, v, ogniSecondi]);
  return { dati: url ? (memoria.get(url) as T | undefined) : undefined, errore };
}

/** Dati già visti, senza chiederli: per esempio per riempire subito una finestra. */
export const ricordato = <T,>(url: string) => memoria.get(url) as T | undefined;

export async function scarica(url: string, nome: string) { await ambiente.salva(await chiama<Blob>('GET', url), nome); }

// ---- navigazione ----

// `rotta` è dove si sta andando, `vista` la pagina disegnata: cambia per tutti nello stesso istante, altrimenti
// durante il passaggio sfumato la pagina vecchia si ridisegnerebbe con l'indirizzo di quella nuova.
let rotta = '/', vista = rotta;
const mostraRotta = () => { vista = rotta; cambi.forEach((f) => f()); };
const cambi = new Set<() => void>();
export function avviaRotte() {
  if (!ambiente.cronologia) return;
  vista = rotta = location.pathname + location.search;
  addEventListener('popstate', () => { rotta = location.pathname + location.search; mostraRotta(); });
}
const passi: string[] = [];
export function vai(a: string, sostituisci = false) {
  if (a === rotta) return;
  if (!sostituisci) passi.push(rotta);
  const pagina = a.split('?')[0] !== rotta.split('?')[0];
  rotta = a;
  if (ambiente.cronologia) history[sostituisci ? 'replaceState' : 'pushState'](null, '', a);
  const mostra = () => { mostraRotta(); if (pagina) scrollTo(0, 0); };
  // Il passaggio da una pagina all'altra è sfumato, dove il browser lo sa fare.
  if (pagina && document.startViewTransition && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) { const t = document.startViewTransition(() => flushSync(mostra)); t.ready.catch(() => {}); t.finished.catch(() => {}); } else mostra();
}
export function indietro(altrimenti: string) {
  const p = passi.pop();
  if (p === undefined) vai(altrimenti, true);
  else if (ambiente.cronologia) history.back();
  else { rotta = p; mostraRotta(); }
}
export function useRotta() {
  const r = useSyncExternalStore((f) => { cambi.add(f); return () => { cambi.delete(f); }; }, () => vista);
  const [percorso, query = ''] = r.split('?');
  return { percorso, parti: percorso.split('/').filter(Boolean), query: new URLSearchParams(query) };
}
