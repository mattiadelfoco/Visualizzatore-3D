"""Sanitari e accessori con forme realistiche, come reticoli di triangoli.

Servono al simulatore. Ogni funzione restituisce una lista di (vertici, triangoli) nel
riferimento dell'oggetto: x lungo la parete (0 = mezzeria), y sporgenza dal muro, z quota.
"""

from __future__ import annotations

import numpy as np

N = 96  # punti per ogni sezione


def uovo(w, y0, y1, z, dietro=5.0, davanti=2.0, colmo=0.45, n=N):
    """Sezione orizzontale di un sanitario: dietro squadrata, davanti tonda."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(a), np.sin(a)
    yc = y0 + (y1 - y0) * colmo
    e = np.where(s >= 0, 2 / davanti, 2 / dietro)
    x = w / 2 * np.sign(c) * np.abs(c) ** e
    y = yc + np.where(s >= 0, y1 - yc, yc - y0) * np.sign(s) * np.abs(s) ** e
    return np.c_[x, y, np.full(n, z)]


def rettangolo(w, y0, y1, z, r, n=N):
    """Rettangolo con spigoli raccordati di raggio r."""
    r = float(np.clip(r, 1e-4, 0.499 * min(w, y1 - y0)))
    k = n // 4
    a = np.linspace(0, np.pi / 2, k)
    p = []
    for i, (cx, cy) in enumerate(((w / 2 - r, y1 - r), (-w / 2 + r, y1 - r), (-w / 2 + r, y0 + r), (w / 2 - r, y0 + r))):
        p.append(np.c_[cx + r * np.cos(a + i * np.pi / 2), cy + r * np.sin(a + i * np.pi / 2)])
    p = np.vstack(p)
    return np.c_[p, np.full(len(p), z)]


def loft(sezioni, sotto=True, sopra=True):
    """Superficie che passa per sezioni chiuse con lo stesso numero di punti."""
    n, m = len(sezioni[0]), len(sezioni)
    v = [np.vstack(sezioni)]
    i = np.arange(n)
    j = (i + 1) % n
    f = []
    for k in range(m - 1):
        a, b = k * n, (k + 1) * n
        f += [np.c_[a + i, a + j, b + j], np.c_[a + i, b + j, b + i]]
    tot = n * m
    for serve, k in ((sotto, 0), (sopra, m - 1)):
        if serve:
            v.append(sezioni[k].mean(0, keepdims=True))
            f.append(np.c_[k * n + i, k * n + j, np.full(n, tot)])
            tot += 1
    return np.vstack(v), np.vstack(f).astype(int)


def _raccordo(crea, z, r, passi=6, verso=1):
    """Sezioni di uno spigolo arrotondato: crea(rientro, quota)."""
    a = np.linspace(0, np.pi / 2, passi)
    return [crea(r * (1 - np.cos(t)), z + verso * (r * np.sin(t) - r)) for t in a]


def scatola(w, y0, y1, z0, z1, r=0.004, bordo=0.003):
    def s(rientro, z):
        return rettangolo(w - 2 * rientro, y0 + rientro, y1 - rientro, z, max(r - rientro, 5e-4))

    return loft([s(0, z0), *_raccordo(s, z1, bordo)])


def tubo(punti, raggio, n=24):
    """Tubo tondo lungo una linea spezzata, con testate chiuse."""
    p = np.array(punti, float)
    t = np.gradient(p, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    rif = np.array([0, 0, 1.0]) if abs(t[0, 2]) < 0.9 else np.array([1.0, 0, 0])
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    sezioni = []
    for q, d in zip(p, t):
        e = np.cross(d, rif)
        e /= np.linalg.norm(e)
        f = np.cross(e, d)
        rif = f
        sezioni.append(q + raggio * (np.outer(np.cos(a), e) + np.outer(np.sin(a), f)))
    return loft(sezioni)


def _curva(p0, p1, p2, n=10):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2 = map(np.array, (p0, p1, p2))
    return (1 - t) ** 2 * p0 + 2 * t * (1 - t) * p1 + t**2 * p2


def rubinetto(y, z, alto=0.13, lungo=0.11, r=0.012):
    """Miscelatore: corpo, bocca curva e leva."""
    corpo = tubo([(0, y, z), (0, y, z + alto)], 0.021)
    bocca = tubo(_curva((0, y, z + alto * 0.75), (0, y + lungo * 0.6, z + alto * 1.0), (0, y + lungo, z + alto * 0.62)), r)
    leva = tubo([(0, y, z + alto), (0, y + 0.02, z + alto + 0.015), (0, y + 0.08, z + alto + 0.03)], 0.006)
    return [corpo, bocca, leva]


def _corpo_ceramica(w, p, z0, z1, sospeso, rientro_y=0.0):
    """Sezioni del corpo di WC e bidet, dal basso al bordo."""
    basso = 0.10 if sospeso else 0.0
    quote = np.linspace(0, 1, 12)
    sez = []
    for t in quote:
        g = t ** (0.55 if sospeso else 1.6)
        lw = w * ((0.52 if sospeso else 0.60) + (0.48 if sospeso else 0.40) * g)
        ly = p * ((0.50 if sospeso else 0.66) + (0.50 if sospeso else 0.34) * g)
        sez.append(uovo(lw, rientro_y, ly, z0 + (z1 - z0) * t, colmo=0.42 + basso * (1 - g)))
    return sez


def wc(w, p, z0, z1, sospeso=True, coperchio="chiuso", cassetta=False):
    """z1 è la quota del bordo superiore del sedile chiuso; p la sporgenza totale."""
    fuori = []
    dietro = 0.17 if cassetta else 0.0
    ceramica = z1 - 0.045
    corpo = _corpo_ceramica(w, p, z0, ceramica, sospeso)
    if coperchio == "chiuso":
        fuori.append(loft(corpo))
        inizio = dietro + 0.06

        def sedile(r, z):
            return uovo(w * 1.02 - 2 * r, inizio + r, p + 0.004 - r, z, dietro=6, colmo=0.40)

        fuori.append(loft([sedile(0.004, ceramica + 0.004), sedile(0, ceramica + 0.008), sedile(0, z1 - 0.020)]))
        cupola = [sedile(0.002, z1 - 0.018), *_raccordo(sedile, z1 - 0.004, 0.010)]
        cupola += [sedile(0.05, z1 - 0.002), sedile(0.10, z1)]
        fuori.append(loft(cupola))
        for s in (-1, 1):
            fuori.append(tubo([(s * 0.075, inizio - 0.022, ceramica), (s * 0.075, inizio - 0.022, ceramica + 0.028)], 0.014))
    else:  # tazza a vista: bordo, sedile ad anello e catino
        bordo = _raccordo(lambda r, z: uovo(w - 2 * r, 0 + r, p - r, z, colmo=0.42), ceramica, 0.012)
        catino = []
        for t in np.linspace(0, 1, 12):
            g = np.cos(t * np.pi / 2) ** 0.75
            catino.append(uovo((w - 0.10) * (0.32 + 0.68 * g), dietro + 0.13 + 0.05 * (1 - g), p - 0.055 - 0.20 * (1 - g), ceramica - 0.17 * t, dietro=2.6))
        fuori.append(loft([*corpo, *bordo, *catino]))

        def anello(r, z, e):
            return uovo(w * 1.0 - 2 * r - e, dietro + 0.08 + r + e / 2, p + 0.002 - r - e / 2, z, dietro=4)

        fuori.append(loft([anello(0, ceramica + 0.006, 0), *_raccordo(lambda r, z: anello(r, z, 0), ceramica + 0.024, 0.009), anello(0.045, ceramica + 0.022, 0.02), anello(0.05, ceramica + 0.006, 0.02)], False, False))
        # Coperchio alzato, appoggiato indietro.
        piano = uovo(w * 0.98, 0, p - dietro - 0.10, 0, dietro=6, colmo=0.40)
        a = np.radians(97)
        y, h = piano[:, 1], piano[:, 1]
        base = np.array([0, dietro + 0.085, ceramica + 0.03])
        faccia = np.c_[piano[:, 0], y * np.cos(a), h * np.sin(a)] + base
        spess = np.array([0, np.sin(a), -np.cos(a)]) * 0.016
        fuori.append(loft([faccia - spess / 2, faccia + spess / 2]))
    if cassetta:
        fuori.append(scatola(w * 0.98, 0.005, dietro - 0.01, ceramica, ceramica + 0.36, 0.03, 0.006))
        fuori.append(scatola(w * 1.02, 0.002, dietro - 0.002, ceramica + 0.362, ceramica + 0.395, 0.032, 0.012))
        fuori.append(tubo([(0, dietro / 2, ceramica + 0.394), (0, dietro / 2, ceramica + 0.402)], 0.022))
    return fuori


def bidet(w, p, z0, z1, sospeso=True):
    corpo = _corpo_ceramica(w, p, z0, z1 - 0.012, sospeso)
    bordo = _raccordo(lambda r, z: uovo(w - 2 * r, r, p - r, z, colmo=0.42), z1, 0.012)
    catino = []
    for t in np.linspace(0, 1, 12):
        g = np.cos(t * np.pi / 2) ** 0.6
        catino.append(uovo((w - 0.09) * (0.35 + 0.65 * g), 0.17 + 0.06 * (1 - g), p - 0.045 - 0.16 * (1 - g), z1 - 0.13 * t, dietro=2.6))
    return [loft([*corpo, *bordo, *catino]), *rubinetto(0.09, z1, 0.10, 0.10)]


def mobile_lavabo(w, p, z0, z1, catino="integrato", cassetti=2):
    """Mobile con cassetti, piano in ceramica e catino incassato o da appoggio."""
    fuori = []
    piano = z1 - 0.018
    fuori.append(scatola(w - 0.006, 0.0, p - 0.022, z0, piano, 0.002, 0.001))
    h = (piano - z0 - 0.004) / cassetti
    for i in range(cassetti):  # frontali separati da una fuga
        fuori.append(_sposta(scatola(w - 0.006, p - 0.0225, p - 0.004, z0 + i * h + 0.003, z0 + (i + 1) * h - 0.003, 0.002, 0.0015)))
        z = z0 + (i + 1) * h - 0.05
        fuori.append(tubo([(-0.08, p - 0.004, z), (-0.08, p + 0.014, z), (0.08, p + 0.014, z), (0.08, p - 0.004, z)], 0.005))

    def esterno(r, z):
        return rettangolo(w - 2 * r, r * 0.2, p - r, z, 0.012)

    if catino == "integrato":
        cw, cy0, cy1 = min(w - 0.12, 0.60), 0.115, p - 0.055
        cav = []
        for t in np.linspace(0, 1, 12):
            g = np.cos(t * np.pi / 2) ** 0.45
            cav.append(rettangolo(cw * (0.55 + 0.45 * g), cy0 + 0.05 * (1 - g), cy1 - 0.05 * (1 - g), z1 - 0.11 * t, 0.07 * g + 0.03))
        fuori.append(loft([esterno(0, piano), *_raccordo(esterno, z1, 0.005), *_raccordo(lambda r, z: rettangolo(cw + 0.016 - 2 * r, cy0 - 0.008 + r, cy1 + 0.008 - r, z, 0.09), z1, 0.006)[:1], *cav], sopra=True))
        fuori += rubinetto(0.065, z1, 0.14, 0.12)
        alto = z1
    else:  # ciotola da appoggio, ovale
        fuori.append(loft([esterno(0, piano), *_raccordo(esterno, z1, 0.004)]))
        a, b, hc = min(0.21, w / 2 - 0.05), 0.17, 0.13
        yc = 0.12 + b
        ang = np.linspace(0, 2 * np.pi, N, endpoint=False)

        def ovale(k, z):
            return np.c_[a * k * np.cos(ang), yc + b * k * np.sin(ang), np.full(N, z)]

        est = [ovale(0.62 + 0.38 * np.sin(t * np.pi / 2), z1 + hc * t) for t in np.linspace(0, 1, 10)]
        inte = [ovale((0.94) * (0.45 + 0.55 * np.cos(t * np.pi / 2) ** 0.7), z1 + hc - (hc - 0.02) * t) for t in np.linspace(0, 1, 10)]
        fuori.append(loft([*est, *inte]))
        fuori += rubinetto(0.055, z1, 0.24, 0.13)
        alto = z1 + hc
    return fuori, alto


def lavabo_sospeso(w, p, z1):
    """Lavabo in ceramica con fronte curvo e semicolonna."""
    sez = []
    for t in np.linspace(0, 1, 10):
        g = np.sin(t * np.pi / 2) ** 0.8
        sez.append(uovo(w * (0.45 + 0.55 * g), 0, p * (0.60 + 0.40 * g), z1 - 0.17 + 0.158 * t, dietro=9, davanti=2.8, colmo=0.35))
    bordo = _raccordo(lambda r, z: uovo(w - 2 * r, r * 0.2, p - r, z, dietro=9, davanti=2.8, colmo=0.35), z1, 0.012)
    cav = []
    for t in np.linspace(0, 1, 12):
        g = np.cos(t * np.pi / 2) ** 0.6
        cav.append(uovo((w - 0.10) * (0.4 + 0.6 * g), 0.13 + 0.05 * (1 - g), p - 0.045 - 0.08 * (1 - g), z1 - 0.12 * t, dietro=3, davanti=2.5))
    col = [uovo(0.17 - 0.03 * t, 0, 0.24 - 0.05 * t, z1 - 0.14 - 0.40 * t, dietro=9, davanti=2.2) for t in np.linspace(0, 1, 6)]
    return [loft([*sez, *bordo, *cav]), loft(col), *rubinetto(0.07, z1, 0.13, 0.11)]


def vasca(w, p, z1, fondo=0.12):
    """Vasca con pannelli e invaso a pareti inclinate e raccordate."""

    def est(r, z):
        return rettangolo(w - 2 * r, r * 0.2, p - r, z, 0.02)

    cav = []
    for t in np.linspace(0, 1, 16):
        g = np.cos(t * np.pi / 2) ** 0.35
        cav.append(rettangolo((w - 0.15) * (0.80 + 0.20 * g), 0.07 + 0.06 * (1 - g), p - 0.07 - 0.06 * (1 - g), z1 - (z1 - fondo) * t, 0.16 * (0.6 + 0.4 * g)))
    return [loft([est(0, 0), est(0, z1 - 0.012), *_raccordo(est, z1, 0.012), *cav])]


def piatto_doccia(w, p, z1):
    def est(r, z):
        return rettangolo(w - 2 * r, r, p - r, z, 0.02)

    cav = [rettangolo(w - 0.09 - 2 * r, 0.045 + r, p - 0.045 - r, z1 - q, 0.05) for r, q in ((0, 0), (0.008, 0.006), (0.02, 0.010))]
    sc = np.linspace(0, 2 * np.pi, 48, endpoint=False)
    piletta = [np.c_[0.055 * k * np.cos(sc), p * 0.5 + 0.055 * k * np.sin(sc), np.full(48, z1 - 0.010 + q)] for k, q in ((1, 0), (0.97, 0.005), (0.1, 0.006))]
    return [loft([est(0, 0), *_raccordo(est, z1, 0.004), *cav]), loft(piletta, False)]


def colonna_doccia(z1=2.12, y=0.055):
    asta = tubo([(0, y, 1.05), (0, y, z1 - 0.08), *_curva((0, y, z1 - 0.05), (0, y + 0.01, z1 + 0.02), (0, y + 0.10, z1 + 0.02), 8), (0, y + 0.36, z1 + 0.02)], 0.011)
    a = np.linspace(0, 2 * np.pi, 64, endpoint=False)
    disco = [np.c_[r * np.cos(a), y + 0.36 + r * np.sin(a), np.full(64, z)] for r, z in ((0.03, z1 + 0.02), (0.11, z1 + 0.006), (0.11, z1 - 0.004), (0.10, z1 - 0.006))]
    misc = tubo([(-0.14, y, 1.05), (0.14, y, 1.05)], 0.023)
    return [asta, loft(disco), misc, tubo([(0.0, 0.0, 1.05), (0.0, y, 1.05)], 0.013), tubo([(0, 0, z1 - 0.25), (0, y, z1 - 0.25)], 0.009)]


def termoarredo(w, z0, z1, dist, r=0.011):
    """Due collettori verticali e tubi orizzontali tondi."""
    y = dist
    fuori = [tubo([(s * (w / 2 - 0.016), y, z0), (s * (w / 2 - 0.016), y, z1)], 0.016) for s in (-1, 1)]
    quote, z, i = [], z0 + 0.03, 0
    while z < z1 - 0.02:
        quote.append(z)
        i += 1
        z += 0.042 if i % 6 else 0.12  # gruppi di tubi con un varco per gli asciugamani
    fuori += [tubo([(-w / 2 + 0.01, y + 0.012, z), (w / 2 - 0.01, y + 0.012, z)], r, 16) for z in quote]
    for s in (-1, 1):
        for z in (z0 + 0.12, z1 - 0.12):
            fuori.append(tubo([(s * (w / 2 - 0.05), 0, z), (s * (w / 2 - 0.05), y, z)], 0.009, 12))
    return fuori


def lavatrice(w, p, z1):
    fuori = [scatola(w, 0, p - 0.02, 0.012, z1, 0.012, 0.006), scatola(w - 0.01, p - 0.021, p - 0.008, 0.10, z1 - 0.13, 0.01, 0.004)]
    fuori.append(scatola(w - 0.01, p - 0.021, p - 0.006, z1 - 0.125, z1 - 0.01, 0.006, 0.004))
    a = np.linspace(0, 2 * np.pi, 64, endpoint=False)
    zc = z1 * 0.48

    def cerchio(r, y, cx=0.0, cz=zc):
        return np.c_[cx + r * np.cos(a), np.full(64, y), cz + r * np.sin(a)]

    fuori.append(loft([cerchio(0.175, p - 0.009), cerchio(0.172, p + 0.012), cerchio(0.150, p + 0.020), cerchio(0.125, p + 0.006), cerchio(0.10, p - 0.006), cerchio(0.02, p - 0.012)], False))
    fuori.append(loft([cerchio(0.026, p - 0.007, 0.0, z1 - 0.065), cerchio(0.024, p + 0.014, 0.0, z1 - 0.065)], False))
    return fuori


def placca(w, h, z, spess=0.011):
    """Piastra di scarico o placca elettrica a filo parete."""
    a = rettangolo(w, -h / 2, h / 2, 0, 0.012)

    def s(r, y):
        b = rettangolo(w - 2 * r, -h / 2 + r, h / 2 - r, 0, 0.012)
        return np.c_[b[:, 0], np.full(len(a), y), z + b[:, 1]]

    return [loft([s(0, 0), s(0, spess - 0.003), s(0.003, spess)], False)]


def portasalviette(w, z):
    return [tubo([(-w / 2, 0, z), (-w / 2, 0.07, z), (w / 2, 0.07, z), (w / 2, 0, z)], 0.008), *(tubo([(s * w / 2, 0, z), (s * w / 2, 0.008, z)], 0.025) for s in (-1, 1))]


def coprifilo(l, h, largo=0.07, spess=0.012):
    """Cornice attorno alla porta: l, h luce netta; x = 0 al centro del vano."""
    pezzi = [_sposta(scatola(largo, 0, spess, 0, h + largo, 0.002, 0.002), dx=s * (l / 2 + largo / 2)) for s in (-1, 1)]
    return [*pezzi, scatola(l + 0.001, 0, spess, h, h + largo, 0.002, 0.002)]


def maniglia(z=1.02, verso=1, y=0.0):
    rosetta = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    disco = loft([np.c_[r * np.cos(rosetta), np.full(40, q), z + r * np.sin(rosetta)] for r, q in ((0.026, y), (0.026, y + 0.007), (0.022, y + 0.009))], False)
    leva = tubo([(0, y, z), (0, y + 0.045, z), *_curva((0, y + 0.050, z), (0, y + 0.058, z), (verso * 0.02, y + 0.058, z), 6), (verso * 0.125, y + 0.056, z)], 0.009)
    return [disco, leva]


def infisso(l, z0, z1, y=0.0):
    """Telaio e anta di una finestra a un battente: y è il filo interno (negativo = rientrato)."""
    fuori = []
    for largo, a, b, m in ((0.06, y - 0.05, y, 0.0), (0.065, y - 0.045, y + 0.012, 0.045)):
        x0, q0, q1 = l / 2 - m, z0 + m, z1 - m
        for s in (-1, 1):
            fuori.append(_sposta(scatola(largo, a, b, q0, q1, 0.004, 0.001), dx=s * (x0 - largo / 2)))
        fuori.append(scatola(2 * x0 - 2 * largo + 0.001, a, b, q0, q0 + largo, 0.001, 0.002))
        fuori.append(scatola(2 * x0 - 2 * largo + 0.001, a, b, q1 - largo, q1, 0.001, 0.002))
    zm = (z0 + z1) / 2
    x = l / 2 - 0.045 - 0.0325
    fuori.append(_sposta(scatola(0.028, y + 0.012, y + 0.022, zm - 0.035, zm + 0.035, 0.008, 0.002), dx=x))
    fuori.append(tubo([(x, y + 0.02, zm), (x, y + 0.055, zm), (x, y + 0.058, zm - 0.02), (x, y + 0.056, zm - 0.12)], 0.009))
    return fuori


def _sposta(m, dx=0.0, dy=0.0, dz=0.0):
    return m[0] + np.array([dx, dy, dz]), m[1]


def ingombro(pezzi):
    v = np.vstack([p[0] for p in pezzi])
    return v.min(0), v.max(0)
