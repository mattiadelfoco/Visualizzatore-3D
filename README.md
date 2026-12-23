# IdroOre

Programma per ore, presenze e bollettini di un'azienda di impianti sanitari e riscaldamento in Ticino.

Il tecnico fotografa il bollettino. Il programma lo legge e mette le ore nel mensile, da solo. Se qualcosa non si legge bene (data, ore o nomi) non tira a indovinare: chiede conferma a chi ha fatto la foto.

## Che cosa fa

**Tecnico, dal telefono**
- Foto del bollettino, anche senza rete: resta sul telefono e parte da sola quando torna il segnale.
- Pranzo in cantiere, in ufficio o al ristorante, con un tocco. Se è scritto sul bollettino lo prende da lì.
- Le proprie ore, giorno per giorno; saldo vacanze e ore da recuperare; richieste di assenza; conferma del mese.
- Interventi del giorno con indirizzo e telefono del cliente.

**Ufficio, dal computer**
- Mensile di tutti: giorni senza ore in rosa, bollettini da controllare in giallo. Esporta in Excel e PDF per la fiduciaria.
- Approvazione dei bollettini, piano della settimana, turni di picchetto.
- Vacanze, malattia, infortunio, servizio militare, scuola degli apprendisti.
- Clienti e impianti con le prossime manutenzioni, commesse, veicoli e scadenze (collaudo, permessi, corsi).

**Titolare**, in più: costi, report, chiusura e riapertura dei mesi, impostazioni, registro di chi ha cambiato che cosa.

## Regole già impostate

Tutte modificabili in *Impostazioni*.

| Tema | Valore iniziale |
|---|---|
| Settimana normale | 40 ore |
| Dalla 41a alla 45a ora | contatore A: da recuperare, senza supplemento |
| Oltre la 45a ora | contatore B: +25% |
| Sera 20–23 (dopo 8 ore di lavoro) | +25% |
| Notte 23–6 | +50% |
| Domeniche e feste | +100% |
| Vacanze all'anno, secondo l'età | da 25 a 30 giorni |
| Feste ticinesi | tutte e 15 in calendario; pagate le 9 parificate alla domenica |

Il programma segnala anche quando si superano i limiti della Legge sul lavoro: 50 ore a settimana, pause, 11 ore di riposo.

> **Da controllare prima di usarlo per le paghe.** I valori vengono da riassunti pubblici del CCL svizzero della tecnica della costruzione e della Legge sul lavoro, non dal confronto con i testi ufficiali. Esiste inoltre un [CCL complementare ticinese](https://www.suissetec-ti.ch/fileadmin/user_upload/CCL_Cantonale.pdf) che può prevedere altro, per esempio su picchetto e feste. Falli confermare dalla fiduciaria o dalla Commissione paritetica.

## Provarlo

Serve [Node.js](https://nodejs.org) 22 o più recente.

```bash
npm ci && npm run build
```

```bash
npm run prova
```

Poi apri http://localhost:3000. Utenti di prova: `titolare`, `ufficio`, `mrossi`; la password è sempre `idraulico`.

## Metterlo in funzione

Servono un piccolo server Linux con Docker, meglio se in Svizzera, e un indirizzo, per esempio `ore.tuaditta.ch`, che punti a quel server. Il certificato HTTPS si crea e si rinnova da solo.

1. Copia questa cartella sul server.
2. Copia `.env.example` in `.env` e scrivi il tuo dominio.
3. Avvia:

```bash
docker compose up -d --build
```

4. Apri **subito** l'indirizzo: la prima persona che entra crea l'azienda e diventa titolare.
5. In *Personale* aggiungi i dipendenti e manda a ognuno il link di invito. Sul telefono: apri il link, poi "Aggiungi a schermata Home".
6. Per ogni dipendente scrivi da quale data il programma deve contare, le vacanze ancora da fare e le ore da recuperare a quella data.

Per aggiornare, sostituisci i file e ripeti il comando di avvio. I dati restano.

## Lettura automatica delle foto

La fa Claude, di Anthropic. Crea una chiave su [platform.claude.com](https://platform.claude.com) e incollala in *Impostazioni, Lettura automatica*, oppure nel file `.env`. Si paga a consumo, nell'ordine di qualche centesimo per bollettino. Senza chiave il programma funziona lo stesso, ma le ore si scrivono a mano guardando la foto.

Il modello predefinito richiede che Anthropic conservi i dati per 30 giorni.

## Copie di sicurezza e conservazione

Il programma salva ogni giorno una copia del database e tiene le ultime 30, ma sullo stesso server. Portale regolarmente altrove, insieme alle foto:

```bash
docker compose cp idroore:/dati ./copia-idroore
```

I documenti sull'orario di lavoro vanno conservati almeno 5 anni (art. 73 OLL 1). Il programma non cancella niente da solo: chi lascia l'azienda si disattiva, le sue ore restano.

## Protezione dei dati

Il programma contiene dati personali, anche delicati (malattie, infortuni). Informa i dipendenti di che cosa viene registrato e perché. Le foto passano da un servizio estero: indicalo nell'informativa (nLPD). Il programma non rileva la posizione delle persone.

## Per chi sviluppa

| Cartella | Contenuto |
|---|---|
| `shared/` | regole: ore, festività, limiti di legge, riconoscimento dei nomi |
| `server/` | API, database SQLite, lettura delle foto, Excel e PDF |
| `web/` | app per telefono e computer |
| `demo/` | prova online: lo stesso server dentro il browser, con dati inventati |

```bash
npm run typecheck && npm test
```
