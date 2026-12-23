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


def _correla(src, dst, passo=0.06):
    """Traslazione in pianta che sovrappone meglio le strutture verticali."""
    lo = np.minimum(src.min(0), dst.min(0))[:2]
    n = 2 * int(np.ceil((np.maximum(src.max(0), dst.max(0))[:2] - lo).max() / passo) + 2)

    def griglia(p):
        k = ((p[:, :2] - lo) / passo).astype(int)
        g = np.bincount(k[:, 1] * n + k[:, 0], minlength=n * n).reshape(n, n)
        return np.minimum(g, 15).astype(float)

    c = irfft2(rfft2(griglia(dst)) * np.conj(rfft2(griglia(src))), s=(n, n))
    dy, dx = np.unravel_index(np.argmax(c), c.shape)
    return np.array([dx - n if dx > n / 2 else dx, dy - n if dy > n / 2 else dy]) * passo, float(c.max())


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
        if rot is not None and s.origine is not None and fatte[0].origine is not None:
            t = fatte[0].origine - s.origine
            partenze = [mat4(None, [t[0], t[1], 0])]
        else:
            base = direzione_dominante(n_dst) - direzione_dominante(n_src)
            partenze = []
            v_dst, v_src = dst[np.abs(n_dst[:, 2]) < 0.3], src[np.abs(n_src[:, 2]) < 0.3]
            for k in range(4):
                r = rot_z(base + 90 * k)
                t, _ = _correla(v_src @ r.T, v_dst)
                partenze.append(mat4(r, [t[0], t[1], 0]))
        prove = [_icp(src, dst, n_dst, m) for m in partenze]
        m, sovrapposizione, scarto = max(prove, key=lambda x: x[1])
        if sovrapposizione < 0.25:
            raise ErroreRilievo(
                f"Non riesco ad allineare «{s.nome}» alle altre riprese (sovrapposizione {sovrapposizione:.0%}). "
                "Servono riprese che inquadrino in parte le stesse pareti."
            )
        seconda = sorted((x[1] for x in prove), reverse=True)[1:2]
        note.append(
            {
                "scansione": s.nome,
                "sovrapposizione": round(sovrapposizione, 3),
                "scarto_mm": round(scarto * 1000, 1),
                "ambigua": bool(seconda and seconda[0] > 0.93 * sovrapposizione),
            }
        )
        fatte.append(s.trasformata(m))
    tutti = Scansione("tutte", np.vstack([s.punti for s in fatte]), fatte[0].origine)
    m, _, _ = livella(tutti)
    return [s.trasformata(m) for s in fatte], note
