import { beforeEach, describe, expect, it } from 'vitest';
import { bollettino, JPG, lettura, programma, voce } from './aiuto.ts';

type P = Awaited<ReturnType<typeof programma>>;
let p: P, mario: Awaited<ReturnType<P['tecnico']>>, luca: typeof mario;
beforeEach(async () => { p = await programma(); mario = await p.tecnico('Mario', 'Rossi'); luca = await p.tecnico('Luca', 'Bianchi'); });
const mese = async (utente: number, m = '2026-12') => (await p.titolare('GET', `/mensile?mese=${m}&utente=${utente}`)).dati.utenti[0];
const giorno = async (utente: number, data: string) => (await mese(utente, data.slice(0, 7))).giorni.find((g: any) => g.data === data);

describe('dalla foto al mensile', () => {
  it('una foto leggibile mette subito le ore nel mensile', async () => {
    await p.titolare('POST', '/clienti', { nome: 'Anna Ferrari' });
    const r = await p.carica(mario.chiama);
    expect(r.stato).toBe(201);
    const b = (await mario.chiama('GET', `/bollettini/${r.dati.id}`)).dati;
    expect(b).toMatchObject({ stato: 'registrato', data: '2026-12-22', cliente: 'Anna Ferrari', minuti: 510, numero_cartaceo: '147' });
    expect(await giorno(mario.id, '2026-12-22')).toMatchObject({ lavorati: 510, inizio: '08:00', fine: '17:30', pause: 60, bollettini: [r.dati.id] });
    expect(p.stato.chiamate[0]).toContain('Mario Rossi');
  });
  it('le ore vanno a tutta la squadra', async () => {
    const o = (nome: string) => ({ nome, fasce: [], ore_totali: 4 });
    p.stato.risposta = lettura({ operai: [o('Rossi'), o('L. Bianchi')] });
    await p.carica(mario.chiama);
    expect((await giorno(mario.id, '2026-12-22')).lavorati).toBe(240);
    expect((await giorno(luca.id, '2026-12-22')).lavorati).toBe(240);
  });
  it('“8–17, 8 ore” toglie la pausa', async () => {
    p.stato.risposta = lettura({ operai: [{ nome: 'Rossi', fasce: [{ inizio: '08:00', fine: '17:00' }], ore_totali: 8 }] });
    await p.carica(mario.chiama);
    expect((await giorno(mario.id, '2026-12-22')).lavorati).toBe(480);
  });
  it.each([
    ['ore che non tornano', { operai: [{ nome: 'Rossi', fasce: [{ inizio: '08:00', fine: '12:00' }, { inizio: '13:00', fine: '15:00' }], ore_totali: 8 }] }],
    ['nome sconosciuto', { operai: [{ nome: 'Verdi', fasce: [], ore_totali: 8 }] }], ['data illeggibile', { data: null }], ['data futura', { data: '2026-12-30' }],
    ['ore incerte', { incerti: ['ore' as const] }], ['nessuna ora', { operai: [{ nome: 'Rossi', fasce: [], ore_totali: null }] }], ['foto sbagliata', { e_un_bollettino: false }],
  ])('nel dubbio aspetta una persona: %s', async (_n, x) => {
    p.stato.risposta = lettura(x);
    const r = await p.carica(mario.chiama);
    const b = (await mario.chiama('GET', `/bollettini/${r.dati.id}`)).dati;
    expect(b.stato).toBe('da_completare');
    expect(b.lettura.avvisi.length + b.lettura.incerti.length).toBeGreaterThan(0);
    expect((await mese(mario.id)).totali.lavorati).toBe(0);
    // Il tecnico conferma e le ore entrano.
    expect((await mario.chiama('PUT', `/bollettini/${r.dati.id}`, bollettino({ voci: [voce(mario.id, '08:00', '11:00')] }))).stato).toBe(200);
    expect((await giorno(mario.id, '2026-12-22')).lavorati).toBe(180);
  });
  it('se la lettura fallisce o è spenta il bollettino non si perde', async () => {
    p.stato.risposta = new Error('rete');
    const a = await p.carica(mario.chiama, JPG(1));
    expect((await mario.chiama('GET', `/bollettini/${a.dati.id}`)).dati).toMatchObject({ stato: 'da_completare', foto_id: expect.any(Number) });
    p.stato.attivo = false;
    const b = await p.carica(mario.chiama, JPG(2));
    expect((await mario.chiama('GET', `/bollettini/${b.dati.id}`)).dati.stato).toBe('da_completare');
  });
  it('la stessa foto o lo stesso invio non raddoppiano le ore', async () => {
    const a = await p.carica(mario.chiama, JPG(1), { uuid: 'invio-0001' }), b = await p.carica(mario.chiama, JPG(1), { uuid: 'invio-0001' }), c = await p.carica(mario.chiama, JPG(1), { uuid: 'invio-0002' });
    expect(b.dati.id).toBe(a.dati.id);
    expect(c.dati).toMatchObject({ id: a.dati.id, giaCaricato: true });
    expect((await p.carica(luca.chiama, JPG(1))).stato).toBe(409);
    expect((await giorno(mario.id, '2026-12-22')).lavorati).toBe(510);
  });
  it('rifiuta i file che non sono foto', async () => expect((await p.carica(mario.chiama, new TextEncoder().encode('<script>'))).stato).toBe(400));
  it('con la registrazione automatica spenta aspetta la conferma', async () => {
    const { chiaveAi: _, ...i } = (await p.titolare('GET', '/impostazioni')).dati;
    await p.titolare('PUT', '/impostazioni', { ...i, bollettini: { ...i.bollettini, registrazioneAutomatica: false } });
    const r = await p.carica(mario.chiama);
    expect((await mario.chiama('GET', `/bollettini/${r.dati.id}`)).dati.stato).toBe('da_completare');
  });
  it('partendo dall’agenda usa il cliente dell’intervento e lo segna fatto', async () => {
    const c = (await p.titolare('POST', '/clienti', { nome: 'Hotel Belvedere' })).dati.id, k = (await p.titolare('POST', '/impianti', { cliente_id: c, tipo: 'Caldaia', periodicita_mesi: 12 })).dati.id;
    const i = (await p.titolare('POST', '/interventi', { data: '2026-12-22', cliente_id: c, impianto_id: k, tipo_lavoro: 'manutenzione', tecnici: [mario.id] })).dati.id;
    const r = await p.carica(mario.chiama, JPG(), { intervento_id: String(i) });
    expect((await mario.chiama('GET', `/bollettini/${r.dati.id}`)).dati).toMatchObject({ cliente: 'Hotel Belvedere', tipo_lavoro: 'manutenzione', stato: 'registrato' });
    expect((await p.titolare('GET', '/interventi?dal=2026-12-21&al=2026-12-27')).dati[0].stato).toBe('fatto');
    expect((await p.titolare('GET', '/impianti')).dati[0]).toMatchObject({ ultima_manutenzione: '2026-12-22', prossima_manutenzione: '2027-12-22' });
    await p.titolare('POST', `/bollettini/${r.dati.id}/annulla`);
    expect((await p.titolare('GET', '/interventi?dal=2026-12-21&al=2026-12-27')).dati[0].stato).toBe('pianificato');
    expect((await mese(mario.id)).totali.lavorati).toBe(0);
  });
});

describe('permessi', () => {
  it('senza entrare non si vede niente', async () => {
    const c = p.client();
    for (const u of ['/io', '/bollettini', '/mensile?mese=2026-12', '/utenti', '/allegati/1', '/registro']) expect((await c('GET', u)).stato).toBe(401);
    expect((await c('POST', '/configura', { azienda: 'X', nome: 'X', cognome: 'X', username: 'xxx', password: '12345678' })).stato).toBe(403);
  });
  it('un tecnico non vede e non tocca le cose degli altri', async () => {
    const r = await p.carica(mario.chiama);
    const foto = (await mario.chiama('GET', `/bollettini/${r.dati.id}`)).dati.foto_id;
    expect((await mario.chiama('GET', `/allegati/${foto}`)).tipo).toBe('image/jpeg');
    expect((await luca.chiama('GET', `/bollettini/${r.dati.id}`)).stato).toBe(404);
    expect((await luca.chiama('GET', `/allegati/${foto}`)).stato).toBe(404);
    expect((await luca.chiama('PUT', `/bollettini/${r.dati.id}`, bollettino({ voci: [voce(luca.id, '08:00', '10:00')] }))).stato).toBe(404);
    expect((await luca.chiama('GET', '/bollettini')).dati.totale).toBe(0);
    expect((await luca.chiama('GET', `/mensile?mese=2026-12&utente=${mario.id}`)).stato).toBe(403);
    expect((await luca.chiama('GET', '/mensile?mese=2026-12')).dati.utenti.map((u: any) => u.utente.id)).toEqual([luca.id]);
    expect((await luca.chiama('POST', '/ore', { data: '2026-12-22', note: '', ...voce(mario.id, '08:00', '10:00') })).stato).toBe(403);
    for (const [m, u] of [['GET', '/utenti'], ['GET', '/cruscotto'], ['GET', '/impostazioni'], ['GET', '/registro'], ['GET', '/report?dal=2026-12-01&al=2026-12-31'], ['GET', '/mensile/excel?mese=2026-12'], ['GET', '/mezzi'], ['POST', '/movimenti']]) expect((await luca.chiama(m, u)).stato, u).toBe(403);
    for (const u of ['/clienti', '/interventi', '/utenti', '/scadenze', '/mensile/chiudi', '/bollettini/approva']) expect((await luca.chiama('POST', u, { ids: [], mese: '2026-11', nome: 'X' })).stato, u).toBe(403);
  });
  it('l’ufficio non vede i costi e non crea titolari', async () => {
    const u = await p.tecnico('Elena', 'Marchetti', { ruolo: 'ufficio', costo_orario: 20 });
    const lista = (await u.chiama('GET', '/utenti')).dati;
    expect(lista.every((x: any) => !('costo_orario' in x) && !('password_hash' in x))).toBe(true);
    expect((await u.chiama('GET', '/impostazioni')).stato).toBe(403);
    expect((await u.chiama('PUT', `/utenti/${u.id}`, { ...lista.find((x: any) => x.id === u.id), ruolo: 'titolare' })).stato).toBe(403);
    expect((await u.chiama('POST', '/utenti/1/invito')).stato).toBe(403);
    await u.chiama('PUT', `/utenti/${u.id}`, { ...lista.find((x: any) => x.id === u.id), telefono: '1' });
    expect((await p.titolare('GET', '/utenti')).dati.find((x: any) => x.id === u.id).costo_orario).toBe(20);
  });
  it('blocca le richieste da altri siti, gli inviti usati e chi prova le password', async () => {
    expect((await p.api.app.request('/entra', { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await p.client()('POST', `/invito/${mario.token}`, { password: 'rubata1234' })).stato).toBe(404);
    const c = p.client();
    for (let i = 0; i < 5; i++) expect((await c('POST', '/entra', { username: mario.username, password: 'x' })).stato).toBe(401);
    expect((await c('POST', '/entra', { username: mario.username, password: 'operaio123' })).stato).toBe(429);
    p.stato.adesso = '2026-12-23T10:01:00Z';
    expect((await c('POST', '/entra', { username: mario.username.toUpperCase(), password: 'operaio123' })).stato).toBe(200);
  });
  it('chi è disattivato resta fuori subito', async () => {
    const u = (await p.titolare('GET', '/utenti')).dati.find((x: any) => x.id === mario.id);
    await p.titolare('PUT', `/utenti/${mario.id}`, { ...u, attivo: false });
    expect((await mario.chiama('GET', '/io')).stato).toBe(401);
  });
});

describe('mese, approvazioni e chiusura', () => {
  const crea = (c: P['titolare'], x: Record<string, unknown>) => c('POST', '/bollettini', bollettino(x));
  it('dopo l’approvazione corregge solo l’ufficio', async () => {
    const id = (await crea(mario.chiama, { voci: [voce(mario.id, '08:00', '12:00')] })).dati.id;
    expect((await mario.chiama('PUT', `/bollettini/${id}`, bollettino({ voci: [voce(mario.id, '08:00', '13:00')] }))).stato).toBe(200);
    expect((await p.titolare('POST', '/bollettini/approva', { ids: [id] })).dati.approvati).toBe(1);
    expect((await mario.chiama('PUT', `/bollettini/${id}`, bollettino({ voci: [voce(mario.id, '08:00', '14:00')] }))).stato).toBe(403);
    expect((await p.titolare('PUT', `/bollettini/${id}`, bollettino({ voci: [voce(mario.id, '08:00', '14:00')] }))).stato).toBe(200);
    const r = (await p.titolare('GET', `/registro?oggetto=bollettino&id=${id}`)).dati;
    expect(r.map((x: any) => x.azione)).toEqual(['modificato', 'approvato', 'modificato', 'creato']);
    expect(r[0].dettagli.prima.voci[0].fine).toBe('13:00');
  });
  it('un mese chiuso non cambia più finché il titolare non lo riapre', async () => {
    const id = (await crea(p.titolare, { data: '2026-11-20', voci: [voce(mario.id, '08:00', '12:00')] })).dati.id;
    expect((await p.titolare('POST', '/mensile/chiudi', { mese: '2026-12' })).stato).toBe(400);
    expect((await p.titolare('POST', '/mensile/chiudi', { mese: '2026-11' })).stato).toBe(200);
    expect((await p.titolare('PUT', `/bollettini/${id}`, bollettino({ data: '2026-11-20', voci: [voce(mario.id, '08:00', '18:00')] }))).stato).toBe(409);
    expect((await p.titolare('PUT', `/bollettini/${id}`, bollettino({ data: '2026-12-01', voci: [voce(mario.id, '08:00', '18:00')] }))).stato).toBe(409);
    expect((await crea(p.titolare, { data: '2026-11-21', voci: [voce(mario.id, '08:00', '12:00')] })).stato).toBe(409);
    expect((await p.titolare('POST', '/ore', { data: '2026-11-21', note: '', ...voce(mario.id, '08:00', '12:00') })).stato).toBe(409);
    expect((await p.titolare('POST', '/assenze', { utente_id: mario.id, tipo: 'vacanze', dal: '2026-10-29', al: '2026-12-02' })).stato).toBe(409);
    p.stato.risposta = lettura({ data: '2026-11-25' });
    const f = await p.carica(mario.chiama);
    expect((await mario.chiama('GET', `/bollettini/${f.dati.id}`)).dati.stato).toBe('da_completare');
    expect((await mese(mario.id, '2026-11')).totali.lavorati).toBe(240);
    await p.titolare('POST', '/mensile/riapri', { mese: '2026-11' });
    expect((await p.titolare('PUT', `/bollettini/${id}`, bollettino({ data: '2026-11-20', voci: [voce(mario.id, '08:00', '10:00')] }))).stato).toBe(200);
  });
  it('non chiude con bollettini in sospeso', async () => {
    p.stato.risposta = lettura({ data: '2026-11-25', incerti: ['ore'] });
    await p.carica(mario.chiama);
    expect((await p.titolare('POST', '/mensile/chiudi', { mese: '2026-11' })).stato).toBe(409);
  });
  it('la conferma del dipendente decade se le ore cambiano', async () => {
    await crea(mario.chiama, { voci: [voce(mario.id, '08:00', '12:00')] });
    await mario.chiama('POST', '/mensile/conferma', { mese: '2026-12' });
    expect((await mese(mario.id)).confermato_il).toBeTruthy();
    await crea(mario.chiama, { voci: [voce(mario.id, '13:00', '14:00')] });
    expect((await mese(mario.id)).confermato_il).toBeNull();
  });
  it('controlla le ore inserite', async () => {
    expect((await crea(mario.chiama, { data: '2026-12-24', voci: [voce(mario.id, '08:00', '12:00')] })).stato).toBe(400);
    expect((await crea(mario.chiama, { data: '2026-10-01', voci: [voce(mario.id, '08:00', '12:00')] })).stato).toBe(400);
    expect((await crea(mario.chiama, { voci: [voce(mario.id, null, null, 0)] })).stato).toBe(400);
    expect((await crea(mario.chiama, { voci: [voce(mario.id, '25:00', '12:00')] })).stato).toBe(400);
    expect((await crea(mario.chiama, { data: '2026-02-30', voci: [voce(mario.id, '08:00', '12:00')] })).stato).toBe(400);
    // I minuti di una fascia li calcola il server, non il telefono.
    const id = (await crea(mario.chiama, { voci: [{ ...voce(mario.id, '08:00', '12:00'), minuti: 900 }] })).dati.id;
    expect((await mario.chiama('GET', `/bollettini/${id}`)).dati.minuti).toBe(240);
  });
  it('segnala le sovrapposizioni', async () => {
    await crea(mario.chiama, { voci: [voce(mario.id, '08:00', '12:00')] });
    const id = (await crea(mario.chiama, { voci: [voce(mario.id, '11:00', '13:00')] })).dati.id;
    expect((await p.titolare('GET', `/bollettini/${id}`)).dati.segnalazioni.map((x: any) => x.testo).join()).toContain('sovrappongono');
    expect((await giorno(mario.id, '2026-12-22')).lavorati).toBe(300);
  });
});

describe('assenze, saldi e pranzi', () => {
  it('vacanze: si chiedono, si approvano, finiscono nel mensile e nel saldo', async () => {
    const r = await mario.chiama('POST', '/assenze', { tipo: 'vacanze', dal: '2026-12-21', al: '2026-12-22' });
    expect(r.dati.stato).toBe('richiesta');
    expect((await mese(mario.id)).totali.assenze.vacanze).toBeUndefined();
    expect((await mario.chiama('POST', `/assenze/${r.dati.id}/decidi`, { approva: true })).stato).toBe(403);
    await p.titolare('POST', `/assenze/${r.dati.id}/decidi`, { approva: true });
    expect((await mese(mario.id)).totali.assenze.vacanze).toBe(960);
    expect((await mario.chiama('GET', '/assenze/saldi')).dati[0]).toMatchObject({ minutiGiorno: 480, vacanze: { iniziali: 4800, spettanti: 0, godute: 960, residue: 3840 } });
    expect((await mario.chiama('POST', '/assenze', { tipo: 'compensazione', dal: '2026-12-22', al: '2026-12-22' })).stato).toBe(409);
    expect((await mario.chiama('DELETE', `/assenze/${r.dati.id}`)).stato).toBe(403);
  });
  it('malattia e infortunio valgono subito', async () => {
    expect((await mario.chiama('POST', '/assenze', { tipo: 'malattia', dal: '2026-12-22', al: '2026-12-23' })).dati.stato).toBe('approvata');
    expect((await luca.chiama('POST', '/assenze', { tipo: 'infortunio_prof', dal: '2026-12-22', al: '2026-12-23', riferimento: 'SUVA 123' })).dati.stato).toBe('approvata');
  });
  it('il saldo ore somma le settimane, toglie ore mancanti e pagate; il 1° gennaio arrivano le vacanze nuove', async () => {
    // Settimana 51 (14–20 dicembre): 48 ore. Settimana 50: nessuna ora. Il conteggio parte da martedì 1° dicembre.
    for (const d of ['14', '15', '16', '17', '18', '19']) await p.titolare('POST', '/ore', { data: `2026-12-${d}`, note: '', ...voce(mario.id, null, null, 480) });
    let x = (await mario.chiama('GET', '/assenze/saldi')).dati[0];
    expect(x.ore).toMatchObject({ iniziali: 300, contatoreA: 300, mancanti: 32 * 60 + 40 * 60, residue: 600 - 72 * 60 });
    expect(x.contatoreB).toEqual({ maturate: 180, movimenti: 0, residue: 180 });
    expect((await mese(mario.id)).settimane.map((w: any) => w.numero)).toEqual([49, 50, 51, 52]);
    expect((await p.titolare('POST', '/movimenti', { utente_id: mario.id, data: '2026-12-23', conto: 'B', minuti: -180, motivo: 'Pagate con lo stipendio di dicembre' })).stato).toBe(201);
    expect((await mario.chiama('GET', '/assenze/saldi')).dati[0].contatoreB.residue).toBe(0);
    p.stato.adesso = '2027-01-04T10:00:00Z';
    x = (await mario.chiama('GET', '/assenze/saldi')).dati[0];
    expect(x.vacanze).toMatchObject({ spettanti: 25 * 480, residue: 35 * 480 });
  });
  it('un mese chiuso tiene il suo conteggio anche se le regole cambiano', async () => {
    for (const d of ['14', '15', '16', '17', '18', '19']) await p.titolare('POST', '/ore', { data: `2026-12-${d}`, note: '', ...voce(mario.id, null, null, 480) });
    p.stato.adesso = '2027-01-04T10:00:00Z';
    expect((await p.titolare('POST', '/mensile/chiudi', { mese: '2026-12' })).stato).toBe(200);
    const { chiaveAi: _, ...i } = (await p.titolare('GET', '/impostazioni')).dati;
    await p.titolare('PUT', '/impostazioni', { ...i, orario: { ...i.orario, contatoreA: 0 } });
    expect((await mario.chiama('GET', '/assenze/saldi')).dati[0].contatoreB.maturate).toBe(180);
  });
  it('il pranzo è uno al giorno: dal bollettino, dalla foto o con un tocco', async () => {
    const b = bollettino({ voci: [voce(mario.id, '08:00', '12:00'), voce(luca.id, '08:00', '12:00')], pranzi: [{ utente_id: mario.id, dove: 'cantiere' }, { utente_id: luca.id, dove: 'ristorante' }] });
    const id = (await mario.chiama('POST', '/bollettini', b)).dati.id;
    await mario.chiama('POST', '/bollettini', bollettino({ voci: [voce(mario.id, '13:00', '17:00')], pranzi: [{ utente_id: mario.id, dove: 'cantiere' }] }));
    expect((await mese(mario.id)).totali.pranzi).toEqual({ cantiere: 1, ufficio: 0, ristorante: 0 });
    expect((await mario.chiama('GET', `/bollettini/${id}`)).dati.pranzi).toEqual([{ utente_id: mario.id, dove: 'cantiere' }, { utente_id: luca.id, dove: 'ristorante' }]);
    expect((await mario.chiama('PUT', '/pranzo', { data: '2026-12-22', dove: 'ufficio' })).stato).toBe(200);
    expect((await giorno(mario.id, '2026-12-22')).pranzo).toBe('ufficio');
    expect((await mario.chiama('PUT', '/pranzo', { utente_id: luca.id, data: '2026-12-22', dove: null })).stato).toBe(403);
    expect((await mario.chiama('PUT', '/pranzo', { data: '2026-12-22', dove: 'casa' })).stato).toBe(400);
    // La foto non cancella quello che la persona ha già segnato.
    p.stato.risposta = lettura({ data: '2026-12-22', pranzo: 'ristorante' });
    await p.carica(mario.chiama);
    expect((await giorno(mario.id, '2026-12-22')).pranzo).toBe('ufficio');
    p.stato.risposta = lettura({ data: '2026-12-21', pranzo: 'ristorante' });
    await p.carica(mario.chiama, JPG(9));
    expect((await giorno(mario.id, '2026-12-21')).pranzo).toBe('ristorante');
  });
  it('rifiuta un numero AVS sbagliato e sistema quello giusto', async () => {
    const u = (await p.titolare('GET', '/utenti')).dati.find((x: any) => x.id === mario.id);
    expect((await p.titolare('PUT', `/utenti/${mario.id}`, { ...u, avs: '756.1234.5678.90' })).stato).toBe(400);
    await p.titolare('PUT', `/utenti/${mario.id}`, { ...u, avs: '7569217076985' });
    expect((await p.titolare('GET', '/utenti')).dati.find((x: any) => x.id === mario.id).avs).toBe('756.9217.0769.85');
  });
});

describe('esportazioni e schermate', () => {
  it('genera Excel e PDF validi e risponde alle schermate', async () => {
    const id = (await mario.chiama('POST', '/bollettini', bollettino({ cliente_testo: 'Caffè “Città”', voci: [voce(mario.id, '08:00', '19:00')], materiali: [{ descrizione: 'Tubo ½"', quantita: 2, um: 'm', prezzo: 3 }] }))).dati.id;
    const x = await p.titolare('GET', '/mensile/excel?mese=2026-12');
    expect(String.fromCharCode(...x.dati.slice(0, 2))).toBe('PK');
    for (const u of ['/mensile/pdf?mese=2026-12', `/bollettini/${id}/pdf`]) expect(String.fromCharCode(...(await mario.chiama('GET', u)).dati.slice(0, 4))).toBe('%PDF');
    for (const u of ['/cruscotto', '/oggi', '/report?dal=2026-12-01&al=2026-12-31', '/registro', '/assenze', '/scadenze', '/commesse', '/picchetto', '/movimenti', '/mezzi', '/impostazioni']) expect((await p.titolare('GET', u)).stato, u).toBe(200);
    expect((await mario.chiama('GET', '/oggi')).dati.mancanti[0].data).toBe('2026-12-09');
    expect((await p.titolare('GET', '/report?dal=2026-12-01&al=2026-12-31')).dati.perCliente[0]).toMatchObject({ nome: 'Caffè “Città”', minuti: 660, materiali: 6 });
  });
});
