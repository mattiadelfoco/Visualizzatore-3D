# IdroOre

Programma per ore, presenze e bollettini di un'azienda di impianti sanitari e riscaldamento in Ticino.

Il tecnico fotografa il bollettino. Il programma lo legge e mette le ore nel mensile, da solo. Se qualcosa non si legge bene (data, ore o nomi) non tira a indovinare: chiede conferma a chi ha fatto la foto.

## Che cosa fa

Ognuno entra con il proprio nome utente e la propria password. Quello che i tecnici inseriscono arriva da solo all'amministrazione, che ha tutto in un posto e lo conferma.

**Tecnico, dal telefono o dal tablet**
- Foto del bollettino, oppure bollettino compilato nell'app con foto del lavoro e firma del cliente.
- Appuntamenti con via, contatto, telefono e foto. Può aggiungere una destinazione o cambiarla: vale subito, l'ufficio la vede e la conferma.
- Pranzo in cantiere, in ufficio o al ristorante; al ristorante si scrive anche chi ha pagato. Se è sul bollettino lo prende da lì.
- Le proprie ore, giorno per giorno; saldo vacanze e ore da recuperare; richieste di assenza; conferma del mese.
- Funziona anche senza rete: quello che si inserisce resta sul telefono e parte da solo quando torna il segnale.

**Amministrazione, dal computer**
- *Da confermare*: bollettini, ore e destinazioni mandati dai tecnici, giorno per giorno. Si correggono o si confermano, anche tutti insieme se non hanno avvisi.
- *Appuntamenti*: la settimana di tutti, con vie, numeri di telefono, foto e turni di picchetto.
- *Mensile* di tutti, con le giornate senza ore e i bollettini da completare. Esporta in Excel e PDF per la fiduciaria.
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

Servono:

- un server Ubuntu o Debian con almeno 2 GB di memoria, meglio se in Svizzera, con le porte TCP 80 e 443 aperte in entrata;
- un indirizzo, per esempio `ore.tuaditta.ch`, con un record DNS di tipo A che porta all'IP del server. Per una prova si può anche farne a meno: il programma ne usa uno provvisorio.

1. Entra nel server e lancia l'installazione. Prepara tutto, certificato HTTPS compreso, e chiede solo l'indirizzo:

```bash
curl -fsSLo installa.sh https://raw.githubusercontent.com/mattiadelfoco/Visualizzatore-3D/claude/wizardly-mendel-l4x4tv/installa.sh && sudo bash installa.sh
```

2. Alla fine stampa un link con un codice. Aprilo e crea l'accesso del titolare: senza quel codice nessun altro può farlo.
3. In *Impostazioni* incolla la chiave per leggere le foto (vedi sotto).
4. In *Personale* aggiungi le persone e manda a ognuna il suo invito: aprendolo sceglie la propria password.
5. Per ogni dipendente scrivi da quale data il programma deve contare, le vacanze ancora da fare e le ore da recuperare a quella data.

Per aggiornare si rilancia lo stesso comando. I dati restano.

### L'app sul telefono

Non passa dal Play Store: si installa dal link. Su Android, in Chrome, il programma mostra *Installa l'app*; se non compare, menu con i tre puntini, *Aggiungi a schermata Home*, *Installa*. Su iPhone, in Safari: *Condividi*, *Aggiungi alla schermata Home*.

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
