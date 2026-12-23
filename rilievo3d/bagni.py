"""Bagni virtuali con misure e sanitari realistici, per collaudare il rilievo.

Ogni bagno è generato da un numero (seme): stesso numero, stesso bagno.
Le misure vere sono restituite insieme alla scena, in metri.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from shapely.geometry import Polygon, box

from .simulatore import Scena


@dataclass
class Bagno:
    scena: Scena
    contorno: list[tuple[float, float]]
    altezza: float
    scanner: tuple[float, float, float]
    oggetti: list[dict] = field(default_factory=list)  # nome, cx, cy, l, p, z0, z1
    aperture: list[dict] = field(default_factory=list)  # tipo, parete, u0, u1, z0, z1
    fuori_squadra: float = 0.0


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
    # Pezzi disposti lungo due pareti: x=0 (sinistra) e x=lx (destra).
    oggetti, occupato = [], []

    def posa(nome, parete, inizio, l, p, z0, z1, distacco=0.0):
        """l lungo la parete, p sporgenza. Restituisce il centro o None."""
        x = distacco + p / 2 if parete == 0 else lx - distacco - p / 2
        y = inizio + l / 2
        r = box(x - p / 2, y - l / 2, x + p / 2, y + l / 2)
        if not stanza.buffer(1e-3).covers(r) or any(r.distance(o) < 0.10 for o in occupato):
            return None
        occupato.append(r)
        oggetti.append(dict(nome=nome, cx=x, cy=y, l=l, p=p + distacco, z0=z0, z1=z1, parete=parete))
        return x, y

    lucida = "lucido" if rng.random() < 0.7 else "opaco"
    porta_l = _mm(rng, 700, 900)
    pu = _mm(rng, 80, max(85, int((lx - porta_l) * 1000) - 80))
    if pu + porta_l > lx - 0.05:
        return None
    aperture = [(0, pu, pu + porta_l, 0.0, _mm(rng, 2050, 2150), _mm(rng, 60, 110), "porta")]
    occupato.append(box(pu, 0, pu + porta_l, 0.5))
    vere = [dict(tipo="porta", parete=0, u0=pu, u1=pu + porta_l, z0=0.0, z1=aperture[0][4])]
    i_fondo = len(contorno) - 2  # parete opposta alla porta
    largo_fondo = float(np.hypot(*np.subtract(contorno[i_fondo + 1], contorno[i_fondo])))
    if rng.random() < 0.65:
        fl = _mm(rng, 500, 1000)
        if fl < largo_fondo - 0.3:
            fu = _mm(rng, 120, int((largo_fondo - fl) * 1000) - 120)
            z0, z1 = _mm(rng, 950, 1250), _mm(rng, 1950, 2250)
            aperture.append((i_fondo, fu, fu + fl, z0, z1, _mm(rng, 120, 280), "vetro"))
            vere.append(dict(tipo="finestra", parete=i_fondo, u0=fu, u1=fu + fl, z0=z0, z1=z1))
    sc.stanza(contorno, h, aperture, lucida)

    # Doccia o vasca sul fondo.
    if rng.random() < 0.6:
        l, p = _mm(rng, 700, 1000, 50), _mm(rng, 700, 900, 50)
        alto = _mm(rng, 30, 60)
        inizio = ly - l - (abs(storta) + 0.001 if storta else 0)
        c = posa("Piatto doccia", 0, inizio, l, p, 0.0, alto)
        if c is None:
            return None
        sc.scatola(c[0], c[1], p, l, 0, alto)
        # Lastra di vetro con profilo a muro e profilo libero.
        sc.rettangolo((0.0, inizio, alto), (p, 0, 0), (0, 0, 1.95), "vetro")
        sc.scatola(p - 0.0125, inizio, 0.025, 0.025, alto, alto + 1.95)
    else:
        l, p, alto = _mm(rng, 1500, 1700, 100), _mm(rng, 700, 750, 50), _mm(rng, 540, 600)
        inizio = ly - l - (abs(storta) + 0.001 if storta else 0)
        c = posa("Vasca", 0, inizio, l, p, 0.0, alto)
        if c is None:
            return None
        b = 0.07
        sc.scatola(c[0], c[1] - l / 2 + b / 2, p, b, 0, alto)
        sc.scatola(c[0], c[1] + l / 2 - b / 2, p, b, 0, alto)
        sc.scatola(c[0] - p / 2 + b / 2, c[1], b, l, 0, alto)
        sc.scatola(c[0] + p / 2 - b / 2, c[1], b, l, 0, alto)
        sc.scatola(c[0], c[1], p - 2 * b, l - 2 * b, 0, alto - 0.42)

    # Lavabo su mobile sospeso, specchio sopra.
    l, p = _mm(rng, 600, 1200, 50), _mm(rng, 450, 520, 10)
    z0, z1 = _mm(rng, 280, 400), _mm(rng, 820, 880)
    c = None
    for _ in range(12):
        c = posa("Mobile lavabo", 1, _mm(rng, 50, max(60, int((ly - l) * 1000))), l, p, z0, z1)
        if c:
            break
    if c is None:
        return None
    sc.scatola(c[0], c[1], p, l, z0, z1)
    if rng.random() < 0.85:
        sl, s0, s1 = min(l, _mm(rng, 500, 1200, 50)), _mm(rng, 1000, 1150), _mm(rng, 1750, 2000)
        sp = _mm(rng, 5, 25)
        x = lx - sp
        sc.scatola(lx - sp / 2, c[1], sp, sl, s0, s1)  # spessore dello specchio
        sc.rettangoli = [r for r in sc.rettangoli if not (r[0][0] == r[0][0] and abs(r[0][0] - x) < 1e-9 and r[1][0] == 0 and r[2][0] == 0)]
        sc.rettangolo((x, c[1] - sl / 2, s0), (0, sl, 0), (0, 0, s1 - s0), "specchio")
        vere.append(dict(tipo="specchio", parete=1, u0=c[1] - sl / 2, u1=c[1] + sl / 2, z0=s0, z1=s1))

    # Water e bidet: corpo e fronte arrotondato; sospesi o a terra.
    sospesi = rng.random() < 0.6
    for nome in ("Water", "Bidet"):
        if nome == "Bidet" and rng.random() < 0.25:
            continue
        l, p, z1 = _mm(rng, 350, 380), _mm(rng, 500, 560), _mm(rng, 390, 430)
        z0 = _mm(rng, 80, 120) if sospesi else 0.0
        c = None
        for parete in rng.permutation(2):
            for _ in range(12):
                c = posa(nome, int(parete), _mm(rng, 150, max(160, int((ly - l) * 1000))), l, p, z0, z1)
                if c:
                    break
            if c:
                break
        if c is None:
            if nome == "Water":
                return None
            continue
        verso = 1 if oggetti[-1]["parete"] == 0 else -1
        muro = 0.0 if verso == 1 else lx
        sc.scatola(muro + verso * (p - l / 2) / 2, c[1], p - l / 2, l, z0, z1)
        sc.cilindro(muro + verso * (p - l / 2), c[1], l / 2, z0, z1)

    if rng.random() < 0.5:  # termoarredo a tubi orizzontali
        l, alto = _mm(rng, 450, 600, 50), _mm(rng, 1100, 1700, 100)
        base = _mm(rng, 350, 600)
        if base + alto > h - 0.3:
            alto = h - 0.35 - base
        spes, dist = 0.03, _mm(rng, 50, 90)
        for parete in (0, 1):
            c = None
            for _ in range(10):
                c = posa("Termoarredo", parete, _mm(rng, 50, max(60, int((ly - l) * 1000))), l, spes, base, base + alto, dist)
                if c:
                    break
            if c:
                n = int(alto / 0.06)
                for q in np.linspace(base, base + alto - 0.03, n):
                    sc.scatola(c[0], c[1], spes, l, q, q + 0.03)
                for s in (-1, 1):
                    sc.scatola(c[0], c[1] + s * (l / 2 - 0.0175), spes, 0.035, base, base + alto)
                break
    if rng.random() < 0.35:  # lavatrice
        l, p, z1 = 0.60, _mm(rng, 450, 600, 50), 0.85
        for parete in rng.permutation(2):
            c = posa("Lavatrice", int(parete), _mm(rng, 50, max(60, int((ly - l) * 1000))), l, p, 0.0, z1)
            if c:
                sc.scatola(c[0], c[1], p, l, 0, z1)
                break
    if rng.random() < 0.3 and not storta:  # trave lungo la parete di fondo
        p, a = _mm(rng, 200, 400), _mm(rng, 150, 300)
        largo = lx - (cavedio[0] if cavedio else 0)
        finestra = [v for v in vere if v["tipo"] == "finestra"]
        if not finestra or finestra[0]["z1"] < h - a - 0.03:
            sc.scatola(largo / 2, ly - p / 2, largo, p, h - a, h)
            oggetti.append(dict(nome="Trave", cx=largo / 2, cy=ly - p / 2, l=largo, p=p, z0=h - a, z1=h, parete=i_fondo))

    # Lo scanner va il più vicino possibile al centro, lontano dagli arredi.
    from shapely.ops import unary_union

    ostacoli = unary_union([o.buffer(0.18) for o in occupato[1:]])
    spazio = stanza.buffer(-0.3).difference(ostacoli)
    if spazio.is_empty or spazio.area < 0.05:
        return None
    from shapely.ops import nearest_points

    c = nearest_points(spazio, stanza.centroid)[0]
    scanner = (float(c.x), float(c.y), float(rng.uniform(1.35, 1.65)))
    return Bagno(sc, contorno, h, scanner, oggetti, vere, storta)
