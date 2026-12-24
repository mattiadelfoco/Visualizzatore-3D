"""Cucina e arredi per le altre stanze."""

from __future__ import annotations

import numpy as np
from shapely.geometry import Polygon

from .bagno import _frontali, miscelatore_alto, piletta
from .forme import Pezzo, a_quota, bordo, cilindro, cuscino, estruso, loft, muovi, pannello, percorso, rett, scatola, tornito, tubo


def _moduli(l, ideale=0.60):
    n = max(1, round(l / ideale))
    return n, l / n


def base_cucina(l, p, z0, z1, lavello=False, piano_cottura=False, forno=False) -> list[Pezzo]:
    """Basi da cucina con zoccolo, piano, e a scelta lavello, piano cottura e forno."""
    top, zoc = 0.040, 0.10
    f = p - 0.025
    n, w = _moduli(l)
    zt = z1 - top
    pezzi = [
        scatola("ante", -l / 2, l / 2, 0.0, f - 0.021, z0 + zoc, zt, 0.001, 0.0008),
        scatola("zoccolo", -l / 2 + 0.002, l / 2 - 0.002, 0.03, f - 0.060, z0, z0 + zoc, 0.001, 0.0008),
        scatola("gola", -l / 2 + 0.001, l / 2 - 0.001, f - 0.030, f - 0.019, zt - 0.030, zt, 0.0005, 0.0004),
    ]
    sede = {}
    if piano_cottura:
        sede["cottura"] = n - 1 if n > 1 else 0
    if lavello and n > 1:
        sede["lavello"] = max(0, n // 2 - 1) if n > 2 else 0
    for i in range(n):
        c = -l / 2 + (i + 0.5) * w
        if forno and sede.get("cottura") == i:
            pezzi += _forno(c, w, f, z0 + zoc, zt)
        else:
            file = 3 if (i % 3 == 1 and sede.get("lavello") != i) else 1
            pezzi += muovi(_frontali(w, f - 0.020, z0 + zoc, zt - 0.026, file, 1, "nessuna"), (c, 0, 0))
    if "lavello" in sede:
        c = -l / 2 + (sede["lavello"] + 0.5) * w
        lw = min(0.52, w - 0.08)
        x0, x1, y0, y1 = c - lw / 2, c + lw / 2, 0.105, min(0.505, p - 0.07)
        pezzi += _piano_forato(l, p, zt, z1, x0, x1, y0, y1)
        anelli = bordo(lambda d: rett(x0 - 0.003 + d, x1 + 0.003 - d, y0 - 0.003 + d, y1 + 0.003 - d, 0.022 - d, 7), z1 - 0.001, 0.003, 1, 2)[::-1]
        for t in np.linspace(0, 1, 6):
            d = 0.004 + 0.012 * t**4
            anelli.append(a_quota(rett(x0 + d, x1 - d, y0 + d, y1 - d, 0.022, 7), z1 - 0.004 - 0.19 * t))
        pezzi.append(loft("lavello", anelli, sotto=False, piega=60))
        pezzi += piletta(c, (y0 + y1) / 2, z1 - 0.1935, 0.045)
        pezzi += miscelatore_alto(0.058, z1, 0.32, 0.20, c)
    else:
        pezzi.append(scatola("piano", -l / 2, l / 2, 0, p, zt, z1, 0.002, 0.0015))
    if "cottura" in sede:
        pezzi += piano_induzione(-l / 2 + (sede["cottura"] + 0.5) * w, p / 2 - 0.005, z1, min(0.58, w - 0.02))
    return pezzi


def _piano_forato(l, p, z0, z1, x0, x1, y0, y1) -> list[Pezzo]:
    foro = rett(x0, x1, y0, y1, 0.022, 7)
    return [estruso("piano", Polygon(rett(-l / 2, l / 2, 0, p, 0.002, 2), [foro]), z0, z1)]


def piano_induzione(x, y, z, w=0.58) -> list[Pezzo]:
    d = 0.51 / 2
    pezzi = [scatola("vetro_nero", x - w / 2, x + w / 2, y - d, y + d, z, z + 0.005, 0.006, 0.0012)]
    for sx, sy, r in ((-0.27, 0.23, 0.090), (0.27, 0.23, 0.072), (-0.27, -0.23, 0.072), (0.27, -0.23, 0.090)):
        pezzi.append(tornito("serigrafia", [(r, 0), (r, 0.0002), (r - 0.0018, 0.0002), (r - 0.0018, 0)], (x + sx * w, y + sy * 0.49, z + 0.005), n=56, linee=(1,)))
    return pezzi


def _forno(c, w, f, z0, z1) -> list[Pezzo]:
    a, b = c - w / 2 + 0.002, c + w / 2 - 0.002
    zb = z1 - 0.595 if z1 - z0 > 0.62 else z0
    pezzi = [pannello("ante", a, b, f - 0.020, f - 0.001, z0 + 0.0015, zb - 0.003, 0, 0.001)] if zb - z0 > 0.02 else []
    pezzi += [
        pannello("acciaio", a, b, f - 0.020, f, z1 - 0.115, z1 - 0.004, 0, 0.002),
        pannello("vetro_nero", a, b, f - 0.020, f, zb, z1 - 0.119, 0, 0.002),
        pannello("oblo", a + 0.06, b - 0.06, f - 0.001, f + 0.0006, zb + 0.09, z1 - 0.21, 0.012, 0.0004),
        tubo("acciaio", percorso([(a + 0.05, f, z1 - 0.150), (a + 0.05, f + 0.042, z1 - 0.150), (b - 0.05, f + 0.042, z1 - 0.150), (b - 0.05, f, z1 - 0.150)], 0.008), 0.007, 14),
        pannello("display", c - 0.055, c + 0.055, f - 0.001, f + 0.0008, z1 - 0.082, z1 - 0.040, 0.002, 0.0004),
    ]
    return pezzi + [cilindro("manopola", (c + s * 0.17, f, z1 - 0.061), (c + s * 0.17, f + 0.020, z1 - 0.061), 0.021, 0.002) for s in (-1, 1)]


def pensili_cucina(l, p, z0, z1) -> list[Pezzo]:
    n, _ = _moduli(l)
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0, z1, 0.001, 0.0008), *_frontali(l, p - 0.020, z0, z1, 1, n, "nessuna")]


def colonna_forno(l, p, z0, z1) -> list[Pezzo]:
    f = p
    zf = z0 + 0.75
    return [
        scatola("ante", -l / 2, l / 2, 0, f - 0.021, z0 + 0.10, z1, 0.001, 0.0008),
        scatola("zoccolo", -l / 2 + 0.002, l / 2 - 0.002, 0.03, f - 0.06, z0, z0 + 0.10, 0.001, 0.0008),
        *_frontali(l, f - 0.020, z0 + 0.10, zf, 2, 1, "nessuna"),
        *_forno(0, l, f, zf, zf + 0.60),
        *_frontali(l, f - 0.020, zf + 0.60, z1, 1, 1, "nessuna"),
    ]


def frigorifero(l, p, z0, z1) -> list[Pezzo]:
    f = p - 0.012
    zd = z0 + 0.03 + (z1 - z0) * 0.36
    pezzi = [
        scatola("frigo", -l / 2, l / 2, 0.02, f - 0.065, z0 + 0.03, z1, 0.008, 0.003),
        pannello("frigo", -l / 2, l / 2, f - 0.060, f, z0 + 0.035, zd - 0.004, 0.006, 0.005),
        pannello("frigo", -l / 2, l / 2, f - 0.060, f, zd + 0.004, z1, 0.006, 0.005),
        scatola("zoccolo", -l / 2 + 0.02, l / 2 - 0.02, 0.05, f - 0.07, z0, z0 + 0.031, 0.002),
    ]
    for a, b in ((zd - 0.34, zd - 0.05), (zd + 0.05, zd + 0.42)):
        pezzi.append(tubo("maniglie", percorso([(-l / 2 + 0.045, f - 0.002, a), (-l / 2 + 0.045, f + 0.040, a), (-l / 2 + 0.045, f + 0.040, b), (-l / 2 + 0.045, f - 0.002, b)], 0.010), 0.0075, 14))
    return pezzi


def cappa(l, p, z0, z1) -> list[Pezzo]:
    h = 0.055
    c = 0.13
    base = [scatola("acciaio", -l / 2, l / 2, 0, p, z0, z0 + h, 0.003, 0.002)]
    q0, q1 = rett(-l / 2 + 0.004, l / 2 - 0.004, 0, p - 0.004, 0.003, 2), rett(-c, c, 0, min(0.26, p * 0.55), 0.003, 2)
    z = min(z0 + 0.26, z1 - 0.05)
    return base + [loft("acciaio", [a_quota(q0, z0 + h - 0.001), a_quota(q1, z)], piega=20), scatola("acciaio", -c, c, 0, min(0.26, p * 0.55), z - 0.001, z1, 0.003, 0.001)]


def tavolo(l, p, z0, z1) -> list[Pezzo]:
    sp, g = 0.030, 0.055
    pezzi = [scatola("piano_legno", -l / 2, l / 2, 0, p, z1 - sp, z1, 0.012, 0.004)]
    for sx in (-1, 1):
        for y in (0.05, p - 0.05 - g):
            x = sx * (l / 2 - 0.05 - g / 2)
            basso = rett(x - g * 0.34 + sx * 0.012, x + g * 0.34 + sx * 0.012, y + g * 0.16, y + g * 0.84, 0.012, 4)
            alto = rett(x - g / 2, x + g / 2, y, y + g, 0.014, 4)
            pezzi.append(loft("gambe", [a_quota(basso, z0), a_quota(alto, z1 - sp - 0.0005)]))
    d = 0.085
    for y in (0.07, p - 0.07 - 0.020):
        pezzi.append(scatola("gambe", -l / 2 + 0.10, l / 2 - 0.10, y, y + 0.020, z1 - sp - 0.075, z1 - sp - 0.0005, 0.001))
    for x in (-l / 2 + d - 0.015, l / 2 - d - 0.005):
        pezzi.append(scatola("gambe", x, x + 0.020, 0.10, p - 0.10, z1 - sp - 0.075, z1 - sp - 0.0005, 0.001))
    return pezzi


def tavolo_tondo(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, p) / 2
    c = (0, p / 2, z0)
    h = z1 - z0
    return [
        tornito("piano_legno", [(r - 0.02, h - 0.028), (r - 0.002, h - 0.012), (r, h - 0.006), (r - 0.004, h)], c, n=96, linee=(2,)),
        tornito("gambe", [(r * 0.52, 0), (r * 0.53, 0.004), (r * 0.50, 0.012), (r * 0.16, 0.035), (0.045, 0.10), (0.036, 0.30), (0.040, h - 0.12), (0.12, h - 0.028)], c, n=56, linee=(1,), piega=60),
    ]


def sedia(l, p, z0, z1) -> list[Pezzo]:
    """Sedia con lo schienale verso il muro (y = 0)."""
    zs = z0 + min(0.46, (z1 - z0) * 0.56)
    r = 0.014
    pezzi = [cuscino("seduta", -l / 2 + 0.005, l / 2 - 0.005, 0.045, p, zs - 0.045, zs, 0.018, 0.006)]
    for s in (-1, 1):
        x = s * (l / 2 - 0.035)
        pezzi.append(tubo("gambe", [(x + s * 0.012, p - 0.018, z0), (x, p - 0.05, zs - 0.045)], [r * 0.75, r], 14))
        pezzi.append(tubo("gambe", percorso([(x + s * 0.010, 0.004, z0), (x, 0.055, zs - 0.03), (x - s * 0.004, 0.018, z1 - 0.02)], 0.25, 10), r, 14))
    n = 15
    a = np.linspace(-1, 1, n)
    larg = l / 2 - 0.028
    sez = []
    z0s, z1s = zs + (z1 - zs) * 0.38, z1
    for t in np.linspace(0, 1, 7):  # schienale curvo
        m = 0.006 + 0.010 * np.sin(np.pi * (0.08 + 0.84 * t))
        y = 0.036 - 0.026 * t - 0.022 * (1 - a**2)
        w = larg * (0.985 + 0.015 * np.sin(np.pi * t))
        dav, die = np.c_[a[::-1] * w, y[::-1] + m + 0.012], np.c_[a * w, y - m + 0.012]
        sez.append(a_quota(np.vstack([dav, die]), z0s + (z1s - z0s) * t))
    pezzi.append(loft("seduta", sez, piega=50, linee=(0, 6)))
    return pezzi


def sgabello(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, p) / 2
    c = p / 2
    h = z1 - z0
    pezzi = [tornito("piano_legno", [(r * 0.90, h - 0.034), (r * 0.99, h - 0.022), (r, h - 0.012), (r - 0.008, h - 0.001), (r * 0.5, h - 0.005)], (0, c, z0), n=64, linee=(2,), piega=60)]
    for k in range(4):
        a = np.pi / 4 + k * np.pi / 2
        u = np.array([np.cos(a), np.sin(a)])
        pezzi.append(tubo("gambe", [(*(u * r * 0.92 + [0, c]), z0), (*(u * r * 0.62 + [0, c]), z1 - 0.034)], [0.011, 0.016], 14))
    return pezzi


def _divano(l, p, z0, z1, posti) -> list[Pezzo]:
    b = min(0.20, l * 0.16)  # bracciolo
    zs = z0 + min(0.43, (z1 - z0) * 0.52)
    dorso = 0.22
    pezzi = [
        scatola("rivestimento", -l / 2 + 0.02, l / 2 - 0.02, 0.015, p - 0.03, z0 + 0.09, zs - 0.13, 0.03, 0.012),
        cuscino("rivestimento", -l / 2 + b * 0.5, l / 2 - b * 0.5, 0.0, dorso, z0 + 0.09, z1 - 0.03, 0.05, 0.012),
    ]
    for s in (-1, 1):
        a, c = sorted((s * l / 2, s * (l / 2 - b)))
        pezzi.append(cuscino("rivestimento", a, c, 0.012, p - 0.01, z0 + 0.09, zs + 0.17, 0.045, 0.010))
        for y in (0.07, p - 0.09):
            pezzi.append(cilindro("piedini", (s * (l / 2 - 0.08), y, z0), (s * (l / 2 - 0.08), y, z0 + 0.092), 0.016))
    w = (l - 2 * b) / posti
    for i in range(posti):
        x0, x1 = -l / 2 + b + i * w, -l / 2 + b + (i + 1) * w
        pezzi.append(cuscino("rivestimento", x0 + 0.002, x1 - 0.002, dorso - 0.03, p, zs - 0.14, zs, 0.045, 0.016))
        pezzi.append(cuscino("cuscini", x0 + 0.010, x1 - 0.010, dorso - 0.05, dorso + 0.12, zs - 0.01, z1, 0.055, 0.02))
    return pezzi


def divano(l, p, z0, z1) -> list[Pezzo]:
    return _divano(l, p, z0, z1, 2 if l < 1.95 else 3)


def poltrona(l, p, z0, z1) -> list[Pezzo]:
    return _divano(l, p, z0, z1, 1)


def letto(l, p, z0, z1) -> list[Pezzo]:
    """Letto con testiera verso il muro (y = 0); z1 è la cima della testiera se supera il materasso."""
    zm = min(z1, z0 + 0.55)
    testiera = z1 > z0 + 0.62
    t = 0.09 if testiera else 0.0
    pezzi = [
        scatola("giroletto", -l / 2, l / 2, t, p, z0 + 0.12, z0 + 0.31, 0.030, 0.012),
        cuscino("materasso", -l / 2 + 0.03, l / 2 - 0.03, t + 0.01, p - 0.03, z0 + 0.27, zm - 0.05, 0.045, 0.004),
        cuscino("coperta", -l / 2 + 0.012, l / 2 - 0.012, t + 0.56, p - 0.012, z0 + 0.24, zm - 0.012, 0.055, 0.010),
        cuscino("coperta", -l / 2 + 0.008, l / 2 - 0.008, t + 0.52, t + 0.86, zm - 0.075, zm, 0.030, 0.008),
    ]
    n = 2 if l > 1.25 else 1
    w = (l - 0.12) / n
    for i in range(n):
        x = -l / 2 + 0.06 + (i + 0.5) * w
        c = cuscino("cuscini", -min(w * 0.47, 0.36), min(w * 0.47, 0.36), 0, 0.40, 0, 0.13, 0.058, 0.035)
        pezzi.append(c.mosso((x, t + 0.05, zm - 0.055)))
    if testiera:
        pezzi.append(cuscino("giroletto", -l / 2 - 0.0, l / 2, 0, t, z0 + 0.10, z1, 0.030, 0.006))
    for sx in (-1, 1):
        for y in (t + 0.10, p - 0.10):
            pezzi.append(cilindro("piedini", (sx * (l / 2 - 0.10), y, z0), (sx * (l / 2 - 0.10), y, z0 + 0.125), 0.022))
    return pezzi


def comodino(l, p, z0, z1) -> list[Pezzo]:
    return [
        scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0 + 0.10, z1, 0.002, 0.0015),
        *_frontali(l, p - 0.020, z0 + 0.10, z1, 2, 1, "pomolo"),
        *(cilindro("piedini", (sx * (l / 2 - 0.04), y, z0), (sx * (l / 2 - 0.04), y, z0 + 0.101), 0.013) for sx in (-1, 1) for y in (0.04, p - 0.06)),
    ]


def armadio(l, p, z0, z1) -> list[Pezzo]:
    ante = max(1, round(l / 0.50))
    w = l / ante
    pezzi = [scatola("ante", -l / 2, l / 2, 0, p - 0.022, z0 + 0.07, z1, 0.001, 0.001), scatola("zoccolo", -l / 2 + 0.004, l / 2 - 0.004, 0.02, p - 0.05, z0, z0 + 0.071, 0.001)]
    for i in range(ante):
        a, b = -l / 2 + i * w + 0.0015, -l / 2 + (i + 1) * w - 0.0015
        pezzi.append(pannello("ante", a, b, p - 0.021, p - 0.001, z0 + 0.072, z1 - 0.002, 0, 0.0015))
        x = b - 0.045 if i % 2 == 0 and ante > 1 else a + 0.045
        zc = z0 + min(1.05, (z1 - z0) * 0.5)
        pezzi.append(tubo("maniglie", percorso([(x, p - 0.002, zc - 0.12), (x, p + 0.026, zc - 0.12), (x, p + 0.026, zc + 0.12), (x, p - 0.002, zc + 0.12)], 0.008), 0.005, 12))
    return pezzi


def cassettiera(l, p, z0, z1) -> list[Pezzo]:
    n = max(2, round((z1 - z0) / 0.24))
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0 + 0.05, z1 - 0.022, 0.001, 0.0008), scatola("zoccolo", -l / 2 + 0.004, l / 2 - 0.004, 0.02, p - 0.05, z0, z0 + 0.051, 0.001),
            scatola("ante", -l / 2 - 0.0, l / 2, 0, p, z1 - 0.022, z1, 0.002, 0.0015), *_frontali(l, p - 0.022, z0 + 0.05, z1 - 0.024, n, 1 if l < 0.85 else 2, "maniglia")]  # fmt: skip


def scrivania(l, p, z0, z1) -> list[Pezzo]:
    g = 0.045
    pezzi = [scatola("piano_legno", -l / 2, l / 2, 0, p, z1 - 0.025, z1, 0.006, 0.002)]
    for s in (-1, 1):
        x = s * (l / 2 - 0.06)
        for y in (0.05, p - 0.05 - g):
            pezzi.append(scatola("gambe", x - g / 2, x + g / 2, y, y + g, z0, z1 - 0.0255, 0.004))
        pezzi.append(scatola("gambe", x - g / 2, x + g / 2, 0.05 + g, p - 0.05 - g, z1 - 0.075, z1 - 0.0255, 0.004))
    pezzi.append(scatola("gambe", -l / 2 + 0.08, l / 2 - 0.08, 0.06, 0.08, z1 - 0.075, z1 - 0.0255, 0.002))
    return pezzi


def libreria(l, p, z0, z1) -> list[Pezzo]:
    s = 0.022
    nx = max(1, round(l / 0.55))
    nz = max(2, round((z1 - z0) / 0.36))
    pezzi = [scatola("ante", -l / 2 + s, l / 2 - s, 0, 0.008, z0 + 0.04, z1 - s, 0.0005, 0.0004)]
    for i in range(nx + 1):
        x = -l / 2 + i * (l - s) / nx
        pezzi.append(scatola("ante", x, x + s, 0, p, z0, z1, 0.001, 0.0008))
    for j in range(nz + 1):
        z = z0 + 0.04 + j * (z1 - z0 - 0.04 - s) / nz
        pezzi.append(scatola("ante", -l / 2 + s, l / 2 - s, 0.008, p - 0.002, z, z + s, 0.0008, 0.0006))
    return pezzi


def mobile_tv(l, p, z0, z1) -> list[Pezzo]:
    n = max(2, round(l / 0.6))
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0 + 0.06, z1, 0.001, 0.0008), scatola("zoccolo", -l / 2 + 0.05, l / 2 - 0.05, 0.05, p - 0.08, z0, z0 + 0.061, 0.001),
            *_frontali(l, p - 0.020, z0 + 0.06, z1 - 0.002, 1, n, "nessuna")]  # fmt: skip


def televisore(l, p, z0, z1) -> list[Pezzo]:
    f = max(p, 0.045)
    m = (z0 + z1) / 2
    return [scatola("nero", -0.20, 0.20, 0, f - 0.030, m - 0.15, m + 0.15, 0.004), pannello("nero", -l / 2, l / 2, f - 0.032, f - 0.001, z0, z1, 0.004, 0.002),
            pannello("schermo", -l / 2 + 0.006, l / 2 - 0.006, f - 0.0015, f, z0 + 0.012, z1 - 0.006, 0.002, 0.0004)]  # fmt: skip


def quadro_elettrico(l, p, z0, z1) -> list[Pezzo]:
    return [pannello("plastica", -l / 2, l / 2, 0, p * 0.7, z0, z1, 0.008, 0.003), pannello("oblo", -l / 2 + 0.03, l / 2 - 0.03, p * 0.6, p, z0 + 0.05, z1 - 0.05, 0.006, 0.002)]


def climatizzatore(l, p, z0, z1) -> list[Pezzo]:
    """Unità interna a parete (split)."""
    h = z1 - z0
    # Profilo laterale (y, z) estruso lungo x.
    t = np.linspace(0, 1, 12)
    dav = np.c_[p * (0.72 + 0.28 * np.sin(np.pi * (0.20 + 0.42 * t)) ** 1.0), z0 + h * (0.12 + 0.78 * t)]
    dav[:, 0] *= p / dav[:, 0].max()
    prof = np.vstack([[0.0, z0 + 0.012], [p * 0.45, z0], dav, [p * 0.55, z1], [0.0, z1]])
    sez = [np.c_[np.full(len(prof), x), prof] for x in (-l / 2, -l / 2 + 0.004, l / 2 - 0.004, l / 2)]
    c = prof.mean(0)
    for i in (0, 3):
        sez[i][:, 1:] = c + (sez[i][:, 1:] - c) * 0.975
    return [loft("plastica", sez, piega=40), scatola("gola", -l / 2 + 0.05, l / 2 - 0.05, p * 0.42, p * 0.72, z0 + h * 0.045, z0 + h * 0.055, 0.001, 0.0005)]


def ingombro(l, p, z0, z1) -> list[Pezzo]:
    """Volume semplice per ciò che non è nel catalogo."""
    return [scatola("generico", -l / 2, l / 2, 0, p, z0, z1, 0.004, 0.002)]


def trave(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("muratura", -l / 2, l / 2, 0, p, z0, z1, 0.0002, 0.0001)]
