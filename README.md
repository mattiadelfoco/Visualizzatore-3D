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

### Comandi

Gli strumenti si usano dai pulsanti oppure dalla riga di comando, con le abbreviazioni inglesi o italiane di AutoCAD.

| Gruppo | Comandi |
| --- | --- |
| Disegna | Linea `L`, Polilinea `PL`, Rettangolo `REC`, Cerchio `C`, Arco `A`, Ellisse `EL`, Poligono `POL`, Asola `AS`, Testo `T` |
| Volume | Estrudi `EXT`, Foro `FO`, Rivoluzione `REV` |
| Modifica | Sposta `M`, Copia `CO`, Ruota `RO`, Scala `SC`, Specchio `MI`, Offset `O`, Taglia `TR`, Estendi `EX`, Raccordo `F`, Smusso `CHA`, Serie `AR`, Unisci `J`, Esplodi `X`, Cancella `E` |
| Quote | Quota `DLI`, Allineata `DAL`, Raggio `DRA`, Misura `DI` |

Coordinate: `20,10` assolute, `@20,10` relative, `20<45` distanza e angolo, `35` distanza nella direzione del cursore. Con la virgola decimale separa con il punto e virgola: `12,5;30`.

Tasti: `Invio` o `Spazio` conferma e ripete l'ultimo comando, `Esc` annulla, `Canc` elimina, `F3` aggancio, `F8` orto, `F9` griglia, `Ctrl+Z` e `Ctrl+Y`, `Ctrl+S` salva. Rotellina per lo zoom, tasto centrale o destro per spostare la vista.

## Prima di stampare

- Il G-code è in dialetto Marlin. È stato verificato con una simulazione, **non su una stampante reale**: per la prima prova usa un pezzo piccolo e resta vicino alla macchina.
- Controlla che stampante, dimensioni del piatto e temperature corrispondano ai tuoi. Il codice di avvio e quello finale si modificano in Impostazioni avanzate.
- Per stampanti che non leggono G-code Marlin generico, come le Bambu Lab, scarica l'STL dalla fase Solido 3D e aprilo nel programma del produttore.

## Per chi sviluppa

```bash
npm install
npm test        # geometria, volumi, slicer, G-code
npm run check   # controllo dei tipi
npm run build   # rigenera Visualizzatore3D.html
```

| File | Contenuto |
| --- | --- |
| `src/geom.ts`, `src/entities.ts` | geometria 2D, entità, trasformazioni, punti di aggancio |
| `src/commands.ts`, `src/editor2d.ts` | comandi CAD e foglio di disegno |
| `src/solid.ts` | volumi, fori, smussi, STL |
| `src/slicer.ts`, `src/gcode.ts` | strati, pareti, riempimenti, supporti, scrittura del codice |
| `src/presets.ts` | stampanti, materiali, qualità |
| `src/main.ts`, `src/view3d.ts` | interfaccia e vista 3D |

Librerie: [Manifold](https://github.com/elalish/manifold) (Apache 2.0), [three.js](https://threejs.org) (MIT). Caratteri: Barlow (OFL 1.1), Droid Sans Bold per i testi estrusi (Apache 2.0, vedi `assets/font-NOTICE.txt`).
