"""Filo esatto dei muri: posizione e inclinazione vere, anche quando la stanza è fuori squadro di pochi millimetri."""

from __future__ import annotations

import numpy as np

from .modello import Scansione

LATO = 0.08  # riquadri di muro (m): dentro ognuno il rumore del singolo punto si media
SQUADRA = 0.0015  # uno scarto più piccolo da un capo all'altro del muro non è misurabile: resta a squadra


def _riquadri(a, u, n, lung, scansioni: list[Scansione], altezza):
    """Mediana dello scarto dal filo in ogni riquadro: (lungo il muro, scarto, peso)."""
    tt, ss, zz = [], [], []
    for s in scansioni:
        if s.origine is None:
            continue
        p = s.grezzi if s.grezzi is not None else s.punti
        d = (p[:, :2] - a) @ n
        ok = (np.abs(d) < 0.045) & (p[:, 2] > 0.15) & (p[:, 2] < altezza - 0.06)
        q, d = p[ok], d[ok]
        t = (q[:, :2] - a) @ u
        v = q - s.origine
        ok = (t > 0.05) & (t < lung - 0.05) & (np.abs(v[:, :2] @ n) > 0.35 * np.linalg.norm(v, axis=1))  # di striscio si legge male
        tt.append(t[ok])
        ss.append(d[ok])
        zz.append(q[ok, 2])
    t, s, z = np.concatenate(tt), np.concatenate(ss), np.concatenate(zz)
    if len(t) < 400:
        return None
    k = (t / LATO).astype(np.int64) * 1000 + (z / LATO).astype(np.int64)
    ordine = np.lexsort((s, k))
    k, s, t = k[ordine], s[ordine], t[ordine]
    inizio = np.flatnonzero(np.r_[True, k[1:] != k[:-1]])
    quanti = np.diff(np.r_[inizio, len(k)])
    buoni = quanti >= 8
    inizio, quanti = inizio[buoni], quanti[buoni]
    if len(inizio) < 12:
        return None
    return (k[inizio] // 1000 + 0.5) * LATO, s[inizio + quanti // 2], np.minimum(quanti, 60.0)


def _retta(t, s, w, lung):
    """Scarto al centro e pendenza del muro: la retta che copre più riquadri, poi minimi quadrati sui suoi."""
    x = t - lung / 2
    limite = min(0.02, 0.05 / lung)
    pendenze = np.linspace(-limite, limite, 2 * int(np.ceil(limite * lung / 0.003)) + 1)
    livelli = np.arange(-0.02, 0.0201, 0.001)
    d = s[None, None] - pendenze[:, None, None] * x[None, None] - livelli[None, :, None]
    voti = (w * np.maximum(1 - (d / 0.005) ** 2, 0)).sum(2)
    i, j = np.unravel_index(np.argmax(voti), voti.shape)
    b, a = pendenze[i], livelli[j]
    for _ in range(15):
        d = s - a - b * x
        vicini = np.abs(d) < 0.02
        scala = max(1.4826 * float(np.median(np.abs(d[vicini]))), 0.0004)
        k = w * np.maximum(1 - (d / (4 * scala)) ** 2, 0) ** 2
        if (k > 0).sum() < 10:
            return None
        m = np.array([[k.sum(), (k * x).sum()], [(k * x).sum(), (k * x * x).sum()]])
        a1, b1 = np.linalg.solve(m + np.eye(2) * 1e-9, [(k * s).sum(), (k * x * s).sum()])
        fermo = abs(a1 - a) + abs(b1 - b) * lung < 1e-6
        a, b = float(a1), float(b1)
        if fermo:
            break
    n = max((k > 0).sum() / 4, 3)  # riquadri vicini sbagliano insieme
    largo = np.sqrt((k * x * x).sum() / k.sum() - ((k * x).sum() / k.sum()) ** 2)
    return a, b, scala / np.sqrt(n) / max(largo, 0.02)


def filo_vero(c: np.ndarray, scansioni: list[Scansione], altezza: float) -> tuple[np.ndarray, float]:
    """Contorno corretto e direzione (gradi, entro ±45) della parete più lunga."""
    c = np.asarray(c, float)
    k = len(c)
    lunghezze = np.hypot(*(np.roll(c, -1, 0) - c).T)
    angoli, punti, errori = np.zeros(k), np.zeros((k, 2)), np.full(k, np.inf)
    for i in range(k):
        a, b = c[i], c[(i + 1) % k]
        u = (b - a) / lunghezze[i]
        n = np.array([-u[1], u[0]])
        punti[i], angoli[i] = (a + b) / 2, np.arctan2(u[1], u[0])
        if lunghezze[i] < 0.2:
            continue
        q = _riquadri(a, u, n, lunghezze[i], scansioni, altezza)
        retta = None if q is None else _retta(*q, lunghezze[i])
        if retta is not None and abs(retta[0]) < 0.02 and abs(retta[1]) * lunghezze[i] < 0.06:
            punti[i], angoli[i], errori[i] = punti[i] + n * retta[0], angoli[i] + np.arctan(retta[1]), retta[2]
    # La squadra si misura rispetto alla parete più lunga fra quelle lette bene.
    lette = np.isfinite(errori)
    if not lette.any():
        return c, 0.0
    guida = angoli[int(np.argmax(np.where(lette, lunghezze, 0)))]
    for i in range(k):
        giro = angoli[i] - guida
        storto = giro - np.round(giro / (np.pi / 2)) * np.pi / 2
        errore = errori[i] if np.isfinite(errori[i]) else 0.01 / lunghezze[i]
        if abs(storto) * lunghezze[i] < max(SQUADRA, 2.5 * errore * lunghezze[i]) and abs(storto) < 0.03:
            angoli[i] -= storto
    n = np.c_[-np.sin(angoli), np.cos(angoli)]
    d = np.einsum("ij,ij->i", n, punti)
    fuori = c.copy()
    for i in range(k):
        if abs(n[i - 1, 0] * n[i, 1] - n[i - 1, 1] * n[i, 0]) > 0.17:
            fuori[i] = np.linalg.solve(n[[i - 1, i]], d[[i - 1, i]])
    if np.abs(fuori - c).max() > 0.04:  # correzione troppo grande per essere vera
        return c, 0.0
    g = float(np.degrees(guida))
    return fuori, g - round(g / 90) * 90
