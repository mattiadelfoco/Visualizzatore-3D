import { createTransport } from 'nodemailer';
import { Errore, type Casella, type Piattaforma } from '../contesto.ts';

function spiega(e: any): Errore {
  const testo = `${e?.response ?? ''} ${e?.message ?? ''}`;
  if (e?.code === 'EAUTH' || /\b53[45]\b/.test(testo)) return new Errore(409, 'La casella ha rifiutato nome utente o password. Alcuni servizi, come Gmail, vogliono una “password per le app”.');
  if (e?.code === 'EENVELOPE' || /\b55[0-4]\b/.test(testo)) return new Errore(409, 'Il server della posta ha rifiutato il destinatario: controlla l’indirizzo.');
  if (/certificate|self.signed|altnames/i.test(testo)) return new Errore(409, 'Il server della posta non ha un certificato valido: controlla il nome del server.');
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'ECONNREFUSED'].includes(e?.code)) return new Errore(409, 'Non riesco a collegarmi al server della posta: controlla nome del server, porta e internet.');
  console.error('Posta:', e?.message ?? e);
  return new Errore(409, 'L’email non è partita: riprova tra poco.');
}

/** Spedisce dalla casella dell'azienda (SMTP), sempre con collegamento cifrato. */
export function postaSmtp(): NonNullable<Piattaforma['posta']> {
  const apri = (c: Casella) => createTransport({ host: c.server, port: c.porta, secure: c.porta === 465, requireTLS: c.porta !== 465, auth: { user: c.utente, pass: c.password }, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 });
  return {
    async prova(c) { const t = apri(c); try { await t.verify(); } catch (e) { throw spiega(e); } finally { t.close(); } },
    async invia(c, m) {
      const t = apri(c);
      try {
        await t.sendMail({ from: { name: m.da.nome, address: m.da.indirizzo }, to: m.a, subject: m.oggetto, text: m.testo, attachments: m.allegati.map((a) => ({ filename: a.nome, contentType: a.mime, content: Buffer.from(a.dati) })) });
      } catch (e) { throw spiega(e); } finally { t.close(); }
    },
  };
}
