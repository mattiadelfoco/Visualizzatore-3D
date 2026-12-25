import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { Errore, type Piattaforma } from '../contesto.ts';
import type { Db } from '../db.ts';
import { SchemaLettura } from '../lettura.ts';

function spiega(e: unknown): Errore {
  if (e instanceof Errore) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new Errore(502, 'La chiave per la lettura automatica non è valida: controllala nelle impostazioni.');
  if (e instanceof Anthropic.RateLimitError) return new Errore(502, 'Troppe letture insieme: riprova tra un minuto.');
  if (e instanceof Anthropic.BadRequestError && /credit/i.test(e.message)) return new Errore(502, 'Il credito per la lettura automatica è finito: va ricaricato su platform.claude.com.');
  if (e instanceof Anthropic.APIConnectionError) return new Errore(502, 'Il server non riesce a collegarsi al servizio di lettura: riprova.');
  console.error('Lettura automatica:', e instanceof Error ? e.message : e);
  return new Errore(502, 'La lettura automatica non è riuscita: scrivi tu le ore guardando il bollettino.');
}

/** Lettura dei bollettini, in foto o in PDF, con Claude. La chiave viene dall'ambiente oppure dalle impostazioni. */
export function lettoreClaude(db: () => Db, ambiente: { chiave?: string; baseURL?: string }): Piattaforma['lettore'] {
  const daApp = () => { const r = db().get<{ valore: string }>("SELECT valore FROM impostazioni WHERE chiave = 'chiave_ai'"); return r ? (JSON.parse(r.valore) as string) : ''; };
  const chiave = () => ambiente.chiave || daApp();
  const client = () => new Anthropic({ apiKey: chiave(), ...(ambiente.baseURL ? { baseURL: ambiente.baseURL } : {}), timeout: 120_000, maxRetries: 3 });
  return {
    attivo: () => !!chiave(),
    origine: () => (ambiente.chiave ? 'ambiente' : daApp() ? 'app' : null),
    async leggi({ immagini, istruzioni, modello }) {
      try {
        const r = await client().messages.parse({
          model: modello,
          max_tokens: 16000,
          messages: [{
            role: 'user',
            content: [
              ...immagini.map((i) => {
                const data = Buffer.from(i.dati).toString('base64');
                return i.mime === 'application/pdf' ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
                  : { type: 'image' as const, source: { type: 'base64' as const, media_type: i.mime as 'image/jpeg' | 'image/png' | 'image/webp', data } };
              }),
              { type: 'text', text: istruzioni },
            ],
          }],
          output_config: { effort: 'medium', format: zodOutputFormat(SchemaLettura) },
        });
        if (r.stop_reason !== 'end_turn' || !r.parsed_output) throw new Error(`risposta non utilizzabile (${r.stop_reason})`);
        return SchemaLettura.parse(r.parsed_output);
      } catch (e) { throw spiega(e); }
    },
    async prova(modello) { try { await client().models.retrieve(modello); } catch (e) { throw spiega(e); } },
  };
}
