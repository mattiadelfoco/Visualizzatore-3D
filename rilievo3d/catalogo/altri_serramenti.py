"""Altre porte e finestre. y = 0 è il filo interno della parete, y negativo entra nel muro."""

from __future__ import annotations

import numpy as np

from .forme import Pezzo, cilindro, pannello, percorso, scatola, tubo
from .serramenti import _coprifilo, _maniglia, finestra, porta


def _telaio(l, z0, z1, muro, t=0.030) -> list[Pezzo]:
    x0, x1 = -l / 2, l / 2
    return [scatola("telaio", x0, x0 + t, -muro, 0, z0, z1, 0.001, 0.0008), scatola("telaio", x1 - t, x1, -muro, 0, z0, z1, 0.001, 0.0008), scatola("telaio", x0 + t, x1 - t, -muro, 0, z1 - t, z1, 0.001, 0.0008)]


def porta_vetro(l, p, z0, z1, muro=0.12, mano="destra") -> list[Pezzo]:
    """Porta interna con specchiatura in vetro."""
    t, m = 0.030, 0.105
    x0, x1, y = -l / 2 + t + 0.003, l / 2 - t - 0.003, -max(p, 0.0)
    a, b = z0 + 0.006, z1 - t - 0.003
    s = 1 if mano == "destra" else -1
    pezzi = [*_coprifilo(-l / 2, l / 2, z1), *_telaio(l, z0, z1, muro)]
    pezzi += [pannello("anta", x0, x0 + m, y - 0.044, y, a, b, 0, 0.002), pannello("anta", x1 - m, x1, y - 0.044, y, a, b, 0, 0.002)]
    pezzi += [pannello("anta", x0 + m, x1 - m, y - 0.044, y - 0.0004, c, d, 0, 0.002) for c, d in ((a, a + 0.20), (b - m, b))]
    pezzi.append(scatola("vetro", x0 + m - 0.006, x1 - m + 0.006, y - 0.026, y - 0.018, a + 0.194, b - m + 0.006, 0.0005, 0.0004))
    return pezzi + _maniglia(-s * (l / 2 - t - 0.055), y, z0 + 1.02, s)


def porta_doppia(l, p, z0, z1, muro=0.12) -> list[Pezzo]:
    """Porta a due ante uguali."""
    t = 0.030
    y = -max(p, 0.0)
    pezzi = [*_coprifilo(-l / 2, l / 2, z1), *_telaio(l, z0, z1, muro)]
    pezzi += [pannello("anta", *sorted((s * 0.0015, s * (l / 2 - t - 0.003))), y - 0.044, y, z0 + 0.006, z1 - t - 0.003, 0, 0.002) for s in (-1, 1)]
    return pezzi + _maniglia(-0.062, y, z0 + 1.02, -1) + _maniglia(0.062, y, z0 + 1.02, 1)


def porta_libro(l, p, z0, z1, muro=0.12) -> list[Pezzo]:
    """Porta pieghevole a due battenti, chiusa."""
    t = 0.022
    y = -max(p, 0.02)
    pezzi = [*_coprifilo(-l / 2, l / 2, z1), *_telaio(l, z0, z1, muro, t)]
    pezzi += [pannello("anta", *sorted((s * 0.0015, s * (l / 2 - t - 0.002))), y - 0.036, y, z0 + 0.008, z1 - t - 0.01, 0, 0.003) for s in (-1, 1)]
    pezzi.append(tubo("maniglie", percorso([(0.05, y, z0 + 0.95), (0.05, y + 0.035, z0 + 0.95), (0.05, y + 0.035, z0 + 1.10), (0.05, y, z0 + 1.10)], 0.01), 0.006, 12))
    return pezzi + [cilindro("maniglie", (0, y + 0.004, z - 0.03), (0, y + 0.004, z + 0.03), 0.005) for z in (z0 + 0.25, z0 + 1.0, z1 - 0.3)]


def porta_esterna(l, p, z0, z1, muro=0.12, mano="destra") -> list[Pezzo]:
    """Porta scorrevole esterna al muro, con binario a vista."""
    y = 0.018
    s = 1 if mano == "destra" else -1
    pezzi = [scatola("telaio", -l / 2 - 0.010, -l / 2 + 0.004, -muro, 0.004, z0, z1, 0.001, 0.0008), scatola("telaio", l / 2 - 0.004, l / 2 + 0.010, -muro, 0.004, z0, z1, 0.001, 0.0008), scatola("telaio", -l / 2, l / 2, -muro, 0.004, z1 - 0.004, z1 + 0.010, 0.001, 0.0008)]
    pezzi.append(pannello("anta", -l / 2 - 0.045, l / 2 + 0.045, y, y + 0.038, z0 + 0.010, z1 + 0.045, 0, 0.002))
    c = z1 + 0.105
    a, b = sorted((-s * (l / 2 + 0.06), s * (l * 1.5 + 0.10)))
    pezzi.append(scatola("maniglie", a, b, y + 0.012, y + 0.020, c - 0.020, c + 0.020, 0.002, 0.001))
    for x in (-l * 0.34, l * 0.34):
        pezzi += [cilindro("maniglie", (x, y + 0.006, c + 0.045), (x, y + 0.030, c + 0.045), 0.040), scatola("maniglie", x - 0.018, x + 0.018, y + 0.038, y + 0.043, z1 - 0.12, c + 0.06, 0.002)]
    x = -s * (l / 2 - 0.03)
    return pezzi + [tubo("maniglie", percorso([(x, y + 0.036, z0 + 0.90), (x, y + 0.075, z0 + 0.90), (x, y + 0.075, z0 + 1.20), (x, y + 0.036, z0 + 1.20)], 0.012), 0.009, 14)]


def porta_blindata(l, p, z0, z1, muro=0.30, mano="destra") -> list[Pezzo]:
    """Portoncino d'ingresso con spioncino, serratura e pomolo."""
    y = -max(p, 0.0)
    s = 1 if mano == "destra" else -1
    pezzi = porta(l, p, z0, z1, muro, mano, 0)
    pezzi += [pannello("anta", -l / 2 + 0.10, l / 2 - 0.10, y - 0.002, y + 0.005, a, b, 0, 0.004) for a, b in ((z0 + 0.12, z0 + 0.90), (z0 + 1.16, z1 - 0.16))]
    return pezzi + [cilindro("maniglie", (0, y - 0.001, z0 + 1.50), (0, y + 0.010, z0 + 1.50), 0.013), cilindro("maniglie", (-s * (l / 2 - 0.092), y, z0 + 1.28), (-s * (l / 2 - 0.092), y + 0.022, z0 + 1.28), 0.022)]


def portafinestra(l, p, z0, z1, muro=0.30, ante=0) -> list[Pezzo]:
    """Portafinestra a battente."""
    return finestra(l, p, z0, z1, muro, ante or (1 if l < 1.05 else 2 if l < 2.0 else 3))


def finestra_scorrevole(l, p, z0, z1, muro=0.30) -> list[Pezzo]:
    """Finestra o portafinestra a due ante scorrevoli."""
    t, a = 0.045, 0.055
    y = -max(p, 0.02)
    x0, x1 = -l / 2, l / 2
    pezzi = [scatola("infisso", *q, y - 0.110, y, *r, 0.001, 0.001) for q, r in (((x0, x0 + t), (z0, z1)), ((x1 - t, x1), (z0, z1)), ((x0 + t, x1 - t), (z1 - t, z1)), ((x0 + t, x1 - t), (z0, z0 + t)))]
    c, d = z0 + t - 0.01, z1 - t + 0.01
    for u, v, yy in ((x0 + t - 0.01, a / 2, y - 0.008), (-a / 2, x1 - t + 0.01, y - 0.058)):
        pezzi += [pannello("infisso", u, u + a, yy - 0.044, yy, c, d, 0, 0.003), pannello("infisso", v - a, v, yy - 0.044, yy, c, d, 0, 0.003)]
        pezzi += [pannello("infisso", u + a, v - a, yy - 0.044, yy - 0.0004, e, f, 0, 0.003) for e, f in ((c, c + a), (d - a, d))]
        pezzi.append(scatola("vetro_finestra", u + a - 0.006, v - a + 0.006, yy - 0.034, yy - 0.010, c + a - 0.006, d - a + 0.006, 0.0005, 0.0004))
    zm = min(z0 + 1.05, (z0 + z1) / 2)
    return pezzi + [pannello("maniglie", x0 + t + 0.006, x0 + t + 0.030, y - 0.009, y + 0.004, zm - 0.09, zm + 0.09, 0.010, 0.002)]


def finestra_fissa(l, p, z0, z1, muro=0.30) -> list[Pezzo]:
    t = 0.055
    y = -max(p, 0.02)
    x0, x1 = -l / 2, l / 2
    pezzi = [pannello("infisso", *q, y - 0.070, y, *r, 0, 0.003) for q, r in (((x0, x0 + t), (z0, z1)), ((x1 - t, x1), (z0, z1)), ((x0 + t, x1 - t), (z1 - t, z1)), ((x0 + t, x1 - t), (z0, z0 + t)))]
    return [*pezzi, scatola("vetro_finestra", x0 + t - 0.006, x1 - t + 0.006, y - 0.050, y - 0.022, z0 + t - 0.006, z1 - t + 0.006, 0.0005, 0.0004)]


def vetromattone(l, p, z0, z1, muro=0.12) -> list[Pezzo]:
    """Parete o apertura in vetromattoni."""
    n, m = max(1, round(l / 0.20)), max(1, round((z1 - z0) / 0.20))
    a, b = l / n, (z1 - z0) / m
    y = -max(p, 0.0)
    pezzi = [scatola("muratura", -l / 2, l / 2, y - 0.070, y - 0.008, z0, z1, 0.0004, 0.0002)]
    x, z = np.arange(n) * a - l / 2, np.arange(m) * b + z0
    return pezzi + [pannello("vetro", u + 0.005, u + a - 0.005, y - 0.078, y, w + 0.005, w + b - 0.005, 0.012, 0.006) for u in x for w in z]
