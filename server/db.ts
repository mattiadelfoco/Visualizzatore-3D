/** Interfaccia minima verso SQLite: la implementano node:sqlite (server) e sql.js (demo nel browser). */
export type Valore = string | number | null;
export interface Db {
  all<T = Record<string, any>>(sql: string, ...p: Valore[]): T[];
  get<T = Record<string, any>>(sql: string, ...p: Valore[]): T | undefined;
  run(sql: string, ...p: Valore[]): { changes: number; id: number };
  exec(sql: string): void;
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** Ogni voce è una versione dello schema: si aggiunge in coda, non si modifica quello già rilasciato. */
export const MIGRAZIONI = [
  `
  CREATE TABLE impostazioni (chiave TEXT PRIMARY KEY, valore TEXT NOT NULL);

  CREATE TABLE utenti (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL, cognome TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    ruolo TEXT NOT NULL CHECK (ruolo IN ('titolare','ufficio','tecnico')), password_hash TEXT,
    attivo INTEGER NOT NULL DEFAULT 1, in_mensile INTEGER NOT NULL DEFAULT 1,
    telefono TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', matricola TEXT NOT NULL DEFAULT '', qualifica TEXT NOT NULL DEFAULT '',
    data_nascita TEXT, data_assunzione TEXT, data_cessazione TEXT, avs TEXT NOT NULL DEFAULT '', permesso TEXT NOT NULL DEFAULT '', orario TEXT, alias TEXT NOT NULL DEFAULT '', colore TEXT NOT NULL DEFAULT '#2742b8',
    vacanze_giorni REAL NOT NULL DEFAULT 25, vacanze_iniziali REAL NOT NULL DEFAULT 0, ore_iniziali REAL NOT NULL DEFAULT 0, saldo_dal TEXT NOT NULL,
    costo_orario REAL, creato_il TEXT NOT NULL
  );
  CREATE TABLE sessioni (token_hash TEXT PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id) ON DELETE CASCADE, creata TEXT NOT NULL, scade TEXT NOT NULL);
  CREATE TABLE inviti (token_hash TEXT PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id) ON DELETE CASCADE, scade TEXT NOT NULL);

  CREATE TABLE clienti (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'privato', indirizzo TEXT NOT NULL DEFAULT '', citta TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', tariffa REAL, attivo INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE impianti (
    id INTEGER PRIMARY KEY, cliente_id INTEGER NOT NULL REFERENCES clienti(id) ON DELETE CASCADE, tipo TEXT NOT NULL, marca TEXT NOT NULL DEFAULT '', modello TEXT NOT NULL DEFAULT '',
    matricola TEXT NOT NULL DEFAULT '', ubicazione TEXT NOT NULL DEFAULT '', installato_il TEXT, periodicita_mesi INTEGER, ultima_manutenzione TEXT, prossima_manutenzione TEXT, note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE commesse (
    id INTEGER PRIMARY KEY, codice TEXT NOT NULL UNIQUE, descrizione TEXT NOT NULL, cliente_id INTEGER REFERENCES clienti(id) ON DELETE SET NULL,
    indirizzo TEXT NOT NULL DEFAULT '', stato TEXT NOT NULL DEFAULT 'aperta', ore_preventivate REAL
  );
  CREATE TABLE interventi (
    id INTEGER PRIMARY KEY, data TEXT NOT NULL, ora TEXT, durata_min INTEGER NOT NULL DEFAULT 60, cliente_id INTEGER REFERENCES clienti(id) ON DELETE SET NULL,
    cliente_testo TEXT NOT NULL DEFAULT '', indirizzo TEXT NOT NULL DEFAULT '', telefono TEXT NOT NULL DEFAULT '',
    impianto_id INTEGER REFERENCES impianti(id) ON DELETE SET NULL, commessa_id INTEGER REFERENCES commesse(id) ON DELETE SET NULL,
    tipo_lavoro TEXT NOT NULL DEFAULT 'riparazione', descrizione TEXT NOT NULL DEFAULT '', urgente INTEGER NOT NULL DEFAULT 0, stato TEXT NOT NULL DEFAULT 'pianificato'
  );
  CREATE TABLE intervento_tecnici (intervento_id INTEGER NOT NULL REFERENCES interventi(id) ON DELETE CASCADE, utente_id INTEGER NOT NULL REFERENCES utenti(id), PRIMARY KEY (intervento_id, utente_id));

  CREATE TABLE bollettini (
    id INTEGER PRIMARY KEY, client_uuid TEXT UNIQUE, anno INTEGER NOT NULL, progressivo INTEGER NOT NULL, numero_cartaceo TEXT NOT NULL DEFAULT '',
    data TEXT, stato TEXT NOT NULL CHECK (stato IN ('in_lettura','da_completare','registrato','approvato','annullato')), origine TEXT NOT NULL,
    cliente_id INTEGER REFERENCES clienti(id) ON DELETE SET NULL, cliente_testo TEXT NOT NULL DEFAULT '', indirizzo TEXT NOT NULL DEFAULT '',
    commessa_id INTEGER REFERENCES commesse(id) ON DELETE SET NULL, impianto_id INTEGER REFERENCES impianti(id) ON DELETE SET NULL, intervento_id INTEGER REFERENCES interventi(id) ON DELETE SET NULL,
    tipo_lavoro TEXT NOT NULL DEFAULT 'altro', descrizione TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', firmatario TEXT NOT NULL DEFAULT '',
    lettura TEXT, creato_da INTEGER NOT NULL REFERENCES utenti(id), creato_il TEXT NOT NULL, approvato_da INTEGER REFERENCES utenti(id), approvato_il TEXT,
    UNIQUE (anno, progressivo)
  );
  CREATE INDEX bollettini_data ON bollettini(data);
  CREATE INDEX bollettini_stato ON bollettini(stato);

  CREATE TABLE voci_ore (
    id INTEGER PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id), data TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'lavoro',
    inizio TEXT, fine TEXT, pausa_min INTEGER NOT NULL DEFAULT 0, minuti INTEGER NOT NULL CHECK (minuti >= 0 AND minuti <= 1440),
    bollettino_id INTEGER REFERENCES bollettini(id) ON DELETE CASCADE, note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX voci_utente_data ON voci_ore(utente_id, data);
  CREATE INDEX voci_bollettino ON voci_ore(bollettino_id);
  CREATE TABLE materiali (id INTEGER PRIMARY KEY, bollettino_id INTEGER NOT NULL REFERENCES bollettini(id) ON DELETE CASCADE, descrizione TEXT NOT NULL, quantita REAL NOT NULL DEFAULT 1, um TEXT NOT NULL DEFAULT 'pz', prezzo REAL);
  CREATE INDEX materiali_bollettino ON materiali(bollettino_id);
  CREATE TABLE allegati (id INTEGER PRIMARY KEY, bollettino_id INTEGER NOT NULL REFERENCES bollettini(id) ON DELETE CASCADE, tipo TEXT NOT NULL, mime TEXT NOT NULL, chiave TEXT NOT NULL, sha256 TEXT NOT NULL, creato_il TEXT NOT NULL);
  CREATE INDEX allegati_bollettino ON allegati(bollettino_id);
  CREATE INDEX allegati_sha ON allegati(sha256);

  CREATE TABLE assenze (
    id INTEGER PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id), tipo TEXT NOT NULL, dal TEXT NOT NULL, al TEXT NOT NULL, minuti INTEGER,
    stato TEXT NOT NULL, riferimento TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', motivo_rifiuto TEXT NOT NULL DEFAULT '', creato_il TEXT NOT NULL, deciso_da INTEGER REFERENCES utenti(id), deciso_il TEXT
  );
  CREATE INDEX assenze_utente ON assenze(utente_id, dal);
  CREATE TABLE picchetto (id INTEGER PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id), dal TEXT NOT NULL, al TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
  CREATE TABLE pranzi (utente_id INTEGER NOT NULL REFERENCES utenti(id), data TEXT NOT NULL, dove TEXT NOT NULL CHECK (dove IN ('cantiere','ufficio','ristorante')), PRIMARY KEY (utente_id, data));
  CREATE TABLE movimenti (id INTEGER PRIMARY KEY, utente_id INTEGER NOT NULL REFERENCES utenti(id), data TEXT NOT NULL, conto TEXT NOT NULL CHECK (conto IN ('vacanze','A','B')), minuti INTEGER NOT NULL, motivo TEXT NOT NULL DEFAULT '', creato_il TEXT NOT NULL);
  CREATE INDEX movimenti_utente ON movimenti(utente_id);
  CREATE TABLE mezzi (id INTEGER PRIMARY KEY, targa TEXT NOT NULL, modello TEXT NOT NULL DEFAULT '', utente_id INTEGER REFERENCES utenti(id), note TEXT NOT NULL DEFAULT '', attivo INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE scadenze (
    id INTEGER PRIMARY KEY, utente_id INTEGER REFERENCES utenti(id) ON DELETE CASCADE, mezzo_id INTEGER REFERENCES mezzi(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL, descrizione TEXT NOT NULL DEFAULT '', scade_il TEXT NOT NULL, fatta INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE mesi_chiusi (mese TEXT PRIMARY KEY, chiuso_da INTEGER NOT NULL REFERENCES utenti(id), chiuso_il TEXT NOT NULL, fotografia TEXT NOT NULL);
  CREATE TABLE conferme_mese (mese TEXT NOT NULL, utente_id INTEGER NOT NULL REFERENCES utenti(id), confermato_il TEXT NOT NULL, minuti INTEGER NOT NULL, PRIMARY KEY (mese, utente_id));
  CREATE TABLE registro (id INTEGER PRIMARY KEY, quando TEXT NOT NULL, utente_id INTEGER, azione TEXT NOT NULL, oggetto TEXT NOT NULL, oggetto_id INTEGER, dettagli TEXT);
  CREATE INDEX registro_oggetto ON registro(oggetto, oggetto_id);
  `,
  `
  ALTER TABLE pranzi ADD COLUMN pagato_da TEXT NOT NULL DEFAULT '';
  ALTER TABLE voci_ore ADD COLUMN client_uuid TEXT;
  ALTER TABLE voci_ore ADD COLUMN da_confermare INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX voci_ore_uuid ON voci_ore(client_uuid) WHERE client_uuid IS NOT NULL;
  ALTER TABLE interventi ADD COLUMN contatto TEXT NOT NULL DEFAULT '';
  ALTER TABLE interventi ADD COLUMN creato_da INTEGER REFERENCES utenti(id);
  ALTER TABLE interventi ADD COLUMN modifica TEXT;
  ALTER TABLE interventi ADD COLUMN client_uuid TEXT;
  CREATE UNIQUE INDEX interventi_uuid ON interventi(client_uuid) WHERE client_uuid IS NOT NULL;
  CREATE TABLE foto_interventi (
    id INTEGER PRIMARY KEY, intervento_id INTEGER NOT NULL REFERENCES interventi(id) ON DELETE CASCADE, utente_id INTEGER NOT NULL REFERENCES utenti(id),
    mime TEXT NOT NULL, chiave TEXT NOT NULL, sha256 TEXT NOT NULL, creato_il TEXT NOT NULL, UNIQUE (intervento_id, sha256)
  );
  `,
  `
  ALTER TABLE bollettini ADD COLUMN telefono TEXT NOT NULL DEFAULT '';
  ALTER TABLE bollettini ADD COLUMN email TEXT NOT NULL DEFAULT '';
  ALTER TABLE bollettini ADD COLUMN lat REAL;
  ALTER TABLE bollettini ADD COLUMN lon REAL;
  ALTER TABLE bollettini ADD COLUMN precisione INTEGER;
  ALTER TABLE bollettini ADD COLUMN posizione_il TEXT;
  ALTER TABLE bollettini ADD COLUMN posizione_via TEXT NOT NULL DEFAULT '';
  CREATE TABLE cartelle (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL, genitore_id INTEGER REFERENCES cartelle(id) ON DELETE RESTRICT, commessa_id INTEGER REFERENCES commesse(id) ON DELETE SET NULL,
    creata_da INTEGER REFERENCES utenti(id), creata_il TEXT NOT NULL
  );
  ALTER TABLE bollettini ADD COLUMN cartella_id INTEGER REFERENCES cartelle(id) ON DELETE SET NULL;
  ALTER TABLE bollettini ADD COLUMN nome_file TEXT NOT NULL DEFAULT '';
  CREATE INDEX bollettini_cartella ON bollettini(cartella_id);
  ALTER TABLE allegati ADD COLUMN scattata TEXT;
  ALTER TABLE allegati ADD COLUMN momento TEXT NOT NULL DEFAULT '';
  ALTER TABLE allegati ADD COLUMN utente_id INTEGER REFERENCES utenti(id);
  UPDATE allegati SET utente_id = (SELECT creato_da FROM bollettini b WHERE b.id = allegati.bollettino_id) WHERE tipo <> 'firma';
  CREATE TABLE note_bollettini (
    id INTEGER PRIMARY KEY, bollettino_id INTEGER NOT NULL REFERENCES bollettini(id) ON DELETE CASCADE, utente_id INTEGER NOT NULL REFERENCES utenti(id),
    momento TEXT NOT NULL DEFAULT '', testo TEXT NOT NULL, creato_il TEXT NOT NULL, client_uuid TEXT UNIQUE
  );
  CREATE INDEX note_bollettino ON note_bollettini(bollettino_id);
  CREATE TABLE invii (
    id INTEGER PRIMARY KEY, bollettino_id INTEGER NOT NULL REFERENCES bollettini(id) ON DELETE CASCADE, utente_id INTEGER NOT NULL REFERENCES utenti(id),
    destinatario TEXT NOT NULL, quando TEXT NOT NULL, errore TEXT NOT NULL DEFAULT '', client_uuid TEXT UNIQUE
  );
  CREATE INDEX invii_bollettino ON invii(bollettino_id);
  ALTER TABLE sessioni ADD COLUMN dispositivo TEXT NOT NULL DEFAULT '';
  ALTER TABLE sessioni ADD COLUMN ultimo TEXT;
  CREATE INDEX registro_utente ON registro(utente_id, id);
  `,
];

export function preparaDb(db: Db): void {
  db.exec('PRAGMA foreign_keys = ON');
  const v = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
  for (let i = v; i < MIGRAZIONI.length; i++) tx(db, () => { db.exec(MIGRAZIONI[i]); db.exec(`PRAGMA user_version = ${i + 1}`); });
}
