"""Bordi di porte, finestre e specchi misurati sui singoli raggi.

Ogni raggio che attraversa il filo della parete dice da che parte del bordo è passato: chi tocca il muro
era fuori, chi va più in fondo era dentro. Si prova ogni posizione del bordo, millimetro per millimetro,
e si tiene quella che spiega meglio tutte le distanze lette, stipiti compresi.
"""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from .modello import Apertura, Parete, Scansione

CAMPO, PASSO = 0.09, 0.001  # quanto lontano si cerca e con che passo (m)
CORNICE = 0.022  # il coprifilo può sporgere dal muro
FORMA = 0.003
TETTO = 9.0  # un raggio anomalo pesa al massimo così


def _raggi(w: Parete, scansioni: list[Scansione], sporge: float, massimo=1_500_000):
    """Dove ogni raggio attraversa il piano (u, z), quanto va oltre, quanto scorre di lato e il suo errore."""
    a, u, n = np.array(w.a), w.direzione, w.normale_interna
    fuori = []
    for s in scansioni:
        if s.origine is None:
            continue
        do = float((s.origine[:2] - a) @ n) - sporge
        if do < 0.15:
            continue
        p = s.grezzi if s.grezzi is not None else s.punti
        if len(p) > massimo:
            p = p[np.random.default_rng(0).choice(len(p), massimo, replace=False)]
        d = np.asarray(p, float) - s.origine
        giu = -(d[:, :2] @ n)  # avanzamento verso la parete
        r = np.linalg.norm(d, axis=1)
        ok = (giu > 0.15 * r) & (giu > do - 0.06)
        d, giu, r = d[ok], giu[ok], r[ok]
        t = do / giu
        uc = float((s.origine[:2] - a) @ u) + (d[:, :2] @ u) * t
        zc = float(s.origine[2]) + d[:, 2] * t
        ok = (uc > -0.1) & (uc < w.lunghezza + 0.1)
        fuori.append(np.c_[uc, zc, giu - do, (d[:, :2] @ u) / giu, d[:, 2] / giu, np.hypot(max(s.rumore, 0.0015) * giu / r, FORMA)][ok])
    return np.vstack(fuori) if fuori else np.zeros((0, 6))


def _cerca(c, oltre, scorre, sigma, stima, verso, fondo, cieco, muro):
    """Posizione del bordo; `verso` +1 se il vano è dalla parte dei valori crescenti. None se i raggi non bastano."""
    vicino = np.abs(c - stima) < CAMPO + 0.06
    c, oltre, scorre, sigma = c[vicino], oltre[vicino], scorre[vicino], sigma[vicino]
    if len(c) > 9000:
        k = np.random.default_rng(1).choice(len(c), 9000, replace=False)
        c, oltre, scorre, sigma = c[k], oltre[k], scorre[k], sigma[k]
    if len(c) < 150:
        return None
    prove = stima + np.arange(-CAMPO, CAMPO + 1e-9, PASSO)
    fuori = (np.maximum(oltre - muro, 0) + np.maximum(muro - CORNICE - oltre, 0)) / sigma
    fuori = np.minimum(fuori**2, TETTO)
    dentro = verso * (c[None] - prove[:, None])  # distanza dal bordo, positiva nel vano
    with np.errstate(divide="ignore", invalid="ignore"):
        stipite = np.where(verso * scorre < -1e-6, dentro / (-verso * scorre), np.inf)  # profondità a cui il raggio tocca lo stipite
    if cieco:  # c'è un fondo: porta chiusa
        scarto = np.where(stipite < fondo, oltre - stipite, oltre - fondo)
    else:  # vetro o specchio: basta che il raggio sia andato oltre
        scarto = np.where((stipite < fondo) & (muro == 0), oltre - stipite, np.minimum(oltre - fondo, 0))
    costi = np.where(dentro > 0, np.minimum((scarto / sigma) ** 2, TETTO), fuori).sum(1)
    costi = np.convolve(np.pad(costi, 1, "edge"), [0.25, 0.5, 0.25], "valid")
    k = int(np.argmin(costi))
    if k < 4 or k > len(costi) - 5:
        return None
    x = prove[k]
    lato = verso * (c - x)
    if ((lato > 0) & (lato < 0.06)).sum() < 40 or ((lato < 0) & (lato > -0.06)).sum() < 40:
        return None
    lontano = np.abs(prove - x) > 0.012  # il minimo deve essere netto: altrimenti si tiene la stima di prima
    if costi[lontano].min() - costi[k] < 12:
        return None
    y0, y1, y2 = costi[k - 1 : k + 2]
    curva = y0 - 2 * y1 + y2
    return float(x + (0.5 * PASSO * (y0 - y2) / curva if curva > 1e-9 else 0.0))


def rifila(w: Parete, x: Apertura, scansioni: list[Scansione], altezza: float) -> Apertura:
    specchio = x.tipo == "specchio"
    sporge = float(np.clip(x.profondita or 0.0, 0, 0.25)) if specchio else 0.0
    q = _raggi(w, scansioni, sporge)
    q = q[q[:, 2] > -0.06]  # chi si ferma prima ha trovato un oggetto davanti: non dice nulla del bordo
    bordi = [x.u0, x.u1, x.z0, x.z1]
    u, z, oltre = q[:, 0], q[:, 1], q[:, 2]
    centro = (u > x.u0 + 0.12) & (u < x.u1 - 0.12) & (z > x.z0 + 0.12) & (z < x.z1 - 0.12)
    cieco = x.tipo in ("porta", "nicchia") and x.profondita is not None and x.profondita < 0.6
    if specchio:
        fondo = 0.12
    elif cieco:
        fondo = float(np.median(oltre[centro])) if centro.sum() > 50 else float(x.profondita)
    else:
        fondo = float(np.clip(np.percentile(oltre[centro], 10), 0.04, 0.15)) if centro.sum() > 50 else 0.05
    if fondo < 0.012:
        return x
    for _ in range(2):
        for k in range(4):
            in_pianta = k < 2
            if k == 0 and bordi[0] < 0.02 or k == 1 and bordi[1] > w.lunghezza - 0.02 or k == 2 and bordi[2] < 0.06 or k == 3 and bordi[3] > altezza - 0.03:
                continue  # il bordo è lo spigolo della stanza
            t0, t1 = (bordi[2], bordi[3]) if in_pianta else (bordi[0], bordi[1])
            t = z if in_pianta else u
            m = 0.08 * (t1 - t0)
            fascia = (t > t0 + m) & (t < t1 - m)
            trovato = _cerca((u if in_pianta else z)[fascia], oltre[fascia], q[fascia, 3 if in_pianta else 4], q[fascia, 5], bordi[k], 1 if k % 2 == 0 else -1, fondo, cieco, sporge)
            if trovato is not None:
                bordi[k] = trovato
    if bordi[1] - bordi[0] < 0.3 or bordi[3] - bordi[2] < 0.3:
        return x
    return replace(x, u0=bordi[0], u1=bordi[1], z0=bordi[2], z1=bordi[3])
