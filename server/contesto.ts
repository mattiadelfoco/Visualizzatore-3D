import type { Context } from 'hono';
import { IMPOSTAZIONI_BASE, type Impostazioni, type Luogo, type Ruolo, type StatoArchivio, type StatoCollegamento, type StatoCopie } from '../shared/tipi.ts';
import { oggiInSvizzera } from '../shared/date.ts';
import type { Db } from './db.ts';
import type { Immagine, LetturaGrezza } from './lettura.ts';

/** Tutto ciò che dipende da dove gira il programma: server Node o demo nel browser. */
export interface Piattaforma {
  db: Db;
  file: {
    salva(chiave: string, dati: Uint8Array, mime: string): Promise<void>;
    leggi(chiave: string): Promise<Uint8Array | null>;
  };
  lettore: {
    attivo(): boolean;
    /** da dove arriva la chiave: "ambiente" non si cambia dall'app */
    origine?(): 'ambiente' | 'app' | null;
    leggi(p: { immagini: Immagine[]; istruzioni: string; modello: string }): Promise<LetturaGrezza>;
    prova?(modello: string): Promise<void>;
  };
  /** trova la via di un punto; senza rete o fuori dalla Svizzera restituisce null */
  luoghi?: { via(lat: number, lon: number): Promise<Luogo | null> };
  /** spedisce le email ai clienti dalla casella dell'azienda */
  posta?: { invia(casella: Casella, m: Messaggio): Promise<void>; prova(casella: Casella): Promise<void> };
  /** cartella del PC, o del disco di rete, che ripete l'archivio con le sue cartelle */
  archivio?: { stato(): Omit<StatoArchivio, 'documenti'>; scegli(cartella: string): void; aggiorna(voluto: () => Promise<Voluto>): void };
  password: { cifra(p: string): Promise<string>; verifica(p: string, hash: string): Promise<boolean> };
  /** lavoro da fare dopo aver risposto */
  dopo(fn: () => Promise<void>): void;
  adesso(): Date;
  https: boolean;
  /** programma sul PC dell'ufficio: come lo raggiungono i telefoni */
  collegamento?: { stato(): StatoCollegamento; prova(): void; fisso(indirizzo?: string): void; spegni(): void };
  copie?: { stato(): StatoCopie; scegli(cartella: string): void; adesso(): void };
  /** l'app Android si può scaricare da qui */
  app?: boolean;
  demo?: { utente(): number };
}

export interface Casella { server: string; porta: number; utente: string; password: string }
export interface Messaggio { da: { nome: string; indirizzo: string }; a: string[]; oggetto: string; testo: string; allegati: { nome: string; mime: string; dati: Uint8Array }[] }
/** Come deve essere la cartella dell'archivio. `impronta` cambia quando cambia il contenuto: solo allora si riscrive il file. */
export interface Voluto { cartelle: string[]; file: { percorso: string; impronta: string; dati(): Promise<Uint8Array> }[] }

export interface UtenteCorrente { id: number; nome: string; cognome: string; username: string; ruolo: Ruolo; in_mensile: number }
/** `fuori`: la richiesta arriva da internet attraverso il collegamento, non dal PC dell'ufficio */
export type Env = { Variables: { io: UtenteCorrente; /** impronta della sessione, per riconoscere il dispositivo in uso */ sessione?: string }; Bindings: { fuori?: boolean } };
export type C = Context<Env>;

export class Errore extends Error {
  constructor(public stato: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502, messaggio: string, public extra: Record<string, unknown> = {}) { super(messaggio); }
}

export const esa = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (d: Uint8Array | string) => esa(await crypto.subtle.digest('SHA-256', (typeof d === 'string' ? new TextEncoder().encode(d) : d) as BufferSource));
export const casuale = (byte = 32) => esa(crypto.getRandomValues(new Uint8Array(byte)));

export class Servizi {
  constructor(public p: Piattaforma) {}
  get db() { return this.p.db; }
  ora() { return this.p.adesso().toISOString(); }
  oggi() { return oggiInSvizzera(this.p.adesso()); }

  impostazioni(): Impostazioni {
    const righe = this.db.all<{ chiave: string; valore: string }>('SELECT chiave, valore FROM impostazioni');
    const out = structuredClone(IMPOSTAZIONI_BASE) as any;
    for (const r of righe) if (r.chiave in out) out[r.chiave] = { ...out[r.chiave], ...JSON.parse(r.valore) };
    return out;
  }
  scriviImpostazione(chiave: string, valore: unknown) {
    this.db.run('INSERT INTO impostazioni (chiave, valore) VALUES (?, ?) ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore', chiave, JSON.stringify(valore));
  }

  /** chi vuole sapere che qualcosa è cambiato (l'archivio sul disco) */
  cambiato?: () => void;
  annota(io: { id: number } | null, azione: string, oggetto: string, id: number | null, dettagli?: unknown) {
    this.db.run('INSERT INTO registro (quando, utente_id, azione, oggetto, oggetto_id, dettagli) VALUES (?,?,?,?,?,?)',
      this.ora(), io?.id ?? null, azione, oggetto, id, dettagli === undefined ? null : JSON.stringify(dettagli));
    this.cambiato?.();
  }

  meseChiuso(data: string | null): boolean {
    return !!data && !!this.db.get('SELECT 1 FROM mesi_chiusi WHERE mese = ?', data.slice(0, 7));
  }
  pretendiAperto(...date: (string | null)[]) {
    for (const d of date) if (this.meseChiuso(d)) throw new Errore(409, `Il mese ${d!.slice(5, 7)}/${d!.slice(0, 4)} è chiuso: per modificarlo il titolare deve riaprirlo.`);
  }
}

export const eUfficio = (u: UtenteCorrente) => u.ruolo !== 'tecnico';
export function soloUfficio(c: C) { if (!eUfficio(c.get('io'))) throw new Errore(403, 'Questa parte è riservata all’ufficio.'); }
export function soloTitolare(c: C) { if (c.get('io').ruolo !== 'titolare') throw new Errore(403, 'Questa parte è riservata al titolare.'); }

export function idDa(c: C, nome = 'id'): number {
  const n = Number(c.req.param(nome));
  if (!Number.isInteger(n) || n <= 0) throw new Errore(400, 'Indirizzo non valido.');
  return n;
}
