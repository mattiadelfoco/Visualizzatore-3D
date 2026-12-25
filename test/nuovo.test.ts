import { mkdtempSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dispositivo } from '../server/api.ts';
import { nomeWindows } from '../server/archivio.ts';
import { MIGRAZIONI, preparaDb } from '../server/db.ts';
import { dueRighe, scrivibile } from '../server/foglio.ts';
import { inLV95, luoghiSvizzeri, piuVicino } from '../server/luoghi.ts';
import { creaArchivio } from '../server/node/archivio.ts';
import { apriDb } from '../server/node/sqlite.ts';
import { bollettino, JPG, lettura, programma, voce } from './aiuto.ts';

type P = Awaited<ReturnType<typeof programma>>;
let p: P, mario: Awaited<ReturnType<P['tecnico']>>, luca: typeof mario;
beforeEach(async () => { p = await programma(); mario = await p.tecnico('Mario', 'Rossi'); luca = await p.tecnico('Luca', 'Bianchi'); });
const pdf = async (pagine: number, misure: [number, number] = [595.32, 841.92]) => { const d = await PDFDocument.create(); for (let i = 0; i < pagine; i++) d.addPage(misure).drawText(`foglio ${i}`, { x: 50, y: 700 }); return new Uint8Array(await d.save()); };
const pagine = async (d: Uint8Array) => (await PDFDocument.load(d)).getPageCount();
const modulo = (campi: Record<string, string>, file: Uint8Array[] = [], nome = 'foto') => { const f = new FormData(); for (const x of file) f.append(nome, new Blob([x as BufferSource]), 'x'); for (const [k, v] of Object.entries(campi)) f.append(k, v); return f; };
const scrivi = async (chi = mario, x = {}) => (await chi.chiama('POST', '/bollettini', bollettino({ cliente_testo: 'Condominio I Tigli', voci: [voce(chi.id, '08:00', '12:00')], ...x }))).dati.id as number;
const dettaglio = async (id: number, c = p.titolare) => (await c('GET', `/bollettini/${id}`)).dati;

describe('bollettini in PDF', () => {
  it('un PDF si legge come una foto e mette le ore', async () => {
    const r = await p.carica(mario.chiama, await pdf(1));
    expect(r.stato).toBe(201);
    const b = await dettaglio(r.dati.id);
    expect(b).toMatchObject({ stato: 'registrato', minuti: 510, cliente: 'Sig.ra Anna Ferari' });
    expect(b.allegati[0]).toMatchObject({ tipo: 'bollettino', mime: 'application/pdf' });
    expect((await p.titolare('GET', `/allegati/${b.allegati[0].id}`)).tipo).toBe('application/pdf');
  });
  it('un PDF con tre fogli può diventare tre bollettini, e ricaricarlo non li doppia', async () => {
    const tre = await pdf(3), r = await p.carica(p.titolare, tre, { dividi: '1', uuid: 'scansione-1', operaio: String(mario.id) });
    expect(r.dati.ids).toHaveLength(3);
    expect((await p.carica(p.titolare, tre, { dividi: '1', uuid: 'scansione-1', operaio: String(mario.id) })).dati.ids).toEqual(r.dati.ids);
    expect(await p.carica(p.titolare, tre, { dividi: '1' })).toMatchObject({ dati: { ids: r.dati.ids, giaCaricato: true } });
  });
  it('una pagina sola non si divide; un PDF rovinato viene rifiutato', async () => {
    expect((await p.carica(mario.chiama, await pdf(2))).dati.ids).toBeUndefined();
    expect((await p.carica(mario.chiama, new TextEncoder().encode('%PDF-1.4 niente'), { dividi: '1' })).stato).toBe(400);
  });
  it('se carica l’ufficio, le ore senza nome vanno a chi ha indicato', async () => {
    p.stato.risposta = lettura({ operai: [{ nome: '', fasce: [], ore_totali: 6 }] });
    const r = await p.carica(p.titolare, JPG(3), { operaio: String(luca.id) }), b = await dettaglio(r.dati.id);
    expect(b.voci).toMatchObject([{ utente_id: luca.id, minuti: 360 }]);
  });
  it('se non si sa di chi sono, le ore restano da assegnare e non si perdono', async () => {
    await p.titolare('PUT', '/utenti/1', { nome: 'Giorgio', cognome: 'Fontana', username: 'giorgio', ruolo: 'titolare', in_mensile: false });
    p.stato.risposta = lettura({ operai: [{ nome: '', fasce: [], ore_totali: 6 }] });
    const b = await dettaglio((await p.carica(p.titolare, JPG(4))).dati.id);
    expect(b.stato).toBe('da_completare');
    expect(b.voci).toEqual([]);
    expect(b.lettura.minutiSenzaNome).toBe(360);
  });
  it('legge anche telefono, email, commessa e firma', async () => {
    const c = await p.titolare('POST', '/commesse', { codice: 'C26-07', descrizione: 'Centrale' });
    p.stato.risposta = lettura({ telefono: '091 923 00 00', email: 'Anna@Esempio.ch', commessa: 'c26-07', firmatario: 'A. Ferrari' });
    expect(await dettaglio((await p.carica(mario.chiama)).dati.id)).toMatchObject({ telefono: '091 923 00 00', email: expect.stringMatching(/anna@esempio.ch/i), commessa_id: c.dati.id, firmatario: 'A. Ferrari' });
  });
});

describe('foglio, modello ed email', () => {
  it('il foglio esce in PDF; con tanto materiale continua su un secondo foglio', async () => {
    const id = await scrivi(mario, { materiali: Array.from({ length: 20 }, (_, i) => ({ descrizione: `Pezzo ${i}`, quantita: i, um: 'pz', prezzo: null })) });
    const r = await mario.chiama('GET', `/bollettini/${id}/pdf`);
    expect(r.tipo).toBe('application/pdf');
    expect(await pagine(r.dati)).toBe(2);
  });
  it('per un bollettino fotografato si può avere l’originale, con le foto del lavoro in coda', async () => {
    const id = (await p.carica(mario.chiama, await pdf(2))).dati.id;
    expect(await pagine((await mario.chiama('GET', `/bollettini/${id}/pdf?tipo=originale`)).dati)).toBe(2);
    expect(await pagine((await mario.chiama('GET', `/bollettini/${id}/pdf`)).dati)).toBe(1);
    await mario.chiama('POST', `/bollettini/${id}/note`, { testo: 'Perdeva dal giunto', momento: 'prima' });
    expect(await pagine((await mario.chiama('GET', `/bollettini/${id}/pdf?tipo=originale&foto=1`)).dati)).toBe(3);
  });
  it('il modello di carta lo carica il titolare, e deve essere un A4', async () => {
    const f = async (misure?: [number, number]) => modulo({ righe: '["Sanitari","Via Prova 1"]' }, [await pdf(1, misure)], 'foglio');
    expect((await mario.chiama('PUT', '/impostazioni/modello', await f())).stato).toBe(403);
    expect((await p.titolare('PUT', '/impostazioni/modello', await f([841.92, 595.32]))).stato).toBe(400);
    expect((await p.titolare('PUT', '/impostazioni/modello', await f())).stato).toBe(200);
    expect((await mario.chiama('GET', '/io')).dati.modello.righe).toEqual(['Sanitari', 'Via Prova 1']);
    const id = await scrivi();
    expect(await pagine((await mario.chiama('GET', `/bollettini/${id}/pdf`)).dati)).toBe(1);
    await p.titolare('DELETE', '/impostazioni/modello');
    expect((await mario.chiama('GET', '/io')).dati.modello).toBeNull();
  });
  it('i caratteri che il PDF non ha diventano la lettera più vicina', () => { expect(scrivibile('Petrović Đorđe, “tubo”')).toBe('Petrovic Dorde, “tubo”'); });
  it('l’indirizzo va su due righe come a mano', () => {
    expect(dueRighe('Via Besso 88, 6900 Lugano')).toEqual(['Via Besso 88', '6900 Lugano']);
    expect(dueRighe('Via Besso 88, Lugano')).toEqual(['Via Besso 88', 'Lugano']);
    expect(dueRighe('Lugano')).toEqual(['Lugano', '']);
  });
  const collega = (x = {}) => p.titolare('PUT', '/impostazioni/posta', { server: 'mail.esempio.ch', porta: 465, utente: 'info@esempio.ch', mittente: '', password: 'giusta', ...x });
  it('la casella si prova prima di salvarla e la password non torna mai indietro', async () => {
    expect((await collega({ password: 'sbagliata' })).stato).toBe(409);
    expect((await collega()).stato).toBe(200);
    expect(JSON.stringify((await p.titolare('GET', '/impostazioni')).dati)).not.toContain('giusta');
    expect((await collega({ password: '', mittente: 'ufficio@esempio.ch' })).stato).toBe(200);
    expect((await collega({ password: '', server: 'altro.esempio.ch' })).stato).toBe(400);
    expect((await mario.chiama('PUT', '/impostazioni/posta', { server: '' })).stato).toBe(403);
  });
  it('manda il bollettino al cliente una volta sola e lo scrive nello storico', async () => {
    const id = await scrivi(mario), manda = (x = {}) => mario.chiama('POST', `/bollettini/${id}/email`, { a: 'cliente@esempio.ch', uuid: 'invio-0001', ...x });
    expect((await manda()).stato).toBe(409);
    await collega();
    expect((await manda({ a: 'non va' })).stato).toBe(400);
    expect((await manda()).stato).toBe(200);
    expect((await manda()).stato).toBe(200);
    expect(p.stato.email).toHaveLength(1);
    expect(p.stato.email[0]).toMatchObject({ a: ['cliente@esempio.ch'], da: { indirizzo: 'info@esempio.ch' }, oggetto: expect.stringContaining('2026/0001') });
    expect(await pagine(p.stato.email[0].allegati[0].dati)).toBe(1);
    expect(await dettaglio(id)).toMatchObject({ email: 'cliente@esempio.ch', invii: [{ destinatario: 'cliente@esempio.ch', errore: '' }] });
  });
  it('se non parte lo dice, lo segna e si può rifare', async () => {
    await collega();
    const id = await scrivi();
    p.stato.postaRotta = 'Il server della posta non risponde.';
    expect(await mario.chiama('POST', `/bollettini/${id}/email`, { a: 'x@esempio.ch' })).toMatchObject({ stato: 409, dati: { errore: 'Il server della posta non risponde.' } });
    expect((await dettaglio(id)).inviato_il).toBeNull();
    p.stato.postaRotta = '';
    expect((await mario.chiama('POST', `/bollettini/${id}/email`, { a: 'x@esempio.ch' })).stato).toBe(200);
  });
  it('l’ufficio può tenere per sé l’invio', async () => {
    await collega();
    const imp = (await p.titolare('GET', '/impostazioni')).dati;
    await p.titolare('PUT', '/impostazioni', { ...imp, posta: { oggetto: 'Bollettino {numero}', messaggio: 'Buongiorno', tecnici: false } });
    const id = await scrivi();
    expect((await mario.chiama('POST', `/bollettini/${id}/email`, { a: 'x@esempio.ch' })).stato).toBe(403);
    expect((await p.titolare('POST', `/bollettini/${id}/email`, { a: 'x@esempio.ch' })).stato).toBe(200);
    expect(p.stato.email[0].oggetto).toBe('Bollettino 2026/0001');
  });
});

describe('posizione', () => {
  const qui = { lat: 46.0101, lon: 8.9502, precisione: 9, quando: '2026-12-22T08:00:00.000Z' };
  it('la posizione resta sul bollettino e riempie la via se manca', async () => {
    const id = await scrivi(mario, { posizione: qui });
    await p.leggiTutto();
    expect(await dettaglio(id)).toMatchObject({ indirizzo: 'Via Besso 88, 6900 Lugano', posizione: { lat: 46.0101, via: 'Via Besso 88, 6900 Lugano' } });
    const altro = await scrivi(mario, { posizione: qui, indirizzo: 'Via Maraini 3, Lugano', data: '2026-12-21' });
    await p.leggiTutto();
    expect(await dettaglio(altro)).toMatchObject({ indirizzo: 'Via Maraini 3, Lugano', posizione: { via: 'Via Besso 88, 6900 Lugano' } });
  });
  it('vale anche per la foto, e senza rete non blocca niente', async () => {
    p.stato.via = null;
    const id = (await p.carica(mario.chiama, JPG(1), { posizione: JSON.stringify(qui) })).dati.id;
    expect(await dettaglio(id)).toMatchObject({ stato: 'registrato', posizione: { lat: 46.0101, via: '' } });
  });
  it('se il titolare la spegne non si salva', async () => {
    const imp = (await p.titolare('GET', '/impostazioni')).dati;
    await p.titolare('PUT', '/impostazioni', { ...imp, bollettini: { ...imp.bollettini, posizione: false } });
    expect((await dettaglio(await scrivi(mario, { posizione: qui }))).posizione).toBeNull();
    expect((await mario.chiama('GET', '/io')).dati.posizione).toBe(false);
  });
  it('propone i clienti di quella via', async () => {
    const c = await p.titolare('POST', '/clienti', { nome: 'Anna Ferrari', indirizzo: 'Via Besso 88', citta: 'Lugano' });
    await p.titolare('POST', '/clienti', { nome: 'Altro', indirizzo: 'Via Besso 880', citta: 'Lugano' });
    expect((await mario.chiama('GET', '/luogo?lat=46.0101&lon=8.9502')).dati).toMatchObject({ luogo: { metri: 12 }, clienti: [{ id: c.dati.id }] });
  });
  it('converte i gradi nelle coordinate svizzere', () => {
    const { e, n } = inLV95(46 + 2 / 60 + 38.87 / 3600, 8 + 43 / 60 + 49.79 / 3600);
    expect(Math.abs(e - 2699999.76)).toBeLessThan(0.5);
    expect(Math.abs(n - 1099999.97)).toBeLessThan(0.5);
  });
  it('sceglie l’edificio più vicino e chiede una volta sola lo stesso punto', async () => {
    const edifici = [{ attributes: { strname_deinr: 'Via Lontana 1', dplz4: 6900, dplzname: 'Lugano', dkode: 2716100, dkodn: 1095900 } }, { attributes: { strname: ['Via Vicina'], deinr: '2', dplz4: 6900, dplzname: 'Lugano', dkode: 2716010, dkodn: 1095900 } }];
    expect(piuVicino(edifici, 2716000, 1095900)).toEqual({ indirizzo: 'Via Vicina 2, 6900 Lugano', metri: 10 });
    let n = 0;
    const l = luoghiSvizzeri((async () => { n++; return new Response(JSON.stringify({ results: edifici })); }) as never);
    await l.via(46.01, 8.95); await l.via(46.01, 8.95);
    expect(n).toBe(1);
    expect(await l.via(41.9, 12.5)).toBeNull();
  });
});

describe('foto e note prima e dopo', () => {
  it('restano divise, con chi e quando, e l’invio ripetuto non le doppia', async () => {
    const id = await scrivi(mario, { nota_prima: 'Tubo rotto', nota_dopo: 'Tutto a posto' });
    for (let i = 0; i < 2; i++) await mario.chiama('POST', `/bollettini/${id}/foto`, modulo({ momento: 'prima', scattate: '["2026-12-22T07:55"]' }, [JPG(1)]));
    await mario.chiama('POST', `/bollettini/${id}/foto`, modulo({ momento: 'dopo' }, [JPG(2)]));
    const b = await dettaglio(id);
    expect(b.allegati).toMatchObject([{ momento: 'prima', utente_id: mario.id, scattata: '2026-12-22T07:55' }, { momento: 'dopo', scattata: null }]);
    expect(b.annotazioni).toMatchObject([{ momento: 'prima', testo: 'Tubo rotto', utente_id: mario.id }, { momento: 'dopo', testo: 'Tutto a posto' }]);
  });
  it('si aggiungono anche dopo la conferma, e le toglie solo chi le ha messe o l’ufficio', async () => {
    const id = await scrivi(mario, { voci: [voce(mario.id, '08:00', '12:00'), voce(luca.id, '08:00', '12:00')] });
    await p.titolare('POST', `/bollettini/${id}/approva`);
    expect((await luca.chiama('POST', `/bollettini/${id}/note`, { testo: 'Ripassare', momento: 'dopo', uuid: 'nota-0001' })).stato).toBe(201);
    await luca.chiama('POST', `/bollettini/${id}/note`, { testo: 'Ripassare', momento: 'dopo', uuid: 'nota-0001' });
    const [n, ...altre] = (await dettaglio(id)).annotazioni;
    expect(altre).toEqual([]);
    expect((await mario.chiama('DELETE', `/note/${n.id}`)).stato).toBe(403);
    expect((await luca.chiama('DELETE', `/note/${n.id}`)).stato).toBe(200);
  });
  it('un PDF non è una foto del lavoro, e la foto del bollettino non si toglie', async () => {
    const id = (await p.carica(mario.chiama)).dati.id;
    expect((await mario.chiama('POST', `/bollettini/${id}/foto`, modulo({}, [await pdf(1)]))).stato).toBe(400);
    expect((await p.titolare('DELETE', `/allegati/${(await dettaglio(id)).allegati[0].id}`)).stato).toBe(404);
  });
});

describe('archivio comune', () => {
  const cartella = async (nome: string, x = {}) => (await p.titolare('POST', '/cartelle', { nome, ...x })).dati.id as number;
  it('l’ufficio crea le cartelle e sposta; il nome è il giorno della foto', async () => {
    const id = (await p.carica(mario.chiama, JPG(1), { scattate: '["2026-12-21T17:40"]' })).dati.id, scritto = await scrivi();
    expect((await dettaglio(id)).nome_file).toBe('2026-12-21 Sig.ra Anna Ferari');
    expect((await dettaglio(scritto)).nome_file).toBe('2026-12-22 Condominio I Tigli');
    expect((await mario.chiama('POST', '/cartelle', { nome: 'Mia' })).stato).toBe(403);
    const lavori = await cartella('Lavori 2026'), tigli = await cartella('Condominio I Tigli', { genitore_id: lavori });
    expect((await p.titolare('POST', '/cartelle', { nome: 'lavori 2026' })).stato).toBe(409);
    expect((await p.titolare('PUT', `/cartelle/${lavori}`, { nome: 'Lavori 2026', genitore_id: tigli })).stato).toBe(400);
    expect((await p.titolare('POST', '/archivio/sposta', { ids: [id, scritto], cartella_id: tigli })).dati.spostati).toBe(2);
    expect((await p.titolare('GET', '/cartelle')).dati).toMatchObject({ daArchiviare: 0, cartelle: [{ nome: 'Condominio I Tigli', bollettini: 2 }, { nome: 'Lavori 2026', bollettini: 0 }] });
    await p.titolare('PUT', `/bollettini/${id}/nome`, { nome: 'Perdita cucina' });
    expect((await p.titolare('GET', `/bollettini?cartella=${tigli}`)).dati.righe.map((b: any) => b.nome_file).sort()).toEqual(['2026-12-22 Condominio I Tigli', 'Perdita cucina']);
    expect((await p.titolare('DELETE', `/cartelle/${lavori}`)).stato).toBe(409);
    await p.titolare('DELETE', `/cartelle/${tigli}`);
    expect((await p.titolare('GET', '/cartelle')).dati.daArchiviare).toBe(2);
  });
  it('con la commessa il bollettino va da solo nella sua cartella', async () => {
    const c = (await p.titolare('POST', '/commesse', { codice: 'C26-07', descrizione: 'Centrale' })).dati.id, prima = await scrivi(mario, { commessa_id: c });
    const id = await cartella('C26-07 Centrale', { commessa_id: c }), dopo = await scrivi(mario, { commessa_id: c, data: '2026-12-21' });
    expect([(await dettaglio(prima)).cartella_id, (await dettaglio(dopo)).cartella_id]).toEqual([id, id]);
  });
  it('è comune: i colleghi lo aprono, se l’ufficio vuole', async () => {
    const id = await scrivi(mario), c = await cartella('Lavori');
    expect((await luca.chiama('GET', `/bollettini/${id}`)).stato).toBe(404);
    await p.titolare('POST', '/archivio/sposta', { ids: [id], cartella_id: c });
    expect((await luca.chiama('GET', `/bollettini/${id}`)).stato).toBe(200);
    expect((await luca.chiama('GET', `/bollettini?cartella=${c}`)).dati.righe).toHaveLength(1);
    expect((await luca.chiama('PUT', `/bollettini/${id}`, bollettino({ cliente_testo: 'X', voci: [voce(luca.id, '08:00', '12:00')] }))).stato).toBe(403);
    const imp = (await p.titolare('GET', '/impostazioni')).dati;
    await p.titolare('PUT', '/impostazioni', { ...imp, bollettini: { ...imp.bollettini, archivioTecnici: false } });
    expect((await luca.chiama('GET', `/bollettini/${id}`)).stato).toBe(404);
  });
  it('i nomi vanno bene a Windows', () => { expect(nomeWindows('Bagno: 1/2 "nuovo". ')).toBe('Bagno 1 2 nuovo'); expect(nomeWindows('CON')).toBe('CON_'); expect(nomeWindows('  ')).toBe('Senza nome_'); });

  const radice = mkdtempSync(join(tmpdir(), 'mexia-arc-'));
  afterAll(() => rmSync(radice, { recursive: true, force: true }));
  it('ripete tutto in una cartella del PC senza toccare i file degli altri', async () => {
    const dati = join(radice, 'dati'), dove = join(radice, 'Archivio');
    mkdirSync(dati);
    const a = creaArchivio({ dati }), sistema = () => a.adesso(() => p.api.archivio.voluto());
    const id = await scrivi(), c = await cartella('Lavori');
    expect(() => a.scegli('archivio')).toThrow(/percorso completo/);
    expect(() => a.scegli(join(dati, 'x'))).toThrow(/dentro quella dei dati/);
    a.scegli(dove);
    await sistema();
    const nome = '2026-12-22 Condominio I Tigli.pdf';
    expect(readFileSync(join(dove, 'Da archiviare', nome)).subarray(0, 4).toString()).toBe('%PDF');
    expect(existsSync(join(dove, 'Lavori'))).toBe(true);
    const prima = statSync(join(dove, 'Da archiviare', nome)).ino;
    writeFileSync(join(dove, 'Lavori', 'offerta.docx'), 'mio');
    await p.titolare('POST', '/archivio/sposta', { ids: [id], cartella_id: c });
    await sistema();
    expect(readdirSync(join(dove, 'Da archiviare'))).toEqual([]);
    expect(statSync(join(dove, 'Lavori', nome)).ino).toBe(prima); // spostato, non riscritto
    await p.titolare('DELETE', `/cartelle/${c}`);
    await sistema();
    expect(readdirSync(join(dove, 'Lavori'))).toEqual(['offerta.docx']);
    await p.titolare('POST', `/bollettini/${id}/annulla`, { motivo: 'Doppio' });
    await sistema();
    expect(readdirSync(join(dove, 'Da archiviare'))).toEqual([]);
    expect(a.stato()).toMatchObject({ errore: null });
    rmSync(dove, { recursive: true });
    await sistema();
    expect(a.stato().errore).toMatch(/non si trova/);
  });
});

describe('persone e tracciabilità', () => {
  it('l’ufficio vede da dove si entra e può scollegare un telefono', async () => {
    const r = (await p.titolare('GET', `/utenti/${mario.id}/accessi`)).dati;
    expect(r).toHaveLength(1);
    expect((await p.titolare('GET', '/utenti')).dati.find((u: any) => u.id === mario.id)).toMatchObject({ dispositivi: 1, ultimo_accesso: expect.any(String) });
    expect((await luca.chiama('GET', `/utenti/${mario.id}/accessi`)).stato).toBe(403);
    expect((await p.titolare('DELETE', `/utenti/${mario.id}/accessi/${r[0].id}`)).stato).toBe(200);
    expect((await mario.chiama('GET', '/io')).stato).toBe(401);
  });
  it('la password si può dare anche a mano', async () => {
    const { dati } = await p.titolare('POST', '/utenti', { nome: 'Ivo', cognome: 'Galli', username: 'ivo', ruolo: 'tecnico', saldo_dal: '2026-12-01', password: 'primavera7' }), ivo = p.client();
    expect((await ivo('POST', '/entra', { username: 'ivo', password: 'primavera7' })).stato).toBe(200);
    await p.titolare('POST', `/utenti/${dati.id}/password`, { password: 'autunno88' });
    expect((await ivo('GET', '/io')).stato).toBe(401);
    expect((await ivo('POST', '/entra', { username: 'ivo', password: 'autunno88' })).stato).toBe(200);
    expect(JSON.stringify((await p.titolare('GET', `/registro?utente=1`)).dati)).not.toMatch(/autunno88|primavera7/);
  });
  it('il registro si può leggere per persona', async () => {
    await scrivi(mario);
    const r = (await p.titolare('GET', `/registro?utente=${mario.id}`)).dati;
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x: any) => x.utente_id === mario.id || x.utente === 'Mario Rossi')).toBe(true);
  });
  it('riconosce il dispositivo', () => {
    expect(dispositivo('Mozilla/5.0 (Linux; Android 14; SM-T505 Build/UP1A; wv) AppleWebKit/537.36 Version/4.0 Chrome/130 Mobile Safari/537.36 MexiAApp/1')).toBe('App MexiA su Android SM-T505');
    expect(dispositivo('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0')).toBe('Edge su Windows');
  });
});

it('i dati della versione già installata si aggiornano senza perdere niente', () => {
  const db = apriDb(':memory:');
  for (const m of MIGRAZIONI.slice(0, 2)) db.exec(m);
  db.exec("PRAGMA user_version = 2");
  db.run("INSERT INTO utenti (id, username, nome, cognome, ruolo, saldo_dal, creato_il) VALUES (1, 'a', 'A', 'B', 'titolare', '2026-01-01', '')");
  db.run("INSERT INTO bollettini (id, anno, progressivo, stato, origine, data, tipo_lavoro, creato_da, creato_il) VALUES (1, 2026, 1, 'registrato', 'foto', '2026-12-01', 'riparazione', 1, '')");
  db.run("INSERT INTO allegati (bollettino_id, tipo, mime, chiave, sha256, creato_il) VALUES (1, 'bollettino', 'image/jpeg', 'k', 'h', '2026-12-01')");
  preparaDb(db);
  expect(db.get('SELECT momento, utente_id FROM allegati')).toEqual({ momento: '', utente_id: 1 });
  expect(db.get('SELECT telefono, cartella_id, nome_file FROM bollettini')).toMatchObject({ telefono: '', cartella_id: null });
});
