"""Il foglio da disegno: livelli, testi, quote e curve in un documento DXF. Unità: millimetri."""

from __future__ import annotations

import ezdxf
import numpy as np
from ezdxf.enums import TextEntityAlignment as Al
from scipy.spatial import cKDTree
from shapely.geometry import LineString

from .linee import Curva
from .modello import Rilievo

LAYER = {  # nome: (colore ACI, spessore in centesimi di mm, tipo linea)
    "MURI": (7, 50, "CONTINUOUS"),
    "MURI_RIEMPIMENTO": (254, 9, "CONTINUOUS"),
    "MURI_PROIEZIONE": (8, 18, "CONTINUOUS"),
    "PORTE_FINESTRE": (4, 25, "CONTINUOUS"),
    "SPECCHI_VETRI": (140, 13, "CONTINUOUS"),
    "OGGETTI_SEZIONE": (5, 40, "CONTINUOUS"),
    "OGGETTI": (7, 25, "CONTINUOUS"),
    "OGGETTI_SPIGOLI": (8, 13, "CONTINUOUS"),
    "OGGETTI_DEDOTTI": (30, 13, "DASHED"),
    "OGGETTI_SOPRA": (8, 13, "DASHED"),
    "CAMPITURE": (8, 9, "CONTINUOUS"),
    "QUOTE": (1, 13, "CONTINUOUS"),
    "QUOTE_OGGETTI": (30, 13, "CONTINUOUS"),
    "VERIFICA_LASER": (6, 13, "DASHDOT"),
    "LINEE_SEZIONE": (5, 25, "DASHDOT"),
    "CODICI": (5, 18, "CONTINUOUS"),
    "TESTI": (7, 18, "CONTINUOUS"),
    "TABELLE": (7, 13, "CONTINUOUS"),
    "PUNTI_RILIEVO": (252, 9, "CONTINUOUS"),
}


def nuovo_documento(livelli=LAYER):
    doc = ezdxf.new("R2000", setup=["linetypes"])
    doc.units = 4  # millimetri
    doc.header["$MEASUREMENT"] = 1
    doc.header["$DIMSTYLE"] = "Standard"  # quello predefinito di ezdxf (ISO-25) qui non esiste e bloccherebbe la conversione
    doc.header["$LTSCALE"] = 10
    doc.header["$PDSIZE"] = 0
    doc.header["$LWDISPLAY"] = 1
    doc.styles.new("RILIEVO", dxfattribs={"font": "arial.ttf"})
    for nome, (colore, spessore, tipo) in livelli.items():
        doc.layers.add(nome, color=colore, lineweight=spessore, linetype=tipo)
    return doc


def nome_blocco(testo: str) -> str:
    testo = testo.replace(" ", "_").upper()
    for c in '<>/\\":;?*|,=`':
        testo = testo.replace(c, "_")
    return testo


class Posti:
    """Dove c'è già qualcosa: serve a mettere numeri e codici dove si leggono."""

    def __init__(self):
        self.caselle: list[tuple] = []
        self.punti: list[np.ndarray] = []
        self._albero = None

    def disegnato(self, q):
        if len(q):
            self.punti.append(np.asarray(q, float)[:, :2])
            self._albero = None

    def occupa(self, x0, y0, x1, y1):
        self.caselle.append((x0, y0, x1, y1))

    def costo(self, x0, y0, x1, y1) -> float:
        c = 0.0
        for a0, b0, a1, b1 in self.caselle:
            l, h = min(x1, a1) - max(x0, a0), min(y1, b1) - max(y0, b0)
            if l > 0 and h > 0:
                c += 60 + 200 * l * h / max((x1 - x0) * (y1 - y0), 1e-9)
        if self.punti:
            if self._albero is None:
                self._tutti = np.vstack(self.punti)
                self._albero = cKDTree(self._tutti)
            k = self._albero.query_ball_point(((x0 + x1) / 2, (y0 + y1) / 2), np.hypot(x1 - x0, y1 - y0) / 2)
            q = self._tutti[k]
            c += 0.35 * float(((q[:, 0] > x0) & (q[:, 0] < x1) & (q[:, 1] > y0) & (q[:, 1] < y1)).sum())
        return c


class Foglio:
    """Disegna in millimetri a partire da coordinate in metri, con uno spostamento."""

    def __init__(self, doc, r: Rilievo | None = None, origine=(0.0, 0.0), testo: float | None = None, spazio=None):
        self.doc, self.msp = doc, doc.modelspace() if spazio is None else spazio  # un blocco vuoto vale False
        self.ox, self.oy = origine
        if testo is None:
            lato = max(np.ptp(np.array(r.contorno), axis=0).max(), r.altezza)
            testo = float(np.clip(lato * 15, 40, 100))  # altezza dei testi di quota, mm
        self.ht = testo
        self.posti = Posti()
        self.stile = f"RILIEVO_{round(self.ht)}"
        if self.stile not in doc.dimstyles:
            doc.dimstyles.new(self.stile, dxfattribs=dict(
                dimtxt=self.ht, dimasz=self.ht * 0.45, dimexe=self.ht * 0.4, dimexo=self.ht * 0.5, dimgap=self.ht * 0.28, dimdec=0, dimtad=1,
                dimtih=0, dimtoh=0, dimzin=8, dimblk="ARCHTICK", dimlfac=1, dimtxsty="RILIEVO", dimclrd=256, dimclre=256, dimclrt=256, dimtix=1,
            ))  # fmt: skip

    @property
    def s(self) -> float:
        """Altezza dei testi, in metri: l'unità di misura dell'impaginazione."""
        return self.ht / 1000

    def spostato(self, dx=0.0, dy=0.0, testo=None) -> "Foglio":
        return Foglio(self.doc, None, (self.ox + dx * 1000, self.oy + dy * 1000), testo or self.ht, self.msp)

    def p(self, q):
        return float(self.ox + q[0] * 1000), float(self.oy + q[1] * 1000)

    def linea(self, a, b, layer):
        if np.hypot(a[0] - b[0], a[1] - b[1]) > 5e-4:
            self.msp.add_line(self.p(a), self.p(b), {"layer": layer})

    def curva(self, c: Curva, layer=None):
        """Polilinea con archi veri, non spezzettati."""
        layer = layer or {"spigolo": "OGGETTI_SPIGOLI", "dedotta": "OGGETTI_DEDOTTI", "sezione": "OGGETTI_SEZIONE"}.get(c.tipo, "OGGETTI")
        v = c.vertici
        self.posti.disegnato(c.punti(0.01))
        if c.chiusa and len(v) == 2 and abs(v[0, 2]) == abs(v[1, 2]) == 1:
            centro = (v[0, :2] + v[1, :2]) / 2
            self.msp.add_circle(self.p(centro), float(np.hypot(*(v[1, :2] - v[0, :2]))) * 500, {"layer": layer})
            return
        if len(v) == 2 and not c.chiusa and v[0, 2] == 0:
            self.msp.add_line(self.p(v[0]), self.p(v[1]), {"layer": layer})
            return
        self.msp.add_lwpolyline([(*self.p(x), float(x[2])) for x in v], format="xyb", close=c.chiusa, dxfattribs={"layer": layer})

    def arco(self, centro, raggio, a0, a1, layer):
        self.msp.add_arc(self.p(centro), raggio * 1000, a0, a1, dxfattribs={"layer": layer})

    def cerchio(self, centro, raggio, layer):
        self.msp.add_circle(self.p(centro), raggio * 1000, {"layer": layer})

    def raggio(self, centro, r, angolo, layer="QUOTE_OGGETTI"):
        """Quota del raggio, con il numero fuori dalla sagoma."""
        a = np.radians(angolo)
        fuori = np.array(centro) + np.array([np.cos(a), np.sin(a)]) * (r + 2.4 * self.s)
        self.msp.add_radius_dim(self.p(centro), radius=r * 1000, angle=angolo, location=self.p(fuori), dimstyle=self.stile,
                                override={"dimtih": 1, "dimtoh": 1, "dimblk": "", "dimtad": 0, **_colori(layer)}, dxfattribs={"layer": layer}).render()  # fmt: skip

    def poli(self, punti, layer, chiusa=True):
        self.msp.add_lwpolyline([self.p(q) for q in punti], close=chiusa, dxfattribs={"layer": layer})

    def tagliato(self, g, layer="OGGETTI_SEZIONE"):
        """Area tagliata: campitura e contorno con archi veri."""
        from .proiezione import compatta

        for x in getattr(g, "geoms", [g]):
            if x.geom_type != "Polygon" or x.area < 2e-6:
                continue
            self.campitura(x)
            for anello in (x.exterior, *x.interiors):
                c = compatta(np.asarray(anello.coords)[:-1], True)
                if c is not None:
                    self.curva(c, layer)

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
            if x.geom_type != "Polygon" or x.area < 1e-6:
                continue
            h = self.msp.add_hatch(color=256, dxfattribs={"layer": layer})
            if motivo == "SOLID":
                h.set_solid_fill(color=256)
            else:
                h.set_pattern_fill(motivo, scale=scala or self.ht * 0.25)
            for i, anello in enumerate((x.exterior, *x.interiors)):
                h.paths.add_polyline_path([self.p(q) for q in anello.coords[:-1]], is_closed=True, flags=1 if i == 0 else 16)

    def testo(self, t, q, h=1.0, al=Al.MIDDLE_CENTER, layer="TESTI", rot=0.0):
        self.msp.add_text(t, height=self.ht * h, rotation=rot, dxfattribs={"layer": layer, "style": "RILIEVO"}).set_placement(self.p(q), align=al)

    # --- Quote ---

    def _casella_quota(self, a, b, dist, numero):
        """Riquadro del numero di una quota."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        d = b - a
        lung = np.hypot(*d)
        n = np.array([-d[1], d[0]]) / lung
        su = n if (n[1] > 1e-9 or (abs(n[1]) <= 1e-9 and n[0] < 0)) else -n
        m = (a + b) / 2 + n * dist + su * 0.78 * self.s
        largo = 0.68 * self.s * len(numero)
        k = np.abs(d / lung)
        lx, ly = (k[0] * largo + k[1] * self.s) / 2 + 0.2 * self.s, (k[1] * largo + k[0] * self.s) / 2 + 0.2 * self.s
        return m[0] - lx, m[1] - ly, m[0] + lx, m[1] + ly

    def quota(self, a, b, dist, layer="QUOTE", incerta=False, sfalsa=0.0):
        """Quota allineata; dist in metri, positiva a sinistra di a->b. sfalsa: numero spostato in fuori, in altezze di testo."""
        lung = float(np.hypot(a[0] - b[0], a[1] - b[1]))
        if lung < 0.004:
            return
        ang = np.degrees(np.arctan2(b[1] - a[1], b[0] - a[0]))
        if ang > 91 or ang <= -89:  # testo sempre leggibile da sotto o da destra
            a, b, dist = b, a, -dist
        numero = f"{'~' if incerta else ''}{lung * 1000:.0f}"
        dim = self.msp.add_aligned_dim(self.p(a), self.p(b), distance=dist * 1000, dimstyle=self.stile, text="~<>" if incerta else "<>",
                                       override=_colori(layer), dxfattribs={"layer": layer})  # fmt: skip
        if sfalsa:
            a_, b_ = np.asarray(a, float), np.asarray(b, float)
            n = np.array([-(b_ - a_)[1], (b_ - a_)[0]]) / lung
            q = (a_ + b_) / 2 + n * (dist + (sfalsa + 0.78) * self.s)
            dim.set_location(self.p(q))
            self.posti.occupa(q[0] - 0.34 * self.s * len(numero), q[1] - 0.5 * self.s, q[0] + 0.34 * self.s * len(numero), q[1] + 0.5 * self.s)
        else:
            self.posti.occupa(*self._casella_quota(a, b, dist, numero))
        q0, q1 = (np.asarray(x, float) + np.array([-(b[1] - a[1]), b[0] - a[0]]) / lung * dist for x in (a, b))
        self.posti.disegnato(q0 + (q1 - q0) * np.linspace(0, 1, max(2, int(lung / 0.03)))[:, None])
        dim.render()

    def catena(self, tacche, punto, dist, layer="QUOTE", incerte=()):
        """Quote in fila; punto(u) dà la posizione. I tratti troppo stretti hanno il numero sfalsato."""
        prima = False
        for i, (u0, u1) in enumerate(zip(tacche, tacche[1:])):
            stretto = (u1 - u0) < 0.72 * self.s * len(f"{(u1 - u0) * 1000:.0f}")
            verso = 1.25 if not prima else 2.4
            self.quota(punto(u0), punto(u1), dist, layer, i in incerte, sfalsa=verso if stretto else 0.0)
            prima = stretto and not prima

    def quota_dove_c_e_posto(self, a, b, distanze, layer="QUOTE_OGGETTI", incerta=False):
        """Fra più posizioni sceglie quella in cui il numero si legge meglio; le prime sono preferite."""
        if np.hypot(a[0] - b[0], a[1] - b[1]) < 0.004:
            return
        numero = f"{'~' if incerta else ''}{np.hypot(a[0] - b[0], a[1] - b[1]) * 1000:.0f}"
        costi = [self.posti.costo(*self._casella_quota(a, b, d, numero)) + 1.5 * i for i, d in enumerate(distanze)]
        self.quota(a, b, distanze[int(np.argmin(costi))], layer, incerta)

    def codice(self, t, posti, h=0.8):
        """Codice in un cerchietto, nel posto più libero fra quelli proposti."""
        r = 0.62 * h * self.s * max(len(t), 2) * 0.72 + 0.12 * self.s
        costi = [self.posti.costo(q[0] - r, q[1] - r, q[0] + r, q[1] + r) + 1.2 * i for i, q in enumerate(posti)]
        q = posti[int(np.argmin(costi))]
        self.cerchio(q, r, "CODICI")
        self.testo(t, q, h, layer="CODICI")
        self.posti.occupa(q[0] - r, q[1] - r, q[0] + r, q[1] + r)
        return q


def _colori(layer):
    c = LAYER[layer][0]
    return {"dimclrd": c, "dimclre": c, "dimclrt": c}


def blocco(f: Foglio, nome: str, base, rotazione=0.0):
    """Un nuovo blocco inserito nel foglio: restituisce il foglio in cui disegnarlo, in coordinate proprie."""
    nome = nome_blocco(nome)
    unico, k = nome, 2
    while unico in f.doc.blocks:
        unico, k = f"{nome}_{k}", k + 1
    b = f.doc.blocks.new(unico)
    f.msp.add_blockref(unico, f.p(base), dxfattribs={"layer": "OGGETTI", "rotation": float(rotazione)})
    return Foglio(f.doc, None, (0, 0), f.ht, b)


def sposta_curva(c: Curva, origine, rotazione=0.0) -> Curva:
    """La curva nel riferimento con quell'origine e quella rotazione (gradi)."""
    a = np.radians(rotazione)
    m = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    v = c.vertici.copy()
    v[:, :2] = (v[:, :2] - origine) @ m
    return Curva(v, c.chiusa, c.tipo, c.oggetto)


def lineare(*punti) -> LineString:
    return LineString([tuple(p) for p in punti])


def svg(doc, larghezza=420, altezza=297) -> str:
    from ezdxf.addons.drawing import Frontend, RenderContext, layout
    from ezdxf.addons.drawing.config import BackgroundPolicy, Configuration, LineweightPolicy
    from ezdxf.addons.drawing.svg import SVGBackend

    fondo = SVGBackend()
    conf = Configuration(background_policy=BackgroundPolicy.WHITE, lineweight_policy=LineweightPolicy.ABSOLUTE, lineweight_scaling=1.0)
    ctx = RenderContext(doc)
    ctx.set_current_layout(doc.modelspace())
    ctx.current_layout_properties.set_colors("#ffffff")  # su carta il colore 7 è nero
    Frontend(ctx, fondo, config=conf).draw_layout(doc.modelspace(), layout_properties=ctx.current_layout_properties)
    pagina = layout.Page(0, 0, layout.Units.mm, margins=layout.Margins.all(6), max_width=larghezza, max_height=altezza)
    return fondo.get_string(pagina, settings=layout.Settings(fit_page=True))
