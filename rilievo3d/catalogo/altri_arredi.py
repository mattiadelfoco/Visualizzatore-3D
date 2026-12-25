"""Altri arredi, cucina, illuminazione, impianti ed elementi dell'edificio."""

from __future__ import annotations

import numpy as np

from .arredi import _forno, _moduli, piano_induzione
from .bagno import _frontali, miscelatore_alto
from .forme import Pezzo, a_quota, cilindro, cuscino, loft, ovale, pannello, percorso, scatola, tornito, tubo, volume


def _gambe(l, p, z0, z, r=0.016, m=0.06, parte="gambe") -> list[Pezzo]:
    return [cilindro(parte, (sx * (l / 2 - m), y, z0), (sx * (l / 2 - m), y, z), r) for sx in (-1, 1) for y in (m, p - m)]


# --- Cucina --------------------------------------------------------------------------------------


def isola_cucina(l, p, z0, z1) -> list[Pezzo]:
    """Isola con ante sui due lati lunghi e piano a induzione."""
    f = p - 0.02
    n, w = _moduli(l - 0.04)
    zt = z1 - 0.04
    corpo = [scatola("ante", -l / 2 + 0.02, l / 2 - 0.02, 0.041, f - 0.021, z0 + 0.10, zt, 0.001, 0.0008), scatola("zoccolo", -l / 2 + 0.05, l / 2 - 0.05, 0.08, f - 0.06, z0, z0 + 0.101, 0.001)]
    fronte = _frontali(l - 0.04, f - 0.020, z0 + 0.10, zt - 0.02, 2, n, "nessuna")
    retro = [q.mosso((0, p, 0), 180) for q in fronte]
    return [*corpo, *fronte, *retro, scatola("piano", -l / 2, l / 2, 0, p, zt, z1, 0.003, 0.002), *(piano_induzione(0, p / 2, z1, 0.58) if l > 0.9 and p > 0.62 else [])]


def cucina_gas(l, p, z0, z1) -> list[Pezzo]:
    """Cucina a libera installazione con forno e fuochi a gas."""
    f = p - 0.03
    pezzi = [scatola("acciaio", -l / 2, l / 2, 0, f, z0 + 0.09, z1 - 0.03, 0.002, 0.0015), *_forno(0, l, f + 0.02, z0 + 0.14, z1 - 0.04), scatola("acciaio", -l / 2, l / 2, 0, p - 0.005, z1 - 0.055, z1 - 0.022, 0.004, 0.003)]
    pezzi += _gambe(l, f, z0, z0 + 0.095, 0.018, 0.05, "acciaio")
    fuochi = [(sx * l * 0.24, y) for sx in (-1, 1) for y in (p * 0.30, p * 0.70)]
    for x, y in fuochi:
        pezzi += [cilindro("nero", (x, y, z1 - 0.022), (x, y, z1 - 0.010), 0.042), cilindro("nero", (x, y, z1 - 0.010), (x, y, z1 - 0.006), 0.034)]
        for a in range(4):
            c, s = np.cos(a * np.pi / 2 + np.pi / 4), np.sin(a * np.pi / 2 + np.pi / 4)
            pezzi.append(tubo("nero", [(x + 0.03 * c, y + 0.03 * s, z1 - 0.004), (x + 0.11 * c, y + 0.11 * s, z1 - 0.004)], 0.004, 8))
    return pezzi


def lavastoviglie(l, p, z0, z1) -> list[Pezzo]:
    f = p - 0.022
    return [scatola("elettrodomestico", -l / 2, l / 2, 0, f, z0 + 0.09, z1, 0.003, 0.002), scatola("zoccolo", -l / 2 + 0.01, l / 2 - 0.01, 0.03, f - 0.05, z0, z0 + 0.091, 0.001), pannello("elettrodomestico", -l / 2 + 0.002, l / 2 - 0.002, f - 0.001, p, z0 + 0.11, z1 - 0.115, 0.004, 0.002),
            pannello("elettrodomestico", -l / 2 + 0.002, l / 2 - 0.002, f - 0.001, p, z1 - 0.112, z1 - 0.004, 0.004, 0.002), pannello("display", -0.05, 0.05, p - 0.001, p + 0.0004, z1 - 0.075, z1 - 0.045, 0.003, 0.0002), pannello("gola", -0.12, 0.12, p - 0.001, p + 0.0002, z1 - 0.108, z1 - 0.092, 0.006, 0.0001)]


def forno_microonde(l, p, z0, z1) -> list[Pezzo]:
    d = l * 0.24
    return [scatola("acciaio", -l / 2, l / 2, 0, p - 0.012, z0 + 0.008, z1, 0.004, 0.002), pannello("vetro_nero", -l / 2 + 0.004, l / 2 - d, p - 0.013, p, z0 + 0.012, z1 - 0.004, 0.003, 0.0015), pannello("acciaio", l / 2 - d + 0.002, l / 2 - 0.004, p - 0.013, p - 0.002, z0 + 0.012, z1 - 0.004, 0.003, 0.0015),
            pannello("display", l / 2 - d * 0.85, l / 2 - d * 0.15, p - 0.003, p - 0.0015, z1 - 0.07, z1 - 0.035, 0.002, 0.0003), cilindro("manopola", (l / 2 - d / 2, p - 0.003, (z0 + z1) / 2 - 0.03), (l / 2 - d / 2, p, (z0 + z1) / 2 - 0.03), min(0.024, d * 0.3)), *_gambe(l, p - 0.012, z0, z0 + 0.009, 0.010, 0.03, "nero")]


def frigo_americano(l, p, z0, z1) -> list[Pezzo]:
    """Frigorifero a due ante affiancate."""
    f = p - 0.055
    c = -l * 0.06
    pezzi = [scatola("frigo", -l / 2, l / 2, 0, f - 0.055, z0 + 0.03, z1 - 0.01, 0.004, 0.002), scatola("nero", -l / 2 + 0.02, l / 2 - 0.02, 0.03, f - 0.07, z0, z0 + 0.031, 0.001)]
    for a, b, x in ((-l / 2, c - 0.003, c - 0.045), (c + 0.003, l / 2, c + 0.045)):
        pezzi.append(pannello("frigo", a, b, f - 0.052, f, z0 + 0.04, z1, 0.006, 0.006))
        pezzi.append(tubo("frigo", percorso([(x, f - 0.004, z0 + 0.55), (x, p - 0.010, z0 + 0.55), (x, p - 0.010, z0 + 1.35), (x, f - 0.004, z0 + 1.35)], 0.02), 0.010, 14))
    return [*pezzi, pannello("vetro_nero", -l / 2 + 0.09, c - 0.10, f - 0.002, f + 0.002, z0 + 0.95, z0 + 1.28, 0.008, 0.0006)]


def cantinetta(l, p, z0, z1) -> list[Pezzo]:
    pezzi = [scatola("nero", -l / 2, l / 2, 0, p - 0.035, z0, z1, 0.003, 0.002), pannello("vetro_nero", -l / 2 + 0.03, l / 2 - 0.03, p - 0.034, p - 0.006, z0 + 0.09, z1 - 0.03, 0.002, 0.001)]
    pezzi += [pannello("acciaio", a, b, p - 0.036, p - 0.004, z0 + 0.06, z1, 0.001, 0.001) for a, b in ((-l / 2, -l / 2 + 0.031), (l / 2 - 0.031, l / 2))]
    return pezzi + [tubo("acciaio", [(l / 2 - 0.016, p - 0.004, z0 + 0.2), (l / 2 - 0.016, p - 0.004, z1 - 0.2)], 0.004, 8)]


def cappa_isola(l, p, z0, z1) -> list[Pezzo]:
    """Cappa sospesa dal soffitto."""
    b = z0 + min(0.07, (z1 - z0) * 0.2)
    return [scatola("acciaio", -l / 2, l / 2, 0, p, z0, b, 0.004, 0.003), scatola("acciaio", -0.14, 0.14, p / 2 - 0.14, p / 2 + 0.14, b - 0.002, z1, 0.003, 0.002), scatola("gola", -l / 2 + 0.04, l / 2 - 0.04, 0.04, p - 0.04, z0 - 0.0002, z0 + 0.002, 0.002, 0.0002)]


def lavello(l, p, z0, z1) -> list[Pezzo]:
    """Lavello con mobile a due ante."""
    from .arredi import base_cucina

    return base_cucina(l, p, z0, z1, lavello=l >= 0.9) if l >= 0.9 else [*base_cucina(l, p, z0, z1), *miscelatore_alto(0.058, z1, 0.32, 0.20)]


# --- Camera, soggiorno, studio -------------------------------------------------------------------


def letto_castello(l, p, z0, z1) -> list[Pezzo]:
    m, s = 0.055, 0.03
    pezzi = [scatola("piano_legno", x, x + m, y, y + m, z0, z1, 0.004, 0.003) for x in (-l / 2, l / 2 - m) for y in (0, p - m)]
    for z in (z0 + 0.30, z0 + (z1 - z0) * 0.70):
        pezzi += [scatola("piano_legno", -l / 2 + m, l / 2 - m, y, y + s, z, z + 0.14, 0.002) for y in (0.01, p - 0.01 - s)]
        pezzi += [scatola("piano_legno", x, x + s, m, p - m, z, z + 0.14, 0.002) for x in (-l / 2 + 0.01, l / 2 - 0.01 - s)]
        pezzi += [cuscino("coperta", -l / 2 + m, l / 2 - m, 0.05, p - 0.05, z + 0.05, z + 0.24, 0.04, 0.01), cuscino("cuscini", -l * 0.32, l * 0.32, 0.07, 0.40, z + 0.23, z + 0.33, 0.045, 0.02)]
    pezzi += [scatola("piano_legno", -l / 2 + 0.01, -l / 2 + 0.01 + s, m, p - m, z1 - h, z1 - h + 0.06, 0.002) for h in (0.10, 0.24)]
    pezzi += [scatola("piano_legno", l / 2 - 0.01 - s, l / 2 - 0.01, m, p * 0.72, z1 - h, z1 - h + 0.06, 0.002) for h in (0.10, 0.24)]
    for t in np.linspace(0.12, 0.88, 5):  # scala
        pezzi.append(scatola("piano_legno", l / 2 - 0.045, l / 2, p * 0.74, p - m, z0 + (z1 - z0) * t, z0 + (z1 - z0) * t + 0.03, 0.002))
    return pezzi


def culla(l, p, z0, z1) -> list[Pezzo]:
    m = 0.035
    zb = z0 + (z1 - z0) * 0.38
    pezzi = [scatola("piano_legno", x, x + m, y, y + m, z0, z1, 0.005, 0.004) for x in (-l / 2, l / 2 - m) for y in (0, p - m)]
    for z in (zb - 0.06, z1 - 0.04):
        pezzi += [scatola("piano_legno", -l / 2 + m, l / 2 - m, y, y + 0.022, z, z + 0.04, 0.003) for y in (0.006, p - 0.028)] + [scatola("piano_legno", x, x + 0.022, m, p - m, z, z + 0.04, 0.003) for x in (-l / 2 + 0.006, l / 2 - 0.028)]
    n = max(4, round(p / 0.085))
    pezzi += [cilindro("piano_legno", (x, y, zb - 0.03), (x, y, z1 - 0.03), 0.007) for x in (-l / 2 + 0.017, l / 2 - 0.017) for y in np.linspace(0.09, p - 0.09, n)]
    pezzi += [cilindro("piano_legno", (x, y, zb - 0.03), (x, y, z1 - 0.03), 0.007) for y in (0.017, p - 0.017) for x in np.linspace(-l / 2 + 0.09, l / 2 - 0.09, max(3, round(l / 0.085)))]
    return pezzi + [cuscino("materasso", -l / 2 + m, l / 2 - m, m, p - m, zb - 0.02, zb + 0.10, 0.03, 0.008)]


def pouf(l, p, z0, z1) -> list[Pezzo]:
    return [cuscino("rivestimento", -l / 2, l / 2, 0, p, z0 + 0.03, z1, 0.05, 0.015), *_gambe(l, p, z0, z0 + 0.05, 0.016, 0.07, "piedini")]


def tavolino(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("piano_legno", -l / 2, l / 2, 0, p, z1 - 0.030, z1, 0.02, 0.004), scatola("piano_legno", -l / 2 + 0.05, l / 2 - 0.05, 0.05, p - 0.05, z0 + (z1 - z0) * 0.32, z0 + (z1 - z0) * 0.32 + 0.018, 0.01, 0.002), *_gambe(l, p, z0, z1 - 0.029, 0.018, 0.055)]


def panca(l, p, z0, z1) -> list[Pezzo]:
    pezzi = [scatola("piano_legno", -l / 2, l / 2, 0, p, z1 - 0.040, z1, 0.008, 0.004)]
    pezzi += [scatola("gambe", s * (l / 2 - 0.12) - 0.02, s * (l / 2 - 0.12) + 0.02, 0.03, p - 0.03, z0, z1 - 0.039, 0.004) for s in (-1, 1)]
    return pezzi + [scatola("gambe", -l / 2 + 0.13, l / 2 - 0.13, p / 2 - 0.012, p / 2 + 0.012, z1 - 0.13, z1 - 0.07, 0.003)]


def poltrona_ufficio(l, p, z0, z1) -> list[Pezzo]:
    zs = z0 + 0.48
    c = p / 2 + 0.02
    pezzi = [cuscino("rivestimento", -0.25, 0.25, c - 0.22, c + 0.27, zs - 0.08, zs, 0.035, 0.015), cilindro("nero", (0, c, z0 + 0.10), (0, c, zs - 0.075), 0.026), cuscino("rivestimento", -0.23, 0.23, c - 0.29, c - 0.21, zs + 0.10, z1, 0.035, 0.0)]
    pezzi.append(tubo("nero", percorso([(0, c - 0.02, zs - 0.09), (0, c - 0.31, zs - 0.07), (0, c - 0.31, zs + 0.35)], 0.05), 0.016, 12))
    r = min(l, p) / 2 - 0.03
    for i in range(5):
        a = np.pi / 2 + i * 2 * np.pi / 5
        e = (r * np.cos(a), p / 2 + r * np.sin(a))
        pezzi += [tubo("nero", [(0, c, z0 + 0.12), (e[0], e[1], z0 + 0.075)], [0.022, 0.014], 12), cilindro("nero", (e[0] - 0.02, e[1], z0 + 0.027), (e[0] + 0.02, e[1], z0 + 0.027), 0.027, 0.006)]
    for s in (-1, 1):
        x = s * (l / 2 - 0.03)
        pezzi += [tubo("nero", percorso([(s * 0.22, c, zs - 0.05), (x, c, zs - 0.05), (x, c, zs + 0.18)], 0.04), 0.012, 10), scatola("nero", x - 0.03, x + 0.03, c - 0.12, c + 0.12, zs + 0.18, zs + 0.205, 0.02, 0.008)]
    return pezzi


def armadio_scorrevole(l, p, z0, z1) -> list[Pezzo]:
    n = max(2, round(l / 0.95))
    w = l / n
    pezzi = [scatola("ante", -l / 2, l / 2, 0, p - 0.055, z0, z1, 0.001, 0.001), scatola("telaio", -l / 2, l / 2, p - 0.056, p, z1 - 0.05, z1, 0.001), scatola("telaio", -l / 2, l / 2, p - 0.056, p, z0, z0 + 0.03, 0.001)]
    for i in range(n):
        y = p - 0.006 if i % 2 == 0 else p - 0.030
        a, b = -l / 2 + i * w - (0.012 if i else 0), -l / 2 + (i + 1) * w + (0.012 if i < n - 1 else 0)
        pezzi.append(pannello("ante", a, b, y - 0.020, y, z0 + 0.032, z1 - 0.052, 0, 0.0015))
        pezzi += [pannello("profili", q, q + 0.022, y - 0.021, y + 0.004, z0 + 0.032, z1 - 0.052, 0, 0.001) for q in (a, b - 0.022)]
    return pezzi


def scarpiera(l, p, z0, z1) -> list[Pezzo]:
    n = max(1, round((z1 - z0) / 0.40))
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0, z1 - 0.02, 0.001, 0.0008), *_frontali(l, p - 0.022, z0, z1 - 0.021, n, 1, "gola"), scatola("ante", -l / 2, l / 2, 0, p, z1 - 0.02, z1, 0.002, 0.0015)]


def appendiabiti(l, p, z0, z1) -> list[Pezzo]:
    """Appendiabiti da terra."""
    r, c = min(l, p) / 2, p / 2
    pezzi = [cilindro("gambe", (0, c, z0 + 0.06), (0, c, z1), 0.018)]
    for i in range(4):
        a = i * np.pi / 2
        d = np.array([np.cos(a), np.sin(a)])
        o = np.array([0, c])
        pezzi.append(tubo("gambe", percorso([(*(o + d * 0.012), z0 + 0.22), (*(o + d * r * 0.5), z0 + 0.10), (*(o + d * (r - 0.014)), z0 + 0.014)], 0.08), 0.013, 12))
        for z, k in ((z1 - 0.06, 0.75), (z1 - 0.24, 0.6)):
            pezzi.append(tubo("gambe", percorso([(*(o + d * 0.012), z - 0.03), (*(o + d * r * k * 0.8), z - 0.02), (*(o + d * r * k), z + 0.05)], 0.05), 0.008, 10))
    return pezzi


def tappeto(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("cuscini", -l / 2, l / 2, 0, p, z0, z1, 0.004, min(0.003, (z1 - z0) * 0.4)), scatola("rivestimento", -l / 2 + 0.06, l / 2 - 0.06, 0.06, p - 0.06, z1 - 0.001, z1 + 0.0004, 0.002, 0.0003)]


def tenda(l, p, z0, z1) -> list[Pezzo]:
    """Tenda a onde con bastone."""
    pezzi = [cilindro("maniglie", (-l / 2, p / 2, z1 - 0.018), (l / 2, p / 2, z1 - 0.018), 0.012)]
    pezzi += [cilindro("maniglie", (x, 0, z1 - 0.018), (x, p / 2, z1 - 0.018), 0.008) for x in (-l * 0.40, l * 0.40)]
    a = p * 0.48
    x = np.linspace(-l / 2 + 0.03, l / 2 - 0.03, max(60, int(l / 0.012)))
    onda = p / 2 + (a - 0.002) * np.sin((x - x[0]) * 2 * np.pi / 0.13)
    anello = np.vstack([np.c_[x, onda - 0.002], np.c_[x, onda + 0.002][::-1]])
    return [*pezzi, loft("cuscini", [a_quota(anello, z0 + 0.01), a_quota(anello, z1 - 0.032)], sotto=False, sopra=False, piega=60)]


def pianta(l, p, z0, z1) -> list[Pezzo]:
    """Pianta in vaso."""
    r, h, c = min(l, p) / 2, z1 - z0, p / 2
    hv, rv = min(0.32, h * 0.30), min(0.17, r * 0.62)
    pezzi = [tornito("ceramica", [(rv * 0.72, 0), (rv * 0.76, 0.008), (rv, hv - 0.008), (rv * 0.97, hv), (rv * 0.88, hv - 0.004), (rv * 0.86, hv - 0.03)], (0, c, z0), piega=45), cilindro("terra", (0, c, z0 + hv - 0.04), (0, c, z0 + hv - 0.028), rv * 0.87)]
    rng = np.random.default_rng(4)
    foglie = []
    for i in range(16):
        a = i * 2.39996
        t = (i + 1) / 16
        su = z0 + hv + (h - hv) * (0.35 + 0.63 * t)
        apre = (r * 0.98) * (1 - 0.55 * t**2) * rng.uniform(0.82, 1.0)
        d, o = np.array([np.cos(a), np.sin(a)]), np.array([0, c])
        via = percorso([(*(o + d * 0.012), z0 + hv - 0.03), (*(o + d * apre * 0.30), z0 + hv + (su - z0 - hv) * 0.72), (*(o + d * apre), su)], 0.20)
        n = len(via)
        s = np.linspace(0, 1, n)
        largo = np.interp(s, [0, 0.45, 0.62, 0.80, 1], [0.004, 0.005, 0.030, 0.038, 0.003]) * min(1.4, r / 0.28)
        q = np.array([-d[1], d[0], 0])
        sezioni = []
        for k in range(n):
            w = largo[k]
            e = np.array([*(d * 0.25), 1.0]) * 0.0022
            sezioni.append(np.array([via[k] - q * w, via[k] - q * w * 0.4 - e * 1.6, via[k] + q * w * 0.4 - e * 1.6, via[k] + q * w, via[k] + e * 0.5]))
        foglia = loft("foglia", sezioni, piega=80)
        foglie.append(foglia if volume(foglia) > 0 else Pezzo("foglia", foglia.v, foglia.f[:, ::-1], [], 80))
    v = np.vstack([q.v for q in foglie])
    k = np.array([l / np.ptp(v[:, 0]), p / np.ptp(v[:, 1]), 1.0])  # la chioma riempie l'ingombro misurato
    m = np.array([(v[:, 0].max() + v[:, 0].min()) / 2, (v[:, 1].max() + v[:, 1].min()) / 2, 0])
    alza = z1 - v[:, 2].max()
    base = z0 + hv
    for q in foglie:
        w = (q.v - m) * k + [0, c, 0]
        w[:, 2] = np.where(w[:, 2] > base, base + (w[:, 2] - base) * (1 + alza / (z1 - alza - base)), w[:, 2])
        gambo = np.clip((q.v[:, 2] - base) / 0.10, 0, 1)[:, None]  # il gambo resta nel vaso
        pezzi.append(Pezzo("foglia", np.where([True, True, False], q.v * (1 - gambo) + w * gambo, w), q.f, [], 80))
    return pezzi


def pianoforte(l, p, z0, z1) -> list[Pezzo]:
    """Pianoforte verticale."""
    d = min(0.32, p * 0.6)
    zt = z0 + 0.66
    pezzi = [scatola("nero", -l / 2 + 0.03, l / 2 - 0.03, 0, d - 0.03, z0 + 0.06, z1 - 0.02, 0.002), scatola("nero", -l / 2, l / 2, 0, d, z1 - 0.022, z1, 0.004, 0.003), scatola("nero", -l / 2 + 0.03, l / 2 - 0.03, d - 0.04, p, zt - 0.09, zt, 0.006, 0.004)]
    pezzi += [scatola("nero", a, a + 0.035, 0, p if z < 0.1 else d, z0 + z, z0 + z + h, 0.004) for a in (-l / 2, l / 2 - 0.035) for z, h in ((0.0, 0.06), (0.06, z1 - z0 - 0.08))]
    pezzi += [scatola("nero", a, a + 0.045, p - 0.075, p - 0.02, z0 + 0.05, zt - 0.085, 0.004) for a in (-l / 2 + 0.01, l / 2 - 0.055)]
    n, w = 52, (l - 0.18) / 52
    pezzi += [scatola("plastica", -l / 2 + 0.09 + i * w + 0.0006, -l / 2 + 0.09 + (i + 1) * w - 0.0006, p - 0.155, p - 0.010, zt, zt + 0.012, 0.0008, 0.0006) for i in range(n)]
    return pezzi + [scatola("nero", -l / 2 + 0.09 + i * w - 0.005, -l / 2 + 0.09 + i * w + 0.005, p - 0.155, p - 0.065, zt + 0.010, zt + 0.022, 0.001, 0.0008) for i in range(1, n) if (i % 7) not in (2, 5)]


# --- Illuminazione -------------------------------------------------------------------------------


def lampada_terra(l, p, z0, z1) -> list[Pezzo]:
    r, c = min(l, p) / 2, p / 2
    h = min(0.28, (z1 - z0) * 0.25)
    return [tornito("rubinetteria", [(r * 0.62, 0), (r * 0.62, 0.012), (r * 0.58, 0.016), (0.012, 0.022)], (0, c, z0)), cilindro("rubinetteria", (0, c, z0 + 0.02), (0, c, z1 - h * 0.5), 0.010), tornito("paralume", [(r, 0), (r * 0.72, h), (r * 0.715, h), (r * 0.995, 0.001)], (0, c, z1 - h), piega=40)]


def lampadario(l, p, z0, z1) -> list[Pezzo]:
    """Sospensione."""
    r, c = min(l, p) / 2, p / 2
    h = min(r * 1.1, (z1 - z0) * 0.6)
    t = np.linspace(0, np.pi / 2, 10)
    prof = [(r * np.cos(a) + 0.02 * np.sin(a), h * np.sin(a)) for a in t]
    dentro = [(max(q - 0.003, 0.002), z - 0.003 if z > 0.003 else 0.0005) for q, z in prof[::-1]]
    return [tornito("paralume", prof + dentro, (0, c, z0), piega=60), cilindro("nero", (0, c, z0 + h - 0.004), (0, c, z1 - 0.02), 0.003), cilindro("nero", (0, c, z1 - 0.022), (0, c, z1), 0.05)]


def plafoniera(l, p, z0, z1) -> list[Pezzo]:
    r, h = min(l, p) / 2, z1 - z0
    return [tornito("paralume", [(r * 0.5, 0), (r * 0.86, h * 0.10), (r * 0.97, h * 0.34), (r, h * 0.62)], (0, p / 2, z0), piega=60), cilindro("rubinetteria", (0, p / 2, z0 + h * 0.62), (0, p / 2, z1), r)]


def faretto(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, p) / 2
    return [tornito("rubinetteria", [(r * 0.80, 0.0), (r, 0.002), (r, 0.005), (r * 0.8, z1 - z0)], (0, p / 2, z0)), cilindro("paralume", (0, p / 2, z0 - 0.0002), (0, p / 2, z0 + 0.002), r * 0.62, 0.0002)]


def applique(l, p, z0, z1) -> list[Pezzo]:
    zc = (z0 + z1) / 2
    return [pannello("rubinetteria", -l * 0.28, l * 0.28, 0, 0.014, zc - 0.05, zc + 0.05, 0.02, 0.003), scatola("rubinetteria", -0.010, 0.010, 0.012, p * 0.5, zc - 0.01, zc + 0.01, 0.002), loft("paralume", [a_quota(ovale(l, p * 0.22, p, 2.4), z) for z in (z0, z1)], piega=60)]


# --- Impianti e parti dell'edificio --------------------------------------------------------------


def camino(l, p, z0, z1) -> list[Pezzo]:
    """Camino con cornice e canna fumaria."""
    zm = z0 + min(1.15, (z1 - z0) * 0.6)
    a, h = l * 0.30, z0 + 0.10
    pezzi = [scatola("davanzale", -l / 2, l / 2, 0, p, z0, h, 0.003, 0.003), scatola("davanzale", -l / 2, l / 2, 0, p * 0.92, zm - 0.07, zm, 0.004, 0.003)]
    pezzi += [scatola("davanzale", *sorted((s * a, s * l * 0.46)), 0, p * 0.82, h - 0.002, zm - 0.069, 0.003, 0.003) for s in (-1, 1)]
    pezzi += [scatola("davanzale", -a - 0.001, a + 0.001, 0, p * 0.82, zm - 0.30, zm - 0.069, 0.003, 0.002), scatola("nero", -a, a, 0, 0.02, h, zm - 0.29, 0.001)]
    return pezzi + ([scatola("muratura", -l * 0.36, l * 0.36, 0, p * 0.55, zm - 0.001, z1, 0.001, 0.0008)] if z1 > zm + 0.05 else [])


def stufa_pellet(l, p, z0, z1) -> list[Pezzo]:
    pezzi = [scatola("nero", -l / 2, l / 2, 0.03, p - 0.02, z0 + 0.03, z1 - 0.03, 0.05, 0.006), scatola("nero", -l / 2, l / 2, 0.03, p, z1 - 0.032, z1, 0.05, 0.005), pannello("vetro_nero", -l * 0.30, l * 0.30, p - 0.022, p - 0.012, z0 + (z1 - z0) * 0.42, z0 + (z1 - z0) * 0.80, 0.012, 0.003)]
    return [*pezzi, cilindro("nero", (0, 0, z0 + 0.22), (0, 0.04, z0 + 0.22), 0.04), *_gambe(l, p, z0, z0 + 0.035, 0.02, 0.07, "nero")]


def scala(l, p, z0, z1) -> list[Pezzo]:
    """Rampa di scale dritta: sale andando verso il muro."""
    n = max(2, round((z1 - z0) / 0.175))
    a, h = p / n, (z1 - z0) / n
    return [scatola("davanzale", -l / 2, l / 2, 0, p - i * a, z0 + i * h, z0 + (i + 1) * h, 0.002, 0.002) for i in range(n)]


def ringhiera(l, p, z0, z1) -> list[Pezzo]:
    n = max(2, round(l / 0.11))
    c = p / 2
    pezzi = [scatola("maniglie", -l / 2, l / 2, 0, p, z1 - 0.018, z1, 0.004, 0.003), scatola("maniglie", -l / 2, l / 2, c - 0.012, c + 0.012, z0 + 0.08, z0 + 0.095, 0.002)]
    pezzi += [cilindro("maniglie", (x, c, z0 + 0.09), (x, c, z1 - 0.015), 0.006) for x in np.linspace(-l / 2 + 0.05, l / 2 - 0.05, n)]
    return pezzi + [scatola("maniglie", x - 0.015, x + 0.015, c - 0.015, c + 0.015, z0, z1 - 0.015, 0.003) for x in (-l / 2 + 0.015, l / 2 - 0.015)]


def pilastro(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("muratura", -l / 2, l / 2, 0, p, z0, z1, 0.0004, 0.0002)]


def colonna_tonda(l, p, z0, z1) -> list[Pezzo]:
    sez = [a_quota(ovale(l, 0, p, 2, 64), z) for z in (z0, z1)]
    return [loft("muratura", sez, piega=50)]


def gradino(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("davanzale", -l / 2, l / 2, 0, p, z0, z1, 0.002, 0.003)]


def presa(l, p, z0, z1) -> list[Pezzo]:
    """Placca elettrica con tre moduli."""
    n = max(1, round(l / 0.035) - 1)
    w = (l - 0.03) / n
    h = z1 - z0
    return [pannello("plastica", -l / 2, l / 2, 0, p, z0, z1, 0.006, 0.002), *(pannello("plastica", -l / 2 + 0.015 + i * w + 0.0006, -l / 2 + 0.015 + (i + 1) * w - 0.0006, p - 0.001, p + 0.0015, z0 + h * 0.22, z1 - h * 0.22, 0.002, 0.0008) for i in range(n))]


def citofono(l, p, z0, z1) -> list[Pezzo]:
    return [pannello("plastica", -l / 2, l / 2, 0, p, z0, z1, 0.012, 0.004), pannello("schermo", -l * 0.38, l * 0.38, p - 0.001, p + 0.0006, z0 + (z1 - z0) * 0.45, z1 - (z1 - z0) * 0.12, 0.003, 0.0003)]


def quadro(l, p, z0, z1) -> list[Pezzo]:
    """Quadro o stampa con cornice."""
    m = min(0.03, l * 0.1)
    lati = [(-l / 2, -l / 2 + m, z0, z1), (l / 2 - m, l / 2, z0, z1), (-l / 2 + m, l / 2 - m, z0, z0 + m), (-l / 2 + m, l / 2 - m, z1 - m, z1)]
    return [pannello("carta", -l / 2 + m * 0.8, l / 2 - m * 0.8, 0, p * 0.6, z0 + m * 0.8, z1 - m * 0.8, 0, 0.0004), *(pannello("nero", a, b, 0, p, c, d, 0, 0.0015) for a, b, c, d in lati)]


def scaffale(l, p, z0, z1) -> list[Pezzo]:
    """Scaffale metallico aperto."""
    n = max(2, round((z1 - z0) / 0.42))
    pezzi = [scatola("acciaio", x - 0.016, x + 0.016, y - 0.016, y + 0.016, z0, z1, 0.002) for x in (-l / 2 + 0.016, l / 2 - 0.016) for y in (0.016, p - 0.016)]
    return pezzi + [scatola("acciaio", -l / 2 + 0.002, l / 2 - 0.002, 0.002, p - 0.002, z, z + 0.030, 0.002) for z in np.linspace(z0 + 0.08, z1 - 0.032, n)]


