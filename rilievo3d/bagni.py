"""Bagni virtuali con misure e sanitari realistici, per collaudare il rilievo.

Ogni bagno è generato da un numero (seme): stesso numero, stesso bagno.
Le misure vere sono restituite insieme alla scena, in metri.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from shapely.geometry import Point, Polygon, box
from shapely.ops import nearest_points, unary_union

from . import sanitari as S
from .simulatore import Scena


@dataclass
class Bagno:
    scena: Scena
    contorno: list[tuple[float, float]]
    altezza: float
    scanner: tuple[float, float, float]
    oggetti: list[dict] = field(default_factory=list)  # nome, cx, cy, l, p, z0, z1, piano (quota del piano), corpo (sporgenza senza maniglie)
    aperture: list[dict] = field(default_factory=list)  # tipo, parete, u0, u1, z0, z1
    fuori_squadra: float = 0.0
    altre_posizioni: list[tuple[float, float, float]] = field(default_factory=list)


def _mm(rng, a, b, passo=5):
    """Misura casuale fra a e b millimetri, in metri."""
    return float(rng.integers(a // passo, b // passo + 1) * passo) / 1000


def genera_bagno(seme: int) -> Bagno:
    """Prova più disposizioni finché i pezzi stanno nella stanza senza toccarsi."""
    rng = np.random.default_rng(1000 + seme)
    for _ in range(200):
        b = _tenta(rng)
        if b is not None:
            return b
    raise RuntimeError(f"bagno {seme} non generato")


def _tenta(rng) -> Bagno | None:
    lx, ly, h = _mm(rng, 1700, 3200), _mm(rng, 2000, 3800), _mm(rng, 2400, 3000)
    storta = float(rng.uniform(-0.03, 0.03)) if rng.random() < 0.2 else 0.0
    contorno = [(0, 0), (lx, 0), (lx, ly), (0, ly)]
    cavedio = None
    if rng.random() < 0.35:  # pilastro o cavedio nell'angolo in alto a destra
        a, b = _mm(rng, 250, 500), _mm(rng, 250, 600)
        cavedio = (a, b)
        contorno = [(0, 0), (lx, 0), (lx, ly - b), (lx - a, ly - b), (lx - a, ly), (0, ly)]
    if storta:
        contorno[-1] = (0, ly + storta)
        if cavedio:
            contorno[-2] = (contorno[-2][0], ly + storta * (1 - (lx - cavedio[0]) / lx) if lx else ly)
        else:
            contorno[2] = (lx, ly)
    stanza = Polygon(contorno)
    sc = Scena()
    oggetti, occupato = [], []
    alto_sx = contorno[-1][1]

    def posa(nome, lato, y, pezzi, distacco=0.0, piano=None, corpo=None, spazio=None, materiale="lucido", tipo=None):
        """Appoggia un oggetto alla parete sinistra (0) o destra (1), centrato in y."""
        lo, hi = S.ingombro(pezzi)
        l, p = hi[0] - lo[0], hi[1] + distacco
        c0, c1 = (lo[0], hi[0]) if lato == 1 else (-hi[0], -lo[0])
        a, b = y + c0, y + c1
        r = box(0, a, p, b) if lato == 0 else box(lx - p, a, lx, b)
        if not stanza.buffer(1e-3).covers(r) or any(r.distance(o) < 0.08 for o in occupato):
            return False
        occupato.append(r if spazio is None else r.union(spazio))
        if lato == 0:
            sc.appoggia(pezzi, (0, alto_sx), (0, -1), alto_sx - y, materiale, nome, distacco)
        else:
            sc.appoggia(pezzi, (lx, 0), (0, 1), y, materiale, nome, distacco)
        c = r.centroid
        oggetti.append(dict(nome=nome, cx=c.x, cy=c.y, l=float(l), p=float(p), z0=float(lo[2]), z1=float(hi[2]), piano=piano, corpo=corpo, parete=lato, tipo=tipo))
        return True

    def cerca(nome, lati, crea, prove=14, **altro):
        for lato in lati:
            for _ in range(prove):
                if posa(nome, int(lato), _mm(rng, 250, max(260, int((ly - 0.25) * 1000))), crea, **altro):
                    return True
        return False

    lucida = "lucido" if rng.random() < 0.7 else "opaco"
    porta_l = _mm(rng, 700, 900)
    pu = _mm(rng, 80, max(85, int((lx - porta_l) * 1000) - 80))
    if pu + porta_l > lx - 0.05:
        return None
    porta_h, porta_p = _mm(rng, 2050, 2150), _mm(rng, 60, 110)
    aperture = [(0, pu, pu + porta_l, 0.0, porta_h, porta_p, "porta")]
    occupato.append(box(pu, 0, pu + porta_l, 0.5))
    vere = [dict(tipo="porta", parete=0, u0=pu, u1=pu + porta_l, z0=0.0, z1=porta_h)]
    i_fondo = len(contorno) - 2  # parete opposta alla porta
    a_fondo, b_fondo = np.array(contorno[i_fondo]), np.array(contorno[i_fondo + 1])
    largo_fondo = float(np.hypot(*(b_fondo - a_fondo)))
    if rng.random() < 0.65:
        fl = _mm(rng, 500, 1000)
        if fl < largo_fondo - 0.3:
            fu = _mm(rng, 120, int((largo_fondo - fl) * 1000) - 120)
            z0, z1, prof = _mm(rng, 950, 1250), _mm(rng, 1950, 2250), _mm(rng, 120, 280)
            aperture.append((i_fondo, fu, fu + fl, z0, z1, prof, "vetro"))
            vere.append(dict(tipo="finestra", parete=i_fondo, u0=fu, u1=fu + fl, z0=z0, z1=z1))
            sc.appoggia(S.infisso(fl, z0, z1, 0.055 - prof), a_fondo, (b_fondo - a_fondo) / largo_fondo, fu + fl / 2, nome="Infisso")
    sc.stanza(contorno, h, aperture, lucida)
    # Porta: cornice (se c'è posto ai lati) e maniglia.
    if pu > 0.075 and pu + porta_l < lx - 0.075:
        sc.appoggia(S.coprifilo(porta_l, porta_h), (0, 0), (1, 0), pu + porta_l / 2, nome="Coprifilo")
    verso = 1 if rng.random() < 0.5 else -1
    sc.appoggia(S.maniglia(verso=verso), (0, 0), (1, 0), pu + porta_l / 2 - verso * (porta_l / 2 - 0.06), nome="Maniglia", distacco=-porta_p)

    # Doccia o vasca sul fondo, contro la parete sinistra.
    margine = abs(storta) + 0.002 if storta else 0.0
    if rng.random() < 0.6:
        l, p, alto = _mm(rng, 700, 1000, 50), _mm(rng, 700, 900, 50), _mm(rng, 30, 60)
        y = alto_sx - margine - l / 2
        if not posa("Piatto doccia", 0, y, S.piatto_doccia(l, p, alto)):
            return None
        inizio = y - l / 2
        # Lastra di vetro con profilo a muro e profilo libero; colonna sulla parete.
        sc.rettangolo((0.0, inizio, alto), (p, 0, 0), (0, 0, 1.95), "vetro", "Lastra di vetro")
        sc.scatola(p - 0.0125, inizio, 0.025, 0.025, alto, alto + 1.95, nome="Profilo")
        if h > 2.2:
            sc.appoggia(S.colonna_doccia(), (0, alto_sx), (0, -1), alto_sx - y, "lucido", "Colonna doccia")
    else:
        l, p, alto = _mm(rng, 1500, 1700, 100), _mm(rng, 700, 750, 50), _mm(rng, 540, 600)
        if not posa("Vasca", 0, alto_sx - margine - l / 2, S.vasca(l, p, alto)):
            return None

    # Lavabo su mobile sospeso (catino incassato o ciotola) oppure in ceramica con semicolonna.
    l, p, z1 = _mm(rng, 600, 1200, 50), _mm(rng, 450, 520, 10), _mm(rng, 800, 880)
    genere = rng.choice(["integrato", "ciotola", "ceramica"], p=[0.45, 0.30, 0.25])
    if genere == "ceramica":
        l, z0 = _mm(rng, 550, 650, 10), None
        pezzi = S.lavabo_sospeso(l, p, z1)
    else:
        z0 = _mm(rng, 280, 400)
        pezzi, _ = S.mobile_lavabo(l, p, z0, z1, genere)
    fatto = False
    for _ in range(16):
        y = _mm(rng, int(l * 500) + 30, max(int(l * 500) + 40, int((ly - l / 2) * 1000)))
        if posa("Lavabo", 1, y, pezzi, piano=z1, corpo=None if genere == "ceramica" else p,
                tipo={"integrato": "mobile_lavabo", "ciotola": "mobile_ciotola", "ceramica": "lavabo"}[str(genere)]):  # fmt: skip
            fatto = True
            break
    if not fatto:
        return None
    if rng.random() < 0.85:
        sl, s0, s1 = min(l, _mm(rng, 500, 1200, 50)), max(_mm(rng, 1000, 1150), z1 + 0.28), _mm(rng, 1750, 2000)
        sp = _mm(rng, 5, 25)
        x = lx - sp
        for o, u, v in (((x, y - sl / 2, s0), (sp, 0, 0), (0, sl, 0)), ((x, y - sl / 2, s1), (sp, 0, 0), (0, sl, 0)),
                        ((x, y - sl / 2, s0), (sp, 0, 0), (0, 0, s1 - s0)), ((x, y + sl / 2, s0), (sp, 0, 0), (0, 0, s1 - s0))):  # fmt: skip
            sc.rettangolo(o, u, v, "opaco", "Specchio")
        sc.rettangolo((x, y - sl / 2, s0), (0, sl, 0), (0, 0, s1 - s0), "specchio", "Specchio")
        vere.append(dict(tipo="specchio", parete=1, u0=y - sl / 2, u1=y + sl / 2, z0=s0, z1=s1))

    # WC e bidet, sospesi o a terra.
    sospesi = bool(rng.random() < 0.6)
    tipo_wc = rng.choice(["chiuso", "aperto"], p=[0.65, 0.35])
    cassetta = bool(not sospesi and rng.random() < 0.5)
    l, p, z1 = _mm(rng, 345, 380), _mm(rng, 500, 560), _mm(rng, 400, 440)
    z0 = _mm(rng, 80, 120) if sospesi else 0.0
    p += 0.12 if cassetta else 0
    if not cerca("WC", rng.permutation(2), S.wc(l, p, z0, z1, sospesi, tipo_wc, cassetta), materiale="lucido", piano=z1 + (0.350 if cassetta else 0),
                 tipo="wc_sospeso" if sospesi else "wc_monoblocco" if cassetta else "wc_terra"):  # fmt: skip
        return None
    if not cassetta and h > 1.3:  # piastra di scarico sopra il vaso
        o = oggetti[-1]
        if tipo_wc == "chiuso":
            dove = ((0, alto_sx), (0, -1), alto_sx - o["cy"]) if o["parete"] == 0 else ((lx, 0), (0, 1), o["cy"])
            sc.appoggia(S.placca(0.245, 0.165, 1.0), *dove, nome="Placca")
    if rng.random() < 0.75:
        lati, l, p, z1 = rng.permutation(2), _mm(rng, 345, 380), _mm(rng, 500, 560), _mm(rng, 385, 420)
        cerca("Bidet", lati, S.bidet(l, p, z0, z1, sospesi), piano=z1, tipo="bidet_sospeso" if sospesi else "bidet_terra")

    if rng.random() < 0.5:  # termoarredo a tubi orizzontali
        l, alto, base = _mm(rng, 450, 600, 50), _mm(rng, 1100, 1700, 100), _mm(rng, 350, 600)
        alto = min(alto, h - 0.35 - base)
        cerca("Termoarredo", (0, 1), S.termoarredo(l, base, base + alto, _mm(rng, 50, 90)), materiale="opaco")
    if rng.random() < 0.35:
        cerca("Lavatrice", rng.permutation(2), S.lavatrice(0.60, _mm(rng, 450, 600, 50), 0.85), materiale="opaco")
    if rng.random() < 0.3 and not storta:  # trave lungo la parete di fondo
        p, a = _mm(rng, 200, 400), _mm(rng, 150, 300)
        largo = lx - (cavedio[0] if cavedio else 0)
        finestra = [v for v in vere if v["tipo"] == "finestra"]
        if (not finestra or finestra[0]["z1"] < h - a - 0.03) and h - a > 2.2:
            sc.scatola(largo / 2, ly - p / 2, largo, p, h - a, h, nome="Trave")
            oggetti.append(dict(nome="Trave", cx=largo / 2, cy=ly - p / 2, l=largo, p=p, z0=h - a, z1=h, piano=None, parete=i_fondo))

    # Lo scanner va il più vicino possibile al centro, lontano dagli arredi.
    ostacoli = unary_union([o.buffer(0.18) for o in occupato[1:]])
    spazio = stanza.buffer(-0.3).difference(ostacoli)
    if spazio.is_empty or spazio.area < 0.05:
        return None
    c = nearest_points(spazio, stanza.centroid)[0]
    scanner = (float(c.x), float(c.y), float(rng.uniform(1.35, 1.65)))
    # Seconda e terza posizione, per chi vuole vedere anche i lati nascosti.
    zone = np.array([q for q in np.stack(np.meshgrid(np.arange(0.3, lx, 0.1), np.arange(0.3, ly, 0.1)), -1).reshape(-1, 2) if spazio.covers(Point(q))])
    altre = []
    for _ in range(2):
        if len(zone):
            lontano = np.min([np.hypot(*(zone - q[:2]).T) for q in [scanner, *altre]], axis=0)
            altre.append((*(float(v) for v in zone[int(np.argmax(lontano))]), float(rng.uniform(1.3, 1.6))))
    return Bagno(sc, contorno, h, scanner, oggetti, vere, storta, altre)
