"""Il programma nella sua finestra: gira solo su questo computer, senza inviare nulla in rete."""

from __future__ import annotations

import logging
import socket
import tempfile
import threading
import time
import webbrowser
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_file
from werkzeug.exceptions import HTTPException
from werkzeug.serving import make_server

from . import __version__, catalogo
from .catalogo import importa as imp
from .lettura import FORMATI, carica
from .modello import ErroreRilievo
from .progetti import Archivio
from .scena3d import SUPERFICI
from .unitree_l2 import Lidar, ScannerSimulato

WEB = Path(__file__).parent / "web"
ROTAZIONI = (0, 90, 180, 270)


class Scanner:
    """Lo scanner collegato (vero o simulato) e la ripresa in corso."""

    def __init__(self):
        self.lidar: Lidar | None = None
        self.finto: ScannerSimulato | None = None
        self.ripresa = dict(attiva=False, quota=0.0, punti=0, errore="", rotazione=None)
        self._basta = False
        self.blocco = threading.Lock()

    def collega(self, prova: int | None):
        self.scollega()
        self.lidar = Lidar()
        self.lidar.apri()
        if prova is not None:
            from .bagni import genera_bagno

            self.lidar.comanda = False
            self.finto = ScannerSimulato(genera_bagno(prova), errore=0.006, velocita=4.0)
            self.finto.avvia()

    def scollega(self):
        self._basta = True
        if self.finto:
            self.finto.ferma()
        if self.lidar:
            self.lidar.chiudi()
        self.lidar = self.finto = None

    def stato(self) -> dict:
        s = self.lidar.stato() if self.lidar else None
        return dict(avviato=self.lidar is not None, prova=self.finto is not None, collegato=bool(s and s.collegato), messaggio=s.messaggio if s else "", punti_al_secondo=s.punti_al_secondo if s else 0,
                    inclinazione=None if s is None or s.inclinazione is None else round(s.inclinazione, 1), fermo=s.fermo if s else True, ripresa=self.ripresa)  # fmt: skip

    def riprendi(self, progetto, rotazione: int, secondi: float):
        with self.blocco:
            if self.lidar is None:
                raise ErroreRilievo("Collega prima lo scanner.")
            if self.ripresa["attiva"]:
                raise ErroreRilievo("C'è già una ripresa in corso.")
            if self.finto:
                self.finto.angolo = rotazione
            self.ripresa, self._basta = dict(attiva=True, quota=0.0, punti=0, errore="", rotazione=rotazione), False
        threading.Thread(target=self._riprendi, args=(progetto, rotazione, secondi), daemon=True).start()

    def _riprendi(self, progetto, rotazione, secondi):
        try:
            if self.finto:
                import time

                time.sleep(2.0)  # lo scanner simulato prepara la nuova posizione
            s = self.lidar.riprendi(secondi, f"Posizione {ROTAZIONI.index(rotazione) + 1} ({rotazione}°)", lambda q, n: self.ripresa.update(quota=q, punti=n), lambda: self._basta)
            if not self._basta:
                progetto.aggiungi_scansione(s, "scanner simulato" if self.finto else "Unitree L2", float(rotazione))
            self.ripresa.update(attiva=False, quota=1.0)
        except ErroreRilievo as e:
            self.ripresa.update(attiva=False, errore=str(e))
        except Exception as e:
            self.ripresa.update(attiva=False, errore=f"Ripresa interrotta: {type(e).__name__}: {e}")


def crea_app(radice: Path | None = None) -> Flask:
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 4 << 30
    archivio, scanner = Archivio(radice), Scanner()
    app.archivio, app.scanner = archivio, scanner
    imp.carica_personali()

    @app.before_request
    def solo_da_qui():
        """Le altre pagine aperte nel browser non devono poter comandare il programma."""
        if request.host.split(":")[0] not in ("127.0.0.1", "localhost"):
            abort(403)
        if request.method not in ("GET", "HEAD") and request.headers.get("X-Rilievo") != "1":
            abort(403)

    @app.errorhandler(ErroreRilievo)
    def errore(e):
        return jsonify(errore=str(e)), 400

    @app.errorhandler(Exception)
    def imprevisto(e):
        if isinstance(e, HTTPException):
            return jsonify(errore=e.description), e.code
        logging.getLogger("rilievo3d").exception("errore")
        return jsonify(errore=f"Errore imprevisto: {type(e).__name__}: {e}"), 500

    @app.get("/")
    def pagina():
        return send_file(WEB / "index.html")

    @app.get("/web/<path:nome>")
    def statico(nome):
        p = (WEB / nome).resolve()
        if WEB.resolve() not in p.parents or not p.is_file() or "src" in p.relative_to(WEB.resolve()).parts:
            abort(404)
        return send_file(p, mimetype={".js": "text/javascript", ".css": "text/css"}.get(p.suffix), max_age=0)

    @app.get("/api/info")
    def info():
        return jsonify(versione=__version__, cartella=str(archivio.radice), formati=list(FORMATI), superfici=SUPERFICI, materiali={k: dict(nome=v[0], colore="#%02x%02x%02x" % tuple(v[1])) for k, v in catalogo.MATERIALI.items()})

    # --- Catalogo ---
    @app.get("/api/catalogo")
    def elenco_catalogo():
        return jsonify([dict(id=m.id, nome=m.nome, famiglia=m.famiglia, ambiente=m.ambiente, l=round(m.l[1] * 1000), p=round(m.p[1] * 1000), h=round((m.z1 - m.z0) * 1000), personale=bool(m.file)) for m in catalogo.MODELLI.values() if m.id not in ("vano",)])

    @app.get("/api/catalogo/<id>/miniatura")
    def miniatura(id):
        if id not in catalogo.MODELLI:
            abort(404)
        p = WEB / "miniature" / f"{id}.webp" if not catalogo.MODELLI[id].file else imp.cartella() / f"{id}.webp"
        if not p.exists():
            try:
                from .catalogo.miniature import disegna

                p.write_bytes(disegna(catalogo.MODELLI[id]))
            except (ImportError, OSError):
                abort(404)
        return send_file(p, max_age=3600)

    @app.post("/api/catalogo")
    def importa_modello():
        f = request.files.get("file")
        if not f or not f.filename:
            raise ErroreRilievo("Scegli un file 3D.")
        q = request.form
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / Path(f.filename).name
            f.save(p)
            m = imp.importa(p, q.get("nome"), q.get("famiglia") or "Personali", unita=q.get("unita") or None, su=q.get("su") or None, giro=int(q.get("giro") or 0), z0=float(q.get("z0") or 0) / 1000, parete=q.get("parete", "1") == "1", fisso=q.get("fisso") == "1")
        return jsonify(id=m.id, nome=m.nome, l=round(m.l[1] * 1000), p=round(m.p[1] * 1000), h=round((m.z1 - m.z0) * 1000))

    @app.delete("/api/catalogo/<id>")
    def togli_modello(id):
        imp.elimina(id)
        (imp.cartella() / f"{Path(id).name}.webp").unlink(missing_ok=True)
        return jsonify(ok=True)

    # --- Scanner ---
    @app.get("/api/scanner")
    def stato_scanner():
        return jsonify(scanner.stato())

    @app.post("/api/scanner")
    def collega():
        d = request.get_json(silent=True) or {}
        if d.get("azione") == "scollega":
            scanner.scollega()
        else:
            scanner.collega(int(d["prova"]) if d.get("prova") is not None else None)
        return jsonify(scanner.stato())

    # --- Progetti ---
    @app.get("/api/progetti")
    def progetti():
        return jsonify(archivio.elenco())

    @app.post("/api/progetti")
    def nuovo():
        return jsonify(id=archivio.crea((request.get_json(silent=True) or {}).get("nome", "")).id)

    @app.delete("/api/progetti/<id>")
    def elimina(id):
        archivio.elimina(id)
        return jsonify(ok=True)

    @app.get("/api/progetti/<id>")
    def progetto(id):
        p = archivio.apri(id)
        return jsonify(id=id, **{k: p.dati.get(k) for k in ("nome", "creato", "elaborato", "scansioni", "unione", "disegno", "durata")}, lavoro=p.lavoro, cartella=str(p.cartella))

    @app.patch("/api/progetti/<id>")
    def opzioni(id):
        p, d = archivio.apri(id), request.get_json()
        if d.get("nome"):
            p.dati["nome"] = str(d["nome"])[:80]
        if d.get("unione") in ("automatica", "allineate"):
            p.dati["unione"] = d["unione"]
        if isinstance(d.get("disegno"), dict):
            quote = [min(max(float(q), 50), 6000) for q in d["disegno"].get("quote", [1100])][:4]
            p.dati["disegno"] = dict(quote=quote or [1100], muri=min(max(float(d["disegno"].get("muri", 120)), 20), 1000))
        p.salva()
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/scansioni")
    def carica_scansioni(id):
        p, fatti = archivio.apri(id), 0
        for f in request.files.getlist("file"):
            with tempfile.TemporaryDirectory() as d:
                q = Path(d) / Path(f.filename).name
                f.save(q)
                for s in carica(q, request.form.get("asse", "z"), request.form.get("unita", "auto")):
                    p.aggiungi_scansione(s, Path(f.filename).name)
                    fatti += 1
        if not fatti:
            raise ErroreRilievo("Nessuna scansione nel file.")
        return jsonify(aggiunte=fatti)

    @app.delete("/api/progetti/<id>/scansioni/<file>")
    def togli_scansione(id, file):
        archivio.apri(id).togli_scansione(file)
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/riprendi")
    def riprendi(id):
        d = request.get_json()
        rotazione = int(d.get("rotazione", 0))
        if rotazione not in ROTAZIONI:
            raise ErroreRilievo("Posizione non valida.")
        scanner.riprendi(archivio.apri(id), rotazione, min(max(float(d.get("secondi", 60)), 5), 600))
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/elabora")
    def elabora(id):
        archivio.apri(id).elabora()
        return jsonify(ok=True)

    @app.get("/api/progetti/<id>/rilievo")
    def rilievo(id):
        return jsonify(archivio.apri(id).riassunto())

    @app.get("/api/progetti/<id>/scena.json")
    def scena(id):
        return jsonify(archivio.apri(id).scena()[0])

    @app.get("/api/progetti/<id>/scena.bin")
    def scena_bin(id):
        return Response(archivio.apri(id).scena()[1], mimetype="application/octet-stream")

    @app.get("/api/progetti/<id>/punti.bin")
    def punti(id):
        return Response(archivio.apri(id).punti(), mimetype="application/octet-stream")

    @app.get("/api/progetti/<id>/viste")
    def viste(id):
        return jsonify([n for n, _ in archivio.apri(id).viste()])

    @app.get("/api/progetti/<id>/viste/<int:n>.svg")
    def vista(id, n):
        v = archivio.apri(id).viste()
        if n >= len(v):
            abort(404)
        return Response(v[n][1], mimetype="image/svg+xml")

    @app.post("/api/progetti/<id>/elementi")
    def aggiungi(id):
        return jsonify(codice=archivio.apri(id).aggiungi(request.get_json()))

    @app.patch("/api/progetti/<id>/elementi/<codice>")
    def cambia(id, codice):
        archivio.apri(id).cambia(codice, request.get_json())
        return jsonify(ok=True)

    @app.delete("/api/progetti/<id>/elementi/<codice>")
    def elimina_elemento(id, codice):
        archivio.apri(id).elimina(codice)
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/finiture")
    def finiture(id):
        archivio.apri(id).finiture(request.get_json())
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/laser")
    def laser(id):
        return jsonify(archivio.apri(id).laser(request.get_json()))

    @app.post("/api/progetti/<id>/annulla")
    def annulla(id):
        archivio.apri(id).annulla()
        return jsonify(ok=True)

    @app.post("/api/progetti/<id>/esporta")
    def esporta(id):
        return jsonify(archivio.apri(id).esporta(set(request.get_json().get("che", []))))

    @app.get("/api/progetti/<id>/disegni/<nome>")
    def disegno(id, nome):
        d = (archivio.apri(id).cartella / "disegni").resolve()
        p = (d / nome).resolve()
        if p.parent != d or not p.is_file():
            abort(404)
        return send_file(p, as_attachment=True)

    @app.post("/api/progetti/<id>/immagini")
    def immagine(id):
        from datetime import datetime

        d = archivio.apri(id).cartella / "immagini"
        d.mkdir(exist_ok=True)
        p = d / f"render_{datetime.now():%Y%m%d_%H%M%S}.png"
        dati = request.get_data()
        if not dati.startswith(b"\x89PNG"):
            raise ErroreRilievo("Immagine non valida.")
        p.write_bytes(dati)
        return jsonify(percorso=str(p))

    return app


def _occupata(porta: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", porta), 0.3):
            return True
    except OSError:
        return False


def _finestra(indirizzo: str, servizio, app) -> None:
    """Chiusa la finestra si chiude anche il programma, dopo aver finito l'eventuale elaborazione in corso."""
    from .finestra import apri

    inizio, processo = time.monotonic(), apri(indirizzo)
    if processo is None:
        print(f"Si apre nel browser, all'indirizzo di questo computer: {indirizzo}", flush=True)
        webbrowser.open(indirizzo)
        return
    processo.wait()
    if time.monotonic() - inizio < 5:  # la finestra è passata a un altro processo: non sappiamo quando si chiude
        return
    while app.archivio.al_lavoro():
        time.sleep(1)
    servizio.shutdown()


def avvia(porta=8350, apri=True, radice: Path | None = None) -> None:
    logging.getLogger("werkzeug").setLevel(logging.WARNING)
    app = crea_app(radice)
    for p in range(porta, porta + 20):
        if _occupata(p):  # Windows lascerebbe aprire due volte la stessa porta
            continue
        try:
            s = make_server("127.0.0.1", p, app, threaded=True)
            break
        except (OSError, SystemExit):
            continue
    else:
        raise ErroreRilievo("Nessuna porta libera: riavvia il computer e riprova.")
    indirizzo = f"http://127.0.0.1:{p}"
    print("Rilievo3D è aperto. Lavora solo su questo computer: Internet non serve.\nPer uscire chiudi la finestra del programma, poi questa.", flush=True)
    if apri:
        threading.Thread(target=_finestra, args=(indirizzo, s, app), daemon=True).start()
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app.scanner.scollega()
