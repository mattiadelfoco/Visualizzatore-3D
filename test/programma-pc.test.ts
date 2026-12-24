import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creaApi } from '../server/api.ts';
import { creaCollegamento } from '../server/node/collegamento.ts';
import { creaCopie } from '../server/node/copie.ts';
import { programma } from './aiuto.ts';

const cartelle: string[] = [], daChiudere: (() => void)[] = [];
const cartella = () => { const c = mkdtempSync(join(tmpdir(), 'idroore-')); cartelle.push(c); return c; };
afterEach(() => { daChiudere.splice(0).forEach((f) => f()); cartelle.splice(0).forEach((c) => rmSync(c, { recursive: true, force: true })); delete process.env.FINTO; });

function collegamento(dove = cartella(), verifica = async (_: string) => true) {
  const c = creaCollegamento({ programma: [process.execPath, resolve('test/finto-cloudflared.mjs')], cartella: dove, porta: 47311, verifica, attese: { prima: 10, poi: 1000, riavvio: 40 } });
  daChiudere.push(c.chiudi);
  return { c, dove, comandi: () => readFileSync(join(dove, 'comandi.txt'), 'utf8') };
}
const aspetta = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 20 });

describe('collegamento dei telefoni', () => {
  it('per provare prende l’indirizzo da cloudflared e lo dichiara attivo solo dopo averlo chiamato', async () => {
    let raggiungibile = false;
    const { c } = collegamento(undefined, async () => raggiungibile);
    c.prova();
    await aspetta(() => expect(c.stato()).toMatchObject({ modo: 'prova', fase: 'avvio', indirizzo: 'https://prova-di-parole.trycloudflare.com', controllo: { ok: false } }));
    raggiungibile = true;
    await aspetta(() => expect(c.stato()).toMatchObject({ fase: 'attivo', controllo: { ok: true } }));
    c.spegni();
    expect(c.stato()).toMatchObject({ modo: null, fase: 'spento', indirizzo: null });
  });

  it('prepara l’indirizzo fisso e al riavvio del PC lo riaccende da solo', async () => {
    const { c, dove, comandi } = collegamento();
    c.fisso('ore.ditta.ch');
    await aspetta(() => expect(c.stato().accesso).toContain('https://dash.cloudflare.com/argotunnel'));
    await aspetta(() => expect(c.stato()).toMatchObject({ modo: 'fisso', fase: 'attivo', indirizzo: 'https://ore.ditta.ch', fisso: 'ore.ditta.ch' }));
    expect(comandi()).toContain('route dns 11111111-2222-3333-4444-555555555555 ore.ditta.ch');
    expect(comandi()).toContain('--url http://127.0.0.1:47311 11111111-2222-3333-4444-555555555555');
    c.chiudi();
    const dopo = collegamento(dove);
    dopo.c.riprendi();
    await aspetta(() => expect(dopo.c.stato()).toMatchObject({ fase: 'attivo', indirizzo: 'https://ore.ditta.ch' }));
    expect(dopo.comandi().match(/tunnel login/g)).toHaveLength(1);
  });

  it('spiega che cosa non va: accesso non finito, nome occupato, dominio sbagliato', async () => {
    for (const [finto, frase] of [['rinuncia', 'non è stato completato'], ['occupato', 'già usato per qualcos’altro'], ['altro-dominio', 'un dominio diverso']]) {
      process.env.FINTO = finto;
      const { c } = collegamento();
      c.fisso('ore.ditta.ch');
      await aspetta(() => expect(c.stato()).toMatchObject({ fase: 'errore' }));
      expect(c.stato().errore).toContain(frase);
      expect(c.stato().fisso).toBeNull();
    }
  });

  it('se il collegamento cade lo riapre', async () => {
    process.env.FINTO = 'cade';
    const { c, comandi } = collegamento();
    c.prova();
    await aspetta(() => expect(c.stato()).toMatchObject({ fase: 'errore', errore: 'failed to dial to edge', indirizzo: null }));
    delete process.env.FINTO;
    await aspetta(() => expect(c.stato().fase).toBe('attivo'));
    expect(comandi().trim().split('\n').length).toBeGreaterThan(1);
  });
});

describe('copie di sicurezza', () => {
  const prepara = () => {
    const dati = cartella(), foto = join(dati, 'foto');
    mkdirSync(join(foto, '2026-12'), { recursive: true });
    writeFileSync(join(foto, '2026-12', 'a.jpg'), 'foto a');
    const carte = join(dati, 'collegamento');
    mkdirSync(join(carte, '.cloudflared'), { recursive: true });
    writeFileSync(join(carte, '.cloudflared', 'cert.pem'), 'carta');
    return { dati, foto, copie: creaCopie({ dati, foto, collegamento: carte, oggi: () => '2026-12-24', backup: (d) => writeFileSync(d, 'database') }) };
  };
  it('mette database e foto nella seconda cartella, e poi solo le foto nuove', () => {
    const { copie, foto } = prepara(), dest = join(cartella(), 'IdroOre copia');
    copie.scegli(dest);
    expect(readFileSync(join(dest, 'idroore.db'), 'utf8')).toBe('database');
    expect(readFileSync(join(dest, 'foto', '2026-12', 'a.jpg'), 'utf8')).toBe('foto a');
    expect(readFileSync(join(dest, 'collegamento', '.cloudflared', 'cert.pem'), 'utf8')).toBe('carta');
    writeFileSync(join(foto, '2026-12', 'b.jpg'), 'foto b');
    copie.adesso();
    expect(readdirSync(join(dest, 'foto', '2026-12')).sort()).toEqual(['a.jpg', 'b.jpg']);
    expect(copie.stato()).toMatchObject({ cartella: dest, errore: null });
  });
  it('se la chiavetta non c’è lo dice e non crea una cartella finta', () => {
    const { copie, dati } = prepara(), dest = join(cartella(), 'chiavetta');
    copie.scegli(dest);
    rmSync(dest, { recursive: true });
    copie.giornaliera();
    expect(existsSync(dest)).toBe(false);
    expect(copie.stato().errore).toContain('è collegata?');
    expect(readdirSync(join(dati, 'copie'))).toEqual(['idroore-2026-12-24.db']);
    expect(() => copie.scegli(join(dati, 'dentro'))).toThrow('dentro quella dei dati');
  });
});

describe('richieste che arrivano da internet', () => {
  it('non possono fare il primo avvio né cambiare collegamento e copie, e hanno il biscotto sicuro', async () => {
    const x = await programma();
    let acceso = '';
    const api = creaApi({ ...x.p, collegamento: { stato: () => ({ modo: 'fisso', fase: 'attivo', indirizzo: 'https://ore.ditta.ch', fisso: 'ore.ditta.ch' }), prova: () => { acceso = 'prova'; }, fisso: (i) => { acceso = i ?? ''; }, spegni: () => { acceso = ''; } }, copie: { stato: () => ({ dati: '', cartella: '', ultima: null, errore: null, consigliata: null }), scegli: () => {}, adesso: () => {} } });
    const chiedi = (url: string, corpo: unknown, fuori: boolean, biscotto = '') => api.app.request(url, { method: 'POST', body: JSON.stringify(corpo), headers: { 'X-IdroOre': '1', 'Content-Type': 'application/json', Cookie: biscotto } }, { fuori });
    const da = async (fuori: boolean) => { const r = await chiedi('/entra', { username: 'giorgio', password: 'segreta123' }, fuori); return r.headers.get('set-cookie')!; };
    expect(await da(true)).toContain('Secure');
    const qui = await da(false);
    expect(qui).not.toContain('Secure');
    const b = qui.split(';')[0];
    expect((await chiedi('/telefoni/prova', {}, true, b)).status).toBe(403);
    expect((await chiedi('/telefoni/prova', {}, false, b)).status).toBe(200);
    expect((await chiedi('/telefoni/fisso', { indirizzo: 'https://Ore.Ditta.ch/' }, false, b)).status).toBe(200);
    expect(acceso).toBe('ore.ditta.ch');
    expect((await chiedi('/telefoni/fisso', { indirizzo: 'ditta.ch' }, false, b)).status).toBe(400);
    const inv = await (await chiedi('/utenti/1/invito', {}, false, b)).json();
    expect(inv.indirizzo).toBe('https://ore.ditta.ch');
  });
  it('il primo avvio da internet è rifiutato', async () => {
    const { p } = await programma();
    p.db.run('DELETE FROM sessioni'); p.db.run('DELETE FROM registro'); p.db.run('DELETE FROM utenti');
    const r = (fuori: boolean) => creaApi(p).app.request('/configura', { method: 'POST', headers: { 'X-IdroOre': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ azienda: 'X', nome: 'A', cognome: 'B', username: 'capo', password: 'segreta123' }) }, { fuori });
    expect((await r(true)).status).toBe(403);
    expect((await r(false)).status).toBe(200);
    expect((await r(false)).status).toBe(403);
  });
});
