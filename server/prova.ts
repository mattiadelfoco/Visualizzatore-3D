// Azienda inventata per provare il programma: un mese e mezzo di lavoro fino a oggi.
import { aggiungiGiorni, aggiungiMesi, giornoSettimana, intervallo, spostaMese } from '../shared/date.ts';
import { FESTE_PARIFICATE, festaPagata } from '../shared/festivita.ts';
import { vacanzeCcl } from '../shared/ore.ts';
import type { TipoLavoro } from '../shared/tipi.ts';
import type { Bollettini, BollettinoInput } from './bollettini.ts';
import type { Servizi, UtenteCorrente } from './contesto.ts';

/** Domeniche e feste pagate. */
const nonLavorativo = (d: string) => giornoSettimana(d) === 6 || festaPagata(d, FESTE_PARIFICATE);

function caso(seme: number) {
  return () => { seme = (seme * 1664525 + 1013904223) >>> 0; return seme / 4294967296; };
}

// Numeri di telefono e targhe che non esistono: nessuno chiama per sbaglio una persona vera.
const CLIENTI: [string, string, string, string, string, number | null][] = [
  ['Condominio Al Parco', 'condominio', 'Via Trevano 14', '6900 Lugano', '091 000 01 10', 98], ['Grotto dal Gino Sagl', 'azienda', 'Via Cantonale 6', '6928 Manno', '091 000 01 23', 105],
  ['Anna Ferrari', 'privato', 'Via Besso 88', '6900 Lugano', '079 000 01 42', 95], ['Condominio I Tigli', 'condominio', 'Via dei Tigli 3', '6982 Agno', '091 000 01 55', 98],
  ['Hotel Belvedere SA', 'azienda', 'Riva Paradiso 21', '6900 Paradiso', '091 000 01 68', 110], ['Paolo Bernasconi', 'privato', 'Via Franscini 5', '6850 Mendrisio', '076 000 01 71', 95],
  ['Scuola elementare Bozzoreda', 'ente', 'Via Bozzoreda 40', '6963 Pregassona', '091 000 01 84', 100], ['Giulia Pedrazzini', 'privato', 'Via San Gottardo 112', '6500 Bellinzona', '078 000 01 97', 95],
  ['Officine Meccaniche Riva SA', 'azienda', 'Via Industria 9', '6934 Bioggio', '091 000 02 03', 105], ['Condominio Residenza Lago', 'condominio', 'Via Lungolago 77', '6987 Caslano', '091 000 02 16', 98],
  ['Marco Cavadini', 'privato', 'Via Motta 18', '6830 Chiasso', '079 000 02 29', 95], ['Palestra Movimento', 'azienda', 'Via Stazione 30', '6600 Locarno', '091 000 02 32', 105],
];
const LAVORI: [TipoLavoro, string, [string, number, string, number][]][] = [
  ['riparazione', 'Sostituito flessibile e rubinetto lavabo, prova tenuta', [['Flessibile inox 1/2" 40 cm', 2, 'pz', 9.5], ['Miscelatore lavabo', 1, 'pz', 145]]],
  ['manutenzione', 'Manutenzione caldaia, pulizia bruciatore e analisi fumi', [['Guarnizione camera di combustione', 1, 'pz', 18.5]]],
  ['riparazione', 'Cercata perdita sotto traccia in bagno, riparato tubo multistrato', [['Tubo multistrato 20 mm', 3, 'm', 2.9], ['Raccordo a pressare 20', 4, 'pz', 5.4]]],
  ['installazione', 'Montato bollitore 80 litri con gruppo di sicurezza', [['Bollitore elettrico 80 l', 1, 'pz', 620], ['Gruppo di sicurezza 1/2"', 1, 'pz', 48]]],
  ['urgenza', 'Colonna di scarico intasata, disostruzione con sonda', []],
  ['riparazione', 'Sostituito circolatore riscaldamento', [['Circolatore 25/60', 1, 'pz', 385]]],
  ['regia', 'Assistenza al muratore, spostati attacchi cucina', []],
  ['installazione', 'Posati collettori e tubazioni bagno piano primo', [['Collettore 6 vie', 1, 'pz', 92], ['Tubo multistrato 16 mm', 25, 'm', 1.7]]],
  ['sopralluogo', 'Sopralluogo e misure per rifacimento bagno', []],
];

export async function datiDiProva(s: Servizi, bol: Bollettini, passwordHash: string | null, foto: Uint8Array[] = []): Promise<void> {
  const db = s.db, oggi = s.oggi(), r = caso(7), scegli = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const lavorativi = intervallo(aggiungiGiorni(oggi, 1), aggiungiGiorni(oggi, 14)).filter((d) => giornoSettimana(d) < 5 && !nonLavorativo(d));
  const anno = oggi.slice(0, 4), scorso = spostaMese(oggi.slice(0, 7), -1);
  s.scriviImpostazione('azienda', { nome: 'S.I.A.B. Sagl', indirizzo: 'Via di prova 1, 6900 Lugano', idi: 'CHE-000.000.000 IVA', telefono: '091 000 01 00', email: 'ufficio@example.com' });

  const persona = (nome: string, cognome: string, username: string, ruolo: string, colore: string, extra: Record<string, string | number | null> = {}) => {
    const d: Record<string, string | number | null> = { nome, cognome, username, ruolo, colore, password_hash: passwordHash, saldo_dal: `${scorso}-01`, creato_il: s.ora(), ...extra };
    if (d.data_nascita) d.vacanze_giorni = vacanzeCcl(String(d.data_nascita), +anno);
    return db.run(`INSERT INTO utenti (${Object.keys(d).join(',')}) VALUES (${Object.keys(d).map(() => '?').join(',')})`, ...Object.values(d)).id;
  };
  const titolare = persona('Giorgio', 'Fontana', 'titolare', 'titolare', '#1c2e7a', { in_mensile: 0, telefono: '079 000 00 01' });
  persona('Elena', 'Marchetti', 'ufficio', 'ufficio', '#8a3b8f', { in_mensile: 0, telefono: '079 000 00 02' });
  const mario = persona('Mario', 'Rossi', 'mrossi', 'tecnico', '#2f55d4', { matricola: '001', qualifica: 'Installatore di impianti sanitari AFC', telefono: '079 000 00 03', costo_orario: 52, data_nascita: '1974-05-11', permesso: '', vacanze_iniziali: 9, ore_iniziali: 14.5, data_assunzione: '2016-03-01' });
  const luca = persona('Luca', 'Bianchi', 'lbianchi', 'tecnico', '#b4560f', { matricola: '002', qualifica: 'Installatore di riscaldamenti AFC', telefono: '079 000 00 04', costo_orario: 47, data_nascita: '1988-11-02', permesso: 'G', vacanze_iniziali: 7, ore_iniziali: 6, data_assunzione: '2019-09-02' });
  const andrea = persona('Andrea', 'De Luca', 'adeluca', 'tecnico', '#0b7a75', { matricola: '003', qualifica: 'Tecnico di servizio', telefono: '079 000 00 05', costo_orario: 49, data_nascita: '1983-02-19', permesso: 'C', vacanze_iniziali: 11, ore_iniziali: 22, data_assunzione: '2018-01-08' });
  const samuel = persona('Samuel', 'Costa', 'scosta', 'tecnico', '#a3264b', { matricola: '004', qualifica: 'Apprendista, 2° anno', telefono: '079 000 00 06', costo_orario: 16, data_nascita: '2008-07-30', permesso: '', vacanze_iniziali: 8, data_assunzione: '2025-09-01' });
  const io = db.get<UtenteCorrente>('SELECT * FROM utenti WHERE id = ?', titolare)!;

  const clienti = CLIENTI.map(([nome, tipo, indirizzo, citta, telefono, tariffa]) => ({ indirizzo: `${indirizzo}, ${citta}`, id: db.run('INSERT INTO clienti (nome, tipo, indirizzo, citta, telefono, tariffa) VALUES (?,?,?,?,?,?)', nome, tipo, indirizzo, citta, telefono, tariffa).id }));
  const impianto = (c: number, tipo: string, marca: string, ubicazione: string, mesi: number, prossima: string) => db.run('INSERT INTO impianti (cliente_id, tipo, marca, ubicazione, periodicita_mesi, ultima_manutenzione, prossima_manutenzione) VALUES (?,?,?,?,?,?,?)', clienti[c].id, tipo, marca, ubicazione, mesi, aggiungiMesi(prossima, -mesi), prossima).id;
  impianto(0, 'Caldaia centralizzata', 'Hoval', 'Locale tecnico, interrato', 12, aggiungiGiorni(oggi, -4));
  const caldaia = impianto(2, 'Caldaia a gas', 'Vaillant', 'Cantina', 12, aggiungiGiorni(oggi, 6));
  impianto(4, 'Addolcitore', 'BWT', 'Locale tecnico', 6, aggiungiGiorni(oggi, 12));
  impianto(9, 'Pompa di calore', 'CTA', 'Locale tecnico', 12, aggiungiGiorni(oggi, 25));
  impianto(6, 'Caldaia a condensazione', 'Elco', 'Palestra', 12, aggiungiGiorni(oggi, 70));
  const cantiere = db.run("INSERT INTO commesse (codice, descrizione, cliente_id, indirizzo, ore_preventivate) VALUES (?,?,?,?,?)", `C${anno.slice(2)}-07`, 'Rifacimento centrale termica Hotel Belvedere', clienti[4].id, clienti[4].indirizzo, 220).id;
  db.run("INSERT INTO commesse (codice, descrizione, cliente_id, indirizzo, ore_preventivate) VALUES (?,?,?,?,?)", `C${anno.slice(2)}-09`, 'Nuovi servizi scuola Bozzoreda', clienti[6].id, clienti[6].indirizzo, 90);

  db.run("INSERT INTO assenze (utente_id, tipo, dal, al, stato, note, creato_il, deciso_da, deciso_il) VALUES (?, 'vacanze', ?, ?, 'approvata', '', ?, ?, ?)", luca, `${scorso}-09`, `${scorso}-11`, s.ora(), titolare, s.ora());
  const malato = aggiungiGiorni(oggi, -8);
  db.run("INSERT INTO assenze (utente_id, tipo, dal, al, stato, note, creato_il) VALUES (?, 'malattia', ?, ?, 'approvata', 'Influenza', ?)", andrea, malato, aggiungiGiorni(malato, 1), s.ora());
  const f0 = aggiungiGiorni(oggi, 20 - giornoSettimana(oggi) + 1);
  db.run("INSERT INTO assenze (utente_id, tipo, dal, al, stato, note, creato_il) VALUES (?, 'vacanze', ?, ?, 'richiesta', 'Settimana bianca con i bambini', ?)", mario, f0, aggiungiGiorni(f0, 4), s.ora());
  db.run("INSERT INTO assenze (utente_id, tipo, dal, al, minuti, stato, note, creato_il) VALUES (?, 'compensazione', ?, ?, 120, 'richiesta', 'Visita dal dentista alle 16', ?)", samuel, lavorativi[1], lavorativi[1], s.ora());
  const assente = (id: number, d: string) => !!db.get("SELECT 1 FROM assenze WHERE utente_id = ? AND stato = 'approvata' AND ? BETWEEN dal AND al", id, d);

  const crea = async (d: string, chi: number, colleghi: number[], c: number, ore: [string, string, number], lavoro: (typeof LAVORI)[number], extra: Partial<BollettinoInput> = {}) => {
    const id = await bol.crea(io, null, {
      data: d, numero_cartaceo: '', cliente_id: clienti[c].id, cliente_testo: '', indirizzo: clienti[c].indirizzo, commessa_id: null, impianto_id: null, intervento_id: null, tipo_lavoro: lavoro[0], descrizione: lavoro[1], note: '', pranzi: [], firmatario: '', telefono: '', email: '', nota_prima: '', nota_dopo: '',
      voci: [chi, ...colleghi].map((utente_id) => ({ utente_id, tipo: 'lavoro' as const, inizio: ore[0], fine: ore[1], pausa_min: ore[2], minuti: 1 })).map((v) => ({ ...v, minuti: ((+v.fine.slice(0, 2) * 60 + +v.fine.slice(3)) - (+v.inizio.slice(0, 2) * 60 + +v.inizio.slice(3)) + 1440) % 1440 - v.pausa_min })),
      materiali: lavoro[2].map(([descrizione, quantita, um, prezzo]) => ({ descrizione, quantita, um, prezzo })), ...extra,
    }, 'digitale');
    db.run('UPDATE bollettini SET creato_da = ?, creato_il = ? WHERE id = ?', chi, `${d}T16:30:00.000Z`, id);
    return id;
  };

  const TURNI: [string, string, number][][] = [
    [['08:00', '10:30', 0], ['10:45', '12:00', 0], ['13:00', '17:15', 0]], [['08:00', '12:00', 0], ['13:00', '17:00', 0]], [['08:00', '17:00', 60]],
    [['07:30', '11:00', 0], ['11:15', '12:30', 0], ['13:30', '17:45', 0]], [['08:00', '09:30', 0], ['09:45', '12:15', 0], ['13:15', '15:00', 0], ['15:15', '18:00', 0]],
  ];
  const ieri = aggiungiGiorni(oggi, -1), dimenticato = intervallo(aggiungiGiorni(oggi, -7), aggiungiGiorni(oggi, -2)).reverse().find((d) => giornoSettimana(d) < 5 && !nonLavorativo(d));
  for (const d of intervallo(`${scorso}-01`, ieri)) {
    const gs = giornoSettimana(d);
    if (nonLavorativo(d) || gs === 5) {
      if (gs === 5 && r() < 0.45) await crea(d, scegli([mario, luca, andrea]), [], Math.floor(r() * clienti.length), ['08:30', '11:30', 0], LAVORI[4]);
      continue;
    }
    // Samuel affianca Mario; Andrea fa soprattutto manutenzioni; Luca il cantiere il lunedì e il martedì.
    for (const chi of [mario, luca, andrea]) {
      if (assente(chi, d) || (chi === luca && d === dimenticato)) continue;
      const cantiereOggi = chi === luca && gs < 2;
      for (const t of cantiereOggi ? TURNI[2] : scegli(TURNI)) {
        const colleghi = chi === mario && !assente(samuel, d) ? [samuel] : [];
        const lavoro = cantiereOggi ? LAVORI[7] : chi === andrea ? scegli([LAVORI[1], LAVORI[1], LAVORI[6], LAVORI[5]]) : scegli(LAVORI);
        await crea(d, chi, colleghi, cantiereOggi ? 4 : Math.floor(r() * clienti.length), t, lavoro, cantiereOggi ? { commessa_id: cantiere, tipo_lavoro: 'cantiere' } : {});
      }
    }
  }
  // Dove hanno pranzato: Luca in cantiere, gli altri un po' ovunque; qualche giorno è rimasto da segnare.
  for (const x of db.all<{ utente_id: number; data: string }>('SELECT utente_id, data FROM voci_ore GROUP BY utente_id, data HAVING sum(minuti) >= 360')) {
    if (x.data === ieri && x.utente_id === mario) continue;
    const dove = x.utente_id === luca && giornoSettimana(x.data) < 2 ? 'cantiere' : scegli(['cantiere', 'ufficio', 'ufficio', 'ristorante']);
    db.run('INSERT INTO pranzi (utente_id, data, dove, pagato_da) VALUES (?,?,?,?)', x.utente_id, x.data, dove, dove === 'ristorante' ? scegli(['Ditta', 'Cliente', db.get<{ nome: string }>('SELECT nome FROM utenti WHERE id = ?', x.utente_id)!.nome]) : '');
  }
  // L'archivio comune: una cartella per commessa e una per i lavori singoli, con gli ultimi bollettini ancora da mettere a posto.
  const cartella = (nome: string, commessa: number | null = null, dentro: number | null = null) => db.run('INSERT INTO cartelle (nome, commessa_id, genitore_id, creata_da, creata_il) VALUES (?,?,?,?,?)', nome, commessa, dentro, titolare, s.ora()).id;
  const hotel = cartella('Hotel Belvedere, centrale termica', cantiere), singoli = cartella(`Lavori singoli ${anno}`), manutenzioni = cartella('Manutenzioni caldaie', null, singoli);
  cartella('Garanzie');
  db.run('UPDATE bollettini SET cartella_id = ? WHERE commessa_id = ?', hotel, cantiere);
  db.run("UPDATE bollettini SET cartella_id = CASE tipo_lavoro WHEN 'manutenzione' THEN ? ELSE ? END WHERE cartella_id IS NULL AND data < ?", manutenzioni, singoli, aggiungiGiorni(oggi, -6));
  for (const x of db.all<{ id: number; creato_da: number }>("SELECT id, creato_da FROM bollettini WHERE tipo_lavoro = 'riparazione' ORDER BY id DESC LIMIT 6")) {
    const nota = (momento: string, testo: string) => db.run('INSERT INTO note_bollettini (bollettino_id, utente_id, momento, testo, creato_il) VALUES (?,?,?,?,?)', x.id, x.creato_da, momento, testo, s.ora());
    nota('prima', 'Acqua sul pavimento, chiuso il rubinetto generale'); nota('dopo', 'Provato in pressione per dieci minuti, tutto asciutto');
  }
  s.scriviImpostazione('pranzi', { cantiere: 0, ufficio: 0, ristorante: 20 });
  const limite = aggiungiGiorni(oggi, -3);
  bol.approva(db.all<{ id: number }>("SELECT id FROM bollettini WHERE stato = 'registrato' AND data < ?", limite).map((x) => x.id), io);
  db.run("UPDATE voci_ore SET tipo = 'lavoro'");

  // Oggi: due bollettini già arrivati, il resto della giornata in agenda.
  const lavorativo = !nonLavorativo(oggi) && giornoSettimana(oggi) < 5;
  if (lavorativo) {
    const a = await crea(oggi, mario, [samuel], 1, ['08:00', '10:15', 0], LAVORI[0]);
    await crea(oggi, andrea, [], 3, ['08:00', '11:30', 0], LAVORI[1]);
    if (foto[0]) { const chiave = 'prova/0.jpg'; await s.p.file.salva(chiave, foto[0], 'image/jpeg'); db.run("INSERT INTO allegati (bollettino_id, tipo, mime, chiave, sha256, creato_il) VALUES (?, 'bollettino', 'image/jpeg', ?, 'prova', ?)", a, chiave, s.ora()); db.run("UPDATE bollettini SET origine = 'foto' WHERE id = ?", a); }
    db.run("INSERT INTO voci_ore (utente_id, data, tipo, inizio, fine, minuti, note, da_confermare) VALUES (?, ?, 'magazzino', '07:30', '08:30', 60, 'Carico furgone', 1)", luca, oggi);
  }
  const intervento = (d: string, ora: string, durata: number, c: number, tipo: string, descrizione: string, tecnici: number[], extra: { urgente?: number; impianto?: number; commessa?: number; contatto?: string } = {}) => {
    const id = db.run('INSERT INTO interventi (data, ora, durata_min, cliente_id, tipo_lavoro, descrizione, urgente, impianto_id, commessa_id, contatto) VALUES (?,?,?,?,?,?,?,?,?,?)', d, ora, durata, clienti[c].id, tipo, descrizione, extra.urgente ?? 0, extra.impianto ?? null, extra.commessa ?? null, extra.contatto ?? '').id;
    for (const t of tecnici) db.run('INSERT INTO intervento_tecnici VALUES (?,?)', id, t);
    return id;
  };
  intervento(oggi, '10:30', 90, 7, 'riparazione', 'Rubinetto cucina che perde e sifone da cambiare', [mario, samuel]);
  intervento(oggi, '14:00', 120, 5, 'urgenza', 'Perdita dal soffitto del garage, acqua già chiusa', [mario, samuel], { urgente: 1, contatto: 'Sig. Bernasconi' });
  intervento(oggi, '09:00', 240, 4, 'cantiere', 'Posa collettori centrale termica', [luca], { commessa: cantiere, contatto: 'Direttore tecnico' });
  const cambiato = intervento(oggi, '14:30', 60, 10, 'manutenzione', 'Controllo annuale caldaia', [andrea]);
  // Due cose decise dai tecnici sul posto, che l'ufficio deve ancora confermare.
  const c10 = CLIENTI[10], prima = { cliente_id: clienti[10].id, cliente: c10[0], cliente_testo: '', indirizzo: clienti[10].indirizzo, contatto: '', telefono: c10[4] };
  db.run("UPDATE interventi SET indirizzo = 'Via Soldini 25, 6830 Chiasso', contatto = 'Custode', telefono = '079 000 03 11', modifica = ? WHERE id = ?", JSON.stringify({ da: andrea, quando: s.ora(), nuovo: false, nota: 'La caldaia è nella casa dei genitori', prima }), cambiato);
  const aggiunto = db.run("INSERT INTO interventi (data, ora, cliente_testo, indirizzo, contatto, telefono, tipo_lavoro, descrizione, creato_da, modifica) VALUES (?, '16:30', 'Bar Stazione', 'Piazza Stazione 4, 6500 Bellinzona', 'Al bancone', '091 000 03 12', 'riparazione', 'Mi hanno fermato per strada: scarico lavastoviglie che perde', ?, ?)", oggi, luca, JSON.stringify({ da: luca, quando: s.ora(), nuovo: true, nota: '', prima: null })).id;
  db.run('INSERT INTO intervento_tecnici VALUES (?,?)', aggiunto, luca);
  const domani = lavorativi[0], dopo = lavorativi[1];
  intervento(domani, '08:00', 240, 4, 'cantiere', 'Collegamento circolatori', [luca], { commessa: cantiere });
  intervento(domani, '09:00', 60, 2, 'manutenzione', 'Manutenzione annuale caldaia', [andrea], { impianto: caldaia });
  intervento(domani, '08:30', 120, 8, 'riparazione', 'Perdita linea aria e acqua in officina', [mario, samuel], { contatto: 'Capo officina' });
  intervento(dopo, '08:00', 180, 11, 'installazione', 'Sostituzione due docce spogliatoio', [mario, samuel]);
  intervento(dopo, '15:00', 60, 9, 'sopralluogo', 'Preventivo nuova pompa di calore', []);

  // Un bollettino che la lettura non ha saputo completare.
  if (lavorativo) {
    const id = db.run("INSERT INTO bollettini (anno, progressivo, stato, origine, data, cliente_id, cliente_testo, tipo_lavoro, descrizione, creato_da, creato_il, lettura) VALUES (?, (SELECT max(progressivo)+1 FROM bollettini WHERE anno = ?), 'da_completare', 'foto', ?, NULL, 'Sig. Cavadin', 'riparazione', 'Cambiata cartuccia miscelatore doccia', ?, ?, ?)",
      +anno, +anno, oggi, luca, s.ora(), JSON.stringify({ incerti: ['ore'], nomiNonTrovati: [], avvisi: ['Gli orari fanno 2h ma il totale scritto è 3h.'] })).id;
    db.run("INSERT INTO voci_ore (utente_id, data, tipo, inizio, fine, minuti, bollettino_id) VALUES (?, ?, 'lavoro', '14:00', '16:00', 120, ?)", luca, oggi, id);
    if (foto[1]) { const chiave = 'prova/1.jpg'; await s.p.file.salva(chiave, foto[1], 'image/jpeg'); db.run("INSERT INTO allegati (bollettino_id, tipo, mime, chiave, sha256, creato_il) VALUES (?, 'bollettino', 'image/jpeg', ?, 'prova1', ?)", id, chiave, s.ora()); }
  }

  const lun = aggiungiGiorni(oggi, -giornoSettimana(oggi));
  [mario, andrea, luca, mario].forEach((u, i) => db.run('INSERT INTO picchetto (utente_id, dal, al) VALUES (?,?,?)', u, aggiungiGiorni(lun, (i - 1) * 7), aggiungiGiorni(lun, (i - 1) * 7 + 6)));
  const f1 = db.run("INSERT INTO mezzi (targa, modello, utente_id) VALUES ('TI 900 001', 'VW Caddy', ?)", mario).id, f2 = db.run("INSERT INTO mezzi (targa, modello, utente_id) VALUES ('TI 900 002', 'Ford Transit', ?)", luca).id;
  const scad = (u: number | null, m: number | null, tipo: string, giorni: number) => db.run('INSERT INTO scadenze (utente_id, mezzo_id, tipo, scade_il) VALUES (?,?,?,?)', u, m, tipo, aggiungiGiorni(oggi, giorni));
  scad(andrea, null, 'Autorizzazione refrigeranti', 18); scad(samuel, null, 'Corso sicurezza sul lavoro', -3); scad(luca, null, 'Permesso G', 40); scad(mario, null, 'Corso primi soccorsi', 160);
  scad(null, f1, 'Collaudo', 11); scad(null, f1, 'Assicurazione', 95); scad(null, f2, 'Servizio', 30);
  db.run('DELETE FROM registro');
}
