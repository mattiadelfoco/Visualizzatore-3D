"""Altri sanitari, vasche, docce, impianti e accessori per il bagno."""

from __future__ import annotations

import numpy as np

from .bagno import _catino_rett, _frontali, _mobile, _top_lavabo, lavabo_sospeso, lavatrice, miscelatore, miscelatore_alto, piletta
from .forme import Pezzo, a_quota, bordo, cilindro, cuscino, di, girato, loft, muovi, ovale, pannello, percorso, rett, scatola, tornito, tubo, volume


# --- Sanitari ------------------------------------------------------------------------------------


def orinatoio(l, p, z0, z1) -> list[Pezzo]:
    """Orinatoio sospeso: guscio che sporge in basso, bordo inclinato e conca aperta davanti."""
    h, zc = z1 - z0, (z0 + z1) / 2
    a = np.linspace(0, 2 * np.pi, 56, endpoint=False)
    c, s = np.cos(a), np.sin(a)
    x, z = np.sign(c) * np.abs(c) ** 0.72, -np.sign(s) * np.abs(s) ** 0.72  # giro che guarda verso la stanza

    def fronte(q):  # sporgenza del bordo: poca in alto, tutta sul labbro in basso
        t = np.clip((q - z0) / h, 0, 1)
        return p * np.interp(t, [0, 0.16, 0.24, 0.45, 1], [0.93, 0.99, 1.0, 0.80, 0.42])

    def anello(k, su, prof):
        """Anello largo k volte, col fondo rialzato di su, che dista prof dal piano del bordo."""
        alto, basso = zc + h / 2 * k, zc - h / 2 * k + su
        q = (alto + basso) / 2 + z * (alto - basso) / 2
        return np.c_[x * l / 2 * k, np.maximum(fronte(q) - prof, 0.0), q]

    muro = np.c_[x * l / 2 * 0.94, np.zeros(len(x)), zc + z * h / 2]
    meta = np.c_[x * l / 2, np.full(len(x), p * 0.20), zc + z * h / 2 + np.where(z < 0, -z * h * 0.03, 0)]
    fuori = [muro, meta, anello(0.995, h * 0.13, 0.012), anello(0.985, h * 0.145, 0.002), anello(0.965, h * 0.155, 0.0)]
    fuori += [anello(0.80, h * 0.17, 0.002), anello(0.775, h * 0.18, 0.012)]
    y = [0.32, 0.62, 0.86, 0.97, 1.0]
    for t, k in zip(y, (0.74, 0.67, 0.55, 0.36, 0.12)):  # la conca arriva a due dita dal muro
        q = anello(k, h * (0.19 + 0.05 * t), 0.0)
        fuori.append(np.c_[q[:, 0], q[:, 1] * (1 - t) + 0.045 * t, q[:, 2]])
    corpo = loft("ceramica", fuori, piega=55)
    if volume(corpo) < 0:
        corpo = Pezzo(corpo.parte, corpo.v, corpo.f[:, ::-1], corpo.linee, corpo.piega)
    return [corpo, *piletta(0, 0.075, z0 + h * 0.265, 0.022), cilindro("rubinetteria", (0, 0, z1 - 0.018), (0, 0.055, z1 - 0.018), 0.011)]


def turca(l, p, z0, z1) -> list[Pezzo]:
    """Vaso alla turca a filo pavimento."""
    corpo = bordo(lambda d: rett(-l / 2 + d, l / 2 - d, d, p - d, 0.03), z1, 0.006, 1, 3)
    buco = [a_quota(ovale(0.18, p * 0.17, p * 0.40), z) for z in (z1 - 0.005, z1 + 0.0004)]
    pedane = [scatola("ceramica", s * l * 0.22 - 0.06, s * l * 0.22 + 0.06, p * 0.42, p * 0.80, z1 - 0.004, z1, 0.03, 0.002) for s in (-1, 1)]
    return [loft("ceramica", [a_quota(rett(-l / 2, l / 2, 0, p, 0.03), z0), *corpo]), loft("gomma", buco), *pedane]


def lavabo_colonna(l, p, z0, z1, **forma) -> list[Pezzo]:
    """Lavabo su colonna a terra."""
    pezzi = lavabo_sospeso(l, p, z1 - 0.10, z1, **{**forma, "sotto": forma.get("sotto", 0.17)})
    alto = z1 - forma.get("sotto", 0.17) + 0.03
    w, d = min(0.24, l * 0.42), min(0.24, p * 0.5)
    sez = []
    for t in np.linspace(0, 1, 9):
        k = 0.80 + 0.20 * (2 * t - 1) ** 2
        sez.append(a_quota(di(w * k, 0.02, 0.02 + d * k, 0.03, w * 0.5), z0 + (alto - z0) * t))
    return [*pezzi, loft("ceramica", [a_quota(di(w * 1.02, 0.02, 0.02 + d * 1.02, 0.03, w * 0.5), z0), *sez[1:]], piega=50)]


def lavamani(l, p, z0, z1) -> list[Pezzo]:
    """Lavamani rettangolare sospeso, per bagni piccoli."""
    m, dietro = min(0.035, l * 0.09), min(0.09, p * 0.30)

    def s(d):
        return rett(-l / 2 + d, l / 2 - d, d * 0.2, p - d, 0.012, 8)

    fondo, c = _catino_rett(-l / 2 + m, l / 2 - m, dietro, p - m, z1, min(0.10, (z1 - z0) - 0.025), min(0.04, l * 0.1))
    return [loft("ceramica", bordo(s, z0, 0.004, -1, 3) + bordo(s, z1, 0.005, 1, 4) + fondo, piega=48), *piletta(*c, fondo[-1][0, 2] - 0.001), *miscelatore(dietro * 0.5, z1, 0.13, dietro * 0.5 + 0.05)]


def mobile_doppio(l, p, z0, z1) -> list[Pezzo]:
    """Mobile con due catini integrati."""
    t = 0.020
    lw = min(0.52, l / 2 - 0.12)
    cat = [(s * l / 4, lw) for s in (-1, 1)]
    pezzi = [*_mobile(l - 0.006, p - 0.004, z0, z1 - t, 2, 2, vuoto=0.115), *_top_lavabo(l, 0, p, z1 - t, z1, cat)]
    for s in (-1, 1):
        pezzi += miscelatore(0.058, z1, 0.145, 0.115, s * l / 4)
    return pezzi


def lavatoio(l, p, z0, z1) -> list[Pezzo]:
    """Lavatoio per lavanderia: vasca profonda con strofinatoio e mobiletto."""
    f = p - 0.02
    zv = z1 - 0.055
    fuori = [a_quota(rett(-l / 2, l / 2, 0, p, 0.015), zv), *bordo(lambda d: rett(-l / 2 + d, l / 2 - d, d, p - d, 0.015), z1, 0.006, 1, 3)]
    fuori += _catino_rett(-l / 2 + 0.035, l / 2 - 0.035, 0.09, p - 0.035, z1, min(0.26, (z1 - z0) * 0.4), 0.04)[0]
    ante = max(1, round(l / 0.45))
    asse = [scatola("plastica", -l / 2 + 0.05, l / 2 - 0.05, p - 0.16, p - 0.155, z1 - 0.20, z1 - 0.012, 0.002)]
    return [loft("ceramica", fuori, piega=50), scatola("ante", -l / 2 + 0.004, l / 2 - 0.004, 0.0, f - 0.02, z0 + 0.08, zv, 0.001, 0.0008), *_frontali(l - 0.008, f - 0.02, z0 + 0.08, zv, 1, ante, "maniglia"),
            scatola("zoccolo", -l / 2 + 0.01, l / 2 - 0.01, 0.02, f - 0.05, z0, z0 + 0.081, 0.001), *asse, *miscelatore_alto(0.045, z1, 0.26, 0.18)]  # fmt: skip


# --- Vasche e docce ------------------------------------------------------------------------------


def vasca_angolare(l, p, z0, z1) -> list[Pezzo]:
    """Vasca ad angolo con fronte curvo: i due lati dritti stanno contro i muri."""

    def giro(d, fondo=0.0):
        a = np.linspace(0, np.pi / 2, 28)
        x = -l / 2 + d + (l - 2 * d) * np.cos(a) ** 0.72 * (1 - fondo * 0.0)
        y = d + (p - 2 * d) * np.sin(a) ** 0.72
        return np.vstack([np.c_[x, y], [[-l / 2 + d, d]]])

    est = [a_quota(giro(0.0), z0), *bordo(giro, z1, 0.012, 1, 4)]
    h = min(0.42, (z1 - z0) - 0.10)
    est += [a_quota(giro(0.075 + 0.0), z1 - 0.001)]
    for t in np.linspace(0.1, 1, 9):
        est.append(a_quota(giro(0.080 + 0.13 * t**3), z1 - h * np.sin(t * np.pi / 2) ** 0.8))
    x, y = -l / 2 + l * 0.42, p * 0.42
    return [loft("smalto", est, piega=50), *piletta(x, y, z1 - h + 0.0005, 0.035)]


def vasca_piedini(l, p, z0, z1) -> list[Pezzo]:
    """Vasca d'epoca con bordo a rullo e piedini."""
    h = z1 - z0
    b = 0.12 * min(1, h / 0.6)

    def s(k, pot=2.5):
        return ovale(l * k, p / 2 - p * k / 2, p / 2 + p * k / 2, pot, 64)

    est = [a_quota(s(0.62), z0 + b), a_quota(s(0.70), z0 + b + 0.02), a_quota(s(0.80), z0 + b + h * 0.12), a_quota(s(0.88), z0 + h * 0.55), a_quota(s(0.925), z1 - 0.045)]
    a = np.linspace(-np.pi / 2, np.pi * 0.9, 9)
    est += [a_quota(s(0.965 + 0.035 * np.cos(x)), z1 - 0.020 + 0.020 * np.sin(x)) for x in a]
    est += [a_quota(s(0.90 - 0.24 * t**2.5), z1 - 0.03 - (h - b - 0.06) * t) for t in np.linspace(0, 1, 8)]
    pezzi = [loft("smalto", est, piega=55), *piletta(l * 0.25, p / 2, z0 + b + 0.031, 0.03)]
    for sx in (-1, 1):
        for sy in (-1, 1):
            q = (sx * l * 0.27, p / 2 + sy * p * 0.27)
            via = percorso([(q[0], q[1], z0 + b + 0.05), (q[0] + sx * 0.03, q[1] + sy * 0.035, z0 + b * 0.55), (q[0] + sx * 0.02, q[1] + sy * 0.03, z0 + 0.018)], 0.02)
            pezzi.append(tubo("rubinetteria", via, np.linspace(0.020, 0.013, len(via)), 14))
            pezzi.append(tornito("rubinetteria", [(0.012, 0), (0.021, 0.006), (0.021, 0.014), (0.012, 0.022)], (q[0] + sx * 0.02, q[1] + sy * 0.03, z0), piega=60))
    return pezzi


def canalina(l, p, z0, z1) -> list[Pezzo]:
    """Canalina di scarico a pavimento per docce a filo."""
    pezzi = [scatola("rubinetteria", -l / 2, l / 2, 0, p, z0, z1, 0.002, 0.0005)]
    n = max(4, int(l / 0.035))
    x = np.linspace(-l / 2 + 0.03, l / 2 - 0.03, n)
    return pezzi + [scatola("nero", a - 0.010, a + 0.010, p * 0.25, p * 0.75, z1 - 0.0005, z1 + 0.0002, 0.002, 0.0001) for a in x]


def soffione_soffitto(l, p, z0, z1) -> list[Pezzo]:
    """Soffione tondo appeso al soffitto."""
    r = min(l, p) / 2
    return [tornito("rubinetteria", [(r * 0.97, 0), (r, 0.003), (r, 0.010), (0.03, 0.016), (0.014, 0.022)], (0, p / 2, z0), linee=(2,)), cilindro("rubinetteria", (0, p / 2, z0 + 0.02), (0, p / 2, z1 - 0.006), 0.011),
            cilindro("rubinetteria", (0, p / 2, z1 - 0.008), (0, p / 2, z1), 0.030)]  # fmt: skip


def sedile_doccia(l, p, z0, z1) -> list[Pezzo]:
    """Sedile ribaltabile, aperto."""
    s = min(0.030, (z1 - z0) * 0.5)
    doghe = 5
    w = (p - 0.03) / doghe
    pezzi = [scatola("plastica", -l / 2, l / 2, 0.03 + i * w + 0.003, 0.03 + (i + 1) * w - 0.003, z1 - s, z1, 0.006, 0.004) for i in range(doghe)]
    for x in (-l / 2 + 0.06, l / 2 - 0.06):
        pezzi += [scatola("rubinetteria", x - 0.018, x + 0.018, 0, 0.008, z0, z1, 0.004), scatola("rubinetteria", x - 0.010, x + 0.010, 0.004, p * 0.9, z1 - s - 0.012, z1 - s, 0.002)]
        pezzi.append(tubo("rubinetteria", [(x, 0.006, z0 + 0.01), (x, p * 0.62, z1 - s - 0.006)], 0.007, 10))
    return pezzi


def maniglione(l, p, z0, z1) -> list[Pezzo]:
    """Maniglione di sicurezza dritto."""
    z, r = (z0 + z1) / 2, min(0.016, (z1 - z0) / 2)
    y = p - r
    via = percorso([(-l / 2 + 0.035, 0, z), (-l / 2 + 0.035, y, z), (l / 2 - 0.035, y, z), (l / 2 - 0.035, 0, z)], 0.045)
    return [tubo("rubinetteria", via, r, 18), *(cilindro("rubinetteria", (x, 0, z), (x, 0.007, z), 0.035) for x in (-l / 2 + 0.035, l / 2 - 0.035))]


def maniglione_ribaltabile(l, p, z0, z1) -> list[Pezzo]:
    """Maniglione ribaltabile per bagno accessibile, abbassato."""
    r, x = 0.016, 0.0
    via = percorso([(x, 0.01, z1 - r), (x, p - r, z1 - r), (x, p - r, z0 + r + 0.03), (x, 0.01, z0 + r + 0.03)], 0.055)
    return [tubo("rubinetteria", via, r, 18), pannello("rubinetteria", -l / 2, l / 2, 0, 0.010, z0, z1, 0.012, 0.002)]


# --- Lavanderia e riscaldamento ------------------------------------------------------------------


def asciugatrice(l, p, z0, z1) -> list[Pezzo]:
    return lavatrice(l, p, z0, z1, asciugatrice=True)


def colonna_bucato(l, p, z0, z1) -> list[Pezzo]:
    """Asciugatrice sopra la lavatrice."""
    m = z0 + (z1 - z0) * 0.5
    return [*lavatrice(l, p, z0, m - 0.006), *lavatrice(l, p, m + 0.006, z1, asciugatrice=True), scatola("plastica", -l / 2 + 0.005, l / 2 - 0.005, 0.01, p - 0.03, m - 0.007, m + 0.007, 0.004)]


def piastra(l, p, z0, z1) -> list[Pezzo]:
    """Radiatore a piastra con griglia in alto."""
    n = max(4, round(l / 0.045))
    pezzi = [scatola("smalto", -l / 2, l / 2, p * 0.25, p - 0.006, z0, z1, 0.004, 0.003)]
    w = l / n
    pezzi += [pannello("smalto", -l / 2 + (i + 0.22) * w, -l / 2 + (i + 0.78) * w, p - 0.007, p, z0 + 0.03, z1 - 0.03, 0.006, 0.005) for i in range(n)]
    pezzi += [cilindro("smalto", (x, 0, z1 - 0.08), (x, p * 0.26, z1 - 0.08), 0.012) for x in (-l * 0.38, l * 0.38)]
    return pezzi + [cilindro("rubinetteria", (l / 2 - 0.03, p * 0.55, z0 - 0.0), (l / 2 - 0.03, p * 0.55, z0 + 0.04), 0.012)]


def radiatore_ghisa(l, p, z0, z1) -> list[Pezzo]:
    """Radiatore a colonne in ghisa."""
    n = max(2, round(l / 0.060))
    w = l / n
    pezzi, y = [], np.linspace(p * 0.20, p * 0.80, 3 if p > 0.13 else 2)
    r = min(w * 0.36, (y[1] - y[0]) * 0.46)
    for i in range(n):
        x = -l / 2 + (i + 0.5) * w
        for b in y:
            pezzi.append(tubo("smalto", [(x, b, z0 + 0.09), (x, b, z1 - 0.06)], r, 12))
        for z, a in ((z0 + 0.075, 0.035), (z1 - 0.045, 0.045)):
            pezzi.append(cuscino("smalto", x - w * 0.46, x + w * 0.46, 0.0, p, z - a, z + a, 0.02, 0.0).mosso((0, 0, 0)))
        if i in (0, n - 1):
            pezzi += [cilindro("smalto", (x, b, z0), (x, b, z0 + 0.05), r * 1.15) for b in (y[0], y[-1])]
    return pezzi


def ventilconvettore(l, p, z0, z1) -> list[Pezzo]:
    pezzi = [scatola("elettrodomestico", -l / 2, l / 2, 0, p, z0 + 0.06, z1, 0.02, 0.004), scatola("zoccolo", -l / 2 + 0.03, l / 2 - 0.03, 0.02, p - 0.03, z0, z0 + 0.061, 0.002)]
    n = 8
    return pezzi + [scatola("gola", -l / 2 + 0.05, l / 2 - 0.05, p * (0.20 + 0.07 * i), p * (0.235 + 0.07 * i), z1 - 0.0005, z1 + 0.0003, 0.001, 0.0001) for i in range(n)]


def caldaia(l, p, z0, z1) -> list[Pezzo]:
    """Caldaia murale con pannello comandi e raccordi."""
    pezzi = [scatola("elettrodomestico", -l / 2, l / 2, 0, p, z0 + 0.05, z1, 0.012, 0.004), pannello("display", -0.06, 0.06, p - 0.001, p + 0.001, z0 + 0.10, z0 + 0.15, 0.004, 0.0004)]
    pezzi += [cilindro("manopola", (x, p - 0.001, z0 + 0.125), (x, p + 0.012, z0 + 0.125), 0.016) for x in (-0.11, 0.11)]
    return pezzi + [cilindro("rubinetteria", (x, p * 0.4, z0), (x, p * 0.4, z0 + 0.055), 0.011) for x in np.linspace(-l * 0.32, l * 0.32, 5)]


# --- Accessori -----------------------------------------------------------------------------------


def specchio_tondo(l, p, z0, z1) -> list[Pezzo]:
    r, z = min(l, z1 - z0) / 2, (z0 + z1) / 2
    return [girato(tornito("bordo_specchio", [(r, 0), (r, p * 0.8)], (0, 0, 0)), "y").mosso((0, 0, z)), girato(tornito("specchio", [(r - 0.002, 0), (r - 0.002, p * 0.2)], (0, 0, 0)), "y").mosso((0, p * 0.8, z))]


def dispenser(l, p, z0, z1) -> list[Pezzo]:
    """Dosatore di sapone a parete."""
    zc = z1 - (z1 - z0) * 0.28
    return [tornito("ceramica", [(l * 0.44, 0), (l * 0.5, 0.004), (l * 0.5, (zc - z0) * 0.9), (l * 0.42, zc - z0)], (0, p - l / 2 - 0.0, z0), piega=50), scatola("rubinetteria", -0.010, 0.010, 0, p - l / 2, z0 + 0.03, z0 + 0.045, 0.002),
            cilindro("rubinetteria", (0, p - l / 2, zc), (0, p - l / 2, z1 - 0.008), 0.008), tubo("rubinetteria", [(0, p - l / 2, z1 - 0.008), (0, p, z1 - 0.012)], 0.005, 10)]  # fmt: skip


def scopino(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, p) / 2
    h = (z1 - z0) * 0.42
    return [tornito("ceramica", [(r * 0.94, 0), (r, 0.004), (r, h - 0.004), (r * 0.90, h), (r * 0.86, h - 0.01), (r * 0.5, h - 0.012)], (0, p / 2, z0), piega=45), cilindro("rubinetteria", (0, p / 2, z0 + h - 0.02), (0, p / 2, z1), 0.006),
            tornito("rubinetteria", [(0.0062, 0), (0.010, 0.004), (0.010, 0.016), (0.0062, 0.02)], (0, p / 2, z1 - 0.021), piega=60)]  # fmt: skip


def cestino(l, p, z0, z1) -> list[Pezzo]:
    r, h = min(l, p) / 2, z1 - z0
    return [tornito("rubinetteria", [(r * 0.94, 0), (r * 0.96, 0.012), (r * 0.96, h * 0.86), (r, h * 0.87), (r, h * 0.90), (r * 0.85, h * 0.97), (r * 0.4, h)], (0, p / 2, z0), linee=(2, 4), piega=45)]


def cesta(l, p, z0, z1) -> list[Pezzo]:
    """Portabiancheria."""
    c = z1 - 0.025
    pezzi = [scatola("piano_legno", -l / 2 + 0.005, l / 2 - 0.005, 0.005, p - 0.005, z0, c - 0.002, 0.02, 0.004), scatola("piano_legno", -l / 2, l / 2, 0, p, c, z1, 0.022, 0.005)]
    n = max(3, round((c - z0) / 0.045))
    return pezzi + [scatola("gola", -l / 2 + 0.03, l / 2 - 0.03, p - 0.0055, p - 0.0045, z0 + (i + 0.45) * (c - z0) / n, z0 + (i + 0.55) * (c - z0) / n, 0.0005, 0.0002) for i in range(n)]


def appendino(l, p, z0, z1) -> list[Pezzo]:
    """Barra con ganci."""
    n = max(1, round(l / 0.11))
    h = z1 - z0
    pezzi = [pannello("rubinetteria", -l / 2, l / 2, 0, 0.008, z1 - h * 0.45, z1, 0.003, 0.001)]
    for i in range(n):
        x = -l / 2 + (i + 0.5) * l / n
        via = percorso([(x, 0.006, z1 - h * 0.25), (x, p * 0.6, z0 + h * 0.10), (x, p - 0.006, z0 + h * 0.12), (x, p - 0.006, z0 + h * 0.55)], 0.010)
        pezzi.append(tubo("rubinetteria", via, 0.005, 10))
    return pezzi


def asciugacapelli(l, p, z0, z1) -> list[Pezzo]:
    """Asciugacapelli a parete con supporto."""
    zc = z1 - l * 0.42
    return [pannello("plastica", -l * 0.30, l * 0.30, 0, p * 0.35, z0, z1 - l * 0.2, 0.015, 0.004), cilindro("plastica", (-l / 2, p * 0.68, zc), (l / 2 - 0.02, p * 0.68, zc), min(p * 0.31, l * 0.30), 0.006),
            cilindro("nero", (l / 2 - 0.021, p * 0.68, zc), (l / 2, p * 0.68, zc), min(p * 0.26, l * 0.25), 0.003), tubo("plastica", [(-l * 0.12, p * 0.66, zc), (-l * 0.05, p * 0.60, z0 + 0.03)], 0.017, 14)]  # fmt: skip


def asciugamani(l, p, z0, z1) -> list[Pezzo]:
    """Asciugamani elettrico ad aria."""
    return [scatola("acciaio", -l / 2, l / 2, 0, p, z0, z1, min(l, p) * 0.18, 0.012), scatola("gola", -l * 0.28, l * 0.28, p * 0.30, p * 0.75, z0 - 0.0002, z0 + 0.0006, 0.004, 0.0001), pannello("gola", -l * 0.10, l * 0.10, p - 0.0006, p + 0.0002, z1 - 0.08, z1 - 0.05, 0.003, 0.0001)]


def cassetta_alta(l, p, z0, z1) -> list[Pezzo]:
    """Cassetta di scarico esterna a zaino o alta."""

    def s(d):
        return di(l - 2 * d, 0.0 + d * 0.2, p - d, 0.015, 0.045, 3.0, m=20)

    return [loft("plastica", bordo(s, z0, 0.014, -1, 4) + bordo(s, z1, 0.014, 1, 4)), pannello("plastica", -l * 0.13, l * 0.13, p - 0.002, p + 0.0, z0 + (z1 - z0) * 0.55, z0 + (z1 - z0) * 0.80, 0.006, 0.001)]


def rubinetto_muro(l, p, z0, z1) -> list[Pezzo]:
    """Rubinetto da parete con bocca lunga e leva."""
    z = z0 + (z1 - z0) * 0.55
    via = percorso([(-l * 0.22, 0.004, z), (-l * 0.22, p - 0.012, z), (-l * 0.22, p - 0.012, z0)], 0.014)
    return [pannello("rubinetteria", -l / 2, l / 2, 0, 0.005, z - 0.032, z + 0.032, 0.031, 0.001), tubo("rubinetteria", via, 0.011, 18), cilindro("rubinetteria", (l * 0.25, 0.004, z), (l * 0.25, 0.045, z), 0.020), tubo("rubinetteria", [(l * 0.25, 0.038, z), (l * 0.25, 0.042, z1)], 0.0055, 10)]


def lampada_specchio(l, p, z0, z1) -> list[Pezzo]:
    """Barra luminosa sopra lo specchio."""
    r = (z1 - z0) / 2
    return [scatola("rubinetteria", -0.035, 0.035, 0, p - 2 * r, z0 + r * 0.4, z1 - r * 0.4, 0.003), cilindro("paralume", (-l / 2 + 0.012, p - r, z0 + r), (l / 2 - 0.012, p - r, z0 + r), r, 0.002), *(cilindro("rubinetteria", (s * (l / 2 - 0.012), p - r, z0 + r), (s * l / 2, p - r, z0 + r), r, 0.002) for s in (-1, 1))]
