import { apriDb } from '../server/node/sqlite.ts';
import { creaApi } from '../server/api.ts';
import { Errore, type Messaggio, type Piattaforma } from '../server/contesto.ts';
import type { Luogo } from '../shared/tipi.ts';
import type { LetturaGrezza } from '../server/lettura.ts';

export const JPG = (n = 0) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n >> 8, 1, 2, 3]);

export const lettura = (x: Partial<LetturaGrezza> = {}): LetturaGrezza => ({
  e_un_bollettino: true, numero: '147', data: '2026-12-22', cliente: 'Sig.ra Anna Ferari', indirizzo: 'Via Besso 88, Lugano', operai: [{ nome: 'Rossi M.', fasce: [{ inizio: '08:00', fine: '12:00' }, { inizio: '13:00', fine: '17:30' }], ore_totali: 8.5 }],
  telefono: null, email: null, commessa: null, firmatario: null, ore_viaggio: null, tipo_lavoro: 'riparazione', descrizione: 'Sostituito sifone', pranzo: null, pranzo_pagato_da: null, materiali: [{ descrizione: 'Sifone', quantita: 1, unita: 'pz' }], firma_cliente: true, note: null, incerti: [], ...x,
});

/** Programma intero in memoria, con orologio e lettore AI finti. */
export async function programma(adesso = '2026-12-23T10:00:00Z') {
  const stato = { adesso, risposta: lettura() as LetturaGrezza | Error, attivo: true, code: [] as (() => Promise<void>)[], chiamate: [] as string[], email: [] as Messaggio[], postaRotta: '', via: { indirizzo: 'Via Besso 88, 6900 Lugano', metri: 12 } as Luogo | null };
  const file = new Map<string, Uint8Array>();
  const p: Piattaforma = {
    db: apriDb(':memory:'), file: { salva: async (k, d) => { file.set(k, d); }, leggi: async (k) => file.get(k) ?? null },
    lettore: { attivo: () => stato.attivo, leggi: async ({ istruzioni }) => { stato.chiamate.push(istruzioni); if (stato.risposta instanceof Error) throw stato.risposta; return stato.risposta; } },
    password: { cifra: async (x) => `h:${x}`, verifica: async (x, h) => h === `h:${x}` }, dopo: (f) => { stato.code.push(f); }, adesso: () => new Date(stato.adesso), https: false,
    luoghi: { via: async () => stato.via },
    posta: { prova: async (c) => { if (c.password !== 'giusta') throw new Errore(409, 'rifiutata'); }, invia: async (_c, m) => { if (stato.postaRotta) throw new Errore(409, stato.postaRotta); stato.email.push(m); } },
  };
  const api = creaApi(p);
  const leggiTutto = async () => { while (stato.code.length) await stato.code.shift()!(); };

  function client() {
    let biscotto = '';
    return async (metodo: string, url: string, corpo?: unknown) => {
      const r = await api.app.request(url, { method: metodo, body: corpo instanceof FormData ? corpo : corpo === undefined ? undefined : JSON.stringify(corpo), headers: { ...(metodo === 'GET' ? {} : { 'X-MexiA': '1' }), ...(corpo && !(corpo instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(biscotto ? { Cookie: biscotto } : {}) } });
      const s = r.headers.get('set-cookie');
      if (s) biscotto = s.split(';')[0];
      const tipo = r.headers.get('content-type') ?? '';
      return { stato: r.status, dati: tipo.includes('json') ? await r.json() as any : new Uint8Array(await r.arrayBuffer()) as any, tipo };
    };
  }
  const titolare = client();
  await titolare('POST', '/configura', { azienda: 'Idraulica Prova', nome: 'Giorgio', cognome: 'Fontana', username: 'giorgio', password: 'segreta123' });
  const base = { ruolo: 'tecnico', vacanze_iniziali: 10, ore_iniziali: 5, saldo_dal: '2026-12-01' };
  async function tecnico(nome: string, cognome: string, extra = {}) {
    const username = nome.toLowerCase() + '.' + cognome.toLowerCase().replace(' ', '');
    const { dati } = await titolare('POST', '/utenti', { ...base, nome, cognome, username, ...extra });
    const inv = await titolare('POST', `/utenti/${dati.id}/invito`);
    const c = client();
    await c('POST', `/invito/${inv.dati.token}`, { password: 'operaio123' });
    return { id: dati.id as number, chiama: c, token: inv.dati.token as string, username };
  }
  const carica = async (c: ReturnType<typeof client>, foto = JPG(), extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.append('foto', new Blob([foto as BufferSource]), 'b');
    for (const [k, v] of Object.entries(extra)) f.append(k, v);
    const r = await c('POST', '/bollettini/foto', f);
    await leggiTutto();
    return r;
  };
  return { api, stato, file, titolare, client, tecnico, carica, leggiTutto, db: p.db, p };
}
export const voce = (utente_id: number, inizio: string | null, fine: string | null, minuti = 0, tipo = 'lavoro') => ({ utente_id, tipo, inizio, fine, pausa_min: 0, minuti });
export const bollettino = (x: Record<string, unknown>) => ({ data: '2026-12-22', tipo_lavoro: 'riparazione', ...x });
