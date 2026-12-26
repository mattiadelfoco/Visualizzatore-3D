# Rilievo3D

Dalla scansione di una stanza ai disegni DWG quotati: pianta, sezioni frontali di ogni parete, abaco delle misure e modello 3D.
Funziona tutto sul computer collegato allo scanner: Internet serve solo per scaricare il programma. Nulla viene inviato in rete.

![Schermata di controllo](esempi/schermata.png)

| Pianta quotata | Sezione | Rendering |
|---|---|---|
| ![Pianta](esempi/pianta.png) | ![Sezione](esempi/sezione.png) | ![Rendering](esempi/rendering.png) |

## 1. Che cosa serve

| | |
|---|---|
| **Scanner** | Unitree **L2** nella versione con uscita di rete **RJ45/UDP** (per esempio quella di youyeetoo), con alimentatore 12 V, modulo di rete e cavo |
| **Computer** | Windows 10 o 11, Mac o Linux, 16 GB di memoria consigliati, porta di rete (va bene un adattatore USB-Ethernet) |
| **Supporto** | treppiede fotografico robusto con testa girevole graduata |
| **Verifica** | metro laser |

Vanno bene anche le scansioni di altri strumenti (Leica BLK360, Faro, Matterport Pro3 e simili): si caricano i file E57, LAS, LAZ, PLY, PCD, PTS, XYZ.
Il **Yahboom PalmSLAM** non è adatto: produce mappe in pianta, senza altezze.

## 2. Installazione

**Windows 10 e 11**

1. Scarica **[Rilievo3D-Installa.exe](https://github.com/mattiadelfoco/Visualizzatore-3D/releases/latest/download/Rilievo3D-Installa.exe)** e aprilo.
2. Rispondi «Sì» alla richiesta di Windows, aspetta circa mezzo minuto e premi «Fine»: il programma si apre. Le volte dopo usa l'icona **Rilievo3D** sul desktop.

C'è già tutto dentro: non servono Python né altri programmi, e dopo aver scaricato il file non serve più Internet.
Il file non ha una firma digitale a pagamento, quindi Windows può mostrare un avviso. Se il browser lo blocca: *Altre opzioni → Conserva*. Se appare «PC protetto da Windows»: *Ulteriori informazioni → Esegui comunque*.

Per aggiornare si installa la versione nuova sopra la vecchia. Per togliere il programma: *Impostazioni → App → Rilievo3D → Disinstalla*; i progetti restano.

**Mac e Linux**: scarica il codice, apri il terminale nella cartella e scrivi `./avvia.sh`. Per creare i DWG serve anche [.NET 8](https://dotnet.microsoft.com/download); senza, si esporta in DXF.

## 3. Collegare l'Unitree L2

1. Collega lo scanner al suo modulo e il modulo al computer con il cavo di rete.
2. Accendi l'alimentatore da 12 V.

Il resto lo fa il programma quando premi «Avvia la scansione»: la prima volta prepara la presa di rete, e Windows chiede il permesso (rispondi «Sì»; il nome che compare è Python).
Il programma del produttore (Unilidar 2) deve essere chiuso: i dati arrivano a un solo programma per volta.

<details><summary>Se vuoi impostare la rete a mano</summary>

*Impostazioni → Rete e Internet → Ethernet → Assegnazione IP → Modifica → Manuale → IPv4*: indirizzo `192.168.1.2`, maschera `255.255.255.0`, gateway e DNS vuoti.
Gli indirizzi di fabbrica sono `192.168.1.62` per lo scanner e `192.168.1.2`, porta 6201, per il computer. Se qualcuno li ha cambiati, si rimettono con Unilidar 2.
</details>

## 4. Fare un rilievo

**Prepara la stanza.** Chiudi la porta e il coperchio del WC, togli tappeti e oggetti sparsi, apri la tenda della doccia.

**1. Scansione.** Metti il treppiede al centro, con lo scanner a circa un metro e mezzo da terra, **coricato**: la cupola guarda una parete, non il soffitto.
Premi «Avvia la scansione»: lo scanner parte e la prima ripresa comincia da sola. Dopo ogni ripresa il programma ti dice di girare la testa di 90° verso sinistra: girala e premi «Fatto, continua». Il treppiede non deve spostarsi.
Dopo la quarta ripresa lo scanner si ferma e il rilievo si crea da solo, in uno o due minuti.

**2. Controlla.** Il programma mostra la stanza in 3D con gli oggetti riconosciuti e le misure. Puoi:
- cliccare un oggetto per correggerne misure, posizione, tipo e materiale, sostituirlo con un altro del catalogo o toglierlo;
- aggiungere elementi dal catalogo o **importare i tuoi modelli** (OBJ, STL, PLY, GLB, DXF, DWG);
- accendere «Punti misurati», che sovrappone la scansione al modello: verde dove coincidono, rosso dove no;
- premere «Rendering» per un'immagine fotorealistica con i materiali scelti (migliora da sola finché la lasci lavorare).

Le misure segnate «non vista dallo scanner» sono stimate: vanno prese a mano.

**3. Metro laser.** Prendi le tre misure indicate (larghezza, profondità, altezza) nei punti descritti e scrivile. Il programma ricava l'errore dello scanner e corregge tutta la stanza.

**4. Esporta.** Scegli i file e premi «Crea i file». Trovi tutto anche nella cartella `Rilievo3D/progetti` del tuo utente:

| File | Contenuto |
|---|---|
| `…_pianta_sezioni.dwg` | pianta, sezioni, vista di ogni parete, soffitto, schede degli elementi e tabelle; scala 1:1 in millimetri; gli elementi sono blocchi |
| `…_3d.dwg` | modello 3D: un blocco per elemento, un layer per materiale |
| `…_misure.csv` | tutte le misure, per Excel |
| `….glb` | modello con materiali per altri programmi 3D |

Il progetto si salva da solo a ogni modifica: lo ritrovi nella pagina iniziale.

## 5. Provarlo senza scanner

Crea un progetto e premi «Prova senza scanner». Uno scanner simulato trasmette le riprese di un bagno virtuale nello stesso formato dell'L2, e tutti i passaggi sono gli stessi.

## Precisione

Collaudo su 100 bagni **simulati**, tutti diversi e mai usati durante lo sviluppo, con uno scanner simulato simile all'Unitree L2: 10 mm di rumore sul singolo punto ed errore fisso di distanza fino a 1 cm (valori scelti da noi, non dati del costruttore), più specchi, vetri e muri fuori squadro. I dati di ogni misura sono in [`esempi/collaudo_100_bagni.csv`](esempi/collaudo_100_bagni.csv).

| Misura | Errore tipico | 95 volte su 100 entro | Massimo |
|---|---|---|---|
| Lunghezza delle pareti (480) | 0,3 mm | 1,7 mm | 10,4 mm |
| Altezza della stanza (100) | 0,2 mm | 0,8 mm | 1,3 mm |
| Porte, finestre, specchi (864) | 0,3 mm | 2,5 mm | 10,5 mm |
| Sanitari, docce, vasche, termoarredi, travi (1981) | 0,8 mm | 6,1 mm | 127 mm |
| Misure segnate come incerte: aperture (52) | 0,3 mm | 52 mm | 105 mm |
| Misure segnate come incerte: oggetti (123) | 7 mm | 26 mm | 38 mm |

Sono stati trovati 714 elementi su 714, tutti con il tipo giusto dove il tipo è controllato (lavabi, WC, bidet).

- L'errore di 127 mm era la larghezza di un termoarredo vicino a un angolo. È stato corretto **dopo** il collaudo e riprovato su quel bagno e su altri 15, non sui 100.
- Vasche e piatti doccia contro un muro storto possono uscire 2-3 cm più lunghi, perché il lato contro il muro non si vede. Dopo il collaudo il programma segna queste larghezze come incerte.
- La quota inferiore dei sanitari sospesi può sbagliare di 2-4 cm: è sempre segnata come incerta.

**Sono risultati di simulazione.** Il programma non è ancora stato provato con un L2 vero in una stanza vera, dove gli errori possono essere più grandi. Verifica sempre con il metro laser le misure M1, M2… indicate in pianta prima di ordinare o tagliare qualcosa.


## Se qualcosa non va

| Problema | Che cosa fare |
|---|---|
| Il programma non si apre | manda il file `%LOCALAPPDATA%\Rilievo3D\registro.txt` (incolla il percorso nella barra di Esplora file) |
| «Cerco lo scanner…» non finisce | leggi il messaggio sotto: dice se mancano il cavo, la corrente o il permesso di Windows. Unilidar 2 deve essere chiuso |
| Una ripresa «si sovrappone poco» | è un invito a controllare, compare anche in rilievi corretti: confronta M1 e M2 con il metro laser |
| Una ripresa «non combacia» | il treppiede si è mosso: rifai quella ripresa, il programma sostituisce la precedente |
| Un oggetto è riconosciuto male | cliccalo e usa «Sostituisci con un altro modello» |
| Il DWG non si crea su Mac o Linux | installa .NET 8 oppure usa il DXF |
| Il 3D è lento | usa un computer con scheda grafica dedicata; piante e sezioni non ne risentono |

## Per chi sviluppa

```bash
python -m pytest -q
```

```bash
python -m rilievo3d.collaudo 100 --primo 100 --cartella collaudo
```

L'installatore si costruisce, si prova e si pubblica da solo con GitHub Actions (`.github/workflows/installatore.yml`) quando cambia il numero in `rilievo3d/__init__.py`. `avvia.bat` avvia il programma dal codice scaricato.

`rilievo3d/unitree_l2.py` riceve i dati dello scanner, `rilievo.py` guida l'elaborazione, `raggi.py` e `bordi.py` rifiniscono le misure sui singoli raggi, `catalogo/` contiene i modelli, `disegno.py` e `modello3d.py` scrivono i disegni, `server.py` e `web/` sono l'interfaccia.
Le licenze dei componenti usati sono in [LICENZE.md](LICENZE.md).
