# MexiA

Il programma di S.I.A.B. Sagl per ore, presenze e bollettini di impianti sanitari e riscaldamento in Ticino.

È un programma per il PC Windows dell'ufficio, con un'app Android per i tecnici. I dati stanno sul PC della ditta: nessun server da affittare e nessun abbonamento.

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

## Installarlo sul PC dell'ufficio

Serve un PC con Windows 10 o 11 che resti acceso e collegato a internet durante il lavoro.

1. Scarica [MexiA-Setup.exe](https://github.com/mattiadelfoco/Visualizzatore-3D/raw/claude/wizardly-mendel-l4x4tv/scarica/MexiA-Setup.exe) e aprilo. Il programma non ha una firma a pagamento, quindi Windows può mostrare "PC protetto da Windows": scegli *Ulteriori informazioni*, poi *Esegui comunque*.
2. Al primo avvio crea l'accesso di chi gestisce tutto.
3. In *Impostazioni* incolla la chiave per leggere le foto e scegli dove tenere la copia di sicurezza (vedi sotto).
4. In *Telefoni* accendi il collegamento.
5. In *Personale* aggiungi i tecnici e manda a ognuno il suo invito. Per ogni dipendente scrivi da quale data il programma deve contare, le vacanze ancora da fare e le ore da recuperare a quella data.

Quando si chiude la finestra il programma resta acceso accanto all'orologio, per ricevere i dati. Da quell'icona si riapre, si trova la cartella dei dati e si chiude davvero. Parte da solo insieme a Windows e non lascia addormentare il PC; tutte e due le cose si possono togliere dal menu dell'icona.

Per aggiornarlo si apre il nuovo `MexiA-Setup.exe`. I dati restano, anche se si disinstalla.

## Collegare i telefoni

I telefoni mandano i dati con la rete mobile o il Wi-Fi, da qualsiasi posto. Il PC apre un collegamento cifrato verso Cloudflare e i telefoni passano da lì: non si tocca il router. Se il PC è spento, i dati aspettano sul telefono e partono quando torna acceso.

**Per provare.** *Telefoni, Accendi per prova*: funziona subito, senza iscrizioni. L'indirizzo cambia ogni volta e Cloudflare lo offre solo per le prove.

**Per lavorarci ogni giorno** serve un indirizzo fisso:

1. Crea un accesso su [dash.cloudflare.com](https://dash.cloudflare.com). Il piano gratuito basta.
2. Compra lì un dominio nuovo, per esempio un `.com`: è la strada più semplice. I `.ch` risulta che Cloudflare non li venda: si comprano altrove e poi si fanno gestire a Cloudflare. Se la ditta ha già un dominio che serve per sito ed email, spostarlo va fatto con chi lo gestisce.
3. In *Telefoni* scrivi l'indirizzo, per esempio `ore.tuaditta.com`, e premi *Collega questo indirizzo*. Si apre Cloudflare: scegli il dominio e conferma. Il resto lo fa il programma.

### L'app sul telefono

Il tecnico apre l'invito, o inquadra il codice, e trova due pulsanti: *Scarica l'app* e *Apri l'app*. L'app non passa dal Play Store, quindi Android chiede una volta il permesso di installarla. Funziona da Android 7. Chi non vuole installarla, o ha un iPhone, continua nel browser.

## Lettura automatica delle foto

La fa Claude, di Anthropic. Crea una chiave su [platform.claude.com](https://platform.claude.com) e incollala in *Impostazioni, Lettura automatica*. Si paga a consumo, nell'ordine di qualche centesimo per bollettino. Senza chiave il programma funziona lo stesso, ma le ore si scrivono a mano guardando la foto.

Il modello predefinito richiede che Anthropic conservi i dati per 30 giorni.

## Copie di sicurezza e conservazione

Tutto sta in una cartella del PC, `dati`, che si apre dal menu dell'icona. Il programma ne salva ogni giorno una copia del database e tiene le ultime 30, ma sullo stesso disco: se il PC si rompe non bastano. In *Impostazioni, Copia di sicurezza* scegli una seconda cartella su una chiavetta, un disco di rete o OneDrive. Ogni ora ci finisce tutto, foto comprese.

Per passare a un altro PC, o ripartire dopo un guasto:

1. installa MexiA sul PC nuovo e aprilo una volta; dal menu dell'icona apri la cartella dei dati, poi chiudi MexiA;
2. nella cartella copia `mexia.db`, `foto` e `collegamento` presi dalla copia di sicurezza, sostituendo quelli che ci sono;
3. riapri MexiA. L'indirizzo dei telefoni resta lo stesso, quindi i tecnici non devono fare niente. Il PC vecchio deve restare spento.

I documenti sull'orario di lavoro vanno conservati almeno 5 anni (art. 73 OLL 1). Il programma non cancella niente da solo: chi lascia l'azienda si disattiva, le sue ore restano.

## Protezione dei dati

Il programma contiene dati personali, anche delicati (malattie, infortuni). Informa i dipendenti di che cosa viene registrato e perché. Le foto passano da un servizio estero: indicalo nell'informativa (nLPD). Il programma non rileva la posizione delle persone.

## Per chi sviluppa

| Cartella | Contenuto |
|---|---|
| `shared/` | regole: ore, festività, limiti di legge, riconoscimento dei nomi |
| `server/` | API, database SQLite, lettura delle foto, Excel e PDF |
| `web/` | app per telefono e computer |
| `windows/` | programma con l'icona e installatore |
| `android/` | app dei tecnici |
| `demo/` | prova online: lo stesso server dentro il browser, con dati inventati |

Provarlo con dati inventati, con [Node.js](https://nodejs.org) 22 o più recente:

```bash
npm ci && npm run build && npm run prova
```

Poi apri http://localhost:3000. Utenti: `titolare`, `ufficio`, `mrossi`; la password è sempre `idraulico`.

```bash
npm run typecheck && npm test
```

Costruire app e installatore su Ubuntu (i pacchetti necessari sono scritti in cima ai due file):

```bash
bash android/costruisci.sh && bash windows/costruisci.sh
```
