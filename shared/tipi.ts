import { FESTE_PARIFICATE, type ChiaveFesta } from './festivita.ts';

export type Ruolo = 'titolare' | 'ufficio' | 'tecnico';
export type StatoBollettino = 'in_lettura' | 'da_completare' | 'registrato' | 'approvato' | 'annullato';
export type OrigineBollettino = 'foto' | 'digitale' | 'manuale';

export const TIPI_ORA = { lavoro: 'Lavoro', viaggio: 'Viaggio', magazzino: 'Magazzino', formazione: 'Formazione', ufficio: 'Ufficio', altro: 'Altro' } as const;
export type TipoOra = keyof typeof TIPI_ORA;

export const TIPI_LAVORO = {
  riparazione: 'Riparazione', manutenzione: 'Manutenzione', installazione: 'Installazione', urgenza: 'Pronto intervento',
  cantiere: 'Cantiere', regia: 'Lavoro a regia', sopralluogo: 'Sopralluogo', garanzia: 'Garanzia', altro: 'Altro',
} as const;
export type TipoLavoro = keyof typeof TIPI_LAVORO;

export const LUOGHI_PRANZO = { cantiere: 'In cantiere', ufficio: 'In ufficio', ristorante: 'Al ristorante' } as const;
export type LuogoPranzo = keyof typeof LUOGHI_PRANZO;
/** `pagato_da` è un testo libero e vale solo per il ristorante */
export interface Pranzo { utente_id: number; dove: LuogoPranzo | null; pagato_da: string }

/**
 * codice = sigla nel foglio ore; pagata = l'azienda paga il giorno (direttamente o tramite assicurazione);
 * scala = quale saldo consuma
 */
export const TIPI_ASSENZA = {
  vacanze: { nome: 'Vacanze', codice: 'VA', pagata: true, scala: 'vacanze' },
  compensazione: { nome: 'Compensazione ore', codice: 'CO', pagata: true, scala: 'ore' },
  malattia: { nome: 'Malattia', codice: 'MA', pagata: true, scala: null },
  infortunio_prof: { nome: 'Infortunio professionale', codice: 'IP', pagata: true, scala: null },
  infortunio_nonprof: { nome: 'Infortunio non professionale', codice: 'INP', pagata: true, scala: null },
  servizio: { nome: 'Militare, civile o PC', codice: 'MIL', pagata: true, scala: null },
  scuola: { nome: 'Scuola professionale (apprendisti)', codice: 'SC', pagata: true, scala: null },
  congedo_pagato: { nome: 'Congedo pagato (matrimonio, lutto, trasloco…)', codice: 'CP', pagata: true, scala: null },
  paternita: { nome: 'Congedo paternità', codice: 'PT', pagata: true, scala: null },
  maternita: { nome: 'Congedo maternità', codice: 'MT', pagata: true, scala: null },
  assistenza: { nome: 'Assistenza a familiari', codice: 'AF', pagata: true, scala: null },
  lavoro_ridotto: { nome: 'Lavoro ridotto o intemperie', codice: 'LR', pagata: true, scala: null },
  non_pagato: { nome: 'Congedo non pagato', codice: 'CNP', pagata: false, scala: null },
  ingiustificata: { nome: 'Assenza ingiustificata', codice: 'AI', pagata: false, scala: null },
} as const;
export type TipoAssenza = keyof typeof TIPI_ASSENZA;
export type StatoAssenza = 'richiesta' | 'approvata' | 'rifiutata';

/** Il passaggio fra i telefoni e il PC dell'ufficio. */
export interface StatoCollegamento {
  modo: 'prova' | 'fisso' | null;
  /** `accesso`: si aspetta che la persona scelga il dominio nella pagina di Cloudflare */
  fase: 'spento' | 'avvio' | 'accesso' | 'attivo' | 'errore';
  indirizzo: string | null;
  /** l'indirizzo fisso già preparato, anche se adesso è spento */
  fisso: string | null;
  accesso?: string;
  errore?: string;
  /** l'ultima volta che l'indirizzo è stato chiamato da internet */
  controllo?: { ok: boolean; quando: string };
}
export interface StatoCopie { dati: string; cartella: string; ultima: string | null; errore: string | null; consigliata: string | null }

export interface Impostazioni {
  azienda: { nome: string; indirizzo: string; idi: string; telefono: string; email: string };
  /** da dove partono le email ai clienti; la password sta a parte e non esce mai dal programma */
  posta: { server: string; porta: number; utente: string; mittente: string; oggetto: string; messaggio: string; /** anche i tecnici possono inviare */ tecnici: boolean };
  orario: {
    /** minuti previsti da lunedì a domenica: la somma è la settimana normale del CCL (40 ore) */
    standard: number[];
    /** 0 = nessun arrotondamento, altrimenti minuti (sul totale del giorno, al più vicino) */
    arrotondamento: 0 | 5 | 15 | 30;
    /** se il bollettino dice solo "8–17" senza totale, toglie la pausa di mezzogiorno */
    pausaAuto: { attiva: boolean; dalle: string; alle: string; minuti: number };
    /** ore settimanali oltre la norma che vanno nel contatore A (CCL: dalla 41a alla 45a) */
    contatoreA: number;
    /** massimo legale della settimana, art. 9 LL (artigianato: 50 ore) */
    massimoSettimana: number;
    /** feste pagate; le altre feste ticinesi sono giorni di lavoro normali */
    festePagate: ChiaveFesta[];
  };
  /** percentuali di supplemento secondo il CCL */
  supplementi: { contatoreB: number; serale: number; notturno: number; festivo: number };
  /** rimborso in CHF per ogni pranzo, secondo dove è stato fatto; 0 = nessun rimborso */
  pranzi: Record<LuogoPranzo, number>;
  bollettini: {
    /** true = se la lettura è completa le ore entrano subito nel mensile */
    registrazioneAutomatica: boolean;
    /** giorni entro cui un tecnico può ancora caricare o correggere */
    giorniIndietro: number;
    /** chiede al telefono dove si trova quando si fa un bollettino, e trova la via da solo */
    posizione: boolean;
    /** i tecnici aprono tutti i bollettini messi nelle cartelle dell'archivio, non solo i propri */
    archivioTecnici: boolean;
  };
  ai: { modello: string };
}

export const IMPOSTAZIONI_BASE: Impostazioni = {
  azienda: { nome: 'S.I.A.B. Sagl', indirizzo: '', idi: '', telefono: '', email: '' },
  posta: {
    server: '', porta: 465, utente: '', mittente: '', oggetto: 'Bollettino di lavoro {numero} del {data}', tecnici: true,
    messaggio: 'Buongiorno,\n\nin allegato trova il bollettino del lavoro eseguito il {data}.\n\nCordiali saluti\n{azienda}',
  },
  orario: {
    standard: [480, 480, 480, 480, 480, 0, 0],
    arrotondamento: 0,
    pausaAuto: { attiva: true, dalle: '12:00', alle: '13:00', minuti: 60 },
    contatoreA: 300,
    massimoSettimana: 3000,
    festePagate: FESTE_PARIFICATE,
  },
  supplementi: { contatoreB: 25, serale: 25, notturno: 50, festivo: 100 },
  pranzi: { cantiere: 0, ufficio: 0, ristorante: 0 },
  bollettini: { registrazioneAutomatica: true, giorniIndietro: 31, posizione: true, archivioTecnici: true },
  ai: { modello: 'claude-opus-5-6' },
};

export const MODELLI_AI = {
  'claude-opus-5-6': 'Opus 5.6 (legge meglio la calligrafia difficile)',
  'claude-sonnet-5-6': 'Sonnet 5.6 (via di mezzo)',
  'claude-haiku-5-5': 'Haiku 5.5 (il più economico)',
} as const;

export interface Utente {
  id: number; nome: string; cognome: string; username: string; ruolo: Ruolo; attivo: boolean; in_mensile: boolean;
  telefono: string; email: string; matricola: string; qualifica: string;
  data_nascita: string | null; data_assunzione: string | null; data_cessazione: string | null; avs: string; permesso: Permesso;
  orario: number[] | null; alias: string; colore: string;
  vacanze_giorni: number;
  /** alla data `saldo_dal`: giorni di vacanza ancora da fare (compresi quelli dell'anno in corso) e ore di saldo. Da lì in poi conta il programma */
  vacanze_iniziali: number; ore_iniziali: number; saldo_dal: string;
  costo_orario?: number | null; ha_password?: boolean;
  /** solo nell'elenco dell'ufficio */
  ultimo_accesso?: string | null; dispositivi?: number; invito_scade?: string | null;
}
/** Un telefono o un computer da cui una persona è entrata. */
export interface Accesso { id: string; dispositivo: string; creata: string; ultimo: string | null; questo: boolean }
export const PERMESSI = { '': 'Cittadinanza svizzera', C: 'Permesso C (domicilio)', B: 'Permesso B (dimora)', L: 'Permesso L (breve durata)', G: 'Permesso G (frontaliere)' } as const;
export type Permesso = keyof typeof PERMESSI;
export type UtenteBreve = Pick<Utente, 'id' | 'nome' | 'cognome' | 'colore' | 'ruolo' | 'attivo'>;

export interface VoceOre {
  id: number; utente_id: number; data: string; tipo: TipoOra; inizio: string | null; fine: string | null;
  pausa_min: number; minuti: number; bollettino_id: number | null; note: string;
}
export type VoceInput = Pick<VoceOre, 'utente_id' | 'tipo' | 'inizio' | 'fine' | 'pausa_min' | 'minuti'>;

export interface Materiale { descrizione: string; quantita: number; um: string; prezzo: number | null }
export const MOMENTI = { prima: 'Prima del lavoro', dopo: 'Dopo il lavoro' } as const;
export type Momento = keyof typeof MOMENTI | '';
export interface Allegato { id: number; tipo: 'bollettino' | 'lavoro' | 'firma' | 'firma_operaio'; mime: string; momento: Momento; utente_id: number | null; creato_il: string; /** quando è stata fatta la foto, se il telefono lo dice */ scattata: string | null }
/** Nota aggiunta a un bollettino, con chi l'ha scritta e quando. */
export interface NotaBollettino { id: number; utente_id: number; momento: Momento; testo: string; creato_il: string }
export interface Invio { id: number; utente_id: number; destinatario: string; quando: string; errore: string }
/** Dove si trovava il telefono quando è stato fatto il bollettino. */
export interface Posizione { lat: number; lon: number; /** metri */ precisione: number; quando: string }
export interface Luogo { indirizzo: string; metri: number }
export interface LuogoTrovato { luogo: Luogo | null; clienti: { id: number; nome: string; metri: number }[] }
export interface Segnalazione { livello: 'info' | 'attenzione' | 'errore'; testo: string }

export interface BollettinoRiga {
  id: number; numero: string; numero_cartaceo: string; data: string | null; stato: StatoBollettino; origine: OrigineBollettino;
  cliente_id: number | null; cliente: string; tipo_lavoro: TipoLavoro; descrizione: string; minuti: number;
  operai: number[]; creato_da: number; creato_il: string; foto_id: number | null; foto_mime: string | null; /** ultimo invio riuscito al cliente */ inviato_il: string | null; cartella_id: number | null; /** come si chiama nell'archivio */ nome_file: string; segnalazioni: Segnalazione[];
}

export interface Bollettino extends BollettinoRiga {
  cliente_testo: string; indirizzo: string; telefono: string; email: string; commessa_id: number | null; impianto_id: number | null; intervento_id: number | null;
  posizione: (Posizione & { via: string }) | null; annotazioni: NotaBollettino[]; invii: Invio[]; note: string; pranzi: Pranzo[]; firmatario: string; approvato_da: number | null; approvato_il: string | null;
  voci: VoceOre[]; materiali: Materiale[]; allegati: Allegato[]; lettura: EsitoLettura | null; mese_chiuso: boolean; modificabile: boolean;
}

export interface EsitoLettura {
  incerti: string[];
  avvisi: string[];
  nomiNonTrovati: string[];
  /** ore lette sul foglio senza capire di chi sono */
  minutiSenzaNome?: number;
  /** di chi sono le ore se sul foglio non c'è un nome */
  operaio?: number;
  errore?: string;
}

export interface Assenza {
  id: number; utente_id: number; tipo: TipoAssenza; dal: string; al: string; minuti: number | null;
  stato: StatoAssenza; riferimento: string; note: string; motivo_rifiuto: string; creato_il: string; deciso_il: string | null;
}

export interface Cliente { id: number; nome: string; tipo: 'privato' | 'azienda' | 'condominio' | 'ente'; indirizzo: string; citta: string; telefono: string; email: string; note: string; tariffa: number | null; attivo: boolean }
export interface Impianto { id: number; cliente_id: number; tipo: string; marca: string; modello: string; matricola: string; ubicazione: string; installato_il: string | null; periodicita_mesi: number | null; ultima_manutenzione: string | null; prossima_manutenzione: string | null; note: string; cliente?: string }
export interface Commessa { id: number; codice: string; descrizione: string; cliente_id: number | null; cliente?: string; stato: 'aperta' | 'chiusa'; ore_preventivate: number | null; indirizzo: string; minuti?: number }
export interface Intervento {
  id: number; data: string; ora: string | null; durata_min: number; cliente_id: number | null; cliente: string; cliente_testo: string; indirizzo: string; telefono: string;
  impianto_id: number | null; commessa_id: number | null; tipo_lavoro: TipoLavoro; descrizione: string; urgente: boolean; stato: 'pianificato' | 'fatto' | 'annullato';
  tecnici: number[]; bollettini: number[];
  /** chi si trova sul posto */
  contatto: string; foto: { id: number; utente_id: number }[]; creato_da: number | null; modifica: ModificaDestinazione | null;
}
export type Destinazione = Pick<Intervento, 'cliente_id' | 'cliente_testo' | 'indirizzo' | 'contatto' | 'telefono'>;
/** Destinazione aggiunta o cambiata da un tecnico: vale subito, e l'ufficio la conferma o rimette quella di prima. */
export interface ModificaDestinazione { da: number; quando: string; nuovo: boolean; nota: string; prima: (Destinazione & { cliente: string }) | null }
export interface Picchetto { id: number; utente_id: number; dal: string; al: string; note: string }
export interface Mezzo { id: number; targa: string; modello: string; utente_id: number | null; note: string; attivo: boolean }
export interface Scadenza { id: number; utente_id: number | null; mezzo_id: number | null; targa?: string | null; tipo: string; descrizione: string; scade_il: string; fatta: boolean; note: string }

/** Una giornata. Tutto in minuti. */
export interface Riga {
  data: string; festa: string | null; festaPagata: boolean; previsti: number;
  lavorati: number;
  /** ore che valgono come lavorate: festa pagata e assenze pagate */
  accreditati: number; assenze: { tipo: TipoAssenza; minuti: number }[]; festivita: number;
  /** di cui: danno diritto a un supplemento */
  festivi: number; notturni: number; serali: number; viaggio: number;
  /** ore previste rimaste senza lavoro né assenza (solo per i giorni passati) */
  scoperti: number; sovrapposti: number;
  inizio: string | null; fine: string | null; pause: number;
  picchetto: boolean; pranzo: LuogoPranzo | null; pagatoDa: string; bollettini: number[]; inAttesa: number;
}
/** Il CCL conta gli straordinari a settimane; una settimana appartiene al mese in cui finisce. */
export interface Settimana { lunedi: string; numero: number; previsti: number; lavorati: number; accreditati: number; contatoreA: number; contatoreB: number; oltreMassimo: number; mancanti: number; conclusa: boolean }
export interface Totali {
  previsti: number; lavorati: number; accreditati: number; festivi: number; notturni: number; serali: number; viaggio: number; festivita: number;
  contatoreA: number; contatoreB: number; oltreMassimo: number; mancanti: number; assenze: Partial<Record<TipoAssenza, number>>; giorniLavorati: number; giorniPicchetto: number; pranzi: Record<LuogoPranzo, number>;
}
export interface MensileUtente { utente: UtenteBreve & { matricola: string }; giorni: Riga[]; settimane: Settimana[]; totali: Totali; segnalazioni: { data: string; testo: string }[]; confermato_il: string | null }
/** Lo stesso avviso in tre o più giorni diventa una riga sola: ripetuto ogni giorno nasconderebbe gli altri. */
export function raccogliAvvisi(a: { data: string; testo: string }[]): { data: string; testo: string }[] {
  const quanti = Map.groupBy(a, (x) => x.testo), visti = new Set<string>();
  return a.flatMap((x) => {
    const n = quanti.get(x.testo)!.length;
    if (n < 3) return [x];
    if (visti.has(x.testo)) return [];
    visti.add(x.testo);
    return [{ data: '', testo: `In ${n} giorni: ${x.testo.replace(/^./, (c) => c.toLowerCase())}` }];
  });
}
export interface Mensile { mese: string; chiuso: { da: string; il: string } | null; utenti: MensileUtente[] }
/** Correzione di un saldo: ore pagate, giorni riconosciuti, errori del passato. `minuti` può essere negativo. */
export interface Movimento { id: number; utente_id: number; data: string; conto: 'vacanze' | 'A' | 'B'; minuti: number; motivo: string; creato_il: string }
/** In minuti. Un giorno di vacanza vale `minutiGiorno`. */
export interface Saldo {
  utente_id: number; minutiGiorno: number;
  vacanze: { iniziali: number; spettanti: number; movimenti: number; godute: number; prenotate: number; residue: number };
  /** residue = iniziali + contatore A + movimenti − ore compensate − ore mancanti */
  ore: { iniziali: number; contatoreA: number; movimenti: number; compensate: number; mancanti: number; residue: number };
  /** ore oltre la 45a settimanale, da pagare con il supplemento del 25% */
  contatoreB: { maturate: number; movimenti: number; residue: number };
}

/** Tutto quello che i tecnici hanno mandato e che l'ufficio non ha ancora confermato. */
export interface DaConfermare {
  bollettini: (BollettinoRiga & { indirizzo: string; note: string; pranzi: Pranzo[]; voci: VoceOre[]; foto: Pick<Allegato, 'id' | 'mime' | 'tipo' | 'momento'>[] })[];
  destinazioni: Intervento[]; ore: VoceOre[];
}
export interface Report {
  dal: string; al: string; minuti: number; bollettini: number;
  perCliente: { id: number | null; nome: string; minuti: number; bollettini: number; costo?: number; materiali?: number; ricavo?: number | null }[];
  perPersona: { id: number; minuti: number; bollettini: number; costo?: number }[];
  perTipo: { tipo: TipoLavoro | 'interno'; minuti: number }[];
  perCommessa: { id: number; codice: string; descrizione: string; minuti: number; ore_preventivate: number | null; costo?: number }[];
}
export interface Cruscotto {
  oggi: string;
  persone: { utente: UtenteBreve; voci: VoceOre[]; assenza: TipoAssenza | null; picchetto: boolean; interventi: number; inAttesa: number; minuti: number; previsti: number }[];
  daCompletare: number; daApprovare: number; destinazioni: number; oreDaConfermare: number; richiesteAssenza: number;
  mancanti: { utente_id: number; data: string; minuti: number }[];
  manutenzioni: Impianto[]; scadenze: Scadenza[]; settimane: ({ utente_id: number } & Settimana)[];
}
export interface Oggi {
  oggi: string; minuti: number; previsti: number; voci: (VoceOre & { cliente: string })[]; daCompletare: BollettinoRiga[]; interventi: Intervento[];
  mancanti: { data: string; minuti: number }[]; picchetto: boolean; assenza: TipoAssenza | null; risposteAssenze: Assenza[]; scadenze: Scadenza[];
  pranzo: LuogoPranzo | null; pagatoDa: string; /** giorni lavorati a cavallo di mezzogiorno senza pranzo segnato */ pranziDaSegnare: string[];
  settimana: Settimana | null; mese: Totali; saldo: Saldo | null; meseDaConfermare: string | null;
}

/** L'intestazione presa dal bollettino di carta dell'azienda, caricato una volta dalle impostazioni. */
export interface Modello { righe: string[]; /** cambia a ogni caricamento, così i telefoni riprendono il logo nuovo */ versione: string }
/** Cartella dell'archivio comune: la crea l'ufficio, per una commessa o per un lavoro. */
export interface Cartella { id: number; nome: string; genitore_id: number | null; commessa_id: number | null; bollettini: number }
export interface StatoArchivio { cartella: string; consigliata: string | null; ultima: string | null; errore: string | null; documenti: number }

export const nomeCompleto = (u: { nome: string; cognome: string } | undefined) => (u ? `${u.cognome} ${u.nome}`.trim() : '—');
