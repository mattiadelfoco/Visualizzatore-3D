// Copie di sicurezza. Ogni giorno una copia del database resta accanto ai dati (le ultime 30); se è stata scelta una seconda
// cartella (chiavetta, disco di rete, OneDrive) lì finisce tutto, foto comprese.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { StatoCopie } from '../../shared/tipi.ts';
import { Errore, type Piattaforma } from '../contesto.ts';

interface Opzioni { dati: string; foto: string; /** carte del collegamento: su un PC nuovo tengono lo stesso indirizzo */ collegamento?: string; backup(dest: string): void; oggi(): string }
interface Salvato { cartella: string; ultima?: string; errore?: string }
const GIORNO = /^idroore-\d{4}-\d{2}-\d{2}\.db$/;

export function creaCopie(o: Opzioni): NonNullable<Piattaforma['copie']> & { giornaliera(): void } {
  const vicine = join(o.dati, 'copie'), file = join(o.dati, 'copie.json');
  mkdirSync(vicine, { recursive: true });
  let s: Salvato = { cartella: '' };
  try { s = JSON.parse(readFileSync(file, 'utf8')) as Salvato; } catch { /* prima volta */ }
  const salva = (x: Salvato) => { s = x; writeFileSync(file, JSON.stringify(x)); };

  const database = (cartella: string, nome: string) => {
    const dest = join(cartella, nome);
    rmSync(`${dest}.tmp`, { force: true });
    o.backup(`${dest}.tmp`);
    renameSync(`${dest}.tmp`, dest);
  };
  const sfoltisci = (cartella: string) => { for (const f of readdirSync(cartella).filter((x) => GIORNO.test(x)).sort().slice(0, -30)) rmSync(join(cartella, f)); };
  /** Le foto non cambiano mai: si copiano solo quelle nuove. */
  const foto = (da: string, a: string) => {
    if (!existsSync(da)) return;
    mkdirSync(a, { recursive: true });
    for (const f of readdirSync(da, { withFileTypes: true })) {
      const x = join(da, f.name), y = join(a, f.name);
      if (f.isDirectory()) foto(x, y);
      else if (!existsSync(y) || statSync(y).size !== statSync(x).size) { copyFileSync(x, `${y}.tmp`); renameSync(`${y}.tmp`, y); }
    }
  };
  const fuori = () => {
    if (!s.cartella) return;
    try {
      const giorni = join(s.cartella, 'giorni');
      // La cartella principale deve già esserci: se la chiavetta non è inserita non se ne crea una finta.
      if (!existsSync(s.cartella)) throw new Error('La cartella non si trova: è collegata?');
      mkdirSync(giorni, { recursive: true });
      foto(o.foto, join(s.cartella, 'foto'));
      if (o.collegamento && existsSync(o.collegamento)) cpSync(o.collegamento, join(s.cartella, 'collegamento'), { recursive: true });
      database(giorni, `idroore-${o.oggi()}.db`);
      copyFileSync(join(giorni, `idroore-${o.oggi()}.db`), join(s.cartella, 'idroore.db.tmp'));
      renameSync(join(s.cartella, 'idroore.db.tmp'), join(s.cartella, 'idroore.db'));
      sfoltisci(giorni);
      salva({ cartella: s.cartella, ultima: new Date().toISOString() });
    } catch (e) { salva({ ...s, errore: (e as Error).message }); throw e; }
  };

  return {
    stato: (): StatoCopie => ({ dati: o.dati, cartella: s.cartella, ultima: s.ultima ?? null, errore: s.errore ?? null, consigliata: process.env.OneDrive && existsSync(process.env.OneDrive) ? join(process.env.OneDrive, 'IdroOre copia') : null }),
    scegli(cartella) {
      if (!cartella) { salva({ cartella: '' }); return; }
      const c = resolve(cartella);
      if (!isAbsolute(cartella)) throw new Errore(400, 'Scrivi il percorso completo, per esempio E:\\IdroOre copia.');
      if (!relative(o.dati, c).startsWith('..') && !isAbsolute(relative(o.dati, c))) throw new Errore(400, 'Questa cartella è dentro quella dei dati: scegline una su un altro disco.');
      const prima = s;
      try { mkdirSync(c, { recursive: true }); s = { cartella: c }; fuori(); } catch (e) { salva(prima); throw new Errore(400, `Non riesco a scrivere in questa cartella: ${(e as Error).message}`); }
    },
    adesso() { try { fuori(); } catch (e) { throw new Errore(400, `Copia non riuscita: ${(e as Error).message}`); } },
    giornaliera() {
      const nome = `idroore-${o.oggi()}.db`;
      if (!existsSync(join(vicine, nome))) try { database(vicine, nome); sfoltisci(vicine); } catch (e) { console.error('Copia di sicurezza non riuscita:', e); }
      if (s.cartella) try { fuori(); } catch (e) { console.error('Copia nella seconda cartella non riuscita:', (e as Error).message); }
    },
  };
}
