# Visualizzatore 3D

Un CAD che funziona nel browser: disegni su un piatto bianco con strumenti in stile AutoCAD, dai un'altezza ai contorni e salvi il progetto insieme al G-code per la stampante 3D.

## Come si usa

Scarica `Visualizzatore3D.html` e aprilo con un doppio clic. Non serve installare niente e funziona anche senza internet.

1. **Disegna** un contorno chiuso, per esempio con Rettangolo o Cerchio.
2. **Estrudi**: seleziona il contorno e dagli un'altezza. Con Foro lo scavi nel pezzo.
3. Nella fase **Stampa** scegli stampante, materiale e qualità.
4. Premi **Salva e crea il codice**. Ottieni due file:
   - `nome.v3d`, il progetto da riaprire e modificare;
   - `nome.gcode`, il codice da copiare sulla scheda SD della stampante.

Il lavoro in corso resta salvato anche nel browser.

### Descrivi: da parole, foto o PDF al pezzo

Nella fase **Descrivi** scrivi che cosa ti serve, oppure alleghi una foto, uno schizzo, un logo o un PDF. Claude ne ricava un pezzo 3D fatto di volumi normali, che puoi ritoccare a mano o cambiare con un'altra frase («fai i fori più larghi»). Da lì il pulsante **Crea il codice per la stampante** porta al G-code.

- Indica almeno una misura vera: da una foto non si capisce quanto è grande un oggetto. Le misure supposte vengono dichiarate, e i difetti (parti sospese, tagli a vuoto, pezzo troppo grande) sono segnalati.
- **Dalla pagina ospitata su claude.ai** il collegamento è diretto. La prima volta la pagina chiede il permesso; testo e allegati partono solo quando premi il pulsante e contano nel limite di utilizzo del tuo account.
- **Dal file scaricato** il programma non può parlare con Claude da solo: premi **Copia la richiesta**, incollala in una chat insieme ai file e riporta la risposta con **Ho già una risposta**.
- **Ricalca la sagoma, senza Claude** trasforma un'immagine in una sagoma, in una targhetta in rilievo o in una foto a gradini. Funziona anche senza internet.
- Gli oggetti fotografati vengono ricostruiti con forme semplici: non è una scansione 3D. Le foto HEIC vanno prima salvate in JPG.

### Banco di lavoro: tablet e telefono

Su un dispositivo a tocco il foglio occupa tutto lo schermo e gli attrezzi stanno sotto il pollice: vassoio con gli strumenti più usati, **Cassetto** con tutti gli altri, tastierino per le misure e le quattro fasi in basso. Girando il telefono, attrezzi e comandi passano di lato.

- **A mano** (`ML`): un tratto diventa una linea, un arco, un cerchio, un'ellisse, un rettangolo o un poligono preciso. **Tieni il tratto** lo lascia com'è, **Tratto libero** non corregge niente. Se gli estremi si toccano, il contorno si chiude da solo ed è pronto da estrudere.
- **Penna**: disegna subito, anche senza scegliere uno strumento. Dal primo tratto le dita spostano solo il foglio e il palmo appoggiato viene ignorato; per disegnare anche col dito riaccendi **Dita**. L'estremità gomma cancella.
- **Dita**: due per spostare e ingrandire; un tocco con due annulla, con tre ripete. Con Linea, Rettangolo e Cerchio basta trascinare. Se prima tieni premuto, una lente mostra il punto coperto dal dito.

Il telefono salva progetto e codice in un unico `.zip`.

**Installarlo come app.** Serve che il programma stia su un sito `https`, per esempio con GitHub Pages: *Settings → Pages → Deploy from a branch*, ramo desiderato, cartella `/ (root)`. Poi, dal telefono, si apre l'indirizzo e si usa **Installa come app** nel menu (su iPhone e iPad: Condividi → Aggiungi alla schermata Home). Da quel momento si apre a tutto schermo e funziona senza internet. Il sito è visibile a chiunque; i disegni restano sul dispositivo.

### Comandi

Gli strumenti si usano dai pulsanti oppure dalla riga di comando, con le abbreviazioni inglesi o italiane di AutoCAD.

| Gruppo | Comandi |
| --- | --- |
| Disegna | A mano `ML`, Linea `L`, Polilinea `PL`, Rettangolo `REC`, Cerchio `C`, Arco `A`, Ellisse `EL`, Poligono `POL`, Asola `AS`, Testo `T` |
| Volume | Estrudi `EXT`, Foro `FO`, Rivoluzione `REV` |
| Modifica | Sposta `M`, Copia `CO`, Ruota `RO`, Scala `SC`, Specchio `MI`, Offset `O`, Taglia `TR`, Estendi `EX`, Raccordo `F`, Smusso `CHA`, Serie `AR`, Unisci `J`, Esplodi `X`, Cancella `E` |
| Quote | Quota `DLI`, Allineata `DAL`, Raggio `DRA`, Misura `DI` |

Altri: livelli `LA`, inquadra tutto `Z`, annulla `U`.

Coordinate: `20,10` assolute, `@20,10` relative, `20<45` distanza e angolo, `35` distanza nella direzione del cursore. Con la virgola decimale separa con il punto e virgola: `12,5;30`.

Tasti: `Invio` o `Spazio` conferma e ripete l'ultimo comando, `Esc` annulla, `Canc` elimina, `F3` aggancio, `F8` orto, `F9` griglia, `Ctrl+Z` e `Ctrl+Y`, `Ctrl+S` salva. Rotellina per lo zoom, tasto centrale o destro per spostare la vista.

### Disegni AutoCAD (DXF)

Con **Apri**, o trascinando il file sulla pagina, importi un DXF in formato testo (provato con le versioni R12, 2000 e 2010): linee, polilinee, cerchi, archi, ellissi, spline, testi, quote e blocchi, con i loro livelli. Prima di confermare vedi le misure e puoi cambiare l'unità. Le linee che si toccano diventano contorni pronti da estrudere. Tratteggi, punti e solidi 3D non vengono importati, e il programma te lo dice.

I file DWG non si aprono: in AutoCAD usa Salva con nome e scegli DXF.

Per esportare, nella finestra **Salva e crea il codice** spunta **Disegno (.dxf)**. Il file è in formato R12, in millimetri. Le ellissi diventano polilinee ad arco e le quote diventano linee e testi sul livello `QUOTE`.

### Livelli

Scrivi `LA` o apri **Livelli** nel pannello a destra. Ogni livello ha nome e colore, si può nascondere e bloccare. Gli oggetti nuovi vanno sul livello attivo. **I volumi di un livello nascosto non entrano nel pezzo**: è comodo per tenere più varianti nello stesso progetto.

## Prima di stampare

- Il G-code è in dialetto Marlin. È stato verificato con una simulazione, **non su una stampante reale**: per la prima prova usa un pezzo piccolo e resta vicino alla macchina.
- Controlla che stampante, dimensioni del piatto e temperature corrispondano ai tuoi. Il codice di avvio e quello finale si modificano in Impostazioni avanzate.
- Per stampanti che non leggono G-code Marlin generico, come le Bambu Lab, scarica l'STL dalla fase Solido 3D e aprilo nel programma del produttore.

## Per chi sviluppa

```bash
npm install
npm test        # geometria, DXF, volumi, descrizioni, slicer, G-code
npm run check   # controllo dei tipi
npm run build   # rigenera Visualizzatore3D.html
```

| File | Contenuto |
| --- | --- |
| `src/geom.ts`, `src/entities.ts` | geometria 2D, entità, trasformazioni, punti di aggancio |
| `src/commands.ts`, `src/editor2d.ts` | comandi CAD e foglio di disegno |
| `src/sketch.ts` | dal tratto a mano libera alla forma precisa |
| `src/bench.ts` | disposizione per tablet e telefono, tastierino, installazione come app |
| `src/dxf.ts` | lettura e scrittura dei file DXF |
| `src/solid.ts` | volumi, fori, smussi, STL |
| `src/slicer.ts`, `src/gcode.ts` | strati, pareti, riempimenti, supporti, scrittura del codice |
| `src/presets.ts` | stampanti, materiali, qualità |
| `src/prompt.ts`, `src/recipe.ts` | istruzioni per Claude; dalla descrizione del pezzo ai volumi, con il controllo dei difetti |
| `src/ask.ts`, `src/attach.ts`, `src/pdf.ts`, `src/trace.ts` | sezione Descrivi, allegati, lettura dei PDF, ricalco delle immagini |
| `src/sw.js`, `app/`, `index.html` | versione installabile che funziona senza internet (`sw.js` lo genera `build.mjs`) |
| `src/main.ts`, `src/view3d.ts` | interfaccia e vista 3D |

Librerie: [Manifold](https://github.com/elalish/manifold) (Apache 2.0), [three.js](https://threejs.org) (MIT), [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0). Caratteri: Barlow (OFL 1.1), Droid Sans Bold per i testi estrusi (Apache 2.0, vedi `assets/font-NOTICE.txt`).
