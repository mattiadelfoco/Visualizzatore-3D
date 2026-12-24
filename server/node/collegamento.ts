// Il passaggio fra i telefoni e questo PC. Il PC apre un collegamento cifrato verso Cloudflare e da lì
// arrivano le richieste dei telefoni: non serve toccare il router e nessuna porta resta aperta.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { StatoCollegamento } from '../../shared/tipi.ts';
import { Errore, type Piattaforma } from '../contesto.ts';

interface Fisso { indirizzo: string; tunnel: string }
interface Salvato { acceso: boolean; fisso?: Fisso }
interface Opzioni {
  /** il programma cloudflared, con eventuali argomenti davanti */
  programma: string[];
  cartella: string;
  /** porta su questo PC riservata alle richieste che arrivano da fuori */
  porta: number;
  /** controlla dall'esterno che l'indirizzo risponda */
  verifica?: (indirizzo: string) => Promise<boolean>;
  attese?: { prima: number; poi: number; riavvio: number };
}

const risponde = async (indirizzo: string) => {
  try { return ((await (await fetch(`${indirizzo}/salute`, { signal: AbortSignal.timeout(15_000) })).json()) as { ok?: boolean }).ok === true; } catch { return false; }
};
/** Le righe utili di cloudflared sono quelle con ERR: si tiene solo il messaggio. */
const pulisci = (r: string) => r.replace(/^\S+Z\s+(ERR|INF|WRN)\s+/, '').replace(/\s+/g, ' ').trim().slice(0, 300);

export function creaCollegamento(o: Opzioni): NonNullable<Piattaforma['collegamento']> & { chiudi(): void; riprendi(): void } {
  const { prima, poi, riavvio } = o.attese ?? { prima: 4000, poi: 60_000, riavvio: 5000 };
  const verifica = o.verifica ?? risponde;
  mkdirSync(o.cartella, { recursive: true });
  const file = join(o.cartella, 'collegamento.json'), certificato = join(o.cartella, '.cloudflared', 'cert.pem');
  let salvato: Salvato = { acceso: false };
  try { salvato = JSON.parse(readFileSync(file, 'utf8')) as Salvato; } catch { /* prima volta */ }
  const salva = (x: Salvato) => { salvato = x; writeFileSync(`${file}.tmp`, JSON.stringify(x), { mode: 0o600 }); renameSync(`${file}.tmp`, file); };

  let stato: StatoCollegamento = { modo: null, fase: 'spento', indirizzo: null, fisso: salvato.fisso?.indirizzo ?? null };
  let processo: ChildProcess | null = null, orologio: NodeJS.Timeout | undefined, giro = 0;
  const metti = (x: Partial<StatoCollegamento>) => { stato = { ...stato, ...x, fisso: salvato.fisso?.indirizzo ?? null }; };

  /** cloudflared cerca le sue carte nella cartella personale: gli si dà la nostra, così non tocca quelle di altri programmi. */
  const lancia = (argomenti: string[], riga: (r: string) => void) => {
    const [exe, ...davanti] = o.programma;
    const p = spawn(exe, [...davanti, ...argomenti], { cwd: o.cartella, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: o.cartella, NO_AUTOUPDATE: 'true' } });
    for (const flusso of [p.stdout, p.stderr]) createInterface({ input: flusso! }).on('line', riga);
    return p;
  };
  /** Un comando breve: aspetta che finisca e restituisce tutto quello che ha scritto. */
  const esegui = (argomenti: string[], suRiga?: (r: string) => void) => new Promise<{ codice: number; testo: string }>((ok) => {
    let testo = '';
    const p = lancia(argomenti, (r) => { testo += `${r}\n`; suRiga?.(r); });
    processo = p;
    p.on('error', (e) => ok({ codice: -1, testo: e.message }));
    p.on('close', (c) => { if (processo === p) processo = null; ok({ codice: c ?? -1, testo }); });
  });
  const ferma = () => { giro++; clearTimeout(orologio); const p = processo; processo = null; p?.kill(); };

  /** Tiene acceso il collegamento; se cade lo riapre. */
  function tieni(modo: 'prova' | 'fisso', argomenti: string[], indirizzo: string | null) {
    const mio = giro;
    let ultimoErrore = '';
    metti({ modo, fase: 'avvio', indirizzo: modo === 'fisso' ? indirizzo : null, errore: undefined, controllo: undefined, accesso: undefined });
    const controlla = async () => {
      if (mio !== giro || !stato.indirizzo) return;
      const ok = await verifica(stato.indirizzo);
      if (mio !== giro) return;
      metti({ controllo: { ok, quando: new Date().toISOString() }, ...(ok ? { fase: 'attivo' as const, errore: undefined } : {}) });
      clearTimeout(orologio);
      orologio = setTimeout(() => void controlla(), ok ? poi : prima);
    };
    const p = lancia(argomenti, (r) => {
      if (mio !== giro) return;
      const trovato = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(r)?.[0];
      if (modo === 'prova' && trovato) metti({ indirizzo: trovato });
      if (/\bERR\b/.test(r)) ultimoErrore = pulisci(r);
      // Si aspetta un attimo prima del primo controllo: un indirizzo chiesto troppo presto resta "inesistente" per minuti.
      if (/Registered tunnel connection/.test(r) && stato.fase === 'avvio') { clearTimeout(orologio); orologio = setTimeout(() => void controlla(), prima); }
    });
    processo = p;
    const finito = (motivo: string) => {
      if (mio !== giro) return;
      processo = null;
      clearTimeout(orologio);
      metti({ fase: 'errore', controllo: undefined, errore: motivo || ultimoErrore || 'Il collegamento si è chiuso.', ...(modo === 'prova' ? { indirizzo: null } : {}) });
      orologio = setTimeout(() => { if (mio === giro) tieni(modo, argomenti, indirizzo); }, riavvio);
      orologio.unref();
    };
    p.on('error', (e) => finito(e.message));
    p.on('close', () => finito(''));
  }
  const base = ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0'], qui = `http://127.0.0.1:${o.porta}`;
  const accendiFisso = (f: Fisso) => tieni('fisso', [...base, 'run', '--credentials-file', join(o.cartella, `${f.tunnel}.json`), '--url', qui, f.tunnel], `https://${f.indirizzo}`);

  async function crea(indirizzo: string) {
    const mio = giro, vivo = () => mio === giro;
    const sbaglia = (errore: string) => { if (vivo()) metti({ fase: 'errore', errore, accesso: undefined }); };
    if (!existsSync(certificato)) {
      metti({ fase: 'accesso' });
      const r = await esegui(['tunnel', 'login'], (x) => { const u = /https:\/\/dash\.cloudflare\.com\/\S+/.exec(x)?.[0]; if (u && vivo()) metti({ accesso: u }); });
      if (!vivo()) return;
      if (!existsSync(certificato)) return sbaglia(r.codice === -1 ? `Non riesco ad avviare il collegamento: ${r.testo}` : 'L’accesso a Cloudflare non è stato completato: riprova e scegli il dominio nella pagina che si apre.');
    }
    metti({ fase: 'avvio', accesso: undefined });
    const nome = `idroore-${randomBytes(4).toString('hex')}`, provvisorio = join(o.cartella, `${nome}.json`);
    const c = await esegui(['tunnel', 'create', '--credentials-file', provvisorio, nome]);
    if (!vivo()) return;
    let tunnel = '';
    try { tunnel = (JSON.parse(readFileSync(provvisorio, 'utf8')) as { TunnelID: string }).TunnelID; } catch { /* sotto */ }
    if (c.codice !== 0 || !tunnel) { rmSync(certificato, { force: true }); return sbaglia(`Cloudflare non ha accettato la richiesta: ${ultimaErr(c.testo)}`); }
    renameSync(provvisorio, join(o.cartella, `${tunnel}.json`));
    const d = await esegui(['tunnel', 'route', 'dns', tunnel, indirizzo]);
    if (!vivo()) return;
    if (d.codice !== 0) return sbaglia(/already exists|1003/.test(d.testo) ? `${indirizzo} è già usato per qualcos’altro: scegli un nome nuovo davanti al dominio, per esempio ore o bollettini.` : `Cloudflare non ha accettato l’indirizzo: ${ultimaErr(d.testo)}`);
    // Se il dominio scelto nel browser è un altro, Cloudflare lo attacca in fondo: ore.ditta.ch.altro.ch
    if (new RegExp(`${indirizzo.replace(/\./g, '\\.')}\\.[a-z]`, 'i').test(d.testo)) { rmSync(certificato, { force: true }); return sbaglia(`Nella pagina di Cloudflare hai scelto un dominio diverso da quello di ${indirizzo}. Riprova scegliendo quello giusto.`); }
    const fisso = { indirizzo, tunnel };
    salva({ acceso: true, fisso });
    accendiFisso(fisso);
  }
  const ultimaErr = (t: string) => pulisci(t.trim().split('\n').filter((x) => /\bERR\b|error|failed/i.test(x)).at(-1) ?? t.trim().split('\n').at(-1) ?? '') || 'nessuna spiegazione.';

  return {
    stato: () => stato,
    prova() { ferma(); salva({ ...salvato, acceso: false }); tieni('prova', [...base, '--url', qui], null); },
    fisso(indirizzo) {
      const f = salvato.fisso;
      if (!indirizzo && !f) throw new Errore(400, 'Scrivi l’indirizzo da usare.');
      ferma();
      if (f && (!indirizzo || indirizzo === f.indirizzo)) { salva({ acceso: true, fisso: f }); accendiFisso(f); return; }
      metti({ modo: 'fisso', fase: 'avvio', indirizzo: null, errore: undefined, controllo: undefined, accesso: undefined });
      void crea(indirizzo!).catch((e: Error) => metti({ fase: 'errore', errore: e.message, accesso: undefined }));
    },
    spegni() { ferma(); salva({ ...salvato, acceso: false }); metti({ modo: null, fase: 'spento', indirizzo: null, errore: undefined, controllo: undefined, accesso: undefined }); },
    /** all'avvio del programma si riaccende solo l'indirizzo fisso: quello di prova cambierebbe */
    riprendi() { if (salvato.acceso && salvato.fisso) accendiFisso(salvato.fisso); },
    chiudi: ferma,
  };
}
