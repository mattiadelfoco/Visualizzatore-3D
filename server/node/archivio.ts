// L'archivio in una vera cartella di Windows: le stesse cartelle create nel programma, con dentro i bollettini in PDF.
// Va in un verso solo, dal programma alla cartella. Si toccano solo i file scritti da qui: quelli messi a mano da altri restano.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { StatoArchivio } from '../../shared/tipi.ts';
import { Errore, type Piattaforma, type Voluto } from '../contesto.ts';

interface Salvato { cartella: string; ultima?: string; errore?: string; /** percorso → impronta */ file: Record<string, string>; cartelle: string[] }
const VUOTO: Salvato = { cartella: '', file: {}, cartelle: [] };

export function creaArchivio(o: { dati: string; attesa?: number }): NonNullable<Piattaforma['archivio']> & { adesso(voluto: () => Promise<Voluto>): Promise<void> } {
  const registro = join(o.dati, 'archivio.json');
  let s: Salvato = structuredClone(VUOTO);
  try { s = { ...structuredClone(VUOTO), ...(JSON.parse(readFileSync(registro, 'utf8')) as Salvato) }; } catch { /* prima volta */ }
  const salva = () => { writeFileSync(`${registro}.tmp`, JSON.stringify(s)); renameSync(`${registro}.tmp`, registro); };

  async function sistema(voluto: () => Promise<Voluto>) {
    if (!s.cartella) return;
    const radice = s.cartella, pieno = (p: string) => join(radice, ...p.split('/'));
    try {
      if (!existsSync(radice)) throw new Error('La cartella non si trova: il disco è collegato?');
      const v = await voluto(), voluti = new Set(v.file.map((x) => x.percorso)), falliti: string[] = [];
      for (const c of v.cartelle) mkdirSync(pieno(c), { recursive: true });
      // Quello che ha solo cambiato nome o cartella si sposta, senza riscriverlo.
      const liberi = new Map(Object.entries(s.file).filter(([p]) => !voluti.has(p)).map(([p, i]) => [i, p]));
      for (const x of v.file) {
        const dest = pieno(x.percorso);
        if (s.file[x.percorso] === x.impronta && existsSync(dest)) continue;
        try {
          mkdirSync(dirname(dest), { recursive: true });
          const prima = liberi.get(x.impronta);
          if (prima && existsSync(pieno(prima))) { renameSync(pieno(prima), dest); delete s.file[prima]; liberi.delete(x.impronta); }
          else { const dati = await x.dati(); writeFileSync(`${dest}.tmp`, dati); renameSync(`${dest}.tmp`, dest); }
          s.file[x.percorso] = x.impronta;
        } catch (e) { rmSync(`${dest}.tmp`, { force: true }); falliti.push(`${x.percorso}: ${(e as Error).message}`); }
        if (s.cartella !== radice) return; // nel frattempo ne è stata scelta un'altra
      }
      for (const p of Object.keys(s.file)) if (!voluti.has(p)) try { rmSync(pieno(p), { force: true }); delete s.file[p]; } catch (e) { falliti.push(`${p}: ${(e as Error).message}`); }
      // Una cartella tolta dal programma sparisce solo se è rimasta vuota.
      for (const c of s.cartelle.filter((x) => !v.cartelle.includes(x)).sort((a, b) => b.length - a.length)) try { if (existsSync(pieno(c)) && !readdirSync(pieno(c)).length) rmdirSync(pieno(c)); } catch { /* resta dov'è */ }
      s.cartelle = v.cartelle;
      s.ultima = new Date().toISOString();
      if (falliti.length) { console.error('Archivio:', falliti); s.errore = `${falliti.length === 1 ? 'Un file non si può aggiornare' : `${falliti.length} file non si possono aggiornare`}, forse è aperto in un altro programma. Riprovo da solo.`; } else delete s.errore;
    } catch (e) { s.errore = (e as Error).message; console.error('Archivio:', s.errore); }
    salva();
  }

  let timer: NodeJS.Timeout | undefined, inCorso: Promise<void> | null = null, ancora: (() => Promise<Voluto>) | null = null;
  const adesso = async (voluto: () => Promise<Voluto>): Promise<void> => {
    if (inCorso) { ancora = voluto; return inCorso; }
    inCorso = (async () => { let v: typeof ancora = voluto; while (v) { ancora = null; await sistema(v); v = ancora; } })().finally(() => { inCorso = null; });
    return inCorso;
  };
  return {
    stato: (): Omit<StatoArchivio, 'documenti'> => ({ cartella: s.cartella, consigliata: s.cartella ? null : join(homedir(), 'Documents', 'MexiA archivio'), ultima: s.ultima ?? null, errore: s.errore ?? null }),
    scegli(cartella) {
      if (!cartella) { s = structuredClone(VUOTO); salva(); return; }
      if (!isAbsolute(cartella)) throw new Errore(400, 'Scrivi il percorso completo, per esempio C:\\Lavori\\MexiA archivio.');
      const c = resolve(cartella), dentro = relative(o.dati, c);
      if (!dentro || (!dentro.startsWith('..') && !isAbsolute(dentro))) throw new Errore(400, 'Questa cartella è dentro quella dei dati del programma: scegline un’altra.');
      try { mkdirSync(c, { recursive: true }); writeFileSync(join(c, '.mexia-prova'), ''); rmSync(join(c, '.mexia-prova')); } catch (e) { throw new Errore(400, `Non riesco a scrivere in questa cartella: ${(e as Error).message}`); }
      if (c === s.cartella) return;
      s = { ...structuredClone(VUOTO), cartella: c }; salva();
    },
    aggiorna(voluto) { clearTimeout(timer); if (s.cartella) { timer = setTimeout(() => void adesso(voluto), o.attesa ?? 2500); timer.unref?.(); } },
    adesso,
  };
}
