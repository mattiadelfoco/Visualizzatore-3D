import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { aggiungiGiorni, aggiungiMesi, dataBreve, giorniTra, lunediDi, orarioValido } from '../shared/date.ts';
import { avsValido, formattaAvs, giornataIncompleta, pranzoAtteso, totalizza } from '../shared/ore.ts';
import { FESTE, type ChiaveFesta } from '../shared/festivita.ts';
import { LUOGHI_PRANZO, MODELLI_AI, PERMESSI, TIPI_ASSENZA, TIPI_LAVORO, TIPI_ORA, nomeCompleto, type Cruscotto, type DaConfermare, type Destinazione, type Impianto, type Intervento, type LuogoPranzo, type ModificaDestinazione, type Oggi, type Permesso, type Report, type Riga, type Scadenza, type TipoAssenza, type TipoLavoro, type TipoOra, type VoceOre } from '../shared/tipi.ts';
import { Bollettini, MAX_FOTO, zBollettino, zData, zVoce } from './bollettini.ts';
import { casuale, Errore, eUfficio, idDa, Servizi, sha256, soloTitolare, soloUfficio, type C, type Env, type Piattaforma, type UtenteCorrente } from './contesto.ts';
import { preparaDb, tx, type Valore } from './db.ts';
import { excelMensile, pdfBollettino, pdfMensile } from './esporta.ts';
import { Mensili } from './mensile.ts';

const BISCOTTO = 'idroore';
const GIORNI_SESSIONE = 120;
const GIORNI_INVITO = 7;

const testo = (max = 300) => z.string().trim().max(max).default('');
const pieno = (messaggio: string, max = 200) => z.string().trim().min(1, messaggio).max(max);
const idO = z.number().int().positive().nullable().default(null);
const zMese = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mese non valido');
const zPassword = z.string().min(8, 'La password deve avere almeno 8 caratteri').max(200);
const zUsername = z.string().trim().min(3, 'Il nome utente deve avere almeno 3 caratteri').max(60).regex(/^[\w.@+-]+$/, 'Nel nome utente niente spazi o accenti');
const zColore = z.string().regex(/^#[0-9a-f]{6}$/i).default('#2742b8');
const zOrario = z.array(z.number().int().min(0).max(1440)).length(7);

const zUtente = z.object({
  nome: pieno('Scrivi il nome', 80), cognome: pieno('Scrivi il cognome', 80), username: zUsername, ruolo: z.enum(['titolare', 'ufficio', 'tecnico']), attivo: z.boolean().default(true), in_mensile: z.boolean().default(true),
  telefono: testo(40), email: testo(200), matricola: testo(40), qualifica: testo(120), data_nascita: zData.nullable().default(null), avs: testo(20).refine((v) => !v || avsValido(v), 'Il numero AVS non è giusto: ha 13 cifre e inizia con 756').transform((v) => formattaAvs(v)), permesso: z.enum(Object.keys(PERMESSI) as [Permesso, ...Permesso[]]).default(''), data_assunzione: zData.nullable().default(null), data_cessazione: zData.nullable().default(null),
  orario: zOrario.nullable().default(null), alias: testo(200), colore: zColore, vacanze_giorni: z.number().min(0).max(60).default(25), vacanze_iniziali: z.number().min(-60).max(200).default(0), ore_iniziali: z.number().min(-500).max(3000).default(0), saldo_dal: zData,
  costo_orario: z.number().min(0).max(1000).nullable().optional(),
});
const zCliente = z.object({ nome: pieno('Scrivi il nome del cliente'), tipo: z.enum(['privato', 'azienda', 'condominio', 'ente']).default('privato'), indirizzo: testo(), citta: testo(), telefono: testo(60), email: testo(), note: testo(4000), tariffa: z.number().min(0).max(10000).nullable().default(null), attivo: z.boolean().default(true) });
const zImpianto = z.object({ cliente_id: z.number().int(), tipo: pieno('Scrivi il tipo di impianto'), marca: testo(), modello: testo(), matricola: testo(), ubicazione: testo(), installato_il: zData.nullable().default(null), periodicita_mesi: z.number().int().min(1).max(240).nullable().default(null), ultima_manutenzione: zData.nullable().default(null), prossima_manutenzione: zData.nullable().default(null), note: testo(4000) });
const zCommessa = z.object({ codice: pieno('Scrivi il codice', 40), descrizione: pieno('Scrivi la descrizione'), cliente_id: idO, indirizzo: testo(), stato: z.enum(['aperta', 'chiusa']).default('aperta'), ore_preventivate: z.number().min(0).nullable().default(null) });
const zIntervento = z.object({
  data: zData, ora: z.string().refine(orarioValido, 'Orario non valido').nullable().default(null), durata_min: z.number().int().min(15).max(1440).default(60), cliente_id: idO, cliente_testo: testo(), indirizzo: testo(), telefono: testo(60), contatto: testo(120), impianto_id: idO, commessa_id: idO,
  tipo_lavoro: z.enum(Object.keys(TIPI_LAVORO) as [TipoLavoro, ...TipoLavoro[]]).default('riparazione'), descrizione: testo(2000), urgente: z.boolean().default(false), stato: z.enum(['pianificato', 'fatto', 'annullato']).default('pianificato'), tecnici: z.array(z.number().int()).max(20).default([]),
  /** il cliente scritto a mano entra anche in anagrafica, con via e telefono */
  salva_cliente: z.boolean().default(false),
});
const zDestinazione = z.object({ cliente_id: idO, cliente_testo: testo(), indirizzo: testo(), contatto: testo(120), telefono: testo(60), nota: testo(500) });
/** L'appuntamento che un tecnico si aggiunge da solo. */
const zDestinazioneNuova = zDestinazione.extend({ uuid: z.string().optional(), data: zData, ora: zIntervento.shape.ora, descrizione: testo(2000), tipo_lavoro: zIntervento.shape.tipo_lavoro });
const zMezzo = z.object({ targa: pieno('Scrivi la targa', 20), modello: testo(), utente_id: idO, note: testo(2000), attivo: z.boolean().default(true) });
const zScadenza = z.object({ utente_id: idO, mezzo_id: idO, tipo: pieno('Scrivi il tipo'), descrizione: testo(), scade_il: zData, fatta: z.boolean().default(false), note: testo(2000) });
const zPicchetto = z.object({ utente_id: z.number().int(), dal: zData, al: zData, note: testo() }).refine((r) => r.dal <= r.al, 'La fine viene prima dell’inizio');
const zAssenza = z.object({
  utente_id: z.number().int().optional(), tipo: z.enum(Object.keys(TIPI_ASSENZA) as [TipoAssenza, ...TipoAssenza[]]), dal: zData, al: zData, minuti: z.number().int().min(15).max(720).nullable().default(null), riferimento: testo(60), note: testo(1000),
}).refine((a) => a.dal <= a.al, 'La fine viene prima dell’inizio').refine((a) => !a.minuti || a.dal === a.al, 'Le ore si indicano solo per un giorno singolo').refine((a) => giorniTra(a.dal, a.al) <= 366, 'Periodo troppo lungo');
const zVoceLibera = z.object({ data: zData, note: testo(500), uuid: z.string().optional() }).and(zVoce);
const zImpostazioni = z.object({
  azienda: z.object({ nome: testo(), indirizzo: testo(), idi: testo(40), telefono: testo(60), email: testo() }),
  orario: z.object({ standard: zOrario, arrotondamento: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30)]), pausaAuto: z.object({ attiva: z.boolean(), dalle: z.string().refine(orarioValido), alle: z.string().refine(orarioValido), minuti: z.number().int().min(0).max(180) }), contatoreA: z.number().int().min(0).max(1200), massimoSettimana: z.number().int().min(1200).max(4200), festePagate: z.array(z.enum(Object.keys(FESTE) as [ChiaveFesta, ...ChiaveFesta[]])) }),
  supplementi: z.object({ contatoreB: z.number().min(0).max(300), serale: z.number().min(0).max(300), notturno: z.number().min(0).max(300), festivo: z.number().min(0).max(300) }),
  pranzi: z.object({ cantiere: z.number().min(0).max(200), ufficio: z.number().min(0).max(200), ristorante: z.number().min(0).max(200) }),
  bollettini: z.object({ registrazioneAutomatica: z.boolean(), giorniIndietro: z.number().int().min(1).max(366) }),
  ai: z.object({ modello: z.enum(Object.keys(MODELLI_AI) as [keyof typeof MODELLI_AI]) }),
});

async function corpo<T extends z.ZodType>(c: C, schema: T): Promise<z.output<T>> {
  const r = schema.safeParse(await c.req.json().catch(() => { throw new Errore(400, 'Richiesta non valida.'); }));
  if (r.success) return r.data;
  const p = r.error.issues[0];
  throw new Errore(400, /^(Invalid|Too|Expected|Unrecognized)/.test(p.message) ? `Controlla il campo “${p.path.join(' ')}”.` : p.message);
}

const bool = (v: unknown) => (typeof v === 'boolean' ? (v ? 1 : 0) : (v as Valore));

export function creaApi(p: Piattaforma) {
  preparaDb(p.db);
  const s = new Servizi(p), db = p.db;
  const men = new Mensili(s), bol = new Bollettini(s, men);
  const app = new Hono<Env>();

  app.onError((e, c) => {
    if (e instanceof Errore) return c.json({ errore: e.message, ...e.extra }, e.stato);
    if (e instanceof z.ZodError) return c.json({ errore: 'Richiesta non valida: controlla le date.' }, 400);
    if (/UNIQUE.*codice/.test(e.message)) return c.json({ errore: 'Questo codice è già usato.' }, 409);
    if (/FOREIGN KEY/.test(e.message)) return c.json({ errore: 'Un dato collegato non esiste più: ricarica la pagina.' }, 409);
    console.error(e);
    return c.json({ errore: 'Errore del server. Riprova; se continua, avvisa chi gestisce il programma.' }, 500 as 502);
  });
  app.notFound((c) => c.json({ errore: 'Non trovato.' }, 404));
  app.use('*', async (c, next) => { await next(); c.header('Cache-Control', c.res.headers.get('Cache-Control') ?? 'no-store'); });

  // Un altro sito non può aggiungere questa intestazione: blocca le richieste fatte a nome dell'utente.
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !c.req.header('X-IdroOre')) throw new Errore(403, 'Richiesta non autorizzata.');
    await next();
  });
  app.use('*', bodyLimit({ maxSize: MAX_FOTO * 3, onError: () => { throw new Errore(413, 'Troppo pesante: carica meno foto alla volta.'); } }));

  // ---- accesso ----

  const vuoto = () => !db.get('SELECT 1 FROM utenti LIMIT 1');
  const apriSessione = async (c: C, id: number) => {
    const token = casuale();
    db.run('DELETE FROM sessioni WHERE scade < ?', s.ora());
    db.run('INSERT INTO sessioni (token_hash, utente_id, creata, scade) VALUES (?,?,?,?)', await sha256(token), id, s.ora(), new Date(p.adesso().getTime() + GIORNI_SESSIONE * 864e5).toISOString());
    setCookie(c, BISCOTTO, token, { httpOnly: true, sameSite: 'Lax', secure: p.https || !!c.env?.fuori, path: '/', maxAge: GIORNI_SESSIONE * 86400 });
  };

  // Freno ai tentativi di password: per nome utente, con attesa crescente.
  const tentativi = new Map<string, { n: number; fino: number }>();
  const frena = (chiave: string) => {
    const t = tentativi.get(chiave), ora = p.adesso().getTime();
    if (t && t.fino > ora) throw new Errore(429, `Troppi tentativi: riprova tra ${Math.ceil((t.fino - ora) / 1000)} secondi.`);
  };
  const sbagliato = (chiave: string) => {
    const n = (tentativi.get(chiave)?.n ?? 0) + 1;
    if (tentativi.size > 5000) tentativi.clear();
    tentativi.set(chiave, { n, fino: n < 5 ? 0 : p.adesso().getTime() + Math.min(2 ** (n - 5) * 15, 900) * 1000 });
  };

  app.get('/stato', (c) => c.json({ daConfigurare: vuoto(), azienda: s.impostazioni().azienda.nome, demo: !!p.demo, app: !!p.app }));

  app.post('/configura', async (c) => {
    const d = await corpo(c, z.object({ azienda: pieno('Scrivi il nome dell’azienda'), nome: pieno('Scrivi il nome', 80), cognome: pieno('Scrivi il cognome', 80), username: zUsername, password: zPassword }));
    if (!vuoto()) throw new Errore(403, 'Il programma è già configurato.');
    if (c.env?.fuori) throw new Errore(403, 'Il primo avvio si fa sul PC dell’ufficio.');
    const hash = await p.password.cifra(d.password);
    if (!vuoto()) throw new Errore(403, 'Il programma è già configurato.');
    const id = db.run(`INSERT INTO utenti (nome, cognome, username, ruolo, password_hash, in_mensile, saldo_dal, creato_il) VALUES (?,?,?,'titolare',?,0,?,?)`, d.nome, d.cognome, d.username, hash, s.oggi(), s.ora()).id;
    s.scriviImpostazione('azienda', { ...s.impostazioni().azienda, nome: d.azienda });
    s.annota({ id }, 'configurato', 'programma', null);
    await apriSessione(c, id);
    return c.json({ ok: true });
  });

  app.post('/entra', async (c) => {
    const d = await corpo(c, z.object({ username: z.string().trim().max(200), password: z.string().max(200) }));
    const chiave = d.username.toLowerCase();
    frena(chiave);
    const u = db.get<{ id: number; password_hash: string | null }>('SELECT id, password_hash FROM utenti WHERE username = ? AND attivo = 1', d.username);
    // Si verifica comunque qualcosa, così il tempo di risposta non rivela se il nome esiste.
    const ok = await p.password.verifica(d.password, u?.password_hash ?? 'nessuna');
    if (!u || !ok) { sbagliato(chiave); throw new Errore(401, 'Nome utente o password sbagliati.'); }
    tentativi.delete(chiave);
    await apriSessione(c, u.id);
    return c.json({ ok: true });
  });

  const invito = async (token: string) => {
    const i = db.get<{ utente_id: number; nome: string; cognome: string; username: string }>('SELECT i.utente_id, u.nome, u.cognome, u.username FROM inviti i JOIN utenti u ON u.id = i.utente_id WHERE i.token_hash = ? AND i.scade > ? AND u.attivo = 1', await sha256(token), s.ora());
    if (!i) throw new Errore(404, 'Questo invito è scaduto o già usato: chiedine uno nuovo all’ufficio.');
    return i;
  };
  app.get('/invito/:token', async (c) => { const i = await invito(c.req.param('token')); return c.json({ nome: i.nome, username: i.username, azienda: s.impostazioni().azienda.nome, app: !!p.app }); });
  app.post('/invito/:token', async (c) => {
    const i = await invito(c.req.param('token'));
    const { password } = await corpo(c, z.object({ password: zPassword }));
    db.run('UPDATE utenti SET password_hash = ? WHERE id = ?', await p.password.cifra(password), i.utente_id);
    db.run('DELETE FROM inviti WHERE utente_id = ?', i.utente_id);
    db.run('DELETE FROM sessioni WHERE utente_id = ?', i.utente_id);
    s.annota({ id: i.utente_id }, 'invito accettato', 'utente', i.utente_id);
    await apriSessione(c, i.utente_id);
    return c.json({ ok: true });
  });

  // Da qui in poi serve essere entrati.
  app.use('*', async (c, next) => {
    let io: UtenteCorrente | undefined;
    const campi = 'u.id, u.nome, u.cognome, u.username, u.ruolo, u.in_mensile';
    if (p.demo) io = db.get(`SELECT ${campi} FROM utenti u WHERE id = ?`, p.demo.utente());
    else {
      const token = getCookie(c, BISCOTTO);
      if (token) io = db.get(`SELECT ${campi} FROM sessioni s JOIN utenti u ON u.id = s.utente_id WHERE s.token_hash = ? AND s.scade > ? AND u.attivo = 1`, await sha256(token), s.ora());
    }
    if (!io) throw new Errore(401, 'Devi entrare con nome utente e password.');
    c.set('io', io);
    await next();
  });

  app.post('/esci', async (c) => {
    const token = getCookie(c, BISCOTTO);
    if (token) db.run('DELETE FROM sessioni WHERE token_hash = ?', await sha256(token));
    deleteCookie(c, BISCOTTO, { path: '/' });
    return c.json({ ok: true });
  });
  app.post('/password', async (c) => {
    const d = await corpo(c, z.object({ attuale: z.string().max(200), nuova: zPassword }));
    const io = c.get('io'), chiave = `cambio:${io.id}`;
    frena(chiave);
    if (!(await p.password.verifica(d.attuale, db.get<{ h: string | null }>('SELECT password_hash h FROM utenti WHERE id = ?', io.id)?.h ?? 'nessuna'))) { sbagliato(chiave); throw new Errore(400, 'La password attuale non è giusta.'); }
    db.run('UPDATE utenti SET password_hash = ? WHERE id = ?', await p.password.cifra(d.nuova), io.id);
    db.run('DELETE FROM sessioni WHERE utente_id = ? AND token_hash <> ?', io.id, await sha256(getCookie(c, BISCOTTO) ?? ''));
    s.annota(io, 'password cambiata', 'utente', io.id);
    return c.json({ ok: true });
  });

  /** Dati che servono a ogni schermata: chi sono, i colleghi, le regole. */
  app.get('/io', (c) => {
    const io = c.get('io'), imp = s.impostazioni();
    return c.json({
      io: { ...io, in_mensile: !!io.in_mensile }, oggi: s.oggi(), demo: !!p.demo, letturaAttiva: p.lettore.attivo(), azienda: imp.azienda.nome, telefoni: !!p.collegamento, orario: imp.orario, supplementi: imp.supplementi, giorniIndietro: imp.bollettini.giorniIndietro,
      colleghi: db.all('SELECT id, nome, cognome, colore, ruolo, attivo, in_mensile FROM utenti ORDER BY cognome, nome').map((u) => ({ ...u, attivo: !!u.attivo, in_mensile: !!u.in_mensile })),
    });
  });

  // ---- bollettini ----

  const numeri = (v: string | undefined) => (v && /^\d+$/.test(v) ? +v : undefined);
  app.get('/bollettini', (c) => {
    const q = c.req.query();
    return c.json(bol.elenco(c.get('io'), { stato: q.stato || undefined, utente: numeri(q.utente), cliente: numeri(q.cliente), commessa: numeri(q.commessa), dal: q.dal || undefined, al: q.al || undefined, q: q.q?.trim() || undefined, pagina: numeri(q.pagina) || 1, perPagina: numeri(q.perPagina) }));
  });
  app.get('/bollettini/:id', (c) => c.json(bol.dettaglio(idDa(c), c.get('io'))));

  const foto = async (c: C) => {
    const f = await c.req.parseBody({ all: true }).catch(() => { throw new Errore(400, 'Le foto non sono arrivate intere: riprova.'); });
    const file = [f.foto].flat().filter((x): x is File => x instanceof Blob);
    return { campi: f, foto: await Promise.all(file.map(async (x) => new Uint8Array(await x.arrayBuffer()))) };
  };
  const uuidDa = (v: unknown) => (typeof v === 'string' && /^[\w-]{8,64}$/.test(v) ? v : null);

  app.post('/bollettini/foto', async (c) => {
    const f = await foto(c);
    return c.json(await bol.creaDaFoto(c.get('io'), uuidDa(f.campi.uuid), f.foto, numeri(String(f.campi.intervento_id ?? '')) ?? null), 201);
  });
  app.post('/bollettini/approva', async (c) => { soloUfficio(c); return c.json({ approvati: bol.approva((await corpo(c, z.object({ ids: z.array(z.number().int()).max(500) }))).ids, c.get('io')) }); });
  app.post('/bollettini', async (c) => {
    const d = await corpo(c, z.object({ uuid: z.string().optional(), origine: z.enum(['digitale', 'manuale']).default('digitale') }).and(zBollettino));
    return c.json({ id: await bol.crea(c.get('io'), uuidDa(d.uuid), d, d.origine) }, 201);
  });
  app.put('/bollettini/:id', async (c) => { await bol.modifica(idDa(c), c.get('io'), await corpo(c, zBollettino)); return c.json({ ok: true }); });
  app.post('/bollettini/:id/foto', async (c) => { await bol.aggiungiFoto(idDa(c), c.get('io'), (await foto(c)).foto); return c.json({ ok: true }); });
  app.post('/bollettini/:id/rileggi', (c) => { bol.rileggi(idDa(c), c.get('io')); return c.json({ ok: true }); });
  app.post('/bollettini/:id/riapri', (c) => { soloUfficio(c); bol.riapri(idDa(c), c.get('io')); return c.json({ ok: true }); });
  app.post('/bollettini/:id/annulla', (c) => { bol.annulla(idDa(c), c.get('io')); return c.json({ ok: true }); });

  const fileRisposta = (c: C, dati: Uint8Array, mime: string, nome?: string, cache = 'no-store') => {
    c.header('Content-Type', mime);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', cache);
    if (nome) c.header('Content-Disposition', `attachment; filename="${nome.replace(/[^\w .-]/g, '_')}"`);
    return c.body(dati as unknown as ArrayBuffer);
  };
  app.get('/allegati/:id', async (c) => {
    const a = db.get('SELECT * FROM allegati WHERE id = ?', idDa(c));
    if (!a || !bol.puoVedere(a.bollettino_id, c.get('io'))) throw new Errore(404, 'Foto non trovata.');
    const dati = await p.file.leggi(a.chiave);
    if (!dati) throw new Errore(404, 'La foto non è più sul server.');
    return fileRisposta(c, dati, a.mime, undefined, 'private, max-age=31536000, immutable');
  });
  app.get('/bollettini/:id/pdf', async (c) => {
    const b = bol.dettaglio(idDa(c), c.get('io'));
    const f = db.get("SELECT chiave FROM allegati WHERE bollettino_id = ? AND tipo = 'firma'", b.id);
    const persone = new Map(db.all<{ id: number; nome: string; cognome: string }>('SELECT id, nome, cognome FROM utenti').map((u) => [u.id, nomeCompleto(u)]));
    return fileRisposta(c, pdfBollettino(b, s.impostazioni(), (id) => persone.get(id) ?? '', f ? await p.file.leggi(f.chiave) : null), 'application/pdf', `Bollettino ${b.numero.replace('/', '-')}.pdf`);
  });

  // ---- ore senza bollettino ----

  const suVoce = (c: C, utente: number, data: string) => {
    const io = c.get('io');
    if (!eUfficio(io)) {
      if (utente !== io.id) throw new Errore(403, 'Puoi inserire solo le tue ore.');
      if (giorniTra(data, s.oggi()) > s.impostazioni().bollettini.giorniIndietro) throw new Errore(400, 'È passato troppo tempo: chiedi all’ufficio.');
    }
    if (data > s.oggi()) throw new Errore(400, 'Non si possono registrare ore nel futuro.');
    s.pretendiAperto(data);
  };
  const voceEsistente = (c: C) => {
    const v = db.get<VoceOre>('SELECT * FROM voci_ore WHERE id = ? AND bollettino_id IS NULL', idDa(c));
    if (!v) throw new Errore(404, 'Voce non trovata: le ore di un bollettino si correggono dal bollettino.');
    suVoce(c, v.utente_id, v.data);
    return v;
  };
  app.get('/ore', (c) => {
    const utente = numeri(c.req.query('utente')) ?? c.get('io').id, data = zData.parse(c.req.query('data'));
    if (utente !== c.get('io').id) soloUfficio(c);
    return c.json(men.voci(data, data, utente).map((v) => ({ ...v, cliente: v.bollettino_id ? clientiDi([v.bollettino_id]) : '' })));
  });
  app.post('/ore', async (c) => {
    const d = await corpo(c, zVoceLibera);
    suVoce(c, d.utente_id, d.data);
    if (!d.minuti) throw new Errore(400, 'Scrivi le ore.');
    const uuid = uuidDa(d.uuid), gia = uuid && db.get<{ id: number }>('SELECT id FROM voci_ore WHERE client_uuid = ? AND utente_id = ?', uuid, d.utente_id);
    if (gia) return c.json({ id: gia.id });
    const id = db.run('INSERT INTO voci_ore (utente_id, data, tipo, inizio, fine, pausa_min, minuti, note, client_uuid, da_confermare) VALUES (?,?,?,?,?,?,?,?,?,?)', d.utente_id, d.data, d.tipo, d.inizio, d.fine, d.pausa_min, d.minuti, d.note, uuid, eUfficio(c.get('io')) ? 0 : 1).id;
    s.annota(c.get('io'), 'inserite', 'ore', id, d);
    return c.json({ id }, 201);
  });
  app.put('/ore/:id', async (c) => {
    const v = voceEsistente(c), d = await corpo(c, zVoceLibera);
    suVoce(c, d.utente_id, d.data);
    if (!d.minuti) throw new Errore(400, 'Scrivi le ore.');
    db.run('UPDATE voci_ore SET utente_id=?, data=?, tipo=?, inizio=?, fine=?, pausa_min=?, minuti=?, note=?, da_confermare=? WHERE id=?', d.utente_id, d.data, d.tipo, d.inizio, d.fine, d.pausa_min, d.minuti, d.note, eUfficio(c.get('io')) ? 0 : 1, v.id);
    s.annota(c.get('io'), 'modificate', 'ore', v.id, { prima: v, dopo: d });
    return c.json({ ok: true });
  });
  app.delete('/ore/:id', (c) => { const v = voceEsistente(c); db.run('DELETE FROM voci_ore WHERE id = ?', v.id); s.annota(c.get('io'), 'eliminate', 'ore', v.id, { prima: v }); return c.json({ ok: true }); });

  app.post('/ore/conferma', async (c) => {
    soloUfficio(c);
    const { ids } = await corpo(c, z.object({ ids: z.array(z.number().int()).max(500) }));
    for (const id of ids) if (db.run('UPDATE voci_ore SET da_confermare = 0 WHERE id = ? AND da_confermare = 1', id).changes) s.annota(c.get('io'), 'confermate', 'ore', id);
    return c.json({ ok: true });
  });

  app.put('/pranzo', async (c) => {
    const d = await corpo(c, z.object({ utente_id: z.number().int().optional(), data: zData, dove: z.enum(Object.keys(LUOGHI_PRANZO) as [LuogoPranzo, ...LuogoPranzo[]]).nullable(), pagato_da: testo(120) })), utente = d.utente_id ?? c.get('io').id;
    suVoce(c, utente, d.data);
    men.segnaPranzo(utente, d.data, d.dove, d.pagato_da);
    s.annota(c.get('io'), d.dove ? 'segnato' : 'tolto', 'pranzo', null, { utente_id: utente, data: d.data, dove: d.dove, ...(d.pagato_da ? { pagato_da: d.pagato_da } : {}) });
    return c.json({ ok: true });
  });

  // ---- mensile ----

  const clientiDi = (ids: number[]) => ids.map((id) => { const b = db.get('SELECT coalesce(c.nome, b.cliente_testo) AS n FROM bollettini b LEFT JOIN clienti c ON c.id = b.cliente_id WHERE b.id = ?', id); return b?.n || 'senza cliente'; }).join(', ');
  const mese = (c: C, v = c.req.query('mese')) => { const r = zMese.safeParse(v); if (!r.success) throw new Errore(400, 'Mese non valido.'); return r.data; };
  const personaDelMese = (c: C) => { const io = c.get('io'), u = numeri(c.req.query('utente')); if (eUfficio(io)) return u; if (u && u !== io.id) throw new Errore(403, 'Puoi vedere solo il tuo mese.'); return io.id; };

  app.get('/mensile', (c) => c.json(men.mese(mese(c), personaDelMese(c))));
  app.get('/mensile/excel', async (c) => { soloUfficio(c); const m = mese(c); return fileRisposta(c, await excelMensile(men.mese(m, personaDelMese(c)), s.impostazioni(), clientiDi), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `Ore ${m}.xlsx`); });
  app.get('/mensile/pdf', (c) => { const m = mese(c); return fileRisposta(c, pdfMensile(men.mese(m, personaDelMese(c)), s.impostazioni(), clientiDi), 'application/pdf', `Ore ${m}.pdf`); });
  app.post('/mensile/conferma', async (c) => { men.conferma(mese(c, (await corpo(c, z.object({ mese: zMese }))).mese), c.get('io')); return c.json({ ok: true }); });
  app.post('/mensile/chiudi', async (c) => { soloUfficio(c); men.chiudi((await corpo(c, z.object({ mese: zMese }))).mese, c.get('io')); return c.json({ ok: true }); });
  app.post('/mensile/riapri', async (c) => { soloTitolare(c); men.riapri((await corpo(c, z.object({ mese: zMese }))).mese, c.get('io')); return c.json({ ok: true }); });

  // ---- assenze e saldi ----

  app.get('/assenze', (c) => {
    const io = c.get('io'), q = c.req.query();
    const dal = q.dal || `${s.oggi().slice(0, 4)}-01-01`, al = q.al || '9999-12-31', mie = !eUfficio(io) || q.mie;
    return c.json(db.all(`SELECT * FROM assenze WHERE al >= ? AND dal <= ? ${mie ? 'AND utente_id = ?' : ''} ORDER BY stato = 'richiesta' DESC, dal DESC`, dal, al, ...(mie ? [io.id] : [])));
  });
  app.get('/assenze/saldi', (c) => { const io = c.get('io'); return c.json(men.saldi(eUfficio(io) && !c.req.query('mie') ? undefined : io.id)); });
  const mesiTra = (dal: string, al: string) => { const out = [dal]; for (let d = `${dal.slice(0, 7)}-01`; d <= al; d = aggiungiMesi(d, 1)) out.push(d); return out; };
  const senzaDoppioni = (utente: number, dal: string, al: string, minuti: number | null, salvo = 0) => {
    const a = db.get("SELECT * FROM assenze WHERE utente_id = ? AND id <> ? AND stato <> 'rifiutata' AND al >= ? AND dal <= ? AND (minuti IS NULL OR ? IS NULL)", utente, salvo, dal, al, minuti);
    if (a) throw new Errore(409, `C’è già un’assenza dal ${dataBreve(a.dal)} al ${dataBreve(a.al)}.`);
  };
  app.post('/assenze', async (c) => {
    const io = c.get('io'), d = await corpo(c, zAssenza), utente = d.utente_id ?? io.id;
    if (utente !== io.id) soloUfficio(c);
    s.pretendiAperto(...mesiTra(d.dal, d.al));
    senzaDoppioni(utente, d.dal, d.al, d.minuti);
    // Malattia e infortunio si comunicano, non si chiedono: valgono subito. Il resto lo approva l'ufficio.
    const subito = eUfficio(io) || ['malattia', 'infortunio_prof', 'infortunio_nonprof'].includes(d.tipo);
    const id = db.run('INSERT INTO assenze (utente_id, tipo, dal, al, minuti, stato, riferimento, note, creato_il, deciso_da, deciso_il) VALUES (?,?,?,?,?,?,?,?,?,?,?)', utente, d.tipo, d.dal, d.al, d.minuti, subito ? 'approvata' : 'richiesta', d.riferimento, d.note, s.ora(), eUfficio(io) ? io.id : null, eUfficio(io) ? s.ora() : null).id;
    s.annota(io, subito ? 'inserita' : 'richiesta', 'assenza', id, d);
    return c.json({ id, stato: subito ? 'approvata' : 'richiesta' }, 201);
  });
  const assenza = (c: C) => {
    const a = db.get('SELECT * FROM assenze WHERE id = ?', idDa(c)), io = c.get('io');
    if (!a || (!eUfficio(io) && a.utente_id !== io.id)) throw new Errore(404, 'Assenza non trovata.');
    s.pretendiAperto(...mesiTra(a.dal, a.al));
    return a;
  };
  app.put('/assenze/:id', async (c) => {
    soloUfficio(c);
    const a = assenza(c), d = await corpo(c, zAssenza);
    s.pretendiAperto(...mesiTra(d.dal, d.al));
    senzaDoppioni(a.utente_id, d.dal, d.al, d.minuti, a.id);
    db.run('UPDATE assenze SET tipo=?, dal=?, al=?, minuti=?, riferimento=?, note=? WHERE id=?', d.tipo, d.dal, d.al, d.minuti, d.riferimento, d.note, a.id);
    s.annota(c.get('io'), 'modificata', 'assenza', a.id, { prima: a, dopo: d });
    return c.json({ ok: true });
  });
  app.post('/assenze/:id/decidi', async (c) => {
    soloUfficio(c);
    const a = assenza(c), d = await corpo(c, z.object({ approva: z.boolean(), motivo: testo(500) }));
    db.run('UPDATE assenze SET stato = ?, motivo_rifiuto = ?, deciso_da = ?, deciso_il = ? WHERE id = ?', d.approva ? 'approvata' : 'rifiutata', d.approva ? '' : d.motivo, c.get('io').id, s.ora(), a.id);
    s.annota(c.get('io'), d.approva ? 'approvata' : 'rifiutata', 'assenza', a.id, d.motivo ? { motivo: d.motivo } : undefined);
    return c.json({ ok: true });
  });
  app.delete('/assenze/:id', (c) => {
    const a = assenza(c);
    if (!eUfficio(c.get('io')) && a.stato === 'approvata') throw new Errore(403, 'È già approvata: per toglierla chiama l’ufficio.');
    db.run('DELETE FROM assenze WHERE id = ?', a.id);
    s.annota(c.get('io'), 'eliminata', 'assenza', a.id, { prima: a });
    return c.json({ ok: true });
  });

  // Correzioni dei saldi: ore pagate a fine anno, giorni riconosciuti, riporti.
  app.get('/movimenti', (c) => {
    const io = c.get('io'), utente = eUfficio(io) ? numeri(c.req.query('utente')) : io.id;
    return c.json(utente ? db.all('SELECT * FROM movimenti WHERE utente_id = ? ORDER BY data DESC, id DESC', utente) : db.all('SELECT * FROM movimenti ORDER BY data DESC, id DESC LIMIT 200'));
  });
  app.post('/movimenti', async (c) => {
    soloUfficio(c);
    const d = await corpo(c, z.object({ utente_id: z.number().int(), data: zData, conto: z.enum(['vacanze', 'A', 'B']), minuti: z.number().int().min(-300000).max(300000).refine((m) => m !== 0, 'Scrivi quante ore o giorni'), motivo: pieno('Scrivi il motivo') }));
    const id = db.run('INSERT INTO movimenti (utente_id, data, conto, minuti, motivo, creato_il) VALUES (?,?,?,?,?,?)', d.utente_id, d.data, d.conto, d.minuti, d.motivo, s.ora()).id;
    s.annota(c.get('io'), 'inserita', 'correzione saldo', id, d);
    return c.json({ id }, 201);
  });
  app.delete('/movimenti/:id', (c) => {
    soloUfficio(c);
    const m = db.get('SELECT * FROM movimenti WHERE id = ?', idDa(c));
    if (!m) throw new Errore(404, 'Correzione non trovata.');
    db.run('DELETE FROM movimenti WHERE id = ?', m.id);
    s.annota(c.get('io'), 'eliminata', 'correzione saldo', m.id, { prima: m });
    return c.json({ ok: true });
  });

  // ---- anagrafiche (stesso schema per tutte) ----

  function anagrafica(percorso: string, tabella: string, nome: string, schema: z.ZodObject<any> | z.ZodType, leggi: (c: C) => unknown[], dopo?: (id: number, d: any) => void) {
    app.get(`/${percorso}`, (c) => c.json(leggi(c)));
    const scrivi = async (c: C, id: number | null) => {
      soloUfficio(c);
      const { tecnici, salva_cliente, ...d } = (await corpo(c, schema)) as Record<string, any>;
      const r = tx(db, () => {
        let n = id;
        if (salva_cliente && !d.cliente_id && d.cliente_testo) {
          d.cliente_id = db.run('INSERT INTO clienti (nome, indirizzo, telefono) VALUES (?,?,?)', d.cliente_testo, d.indirizzo, d.telefono).id;
          d.cliente_testo = '';
          s.annota(c.get('io'), 'creato', 'cliente', d.cliente_id);
        }
        const campi = Object.keys(d), valori = campi.map((k) => bool(d[k]));
        if (n) { if (!db.run(`UPDATE ${tabella} SET ${campi.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...valori, n).changes) throw new Errore(404, 'Non trovato.'); }
        else n = db.run(`INSERT INTO ${tabella} (${campi.join(', ')}) VALUES (${campi.map(() => '?').join(', ')})`, ...valori).id;
        dopo?.(n, { ...d, tecnici });
        s.annota(c.get('io'), id ? 'modificato' : 'creato', nome, n, d);
        return n;
      });
      return c.json({ id: r }, id ? 200 : 201);
    };
    app.post(`/${percorso}`, (c) => scrivi(c, null));
    app.put(`/${percorso}/:id`, (c) => scrivi(c, idDa(c)));
    app.delete(`/${percorso}/:id`, (c) => {
      soloUfficio(c);
      const id = idDa(c), prima = db.get(`SELECT * FROM ${tabella} WHERE id = ?`, id);
      if (!prima) throw new Errore(404, 'Non trovato.');
      // Un cliente o una commessa con dei bollettini si disattiva: cancellarlo toglierebbe il nome dallo storico.
      const chiave = { clienti: 'cliente_id', commesse: 'commessa_id' }[tabella];
      if (chiave && db.get(`SELECT 1 FROM bollettini WHERE ${chiave} = ?`, id)) throw new Errore(409, `Ci sono bollettini collegati: ${tabella === 'clienti' ? 'disattivalo' : 'chiudila'} invece di eliminare.`);
      db.run(`DELETE FROM ${tabella} WHERE id = ?`, id);
      s.annota(c.get('io'), 'eliminato', nome, id, { prima });
      return c.json({ ok: true });
    });
  }

  const senza = (r: Record<string, any>, ...campi: string[]) => { for (const k of campi) delete r[k]; return r; };
  anagrafica('clienti', 'clienti', 'cliente', zCliente, (c) => db.all('SELECT * FROM clienti ORDER BY nome COLLATE NOCASE').map((r) => { r.attivo = !!r.attivo; return eUfficio(c.get('io')) ? r : senza(r, 'tariffa', 'note', 'email'); }));
  anagrafica('impianti', 'impianti', 'impianto', zImpianto, (c) => db.all(`SELECT i.*, c.nome AS cliente FROM impianti i JOIN clienti c ON c.id = i.cliente_id ${numeri(c.req.query('cliente')) ? 'WHERE i.cliente_id = ?' : ''} ORDER BY i.prossima_manutenzione IS NULL, i.prossima_manutenzione`, ...(numeri(c.req.query('cliente')) ? [numeri(c.req.query('cliente'))!] : [])),
    // Con periodicità e ultima manutenzione la prossima si calcola da sola.
    (id, d) => { if (d.periodicita_mesi && d.ultima_manutenzione && !d.prossima_manutenzione) db.run('UPDATE impianti SET prossima_manutenzione = ? WHERE id = ?', aggiungiMesi(d.ultima_manutenzione, d.periodicita_mesi), id); });
  anagrafica('commesse', 'commesse', 'commessa', zCommessa, () => db.all(`SELECT m.*, c.nome AS cliente, (SELECT coalesce(sum(v.minuti),0) FROM voci_ore v JOIN bollettini b ON b.id = v.bollettino_id WHERE b.commessa_id = m.id AND b.stato IN ('registrato','approvato')) AS minuti FROM commesse m LEFT JOIN clienti c ON c.id = m.cliente_id ORDER BY m.stato, m.codice DESC`));
  anagrafica('mezzi', 'mezzi', 'mezzo', zMezzo, (c) => { soloUfficio(c); return db.all('SELECT * FROM mezzi ORDER BY attivo DESC, targa').map((r) => ({ ...r, attivo: !!r.attivo })); });
  const scadenze = (dove = '1=1', ...v: Valore[]) => db.all<Scadenza>(`SELECT *, (SELECT targa FROM mezzi m WHERE m.id = scadenze.mezzo_id) AS targa FROM scadenze WHERE ${dove} ORDER BY scade_il`, ...v).map((r) => ({ ...r, fatta: !!r.fatta }));
  anagrafica('scadenze', 'scadenze', 'scadenza', zScadenza, (c) => (eUfficio(c.get('io')) ? scadenze() : scadenze('utente_id = ?', c.get('io').id)));
  anagrafica('picchetto', 'picchetto', 'picchetto', zPicchetto, (c) => db.all('SELECT * FROM picchetto WHERE al >= ? AND dal <= ? ORDER BY dal', c.req.query('dal') || '0000', c.req.query('al') || '9999'));

  const interventi = (dove: string, ...v: Valore[]): Intervento[] => db.all(`SELECT i.*, coalesce(c.nome, i.cliente_testo) AS cliente, c.telefono AS c_tel, c.indirizzo AS c_ind, c.citta AS c_citta FROM interventi i LEFT JOIN clienti c ON c.id = i.cliente_id WHERE ${dove} ORDER BY i.data, i.ora IS NULL, i.ora, i.id`, ...v).map((r) => ({
    ...senza(r, ''), telefono: r.telefono || r.c_tel || '', indirizzo: r.indirizzo || [r.c_ind, r.c_citta].filter(Boolean).join(', '), urgente: !!r.urgente,
    tecnici: db.all<{ utente_id: number }>('SELECT utente_id FROM intervento_tecnici WHERE intervento_id = ?', r.id).map((t) => t.utente_id),
    bollettini: db.all<{ id: number }>("SELECT id FROM bollettini WHERE intervento_id = ? AND stato <> 'annullato'", r.id).map((b) => b.id),
    foto: db.all('SELECT id, utente_id FROM foto_interventi WHERE intervento_id = ? ORDER BY id', r.id), modifica: r.modifica ? JSON.parse(r.modifica) : null,
  }) as unknown as Intervento);
  const MIO = "EXISTS (SELECT 1 FROM intervento_tecnici t WHERE t.intervento_id = i.id AND t.utente_id = ?)";
  anagrafica('interventi', 'interventi', 'intervento', zIntervento, (c) => {
    const io = c.get('io'), dal = c.req.query('dal') || lunediDi(s.oggi()), al = c.req.query('al') || aggiungiGiorni(dal, 6);
    return eUfficio(io) ? interventi("i.stato <> 'annullato' AND i.data BETWEEN ? AND ?", dal, al) : interventi(`i.stato <> 'annullato' AND i.data BETWEEN ? AND ? AND ${MIO}`, dal, al, io.id);
  }, (id, d) => { db.run('DELETE FROM intervento_tecnici WHERE intervento_id = ?', id); for (const t of new Set(d.tecnici as number[])) db.run('INSERT INTO intervento_tecnici (intervento_id, utente_id) VALUES (?,?)', id, t); });

  // Destinazioni: anche il tecnico ne aggiunge una o cambia la sua. Vale subito, e l'ufficio la trova da confermare.
  const interventoDi = (c: C, id = idDa(c)): Intervento => {
    const io = c.get('io'), i = interventi("i.id = ? AND i.stato <> 'annullato'", id)[0];
    if (!i || (!eUfficio(io) && !i.tecnici.includes(io.id))) throw new Errore(404, 'Appuntamento non trovato: forse l’ufficio l’ha spostato.');
    return i;
  };
  const scriviDestinazione = (id: number, d: Destinazione, modifica: ModificaDestinazione | null) =>
    db.run('UPDATE interventi SET cliente_id = ?, cliente_testo = ?, indirizzo = ?, contatto = ?, telefono = ?, modifica = ? WHERE id = ?', d.cliente_id, d.cliente_id ? '' : d.cliente_testo, d.indirizzo, d.contatto, d.telefono, modifica && JSON.stringify(modifica), id);
  app.post('/destinazioni', async (c) => {
    const io = c.get('io'), d = await corpo(c, zDestinazioneNuova), uuid = uuidDa(d.uuid);
    const gia = uuid && db.get<{ id: number }>('SELECT id FROM interventi WHERE client_uuid = ?', uuid);
    if (gia) return c.json({ id: gia.id });
    if (!d.cliente_id && !d.cliente_testo && !d.indirizzo) throw new Errore(400, 'Scrivi il cliente o la via.');
    const id = tx(db, () => {
      const n = db.run('INSERT INTO interventi (data, ora, tipo_lavoro, descrizione, creato_da, client_uuid) VALUES (?,?,?,?,?,?)', d.data, d.ora, d.tipo_lavoro, d.descrizione, io.id, uuid).id;
      scriviDestinazione(n, d, eUfficio(io) ? null : { da: io.id, quando: s.ora(), nuovo: true, nota: d.nota, prima: null });
      if (!eUfficio(io) || io.in_mensile) db.run('INSERT INTO intervento_tecnici (intervento_id, utente_id) VALUES (?,?)', n, io.id);
      s.annota(io, 'creato', 'intervento', n, d);
      return n;
    });
    return c.json({ id }, 201);
  });
  app.put('/destinazioni/:id', async (c) => {
    const io = c.get('io'), i = interventoDi(c), d = await corpo(c, zDestinazione);
    if (!d.cliente_id && !d.cliente_testo && !d.indirizzo) throw new Errore(400, 'Scrivi il cliente o la via.');
    const prima = { cliente_id: i.cliente_id, cliente: i.cliente, cliente_testo: i.cliente_testo, indirizzo: i.indirizzo, contatto: i.contatto, telefono: i.telefono };
    const uguali = (a: Destinazione, b: Destinazione) => a.cliente_id === b.cliente_id && (!!a.cliente_id || a.cliente_testo === b.cliente_testo) && a.indirizzo === b.indirizzo && a.contatto === b.contatto && a.telefono === b.telefono;
    if (uguali(prima, d)) return c.json({ ok: true });
    // Dopo più cambi si confronta sempre con quello che aveva scritto l'ufficio.
    const originale = i.modifica ? i.modifica.prima : prima, tornata = originale && uguali(originale, d);
    scriviDestinazione(i.id, d, eUfficio(io) || tornata ? null : { da: io.id, quando: s.ora(), nuovo: i.modifica?.nuovo ?? false, nota: d.nota, prima: originale });
    s.annota(io, 'destinazione cambiata', 'intervento', i.id, { prima, dopo: d });
    return c.json({ ok: true });
  });
  app.post('/destinazioni/:id/conferma', (c) => {
    soloUfficio(c);
    const i = interventoDi(c);
    db.run('UPDATE interventi SET modifica = NULL WHERE id = ?', i.id);
    s.annota(c.get('io'), 'destinazione confermata', 'intervento', i.id);
    return c.json({ ok: true });
  });
  app.post('/destinazioni/:id/ripristina', (c) => {
    soloUfficio(c);
    const i = interventoDi(c);
    if (!i.modifica) throw new Errore(409, 'La destinazione è già stata confermata.');
    if (i.modifica.prima) scriviDestinazione(i.id, i.modifica.prima, null);
    else if (i.bollettini.length) throw new Errore(409, 'C’è già un bollettino su questo appuntamento: confermalo, oppure annulla prima il bollettino.');
    else db.run("UPDATE interventi SET stato = 'annullato', modifica = NULL WHERE id = ?", i.id);
    s.annota(c.get('io'), i.modifica.prima ? 'destinazione rimessa com’era' : 'annullato', 'intervento', i.id, { prima: i.modifica });
    return c.json({ ok: true });
  });

  app.post('/interventi/:id/foto', async (c) => {
    const i = interventoDi(c), f = (await foto(c)).foto;
    if (!f.length) throw new Errore(400, 'Scegli almeno una foto.');
    if (i.foto.length + f.length > 40) throw new Errore(400, 'Ci sono già troppe foto su questo appuntamento.');
    for (const x of f) {
      if (db.get('SELECT 1 FROM foto_interventi WHERE intervento_id = ? AND sha256 = ?', i.id, await sha256(x))) continue;
      const a = await bol.archivia(x);
      db.run('INSERT INTO foto_interventi (intervento_id, utente_id, mime, chiave, sha256, creato_il) VALUES (?,?,?,?,?,?)', i.id, c.get('io').id, a.mime, a.chiave, a.sha, s.ora());
    }
    s.annota(c.get('io'), 'foto aggiunta', 'intervento', i.id);
    return c.json({ ok: true });
  });
  const fotoIntervento = (c: C) => {
    const f = db.get('SELECT * FROM foto_interventi WHERE id = ?', idDa(c));
    if (!f) throw new Errore(404, 'Foto non trovata.');
    interventoDi(c, f.intervento_id);
    return f;
  };
  app.get('/foto-interventi/:id', async (c) => {
    const f = fotoIntervento(c), dati = await p.file.leggi(f.chiave);
    if (!dati) throw new Errore(404, 'La foto non è più sul server.');
    return fileRisposta(c, dati, f.mime, undefined, 'private, max-age=31536000, immutable');
  });
  app.delete('/foto-interventi/:id', (c) => {
    const f = fotoIntervento(c);
    if (!eUfficio(c.get('io')) && f.utente_id !== c.get('io').id) throw new Errore(403, 'Puoi togliere solo le foto che hai messo tu.');
    db.run('DELETE FROM foto_interventi WHERE id = ?', f.id);
    s.annota(c.get('io'), 'foto tolta', 'intervento', f.intervento_id);
    return c.json({ ok: true });
  });

  app.get('/da-confermare', (c) => {
    soloUfficio(c);
    const r: DaConfermare = {
      bollettini: bol.daConfermare(), destinazioni: interventi("i.modifica IS NOT NULL AND i.stato <> 'annullato'"),
      ore: db.all<VoceOre>('SELECT * FROM voci_ore WHERE da_confermare = 1 AND bollettino_id IS NULL ORDER BY data DESC, id DESC LIMIT 200'),
    };
    return c.json(r);
  });

  // ---- personale ----

  app.get('/utenti', (c) => {
    soloUfficio(c);
    const titolare = c.get('io').ruolo === 'titolare';
    return c.json(db.all('SELECT * FROM utenti ORDER BY attivo DESC, cognome, nome').map((u) => ({ ...senza(u, titolare ? '' : 'costo_orario'), password_hash: undefined, ha_password: !!u.password_hash, attivo: !!u.attivo, in_mensile: !!u.in_mensile, orario: u.orario ? JSON.parse(u.orario) : null })));
  });
  const scriviUtente = async (c: C, id: number | null) => {
    soloUfficio(c);
    const io = c.get('io'), { costo_orario, ...d } = await corpo(c, zUtente);
    const prima = id ? db.get('SELECT * FROM utenti WHERE id = ?', id) : null;
    if (id && !prima) throw new Errore(404, 'Persona non trovata.');
    if (io.ruolo !== 'titolare' && (d.ruolo === 'titolare' || prima?.ruolo === 'titolare')) throw new Errore(403, 'Solo il titolare può gestire i titolari.');
    if (prima?.ruolo === 'titolare' && prima.attivo && (d.ruolo !== 'titolare' || !d.attivo) && db.get<{ n: number }>("SELECT count(*) n FROM utenti WHERE ruolo = 'titolare' AND attivo = 1")!.n < 2) throw new Errore(400, 'Deve restare almeno un titolare attivo.');
    if (db.get('SELECT 1 FROM utenti WHERE username = ? AND id <> ?', d.username, id ?? 0)) throw new Errore(409, `Il nome utente “${d.username}” è già usato.`);
    const v: Record<string, any> = { ...d, orario: d.orario ? JSON.stringify(d.orario) : null };
    if (io.ruolo === 'titolare' && costo_orario !== undefined) v.costo_orario = costo_orario;
    const campi = Object.keys(v), valori = campi.map((k) => bool(v[k]));
    if (id) db.run(`UPDATE utenti SET ${campi.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...valori, id);
    else id = db.run(`INSERT INTO utenti (${campi.join(', ')}, creato_il) VALUES (${campi.map(() => '?').join(', ')}, ?)`, ...valori, s.ora()).id;
    if (!d.attivo) { db.run('DELETE FROM sessioni WHERE utente_id = ?', id); db.run('DELETE FROM inviti WHERE utente_id = ?', id); }
    s.annota(io, prima ? 'modificato' : 'creato', 'utente', id, senza({ ...v }, 'costo_orario'));
    return c.json({ id }, prima ? 200 : 201);
  };
  app.post('/utenti', (c) => scriviUtente(c, null));
  app.put('/utenti/:id', (c) => scriviUtente(c, idDa(c)));
  app.post('/utenti/:id/invito', async (c) => {
    soloUfficio(c);
    const id = idDa(c), u = db.get('SELECT * FROM utenti WHERE id = ? AND attivo = 1', id);
    if (!u) throw new Errore(404, 'Persona non trovata o disattivata.');
    if (u.ruolo === 'titolare' && c.get('io').ruolo !== 'titolare') throw new Errore(403, 'Solo il titolare può gestire i titolari.');
    const token = casuale(24);
    db.run('DELETE FROM inviti WHERE utente_id = ?', id);
    db.run('INSERT INTO inviti (token_hash, utente_id, scade) VALUES (?,?,?)', await sha256(token), id, new Date(p.adesso().getTime() + GIORNI_INVITO * 864e5).toISOString());
    s.annota(c.get('io'), 'invito creato', 'utente', id);
    // Sul PC dell'ufficio l'indirizzo della finestra vale solo lì: il link deve portare quello raggiungibile dai telefoni.
    return c.json({ token, giorni: GIORNI_INVITO, ...(p.collegamento ? { indirizzo: p.collegamento.stato().indirizzo } : {}) });
  });

  // ---- schermate riassuntive ----

  const vociConCliente = (dal: string, al: string, utente?: number) => men.voci(dal, al, utente).map((v) => ({ ...v, cliente: v.bollettino_id ? clientiDi([v.bollettino_id]) : TIPI_ORA[v.tipo as TipoOra] }));
  const dueSettimane = (oggi: string, utente?: number) => men.calcola(aggiungiGiorni(oggi, -14), aggiungiGiorni(oggi, -1), utente);
  const buchi = (giorni: Riga[]) => giorni.filter((g) => giornataIncompleta(g) && !s.meseChiuso(g.data));

  app.get('/oggi', (c) => {
    const io = c.get('io'), oggi = s.oggi();
    const m = men.calcola(`${oggi.slice(0, 7)}-01`, oggi, io.id)[0], passati = io.in_mensile ? dueSettimane(oggi, io.id)[0] : undefined;
    const riga = m?.giorni.at(-1);
    const r: Oggi = {
      oggi, minuti: riga?.lavorati ?? 0, previsti: riga?.previsti ?? 0, voci: vociConCliente(oggi, oggi, io.id),
      daCompletare: [...bol.elenco(io, { stato: 'da_completare', utente: io.id }).righe, ...bol.elenco(io, { stato: 'in_lettura', utente: io.id }).righe].filter((b) => b.creato_da === io.id),
      interventi: interventi(`i.stato <> 'annullato' AND (i.data = ? OR (i.data BETWEEN ? AND ? AND i.stato = 'pianificato')) AND ${MIO}`, oggi, aggiungiGiorni(oggi, -7), aggiungiGiorni(oggi, 14), io.id),
      mancanti: buchi(passati?.giorni ?? []).map((g) => ({ data: g.data, minuti: g.scoperti })),
      picchetto: !!riga?.picchetto, assenza: riga?.assenze[0]?.tipo ?? null,
      risposteAssenze: db.all("SELECT * FROM assenze WHERE utente_id = ? AND stato <> 'richiesta' AND deciso_da IS NOT NULL AND deciso_da <> utente_id AND deciso_il > ? ORDER BY deciso_il DESC LIMIT 5", io.id, aggiungiGiorni(oggi, -5)),
      scadenze: scadenze('utente_id = ? AND fatta = 0 AND scade_il <= ?', io.id, aggiungiGiorni(oggi, 45)), pranzo: riga?.pranzo ?? null, pagatoDa: riga?.pagatoDa ?? '', pranziDaSegnare: (passati?.giorni ?? []).filter((g) => pranzoAtteso(g) && !g.pranzo && !s.meseChiuso(g.data) && giorniTra(g.data, oggi) <= 7).map((g) => g.data), settimana: men.settimana(io.id).get(io.id) ?? null, mese: m?.totali ?? totalizza([], []), saldo: (io.in_mensile && men.saldi(io.id)[0]) || null, meseDaConfermare: io.in_mensile ? men.daConfermare(io) : null,
    };
    return c.json(r);
  });

  app.get('/cruscotto', (c) => {
    soloUfficio(c);
    const oggi = s.oggi();
    const m = men.calcola(oggi, oggi), prima = dueSettimane(oggi);
    const conta = (sql: string, ...v: Valore[]) => db.get<{ n: number }>(`SELECT count(*) n FROM ${sql}`, ...v)!.n;
    const oggiVoci = Map.groupBy(vociConCliente(oggi, oggi), (v) => v.utente_id);
    const r: Cruscotto = {
      oggi,
      persone: m.map((u) => { const g = u.giorni.at(-1)!; return { utente: u.utente, voci: oggiVoci.get(u.utente.id) ?? [], assenza: g.assenze[0]?.tipo ?? null, picchetto: g.picchetto, interventi: conta("interventi i WHERE i.data = ? AND i.stato <> 'annullato' AND " + MIO, oggi, u.utente.id), inAttesa: g.inAttesa, minuti: g.lavorati, previsti: g.previsti }; }),
      daCompletare: conta("bollettini WHERE stato = 'da_completare'"), daApprovare: conta("bollettini WHERE stato = 'registrato'"),
      destinazioni: conta("interventi WHERE modifica IS NOT NULL AND stato <> 'annullato'"), oreDaConfermare: conta('voci_ore WHERE da_confermare = 1 AND bollettino_id IS NULL'),
      richiesteAssenza: conta("assenze WHERE stato = 'richiesta'"),
      mancanti: prima.flatMap((u) => buchi(u.giorni).map((g) => ({ utente_id: u.utente.id, data: g.data, minuti: g.scoperti }))),
      manutenzioni: db.all<Impianto>('SELECT i.*, c.nome AS cliente FROM impianti i JOIN clienti c ON c.id = i.cliente_id WHERE i.prossima_manutenzione <= ? ORDER BY i.prossima_manutenzione', aggiungiGiorni(oggi, 30)),
      scadenze: scadenze('fatta = 0 AND scade_il <= ?', aggiungiGiorni(oggi, 45)), settimane: [...men.settimana()].map(([utente_id, x]) => ({ utente_id, ...x })),
    };
    return c.json(r);
  });

  app.get('/report', (c) => {
    soloUfficio(c);
    const dal = zData.parse(c.req.query('dal')), al = zData.parse(c.req.query('al'));
    if (giorniTra(dal, al) < 0 || giorniTra(dal, al) > 400) throw new Errore(400, 'Scegli un periodo fino a un anno.');
    const costi = c.get('io').ruolo === 'titolare';
    const righe = db.all(`SELECT v.minuti, v.utente_id, v.bollettino_id, b.cliente_id, coalesce(c.nome, b.cliente_testo) AS cliente, b.tipo_lavoro, b.commessa_id, c.tariffa, u.costo_orario
      FROM voci_ore v LEFT JOIN bollettini b ON b.id = v.bollettino_id LEFT JOIN clienti c ON c.id = b.cliente_id JOIN utenti u ON u.id = v.utente_id WHERE v.data BETWEEN ? AND ? AND (b.id IS NULL OR b.stato IN ('registrato','approvato'))`, dal, al);
    const materiali = new Map(db.all<{ k: string; t: number }>(`SELECT coalesce(b.cliente_id, b.cliente_testo) AS k, sum(m.quantita * coalesce(m.prezzo,0)) AS t FROM materiali m JOIN bollettini b ON b.id = m.bollettino_id WHERE b.data BETWEEN ? AND ? AND b.stato IN ('registrato','approvato') GROUP BY 1`, dal, al).map((x) => [String(x.k), x.t]));
    const raggruppa = <K>(k: (r: any) => K) => [...Map.groupBy(righe, k)].map(([chiave, rr]) => ({ chiave, primo: rr[0], minuti: rr.reduce((t, r) => t + r.minuti, 0), bollettini: new Set(rr.map((r) => r.bollettino_id).filter(Boolean)).size, costo: Math.round(rr.reduce((t, r) => t + (r.minuti / 60) * (r.costo_orario ?? 0), 0) * 100) / 100 })).sort((a, b) => b.minuti - a.minuti);
    const commesse = new Map(db.all('SELECT * FROM commesse').map((x) => [x.id, x]));
    const r: Report = {
      dal, al, minuti: righe.reduce((t, x) => t + x.minuti, 0), bollettini: new Set(righe.map((x) => x.bollettino_id).filter(Boolean)).size,
      perCliente: raggruppa((x) => (x.bollettino_id ? String(x.cliente_id ?? x.cliente) : '')).filter((x) => x.chiave !== '' || x.bollettini).map((x) => ({ id: x.primo.cliente_id, nome: x.primo.cliente || 'Senza cliente', minuti: x.minuti, bollettini: x.bollettini, ...(costi ? { costo: x.costo, materiali: materiali.get(x.chiave) ?? 0, ricavo: x.primo.tariffa ? Math.round((x.minuti / 60) * x.primo.tariffa * 100) / 100 : null } : {}) })),
      perPersona: raggruppa((x) => x.utente_id as number).map((x) => ({ id: x.chiave, minuti: x.minuti, bollettini: x.bollettini, ...(costi ? { costo: x.costo } : {}) })),
      perTipo: raggruppa((x) => (x.bollettino_id ? x.tipo_lavoro : 'interno') as TipoLavoro | 'interno').map((x) => ({ tipo: x.chiave, minuti: x.minuti })),
      perCommessa: raggruppa((x) => x.commessa_id as number | null).filter((x) => x.chiave).map((x) => { const m = commesse.get(x.chiave!)!; return { id: m.id, codice: m.codice, descrizione: m.descrizione, minuti: x.minuti, ore_preventivate: m.ore_preventivate, ...(costi ? { costo: x.costo } : {}) }; }),
    };
    return c.json(r);
  });

  // ---- impostazioni e registro ----

  app.get('/impostazioni', (c) => { soloTitolare(c); return c.json({ ...s.impostazioni(), chiaveAi: { attiva: p.lettore.attivo(), origine: p.lettore.origine?.() ?? null } }); });
  app.put('/impostazioni', async (c) => {
    soloTitolare(c);
    const d = await corpo(c, zImpostazioni), prima = s.impostazioni();
    tx(db, () => { for (const [k, v] of Object.entries(d)) s.scriviImpostazione(k, v); s.annota(c.get('io'), 'modificate', 'impostazioni', null, { prima, dopo: d }); });
    return c.json({ ok: true });
  });
  app.put('/impostazioni/chiave-ai', async (c) => {
    soloTitolare(c);
    const { chiave } = await corpo(c, z.object({ chiave: z.string().trim().max(300) }));
    if (p.lettore.origine?.() === 'ambiente') throw new Errore(400, 'La chiave è impostata sul server (ANTHROPIC_API_KEY): si cambia lì.');
    if (chiave && !/^sk-ant-/.test(chiave)) throw new Errore(400, 'La chiave deve iniziare con sk-ant-.');
    const vecchia = db.get<{ valore: string }>("SELECT valore FROM impostazioni WHERE chiave = 'chiave_ai'")?.valore;
    s.scriviImpostazione('chiave_ai', chiave);
    if (chiave && p.lettore.prova) try { await p.lettore.prova(s.impostazioni().ai.modello); } catch (e) {
      if (vecchia) db.run("UPDATE impostazioni SET valore = ? WHERE chiave = 'chiave_ai'", vecchia); else db.run("DELETE FROM impostazioni WHERE chiave = 'chiave_ai'");
      throw e instanceof Errore ? e : new Errore(502, 'Non riesco a verificare la chiave.');
    }
    s.annota(c.get('io'), chiave ? 'chiave AI salvata' : 'chiave AI tolta', 'impostazioni', null);
    return c.json({ ok: true });
  });
  // ---- collegamento dei telefoni e copie di sicurezza (programma sul PC dell'ufficio) ----

  const collegamento = () => { if (!p.collegamento) throw new Errore(404, 'Il collegamento dei telefoni si gestisce dal programma sul PC dell’ufficio.'); return p.collegamento; };
  const copie = () => { if (!p.copie) throw new Errore(404, 'Le copie si gestiscono dal programma sul PC dell’ufficio.'); return p.copie; };
  // La cartella delle copie è sul disco del PC: da un telefono non si sceglie.
  const soloQui = (c: C) => { soloTitolare(c); if (c.env?.fuori) throw new Errore(403, 'Si cambia solo dal PC dell’ufficio.'); };
  app.get('/telefoni', (c) => { soloUfficio(c); return c.json({ ...collegamento().stato(), app: !!p.app }); });
  app.post('/telefoni/prova', (c) => { soloQui(c); collegamento().prova(); s.annota(c.get('io'), 'acceso per prova', 'collegamento', null); return c.json({ ok: true }); });
  app.post('/telefoni/fisso', async (c) => {
    soloQui(c);
    const { indirizzo } = await corpo(c, z.object({ indirizzo: z.string().trim().toLowerCase().transform((x) => x.replace(/^https?:\/\//, '').replace(/\/.*$/, '')).pipe(z.string().max(200).regex(/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.){2,}[a-z]{2,}$/, 'Scrivi un indirizzo come ore.tuaditta.ch, con un nome davanti al dominio.')).optional() }));
    collegamento().fisso(indirizzo);
    s.annota(c.get('io'), 'indirizzo fisso acceso', 'collegamento', null, indirizzo ? { indirizzo } : undefined);
    return c.json({ ok: true });
  });
  app.post('/telefoni/spegni', (c) => { soloQui(c); collegamento().spegni(); s.annota(c.get('io'), 'spento', 'collegamento', null); return c.json({ ok: true }); });
  app.get('/copie', (c) => { soloTitolare(c); return c.json(copie().stato()); });
  app.put('/copie', async (c) => {
    soloQui(c);
    const { cartella } = await corpo(c, z.object({ cartella: z.string().trim().max(500) }));
    copie().scegli(cartella);
    s.annota(c.get('io'), cartella ? 'cartella scelta' : 'cartella tolta', 'copia di sicurezza', null, cartella ? { cartella } : undefined);
    return c.json({ ok: true });
  });
  app.post('/copie', (c) => { soloQui(c); copie().adesso(); return c.json({ ok: true }); });

  app.get('/registro', (c) => {
    soloUfficio(c);
    const q = c.req.query(), id = numeri(q.id);
    const righe = q.oggetto && id ? db.all('SELECT * FROM registro WHERE oggetto = ? AND oggetto_id = ? ORDER BY id DESC LIMIT 200', q.oggetto, id) : db.all('SELECT * FROM registro WHERE id < ? ORDER BY id DESC LIMIT 100', numeri(q.prima) ?? Number.MAX_SAFE_INTEGER);
    return c.json(righe.map((r) => ({ ...r, dettagli: r.dettagli ? JSON.parse(r.dettagli) : null })));
  });

  return { app, bollettini: bol, mensili: men, servizi: s };
}
