"""Porte e finestre. y = 0 è il filo interno della parete, y negativo entra nel muro."""

from __future__ import annotations

import numpy as np

from .forme import Pezzo, cilindro, pannello, percorso, scatola, tornito, tubo


def _maniglia(x, y, z, verso, lato=1) -> list[Pezzo]:
    """Leva su rosetta; lato 1 = verso la stanza."""
    s = lato
    via = percorso([(x, y, z), (x, y + s * 0.048, z), (x + verso * 0.128, y + s * 0.050, z)], 0.014)
    return [
        cilindro("maniglie", (x, y, z), (x, y + s * 0.008, z), 0.026, 0.0015),
        tubo("maniglie", via, 0.0095, 16),
        cilindro("maniglie", (x, y, z - 0.075), (x, y + s * 0.006, z - 0.075), 0.026, 0.0015),
        cilindro("maniglie", (x, y + s * 0.006, z - 0.075), (x, y + s * 0.016, z - 0.075), 0.009, 0.001),
    ]


def _coprifilo(x0, x1, z1, w=0.070, sp=0.012) -> list[Pezzo]:
    return [
        scatola("telaio", x0 - w, x0 + 0.004, 0, sp, 0, z1 + w, 0.002, 0.002),
        scatola("telaio", x1 - 0.004, x1 + w, 0, sp, 0, z1 + w, 0.002, 0.002),
        scatola("telaio", x0 + 0.004, x1 - 0.004, 0, sp, z1 - 0.004, z1 + w, 0.002, 0.002),
    ]


def porta(l, p, z0, z1, muro=0.12, mano="destra", bugne=0) -> list[Pezzo]:
    """Porta a battente chiusa; p è il rientro dell'anta dal filo del muro. mano: lato delle cerniere."""
    t = 0.030  # telaio
    x0, x1 = -l / 2, l / 2
    y = -max(p, 0.0)
    pezzi = _coprifilo(x0, x1, z1)
    pezzi += [
        scatola("telaio", x0, x0 + t, -muro, 0, z0, z1, 0.001, 0.0008),
        scatola("telaio", x1 - t, x1, -muro, 0, z0, z1, 0.001, 0.0008),
        scatola("telaio", x0 + t, x1 - t, -muro, 0, z1 - t, z1, 0.001, 0.0008),
        pannello("anta", x0 + t + 0.003, x1 - t - 0.003, y - 0.044, y, z0 + 0.006, z1 - t - 0.003, 0, 0.002),
    ]
    if bugne:  # specchiature a rilievo
        a, h = (l - 2 * t) - 0.24, (z1 - z0 - 0.36 - 0.12 * (bugne - 1))
        quote = [0.62, 0.38] if bugne == 2 else [1 / bugne] * bugne
        z = z0 + 0.20
        for q in quote[::-1]:
            pezzi.append(pannello("anta", -a / 2, a / 2, y - 0.002, y + 0.006, z, z + h * q, 0.0, 0.005))
            z += h * q + 0.12
    s = 1 if mano == "destra" else -1
    pezzi += _maniglia(-s * (l / 2 - t - 0.062), y, z0 + 1.02, s)
    for z in (z0 + 0.22, z1 - 0.26):
        pezzi.append(cilindro("maniglie", (s * (l / 2 - t), y + 0.006, z - 0.045), (s * (l / 2 - t), y + 0.006, z + 0.045), 0.007))
    return pezzi


def porta_scorrevole(l, p, z0, z1, muro=0.12, mano="destra", bugne=0) -> list[Pezzo]:
    """Porta scorrevole interno muro, chiusa."""
    t = 0.022
    x0, x1 = -l / 2, l / 2
    y = -muro / 2
    s = 1 if mano == "destra" else -1
    x = -s * (l / 2 - t - 0.075)
    pezzi = _coprifilo(x0, x1, z1)
    for a, b in ((x0, x0 + t), (x1 - t, x1)):
        pezzi += [scatola("telaio", a, b, -muro, y - 0.026, z0, z1, 0.001, 0.0008), scatola("telaio", a, b, y + 0.026, 0, z0, z1, 0.001, 0.0008)]
    pezzi.append(scatola("telaio", x0 + t, x1 - t, -muro, 0, z1 - t, z1, 0.001, 0.0008))
    pezzi.append(pannello("anta", x0 + 0.002, x1 - 0.002, y - 0.020, y + 0.020, z0 + 0.006, z1 - t, 0, 0.002))
    pezzi.append(tornito("maniglie", [(0.030, 0), (0.030, 0.003), (0.026, 0.003), (0.024, -0.006)], (x, y + 0.020, z0 + 1.02), (0, 1, 0), linee=(1,)))
    return pezzi


def finestra(l, p, z0, z1, muro=0.30, ante=0) -> list[Pezzo]:
    """Finestra a battente; p è il rientro del vetro/telaio dal filo interno."""
    ante = ante or (1 if l < 0.85 else 2 if l < 1.9 else 3)
    T, A = 0.050, 0.062  # telaio fisso, profilo dell'anta
    x0, x1 = -l / 2, l / 2
    yt = -max(p, 0.02)
    pezzi = [
        scatola("infisso", x0, x0 + T, yt - 0.070, yt, z0, z1, 0.001, 0.001),
        scatola("infisso", x1 - T, x1, yt - 0.070, yt, z0, z1, 0.001, 0.001),
        scatola("infisso", x0 + T, x1 - T, yt - 0.070, yt, z1 - T, z1, 0.001, 0.001),
        scatola("infisso", x0 + T, x1 - T, yt - 0.070, yt, z0, z0 + T, 0.001, 0.001),
    ]
    w = (l - 2 * T) / ante
    y = yt + 0.012
    for i in range(ante):
        a, b = x0 + T - 0.012 + i * w, x0 + T + 0.012 + (i + 1) * w
        a, b = (a if i == 0 else a + 0.012), (b if i == ante - 1 else b - 0.012)
        c, d = z0 + T - 0.012, z1 - T + 0.012
        pezzi += [
            pannello("infisso", a, a + A, y - 0.068, y, c, d, 0, 0.004),
            pannello("infisso", b - A, b, y - 0.068, y, c, d, 0, 0.004),
            pannello("infisso", a + A, b - A, y - 0.068, y - 0.0005, d - A, d, 0, 0.004),
            pannello("infisso", a + A, b - A, y - 0.068, y - 0.0005, c, c + A, 0, 0.004),
            scatola("vetro_finestra", a + A - 0.006, b - A + 0.006, y - 0.046, y - 0.022, c + A - 0.006, d - A + 0.006, 0.0005, 0.0004),
        ]
    # Martellina sul montante dell'anta che apre per prima.
    xm = x0 + T + w + 0.012 + A / 2 if ante > 1 else x1 - T + 0.012 - A / 2
    zm = z0 + (z1 - z0) * 0.46
    pezzi += [pannello("maniglie", xm - 0.014, xm + 0.014, y, y + 0.010, zm - 0.034, zm + 0.034, 0.010, 0.0015),
              tubo("maniglie", percorso([(xm, y + 0.008, zm), (xm, y + 0.046, zm), (xm, y + 0.048, zm - 0.115)], 0.012), 0.0085, 14)]  # fmt: skip
    if z0 > 0.15:  # davanzale
        pezzi.append(scatola("davanzale", x0 - 0.03, x1 + 0.03, yt - 0.02, 0.025, z0 - 0.022, z0 + 0.002, 0.003, 0.002))
    return pezzi


def vano(l, p, z0, z1, muro=0.12) -> list[Pezzo]:
    """Passaggio senza porta o nicchia: solo il vuoto nel muro."""
    return []


def altezza_simbolo(z0, z1, taglio=1.10) -> bool:
    return z0 < taglio < z1


def arco_porta(l, mano="destra", verso=1, t=0.030):
    """Simbolo in pianta: cerniera, estremo dell'anta aperta e inizio dell'arco, sull'asse della parete."""
    s = 1 if mano == "destra" else -1
    luce = l - 2 * t
    return np.array([s * luce / 2, 0.0]), np.array([s * luce / 2, verso * luce]), np.array([-s * luce / 2, 0.0])
