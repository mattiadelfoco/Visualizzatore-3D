"""Un progetto è una cartella: scansioni, rilievo, letture del metro laser, disegni esportati."""

from __future__ import annotations

import csv
import json
import re
import shutil
import threading
import time
import unicodedata
from copy import deepcopy
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import numpy as np

from . import catalogo
from .catalogo.forme import separa
from .modello import Elemento, ErroreRilievo, Rilievo, Scansione

RADICE = Path.home() / "Rilievo3D" / "progetti"
MASSIMO_PUNTI_VISTA = 160_000


def _nome_cartella(nome: str) -> str:
    t = unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")[:50] or "progetto"


class Progetto:
    def __init__(self, cartella: Path):
        self.cartella = cartella
        self.blocco = threading.RLock()
        self.dati = json.loads((cartella / "progetto.json").read_text(encoding="utf-8"))
        self.lavoro = dict(attivo=False, percento=0, testo="", errore="")
        self.esito = None
        self.passato: list[Rilievo] = []
        self.versione = 0
        self._viste: dict = {}

    # --- Dati -----------------------------------------------------------------------------------
    @property
    def id(self) -> str:
        return self.cartella.name

    def salva(self) -> None:
        (self.cartella / "progetto.json").write_text(json.dumps(self.dati, ensure_ascii=False, indent=1), encoding="utf-8")

    @property
    def rilievo(self) -> Rilievo | None:
        if self.esito is None and (self.cartella / "rilievo.json").exists():
            from .rilievo import Esito, carica_json

            self.esito = Esito(carica_json(self.cartella / "rilievo.json"), None, None, [])
        return None if self.esito is None else self.esito.rilievo

    def pretendi(self) -> Rilievo:
        r = self.rilievo
        if r is None:
            raise ErroreRilievo("Il rilievo non è ancora stato elaborato.")
        return r

    def imposta(self, r: Rilievo, ricorda=True) -> None:
        """Mette da parte la versione precedente (per Annulla) e salva la nuova."""
        from .rilievo import salva_json

        if ricorda and self.rilievo is not None:
            self.passato = [*self.passato[-30:], deepcopy(replace(self.rilievo, oggetti=[]))]
        oggetti = r.oggetti or (self.rilievo.oggetti if self.rilievo else [])
        self.esito.rilievo = replace(r, oggetti=oggetti)
        self.esito.curve = {}
        self.versione += 1
        salva_json(self.esito.rilievo, self.cartella / "rilievo.json")

    def annulla(self) -> None:
        if self.passato:
            self.imposta(self.passato.pop(), ricorda=False)

    # --- Scansioni --------------------------------------------------------------------------------
    def aggiungi_scansione(self, s: Scansione, sorgente: str, rotazione: float | None = None) -> None:
        from .lettura import salva_npz

        d = self.cartella / "scansioni"
        d.mkdir(exist_ok=True)
        with self.blocco:
            if rotazione is not None:  # rifare una ripresa sostituisce quella di prima
                for x in [x for x in self.dati["scansioni"] if x.get("rotazione") == rotazione]:
                    self.togli_scansione(x["file"])
            n = 1 + max([int(x["file"].split("_")[1].split(".")[0]) for x in self.dati["scansioni"]] or [0])
            file = f"ripresa_{n:02d}.npz"
            salva_npz(d / file, s)
            self.dati["scansioni"].append(dict(file=file, nome=s.nome, punti=len(s.punti), rotazione=rotazione, sorgente=sorgente))
            self.salva()

    def togli_scansione(self, file: str) -> None:
        with self.blocco:
            if any(x["file"] == file for x in self.dati["scansioni"]):
                (self.cartella / "scansioni" / file).unlink(missing_ok=True)
                self.dati["scansioni"] = [x for x in self.dati["scansioni"] if x["file"] != file]
                self.salva()

    def elabora(self) -> None:
        """Avvia il calcolo in sottofondo."""
        with self.blocco:
            if self.lavoro["attivo"]:
                return
            if not self.dati["scansioni"]:
                raise ErroreRilievo("Aggiungi almeno una scansione.")
            self.lavoro = dict(attivo=True, percento=0, testo="Leggo le scansioni", errore="")
        threading.Thread(target=self._elabora, daemon=True).start()

    def _elabora(self) -> None:
        from .lettura import carica
        from .rilievo import Opzioni, elabora, salva_json

        try:
            inizio = time.time()
            elenco = sorted(self.dati["scansioni"], key=lambda x: (x.get("rotazione") is None, x.get("rotazione") or 0, x["file"]))
            scansioni = [s for x in elenco for s in carica(self.cartella / "scansioni" / x["file"])]
            girate = [x.get("rotazione") for x in elenco]
            if all(g is not None for g in girate) and len(girate) > 1:
                opz = Opzioni("automatico", girate)
            elif len(scansioni) > 1 and self.dati.get("unione") == "automatica":
                opz = Opzioni("automatico")
            else:
                opz = Opzioni()

            def avanza(p, testo):
                self.lavoro.update(percento=int(p), testo=testo)

            e = elabora(scansioni, opz, avanza)
            avanza(99, "Confronto il modello con la scansione")
            self.esito, self.passato = e, []
            e.rilievo.finiture = self.dati.get("finiture", {})
            salva_json(e.rilievo, self.cartella / "rilievo.json")
            salva_json(e.rilievo, self.cartella / "rilievo_scansione.json")
            self._salva_punti(e)
            e.scansioni, e.visibilita = [], None  # quello che serve è salvato: si libera la memoria
            self.versione += 1
            self.dati.update(elaborato=datetime.now().isoformat(timespec="minutes"), laser={}, durata=round(time.time() - inizio))
            self.salva()
            self.lavoro.update(attivo=False, percento=100, testo="Rilievo pronto")
        except ErroreRilievo as x:
            self.lavoro.update(attivo=False, errore=str(x))
        except Exception as x:  # l'interfaccia deve sempre dire che cosa è successo
            import traceback

            (self.cartella / "errore.txt").write_text(traceback.format_exc(), encoding="utf-8")
            self.lavoro.update(attivo=False, errore=f"Errore imprevisto: {type(x).__name__}: {x}. I dettagli sono in {self.cartella / 'errore.txt'}")

    def _salva_punti(self, e) -> None:
        from shapely import contains_xy
        from shapely.geometry import Polygon

        p = np.vstack([s.punti for s in e.scansioni])
        p = p[contains_xy(Polygon(e.rilievo.contorno).buffer(0.15), p[:, 0], p[:, 1]) & (p[:, 2] > -0.05) & (p[:, 2] < e.rilievo.altezza + 0.05)]
        if len(p) > MASSIMO_PUNTI_VISTA:
            p = p[np.random.default_rng(0).choice(len(p), MASSIMO_PUNTI_VISTA, replace=False)]
        np.save(self.cartella / "punti.npy", p.astype(np.float32))

    # --- Per l'interfaccia ----------------------------------------------------------------------------
    def punti(self) -> bytes:
        """Punti misurati e loro distanza dal modello in millimetri: float32, prima le posizioni e poi gli scarti."""
        r, file = self.pretendi(), self.cartella / "punti.npy"
        if not file.exists():
            return b""
        p = np.load(file)
        if self._viste.get("punti", (None,))[0] != self.versione:
            self._viste["punti"] = (self.versione, scarti(r, p))
        return p.astype("<f4").tobytes() + self._viste["punti"][1].astype("<f4").tobytes()

    def riassunto(self) -> dict:
        from .verifica import misure_di_verifica

        r = self.pretendi()
        laser = self.dati.get("laser", {})
        el = []
        for x in r.elementi:
            m = catalogo.modello(x.modello)
            w = r.parete(x.parete)
            sinistra = destra = None
            if w is not None:  # guardando la parete, la sinistra è verso la fine del suo tratto
                u = float((np.array([x.x, x.y]) - w.a) @ w.direzione)
                sinistra, destra = round((w.lunghezza - u - x.l / 2) * 1000), round((u - x.l / 2) * 1000)
            el.append(dict(
                codice=x.codice, nome=x.nome, modello=x.modello, famiglia=m.famiglia, serramento=m.ambiente == "serramenti", parete=x.parete,
                l=round(x.l * 1000), p=round(x.p * 1000), z0=round(x.z0 * 1000), z1=round(x.z1 * 1000), x=round(x.x * 1000), y=round(x.y * 1000), rotazione=round(x.rotazione, 1),
                sinistra=sinistra, destra=destra, escluso=x.escluso, stimate=x.stimate, nominali=x.nominali, aggiunto=x.origine is None,
                incertezza={k: round(v * 1000, 1) for k, v in x.incertezza.items()}, opzioni={k: v for k, v in x.opzioni.items() if k in m.opzioni},
                scelte={k: list(v) for k, v in m.opzioni.items()}, finiture=parti_finiture(x),
            ))  # fmt: skip
        return dict(
            versione=self.versione, area=round(r.area, 2), altezza=round(r.altezza * 1000), perimetro=round(r.perimetro * 1000), volume=round(r.volume, 2), rumore=round(r.rumore * 1000, 1),
            avvisi=r.avvisi, annullabile=bool(self.passato), elementi=el, finiture=_finiture(r),
            pareti=[dict(codice=w.codice, lunghezza=round(w.lunghezza * 1000), vista=round(w.copertura * 100)) for w in r.pareti],
            misure=[dict(codice=m.codice, descrizione=m.descrizione, valore=round(m.valore * 1000), genere=m.genere, letta=laser.get(m.codice)) for m in misure_di_verifica(r)],
            aggancio=self.dati.get("aggancio"),
        )  # fmt: skip

    def scena(self) -> tuple[dict, bytes]:
        from .scena3d import per_browser

        with self.blocco:
            if self._viste.get("scena", (None,))[0] != self.versione:
                self._viste["scena"] = (self.versione, per_browser(self.pretendi()))
            return self._viste["scena"][1]

    def _opzioni_disegno(self):
        from .disegno import OpzioniDisegno

        d = self.dati.get("disegno", {})
        return OpzioniDisegno(quote_pianta=[q / 1000 for q in d.get("quote", [1100])], spessore_muri=d.get("muri", 120) / 1000, titolo=self.dati["nome"])

    def viste(self) -> list[tuple[str, str]]:
        """(nome, SVG) di pianta, sezioni e schede."""
        from .disegno import viste_singole
        from .foglio import svg

        with self.blocco:
            chiave = (self.versione, json.dumps(self.dati.get("disegno", {}), sort_keys=True))
            if self._viste.get("svg", (None,))[0] != chiave:
                self.pretendi()
                self._viste["svg"] = (chiave, [(n, svg(d)) for n, d in viste_singole(self.esito, self._opzioni_disegno())])
            return self._viste["svg"][1]

    # --- Correzioni ----------------------------------------------------------------------------------
    def _elemento(self, r: Rilievo, codice: str) -> tuple[int, Elemento]:
        for i, x in enumerate(r.elementi):
            if x.codice == codice:
                return i, x
        raise ErroreRilievo("Elemento non trovato.")

    def cambia(self, codice: str, d: dict) -> None:
        with self.blocco:
            r = self.pretendi()
            i, x = self._elemento(r, codice)
            y = replace(x, opzioni=dict(x.opzioni), finiture=dict(x.finiture), incertezza=dict(x.incertezza), nominali=list(x.nominali), stimate=list(x.stimate))
            if "modello" in d and d["modello"] != x.modello:
                m = catalogo.modello(str(d["modello"]))
                y.modello, y.nome, y.opzioni, y.finiture = m.id, m.nome, {}, {}
            m = catalogo.modello(y.modello)
            for k in ("l", "p", "z0", "z1"):
                if d.get(k) is not None:
                    v = _numero(d[k], k)
                    setattr(y, k, v)
                    y.incertezza.pop(k, None)  # misura messa a mano: vale così
                    y.nominali, y.stimate = [n for n in y.nominali if n != k], [n for n in y.stimate if n != k]
            if y.z1 - y.z0 < 0.002 or min(y.l, y.p) < 0.0005 and m.id != "vano":
                raise ErroreRilievo("Con queste misure l'elemento non ha spessore: controlla i valori.")
            w = r.parete(y.parete)
            if d.get("sinistra") is not None and w is not None:
                u = w.lunghezza - float(d["sinistra"]) / 1000 - y.l / 2
                attuale = float((np.array([y.x, y.y]) - w.a) @ w.direzione)
                y.x, y.y = (float(v) for v in np.array([y.x, y.y]) + w.direzione * (u - attuale))
            for k in ("x", "y"):
                if d.get(k) is not None:
                    setattr(y, k, float(d[k]) / 1000)
            if d.get("rotazione") is not None:
                y.rotazione = float(d["rotazione"]) % 360
            if d.get("nome"):
                y.nome = str(d["nome"])[:60]
            for k, v in (d.get("opzioni") or {}).items():
                if k in m.opzioni:
                    y.opzioni[k] = next((s for s in m.opzioni[k] if str(s) == str(v)), m.opzioni[k][0])
            for k, v in (d.get("finiture") or {}).items():
                if v in catalogo.MATERIALI:
                    y.finiture[str(k)] = v
            if "escluso" in d:
                y.escluso = bool(d["escluso"])
            elementi = list(r.elementi)
            elementi[i] = y
            self.imposta(replace(r, elementi=elementi))

    def aggiungi(self, d: dict) -> str:
        with self.blocco:
            r = self.pretendi()
            if d.get("modello") not in catalogo.MODELLI:
                raise ErroreRilievo("Modello non trovato nel catalogo.")
            m = catalogo.modello(d["modello"])
            w = r.parete(d.get("parete")) or max(r.pareti, key=lambda q: q.lunghezza)
            n = 1 + max([int(re.sub(r"\D", "", x.codice) or 0) for x in r.elementi] or [0])
            alto = m.z1 - m.z0
            z0 = min(m.z0, max(r.altezza - alto, 0))
            if m.parete:
                p = np.array(w.a) + w.direzione * w.lunghezza / 2
                rot = float(np.degrees(np.arctan2(*w.direzione[::-1])))
            else:
                from shapely.geometry import Polygon

                c, rot = np.array(Polygon(r.contorno).representative_point().coords[0]), 0.0
                p = c - np.array([0, m.p[1] / 2])
            x = Elemento(f"E{n}", m.id, m.nome, m.l[1], m.p[1], z0, z0 + alto, float(p[0]), float(p[1]), rot, w.codice if m.parete else None)
            self.imposta(replace(r, elementi=[*r.elementi, x]))
            return x.codice

    def elimina(self, codice: str) -> None:
        with self.blocco:
            r = self.pretendi()
            i, _ = self._elemento(r, codice)
            self.imposta(replace(r, elementi=[x for j, x in enumerate(r.elementi) if j != i]))

    def finiture(self, d: dict) -> None:
        from .scena3d import SUPERFICI

        with self.blocco:
            r = self.pretendi()
            f = dict(r.finiture)
            for k, v in d.items():
                if k in SUPERFICI and v in SUPERFICI[k]:
                    f[k] = v
                elif k == "altezza_rivestimento":
                    f[k] = min(max(float(v) / 1000, 0.0), r.altezza)
            self.dati["finiture"] = f
            self.salva()
            self.imposta(replace(r, finiture=f))

    def laser(self, lette: dict) -> dict:
        """Letture del metro laser in millimetri: la stanza si corregge di conseguenza."""
        from .verifica import aggancia, misure_di_verifica

        with self.blocco:
            r = self.pretendi()
            prima = {m.codice: m.valore for m in misure_di_verifica(r)}
            buone = {}
            for k, v in lette.items():
                if v in (None, "") or k not in prima:
                    continue
                v = _numero(v, k) * 1000
                if abs(v / 1000 - prima[k]) > max(0.12, prima[k] * 0.05):
                    raise ErroreRilievo(f"{k}: hai letto {v:.0f} mm ma lo scanner misura {prima[k] * 1000:.0f} mm. Rimisura: la differenza è troppo grande per correggerla da sola.")
                buone[k] = v
            if not buone:
                raise ErroreRilievo("Scrivi almeno una misura.")
            a = aggancia(r, buone)
            d = dict(comune=round(a.comune * 1000, 1), scarti={k: round(v * 1000, 1) for k, v in a.scarti.items()}, sospette=a.sospette,
                     prima={k: round((prima[k] - v / 1000) * 1000, 1) for k, v in buone.items()}, incertezza={k: round(v * 1000, 1) for k, v in a.incertezza.items()})  # fmt: skip
            self.dati["laser"], self.dati["aggancio"] = {k: round(v, 1) for k, v in buone.items()}, d
            self.salva()
            self.imposta(a.rilievo)
            return d

    # --- Esportazione -----------------------------------------------------------------------------------
    def esporta(self, che: set[str]) -> list[dict]:
        """che: dwg2d, dwg3d, dxf, glb, csv. Restituisce i file creati."""
        from .disegno import salva_dxf, tabelle, tavola_2d
        from .dwg import converti
        from .modello3d import modello_3d

        r = self.pretendi()
        d = self.cartella / "disegni"
        d.mkdir(exist_ok=True)
        base, fatti, note = _nome_cartella(self.dati["nome"]), [], []

        def tieni(p: Path, che_cosa):
            fatti.append(dict(file=p.name, descrizione=che_cosa, dimensione=p.stat().st_size, percorso=str(p)))

        for chiave, fai, nome, cosa in (("dwg2d", lambda: tavola_2d(self.esito, self._opzioni_disegno()), f"{base}_pianta_sezioni", "Pianta, sezioni e abaco quotati"),
                                        ("dwg3d", lambda: modello_3d(self.esito, self._opzioni_disegno().spessore_muri), f"{base}_3d", "Modello 3D")):  # fmt: skip
            if chiave not in che:
                continue
            self.lavoro.update(testo=f"Preparo: {cosa.lower()}")
            dxf = d / f"{nome}.dxf"
            with self.blocco:
                salva_dxf(fai(), dxf)
            try:
                converti(dxf, d / f"{nome}.dwg")
                tieni(d / f"{nome}.dwg", f"{cosa} (DWG)")
                if "dxf" in che:
                    tieni(dxf, f"{cosa} (DXF)")
                else:
                    dxf.unlink()
            except ErroreRilievo as x:
                note.append(str(x))
                tieni(dxf, f"{cosa} (DXF)")
        if "glb" in che:
            (d / f"{base}.glb").write_bytes(glb(r))
            tieni(d / f"{base}.glb", "Modello 3D con materiali per altri programmi (GLB)")
        if "csv" in che:
            with open(d / f"{base}_misure.csv", "w", newline="", encoding="utf-8-sig") as f:
                w = csv.writer(f, delimiter=";")
                for titolo, _, righe in tabelle(r, self.dati["nome"]):
                    w.writerow([titolo])
                    w.writerows(righe)
                    w.writerow([])
            tieni(d / f"{base}_misure.csv", "Tabella delle misure (Excel)")
        return [*fatti, *(dict(nota=n) for n in dict.fromkeys(note))]


def _numero(v, che) -> float:
    try:
        n = float(str(v).replace(",", ".")) / 1000
    except ValueError:
        raise ErroreRilievo(f"«{v}» non è un numero: scrivi la misura in millimetri.") from None
    if not np.isfinite(n) or not 0 <= n < 60:
        raise ErroreRilievo(f"{v} mm è fuori misura.")
    return n


def _finiture(r: Rilievo) -> dict:
    from .scena3d import finiture

    f = finiture(r)
    return {**f, "altezza_rivestimento": round(float(f["altezza_rivestimento"] or 0) * 1000)}


def parti_finiture(x: Elemento) -> list[dict]:
    """Parti dell'elemento di cui si può scegliere il materiale."""
    m = catalogo.modello(x.modello)
    parti = dict.fromkeys(p.parte for p in catalogo.geometria(x.modello, x.l, x.p, x.z0, x.z1, x.opzioni, 0.3))
    return [dict(parte=p, attuale=catalogo.materiale(m, p, x.finiture), scelte=list(catalogo.SCELTE[p])) for p in parti if p in catalogo.SCELTE]


def scarti(r: Rilievo, p: np.ndarray) -> np.ndarray:
    """Distanza in millimetri fra ogni punto e la superficie del modello."""
    from scipy.spatial import cKDTree

    from .scena3d import scena

    campioni, normali_ = [], []
    rng = np.random.default_rng(0)
    for c in scena(r, qualita=0.6):
        for q, _ in c["pezzi"]:
            if q.parte == "sezione_muri" or not len(q.f):
                continue
            v = q.v if c["base"] is None else c["base"].nel_mondo(q.v)
            a, b, d = (v[q.f[:, i]] for i in range(3))
            n = np.cross(b - a, d - a)
            area = np.linalg.norm(n, axis=1) / 2
            ok = area > 1e-12
            a, b, d, n, area = a[ok], b[ok], d[ok], n[ok] / (2 * area[ok, None]), area[ok]
            k = np.repeat(np.arange(len(area)), rng.poisson(area / 1.2e-4).clip(1, 200_000))
            s, t = rng.random((2, len(k), 1))
            giu = s + t > 1
            s, t = np.where(giu, 1 - s, s), np.where(giu, 1 - t, t)
            campioni.append(a[k] + (b[k] - a[k]) * s + (d[k] - a[k]) * t)
            normali_.append(n[k])
    c, n = np.vstack(campioni), np.vstack(normali_)
    dist, k = cKDTree(c).query(p, workers=-1)
    piano = np.abs(np.einsum("ij,ij->i", p - c[k], n[k]))
    return np.where(dist < 0.03, piano, dist) * 1000


def glb(r: Rilievo) -> bytes:
    """La scena in formato GLB, con y verso l'alto e un nodo per elemento."""
    import trimesh

    from .scena3d import scena

    s = trimesh.Scene()
    su = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)
    materiali = {}
    for c in scena(r, qualita=0.7):
        for i, (q, mat) in enumerate(c["pezzi"]):
            if not len(q.f):
                continue
            v, n, f, _ = separa(q.v, q.f, q.piega)
            if c["base"] is not None:
                a = np.radians(c["base"].rotazione)
                gira = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
                v, n = c["base"].nel_mondo(v), n @ gira.T
            if mat not in materiali:
                rgb = catalogo.MATERIALI.get(mat, ("", (225, 222, 216)))[1]
                lucido = mat in ("cromo", "specchio", "acciaio", "alluminio", "cromo_satinato", "ottone")
                vetro = mat in ("vetro", "vetro_satinato")
                lineare = [((x / 255 + 0.055) / 1.055) ** 2.4 if x > 10 else x / 3294 for x in rgb]
                materiali[mat] = trimesh.visual.material.PBRMaterial(name=mat, baseColorFactor=[*lineare, 0.25 if vetro else 1.0], metallicFactor=1.0 if lucido else 0.0, roughnessFactor=0.1 if lucido or vetro else 0.45, alphaMode="BLEND" if vetro else "OPAQUE")  # fmt: skip
            m = trimesh.Trimesh(v @ su.T, f, vertex_normals=n @ su.T, process=False)
            m.visual = trimesh.visual.TextureVisuals(material=materiali[mat])
            nome = c["codice"] if c["base"] is None or c["tipo"] == "guscio" else f"{c['codice']} {c['base'].nome}"
            s.add_geometry(m, node_name=f"{nome} {i}", geom_name=f"{nome} {i}")
    return s.export(file_type="glb")


# --- Archivio ---------------------------------------------------------------------------------------------


class Archivio:
    def __init__(self, radice: Path | None = None):
        self.radice = Path(radice or RADICE)
        self.radice.mkdir(parents=True, exist_ok=True)
        self.aperti: dict[str, Progetto] = {}
        self.blocco = threading.Lock()

    def al_lavoro(self) -> bool:
        return any(p.lavoro["attivo"] for p in list(self.aperti.values()))

    def elenco(self) -> list[dict]:
        fuori = []
        for f in self.radice.glob("*/progetto.json"):
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
                fuori.append(dict(id=f.parent.name, nome=d["nome"], creato=d["creato"], elaborato=d.get("elaborato"), scansioni=len(d["scansioni"])))
            except (OSError, ValueError, KeyError):
                continue
        return sorted(fuori, key=lambda x: x.get("elaborato") or x["creato"], reverse=True)

    def crea(self, nome: str) -> Progetto:
        nome = (nome or "").strip()[:80] or f"Rilievo del {datetime.now():%d-%m-%Y}"
        with self.blocco:
            base, k = _nome_cartella(nome), 2
            d = self.radice / base
            while d.exists():
                d, k = self.radice / f"{base}-{k}", k + 1
            d.mkdir()
            (d / "progetto.json").write_text(json.dumps(dict(nome=nome, creato=datetime.now().isoformat(timespec="minutes"), scansioni=[]), ensure_ascii=False), encoding="utf-8")
        return self.apri(d.name)

    def apri(self, id: str) -> Progetto:
        if not re.fullmatch(r"[a-z0-9-]{1,60}", id) or not (self.radice / id / "progetto.json").exists():
            raise ErroreRilievo("Progetto non trovato.")
        with self.blocco:
            if id not in self.aperti:
                self.aperti[id] = Progetto(self.radice / id)
            return self.aperti[id]

    def elimina(self, id: str) -> None:
        p = self.apri(id)
        if p.lavoro["attivo"]:
            raise ErroreRilievo("Il progetto è in elaborazione: aspetta che finisca.")
        shutil.rmtree(p.cartella)
        self.aperti.pop(id, None)


