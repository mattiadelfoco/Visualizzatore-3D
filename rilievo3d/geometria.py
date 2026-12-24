"""Operazioni di base sulle nuvole di punti (solo numpy e scipy)."""

from __future__ import annotations

import numpy as np
from scipy.spatial import cKDTree


def riduci(punti: np.ndarray, passo: float, colori: np.ndarray | None = None):
    """Tiene un punto medio per ogni cubetto di lato `passo`.

    Rende uniforme la densità: vicino allo scanner i punti sono molti di più.
    """
    if len(punti) == 0:
        return punti, colori
    k = np.floor((punti - punti.min(0)) / passo).astype(np.int64)
    dim = k.max(0) + 1
    chiave = (k[:, 0] * dim[1] + k[:, 1]) * dim[2] + k[:, 2]
    _, inv, n = np.unique(chiave, return_inverse=True, return_counts=True)

    def media(a):
        return np.stack([np.bincount(inv, a[:, i]) / n for i in range(a.shape[1])], 1)

    return media(punti), None if colori is None else media(colori.astype(float)).astype(np.uint8)


def normali(punti: np.ndarray, k: int = 30, raggio: float = 0.12):
    """Normale e planarità locale (0 = superficie perfettamente piana)."""
    k = min(k, len(punti))
    albero = cKDTree(punti)
    nn = np.empty((len(punti), 3))
    planarita = np.empty(len(punti))
    for i in range(0, len(punti), 100_000):
        blocco = slice(i, i + 100_000)
        d, idx = albero.query(punti[blocco], k=k, workers=-1)
        vicini = punti[idx]
        peso = (d <= raggio).astype(float)[..., None]
        somma = peso.sum(1, keepdims=True)
        c = vicini - (vicini * peso).sum(1, keepdims=True) / somma
        cov = np.einsum("nki,nkj->nij", c * peso, c) / somma
        w, v = np.linalg.eigh(cov)
        nn[blocco] = v[:, :, 0]
        planarita[blocco] = w[:, 0] / np.maximum(w.sum(1), 1e-12)
    return nn, planarita


def rotazione_fra(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Rotazione 3x3 minima che porta il versore a su b."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), float(a @ b)
    if c < -0.999999:
        asse = np.cross(a, [1, 0, 0] if abs(a[0]) < 0.9 else [0, 1, 0])
        asse /= np.linalg.norm(asse)
        return 2 * np.outer(asse, asse) - np.eye(3)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def rot_z(gradi: float) -> np.ndarray:
    a = np.radians(gradi)
    return np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])


def mat4(r=None, t=None) -> np.ndarray:
    m = np.eye(4)
    if r is not None:
        m[:3, :3] = r
    if t is not None:
        m[:3, 3] = t
    return m


def piano_minimi_quadrati(p: np.ndarray, tolleranza: float, iterazioni: int = 5):
    """Piano n·x = d adattato ai punti, scartando via via quelli lontani."""
    q = p
    for _ in range(iterazioni):
        c = q.mean(0)
        _, _, vt = np.linalg.svd(q - c, full_matrices=False)
        n = vt[2]
        d = n @ c
        scarto = np.abs(p @ n - d)
        vicini = p[scarto < tolleranza]
        if len(vicini) < 10:
            break
        q = vicini
    return n, float(d)


def piano_orizzontale(punti, nn, seme=0, inclinazione_max=12.0, tolleranza=0.02, prove=400):
    """RANSAC: il piano quasi orizzontale più esteso. Restituisce (n, d) o None."""
    quasi = np.abs(nn[:, 2]) > np.cos(np.radians(inclinazione_max + 5))
    p = punti[quasi]
    if len(p) < 50:
        return None
    rng = np.random.default_rng(seme)
    if len(p) > 20_000:
        p = p[rng.choice(len(p), 20_000, replace=False)]
    migliore, voti = None, 0
    for _ in range(prove):
        a, b, c = p[rng.choice(len(p), 3, replace=False)]
        n = np.cross(b - a, c - a)
        lung = np.linalg.norm(n)
        if lung < 1e-3:
            continue
        n /= lung
        if abs(n[2]) < np.cos(np.radians(inclinazione_max)):
            continue
        v = np.count_nonzero(np.abs(p @ n - n @ a) < tolleranza)
        if v > voti:
            migliore, voti = (n, n @ a), v
    if migliore is None:
        return None
    n, d = migliore
    n, d = piano_minimi_quadrati(p[np.abs(p @ n - d) < 2 * tolleranza], tolleranza)
    return (n, d) if n[2] > 0 else (-n, -d)


def livelli_orizzontali(punti, nn, passo=0.02):
    """Quote dei piani orizzontali con la rispettiva estensione, dal basso."""
    z = punti[np.abs(nn[:, 2]) > 0.9, 2]
    if len(z) == 0:
        return []
    bordi = np.arange(z.min() - 2 * passo, z.max() + 3 * passo, passo)
    h, _ = np.histogram(z, bordi)
    h3 = np.convolve(h, [1, 1, 1], "same")
    livelli = []
    for i in np.argsort(-h3):
        q = (bordi[i] + bordi[i + 1]) / 2
        if h3[i] < max(20, 0.02 * h3.max()):
            break
        if all(abs(q - a) > 0.08 for a, _ in livelli):
            livelli.append((float(np.median(z[np.abs(z - q) < 1.5 * passo])), int(h3[i])))
    return sorted(livelli)


def direzione_dominante(nn: np.ndarray) -> float:
    """Angolo in gradi (0-90) della trama ortogonale delle pareti."""
    v = nn[np.abs(nn[:, 2]) < 0.2]
    if len(v) == 0:
        return 0.0
    ang = np.degrees(np.arctan2(v[:, 1], v[:, 0])) % 90
    h, _ = np.histogram(ang, np.arange(0, 91))
    h = h + np.roll(h, 1) + np.roll(h, -1)
    centro = float(np.argmax(h)) + 0.5
    for finestra in (3.0, 1.5, 1.0):
        d = (ang - centro + 45) % 90 - 45
        centro += float(np.mean(d[np.abs(d) < finestra]))
    return centro % 90


def scarta_riflessi(punti: np.ndarray, origine: np.ndarray, vicini: int = 11, minimi: int = 3) -> np.ndarray:
    """Maschera dei punti attendibili.

    Superfici lucide, cromature e spigoli producono misure isolate: la distanza non
    somiglia a quella dei raggi lanciati quasi nella stessa direzione.
    """
    d = punti - origine
    r = np.linalg.norm(d, axis=1)
    versori = d / np.maximum(r, 1e-6)[:, None]
    _, idx = cKDTree(versori).query(versori, k=vicini + 1, workers=-1)
    simili = np.abs(r[idx[:, 1:]] - r[:, None]) < 0.04 + 0.06 * r[:, None]
    return simili.sum(1) >= minimi


# --- Pulizia per sensori rumorosi -----------------------------------------------------


def stima_rumore(p: np.ndarray, campioni: int = 4000) -> float:
    """Scarto tipico dei punti dalla superficie locale (metri)."""
    if len(p) < 5000:
        return 0.0
    rng = np.random.default_rng(0)
    base = p if len(p) < 1_500_000 else p[rng.choice(len(p), 1_500_000, replace=False)]
    albero = cKDTree(base)
    q = base[rng.choice(len(base), campioni, replace=False)]
    vicini = albero.query_ball_point(q, 0.05, workers=-1)
    scarti = []
    for v in vicini:
        if len(v) < 25:
            continue
        x = base[v if len(v) < 150 else rng.choice(v, 150, replace=False)]
        x = x - x.mean(0)
        scarti.append(np.sqrt(max(np.linalg.eigvalsh(x.T @ x / len(x))[0], 0)))
    return float(np.percentile(scarti, 40)) if len(scarti) > 200 else 0.0


def leviga(p: np.ndarray, rumore: float, passo: float = 0.012, giri: int = 2) -> np.ndarray:
    """Riporta i punti sulla superficie media locale.

    Ogni cella vale quanto i punti che contiene, così pochi ritorni sbagliati non pesano.
    Il piano locale si adatta in modo robusto: vicino a uno spigolo conta il lato più popolato.
    """
    q, peso = _celle(p, np.ones(len(p)), passo)
    raggio = float(np.clip(4.5 * rumore, 0.03, 0.055))
    for giro in range(giri):
        albero = cKDTree(q)
        quanti, prove = (36, 2) if giro == 0 else (72, 3)
        nuovo, somma = q.astype(np.float32), np.zeros(len(q), np.float32)
        qf, pf = q.astype(np.float32), peso.astype(np.float32)
        for i in range(0, len(q), 40_000):
            b = slice(i, i + 40_000)
            d, j = albero.query(q[b], k=quanti, distance_upper_bound=raggio, workers=-1)
            ok = np.isfinite(d)
            j = np.where(ok, j, 0)
            w0 = np.where(ok, pf[j] * (1 - (np.where(ok, d, raggio) / raggio) ** 2), 0.0).astype(np.float32)
            somma[b] = w0.sum(1)
            x = qf[j] - qf[b][:, None]
            w = w0
            for _ in range(prove):
                s = np.maximum(w.sum(1), 1e-9)
                c = np.matmul(w[:, None], x)[:, 0] / s[:, None]
                y = x - c[:, None]
                cov = np.matmul((y * w[..., None]).transpose(0, 2, 1), y) / s[:, None, None]
                normale = np.linalg.eigh(cov)[1][:, :, 0]
                dist = np.matmul(y, normale[..., None])[..., 0]
                w = w0 / (1 + (dist / np.float32(1.5 * rumore)) ** 2) ** 2
            mossa = np.einsum("ni,ni->n", c, normale)
            nuovo[b] = qf[b] + normale * np.clip(mossa, -3.5 * rumore, 3.5 * rumore)[:, None]
        if giro == 0:  # celle quasi vuote rispetto a ciò che hanno intorno: ritorni sbagliati
            zona = albero.query(q, k=20, workers=-1)[1]
            tieni = (somma > 0.06 * np.median(somma)) & (somma > 0.12 * np.median(somma[zona], axis=1))
            nuovo, peso = nuovo[tieni], peso[tieni]
        # Le celle attraversate dal rumore sono finite sulla stessa superficie: se ne tiene una.
        q, peso = _celle(nuovo.astype(float), peso, passo)
    return q


def _celle(p, peso, passo):
    """Media pesata dei punti di ogni cella."""
    k = np.floor((p - p.min(0)) / passo).astype(np.int64)
    dim = k.max(0) + 1
    chiave = (k[:, 0] * dim[1] + k[:, 1]) * dim[2] + k[:, 2]
    ordine = np.argsort(chiave, kind="stable")
    chiave, p, peso = chiave[ordine], p[ordine], peso[ordine]
    inizio = np.flatnonzero(np.r_[True, np.diff(chiave) > 0])
    s = np.add.reduceat(peso, inizio)
    return np.add.reduceat(p * peso[:, None], inizio, axis=0) / s[:, None], s
