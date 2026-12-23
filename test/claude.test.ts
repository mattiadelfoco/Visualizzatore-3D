// Il vero SDK contro un finto servizio: controlla cosa si invia e come si reagisce alle risposte.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { lettoreClaude } from '../server/node/claude.ts';
import { apriDb } from '../server/node/sqlite.ts';
import { JPG, lettura } from './aiuto.ts';

let server: Server, url: string, richiesta: any, testa: any, rispondi: () => { stato?: number; corpo: unknown };
beforeAll(async () => {
  server = createServer((req, res) => { let b = ''; req.on('data', (x) => (b += x)).on('end', () => { richiesta = b ? JSON.parse(b) : null; testa = req.headers; const r = rispondi(); res.writeHead(r.stato ?? 200, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(r.corpo)); }); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => { server.close(); });

const messaggio = (testo: string, stop_reason = 'end_turn') => ({ corpo: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: testo }], stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const lettore = () => lettoreClaude(() => apriDb(':memory:'), { chiave: 'sk-ant-finta', baseURL: url });
const leggi = () => lettore().leggi({ immagini: [{ mime: 'image/jpeg', dati: JPG() }], istruzioni: 'leggi', modello: 'claude-opus-5-6' });

it('invia foto, istruzioni e schema, e riceve i dati', async () => {
  rispondi = () => messaggio(JSON.stringify(lettura()));
  expect(await leggi()).toEqual(lettura());
  expect(testa.authorization).toBe('Bearer sk-ant-finta');
  expect(richiesta.model).toBe('claude-opus-5-6');
  expect(richiesta.messages[0].content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(JPG()).toString('base64') } });
  expect(richiesta.output_config.format.type).toBe('json_schema');
  const schema = richiesta.output_config.format.schema;
  expect(schema.additionalProperties).toBe(false);
  expect(schema.required).toContain('operai');
  for (const k of ['temperature', 'thinking', 'tool_choice']) expect(richiesta).not.toHaveProperty(k);
});
it.each([
  ['chiave sbagliata', () => ({ stato: 401, corpo: { type: 'error', error: { type: 'authentication_error', message: 'x' } } }), /chiave/],
  ['rifiuto', () => messaggio('', 'refusal'), /scrivi tu le ore/], ['risposta troncata', () => messaggio('{"e_un', 'max_tokens'), /scrivi tu le ore/],
  ['schema non rispettato', () => messaggio('{"data": 3}', 'end_turn'), /scrivi tu le ore/],
] as const)('errori spiegati in italiano: %s', async (_n, r, atteso) => { rispondi = r as any; await expect(leggi()).rejects.toThrow(atteso); });
