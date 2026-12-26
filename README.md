# Rilievo3D

Dalla scansione di una stanza ai disegni DWG quotati: pianta, sezioni frontali di ogni parete, abaco delle misure e modello 3D.
Funziona tutto sul computer collegato allo scanner: Internet serve solo per la prima installazione, poi si può staccare. Nulla viene inviato in rete.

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

Il programma si installa **sul computer**, non dentro lo scanner: l'L2 è un sensore, senza un computer interno, e manda i punti attraverso il cavo di rete.

**Windows** (Python non serve: il programma se ne procura una copia sua)

1. Scarica lo ZIP da GitHub (*Code → Download ZIP*).
2. Clic destro sullo ZIP → *Proprietà* → in basso spunta **Annulla blocco** → *OK*. Se la voce non c'è, vai avanti.
3. Clic destro sullo ZIP → *Estrai tutto*. Non aprire `avvia.bat` da dentro lo ZIP.
4. Nella cartella estratta fai doppio clic su **`avvia.bat`** (può comparire solo come «avvia», tipo *File batch Windows*).
   Se appare «PC protetto da Windows»: *Ulteriori informazioni* → *Esegui comunque*.

La prima volta scarica i componenti e impiega alcuni minuti (servono Internet e circa 1 GB libero); poi parte subito. Tutto finisce in `%LOCALAPPDATA%\Rilievo3D`: per disinstallare basta cancellare quella cartella e quella del programma.

**Mac e Linux**: apri il terminale nella cartella e scrivi `./avvia.sh`. Per creare i DWG serve anche [.NET 8](https://dotnet.microsoft.com/download); senza, si esporta in DXF.

Il programma si apre in una finestra sua (usa Edge o Chrome come motore, senza accesso a Internet; se mancano, si apre nel browser all'indirizzo `127.0.0.1`, che è questo computer). Chiudendo la finestra si chiude anche il programma.

## 3. Collegare l'Unitree L2

1. Collega lo scanner al suo modulo, il modulo al computer con il cavo di rete, poi l'alimentatore da 12 V.
2. Dai al computer l'indirizzo che lo scanner si aspetta. In Windows: *Impostazioni → Rete e Internet → Ethernet → Assegnazione IP → Modifica → Manuale → IPv4*
   - Indirizzo IP `192.168.1.2`
   - Subnet mask `255.255.255.0` (oppure lunghezza prefisso `24`)
   - Gateway e DNS vuoti
3. Se Windows chiede se consentire l'accesso alla rete a Python, rispondi di sì.
4. Chiudi il programma del produttore (Unilidar 2), se è aperto: i dati arrivano a un solo programma per volta.

Gli indirizzi di fabbrica dell'L2 sono `192.168.1.62` per lo scanner e `192.168.1.2`, porta 6201, per il computer. Se qualcuno li ha cambiati, si rimettono con Unilidar 2.

## 4. Fare un rilievo

**Prepara la stanza.** Chiudi la porta e il coperchio del WC, togli tappeti e oggetti sparsi, apri la tenda della doccia.

**1. Scansione.** Metti il treppiede al centro, con lo scanner a circa un metro e mezzo da terra, **coricato**: la cupola guarda una parete, non il soffitto.
Premi «Avvia lo scanner»: il programma gli manda il comando di partenza e riceve le letture. Poi fai le quattro riprese ruotando ogni volta la testa di 90° verso sinistra. Il treppiede non deve spostarsi. Un minuto per ripresa è sufficiente.
Alla fine premi «Ferma lo scanner». Quando le riprese sono complete premi «Crea il rilievo»: richiede uno o due minuti.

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
| `avvia.bat` non parte o si ferma | leggi l'ultima riga nella finestra nera, che resta aperta; se chiedi aiuto manda una foto della finestra e il file `%LOCALAPPDATA%\Rilievo3D\installazione.txt` |
| «In attesa dei dati» | controlla alimentazione, cavo, indirizzo `192.168.1.2` e che Unilidar 2 sia chiuso; se serve, consenti Python nel firewall di Windows |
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

`rilievo3d/unitree_l2.py` riceve i dati dello scanner, `rilievo.py` guida l'elaborazione, `raggi.py` e `bordi.py` rifiniscono le misure sui singoli raggi, `catalogo/` contiene i modelli, `disegno.py` e `modello3d.py` scrivono i disegni, `server.py` e `web/` sono l'interfaccia.
Le licenze dei componenti usati sono in [LICENZE.md](LICENZE.md).
