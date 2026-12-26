# Rilievo3D

Dalla scansione di una stanza ai disegni DWG quotati: pianta, sezioni frontali di ogni parete, abaco delle misure e modello 3D.
Funziona sul computer collegato allo scanner, si usa dal browser e non invia nulla in rete.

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

**Windows**

1. Installa Python 3.13 a 64 bit da [python.org](https://www.python.org/downloads/windows/), spuntando «Add python.exe to PATH».
2. Scarica questa cartella (su GitHub: *Code → Download ZIP*) ed estraila, per esempio in Documenti.
3. Doppio clic su **`avvia.bat`**. La prima volta scarica i componenti e impiega alcuni minuti; poi parte subito.

**Mac e Linux**: apri il terminale nella cartella e scrivi `./avvia.sh`. Per creare i DWG serve anche [.NET 8](https://dotnet.microsoft.com/download); senza, si esporta in DXF.

Il programma si apre nel browser. Resta acceso finché non chiudi la finestra nera.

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
Premi «Collega lo scanner», poi fai le quattro riprese ruotando ogni volta la testa di 90° verso sinistra. Il treppiede non deve spostarsi. Un minuto per ripresa è sufficiente.
Quando sono complete premi «Crea il rilievo»: richiede uno o due minuti.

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

<!--PRECISIONE-->

## Se qualcosa non va

| Problema | Che cosa fare |
|---|---|
| «In attesa dei dati» | controlla alimentazione, cavo, indirizzo `192.168.1.2` e che Unilidar 2 sia chiuso; se serve, consenti Python nel firewall di Windows |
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
