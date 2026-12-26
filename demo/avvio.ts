// La prova online: lo stesso server dell'azienda gira dentro la pagina, con un database in memoria e dati inventati.
import '@fontsource/caveat/latin-500.css';
import avviaSql, { type Database } from 'sql.js/dist/sql-asm.js';
import { z } from 'zod';
import { aggiungiGiorni, giornoSettimana } from '../shared/date.ts';
import { festa } from '../shared/festivita.ts';
import { creaApi } from '../server/api.ts';
import { Errore, sha256, type Piattaforma } from '../server/contesto.ts';
import type { Db } from '../server/db.ts';
import { SchemaLettura, type LetturaGrezza } from '../server/lettura.ts';
import { datiDiProva } from '../server/prova.ts';
import { ambiente } from '../web/src/ambiente.ts';
import { leggiModello } from '../web/src/pdf.ts';
import { disegna, type Foglio } from './foglio.ts';

interface Claude { use(nome: string): Promise<any> }
const claude = (window as unknown as { claude?: Claude }).claude;
/** Le funzioni di Claude possono mancare o rispondere tardi: dopo qualche secondo si va avanti senza. */
const usa = (nome: string) => { const p = claude?.use(nome).catch(() => null) ?? Promise.resolve(null); return () => Promise.race([p, new Promise<null>((ok) => setTimeout(ok, 8000, null))]); };
const lettura = usa('sample'), salvataggi = usa('downloads');

function adattatore(d: Database): Db {
  const pronte = new Map<string, ReturnType<Database['prepare']>>();
  const st = (sql: string) => { let x = pronte.get(sql); if (!x) pronte.set(sql, (x = d.prepare(sql))); return x; };
  const all = (sql: string, p: any[]) => { const s = st(sql), righe: any[] = []; try { s.bind(p); while (s.step()) righe.push(s.getAsObject()); } finally { s.reset(); } return righe; };
  return {
    all: (sql, ...p) => all(sql, p) as any,
    get: (sql, ...p) => all(sql, p)[0] as any,
    // Chi usa RETURNING passa da `all`; qui servono solo il numero di righe e l'ultimo id.
    run: (sql, ...p) => { all(sql, p); return { changes: d.getRowsModified(), id: all('SELECT last_insert_rowid() AS id', [])[0].id as number }; },
    exec: (sql) => { d.exec(sql); },
  };
}

async function avvia() {
  const SQL = await avviaSql();
  const db = adattatore(new SQL.Database());
  const file = new Map<string, Uint8Array>(), preparate = new Map<string, LetturaGrezza>();
  let chi = 0, marchio: string | null = null;

  const piattaforma: Piattaforma = {
    db,
    file: { async salva(k, d) { file.set(k, d); }, async leggi(k) { return file.get(k) ?? null; } },
    lettore: {
      attivo: () => true,
      async leggi({ immagini, istruzioni }) {
        const pronta = preparate.get(await sha256(immagini[0].dati));
        if (pronta) { await new Promise((ok) => setTimeout(ok, 1800)); return pronta; }
        const sample = await lettura();
        if (!sample || !(await sample.limits().catch(() => null))?.images) throw new Errore(502, 'Qui la lettura delle tue foto non è disponibile: usa uno dei fogli di prova.');
        try {
          const r = await sample.json(`${istruzioni}\n\nRispondi solo con un oggetto JSON che rispetta questo schema:\n${JSON.stringify(z.toJSONSchema(SchemaLettura))}`, { images: immagini.map((i) => new Blob([i.dati as BlobPart], { type: i.mime })), cache: false });
          return SchemaLettura.parse(r);
        } catch (e) {
          const codice = (e as { code?: string }).code;
          throw new Errore(502, codice === 'rate_limited' ? 'Troppe letture insieme: riprova tra un minuto.' : codice === 'not_granted' ? 'Senza il tuo permesso Claude non può leggere la foto.' : 'La lettura automatica non è riuscita.');
        }
      },
    },
    password: { async cifra() { return ''; }, async verifica() { return false; } },
    dopo: (fn) => { setTimeout(() => void fn().catch((e) => console.error(e)), 0); },
    adesso: () => new Date(),
    https: true,
    demo: { utente: () => chi },
  };

  const { app, bollettini, servizi } = creaApi(piattaforma);
  await datiDiProva(servizi, bollettini, null);
  const persone = db.all<{ id: number; nome: string; cognome: string; username: string; ruolo: string }>("SELECT id, nome, cognome, username, ruolo FROM utenti WHERE attivo = 1 ORDER BY CASE ruolo WHEN 'titolare' THEN 1 WHEN 'ufficio' THEN 2 ELSE 3 END, id");
  const id = (username: string) => persone.find((p) => p.username === username)!.id;
  chi = id('mrossi');

  // I fogli di prova riempiono buchi veri dei dati inventati: il giorno che Luca ha scordato e oggi.
  const oggi = servizi.oggi();
  const scoperto = (u: number) => { for (let g = aggiungiGiorni(oggi, -1), i = 0; i < 9; i++, g = aggiungiGiorni(g, -1)) if (giornoSettimana(g) < 5 && !festa(g) && !db.get('SELECT 1 FROM voci_ore WHERE utente_id = ? AND data = ?', u, g)) return g; return oggi; };
  const luca = scoperto(id('lbianchi')), a = (d: string) => `${+d.slice(8)}.${+d.slice(5, 7)}.${d.slice(2, 4)}`;
  const base = { e_un_bollettino: true, ore_viaggio: null, note: null, telefono: null, email: null, commessa: null, firmatario: null, pranzo_pagato_da: null as string | null, incerti: [] as LetturaGrezza['incerti'] };
  const fogli: { nome: string; foglio: Foglio; letto: LetturaGrezza }[] = [
    {
      nome: 'Giornata di Luca, che mancava',
      foglio: { numero: '4182', data: a(luca), cliente: 'Condominio I Tigli', luogo: 'Via Cantonale 18, Lugano', righe: [['Bianchi L.', '07:30', '12:00'], ['Bianchi L.', '13:00', '16:30']], lavoro: 'Sost. circolatore riscaldamento, spurgo e controllo pressione vaso espansione', materiale: [['1', 'circolatore 25-60'], ['2', 'valvole a sfera 1"']], pranzo: 'cantiere', firma: 'Galli', gira: 1.4 },
      letto: { ...base, numero: '4182', data: luca, cliente: 'Condominio I Tigli', indirizzo: 'Via Cantonale 18, Lugano', operai: [{ nome: 'Bianchi L.', fasce: [{ inizio: '07:30', fine: '12:00' }, { inizio: '13:00', fine: '16:30' }], ore_totali: null }], tipo_lavoro: 'riparazione', descrizione: 'Sost. circolatore riscaldamento, spurgo e controllo pressione vaso espansione', pranzo: 'cantiere', materiali: [{ descrizione: 'Circolatore 25-60', quantita: 1, unita: 'pz' }, { descrizione: 'Valvole a sfera 1"', quantita: 2, unita: 'pz' }], firma_cliente: true },
    },
    {
      nome: 'Oggi in due, pranzo al ristorante',
      foglio: { numero: '4183', data: a(oggi), cliente: 'Grotto dal Gino', luogo: 'Gordola', righe: [['Rossi', '10.30', '12.00'], ['Costa', '10.30', '12.00']], lavoro: 'Perdita scarico lavello cucina. Rifatto sifone e pulizia condotta', materiale: [['1', 'sifone inox'], ['3 m', 'tubo PE 50']], pranzo: 'ristorante', pagatoDa: 'ditta', firma: 'G. Pini', gira: -1.1 },
      letto: { ...base, numero: '4183', data: oggi, cliente: 'Grotto dal Gino', indirizzo: 'Gordola', operai: ['Rossi', 'Costa'].map((nome) => ({ nome, fasce: [{ inizio: '10:30', fine: '12:00' }], ore_totali: null })), tipo_lavoro: 'riparazione', descrizione: 'Perdita scarico lavello cucina. Rifatto sifone e pulizia condotta', pranzo: 'ristorante', pranzo_pagato_da: 'Ditta', materiali: [{ descrizione: 'Sifone inox', quantita: 1, unita: 'pz' }, { descrizione: 'Tubo PE 50', quantita: 3, unita: 'm' }], firma_cliente: true },
    },
    {
      nome: 'Orario illeggibile, chiede conferma',
      foglio: { numero: '4184', data: a(oggi), cliente: 'Fam. Pedrazini', luogo: 'Bellinzona', righe: [['Mario', '14', '1?.30']], lavoro: 'Boiler non scalda, cambiato termostato', materiale: [], pranzo: null, firma: '', gira: -2.1 },
      letto: { ...base, numero: '4184', data: oggi, cliente: 'Fam. Pedrazini', indirizzo: 'Bellinzona', operai: [{ nome: 'Mario', fasce: [{ inizio: '14:00', fine: '15:30' }], ore_totali: null }], tipo_lavoro: 'riparazione', descrizione: 'Boiler non scalda, cambiato termostato', pranzo: null, materiali: [], firma_cliente: false, incerti: ['ore'] },
    },
  ];
  const fotoDiProva = await Promise.all(fogli.map(async ({ nome, foglio, letto }) => {
    const foto = await disegna(foglio);
    preparate.set(await sha256(new Uint8Array(await foto.arrayBuffer())), letto);
    return { nome, foto, url: URL.createObjectURL(foto) };
  }));

  Object.assign(ambiente, {
    chiama: async (url: string, init: RequestInit) => app.request(url, init),
    urlFoto: (percorso: string) => (percorso === '/modello/logo' ? marchio : null),
    async salva(dati: Blob, nome: string) {
      const d = await salvataggi();
      if (!d) throw new Error('In questa prova i file non si possono scaricare.');
      try { await d.save({ filename: nome, data: dati }); } catch (e) { if ((e as { code?: string }).code !== 'declined') throw new Error('Il file non si è potuto scaricare.'); }
    },
    cronologia: false,
    coda: false,
    demo: { utenti: persone.map((p) => ({ id: p.id, nome: `${p.nome} ${p.cognome}`, ruolo: p.ruolo })), attuale: () => chi, cambia: (n: number) => { chi = n; }, fotoDiProva },
  } satisfies typeof ambiente);
  // Il foglio della ditta, se chi costruisce la prova l'ha messo qui accanto: non sta nel progetto pubblico.
  const [modulo] = Object.values(import.meta.glob<string>('./modello-ditta.pdf', { query: '?inline', import: 'default', eager: true }));
  if (modulo) try {
    const foglio = new Blob([Uint8Array.from(atob(modulo.split(',')[1]), (x) => x.charCodeAt(0))], { type: 'application/pdf' }), { righe, logo } = await leggiModello(foglio), d = new FormData();
    d.append('foglio', foglio, 'foglio.pdf'); if (logo) d.append('logo', logo, 'logo.png'); d.append('righe', JSON.stringify(righe));
    const prima = chi;
    chi = id('titolare');
    const r = await app.request('/impostazioni/modello', { method: 'PUT', body: d, headers: { 'X-MexiA': '1' } });
    if (!r.ok) console.error(await r.text()); else if (logo) marchio = URL.createObjectURL(logo);
    chi = prima;
  } catch (e) { console.error(e); }
  await import('../web/src/main.tsx');
}

avvia().catch((e) => {
  console.error(e);
  document.getElementById('app')!.textContent = 'La prova non è partita. Ricarica la pagina, oppure aprila con un browser aggiornato.';
});
