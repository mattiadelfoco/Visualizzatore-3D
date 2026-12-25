"""Ultimo aggiustamento delle riprese sui piani della stanza e autotaratura della distanza.

Le pareti, il pavimento e il soffitto sono i riferimenti migliori: migliaia di punti ciascuno.
Tutte le riprese vengono mosse insieme finché quei piani combaciano.

Un sensore che sbaglia le distanze di una quantità fissa fa apparire le pareti leggermente
bombate: l'errore è pieno dove il raggio colpisce dritto e si riduce dove arriva di sbieco.
Misurando la bombatura si ricava l'errore, senza bisogno di riferimenti esterni.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .modello import Scansione


GIOCO_SPOSTAMENTO = 0.008  # metri
GIOCO_ROTAZIONE = 0.0004  # radianti
GIOCO_PERNO = 0.0007  # metri: di quanto la testa può scostarsi dal suo cerchio
PUNTI_UTILI = 0.05
ERRORE_TIPICO = 0.008  # metri: quanto sbaglia di solito, tutto da una parte, la distanza di uno scanner economico


@dataclass
class Piano:
    n: np.ndarray  # verso l'interno
    c: float  # n·p = c
    asse: np.ndarray | None  # direzione orizzontale delle pareti, None per pavimento e soffitto
    a: np.ndarray
    lungo: float


def _piani(contorno, altezza, soffitto) -> list[Piano]:
    c = np.asarray(contorno, float)
    fuori = [Piano(np.array([0, 0, 1.0]), 0.0, None, np.zeros(3), 0.0)]
    if soffitto:
        fuori.append(Piano(np.array([0, 0, -1.0]), -altezza, None, np.zeros(3), 0.0))
    for a, b in zip(c, np.roll(c, -1, axis=0)):
        d = b - a
        lung = np.hypot(*d)
        if lung < 0.35:
            continue
        d = d / lung
        n = np.array([-d[1], d[0], 0.0])
        fuori.append(Piano(n, float(n[:2] @ a), np.array([*d, 0.0]), np.array([*a, 0.0]), lung))
    return fuori


def _vicini(p, o, pl: Piano, altezza, soglia, rng, massimo=6000):
    """Punti di una ripresa che appartengono al piano."""
    d = p @ pl.n - pl.c
    ok = np.abs(d) < soglia
    if pl.asse is not None:
        t = (p - pl.a) @ pl.asse
        ok &= (t > 0.05) & (t < pl.lungo - 0.05) & (p[:, 2] > 0.12) & (p[:, 2] < altezza - 0.08)
    k = np.flatnonzero(ok)
    if len(k) > massimo:
        k = rng.choice(k, massimo, replace=False)
    raggio = p[k] - o
    raggio /= np.maximum(np.linalg.norm(raggio, axis=1, keepdims=True), 1e-9)
    # Di striscio il raggio sbaglia molto di più.
    buoni = np.abs(raggio @ pl.n) > 0.2
    return k[buoni], raggio[buoni]


def _riquadri(p, o, pl: Piano, altezza, soglia, lato=0.12, minimo=5):
    """Un punto per ogni riquadro del piano: quello con lo scarto mediano.

    I punti vicini non sono misure indipendenti e le zone riprese da vicino ne hanno moltissimi:
    così ogni pezzo di parete dà una misura sola, tanto più affidabile quanto più è ripreso fitto e di fronte.
    Restituisce indici, direzioni dei raggi e peso.
    """
    d = p @ pl.n - pl.c
    ok = np.abs(d) < soglia
    if pl.asse is not None:
        t, v = (p - pl.a) @ pl.asse, p[:, 2]
        ok &= (t > 0.05) & (t < pl.lungo - 0.05) & (v > 0.12) & (v < altezza - 0.08)
    else:
        t, v = p[:, 0], p[:, 1]
    k = np.flatnonzero(ok)
    raggio = p[k] - o
    raggio /= np.maximum(np.linalg.norm(raggio, axis=1, keepdims=True), 1e-9)
    buoni = np.abs(raggio @ pl.n) > 0.2  # di striscio il raggio sbaglia molto di più
    k, raggio = k[buoni], raggio[buoni]
    if len(k) < 50:
        return k[:0], raggio[:0], np.zeros(0)
    celle = np.floor(t[k] / lato).astype(np.int64) * 100_003 + np.floor(v[k] / lato).astype(np.int64)
    ordine = np.lexsort((d[k], celle))
    _, inizio, n = np.unique(celle[ordine], return_index=True, return_counts=True)
    pieni = n >= minimo
    scelti = ordine[inizio[pieni] + n[pieni] // 2]
    return k[scelti], raggio[scelti], n[pieni].astype(float)


def discordanza(scansioni, piani, altezza, soglia=0.045) -> float:
    """Di quanto le riprese discordano fra loro sugli stessi piani (metri): zero se combaciano."""
    scarti = []
    for pl in piani:
        medie = []
        for s in scansioni:
            if s.origine is None:
                continue
            k, _, _ = _riquadri(s.punti, s.origine, pl, altezza, soglia)
            if len(k) >= 8:
                medie.append(float(np.median(s.punti[k] @ pl.n - pl.c)))
        if len(medie) > 1:
            scarti.append(np.ptp(medie))
    return float(np.sqrt(np.mean(np.square(scarti)))) if scarti else 0.0


def _perno(origini: np.ndarray, giri: np.ndarray):
    """La testa gira su un perno: le origini delle riprese stanno su un cerchio, ognuna al suo angolo.

    Restituisce (matrice, termine noto) del vincolo sulle posizioni in pianta; servono almeno tre riprese.
    """
    m = np.zeros((2 * len(giri), 4))
    m[0::2, 0], m[1::2, 1] = 1, 1
    m[0::2, 2], m[0::2, 3] = np.cos(giri), -np.sin(giri)
    m[1::2, 2], m[1::2, 3] = np.sin(giri), np.cos(giri)
    k = (np.eye(len(m)) - m @ np.linalg.pinv(m)) / GIOCO_PERNO**2
    return k, -k @ origini.ravel()


def assesta(scansioni: list[Scansione], contorno, altezza, soffitto: bool, taratura=True, giri=None):
    """Riprese aggiustate, correzione della distanza (metri) e sua incertezza.

    giri: angolo di ogni ripresa (gradi) se sono fatte ruotando la testa sullo stesso treppiede.
    """
    piani = _piani(contorno, altezza, soffitto)
    fissi = _piani(contorno, altezza, soffitto)
    con = [i for i, s in enumerate(scansioni) if s.origine is not None]
    if len(piani) < 4 or not con:
        return scansioni, 0.0, None
    rng = np.random.default_rng(0)
    punti = {}
    for i in con:
        q = scansioni[i].punti
        punti[i] = q if len(q) < 250_000 else q[rng.choice(len(q), 250_000, replace=False)]
    mossa = {i: np.eye(4) for i in con}
    delta = 0.0
    spostate = np.zeros(6 * len(con))
    ns, npi = len(con), len(piani)
    dim = 6 * ns + 2 * npi + 1
    for giro in range(8):
        soglia = (0.09, 0.06, 0.05, 0.04, 0.035, 0.03, 0.03, 0.03)[giro]
        hp, gp = np.zeros((npi, dim, dim)), np.zeros((npi, dim))  # contributo di ogni piano
        for js, i in enumerate(con):
            m = mossa[i]
            o0 = scansioni[i].origine
            o = m[:3, :3] @ o0 + m[:3, 3]
            v = punti[i] - o0
            r = np.linalg.norm(v, axis=1, keepdims=True)
            p = (o0 + v * (1 + delta / np.maximum(r, 0.05))) @ m[:3, :3].T + m[:3, 3]
            for jp, pl in enumerate(piani):
                k, raggio = _vicini(p, o, pl, altezza, soglia, rng)
                if len(k) < 150:
                    continue
                q = p[k]
                res = q @ pl.n - pl.c
                centro = np.median(res) if giro < 2 else 0.0
                # Lo scarto si misura dal piano, non dalla media dei punti: se una ripresa si scosta dal muro
                # la scala cresce e il muro continua a richiamarla, invece di trattarla tutta come errore.
                scala = max(1.4826 * np.median(np.abs(res - centro)), 0.001)
                w = 1 / (1 + ((res - centro) / (2 * scala)) ** 2) ** 2 / scala**2
                jac = np.zeros((len(k), dim))
                jac[:, 6 * js : 6 * js + 3] = np.cross(q - o, pl.n)
                jac[:, 6 * js + 3 : 6 * js + 6] = pl.n
                b = 6 * ns + 2 * jp
                if jp > 0:  # il pavimento resta fermo a quota zero
                    jac[:, b] = -1.0
                    if pl.asse is not None:  # la parete può ruotare in pianta attorno al suo centro
                        jac[:, b + 1] = -((q - pl.a) @ pl.asse - pl.lungo / 2)
                jac[:, -1] = raggio @ pl.n
                usate = np.flatnonzero(np.abs(jac).sum(0) > 0)
                jj = jac[:, usate]
                hp[jp][np.ix_(usate, usate)] += (jj * w[:, None]).T @ jj
                gp[jp][usate] -= (jj * w[:, None]).T @ res
        # Le riprese sono già unite bene: possono muoversi solo di pochissimo.
        freno, molla = np.zeros(dim), np.zeros(dim)
        for js in range(ns):
            freno[6 * js : 6 * js + 3], freno[6 * js + 3 : 6 * js + 6] = 1 / GIOCO_ROTAZIONE**2, 1 / GIOCO_SPOSTAMENTO**2
        molla[: 6 * ns] = -freno[: 6 * ns] * spostate
        rigido = np.zeros((dim, dim))
        if giri is not None and ns >= 3:
            qui = np.array([mossa[i][:3, :3] @ scansioni[i].origine + mossa[i][:3, 3] for i in con])
            xy = np.array([6 * js + 3 + a for js in range(ns) for a in (0, 1)])
            rigido[np.ix_(xy, xy)], molla_xy = _perno(qui[:, :2], np.radians(np.asarray(giri, float)[con]))
            molla[xy] += molla_xy
            alto = np.arange(ns) * 6 + 5
            piatto = (np.eye(ns) - 1 / ns) / GIOCO_PERNO**2
            rigido[np.ix_(alto, alto)] += piatto
            molla[alto] -= piatto @ qui[:, 2]
        fermi = [2, 3, 4]  # la prima ripresa non ruota né scorre in pianta
        if not taratura or giro < 2:
            fermi.append(dim - 1)

        def risolvi(h, g):
            # I campioni di una parete non sono indipendenti: contano come PUNTI_UTILI.
            h, g = h * PUNTI_UTILI + np.diag(freno) + rigido, g * PUNTI_UTILI + molla
            liberi = np.setdiff1d(np.flatnonzero(np.diag(h) > 0), fermi)
            hh = h[np.ix_(liberi, liberi)]
            x = np.zeros(dim)
            x[liberi] = np.linalg.solve(hh + np.diag(np.diag(hh) * 1e-9 + 1e-3), g[liberi])
            return x

        x = risolvi(hp.sum(0), gp.sum(0))
        spostate += x[: 6 * ns]
        for js, i in enumerate(con):
            om, t = x[6 * js : 6 * js + 3], x[6 * js + 3 : 6 * js + 6]
            m = mossa[i]
            o = m[:3, :3] @ scansioni[i].origine + m[:3, 3]
            a = np.linalg.norm(om)
            kk = np.array([[0, -om[2], om[1]], [om[2], 0, -om[0]], [-om[1], om[0], 0]])
            rot = np.eye(3) + (0 if a < 1e-12 else np.sin(a) / a * kk + (1 - np.cos(a)) / a**2 * kk @ kk)
            passo = np.eye(4)
            passo[:3, :3], passo[:3, 3] = rot, o - rot @ o + t
            mossa[i] = passo @ m
        for jp, pl in enumerate(piani):
            b = 6 * ns + 2 * jp
            if pl.asse is not None:
                meta = pl.a + pl.asse * pl.lungo / 2 + pl.n * x[b]
                a = -x[b + 1]
                rot = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
                pl.n, pl.asse = rot @ pl.n, rot @ pl.asse
                pl.a = meta - pl.asse * pl.lungo / 2
                pl.c = float(pl.n @ pl.a)
            else:
                pl.c += x[b]
        delta += x[-1]
        if giro > 5 and np.abs(x).max() < 2e-5:
            break
    incertezza = None
    if taratura:
        # Si toglie un piano per volta: se la stima cambia molto non è affidabile.
        utili = [k for k in range(npi) if hp[k, -1, -1] > 0]
        prove = np.array([risolvi(hp.sum(0) - hp[k], gp.sum(0) - gp[k])[-1] for k in utili])
        incertezza = float(np.sqrt((len(utili) - 1) / max(len(utili), 1) * ((prove - prove.mean()) ** 2).sum()))
        if incertezza > ERRORE_TIPICO or abs(delta) > 0.04:
            fuori, _, _ = assesta(scansioni, contorno, altezza, soffitto, taratura=False, giri=giri)
            return _a_terra(fuori), 0.0, incertezza
        # Una stima incerta vale in proporzione: buttarla via lascerebbe tutto l'errore, prenderla intera ne aggiungerebbe.
        fiducia = ERRORE_TIPICO**2 / (ERRORE_TIPICO**2 + incertezza**2)
        if fiducia < 0.97:
            delta *= fiducia
            fuori, _, _ = assesta([allunga(s, delta) for s in scansioni], contorno, altezza, soffitto, taratura=False, giri=giri)
            return fuori, float(delta), incertezza
    def applica(muovi):
        return [allunga(s, delta).trasformata(mossa[i] if muovi else np.eye(4)) if i in mossa else s for i, s in enumerate(scansioni)]

    fuori = applica(True)
    # Rifinire non deve mai peggiorare: se succede, le riprese restano dove le aveva messe l'unione.
    if discordanza(fuori, fissi, altezza) > discordanza(scansioni, fissi, altezza) + 0.0005:
        fuori = applica(False)
    return _a_terra(fuori), float(delta), incertezza


def _a_terra(scansioni: list[Scansione]) -> list[Scansione]:
    """Riporta il pavimento a quota zero: correggere le distanze lo alza o lo abbassa, e con lui tutte le altezze."""
    z = []
    for s in scansioni:
        if s.origine is None:
            continue
        v = s.punti - s.origine
        k = (np.abs(s.punti[:, 2]) < 0.05) & (-v[:, 2] > 0.35 * np.linalg.norm(v, axis=1))
        z.append(s.punti[k, 2])
    z = np.concatenate(z) if z else np.zeros(0)
    if len(z) < 500:
        return scansioni
    conta, bordi = np.histogram(z, np.arange(-0.05, 0.0501, 0.002))
    conta = np.convolve(conta, np.ones(5), "same")  # il livello più frequente: un piatto doccia basso non lo sposta
    centro = float(bordi[np.argmax(conta)] + 0.001)
    for _ in range(12):
        vicini = z[np.abs(z - centro) < 0.012]
        nuovo = float(vicini.mean())
        if abs(nuovo - centro) < 2e-5:
            break
        centro = nuovo
    t = np.eye(4)
    t[2, 3] = -centro
    return [s.trasformata(t) for s in scansioni]


def allunga(s: Scansione, delta: float) -> Scansione:
    if not delta or s.origine is None:
        return s

    def sposta(p):
        if p is None or len(p) == 0:
            return p
        d = p - s.origine
        return s.origine + d * (1 + delta / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 0.05))

    grezzi = None if s.grezzi is None else sposta(s.grezzi).astype(np.float32)
    return Scansione(s.nome, sposta(s.punti), s.origine, s.colori, sposta(s.scartati), s.rumore, grezzi)

