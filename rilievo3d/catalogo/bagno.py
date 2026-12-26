"""Sanitari, rubinetteria e arredo bagno."""

from __future__ import annotations

import numpy as np

from .forme import (Pezzo, a_quota, bordo, cilindro, di, loft, muovi, ovale, pannello, percorso, rett, scatola, tornito, tubo)  # fmt: skip

SEDILE = 0.042  # sedile e coperchio chiusi


def _morbido(t, e=2.0):
    return 1 - (1 - t) ** e


# --- Rubinetteria ----------------------------------------------------------------------------


def miscelatore(y, z, alto=0.145, sporge=0.115, x=0.0) -> list[Pezzo]:
    """Monocomando da piano: corpo, bocca curva, leva."""
    r = 0.0205
    p = [
        cilindro("rubinetteria", (x, y, z), (x, y, z + 0.005), r + 0.005),
        cilindro("rubinetteria", (x, y, z + 0.005), (x, y, z + alto * 0.80), r, 0.0015, 36),
        cilindro("rubinetteria", (x, y, z + alto * 0.815), (x, y, z + alto * 0.93), r, 0.002, 36),
    ]
    b = z + alto * 0.60
    via = percorso([(x, y + r * 0.6, b), (x, y + sporge, b + 0.012), (x, y + sporge, b - 0.012)], 0.016)
    p.append(tubo("rubinetteria", via, 0.0115, 20, 0.85))
    p.append(cilindro("rubinetteria", (x, y + sporge, b - 0.016), (x, y + sporge, b - 0.010), 0.0095))
    leva = percorso([(x, y - 0.004, z + alto * 0.93), (x, y + 0.012, z + alto * 0.985), (x, y + 0.088, z + alto * 1.0)], 0.014)
    p.append(tubo("rubinetteria", leva, np.linspace(0.0085, 0.0058, len(leva)), 16, 0.55))
    return p


def miscelatore_alto(y, z, alto=0.30, sporge=0.14, x=0.0) -> list[Pezzo]:
    p = [cilindro("rubinetteria", (x, y, z), (x, y, z + 0.006), 0.027), cilindro("rubinetteria", (x, y, z + 0.006), (x, y, z + alto * 0.93), 0.021, 0.002, 36)]
    b = z + alto * 0.84
    p.append(tubo("rubinetteria", percorso([(x, y + 0.012, b), (x, y + sporge, b + 0.012), (x, y + sporge, b - 0.014)], 0.016), 0.012, 20, 0.85))
    p.append(tubo("rubinetteria", percorso([(x, y - 0.004, z + alto * 0.93), (x, y + 0.01, z + alto * 0.985), (x, y + 0.085, z + alto)], 0.014), 0.007, 16, 0.55))
    return p


def piletta(x, y, z, r=0.032) -> list[Pezzo]:
    return [tornito("rubinetteria", [(r, 0), (r, 0.002), (r * 0.93, 0.0035), (r * 0.80, 0.0042), (r * 0.30, 0.0050)], (x, y, z), linee=(2,))]


# --- WC e bidet --------------------------------------------------------------------------------


# Parametri di forma: (minimo, abituale, massimo). L'abbinamento li regola sui punti misurati.
FORMA_VASO = {
    "tondo": (0.35, 0.60, 1.20),  # lunghezza della parte curva davanti, in larghezze
    "punta": (1.7, 2.15, 3.8),  # 2 = ellisse, oltre = più squadrato
    "base_l": (0.28, 0.62, 1.0),  # larghezza e lunghezza in basso rispetto al bordo
    "base_p": (0.38, 0.56, 1.0),
    "curva": (0.7, 2.6, 5.0),  # 1 = fianchi dritti, oltre = panciuti
    "piede": (0.7, 1.0, 2.6),  # oltre 1 il fianco parte dritto da terra e si allarga dopo
    "spalla": (0.006, 0.028, 0.150),  # raggio degli angoli verso il muro
}
# Rubinetto: distanza dal muro, altezza e sporgenza della bocca.
FORMA_RUBINETTO = {"rubinetto": (0.040, 0.066, 0.125), "rub_h": (0.09, 0.140, 0.26), "rub_s": (0.07, 0.112, 0.20)}
FORMA_CATINO = {
    "piano": (0.08, 0.135, 0.24),  # ripiano dietro, dove sta il rubinetto
    "bordo": (0.018, 0.033, 0.080),  # larghezza del bordo di lato e davanti
    "fronte": (0.018, 0.034, 0.095),
    "catino": (0.07, 0.135, 0.24),  # profondità
    "conca": (0.15, 0.52, 0.85),  # quanto si stringe verso il fondo
    "fondo": (1.0, 2.4, 4.0),  # come si stringe: 1 = a imbuto, 4 = pareti dritte
    "angoli": (0.08, 0.28, 0.48),  # raggio degli angoli dietro, in larghezze
}
FORMA_SEDILE = {"cerniera": (0.030, 0.058, 0.130), "alzata": (86.0, 96.0, 112.0)}  # distanza dal muro e inclinazione del coperchio alzato, gradi
FORMA_TERRA = {**FORMA_VASO, "base_l": (0.28, 0.74, 1.0), "base_p": (0.45, 0.78, 1.0), "curva": (0.7, 1.7, 5.0)}
FORMA_BIDET = {**FORMA_VASO, **FORMA_CATINO, **FORMA_RUBINETTO}
FORMA_BIDET_TERRA = {**FORMA_TERRA, **FORMA_CATINO, **FORMA_RUBINETTO}


def _tipici(forma, dati):
    return {k: float(dati.get(k, v[1])) for k, v in forma.items()}


def _vaso(l, y0, y1, z0, z1, sospeso, aperto=False, scarico=True, **forma) -> list[Pezzo]:
    """Corpo in ceramica dal basso al bordo; se aperto ha il catino (bidet, WC senza coperchio)."""
    f = _tipici({**(FORMA_VASO if sospeso else FORMA_TERRA), **FORMA_CATINO}, forma)
    lung = y1 - y0
    h = z1 - z0
    r_basso = 0.030 if sospeso else 0.006

    def sez(t, d=0.0):
        """Anello all'altezza t (0-1), rientrato di d."""
        g = _morbido(t ** f["piede"], f["curva"])
        davanti = y0 + lung * (f["base_p"] + (1 - f["base_p"]) * g)
        w = l * (f["base_l"] + (1 - f["base_l"]) * g)
        return di(w - 2 * d, y0 + (d if y0 > 0 else 0), davanti - d, f["spalla"], min(w * f["tondo"], (davanti - y0) * 0.94), f["punta"])

    quote = np.linspace(0, 1, 15)
    anelli = []
    for a in np.linspace(0, np.pi / 2, 6):  # spigolo arrotondato in basso, che segue già il fianco
        su = r_basso * (1 - np.cos(a))
        anelli.append(a_quota(sez(su / h, r_basso * (1 - np.sin(a))), z0 + su))
    anelli += [a_quota(sez(t), z0 + h * t) for t in quote if h * t > r_basso * 1.05 and h * (1 - t) > 0.012]
    anelli += bordo(lambda d: sez(1.0, d), z1, 0.007, 1, 4)
    if not aperto:
        return [loft("ceramica", anelli)]
    dentro = _catino(l, y0 + f["piano"], y1 - f["fronte"], f)
    anelli += bordo(lambda d: _allargato(dentro(0), d), z1, 0.006, 1, 3)[::-1]
    for t in np.linspace(0.08, 1, 11):
        anelli.append(a_quota(dentro(t), z1 - 0.006 - f["catino"] * np.sin(t * np.pi / 2) ** 0.9))
    fondo = anelli[-1].mean(0)
    return [loft("ceramica", anelli, piega=48), *(piletta(0, fondo[1], fondo[2] - 0.001, 0.030) if scarico else [])]


def _catino(l, y0, y1, f):
    """Anelli dell'interno: dal bordo (t=0) al fondo (t=1)."""
    w = l - 2 * f["bordo"]
    c = (y0 + y1) / 2

    def dentro(t):
        k = 1 - f["conca"] * t ** f["fondo"]
        q = di(w, y0, y1, w * f["angoli"], min(w * max(f["tondo"], 0.5), (y1 - y0) * 0.72), min(f["punta"], 2.6))
        return (q - [0, c]) * k + [0, c]

    return dentro


def _allargato(q, d):
    """Anello convesso scostato di d verso l'esterno."""
    t = np.roll(q, -1, 0) - np.roll(q, 1, 0)
    t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-12)
    return q + np.c_[t[:, 1], -t[:, 0]] * d


def _sedile(l, y0, y1, z, coperchio="chiuso", **forma) -> list[Pezzo]:
    """Sedile e coperchio avvolgenti; col coperchio alzato resta l'anello e si vede il catino."""
    f = _tipici({**FORMA_VASO, **FORMA_CATINO, **FORMA_SEDILE}, forma)

    def s(m, a=y0, b=y1, w=l):
        return lambda d: di(w - 2 * m - 2 * d, a + m + d, b - m - d, 0.030, min((w - 2 * m) * f["tondo"], (b - a) * 0.90), f["punta"])

    cerniere = [cilindro("rubinetteria", (x - 0.018, y0 - 0.004, z + 0.014), (x + 0.018, y0 - 0.004, z + 0.014), 0.009) for x in (-0.078, 0.078)]
    if coperchio == "alzato":
        dentro = _catino(l, y0 + 0.062, y1 - f["fronte"] - 0.012, {**f, "bordo": f["bordo"] + 0.014})(0)
        anello = bordo(s(0.0), z + 0.002, 0.003, -1, 3) + bordo(s(0.0), z + 0.022, 0.008, 1, 4)
        anello += bordo(lambda d: _allargato(dentro, d), z + 0.022, 0.007, 1, 3)[::-1] + [a_quota(dentro, z + 0.002)]
        # Coperchio appoggiato indietro, quasi verticale.
        lung = y1 - y0 - 0.012
        a = np.radians(f["alzata"])
        piano = s(0.0, 0.0, lung)(0.0)
        faccia = np.c_[piano[:, 0], y0 + 0.012 + piano[:, 1] * np.cos(a), z + 0.034 + piano[:, 1] * np.sin(a)]
        spesso = np.array([0, np.sin(a), -np.cos(a)]) * 0.017
        faccia[:, 1] -= min(0.0, (faccia[:, 1] - 0.017).min() - 0.003)  # mai dentro il muro
        return [loft("sedile", anello, piega=50), loft("sedile", [faccia - spesso / 2, faccia + spesso / 2], piega=50), *cerniere]
    basso = bordo(s(0.003), z + 0.002, 0.003, -1, 3) + bordo(s(0.003), z + 0.017, 0.003, 1, 3)
    alto = bordo(s(0.0), z + 0.0195, 0.003, -1, 3) + bordo(s(0.0), z + SEDILE - 0.003, 0.010, 1, 6)
    ult = alto[-1]
    c = ult.mean(0)
    for t in (0.7, 0.35):
        q = c + (ult - c) * [t, t, 1]
        q[:, 2] += 0.003 * (1 - t**2)
        alto.append(q)
    return [loft("sedile", basso), loft("sedile", alto, piega=50), *cerniere]


def _wc(l, p, z0, z1, sospeso, coperchio, forma):
    """z1 è la quota della seduta col coperchio chiuso, anche se è disegnato alzato."""
    z = z1 - SEDILE
    return [*_vaso(l, 0, p - 0.004, z0, z, sospeso, coperchio == "alzato", False, **forma), *_sedile(l - 0.004, forma.get("cerniera", 0.058), p, z, coperchio, **forma)]


def wc_sospeso(l, p, z0, z1, coperchio="chiuso", **forma) -> list[Pezzo]:
    return _wc(l, p, z0, z1, True, coperchio, forma)


def wc_terra(l, p, z0, z1, coperchio="chiuso", **forma) -> list[Pezzo]:
    return _wc(l, p, z0, z1, False, coperchio, forma)


def wc_monoblocco(l, p, z0, z1, seduta=0.43, coperchio="chiuso", cassetta=0.165, **forma) -> list[Pezzo]:
    """WC con cassetta appoggiata; z1 è la cima della cassetta."""
    z = min(seduta, z1 - 0.2) - SEDILE
    pc = min(cassetta, p * 0.36)
    w = min(l - 0.010, 0.40)

    def c(d):
        return di(w - 2 * d, 0.004 + d, pc - d, 0.012, 0.030, 3.2, m=20)

    def tetto(d):
        return di(w + 0.010 - 2 * d, 0.002 + d, pc + 0.005 - d, 0.012, 0.032, 3.2, m=20)

    corpo = bordo(c, z - 0.001, 0.004, -1, 3) + bordo(c, z1 - 0.032, 0.003, 1, 3)
    tappo = bordo(tetto, z1 - 0.030, 0.003, -1, 3) + bordo(tetto, z1 - 0.004, 0.010, 1, 5)
    if coperchio == "alzato":
        forma = {**forma, "piano": max(forma.get("piano", 0.0), pc + 0.10)}
    return [
        *_vaso(l, 0, p - 0.004, z0, z, False, coperchio == "alzato", False, **forma),
        *_sedile(l - 0.004, pc + forma.get("cerniera", 0.058) - 0.036, p, z, coperchio, **forma),
        loft("ceramica", corpo),
        loft("ceramica", tappo),
        cilindro("rubinetteria", (0, pc * 0.5, z1 - 0.005), (0, pc * 0.5, z1), 0.021, 0.0015, 36),
    ]


def bidet_sospeso(l, p, z0, z1, rubinetto=0.068, rub_h=0.125, rub_s=0.105, **forma) -> list[Pezzo]:
    """z1 è il bordo della ceramica; il rubinetto sta sopra."""
    return [*_vaso(l, 0, p, z0, z1, True, aperto=True, **forma), *miscelatore(rubinetto, z1, rub_h, rub_s)]


def bidet_terra(l, p, z0, z1, rubinetto=0.068, rub_h=0.125, rub_s=0.105, **forma) -> list[Pezzo]:
    return [*_vaso(l, 0, p, z0, z1, False, aperto=True, **forma), *miscelatore(rubinetto, z1, rub_h, rub_s)]


def placca(l, p, z0, z1) -> list[Pezzo]:
    """Placca di scarico a due tasti."""
    h = z1 - z0
    m = l * 0.085
    x = l / 2 - m
    corpo = pannello("placca", -l / 2, l / 2, 0, p, z0, z1, 0.008, 0.002)
    tasti = [pannello("placca", a, b, p - 0.001, p + 0.003, z0 + h * 0.17, z1 - h * 0.17, 0.006, 0.0012) for a, b in ((-x, x * 0.28), (x * 0.32, x))]
    return [corpo, *tasti]


# --- Lavabi -------------------------------------------------------------------------------------


def _catino_rett(x0, x1, y0, y1, z, prof, r=0.045, passi=10):
    """Anelli della vasca interna, dal bordo al fondo."""
    c = np.array([(x0 + x1) / 2, (y0 + y1) / 2])
    fuori = bordo(lambda d: rett(x0 - d, x1 + d, y0 - d, y1 + d, r + d, 8), z, 0.005, 1, 3)[::-1]
    base = rett(x0, x1, y0, y1, r, 8)
    for t in np.linspace(0.06, 1, passi):
        k = 1 - 0.10 * t - 0.24 * t**7
        q = (base - c) * k + c
        fuori.append(a_quota(q, z - 0.005 - prof * (t if t < 0.75 else 0.75 + 0.25 * np.sin((t - 0.75) / 0.25 * np.pi / 2))))
    ult = fuori[-1]
    for t in (0.5, 0.14):
        q = ult.copy()
        q[:, :2] = c + (ult[:, :2] - c) * t
        q[:, 2] -= 0.004 * (1 - t)
        fuori.append(q)
    return fuori, c


def _top_lavabo(l, y0, p, z0, z1, catini, r=0.012, parte="ceramica") -> list[Pezzo]:
    """Piano in ceramica con uno o due catini integrati. catini: (x centro, larghezza)."""
    pezzi = []
    tagli = [-l / 2, *((a[0] + b[0]) / 2 for a, b in zip(catini, catini[1:])), l / 2]
    for (xc, w), a, b in zip(catini, tagli, tagli[1:]):
        def s(d, a=a, b=b):
            # Il raccordo c'è solo sugli angoli esterni.
            sin, des = a == -l / 2, b == l / 2
            raggi = (r if des else 1e-4, r if sin else 1e-4, 0.002, 0.002)
            return rett(a + (d if sin else 0), b - (d if des else 0), y0 + d, p - d, raggi, 8)

        sezioni = bordo(s, z0, 0.003, -1, 3) + bordo(s, z1, 0.005, 1, 4)
        fondo, c = _catino_rett(xc - w / 2, xc + w / 2, y0 + 0.115, p - 0.060, z1, min(0.105, (z1 - z0) + 0.085))
        n = len(sezioni)
        pezzi.append(loft(parte, sezioni + fondo, piega=48, sotto=False))  # sotto c'è il mobile
        pezzi += piletta(*c, fondo[-1][0, 2] - 0.001)
        pezzi.append(tornito("rubinetteria", [(0.011, 0), (0.011, 0.002), (0.008, 0.003)], (xc, y0 + 0.1195, z1 - 0.040), (0, 1, 0)))
    return pezzi


def _frontali(l, y, z0, z1, file, colonne, presa="gola", parte="ante") -> list[Pezzo]:
    """Cassetti o ante con fughe di 3 mm; presa: gola | maniglia | pomolo."""
    fuori = []
    fuga, g = 0.003, (0.022 if presa == "gola" else 0.0)
    hh = (z1 - z0) / file
    ll = l / colonne
    for i in range(file):
        a, b = z0 + i * hh + fuga / 2, z0 + (i + 1) * hh - fuga / 2 - g
        for j in range(colonne):
            x0, x1 = -l / 2 + j * ll + fuga / 2, -l / 2 + (j + 1) * ll - fuga / 2
            fuori.append(pannello(parte, x0, x1, y, y + 0.019, a, b, 0.0, 0.0012))
            m = (x0 + x1) / 2
            if presa == "maniglia":
                w = min(0.16, ll * 0.4)
                fuori.append(tubo("maniglie", percorso([(m - w / 2, y + 0.018, b - 0.045), (m - w / 2, y + 0.048, b - 0.045), (m + w / 2, y + 0.048, b - 0.045), (m + w / 2, y + 0.018, b - 0.045)], 0.008), 0.005, 12))
            elif presa == "pomolo":
                fuori.append(tornito("maniglie", [(0.006, 0), (0.006, 0.012), (0.013, 0.016), (0.014, 0.022), (0.010, 0.026)], (m, y + 0.019, b - 0.05), (0, 1, 0)))
    return fuori


def _mobile(l, p, z0, z1, file=2, colonne=1, presa="gola", vuoto=0.0) -> list[Pezzo]:
    """vuoto: quanto spazio lasciare in alto, dentro il mobile, per il catino."""
    corpo = scatola("ante", -l / 2, l / 2, 0.0, p - 0.021, z0, z1, 0.0008, 0.0008)
    if presa == "gola":  # il rientro scuro dietro alle gole
        corpo = scatola("ante", -l / 2, l / 2, 0.0, p - 0.045, z0, z1 - vuoto, 0.0008, 0.0008)
        fianchi = [scatola("ante", x, x + 0.018, p - 0.046, p - 0.021, z0, z1, 0.0008, 0.0008) for x in (-l / 2, l / 2 - 0.018)]
        fondo = scatola("ante", -l / 2, l / 2, p - 0.046, p - 0.021, z0, z0 + 0.018, 0.0008, 0.0008)
        scuro = scatola("gola", -l / 2 + 0.018, l / 2 - 0.018, p - 0.0455, p - 0.044, z0 + 0.018, z1, 0.0004, 0.0003)
        if vuoto:
            fianchi += [scatola("ante", x, x + 0.018, 0.0, p - 0.046, z1 - vuoto, z1, 0.0008, 0.0008) for x in (-l / 2, l / 2 - 0.018)]
        return [corpo, *fianchi, fondo, scuro, *_frontali(l, p - 0.020, z0, z1, file, colonne, presa)]
    return [corpo, *_frontali(l, p - 0.020, z0, z1, file, colonne, presa)]


def _due_vasche(l, vasche, soglia) -> bool:
    """Quanti catini: lo dice il rilievo; se non si sa, dipende dalla larghezza."""
    return l >= 0.9 and vasche == "due" if vasche in ("una", "due") else l >= soglia


def mobile_lavabo(l, p, z0, z1, cassetti=2, vasche="automatico") -> list[Pezzo]:
    """Mobile sospeso con lavabo integrato; z1 è il piano del lavabo."""
    top = 0.018
    doppio = _due_vasche(l, vasche, 1.35)
    w = min(0.56, l / (2 if doppio else 1) - 0.10)
    catini = [(-l / 4, w), (l / 4, w)] if doppio else [(0.0, w if l < 0.9 else 0.58)]
    pezzi = [*_mobile(l - 0.006, p - 0.004, z0, z1 - top, cassetti, 2 if doppio else 1, vuoto=0.115), *_top_lavabo(l, 0, p, z1 - top, z1, catini)]
    for x, _ in catini:
        pezzi += miscelatore(0.062, z1, x=x)
    return pezzi


FORMA_CIOTOLA = {"ciotola": (0.08, 0.13, 0.20), "ciotola_l": (0.28, 0.42, 0.65), "ciotola_p": (0.26, 0.40, 0.48), "ciotola_y": (0.02, 0.035, 0.12), "rubinetto": (0.040, 0.052, 0.10), "becco": (0.05, 0.17, 0.26)}


def mobile_ciotola(l, p, z0, z1, vasche="automatico", **forma) -> list[Pezzo]:
    """Mobile con piano e lavabo da appoggio; z1 è il piano del mobile."""
    f = _tipici(FORMA_CIOTOLA, forma)
    ciotola, ry = f["ciotola"], f["rubinetto"]
    top = 0.040
    doppio = _due_vasche(l, vasche, 1.35)
    d = f["ciotola_l"]
    dy = min(f["ciotola_p"], p - 0.05)
    pezzi = [*_mobile(l - 0.004, p - 0.002, z0, z1 - top, 2 if z1 - z0 > 0.38 else 1, 2 if doppio else 1), scatola("piano", -l / 2, l / 2, 0, p, z1 - top, z1, 0.003, 0.0015)]
    for x in ((-l / 4, l / 4) if doppio else (0.0,)):
        c = (x, p - f["ciotola_y"] - dy / 2)
        fuori = [(0.60, 0.0), (0.66, 0.002), (0.72, 0.010), (0.83, 0.035), (0.92, 0.070), (0.975, 0.105), (0.99, 0.95 * ciotola), (0.994, ciotola - 0.001)]
        prof = [(d / 2 * k, z) for k, z in fuori] + [(d / 2 - 0.006, ciotola)]
        dentro = [(d / 2 - 0.0095, ciotola - 0.002), (d / 2 * 0.93, ciotola * 0.75), (d / 2 * 0.86, ciotola * 0.50), (d / 2 * 0.74, ciotola * 0.27), (d / 2 * 0.55, 0.018), (d / 2 * 0.30, 0.013), (0.03, 0.011)]
        vaso = tornito("ceramica", prof + dentro, (*c, z1), n=64, linee=(0, 8), piega=55)
        vaso.v[:, 1] = c[1] + (vaso.v[:, 1] - c[1]) * dy / d  # da tonda a ovale
        pezzi.append(vaso)
        pezzi += piletta(*c, z1 + 0.011)
        pezzi += miscelatore_alto(ry, z1, ciotola + f["becco"], max(0.10, c[1] - ry - 0.03), x)
    return pezzi


FORMA_LAVABO = {
    "tondo": (0.15, 0.36, 0.95),
    "punta": (1.8, 2.7, 6.0),
    "sotto": (0.07, 0.15, 0.30),  # altezza del corpo in ceramica
    "base_l": (0.30, 0.52, 0.97),
    "curva": (0.7, 2.4, 5.0),
    "piano": (0.05, 0.125, 0.20),
    "bordo": (0.020, 0.050, 0.120),
    "fronte": (0.018, 0.045, 0.100),
    "catino": (0.05, 0.115, 0.19),
    "conca": (0.15, 0.62, 0.88),
    "fondo": (1.0, 2.6, 5.0),
    "spalla": (0.006, 0.020, 0.200),
    "angoli": (0.05, 0.14, 0.48),
    "colonna_l": (0.10, 0.20, 0.30),  # semicolonna sotto il lavabo
    "colonna_p": (0.10, 0.215, 0.34),
    **FORMA_RUBINETTO,
}


def lavabo_sospeso(l, p, z0, z1, **forma) -> list[Pezzo]:
    """Lavabo in ceramica con semicolonna."""
    f = _tipici(FORMA_LAVABO, forma)
    h = f["sotto"]

    def davanti(w, y):
        return min(w * f["tondo"], y * 0.94)

    def s(t):
        k = f["base_l"] + (1 - f["base_l"]) * _morbido(t, f["curva"])
        return di(l * k, 0, p * k, f["spalla"], davanti(l * k, p * k), f["punta"], m=40)

    anelli = [a_quota(s(t), z1 - h + h * t) for t in np.linspace(0, 0.94, 11)]
    anelli += bordo(lambda d: di(l - 2 * d, 0, p - d, f["spalla"], davanti(l, p), f["punta"], m=40), z1, 0.007, 1, 4)
    y0, y1 = f["piano"], p - f["fronte"]
    w = l - 2 * f["bordo"]
    base = di(w, y0, y1, w * f["angoli"], min(w * f["tondo"], (y1 - y0) * 0.80), min(f["punta"], 3.2), m=40)
    c = np.array([0, y0 + (y1 - y0) * 0.5])
    anelli += bordo(lambda d: _allargato(base, d), z1, 0.006, 1, 3)[::-1]
    # Lo spessore della ceramica: il catino non esce mai dal guscio di sotto.
    fuori = s(1.0)
    giro = np.argsort(np.arctan2(fuori[:, 1], fuori[:, 0]))
    ang, lontano = np.arctan2(fuori[giro, 1], fuori[giro, 0]), np.hypot(*fuori[giro].T)
    for t in np.linspace(0.08, 1, 11):
        q = (base - c) * (1 - f["conca"] * t ** f["fondo"]) + c
        k = np.hypot(*q.T) / np.interp(np.arctan2(q[:, 1], q[:, 0]), ang, lontano)
        k = np.clip((k - f["base_l"]) / (1 - f["base_l"]), 0, 1)
        guscio = z1 - h + h * (1 - (1 - k) ** (1 / f["curva"])) + 0.012
        anelli.append(a_quota(q, np.minimum(np.maximum(z1 - 0.006 - f["catino"] * np.sin(t * np.pi / 2) ** 0.85, guscio), z1 - 0.007)))
    pezzi = [loft("ceramica", anelli, piega=50), *piletta(*c, anelli[-1][:, 2].mean() - 0.001), *miscelatore(f["rubinetto"], z1, f["rub_h"], f["rub_s"])]
    if z0 < z1 - h - 0.06:  # semicolonna o colonna
        w, pc = min(f["colonna_l"], l * 0.6), min(f["colonna_p"], p * 0.9)
        q = [a_quota(di(w * (0.86 + 0.14 * t), 0, pc * (0.80 + 0.20 * t), 0.015, w * 0.5), z) for t, z in zip(np.linspace(0, 1, 6), np.linspace(z0 + 0.012, z1 - h + 0.03, 6))]
        pezzi.append(loft("ceramica", bordo(lambda d: di(w * 0.86 - 2 * d, 0, pc * 0.80 - d, 0.015, w * 0.43), z0, 0.012, -1, 4)[:-1] + q))
    return pezzi


# --- Vasche e docce --------------------------------------------------------------------------


FORMA_VASCA = {
    "bordo": (0.035, 0.062, 0.130),  # davanti e dietro
    "rientro": (0.0, 0.008, 0.035),  # del pannello rispetto al bordo
    "testa": (0.035, 0.072, 0.160),  # ai due capi
    "raggio": (0.04, 0.105, 0.24),
    "catino": (0.28, 0.42, 0.55),
    "schiena_sx": (0.02, 0.26, 0.42),  # inclinazione dei due capi, in metri dal bordo al fondo
    "schiena_dx": (0.02, 0.075, 0.42),
    "fianchi": (0.01, 0.060, 0.14),
}


def vasca_incasso(l, p, z0, z1, gruppo="parete", **forma) -> list[Pezzo]:
    """Vasca rettangolare pannellata."""
    f = _tipici(FORMA_VASCA, forma)
    b, rg = f["bordo"], f["raggio"]

    def s(d):
        return rett(-l / 2 + d, l / 2 - d, d * 0.0, p - d, (0.012, 0.012, 0.004, 0.004), 8)

    bordo_basso = 0.045
    sez = bordo(s, z1 - bordo_basso, 0.003, -1, 2) + bordo(s, z1, 0.007, 1, 4)
    n = len(sez)
    x0, x1, y0, y1 = -l / 2 + f["testa"], l / 2 - f["testa"], b, p - b
    sez += bordo(lambda d: rett(x0 - d, x1 + d, y0 - d, y1 + d, rg + d, 8), z1, 0.009, 1, 4)[::-1]
    prof = min(f["catino"], z1 - 0.06)
    for t in np.linspace(0.05, 1, 14):
        k = 0.5 * (1 - np.cos(np.pi * min(t, 1)))
        piega = max(0, (t - 0.80) / 0.20)
        cala = z1 - 0.009 - prof * (t if t < 0.80 else 0.80 + 0.20 * np.sin(piega * np.pi / 2))
        e = 0.055 * (1 - np.cos(piega * np.pi / 2))
        sx, dx = (f[n] * (k if f[n] > 0.12 else t) for n in ("schiena_sx", "schiena_dx"))  # uno schienale è curvo, un capo ripido è dritto
        sez.append(a_quota(rett(x0 + sx + e, x1 - dx - e, y0 + f["fianchi"] * t + e, y1 - f["fianchi"] * t - e, rg, 8), cala))
    m = len(sez) - 1
    corpo = loft("ceramica", sez, piega=50, sotto=False)
    xs = x1 - f["schiena_dx"] - 0.055 - 0.13 if f["schiena_dx"] <= f["schiena_sx"] else x0 + f["schiena_sx"] + 0.185
    pannelli = [
        pannello("pannello", -l / 2 + f["rientro"], l / 2 - f["rientro"], p - f["rientro"] - 0.014, p - f["rientro"], z0, z1 - bordo_basso, 0, 0.001),
        scatola("pannello", -l / 2 + f["rientro"] + 0.0005, -l / 2 + f["rientro"] + 0.0145, 0.0, p - f["rientro"] - 0.014, z0, z1 - bordo_basso, 0.001, 0.001),
        scatola("pannello", l / 2 - f["rientro"] - 0.0145, l / 2 - f["rientro"] - 0.0005, 0.0, p - f["rientro"] - 0.014, z0, z1 - bordo_basso, 0.001, 0.001),
        scatola("pannello", -l / 2 + 0.022, l / 2 - 0.022, 0.0, 0.010, z0, z1 - bordo_basso, 0.001, 0.001),
    ]
    scarico = [
        *piletta(xs, p / 2, sez[m][0, 2] - 0.0005, 0.035),
        tornito("rubinetteria", [(0.034, 0), (0.034, 0.004), (0.028, 0.008), (0.010, 0.010)], (x1 - 0.016, p / 2, z1 - 0.115), (-1, 0, 0.12)),
        *(bocca_vasca(0.0, z1 + 0.11) if gruppo == "parete" else []),
    ]
    return [corpo, *pannelli, *scarico]


def bocca_vasca(x, z) -> list[Pezzo]:
    """Gruppo vasca a parete con doccetta."""
    p = [cilindro("rubinetteria", (x + s * 0.075, 0, z), (x + s * 0.075, 0.012, z), 0.032) for s in (-1, 1)]
    p += [cilindro("rubinetteria", (x + s * 0.075, 0.012, z), (x + s * 0.075, 0.055, z), 0.014) for s in (-1, 1)]
    p.append(cilindro("rubinetteria", (x - 0.115, 0.058, z), (x + 0.115, 0.058, z), 0.021, 0.003))
    p.append(tubo("rubinetteria", percorso([(x, 0.07, z - 0.012), (x, 0.175, z - 0.016), (x, 0.178, z - 0.040)], 0.018), 0.0125, 18))
    p.append(tubo("rubinetteria", percorso([(x, 0.060, z + 0.018), (x, 0.066, z + 0.034), (x, 0.125, z + 0.045)], 0.012), 0.006, 14, 0.6))
    return p


def vasca_libera(l, p, z0, z1) -> list[Pezzo]:
    """Vasca freestanding ovale."""
    def s(k, rientro=0.0):
        return ovale(l * k[0] - 2 * rientro, p / 2 - p * k[1] / 2 + rientro, p / 2 + p * k[1] / 2 - rientro, 2.5, 88)

    h = z1 - z0
    fuori = bordo(lambda d: s((0.80, 0.74), d), z0, 0.012, -1, 4)
    for t in np.linspace(0.06, 0.96, 12):
        fuori.append(a_quota(s((0.80 + 0.20 * t**1.8, 0.74 + 0.26 * t**1.6)), z0 + h * t))
    cima = bordo(lambda d: s((1, 1), d), z1, 0.010, 1, 5)
    n = len(fuori) + 3
    fuori += cima
    prof = min(0.44, h - 0.10)
    for t in np.linspace(0.0, 1, 14):
        k = 0.022 + 0.10 * t + 0.16 * max(0, (t - 0.72) / 0.28) ** 2
        z = z1 - 0.004 - prof * np.sin(t * np.pi / 2) ** 1.05
        q = (z - z0) / h  # il guscio si stringe verso terra: l'invaso resta sempre due centimetri più dentro
        kx, ky = max(k * 1.25, l * 0.10 * (1 - q**1.8) + 0.022), max(k, p * 0.13 * (1 - q**1.6) + 0.022)
        fuori.append(a_quota(ovale(l - 2 * kx, ky, p - ky, 2.5, 88), z))
    return [loft("ceramica", fuori, piega=55), *piletta(0, p / 2, z1 - 0.004 - prof - 0.0005, 0.035)]


def piatto_doccia(l, p, z0, z1, incavo=0.010) -> list[Pezzo]:
    """Piatto rettangolare con bordo e pendenza verso la piletta; z1 è il bordo."""
    h = max(z1 - z0, 0.012)

    def s(d):
        return rett(-l / 2 + d, l / 2 - d, d, p - d, 0.006, 5)

    b = 0.035
    sez = bordo(s, z0, 0.002, -1, 2) + bordo(s, z1, 0.004, 1, 3)
    n = len(sez)
    giu = max(min(incavo, h * 0.45), 0.001)
    sez += [a_quota(rett(-l / 2 + b, l / 2 - b, b, p - b, 0.03, 5), z1), a_quota(rett(-l / 2 + b + 0.018, l / 2 - b - 0.018, b + 0.018, p - b - 0.018, 0.045, 5), z1 - giu * 0.55)]
    lungo = l >= p
    c = np.array([0, p * 0.5])
    dren = rett(-0.06, 0.06, c[1] - 0.06, c[1] + 0.06, 0.012, 5) if lungo else rett(-0.06, 0.06, p * 0.5 - 0.06, p * 0.5 + 0.06, 0.012, 5)
    sez.append(a_quota(dren, z1 - giu))
    griglia = scatola("rubinetteria", -0.058, 0.058, c[1] - 0.058, c[1] + 0.058, z1 - giu - 0.001, z1 - giu + 0.0025, 0.010, 0.001)
    return [loft("piatto", sez, piega=60), griglia]


def piatto_angolare(l, p, z0, z1) -> list[Pezzo]:
    """Piatto semicircolare da angolo: lo spigolo retto è dietro a sinistra."""
    r = min(0.55, 0.62 * min(l, p))

    def s(d):
        return rett(-l / 2 + d, l / 2 - d, d, p - d, (r - d, 0.004, 0.004, 0.004), 22)

    giu = min(0.012, (z1 - z0) * 0.45)
    sez = bordo(s, z0, 0.002, -1, 2) + bordo(s, z1, 0.004, 1, 3)
    n = len(sez)
    sez += [a_quota(s(0.04), z1), a_quota(s(0.06), z1 - giu * 0.6)]
    c = np.array([-l * 0.02, p * 0.48])
    q = s(0.06)
    sez.append(a_quota((q - c) * 0.12 + c, z1 - giu))
    return [loft("piatto", sez, piega=60), tornito("rubinetteria", [(0.055, 0), (0.055, 0.003), (0.045, 0.0045)], (*c, z1 - giu))]


def lastra(l, p, z0, z1) -> list[Pezzo]:
    """Parete fissa in vetro da 8 mm con profilo a muro; l è la lunghezza."""
    m = p / 2
    return [
        scatola("vetro", -l / 2 + 0.012, l / 2, m - 0.004, m + 0.004, z0 + 0.006, z1, 0.001, 0.0008),
        scatola("profili", -l / 2, -l / 2 + 0.025, m - 0.010, m + 0.010, z0, z1, 0.0015, 0.001),
        scatola("profili", -l / 2 + 0.025, l / 2, m - 0.008, m + 0.008, z0, z0 + 0.010, 0.001, 0.001),
    ]


def box_doccia(l, p, z0, z1, lati="fronte", apre="destra") -> list[Pezzo]:
    """Cabina in vetro sul filo del piatto. lati: quali sono chiusi dal vetro (gli altri sono muro)."""
    chiusi = lati.split("+")
    s, a = 0.014, 0.022
    pezzi = []

    def parete(x0, x1, y, giro_porta):
        porta = min(0.70, (x1 - x0) * 0.58) if giro_porta else 0
        xm = (x1 - porta) if apre == "destra" else (x0 + porta)
        fisso = (x0, xm) if apre == "destra" else (xm, x1)
        mobile = (xm, x1) if apre == "destra" else (x0, xm)
        fuori = [scatola("vetro", fisso[0] + 0.006, fisso[1] - 0.002, y - 0.004, y + 0.004, z0 + 0.012, z1, 0.0008, 0.0006)]
        if porta:
            fuori.append(scatola("vetro", mobile[0] + 0.002, mobile[1] - 0.010, y - 0.004, y + 0.004, z0 + 0.014, z1 - 0.004, 0.0008, 0.0006))
            xh = mobile[0] + 0.055 if apre == "destra" else mobile[1] - 0.055
            for v in (-1, 1):
                fuori.append(tubo("profili", percorso([(xh, y + v * 0.003, 1.00), (xh, y + v * 0.040, 1.00), (xh, y + v * 0.040, 1.22), (xh, y + v * 0.003, 1.22)], 0.012), 0.0065, 14))
        fuori += [scatola("profili", x - a / 2, x + a / 2, y - 0.011, y + 0.011, z0, z1, 0.002, 0.001) for x in (x0 + a / 2, x1 - a / 2)]
        fuori.append(scatola("profili", x0 + a, x1 - a, y - 0.008, y + 0.008, z0, z0 + 0.012, 0.001, 0.001))
        return fuori

    porta_su = "fronte" if "fronte" in chiusi else chiusi[0]
    if "fronte" in chiusi:
        pezzi += parete(-l / 2 + s * 0.3, l / 2 - s * 0.3, p - s, porta_su == "fronte")
    for lato, x, giro in (("sinistra", -l / 2 + s, 90), ("destra", l / 2 - s, 90)):
        if lato in chiusi:
            q = parete(0.0, p - (s if "fronte" in chiusi else 0) - 0.002, 0.0, porta_su == lato)
            pezzi += muovi(q, (x, 0, 0), giro)
    return pezzi


def colonna_doccia(l, p, z0, z1, soffione=None) -> list[Pezzo]:
    """Asta con miscelatore, soffione e doccetta. z0: miscelatore, z1: soffione."""
    y = 0.062
    d = min(l, 0.25) if soffione is None else soffione
    zm = max(z0 + 0.05, z1 - 1.10)
    cima = z1 + 0.055
    braccio = max(p - d / 2, 0.18)
    pezzi = [
        tubo("rubinetteria", percorso([(0, y, zm + 0.02), (0, y, cima), (0, braccio, cima), (0, braccio, z1 + 0.012)], 0.045, 10), 0.011, 20),
        tornito("rubinetteria", [(0.012, 0.030), (0.016, 0.018), (d / 2 - 0.004, 0.010), (d / 2, 0.006), (d / 2, 0.002), (d / 2 - 0.003, 0.0)][::-1], (0, braccio, z1), n=64, linee=(2,), piega=50),
        cilindro("rubinetteria", (-0.150, y, zm), (0.150, y, zm), 0.023, 0.004, 36),
        cilindro("rubinetteria", (-0.182, y, zm), (-0.153, y, zm), 0.024, 0.004, 36),
        cilindro("rubinetteria", (0.153, y, zm), (0.182, y, zm), 0.024, 0.004, 36),
        cilindro("rubinetteria", (0, 0, cima - 0.12), (0, y, cima - 0.12), 0.009),
        cilindro("rubinetteria", (0, 0, cima - 0.12), (0, 0.006, cima - 0.12), 0.024),
    ]
    for s in (-1, 1):
        pezzi += [cilindro("rubinetteria", (s * 0.075, 0, zm), (s * 0.075, 0.010, zm), 0.033), cilindro("rubinetteria", (s * 0.075, 0.010, zm), (s * 0.075, y, zm), 0.013)]
    zs = zm + 0.52  # supporto e doccetta
    pezzi += [
        cilindro("rubinetteria", (0, y - 0.018, zs), (0, y + 0.045, zs + 0.006), 0.016),
        tubo("rubinetteria", percorso([(0, y + 0.036, zs - 0.10), (0, y + 0.050, zs + 0.06), (0, y + 0.072, zs + 0.13)], 0.08), 0.0115, 16),
        tornito("rubinetteria", [(0.052, 0), (0.055, 0.004), (0.054, 0.012), (0.030, 0.022)], (0, y + 0.100, zs + 0.130), (0, -0.80, 0.60), n=40, linee=(1,)),
    ]
    t = np.linspace(0, 1, 26)
    flex = np.c_[0.050 * np.sin(np.pi * t) ** 2, y + 0.030 - 0.006 * np.cos(np.pi * t), (zs - 0.10) * (1 - t) + (zm - 0.02) * t - 0.34 * np.sin(np.pi * t)]
    pezzi.append(tubo("flessibile", flex, 0.0070, 12))
    return pezzi


def soffione(l, p, z0, z1) -> list[Pezzo]:
    """Soffione tondo con braccio a parete."""
    d = min(l, p * 0.7)
    y = p - d / 2
    return [
        tornito("rubinetteria", [(d / 2 - 0.003, 0), (d / 2, 0.002), (d / 2, 0.006), (d / 2 - 0.004, 0.010), (0.016, 0.018), (0.012, 0.030)], (0, y, z0), n=64, linee=(1,), piega=50),
        tubo("rubinetteria", percorso([(0, 0, z1 - 0.012), (0, y, z1 - 0.012), (0, y, z0 + 0.02)], 0.04, 8), 0.0105, 18),
        cilindro("rubinetteria", (0, 0, z1 - 0.012), (0, 0.006, z1 - 0.012), 0.028),
    ]


# --- Riscaldamento, elettrodomestici, accessori ---------------------------------------------


def termoarredo(l, p, z0, z1, tubi=None) -> list[Pezzo]:
    """Scaldasalviette a tubi curvi con spazi per gli asciugamani; tubi: quote rilevate dei tubi, da z0."""
    r = 0.0115
    y = max(p - 0.028, 0.035)
    m = 0.016
    pezzi = [scatola("smalto", s * (l / 2 - m) - 0.015, s * (l / 2 - m) + 0.015, y - 0.020, y + 0.016, z0, z1, 0.008, 0.004) for s in (-1, 1)]
    passo = 0.0385
    n = max(4, int((z1 - z0 - 0.06) / passo))
    salti = {int(n * 0.30), int(n * 0.30) + 1, int(n * 0.62), int(n * 0.62) + 1, int(n * 0.86), int(n * 0.86) + 1}
    x = np.linspace(-l / 2 + m, l / 2 - m, 13)
    for z in tubi or [0.03 + i * (z1 - z0 - 0.06) / n for i in range(n + 1) if i not in salti]:
        z = min(z0 + z, z1 - r)
        via = np.c_[x, y + 0.004 + (p - r - y - 0.004) * (1 - (2 * x / l) ** 2) ** 0.8, np.full(len(x), z)]
        pezzi.append(tubo("smalto", via, r, 14))
    for sx in (-1, 1):
        for z in (z0 + 0.12, z1 - 0.12):
            pezzi.append(cilindro("smalto", (sx * (l / 2 - m), 0, z), (sx * (l / 2 - m), y - 0.018, z), 0.011))
    return pezzi


def radiatore(l, p, z0, z1) -> list[Pezzo]:
    """Radiatore tubolare a elementi."""
    n = max(3, round(l / 0.046))
    pezzi, passo = [], l / n
    r = 0.0125
    file = 3 if p > 0.09 else 2
    ys = np.linspace(0.035 + r, p - r - 0.002, file)
    for i in range(n):
        x = -l / 2 + (i + 0.5) * passo
        for y in ys:
            pezzi.append(cilindro("smalto", (x, y, z0 + 0.03), (x, y, z1 - 0.03), r, 0.001, 14))
        for z in (z0 + 0.026, z1 - 0.026):
            pezzi.append(scatola("smalto", x - passo * 0.46, x + passo * 0.46, ys[0] - r - 0.002, ys[-1] + r + 0.002, z - 0.026, z + 0.026, 0.010, 0.006))
    pezzi.append(cilindro("rubinetteria", (l / 2, ys[0], z0 + 0.026), (l / 2 + 0.05, ys[0], z0 + 0.026), 0.013))
    return pezzi


def lavatrice(l, p, z0, z1, asciugatrice=False) -> list[Pezzo]:
    f = p - 0.030  # filo del mantello; l'oblò sporge
    z0c = z0 + 0.012
    h = z1 - z0c
    zc = z0c + h * 0.47
    R = min(0.235, l * 0.40)
    pezzi = [
        scatola("elettrodomestico", -l / 2, l / 2, 0.012, f - 0.012, z0c, z1 - 0.022, 0.012, 0.003),
        scatola("elettrodomestico", -l / 2, l / 2, 0.005, f, z1 - 0.020, z1, 0.010, 0.004),
        pannello("elettrodomestico", -l / 2, l / 2, f - 0.012, f, z0c + 0.085, z1 - 0.155, 0.006, 0.0025),
        pannello("elettrodomestico", -l / 2, l / 2, f - 0.012, f - 0.003, z0c, z0c + 0.080, 0.006, 0.002),
        pannello("elettrodomestico", -l / 2, l / 2, f - 0.012, f + 0.003, z1 - 0.150, z1 - 0.024, 0.006, 0.0025),
        tornito("cornice_oblo", [(R, 0), (R, 0.010), (R - 0.010, 0.022), (R - 0.045, 0.024), (R - 0.060, 0.016), (R - 0.064, 0.004)], (0, f - 0.001, zc), (0, 1, 0), n=72, linee=(1, 3), piega=50),
        tornito("oblo", [(R - 0.055, 0.0), (R - 0.060, 0.010), (R - 0.080, 0.020), (R * 0.45, 0.028), (R * 0.12, 0.030)], (0, f - 0.001, zc), (0, 1, 0), n=72, piega=60),
        pannello("elettrodomestico", -l / 2 + 0.022, -l / 2 + 0.185, f + 0.002, f + 0.006, z1 - 0.130, z1 - 0.045, 0.006, 0.0015),
        pannello("display", l / 2 - 0.215, l / 2 - 0.040, f + 0.002, f + 0.0045, z1 - 0.115, z1 - 0.060, 0.004, 0.001),
        tornito("manopola", [(0.030, 0), (0.029, 0.018), (0.026, 0.021)], (0.0, f + 0.003, z1 - 0.087), (0, 1, 0), n=40, linee=(1,)),
    ]
    a = np.radians(np.linspace(-22, 22, 9))
    pezzi.append(tubo("cornice_oblo", np.c_[-(R - 0.022) * np.cos(a), np.full(9, f + 0.026), zc + (R - 0.022) * np.sin(a)], 0.009, 12, 0.7))
    pezzi += [cilindro("gomma", (sx * (l / 2 - 0.05), y, z0), (sx * (l / 2 - 0.05), y, z0c + 0.001), 0.020) for sx in (-1, 1) for y in (0.06, f - 0.06)]
    return pezzi


def specchio(l, p, z0, z1, tondo=False) -> list[Pezzo]:
    """Specchio con sottile bordo lucidato."""
    p = max(p, 0.006)
    if tondo:
        r, c = min(l, z1 - z0) / 2, (0, 0, (z0 + z1) / 2)
        return [tornito("bordo_specchio", [(r, 0), (r, p - 0.001)], c, (0, 1, 0), n=80), tornito("specchio", [(r, 0), (r, 0.0008), (r - 0.001, 0.001)], (0, p - 0.001, c[2]), (0, 1, 0), n=80, linee=(1,))]
    return [pannello("bordo_specchio", -l / 2, l / 2, 0, p - 0.001, z0, z1, 0.002, 0.0005), pannello("specchio", -l / 2 + 0.0008, l / 2 - 0.0008, p - 0.001, p, z0 + 0.0008, z1 - 0.0008, 0.002, 0.0004)]


def specchio_contenitore(l, p, z0, z1) -> list[Pezzo]:
    ante = 2 if l < 1.0 else 3
    w = l / ante
    corpo = [scatola("ante", -l / 2, l / 2, 0, p - 0.022, z0, z1, 0.001, 0.0008)]
    return corpo + [pannello("specchio", -l / 2 + i * w + 0.0015, -l / 2 + (i + 1) * w - 0.0015, p - 0.021, p, z0 - 0.004, z1, 0, 0.0008) for i in range(ante)]


def pensile(l, p, z0, z1) -> list[Pezzo]:
    ante = max(1, round(l / 0.45))
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0, z1, 0.001, 0.0008), *_frontali(l, p - 0.020, z0, z1, 1, ante, "nessuna")]


def colonna_mobile(l, p, z0, z1) -> list[Pezzo]:
    """Colonna contenitore."""
    meta = z0 + (z1 - z0) * 0.56
    return [scatola("ante", -l / 2, l / 2, 0, p - 0.021, z0, z1, 0.001, 0.0008), *_frontali(l, p - 0.020, z0, meta, 1, 1, "nessuna"), *_frontali(l, p - 0.020, meta, z1, 1, 1, "nessuna")]


def mensola(l, p, z0, z1) -> list[Pezzo]:
    return [scatola("piano", -l / 2, l / 2, 0, p, z0, z1, 0.002, 0.0015)]


def portasalviette(l, p, z0, z1) -> list[Pezzo]:
    z, y = (z0 + z1) / 2, p - 0.010
    pezzi = [tubo("rubinetteria", percorso([(-l / 2 + 0.02, 0, z), (-l / 2 + 0.02, y, z), (l / 2 - 0.02, y, z), (l / 2 - 0.02, 0, z)], 0.012), 0.008, 16)]
    return pezzi + [cilindro("rubinetteria", (s * (l / 2 - 0.02), 0, z), (s * (l / 2 - 0.02), 0.008, z), 0.020) for s in (-1, 1)]


def portarotolo(l, p, z0, z1) -> list[Pezzo]:
    z = z1 - 0.03
    r = 0.052
    y = p - r - 0.002
    return [
        cilindro("rubinetteria", (-l / 2 + 0.02, 0, z), (-l / 2 + 0.02, 0.008, z), 0.020),
        tubo("rubinetteria", percorso([(-l / 2 + 0.02, 0, z), (-l / 2 + 0.02, y, z), (l / 2, y, z)], 0.012), 0.007, 14),
        tornito("carta", [(0.021, 0), (r, 0), (r, 0.10), (0.021, 0.10)], (-l / 2 + 0.035, y, z - 0.014), (1, 0, 0), n=48, linee=(1, 2)),
    ]


def scaldabagno(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, p) / 2
    y = p - r
    h = z1 - z0
    prof = [(r * 0.55, 0), (r * 0.85, 0.010), (r * 0.97, 0.030), (r, 0.055), (r, h - 0.055), (r * 0.97, h - 0.030), (r * 0.85, h - 0.010), (r * 0.55, h)]
    return [
        tornito("elettrodomestico", prof, (0, y, z0), n=64, linee=(3, 4)),
        *(cilindro("rubinetteria", (s * 0.05, y, z0 - 0.045), (s * 0.05, y, z0 + 0.004), 0.010) for s in (-1, 1)),
        tornito("manopola", [(0.020, 0), (0.018, 0.012)], (0, y + r * 0.45, z0 + 0.012), (0, 0.6, -0.8)),
        scatola("elettrodomestico", -0.12, 0.12, 0, max(y - r * 0.8, 0.02), z1 - h * 0.25, z1 - h * 0.25 + 0.04, 0.002),
    ]


def estrattore(l, p, z0, z1) -> list[Pezzo]:
    r = min(l, z1 - z0) / 2 * 0.72
    zc = (z0 + z1) / 2
    return [pannello("plastica", -l / 2, l / 2, 0, p * 0.6, z0, z1, 0.012, 0.003), tornito("plastica", [(r, 0), (r, p * 0.35), (r - 0.006, p * 0.4)], (0, p * 0.6, zc), (0, 1, 0), linee=(1,))]
