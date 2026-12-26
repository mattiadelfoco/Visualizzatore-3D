import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { oggiInSvizzera } from '../../shared/date.ts';
import { creaApi } from '../api.ts';
import type { Piattaforma } from '../contesto.ts';
import { datiDiProva } from '../prova.ts';
import { luoghiSvizzeri } from '../luoghi.ts';
import { creaArchivio } from './archivio.ts';
import { lettoreClaude } from './claude.ts';
import { creaCollegamento } from './collegamento.ts';
import { creaCopie } from './copie.ts';
import { postaSmtp } from './posta.ts';
import { apriDb } from './sqlite.ts';

const DATI = resolve(process.env.DATI ?? './dati');
const PORTA = Number(process.env.PORTA ?? process.env.PORT ?? 3000);
const HTTPS = process.env.HTTPS === '1';
/** Programma Windows: porta riservata a quello che arriva da internet, e cloudflared che lo porta fin qui. */
const PORTA_FUORI = Number(process.env.PORTA_FUORI ?? 0), CLOUDFLARED = process.env.CLOUDFLARED;
const FOTO = join(DATI, 'foto'), PAGINE = resolve(process.env.PAGINE ?? './dist/web');
mkdirSync(FOTO, { recursive: true });

const db = apriDb(join(DATI, 'mexia.db'));
const collegamento = CLOUDFLARED && PORTA_FUORI ? creaCollegamento({ programma: [CLOUDFLARED], cartella: join(DATI, 'collegamento'), porta: PORTA_FUORI }) : undefined;
const copie = creaCopie({ dati: DATI, foto: FOTO, collegamento: join(DATI, 'collegamento'), backup: (d) => db.backup(d), oggi: oggiInSvizzera });
const archivio = creaArchivio({ dati: DATI });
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
  luoghi: luoghiSvizzeri(undefined, process.env.GEO_BASE_URL),
  posta: postaSmtp(),
  dopo: (fn) => { setImmediate(() => void fn().catch((e) => console.error(e))); },
  adesso: () => new Date(),
  https: HTTPS,
  collegamento,
  copie: collegamento && copie,
  archivio: collegamento && archivio,
  app: existsSync(join(PAGINE, 'MexiA.apk')),
};

const { app: api, bollettini, servizi, archivio: documenti } = creaApi(piattaforma);
if (process.env.DATI_DI_PROVA === '1' && !db.get('SELECT 1 FROM utenti LIMIT 1')) {
  await datiDiProva(servizi, bollettini, await piattaforma.password.cifra('idraulico'));
  console.log('Dati di prova caricati. Entra con: titolare / idraulico, ufficio / idraulico, mrossi / idraulico');
}
bollettini.riprendi();

const web = new Hono<{ Bindings: { fuori?: boolean } }>();
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
web.use('*', async (c, next) => {
  await next();
  c.header('Content-Security-Policy', CSP);
  c.header('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (HTTPS || c.env.fuori) c.header('Strict-Transport-Security', 'max-age=31536000');
});
web.get('/salute', (c) => c.json({ ok: !!db.get('SELECT 1') }));
web.route('/api', api as unknown as Hono);
if (existsSync(PAGINE)) {
  web.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable'); });
  // Il motore dei PDF chiede i suoi file con il tipo giusto, altrimenti il browser li compila più lentamente o li rifiuta.
  web.use('/pdfjs/*', async (c, next) => { await next(); if (c.res.ok) { if (c.req.path.endsWith('.wasm')) c.header('Content-Type', 'application/wasm'); c.header('Cache-Control', 'public, max-age=604800'); } });
  web.use('/MexiA.apk', async (c, next) => { await next(); if (c.res.ok) { c.header('Content-Type', 'application/vnd.android.package-archive'); c.header('Content-Disposition', 'attachment; filename="MexiA.apk"'); } });
  web.use('*', serveStatic({ root: PAGINE, onFound: (p, c) => { if (/(index\.html|sw\.js|webmanifest)$/.test(p)) c.header('Cache-Control', 'no-cache'); } }));
  // Un file che non c'è più (vecchia versione rimasta su un telefono) deve dare 404, non la pagina.
  web.get('/assets/*', (c) => c.text('Non trovato', 404));
  const indice = readFileSync(join(PAGINE, 'index.html'), 'utf8');
  web.get('*', (c) => { c.header('Cache-Control', 'no-cache'); return c.html(indice); });
}

copie.giornaliera();
setInterval(copie.giornaliera, 3600_000).unref();
// Un file rimasto aperto in un altro programma, o il disco di rete spento: si riprova ogni tanto.
if (collegamento) { archivio.aggiorna(() => documenti.voluto()); setInterval(() => archivio.aggiorna(() => documenti.voluto()), 600_000).unref(); }

// Dal PC si entra su PORTA; quello che arriva dai telefoni passa da PORTA_FUORI ed è segnato come esterno.
const ascolto = process.env.ASCOLTO || undefined;
const server = [serve({ fetch: web.fetch, port: PORTA, hostname: ascolto }, () => console.log(`MexiA è pronto su http://localhost:${PORTA} (dati in ${DATI})`))];
if (collegamento) {
  server.push(serve({ fetch: (r, env) => web.fetch(r, { ...env, fuori: true }), port: PORTA_FUORI, hostname: '127.0.0.1' }));
  collegamento.riprendi();
}
for (const s of server) s.on('error', (e) => { console.error(e.message); process.exit(1); });
let chiudendo = false;
const chiudi = () => {
  if (chiudendo) return;
  chiudendo = true;
  collegamento?.chiudi();
  for (const s of server) s.close();
  setTimeout(() => { db.chiudi(); process.exit(0); }, 1500);
};
for (const segnale of ['SIGINT', 'SIGTERM'] as const) process.on(segnale, chiudi);
// Su Windows non ci sono segnali: il programma con l'icona chiude questo canale quando si esce.
if (process.env.CHIUDI_CON_STDIN === '1') process.stdin.on('end', chiudi).on('error', chiudi).resume();
