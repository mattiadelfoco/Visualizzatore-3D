import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { oggiInSvizzera } from '../../shared/date.ts';
import { creaApi } from '../api.ts';
import type { Piattaforma } from '../contesto.ts';
import { datiDiProva } from '../prova.ts';
import { lettoreClaude } from './claude.ts';
import { apriDb } from './sqlite.ts';

const DATI = resolve(process.env.DATI ?? './dati');
const PORTA = Number(process.env.PORTA ?? process.env.PORT ?? 3000);
const HTTPS = process.env.HTTPS === '1';
const CODICE = process.env.CODICE_AVVIO?.trim() || undefined;
if (CODICE && CODICE.length < 12) { console.error('CODICE_AVVIO è troppo corto: servono almeno 12 caratteri.'); process.exit(1); }
const FOTO = join(DATI, 'foto'), COPIE = join(DATI, 'copie');
for (const d of [FOTO, COPIE]) mkdirSync(d, { recursive: true });

const db = apriDb(join(DATI, 'idroore.db'));
const cifra = promisify(scrypt) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>;
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const percorso = (chiave: string) => {
  const p = resolve(FOTO, chiave);
  if (!p.startsWith(FOTO + sep)) throw new Error('percorso non valido');
  return p;
};

const piattaforma: Piattaforma = {
  db,
  file: {
    async salva(chiave, dati) { const p = percorso(chiave); await mkdir(dirname(p), { recursive: true }); await writeFile(p, dati); },
    leggi: (chiave) => readFile(percorso(chiave)).then((b) => new Uint8Array(b), () => null),
  },
  lettore: lettoreClaude(() => db, { chiave: process.env.ANTHROPIC_API_KEY, baseURL: process.env.AI_BASE_URL }),
  password: {
    async cifra(p) { const sale = randomBytes(16); return `scrypt$${sale.toString('hex')}$${(await cifra(p, sale, 32, SCRYPT)).toString('hex')}`; },
    async verifica(p, hash) {
      const [tipo, sale, atteso] = hash.split('$');
      const calcolato = await cifra(p, Buffer.from(sale ?? '00', 'hex'), 32, SCRYPT);
      return tipo === 'scrypt' && !!atteso && timingSafeEqual(calcolato, Buffer.from(atteso, 'hex'));
    },
  },
  dopo: (fn) => { setImmediate(() => void fn().catch((e) => console.error(e))); },
  adesso: () => new Date(),
  https: HTTPS,
  codiceAvvio: CODICE,
};

const { app: api, bollettini, servizi } = creaApi(piattaforma);
if (process.env.DATI_DI_PROVA === '1' && !db.get('SELECT 1 FROM utenti LIMIT 1')) {
  await datiDiProva(servizi, bollettini, await piattaforma.password.cifra('idraulico'));
  console.log('Dati di prova caricati. Entra con: titolare / idraulico, ufficio / idraulico, mrossi / idraulico');
}
bollettini.riprendi();

const web = new Hono();
const CSP = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
web.use('*', async (c, next) => {
  await next();
  c.header('Content-Security-Policy', CSP);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (HTTPS) c.header('Strict-Transport-Security', 'max-age=31536000');
});
web.get('/salute', (c) => c.json({ ok: !!db.get('SELECT 1') }));
web.route('/api', api as unknown as Hono);
const PAGINE = resolve(process.env.PAGINE ?? './dist/web');
if (existsSync(PAGINE)) {
  web.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable'); });
  web.use('*', serveStatic({ root: PAGINE, onFound: (p, c) => { if (/(index\.html|sw\.js|webmanifest)$/.test(p)) c.header('Cache-Control', 'no-cache'); } }));
  // Un file che non c'è più (vecchia versione rimasta su un telefono) deve dare 404, non la pagina.
  web.get('/assets/*', (c) => c.text('Non trovato', 404));
  const indice = readFileSync(join(PAGINE, 'index.html'), 'utf8');
  web.get('*', (c) => { c.header('Cache-Control', 'no-cache'); return c.html(indice); });
}

/** Una copia del database al giorno, si tengono le ultime 30. Le foto stanno nella cartella accanto. */
function copia() {
  const nome = join(COPIE, `idroore-${oggiInSvizzera()}.db`);
  if (!existsSync(nome)) try {
    rmSync(`${nome}.tmp`, { force: true });
    db.backup(`${nome}.tmp`);
    renameSync(`${nome}.tmp`, nome);
    for (const f of readdirSync(COPIE).filter((x) => /^idroore-\d{4}-\d{2}-\d{2}\.db$/.test(x)).sort().slice(0, -30)) rmSync(join(COPIE, f));
  } catch (e) { console.error('Copia di sicurezza non riuscita:', e); }
}
copia();
setInterval(copia, 3600_000).unref();

const server = serve({ fetch: web.fetch, port: PORTA }, () => console.log(`IdroOre è pronto su http://localhost:${PORTA} (dati in ${DATI})`));
for (const segnale of ['SIGINT', 'SIGTERM'] as const) process.on(segnale, () => { server.close(() => { db.chiudi(); process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); });
