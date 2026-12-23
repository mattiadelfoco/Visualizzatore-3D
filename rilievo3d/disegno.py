"""Disegni DXF: pianta, sezioni frontali, tabelle e modello 3D. Unità: millimetri."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import ezdxf
import numpy as np
from ezdxf.enums import TextEntityAlignment as Al
from ezdxf.math.triangulation import mapbox_earcut_2d
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, unary_union

from .modello import Oggetto, Prisma, Rilievo
from .verifica import misure_di_verifica

LAYER = {  # nome: (colore ACI, spessore in centesimi di mm, tipo linea)
    "MURI": (7, 50, "CONTINUOUS"),
    "MURI_PROIEZIONE": (8, 18, "CONTINUOUS"),
    "PORTE_FINESTRE": (4, 25, "CONTINUOUS"),
    "SPECCHI_VETRI": (140, 18, "CONTINUOUS"),
    "OGGETTI_SEZIONE": (3, 35, "CONTINUOUS"),
    "OGGETTI": (3, 18, "CONTINUOUS"),
    "OGGETTI_SOPRA": (3, 13, "DASHED"),
    "CAMPITURE": (8, 9, "CONTINUOUS"),
    "QUOTE": (1, 13, "CONTINUOUS"),
    "QUOTE_OGGETTI": (30, 13, "CONTINUOUS"),
    "VERIFICA_LASER": (6, 13, "DASHDOT"),
    "LINEE_SEZIONE": (5, 25, "DASHDOT"),
    "TESTI": (7, 18, "CONTINUOUS"),
    "TABELLE": (7, 13, "CONTINUOUS"),
    "PUNTI_RILIEVO": (252, 9, "CONTINUOUS"),
}


@dataclass
class OpzioniDisegno:
    quote_pianta: list[float] = field(default_factory=lambda: [1.10])  # altezze di taglio, metri
    sezione_x: float | None = None  # posizione del taglio delle sezioni C e D
    sezione_y: float | None = None  # posizione del taglio delle sezioni A e B
    spessore_muri: float = 0.0  # se noto; lo scanner vede solo la faccia interna
    titolo: str = "Rilievo"


@dataclass
class Taglio:
    """Sezione verticale: si guarda lungo `verso` dal piano per `punto`."""

    nome: str
    punto: tuple[float, float]
    verso: tuple[float, float]

    @property
    def destra(self) -> np.ndarray:
        return np.array([self.verso[1], -self.verso[0]], float)

    def proietta(self, p) -> tuple[np.ndarray, np.ndarray]:
        q = np.atleast_2d(p) - self.punto
        return q @ self.destra, q @ np.array(self.verso, float)


def tagli(r: Rilievo, o: OpzioniDisegno) -> list[Taglio]:
    poli = Polygon(r.contorno)
    c = r.stazioni[0][:2] if r.stazioni else poli.representative_point().coords[0]
    x = c[0] if o.sezione_x is None else o.sezione_x
    y = c[1] if o.sezione_y is None else o.sezione_y
    x0, y0, x1, y1 = poli.bounds
    x, y = float(np.clip(x, x0 + 0.02, x1 - 0.02)), float(np.clip(y, y0 + 0.02, y1 - 0.02))
    return [Taglio("A", (x, y), (0, 1)), Taglio("B", (x, y), (0, -1)), Taglio("C", (x, y), (1, 0)), Taglio("D", (x, y), (-1, 0))]


class Foglio:
    """Disegna in millimetri a partire da coordinate in metri, con uno spostamento."""

    def __init__(self, doc, r: Rilievo, origine=(0.0, 0.0)):
        self.doc, self.msp = doc, doc.modelspace()
        self.ox, self.oy = origine
        lato = max(np.ptp(np.array(r.contorno), axis=0).max(), r.altezza)
        self.ht = float(np.clip(lato * 17, 42, 110))  # altezza dei testi di quota, mm
        self.stile = f"RILIEVO_{round(self.ht)}"
        if self.stile not in doc.dimstyles:
            doc.dimstyles.new(self.stile, dxfattribs=dict(
                dimtxt=self.ht, dimasz=self.ht * 0.5, dimexe=self.ht * 0.4, dimexo=self.ht * 0.6, dimgap=self.ht * 0.3, dimdec=0, dimtad=1,
                dimtih=0, dimtoh=0, dimzin=8, dimblk="ARCHTICK", dimlfac=1, dimtxsty="RILIEVO", dimclrd=256, dimclre=256, dimclrt=256, dimtix=1,
            ))  # fmt: skip

    def p(self, q):
        return self.ox + q[0] * 1000, self.oy + q[1] * 1000

    def linea(self, a, b, layer):
        if np.hypot(a[0] - b[0], a[1] - b[1]) > 5e-4:
            self.msp.add_line(self.p(a), self.p(b), {"layer": layer})

    def poli(self, punti, layer, chiusa=True):
        self.msp.add_lwpolyline([self.p(q) for q in punti], close=chiusa, dxfattribs={"layer": layer})

    def geometria(self, g, layer):
        """Linee e contorni shapely come polilinee."""
        if g.is_empty:
            return
        for x in getattr(g, "geoms", [g]):
            if x.geom_type == "Polygon":
                for anello in (x.exterior, *x.interiors):
                    self.poli(list(anello.coords)[:-1], layer)
            elif x.geom_type in ("LineString", "LinearRing") and x.length > 1e-3:
                c = list(x.simplify(2e-4).coords)
                self.poli(c[:-1] if x.is_ring else c, layer, x.is_ring)

    def campitura(self, g, layer="CAMPITURE", motivo="ANSI31", scala=None):
        for x in getattr(g, "geoms", [g]):
            if x.geom_type != "Polygon" or x.area < 1e-4:
                continue
            h = self.msp.add_hatch(color=256, dxfattribs={"layer": layer})
            h.set_pattern_fill(motivo, scale=scala or self.ht * 0.25)
            for i, anello in enumerate((x.exterior, *x.interiors)):
                h.paths.add_polyline_path([self.p(q) for q in anello.coords[:-1]], is_closed=True, flags=1 if i == 0 else 16)

    def testo(self, t, q, h=1.0, al=Al.MIDDLE_CENTER, layer="TESTI", rot=0.0):
        self.msp.add_text(t, height=self.ht * h, rotation=rot, dxfattribs={"layer": layer, "style": "RILIEVO"}).set_placement(self.p(q), align=al)

    def quota(self, a, b, dist, layer="QUOTE", incerta=False):
        """Quota allineata; dist in metri, positiva a sinistra di a->b."""
        if np.hypot(a[0] - b[0], a[1] - b[1]) < 0.012:
            return
        ang = np.degrees(np.arctan2(b[1] - a[1], b[0] - a[0]))
        if ang > 91 or ang <= -89:  # testo sempre leggibile da sotto o da destra
            a, b, dist = b, a, -dist
        self.msp.add_aligned_dim(self.p(a), self.p(b), distance=dist * 1000, dimstyle=self.stile, text="~<>" if incerta else "<>", dxfattribs={"layer": layer}).render()  # fmt: skip


def nuovo_documento():
    doc = ezdxf.new("R2000", setup=["linetypes"])
    doc.units = 4  # millimetri
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LTSCALE"] = 10
    doc.header["$PDSIZE"] = 0
    doc.styles.new("RILIEVO", dxfattribs={"font": "arial.ttf"})
    for nome, (colore, spessore, tipo) in LAYER.items():
        doc.layers.add(nome, color=colore, lineweight=spessore, linetype=tipo)
    return doc


def _visibili(r: Rilievo) -> list[Oggetto]:
    return [o for o in r.oggetti if not o.escluso]


def _poligono(p: Prisma) -> Polygon:
    return Polygon(p.contorno, p.fori).buffer(0)


# --- Pianta ---------------------------------------------------------------------------------


def disegna_pianta(f: Foglio, r: Rilievo, o: OpzioniDisegno, h: float, punti=None, titolo="PIANTA"):
    stanza = Polygon(r.contorno)
    s = f.ht / 1000
    for w in r.pareti:
        a, d, fuori = np.array(w.a), w.direzione, -w.normale_interna
        tagliate = sorted((x for x in w.aperture if x.tipo != "specchio" and x.z0 < h < x.z1), key=lambda x: x.u0)
        u = 0.0
        for x in tagliate:
            f.linea(a + d * u, a + d * x.u0, "MURI")
            u = x.u1
        f.linea(a + d * u, a + d * w.lunghezza, "MURI")
        for x in w.aperture:
            q0, q1 = a + d * x.u0, a + d * x.u1
            meta = (q0 + q1) / 2
            if x.tipo == "specchio":
                n = -fuori * max(x.profondita or 0.0, 0.005)
                f.poli([q0, q1, q1 + n, q0 + n], "SPECCHI_VETRI")
                continue
            prof = fuori * (x.profondita if x.profondita else 0.10)
            if x in tagliate:
                f.linea(q0, q0 + prof, "MURI")
                f.linea(q1, q1 + prof, "MURI")
                f.linea(q0 + prof, q1 + prof, "PORTE_FINESTRE")
                if x.tipo == "finestra":
                    f.linea(q0 + prof * 0.7, q1 + prof * 0.7, "PORTE_FINESTRE")
                f.linea(q0, q1, "MURI_PROIEZIONE")
            else:
                f.poli([q0, q1, q1 + prof, q0 + prof], "OGGETTI_SOPRA")
            f.testo(x.codice, meta + prof + fuori * s * 1.1, 0.9)
    if o.spessore_muri > 0:
        muro = stanza.buffer(o.spessore_muri, join_style="mitre").difference(stanza)
        vuoti = []
        for w in r.pareti:
            for x in w.aperture:
                if x.tipo != "specchio" and x.z0 < h < x.z1:
                    q0, q1 = np.array(w.a) + w.direzione * x.u0, np.array(w.a) + w.direzione * x.u1
                    n = -w.normale_interna * (o.spessore_muri + 0.01 if x.tipo != "nicchia" else (x.profondita or 0.1))
                    vuoti.append(Polygon([q0 - n * 0.05, q1 - n * 0.05, q1 + n, q0 + n]))
        muro = muro.difference(unary_union(vuoti)) if vuoti else muro
        f.geometria(muro, "MURI")
        f.campitura(muro)

    # Oggetti: dal più alto al più basso, nascondendo ciò che sta sotto.
    pezzi = sorted(((p, x) for x in _visibili(r) for p in x.prismi), key=lambda t: -t[0].z1)
    coperto = Polygon()
    for p, x in pezzi:
        g = _poligono(p)
        if g.is_empty:
            continue
        vetro = "vetro" in x.nome.lower()
        if p.z0 >= h:
            f.geometria(g, "OGGETTI_SOPRA")
            continue
        if p.z1 > h:
            f.geometria(g, "SPECCHI_VETRI" if vetro else "OGGETTI_SEZIONE")
            if not vetro:
                f.campitura(g)
        elif p.cerchio and not coperto.intersects(g):
            cx, cy, raggio = p.cerchio
            f.msp.add_circle(f.p((cx, cy)), raggio * 1000, {"layer": "OGGETTI"})
        else:
            b = g.boundary.difference(coperto.buffer(-5e-4))
            f.geometria(linemerge(b) if b.geom_type == "MultiLineString" else b, "OGGETTI")
        if not vetro:
            coperto = coperto.union(g)
    for x in _visibili(r):
        rilievo_oggetto = x.z1 - x.z0
        if x.profondita < 0.05 and rilievo_oggetto > 0.5:
            continue
        rot = x.rotazione if abs(x.rotazione) <= 45 else x.rotazione - 90 * np.sign(x.rotazione)
        if min(x.larghezza, x.profondita) > 5 * s:
            f.testo(x.codice, np.add(x.centro, (0, s * 0.8)), 1.0, rot=rot)
            f.testo(x.nome, np.add(x.centro, (0, -s * 0.6)), 0.7, rot=rot)
        else:
            f.testo(x.codice, x.centro, 0.8, rot=rot)
        _quota_ingombro(f, x, stanza, s)

    _quote_pareti(f, r, h, s)
    for m in misure_di_verifica(r):
        if m.p0:
            f.linea(m.p0, m.p1, "VERIFICA_LASER")
            d = np.subtract(m.p1, m.p0)
            f.testo(f"{m.codice} = {m.valore * 1000:.0f}", np.array(m.p0) + d * 0.5 + np.array([-d[1], d[0]]) / np.hypot(*d) * s * 0.9,
                    0.8, layer="VERIFICA_LASER", rot=90 if abs(d[1]) > abs(d[0]) else 0)  # fmt: skip
    for x, y, _ in r.stazioni:
        f.msp.add_circle(f.p((x, y)), 40, {"layer": "LINEE_SEZIONE"})
        f.linea((x - 0.06, y), (x + 0.06, y), "LINEE_SEZIONE")
        f.linea((x, y - 0.06), (x, y + 0.06), "LINEE_SEZIONE")
    _segni_sezione(f, r, o, s)
    if punti is not None:
        _punti(f, punti[np.abs(punti[:, 2] - h) < 0.012][:, :2])
    x0, y0, x1, _ = stanza.bounds
    f.testo(titolo, ((x0 + x1) / 2, y0 - 13 * s), 2.0)
    f.testo(f"Taglio a {h * 1000:.0f} mm da terra - area {r.area:.2f} m² - perimetro {r.perimetro * 1000:.0f} mm - altezza {r.altezza * 1000:.0f} mm",
            ((x0 + x1) / 2, y0 - 15.6 * s), 1.0)  # fmt: skip


def _quota_ingombro(f: Foglio, x: Oggetto, stanza, s):
    """Larghezza e sporgenza accanto all'oggetto, dal lato libero."""
    a = np.radians(x.rotazione)
    e, n = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])
    c = np.array(x.centro)
    incerta = bool(x.incerte)
    # Lato libero: quello verso il centro della stanza.
    verso = np.array(stanza.centroid.coords[0]) - c
    for asse, altro, l, p, fuori in ((e, n, x.larghezza, x.profondita, 1.3), (n, e, x.profondita, x.larghezza, -1.0)):
        if l < 0.05:
            continue
        if fuori < 0 and p < 5 * s:  # troppo stretto per quotare all'interno
            fuori = 1.3
        lato = altro if altro @ verso >= 0 else -altro
        q0, q1 = c - asse * l / 2 + lato * p / 2, c + asse * l / 2 + lato * p / 2
        segno = 1 if np.array([-asse[1], asse[0]]) @ lato > 0 else -1
        f.quota(q0, q1, segno * fuori * s, "QUOTE_OGGETTI", incerta)


def _quote_pareti(f: Foglio, r: Rilievo, h, s):
    for w in r.pareti:
        a, d = np.array(w.a), w.direzione
        aperture = [x for x in w.aperture if x.tipo != "specchio"]
        lontano = 6.4 if aperture else 4.2
        f.quota(w.a, w.b, -lontano * s if w.lunghezza > 6 * s else -2.5 * s)
        if aperture:
            tacche = [0.0]
            for x in sorted(aperture, key=lambda x: x.u0):
                tacche += [max(x.u0, tacche[-1]), x.u1]
            tacche.append(w.lunghezza)
            for u0, u1 in zip(tacche, tacche[1:]):
                f.quota(a + d * u0, a + d * u1, -4.0 * s)
        meta = a + d * w.lunghezza / 2
        ang = np.degrees(np.arctan2(d[1], d[0]))
        if w.lunghezza > 4 * s:
            f.testo(w.codice, meta + w.normale_interna * 1.0 * s, 0.8, rot=(ang + 90) % 180 - 90)


def _segni_sezione(f: Foglio, r: Rilievo, o: OpzioniDisegno, s):
    x0, y0, x1, y1 = Polygon(r.contorno).bounds
    m = 8.6 * s
    for t in tagli(r, o):
        d, v = t.destra, np.array(t.verso, float)
        # Ogni coppia di sezioni condivide la linea: ciascuna usa un tratto di frecce.
        est = np.array([x0 - m, x1 + m]) if t.verso[0] == 0 else np.array([y0 - m, y1 + m])
        for q in est:
            c = np.array([q, t.punto[1]]) if t.verso[0] == 0 else np.array([t.punto[0], q])
            verso_dentro = np.sign(np.subtract(t.punto, c) @ d) * d
            f.linea(c, c + verso_dentro * 1.6 * s, "LINEE_SEZIONE")
            punta = c + v * 1.8 * s
            f.linea(c, punta, "LINEE_SEZIONE")
            f.poli([punta, punta - v * 0.7 * s + d * 0.3 * s, punta - v * 0.7 * s - d * 0.3 * s], "LINEE_SEZIONE")
            f.testo(t.nome, c + v * 2.6 * s, 1.2, layer="LINEE_SEZIONE")


def punti_utili(r: Rilievo, punti):
    """Punti nella stanza e nelle rientranze; fuori restano i riflessi degli specchi."""
    from shapely import contains_xy

    zona = [Polygon(r.contorno).buffer(0.02)]
    for w in r.pareti:
        for a in w.aperture:
            if a.tipo != "specchio":
                q0, q1 = (np.array(w.a) + w.direzione * u for u in (a.u0 - 0.02, a.u1 + 0.02))
                n = -w.normale_interna * ((a.profondita or 0.25) + 0.05)
                zona.append(Polygon([q0, q1, q1 + n, q0 + n]))
    return punti[contains_xy(unary_union(zona), punti[:, 0], punti[:, 1])]


def _punti(f: Foglio, q, massimo=1500):
    if len(q) == 0:
        return
    _, k = np.unique((q / 0.01).round().astype(int), axis=0, return_index=True)
    if len(k) > massimo:
        k = np.random.default_rng(0).choice(k, massimo, replace=False)
    for x in q[k]:
        f.msp.add_point(f.p(x), {"layer": "PUNTI_RILIEVO"})


# --- Sezioni frontali ----------------------------------------------------------------------


def disegna_sezione(f: Foglio, r: Rilievo, t: Taglio, punti=None):
    """Sezione verticale con in vista ciò che sta oltre il piano di taglio."""
    stanza = Polygon(r.contorno)
    s, h = f.ht / 1000, r.altezza
    lontano = np.array(t.destra) * 100
    taglio = stanza.intersection(LineString([np.array(t.punto) - lontano, np.array(t.punto) + lontano]))
    tratti = []
    for g in getattr(taglio, "geoms", [taglio]):
        if g.geom_type == "LineString" and g.length > 0.01:
            tratti.append(tuple(sorted(t.proietta(g.coords)[0])))
    tratti.sort()
    campo = unary_union([box(a, 0, b, h) for a, b in tratti])

    # Elementi in vista, dal più vicino al più lontano.
    vista = []
    for w in r.pareti:
        if w.normale_interna @ np.array(t.verso) > -0.05:
            continue
        (sa, sb), (da, db) = t.proietta([w.a, w.b])
        if max(da, db) <= 0.005:
            continue
        vista.append((max(min(da, db), 0) if min(da, db) >= 0 else (da + db) / 2, "parete", w, box(min(sa, sb), 0, max(sa, sb), h)))
    davanti = np.array(t.verso, float)
    semipiano = Polygon([np.array(t.punto) + a * t.destra + b * davanti for a, b in ((-99, 0), (99, 0), (99, 99), (-99, 99))])
    linea = LineString([np.array(t.punto) - lontano, np.array(t.punto) + lontano])
    sezionati = []
    for o in _visibili(r):
        for p in o.prismi:
            g = _poligono(p)
            sez = g.intersection(linea)
            for x in getattr(sez, "geoms", [sez]):
                if x.geom_type == "LineString" and x.length > 0.004:
                    a, b = sorted(t.proietta(x.coords)[0])
                    sezionati.append((o, box(a, p.z0, b, p.z1)))
            oltre = g.intersection(semipiano)
            for x in getattr(oltre, "geoms", [oltre]):
                if x.geom_type == "Polygon" and x.area > 1e-5:
                    ss, dd = t.proietta(x.exterior.coords)
                    vista.append((float(max(dd.min(), 0)), "oggetto", (o, p), box(ss.min(), p.z0, ss.max(), p.z1)))
    vista.sort(key=lambda v: v[0])

    coperto = unary_union([g for o, g in sezionati if "vetro" not in o.nome.lower()]) if sezionati else Polygon()
    visti: dict[str, tuple[Oggetto, list]] = {}
    for o, g in sezionati:
        visti.setdefault(o.codice, (o, []))[1].append(g)
    for _, tipo, x, g in vista:
        g = g.intersection(campo)
        if g.is_empty:
            continue
        libero = coperto.buffer(-5e-4) if not coperto.is_empty else coperto
        if tipo == "parete":
            a, _, b, _ = g.bounds
            for u in (a, b):
                f.geometria(LineString([(u, 0), (u, h)]).difference(libero), "MURI_PROIEZIONE")
            for ap in x.aperture:
                su = sorted(t.proietta([np.array(x.a) + x.direzione * u for u in (ap.u0, ap.u1)])[0])
                _apertura_frontale(f, ap, su, coperto, campo, s)
            coperto = coperto.union(g)
        else:
            o, _ = x
            vetro = "vetro" in o.nome.lower()
            b = g.boundary.difference(libero)
            f.geometria(linemerge(b) if b.geom_type == "MultiLineString" else b, "SPECCHI_VETRI" if vetro else "OGGETTI")
            resta = g.difference(coperto)
            if resta.area > 0.35 * g.area:
                visti.setdefault(o.codice, (o, []))[1].append(resta)
            if not vetro:
                coperto = coperto.union(g)

    for o, g in sezionati:
        vetro = "vetro" in o.nome.lower()
        f.geometria(g, "SPECCHI_VETRI" if vetro else "OGGETTI_SEZIONE")
        if not vetro:
            f.campitura(g)

    # Contorno tagliato: pavimento, soffitto e pareti con le eventuali aperture.
    for a, b in tratti:
        f.linea((a, 0), (b, 0), "MURI")
        f.linea((a, h), (b, h), "MURI")
        for u, segno in ((a, -1), (b, 1)):
            _parete_tagliata(f, r, t, u, segno, h)
    _quote_sezione(f, r, tratti, visti, h, s)
    if punti is not None:
        ss, dd = t.proietta(punti[:, :2])
        ok = np.abs(dd) < 0.012
        _punti(f, np.c_[ss[ok], punti[ok, 2]])
    c = (tratti[0][0] + tratti[-1][1]) / 2
    f.testo(f"SEZIONE {t.nome}-{t.nome}", (c, -9.5 * s), 2.0)


def _parete_tagliata(f: Foglio, r: Rilievo, t: Taglio, u, segno, h):
    p = np.array(t.punto) + t.destra * u
    z = 0.0
    for w in r.pareti:
        q = p - w.a
        if abs(q @ w.normale_interna) < 2e-3 and -1e-3 < q @ w.direzione < w.lunghezza + 1e-3:
            for ap in sorted(w.aperture, key=lambda x: x.z0):
                if ap.tipo == "specchio" or not ap.u0 < q @ w.direzione < ap.u1:
                    continue
                f.linea((u, z), (u, ap.z0), "MURI")
                v = u + segno * (ap.profondita or 0.10)
                f.linea((u, ap.z0), (v, ap.z0), "MURI")
                f.linea((u, ap.z1), (v, ap.z1), "MURI")
                f.linea((v, ap.z0), (v, ap.z1), "PORTE_FINESTRE")
                z = ap.z1
            break
    f.linea((u, z), (u, h), "MURI")


def _apertura_frontale(f: Foglio, ap, su, coperto, campo, s):
    g = box(su[0], ap.z0, su[1], ap.z1).intersection(campo)
    if g.is_empty:
        return
    layer = "SPECCHI_VETRI" if ap.tipo == "specchio" else "PORTE_FINESTRE"
    libero = coperto.buffer(-5e-4) if not coperto.is_empty else coperto
    b = g.boundary.difference(libero)
    f.geometria(linemerge(b) if b.geom_type == "MultiLineString" else b, layer)
    if g.difference(coperto).area < 0.3 * g.area:
        return
    a, z0, c, z1 = g.bounds
    if ap.tipo == "specchio":  # tratti obliqui: superficie riflettente
        for k in (0.35, 0.5, 0.65):
            m, l = a + (c - a) * k, min(c - a, z1 - z0) * 0.12
            f.geometria(LineString([(m - l, (z0 + z1) / 2 - l), (m + l, (z0 + z1) / 2 + l)]).difference(libero), layer)
    f.testo(f"{ap.codice} {ap.tipo}", ((a + c) / 2, z1 - 3.2 * s), 0.8)
    f.quota((a, z1), (c, z1), -1.6 * s, incerta=ap.parziale)
    f.quota((c, z0), (c, z1), 1.4 * s, incerta=ap.parziale)
    if ap.z0 > 0.05:
        f.quota((c, 0), (c, ap.z0), 1.4 * s)


def _quote_sezione(f: Foglio, r: Rilievo, tratti, visti, h, s):
    a, b = tratti[0][0], tratti[-1][1]
    f.quota((a, 0), (b, 0), -5.8 * s)
    f.quota((a, 0), (a, h), 6.0 * s)
    tacche = {a, b}
    for o, parti in visti.values():
        g = unary_union(parti)
        x0, z0, x1, z1 = g.bounds
        vetro = "vetro" in o.nome.lower()
        intero = x1 - x0 > 0.9 * min(o.larghezza, o.profondita)
        c = (x0 + x1) / 2
        if not vetro:
            tacche |= {x0, x1}
        if x1 - x0 > 3 * s and z1 - z0 > 2.2 * s:
            f.testo(o.codice, (c + 0.8 * s, (z0 + z1) / 2), 0.9)
        if intero and not vetro and o.z1 - o.z0 > 0.02:
            # Quote verticali dentro la sagoma, a sinistra del codice.
            x = x0 + min(1.8 * s, (x1 - x0) * 0.3)
            f.quota((x, o.z0), (x, o.z1), 0.0, "QUOTE_OGGETTI")
            if 0.03 < o.z0 < 1.6:
                f.quota((x, 0), (x, o.z0), 0.0, "QUOTE_OGGETTI")
    ordinate = []
    for x in sorted(tacche):
        if a - 1e-3 <= x <= b + 1e-3 and (not ordinate or x - ordinate[-1] > 0.025):
            ordinate.append(x)
    if len(ordinate) > 2:
        for x0, x1 in zip(ordinate, ordinate[1:]):
            f.quota((x0, 0), (x1, 0), -3.2 * s)


# --- Tabelle ---------------------------------------------------------------------------------


def _mm(v) -> str:
    return "" if v is None else f"{v * 1000:.0f}"


def tabelle(r: Rilievo, titolo: str) -> list[tuple[str, list[int], list[list[str]]]]:
    """(titolo, larghezze in altezze di testo, righe). La prima riga è l'intestazione."""
    generali = [["Voce", "Valore"], ["Lavoro", titolo], ["Data", date.today().strftime("%d/%m/%Y")], ["Area", f"{r.area:.3f} m²"],
                ["Perimetro", f"{_mm(r.perimetro)} mm"], ["Altezza", f"{_mm(r.altezza)} mm" + ("" if r.soffitto_rilevato else " (stimata)")],
                ["Volume", f"{r.volume:.2f} m³"], ["Rumore scanner", f"±{r.rumore * 1000:.1f} mm sul singolo punto"]]  # fmt: skip
    aperture = [["Cod.", "Tipo", "Parete", "Largh.", "Altezza", "Da terra", "Da spigolo", "Rientro"]]
    for w in r.pareti:
        for a in w.aperture:
            x = "~" if a.parziale else ""
            aperture.append([a.codice, a.tipo.capitalize(), w.codice, x + _mm(a.larghezza), x + _mm(a.altezza), _mm(a.z0), _mm(a.u0),
                             (f"+{_mm(a.profondita)}" if a.tipo == "specchio" else _mm(a.profondita)) if a.profondita else "-"])  # fmt: skip
        if w.gradino:
            aperture.append(["-", "Rivestimento", w.codice, "", "", _mm(w.gradino[0]), "", f"+{_mm(w.gradino[1])}"])
    oggetti = [["Cod.", "Nome", "Parete", "Largh.", "Sporg.", "Altezza", "Da terra", "Cima", "Note"]]
    for o in _visibili(r):
        x = "~" if o.incerte else ""
        nota = "sporgenza presunta" if "profondità" in o.incerte else "vista in parte" if o.incerte else ""
        oggetti.append([o.codice, o.nome, o.parete or "-", x + _mm(o.larghezza), x + _mm(o.profondita), _mm(o.altezza), _mm(o.z0), _mm(o.z1), nota])
    verifica = [["Cod.", "Misura da ricontrollare", "Rilievo", "Laser", "Diff."]]
    verifica += [[m.codice, m.descrizione, _mm(m.valore), "", ""] for m in misure_di_verifica(r)]
    fuori = [("DATI GENERALI", [12, 26], generali)]
    if len(aperture) > 1:
        fuori.append(("PORTE, FINESTRE, SPECCHI (mm)", [5, 11, 7, 7, 7, 8, 9, 8], aperture))
    if len(oggetti) > 1:
        fuori.append(("OGGETTI E AGGETTI (mm)", [5, 14, 7, 7, 7, 7, 8, 7, 17], oggetti))
    fuori.append(("VERIFICA CON METRO LASER (mm)", [5, 44, 8, 8, 8], verifica))
    return fuori


def disegna_tabelle(f: Foglio, r: Rilievo, titolo: str) -> None:
    s, y = f.ht / 1000, 0.0
    for nome, larghezze, righe in tabelle(r, titolo):
        f.testo(nome, (0, y - 1.2 * s), 1.4, Al.MIDDLE_LEFT, "TABELLE")
        y -= 2.6 * s
        x = np.r_[0, np.cumsum(larghezze)] * s * 0.85
        for i in range(len(righe) + 1):
            f.linea((0, y - i * 1.9 * s), (x[-1], y - i * 1.9 * s), "TABELLE")
        for v in x:
            f.linea((v, y), (v, y - len(righe) * 1.9 * s), "TABELLE")
        for i, riga in enumerate(righe):
            for v, t in zip(x, riga):
                if t:
                    f.testo(t, (v + 0.4 * s, y - (i + 0.5) * 1.9 * s), 0.85, Al.MIDDLE_LEFT, "TABELLE")
        y -= (len(righe) * 1.9 + 2.5) * s
    f.testo("~ = misura vista solo in parte dallo scanner: da verificare sul posto", (0, y), 0.85, Al.MIDDLE_LEFT, "TABELLE")


# --- Documenti ---------------------------------------------------------------------------------


def tavola_2d(r: Rilievo, o: OpzioniDisegno, punti=None):
    """Tutti i disegni 2D in un unico spazio modello, in scala 1:1."""
    doc = nuovo_documento()
    x0, y0, x1, y1 = Polygon(r.contorno).bounds
    s = Foglio(doc, r).ht
    passo_x = (x1 - x0) * 1000 + 30 * s
    for i, h in enumerate(o.quote_pianta):
        disegna_pianta(Foglio(doc, r, (i * passo_x, 0)), r, o, h, punti, "PIANTA" if len(o.quote_pianta) == 1 else f"PIANTA A {h * 1000:.0f} mm")
    x = 0.0
    base = y0 * 1000 - 32 * s - r.altezza * 1000
    for t in tagli(r, o):
        ss, _ = t.proietta(r.contorno)
        disegna_sezione(Foglio(doc, r, (x - ss.min() * 1000, base)), r, t, punti)
        x += np.ptp(ss) * 1000 + 16 * s
    disegna_tabelle(Foglio(doc, r, (max(len(o.quote_pianta) * passo_x, 0), y1 * 1000)), r, o.titolo)
    return doc


def viste_singole(r: Rilievo, o: OpzioniDisegno, punti=None):
    """(nome, documento) per l'anteprima di ogni disegno."""
    for h in o.quote_pianta:
        doc = nuovo_documento()
        disegna_pianta(Foglio(doc, r), r, o, h, punti)
        yield f"Pianta {h * 1000:.0f}", doc
    for t in tagli(r, o):
        doc = nuovo_documento()
        disegna_sezione(Foglio(doc, r), r, t, punti)
        yield f"Sezione {t.nome}", doc


def svg(doc) -> str:
    from ezdxf.addons.drawing import Frontend, RenderContext, layout
    from ezdxf.addons.drawing.config import BackgroundPolicy, Configuration, LineweightPolicy
    from ezdxf.addons.drawing.svg import SVGBackend

    fondo = SVGBackend()
    conf = Configuration(background_policy=BackgroundPolicy.WHITE, lineweight_policy=LineweightPolicy.ABSOLUTE, lineweight_scaling=1.0)
    ctx = RenderContext(doc)
    ctx.set_current_layout(doc.modelspace())
    ctx.current_layout_properties.set_colors("#ffffff")  # su carta il colore 7 è nero
    Frontend(ctx, fondo, config=conf).draw_layout(doc.modelspace(), layout_properties=ctx.current_layout_properties)
    pagina = layout.Page(0, 0, layout.Units.mm, margins=layout.Margins.all(6), max_width=420, max_height=297)
    return fondo.get_string(pagina, settings=layout.Settings(fit_page=True))


def modello_3d(r: Rilievo):
    """Pareti, pavimento e oggetti come facce 3D; ogni oggetto è un blocco."""
    doc = ezdxf.new("R2000", setup=["linetypes"])
    doc.units = 4
    doc.header["$MEASUREMENT"] = 1
    for nome, colore in (("3D_PARETI", 9), ("3D_PAVIMENTO", 8), ("3D_SOFFITTO", 254), ("3D_PORTE_FINESTRE", 4), ("3D_SPECCHI_VETRI", 140), ("3D_OGGETTI", 3)):
        doc.layers.add(nome, color=colore)
    doc.layers.get("3D_SOFFITTO").off()  # spento, per vedere l'interno
    msp = doc.modelspace()

    def faccia(spazio, vertici, layer, nascosti=0):
        v = [tuple(float(c) * 1000 for c in x) for x in vertici]
        spazio.add_3dface(v if len(v) == 4 else [*v, v[-1]], dxfattribs={"layer": layer, "invisible_edges": nascosti})

    def orizzontale(spazio, poli: Polygon, z, layer):
        bordo = {frozenset((tuple(np.round(a, 6)), tuple(np.round(b, 6)))) for an in (poli.exterior, *poli.interiors) for a, b in zip(an.coords, an.coords[1:])}
        for t in mapbox_earcut_2d(list(poli.exterior.coords)[:-1], [list(i.coords)[:-1] for i in poli.interiors]):
            v = [(p.x, p.y) for p in t]
            nasc = 0
            for i in range(3):
                if frozenset((tuple(np.round(v[i], 6)), tuple(np.round(v[(i + 1) % 3], 6)))) not in bordo:
                    nasc |= 1 << i
            nasc |= 4 if nasc & 4 else 0
            faccia(spazio, [(*q, z) for q in v], layer, nasc)

    stanza = Polygon(r.contorno)
    orizzontale(msp, stanza, 0.0, "3D_PAVIMENTO")
    orizzontale(msp, stanza, r.altezza, "3D_SOFFITTO")
    for w in r.pareti:
        a, d, fuori = np.array(w.a), w.direzione, -w.normale_interna

        def q(u, z, dentro=0.0):
            return (*(a + d * u + fuori * dentro), z)

        def rett(u0, u1, z0, z1, layer="3D_PARETI", prof=0.0):
            if u1 - u0 > 1e-3 and z1 - z0 > 1e-3:
                faccia(msp, [q(u0, z0, prof), q(u1, z0, prof), q(u1, z1, prof), q(u0, z1, prof)], layer)

        u = 0.0
        for x in sorted((x for x in w.aperture if x.tipo != "specchio"), key=lambda x: x.u0):
            if x.u0 < u:
                continue
            rett(u, x.u0, 0, r.altezza)
            rett(x.u0, x.u1, 0, x.z0)
            rett(x.u0, x.u1, x.z1, r.altezza)
            p = x.profondita or 0.10
            for f in ([q(x.u0, x.z0), q(x.u0, x.z0, p), q(x.u0, x.z1, p), q(x.u0, x.z1)], [q(x.u1, x.z0), q(x.u1, x.z0, p), q(x.u1, x.z1, p), q(x.u1, x.z1)],
                      [q(x.u0, x.z0), q(x.u1, x.z0), q(x.u1, x.z0, p), q(x.u0, x.z0, p)], [q(x.u0, x.z1), q(x.u1, x.z1), q(x.u1, x.z1, p), q(x.u0, x.z1, p)]):  # fmt: skip
                faccia(msp, f, "3D_PARETI")
            rett(x.u0, x.u1, x.z0, x.z1, "3D_PORTE_FINESTRE", p)
            u = x.u1
        rett(u, w.lunghezza, 0, r.altezza)
        for x in w.aperture:
            if x.tipo == "specchio":
                rett(x.u0, x.u1, x.z0, x.z1, "3D_SPECCHI_VETRI", -max(x.profondita or 0, 0.004))
    for o in _visibili(r):
        nome = f"{o.codice}_{o.nome}".replace(" ", "_").upper()
        for c in '<>/\\":;?*|,=`':
            nome = nome.replace(c, "_")
        blocco = doc.blocks.new(nome)
        layer = "3D_SPECCHI_VETRI" if "vetro" in o.nome.lower() else "3D_OGGETTI"
        for p in o.prismi:
            g = _poligono(p)
            for parte in getattr(g, "geoms", [g]):
                orizzontale(blocco, parte, p.z0, layer)
                orizzontale(blocco, parte, p.z1, layer)
                for an in (parte.exterior, *parte.interiors):
                    for v0, v1 in zip(an.coords, an.coords[1:]):
                        faccia(blocco, [(*v0, p.z0), (*v1, p.z0), (*v1, p.z1), (*v0, p.z1)], layer)
        msp.add_blockref(nome, (0, 0), dxfattribs={"layer": layer})
    doc.set_modelspace_vport(height=max(np.ptp(np.array(r.contorno), axis=0).max(), 3) * 1600, center=(0, 0))
    vp = doc.viewports.get("*Active")[0]
    vp.dxf.direction = (-1, -1.3, 1.2)
    vp.dxf.target = (*(np.mean(r.contorno, axis=0) * 1000), r.altezza * 400)
    vp.dxf.center = (0, 0)
    return doc


def salva_dxf(doc, percorso: Path) -> None:
    doc.saveas(percorso)
