"""Messa a piombo e unione di più riprese nello stesso sistema di coordinate."""

from __future__ import annotations

import numpy as np
from scipy.fft import irfft2, rfft2
from scipy.spatial import cKDTree

from .geometria import direzione_dominante, livelli_orizzontali, mat4, normali, piano_orizzontale, riduci, rot_z, rotazione_fra
from .modello import ErroreRilievo, Scansione


def livella(s: Scansione) -> tuple[np.ndarray, float, float | None]:
    """Matrice che rende verticale la Z e porta il pavimento a quota zero.

    Restituisce anche la quota del soffitto (None se non è stato ripreso).
    """
    p, _ = riduci(s.punti, 0.04)
    nn, plan = normali(p)
    buoni = plan < 0.05
    p, nn = p[buoni], nn[buoni]
    piano = piano_orizzontale(p, nn)
    if piano is None:
        raise ErroreRilievo(
            f"{s.nome}: non trovo né pavimento né soffitto. Controlla l'asse verticale scelto e che lo scanner fosse in piano."
        )
    r = rotazione_fra(piano[0], np.array([0, 0, 1.0]))
    p, nn = p @ r.T, nn @ r.T
    livelli = livelli_orizzontali(p, nn)
    grande = max(n for _, n in livelli)
    estesi = [q for q, n in livelli if n > 0.2 * grande]
    pav, sof = estesi[0], estesi[-1]
    occhio = None if s.origine is None else float((r @ s.origine)[2])
    if sof - pav < 1.6:  # un solo piano esteso: è sopra o sotto lo scanner?
        meta = occhio if occhio is not None else float(np.median(p[:, 2]))
        if pav > meta:
            sof, pav = pav, float(np.percentile(p[:, 2], 0.2))
        else:
            sof = None
    return mat4(r, [0, 0, -pav]), pav, None if sof is None else sof - pav


def _icp(src, dst, nn_dst, m, soglie=(0.5, 0.3, 0.15, 0.1, 0.06, 0.04), giri=8):
    """ICP punto-piano; m è la stima iniziale 4x4."""
    albero = cKDTree(dst)
    for soglia in soglie:
        for _ in range(giri):
            q = src @ m[:3, :3].T + m[:3, 3]
            d, i = albero.query(q, distance_upper_bound=soglia, workers=-1)
            ok = np.isfinite(d)
            if ok.sum() < 100:
                break
            q, n = q[ok], nn_dst[i[ok]]
            r = np.einsum("ij,ij->i", dst[i[ok]] - q, n)
            peso = 1 / (1 + (r / (soglia / 3)) ** 2)
            c = q.mean(0)
            a = np.hstack([np.cross(q - c, n), n])
            # Smorzamento: una direzione non vincolata dai piani resta dov'è.
            h = (a * peso[:, None]).T @ a
            x = np.linalg.solve(h + np.eye(6) * 1e-3 * np.trace(h) / 6, (a * peso[:, None]).T @ r)
            ang = np.linalg.norm(x[:3])
            k = np.array([[0, -x[2], x[1]], [x[2], 0, -x[0]], [-x[1], x[0], 0]])
            rot = np.eye(3) + (0 if ang < 1e-12 else np.sin(ang) / ang * k + (1 - np.cos(ang)) / ang**2 * k @ k)
            m = mat4(rot, c - rot @ c + x[3:]) @ m
            if ang < 1e-5 and np.linalg.norm(x[3:]) < 1e-5:
                break
    q = src @ m[:3, :3].T + m[:3, 3]
    d, i = albero.query(q, distance_upper_bound=0.10, workers=-1)
    ok = np.isfinite(d)
    piano = np.abs(np.einsum("ij,ij->i", dst[np.minimum(i, len(dst) - 1)] - q, nn_dst[np.minimum(i, len(dst) - 1)]))
    return m, float(ok.mean()), float(np.median(piano[ok])) if ok.any() else 1.0


# Sul treppiede lo scanner gira ma non cammina: oltre questi scarti l'allineamento è scivolato.
STESSO_PUNTO, STESSO_ANGOLO = 0.15, 8.0
CONTRADDETTI = 0.03  # quota di punti visti "attraverso" da un'altra ripresa oltre la quale qualcosa non torna


def contraddizione(scansioni: list[Scansione], agio=0.10, quanti=12_000) -> float:
    """Quota di punti che stanno dove un'altra ripresa ha visto il vuoto.

    Se le riprese combaciano è quasi zero; se una è scivolata, i suoi muri cadono in mezzo alla stanza delle altre.
    """
    from .linee import Visibilita

    rng = np.random.default_rng(0)
    peggio = 0.0
    for i, s in enumerate(scansioni):
        altre = [x for j, x in enumerate(scansioni) if j != i and x.origine is not None]
        if not altre:
            continue
        p = s.punti if len(s.punti) <= quanti else s.punti[rng.choice(len(s.punti), quanti, replace=False)]
        peggio = max(peggio, float((Visibilita(altre).stato(p, agio=agio) == 1).mean()))
    return peggio


def _correla(src, dst, passo=0.06, quante=3):
    """Traslazioni in pianta che sovrappongono meglio le strutture verticali, dalla migliore."""
    lo = np.minimum(src.min(0), dst.min(0))[:2]
    n = 2 * int(np.ceil((np.maximum(src.max(0), dst.max(0))[:2] - lo).max() / passo) + 2)

    def griglia(p):
        k = ((p[:, :2] - lo) / passo).astype(int)
        g = np.bincount(k[:, 1] * n + k[:, 0], minlength=n * n).reshape(n, n)
        return np.minimum(g, 15).astype(float)

    c = irfft2(rfft2(griglia(dst)) * np.conj(rfft2(griglia(src))), s=(n, n))
    fuori = []
    for _ in range(quante):
        dy, dx = np.unravel_index(np.argmax(c), c.shape)
        fuori.append(np.array([dx - n if dx > n / 2 else dx, dy - n if dy > n / 2 else dy]) * passo)
        vicini = np.arange(-4, 5)  # i picchi seguenti devono essere posizioni davvero diverse
        c[np.ix_((dy + vicini) % n, (dx + vicini) % n)] = -np.inf
    return fuori


def unisci(scansioni: list[Scansione], modo: str = "allineate", rotazioni: list[float | None] | None = None):
    """Porta tutte le riprese nel sistema della prima, già messa a piombo.

    modo = "allineate": i file condividono già le coordinate (E57 registrati).
    modo = "automatico": si cerca la posizione di ogni ripresa. Se per una ripresa
    è indicata la rotazione, la si considera fatta dallo stesso punto della prima.
    """
    rotazioni = rotazioni or [None] * len(scansioni)
    if modo == "allineate" or len(scansioni) == 1:
        tutti = Scansione("tutte", np.vstack([s.punti for s in scansioni]), scansioni[0].origine)
        m, _, _ = livella(tutti)
        return [s.trasformata(m) for s in scansioni], []

    prime, note = [], []
    for s, rot in zip(scansioni, rotazioni):
        m, _, _ = livella(s)
        if rot is not None:
            m = mat4(rot_z(rot)) @ m
        prime.append(s.trasformata(m))
    fatte = [prime[0]]
    for s, rot in zip(prime[1:], rotazioni[1:]):
        dst, _ = riduci(np.vstack([f.punti for f in fatte]), 0.05)
        n_dst, plan = normali(dst)
        dst, n_dst = dst[plan < 0.08], n_dst[plan < 0.08]
        src, _ = riduci(s.punti, 0.05)
        n_src, plan = normali(src)
        src, n_src = src[plan < 0.08], n_src[plan < 0.08]
        if len(src) > 25_000:
            k = np.random.default_rng(0).choice(len(src), 25_000, replace=False)
            src, n_src = src[k], n_src[k]
        base = direzione_dominante(n_dst) - direzione_dominante(n_src)
        fermo = rot is not None and s.origine is not None and fatte[0].origine is not None
        prove = []
        if fermo:
            # La rotazione segnata sul treppiede è approssimata: la correggono i muri, se lo scarto è piccolo.
            scarto = (base + 45) % 90 - 45
            for a in dict.fromkeys((round(scarto, 3) if abs(scarto) < STESSO_ANGOLO else 0.0, 0.0)):
                giro = rot_z(a)
                t = fatte[0].origine - giro @ s.origine
                m, sovr, sc = _icp(src, dst, n_dst, mat4(giro, [t[0], t[1], 0]), soglie=(0.15, 0.10, 0.06, 0.04))
                passo = np.linalg.norm((m[:3, :3] @ s.origine + m[:3, 3] - fatte[0].origine)[:2])
                angolo = abs(np.degrees(np.arctan2(m[1, 0], m[0, 0])))
                if passo <= STESSO_PUNTO and angolo <= STESSO_ANGOLO + 1:
                    prove.append((m, sovr, sc, contraddizione([*fatte, s.trasformata(m)])))
        fermo = bool(prove) and min(x[3] for x in prove) <= CONTRADDETTI
        if not fermo:
            v_dst, v_src = dst[np.abs(n_dst[:, 2]) < 0.3], src[np.abs(n_src[:, 2]) < 0.3]
            for k in range(4):
                giro = rot_z(base + 90 * k)
                for t in _correla(v_src @ giro.T, v_dst):
                    m, sovr, sc = _icp(src, dst, n_dst, mat4(giro, [t[0], t[1], 0]))
                    prove.append((m, sovr, sc, contraddizione([*fatte, s.trasformata(m)])))
        # Non basta che molti punti coincidano: le riprese non devono vedere una attraverso i muri dell'altra.
        prove.sort(key=lambda x: x[1] - 3 * x[3], reverse=True)
        m, sovrapposizione, scarto, contro = prove[0]
        if sovrapposizione < 0.25:
            raise ErroreRilievo(
                f"Non riesco ad allineare «{s.nome}» alle altre riprese (sovrapposizione {sovrapposizione:.0%}). "
                "Servono riprese che inquadrino in parte le stesse pareti."
            )

        def lontana(x):
            d = np.linalg.inv(m) @ x[0]
            return np.linalg.norm(d[:2, 3]) > 0.15 or abs(np.degrees(np.arctan2(d[1, 0], d[0, 0]))) > 5

        altre = [x[1] - 3 * x[3] for x in prove[1:] if lontana(x)]
        note.append(
            {
                "scansione": s.nome,
                "sovrapposizione": round(sovrapposizione, 3),
                "scarto_mm": round(scarto * 1000, 1),
                "contraddizione": round(contro, 3),
                "spostata": rot is not None and not fermo,
                "ambigua": not fermo and bool(altre) and max(altre) > 0.93 * (sovrapposizione - 3 * contro),
            }
        )
        fatte.append(s.trasformata(m))
    tutti = Scansione("tutte", np.vstack([s.punti for s in fatte]), fatte[0].origine)
    m, _, _ = livella(tutti)
    return [s.trasformata(m) for s in fatte], note
