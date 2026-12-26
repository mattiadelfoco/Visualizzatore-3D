import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { nomeMese, spostaMese } from '../../../shared/date.ts';
import { nomeCompleto, type Impostazioni, type StatoBollettino, type Utente, type UtenteBreve } from '../../../shared/tipi.ts';
import { vai } from '../api.ts';

// ---- sessione ----

export interface Sessione {
  io: Pick<Utente, 'id' | 'nome' | 'cognome' | 'username' | 'ruolo' | 'in_mensile'>; oggi: string; demo: boolean; letturaAttiva: boolean; /** programma sul PC dell'ufficio: qui si gestisce il collegamento dei telefoni */ telefoni?: boolean; azienda: string; orario: Impostazioni['orario']; supplementi: Impostazioni['supplementi']; giorniIndietro: number;
  colleghi: (UtenteBreve & { in_mensile: boolean })[];
  /** si può chiedere al telefono dove si trova */
  posizione: boolean;
  /** può aprire l'archivio comune */
  archivio: boolean;
  /** può mandare i bollettini ai clienti per email */
  posta: boolean;
  /** il foglio di carta della ditta, se è stato caricato */
  modello: { righe: string[]; versione: string } | null;
  recapiti: { indirizzo: string; telefono: string; email: string };
}
export const ContestoSessione = createContext<Sessione>(null!);
export function useSessione() {
  const s = useContext(ContestoSessione);
  return { ...s, ufficio: s.io.ruolo !== 'tecnico', titolare: s.io.ruolo === 'titolare', nome: (id: number | null) => nomeCompleto(s.colleghi.find((c) => c.id === id)), operai: s.colleghi.filter((c) => c.in_mensile && c.attivo) };
}

// ---- avvisi ----

let avviso: { testo: string; tipo: 'ok' | 'errore'; n: number } | null = null, contatore = 0;
const chi = new Set<() => void>();
export function avvisa(testo: string, tipo: 'ok' | 'errore' = 'ok') {
  const n = ++contatore;
  avviso = { testo, tipo, n };
  chi.forEach((f) => f());
  setTimeout(() => { if (avviso?.n === n) { avviso = null; chi.forEach((f) => f()); } }, tipo === 'ok' ? 4000 : 8000);
}
export function Avvisi() {
  const a = useSyncExternalStore((f) => { chi.add(f); return () => { chi.delete(f); }; }, () => avviso);
  // Come popover sta sopra anche alle finestre aperte: un errore nascosto dietro la finestra non lo vede nessuno.
  const rif = useRef<HTMLDivElement>(null);
  useEffect(() => { const d = rif.current; if (!d?.showPopover) return; if (d.matches(':popover-open')) d.hidePopover(); if (a) d.showPopover(); }, [a]);
  return <div ref={rif} popover="manual" className="avvisi" role="status" aria-live="polite">{a && <div key={a.n} className={`messaggio ${a.tipo}`}>{a.testo}</div>}</div>;
}

// ---- comandi ----

export function Bottone({ tono = 'secondario', attesa, children, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tono?: 'primario' | 'secondario' | 'testo' | 'pericolo'; attesa?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || attesa} className={`bottone ${tono} ${className}`}>{attesa && <LoaderCircle className="gira" size={18} aria-hidden />}{children}</button>;
}

/** Esegue un'azione mostrando l'attesa e l'eventuale errore. */
export function useAzione() {
  const [attesa, setAttesa] = useState(false);
  const esegui = async (f: () => Promise<unknown>, fatto?: string): Promise<boolean> => {
    setAttesa(true);
    try { await f(); if (fatto) avvisa(fatto); return true; } catch (e) { avvisa((e as Error).message, 'errore'); return false; } finally { setAttesa(false); }
  };
  return { attesa, esegui };
}

export function Link({ a, children, ...p }: { a: string; children: ReactNode; className?: string; 'aria-current'?: 'page' | undefined }) {
  return <a href={a} {...p} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.button) return; e.preventDefault(); vai(a); }}>{children}</a>;
}

export function Campo({ nome, children, aiuto, incerto, largo }: { nome: string; children: (id: string) => ReactNode; aiuto?: ReactNode; incerto?: boolean; largo?: boolean }) {
  const id = useId();
  return <div className={`campo ${incerto ? 'incerto' : ''} ${largo ? 'largo' : ''}`}><label htmlFor={id}>{nome}{incerto && <span className="controlla">controlla</span>}</label>{children(id)}{aiuto && <small>{aiuto}</small>}</div>;
}

export function Scelte<T extends string>({ valore, cambia, opzioni, etichetta }: { valore: T; cambia: (v: T) => void; opzioni: { v: T; nome: ReactNode }[]; etichetta: string }) {
  return <div className="scelte" role="group" aria-label={etichetta}>{opzioni.map((o) => <button key={o.v} type="button" aria-pressed={o.v === valore} onClick={() => cambia(o.v)}>{o.nome}</button>)}</div>;
}

export function Finestra({ titolo, chiudi, children, piede, larga }: { titolo: ReactNode; chiudi: () => void; children: ReactNode; piede?: ReactNode; larga?: boolean }) {
  const rif = useRef<HTMLDialogElement>(null);
  // Col mouse si parte dal primo campo; col dito no, altrimenti la tastiera copre subito la finestra. Mai dalla crocetta.
  useEffect(() => {
    const d = rif.current!, voluto = document.activeElement !== document.body && d.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    d.showModal();
    (voluto ?? (matchMedia('(pointer: fine)').matches ? d.querySelector<HTMLElement>('.corpo :is(input, select, textarea):not([type=checkbox], [type=file], [readonly])') : null) ?? d).focus();
    return () => d.close();
  }, []);
  return (
    <dialog ref={rif} tabIndex={-1} className={`finestra ${larga ? 'larga' : ''}`} onCancel={(e) => { e.preventDefault(); chiudi(); }} onMouseDown={(e) => { if (e.target === rif.current) chiudi(); }}>
      <header><h2>{titolo}</h2><button type="button" className="icona" onClick={chiudi} aria-label="Chiudi"><X /></button></header>
      <div className="corpo">{children}</div>
      {piede && <footer>{piede}</footer>}
    </dialog>
  );
}

export function Conferma({ titolo, testo, azione, fai, chiudi }: { titolo: string; testo: ReactNode; azione: string; fai: () => Promise<unknown>; chiudi: () => void }) {
  const { attesa, esegui } = useAzione();
  return <Finestra titolo={titolo} chiudi={chiudi} piede={<><Bottone onClick={chiudi}>Lascia com’è</Bottone><Bottone tono="pericolo" attesa={attesa} onClick={async () => { if (await esegui(fai)) chiudi(); }}>{azione}</Bottone></>}>{testo}</Finestra>;
}

export function SceltaMese({ mese, cambia, massimo }: { mese: string; cambia: (m: string) => void; massimo?: string }) {
  return (
    <div className="scelta-mese">
      <button type="button" className="icona" aria-label="Mese precedente" onClick={() => cambia(spostaMese(mese, -1))}><ChevronLeft /></button>
      <label><span>{nomeMese(mese)}</span><ChevronDown size={16} aria-hidden /><input type="month" value={mese} max={massimo} aria-label="Scegli il mese" onChange={(e) => e.target.value && cambia(e.target.value)} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* il browser lo apre da sé */ } }} /></label>
      <button type="button" className="icona" aria-label="Mese successivo" disabled={!!massimo && mese >= massimo} onClick={() => cambia(spostaMese(mese, 1))}><ChevronRight /></button>
    </div>
  );
}

/** Un punto e il testo: `attesa` è vuoto, `fatto` è pieno, `manca` e `avviso` sono i toni che chiedono di fare qualcosa. */
export type Tono = 'neutro' | 'attesa' | 'fatto' | 'manca' | 'avviso';
export const Etichetta = ({ tono, children }: { tono: Tono; children: ReactNode }) => <span className={`etichetta ${tono}`}>{children}</span>;
// Nel registro restano le parole di quando è stato scritto; a schermo si usano quelle dei menu.
const PAROLE: Record<string, string> = { intervento: 'appuntamento', utente: 'persona', approvato: 'confermato', 'approvazione tolta': 'conferma tolta' };
export const parola = (x: string) => PAROLE[x] ?? x;
/** 26.12.2026, 14:05 */
export const quandoOra = (t: string) => { const d = new Date(t), n = (x: number) => String(x).padStart(2, '0'); return `${n(d.getDate())}.${n(d.getMonth() + 1)}.${d.getFullYear()}, ${n(d.getHours())}:${n(d.getMinutes())}`; };

const STATI: Record<StatoBollettino, [string, Tono]> = { in_lettura: ['In lettura', 'neutro'], da_completare: ['Da completare', 'manca'], registrato: ['Nel mensile', 'attesa'], approvato: ['Confermato', 'fatto'], annullato: ['Annullato', 'neutro'] };
/** Le ore registrate contano già nel mensile: il tecnico legge questo, l'ufficio legge che deve ancora confermarle. */
export function Stato({ s }: { s: StatoBollettino }) {
  const { ufficio } = useSessione();
  return <Etichetta tono={STATI[s][1]}>{s === 'registrato' && ufficio ? 'Da confermare' : STATI[s][0]}</Etichetta>;
}

export const Pallino = ({ u }: { u: { nome: string; cognome: string } }) => <span className="pallino" aria-hidden>{u.nome[0]}{u.cognome[0]}</span>;
export const Vuoto = ({ children, azione }: { children: ReactNode; azione?: ReactNode }) => <div className="vuoto"><p>{children}</p>{azione}</div>;
export function Caricamento({ errore }: { errore?: string }) {
  return errore ? <Vuoto>{errore}</Vuoto> : <div className="caricamento" role="status"><LoaderCircle className="gira" aria-hidden /><span className="solo-lettori">Carico…</span></div>;
}
export function Testata({ titolo, sotto, children }: { titolo: ReactNode; sotto?: ReactNode; children?: ReactNode }) {
  return <div className="testata"><div><h1>{titolo}</h1>{sotto && <p>{sotto}</p>}</div>{children && <div className="azioni">{children}</div>}</div>;
}
export const franchi = (n: number, decimali = 0) => `CHF ${n.toLocaleString('it-CH', { minimumFractionDigits: decimali, maximumFractionDigits: decimali, useGrouping: 'always' })}`;
