"""Forme elementari con cui sono costruiti i modelli del catalogo.

Riferimento di ogni modello, in metri: x lungo la parete (0 = mezzeria), y sporgenza dal
muro (0 = filo parete), z quota dal pavimento. Le facce guardano verso l'esterno.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

import numpy as np
from ezdxf.math.triangulation import mapbox_earcut_2d
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

_finezza: ContextVar[float] = ContextVar("finezza", default=1.0)  # una per thread: i calcoli in parallelo non si disturbano


@contextmanager
def finezza(valore: float):
    """Quante suddivisioni usano le curve: 1 per il rendering, meno per il DWG."""
    prima = _finezza.set(valore)
    try:
        yield
    finally:
        _finezza.reset(prima)


def _n(quanti: int, minimo: int = 2) -> int:
    return max(minimo, round(quanti * _finezza.get()))


@dataclass
class Pezzo:
    """Parte di un modello, di un solo materiale."""

    parte: str  # a cosa serve: decide il materiale e, nell'interfaccia, la finitura modificabile
    v: np.ndarray
    f: np.ndarray
    linee: list[np.ndarray] = field(default_factory=list)  # spigoli arrotondati da disegnare comunque
    piega: float = 38.0  # gradi: oltre, lo spigolo è vivo

    def mosso(self, d=(0, 0, 0), giro=0.0, specchio=False) -> "Pezzo":
        """Specchiato in x, poi ruotato attorno a z (gradi), poi spostato."""
        m = np.eye(3)
        if giro:
            a = np.radians(giro)
            m[:2, :2] = [[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]
        if specchio:
            m = m @ np.diag([-1.0, 1, 1])
        f = self.f[:, ::-1] if specchio else self.f
        return Pezzo(self.parte, self.v @ m.T + d, f, [x @ m.T + d for x in self.linee], self.piega)


def muovi(pezzi, d=(0, 0, 0), giro=0.0, specchio=False) -> list[Pezzo]:
    return [p.mosso(d, giro, specchio) for p in pezzi]


# --- Contorni in pianta: anelli antiorari con sempre lo stesso numero di punti ---------------


def rett(x0, x1, y0, y1, r=0.005, k=6):
    """Rettangolo raccordato; r è un numero o (davanti a destra, davanti a sinistra, dietro a sinistra, dietro a destra)."""
    k = _n(k)
    raggi = np.broadcast_to(np.asarray(r, float), (4,)).copy()
    raggi = np.clip(raggi, 1e-5, 0.4999 * min(x1 - x0, y1 - y0))
    a = np.linspace(0, np.pi / 2, k + 1)
    centri = ((x1, y1, -1, -1), (x0, y1, 1, -1), (x0, y0, 1, 1), (x1, y0, -1, 1))
    p = []
    for i, ((x, y, sx, sy), q) in enumerate(zip(centri, raggi)):
        p.append(np.c_[x + sx * q + q * np.cos(a + i * np.pi / 2), y + sy * q + q * np.sin(a + i * np.pi / 2)])
    return np.vstack(p)


def di(w, y0, y1, r=0.03, fronte=None, pot=2.0, k=5, m=36):
    """Forma a D: dietro dritta con angoli raccordati, davanti curva (pot 2 = ellisse, oltre = più squadrata)."""
    k, m = _n(k), _n(m, 8)
    lung = y1 - y0
    fronte = float(np.clip(w * 0.62 if fronte is None else fronte, 1e-4, lung * 0.97))
    r = float(np.clip(r, 1e-5, min(w * 0.49, lung - fronte - 1e-5) if lung - fronte > 2e-5 else 1e-5))
    a = np.linspace(0, np.pi, m + 1)
    c, s = np.cos(a), np.sin(a)
    davanti = np.c_[w / 2 * np.sign(c) * np.abs(c) ** (2 / pot), y1 - fronte + fronte * s ** (2 / pot)]
    b = np.linspace(0, np.pi / 2, k + 1)
    sin = np.c_[-w / 2 + r + r * np.cos(b + np.pi), y0 + r + r * np.sin(b + np.pi)]
    des = np.c_[w / 2 - r + r * np.cos(b + 1.5 * np.pi), y0 + r + r * np.sin(b + 1.5 * np.pi)]
    return np.vstack([davanti, sin, des])


def ovale(w, y0, y1, pot=2.0, n=64):
    a = np.linspace(0, 2 * np.pi, _n(n, 16), endpoint=False)
    c, s = np.cos(a), np.sin(a)
    return np.c_[w / 2 * np.sign(c) * np.abs(c) ** (2 / pot), (y0 + y1) / 2 + (y1 - y0) / 2 * np.sign(s) * np.abs(s) ** (2 / pot)]


class Vivo(np.ndarray):
    """Anello a metà di uno spigolo smussato: nei disegni 2D diventa una linea."""


# --- Sagoma rilevata: ritocco morbido e simmetrico che porta il modello sulla forma vera ---------

NODI_QUOTA = (0.0, 0.35, 0.70, 1.0)  # dal basso al bordo
NODI_FONDO = (0.0, 0.35, 0.70, 1.0)  # dal muro al davanti
SAGOMA = len(NODI_QUOTA) * (len(NODI_FONDO) + 2)  # quanti numeri servono


def _peso(t, nodi):
    """Pesi (N, nodi) di un'interpolazione senza spigoli."""
    t = np.clip(t, 0, 1)
    k = np.clip(np.searchsorted(nodi, t, side="right") - 1, 0, len(nodi) - 2)
    n = np.asarray(nodi)
    s = (t - n[k]) / (n[k + 1] - n[k])
    s = s * s * (3 - 2 * s)
    w = np.zeros((len(t), len(nodi)))
    w[np.arange(len(t)), k] = 1 - s
    w[np.arange(len(t)), k + 1] = s
    return w


def sagomato(pezzi, coeff, stesso_ingombro=True) -> list[Pezzo]:
    """Allarga o stringe il corpo in ceramica quota per quota; di norma l'ingombro in pianta non cambia.

    I primi coefficienti regolano la larghezza (quota × distanza dal muro), gli altri la sporgenza
    (quota × mezzeria o fianchi). Zero lascia il modello com'è.
    """
    c = np.asarray(coeff, float)
    corpo = next((p for p in pezzi if p.parte == "ceramica"), None)
    if corpo is None or not c.any():
        return list(pezzi)
    lo, hi = corpo.v.min(0), corpo.v.max(0)
    nq, nf = len(NODI_QUOTA), len(NODI_FONDO)
    largo, lungo = c[: nq * nf].reshape(nq, nf), c[nq * nf :].reshape(nq, 2)
    mossi = [p.parte == "sedile" or (p.parte == "ceramica" and p.v[:, 2].min() < hi[2] - 0.003) for p in pezzi]

    def sposta(v):
        h = _peso((v[:, 2] - lo[2]) / (hi[2] - lo[2]), NODI_QUOTA)
        y = _peso(v[:, 1] / hi[1], NODI_FONDO)
        fianco = np.clip(np.abs(v[:, 0]) / hi[0], 0, 1) ** 2
        return np.c_[v[:, 0] * (1 + np.einsum("ij,ik,jk->i", h, y, largo)), v[:, 1] * (1 + (h @ lungo[:, 0]) + (h @ lungo[:, 1]) * fianco), v[:, 2]]

    nuovi = [sposta(p.v) if m else p.v for p, m in zip(pezzi, mossi)]
    prima = np.vstack([p.v for p, m in zip(pezzi, mossi) if m])
    dopo = np.vstack([v for v, m in zip(nuovi, mossi) if m])
    k = np.array([np.abs(prima[:, 0]).max() / np.abs(dopo[:, 0]).max(), prima[:, 1].max() / dopo[:, 1].max(), 1.0]) if stesso_ingombro else np.ones(3)
    return [Pezzo(p.parte, v * k, p.f, [sposta(q) * k for q in p.linee], p.piega) if m else p for p, v, m in zip(pezzi, nuovi, mossi)]


def a_quota(anello, z):
    return np.c_[anello, np.full(len(anello), float(z))] if np.ndim(z) == 0 else np.c_[anello, z]


# --- Superfici ---------------------------------------------------------------------------------


def loft(parte, sezioni, sotto=True, sopra=True, linee=(), piega=38.0, colmo=0.0) -> Pezzo:
    """Superficie che passa per gli anelli; linee: altri anelli, oltre a quelli Vivo, da disegnare come spigoli."""
    n, m = len(sezioni[0]), len(sezioni)
    v = [np.vstack(sezioni)]
    i = np.arange(n)
    j = (i + 1) % n
    f = []
    for k in range(m - 1):
        a, b = k * n, (k + 1) * n
        # La diagonale più corta evita pieghe finte sulle superfici svergolate.
        p, q = v[0][a:b], v[0][b : b + n]
        corta = np.linalg.norm(p[i] - q[j], axis=1) <= np.linalg.norm(p[j] - q[i], axis=1) + 1e-9
        t = np.where(corta[:, None, None], np.stack([np.c_[a + i, a + j, b + j], np.c_[a + i, b + j, b + i]], 1),
                     np.stack([np.c_[a + i, a + j, b + i], np.c_[a + j, b + j, b + i]], 1))  # fmt: skip
        f.append(t.reshape(-1, 3))
    tot = n * m
    for serve, k in ((sotto, 0), (sopra, m - 1)):
        if serve:
            c = sezioni[k].mean(0, keepdims=True)
            if k:
                c = c + [0, 0, colmo]
            v.append(c)
            f.append(np.c_[k * n + j, k * n + i, np.full(n, tot)] if k == 0 else np.c_[k * n + i, k * n + j, np.full(n, tot)])
            tot += 1
    segnati = sorted({*(k for k, x in enumerate(sezioni) if isinstance(x, Vivo)), *linee})
    chiuse = [np.vstack([np.asarray(sezioni[k]), np.asarray(sezioni[k][:1])]) for k in segnati]
    return Pezzo(parte, np.vstack(v), _pulite(np.vstack(v), np.vstack(f).astype(int)), chiuse, piega)


def _pulite(v, f):
    area = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1)
    return f[area > 1e-12]


def bordo(crea, z, r, verso=1, passi=4):
    """Anelli di uno spigolo arrotondato: crea(rientro) dà l'anello; verso 1 = verso l'alto."""
    a = np.linspace(0, np.pi / 2, _n(passi) + 1)
    if verso > 0:
        fuori = [a_quota(crea(r * (1 - np.cos(t))), z - r + r * np.sin(t)) for t in a]
    else:
        fuori = [a_quota(crea(r * (1 - np.sin(t))), z + r - r * np.cos(t)) for t in a]
    if r < 0.013:  # i raccordi ampi non hanno uno spigolo da disegnare
        fuori[len(a) // 2] = fuori[len(a) // 2].view(Vivo)
    return fuori


def scatola(parte, x0, x1, y0, y1, z0, z1, r=0.003, smusso=0.0015) -> Pezzo:
    """Parallelepipedo con spigoli verticali raccordati e bordi appena smussati."""
    smusso = min(smusso, (z1 - z0) * 0.45, (x1 - x0) * 0.45, (y1 - y0) * 0.45)
    r = max(r, smusso * 1.05)

    def s(d):
        return rett(x0 + d, x1 - d, y0 + d, y1 - d, max(r - d, 1e-4), 4)

    basso, alto = bordo(s, z0, smusso, -1, 3), bordo(s, z1, smusso, 1, 3)
    p = loft(parte, basso + alto)
    if r < 0.012:  # spigoli verticali
        for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
            sx, sy = (1 if x == x0 else -1), (1 if y == y0 else -1)
            q = r * (1 - np.sqrt(0.5))
            p.linee.append(np.array([[x + sx * q, y + sy * q, z0 + smusso / 2], [x + sx * q, y + sy * q, z1 - smusso / 2]]))
    return p


def girato(p: Pezzo, asse: str) -> Pezzo:
    """Porta l'asse z del pezzo lungo x oppure y (rotazione di 90° attorno all'origine)."""
    m = {"x": np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]], float), "y": np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)}[asse]
    return Pezzo(p.parte, p.v @ m.T, p.f, [x @ m.T for x in p.linee], p.piega)


def pannello(parte, x0, x1, y0, y1, z0, z1, r=0.0, smusso=0.0015) -> Pezzo:
    """Lastra verticale: gli angoli raccordati sono quelli che si vedono di fronte."""
    smusso = min(smusso, (y1 - y0) * 0.45)

    def s(d):  # nel piano di fronte: x e -z
        return rett(x0 + d, x1 - d, -z1 + d, -z0 - d, max(r - d, smusso, 1e-4), 6 if r > 0.004 else 2)

    basso, alto = bordo(s, y0, smusso, -1, 2), bordo(s, y1, smusso, 1, 2)
    return girato(loft(parte, basso + alto), "y")


def tornito(parte, profilo, centro=(0, 0, 0), asse=(0, 0, 1), n=40, linee=(), piega=38.0, tappi=True) -> Pezzo:
    """Solido di rotazione. profilo: coppie (raggio, quota lungo l'asse) dal basso all'alto."""
    n = _n(n, 10)
    e3 = np.asarray(asse, float) / np.linalg.norm(asse)
    e1 = np.cross([0, 1.0, 0] if abs(e3[1]) < 0.9 else [1.0, 0, 0], e3)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(e3, e1)
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    giro = np.outer(np.cos(a), e1) + np.outer(np.sin(a), e2)
    sez = [np.asarray(centro) + giro * max(r, 1e-6) + e3 * z for r, z in profilo]
    return loft(parte, sez, sotto=tappi, sopra=tappi, linee=linee, piega=piega)


def cilindro(parte, a, b, r, smusso=0.001, n=32) -> Pezzo:
    a, b = np.asarray(a, float), np.asarray(b, float)
    h = float(np.linalg.norm(b - a))
    s = min(smusso, r * 0.4, h * 0.4)
    q = s * (1 - np.sqrt(0.5))
    prof = [(r - s, 0), (r - q, q), (r, s), (r, h - s), (r - q, h - q), (r - s, h)]
    return tornito(parte, prof, a, b - a, n, linee=(1, 4), piega=50)


def percorso(punti, r=0.02, k=7):
    """Spezzata nello spazio con le curve raccordate."""
    p = [np.asarray(q, float) for q in punti]
    fuori = [p[0]]
    for a, b, c in zip(p, p[1:], p[2:]):
        u, v = a - b, c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        u, v = u / lu, v / lv
        ang = np.arccos(np.clip(u @ v, -1, 1))
        if ang > np.pi - 0.02:
            continue
        t = min(r / np.tan(ang / 2), lu * 0.49, lv * 0.49)
        raggio = t * np.tan(ang / 2)
        bis = (u + v) / np.linalg.norm(u + v)
        centro = b + bis * raggio / np.sin(ang / 2)
        e1 = (b + u * t - centro) / raggio
        e2 = (b + v * t) - centro
        e2 = e2 - (e2 @ e1) * e1
        e2 /= np.linalg.norm(e2)
        for x in np.linspace(0, np.pi - ang, _n(k, 3) + 1):
            fuori.append(centro + raggio * (np.cos(x) * e1 + np.sin(x) * e2))
    fuori.append(p[-1])
    return np.array(fuori)


def tubo(parte, punti, r, n=18, schiaccia=1.0) -> Pezzo:
    """Tubo lungo una linea; r costante o uno per punto."""
    p = np.asarray(punti, float)
    n = _n(n, 8)
    r = np.broadcast_to(np.asarray(r, float), (len(p),))
    d = np.diff(p, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    t = np.vstack([d[:1], d[:-1] + d[1:], d[-1:]])
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    e = np.cross([0, 0, 1.0] if abs(t[0, 2]) < 0.9 else [1.0, 0, 0], t[0])
    e /= np.linalg.norm(e)
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    sez = []
    for q, w, k in zip(p, t, r):
        e = e - (e @ w) * w
        e /= np.linalg.norm(e)
        g = np.cross(w, e)
        sez.append(q + k * (np.outer(np.cos(a), e) + schiaccia * np.outer(np.sin(a), g)))
    return loft(parte, sez, piega=50)


def estruso(parte, poligono, z0, z1, piega=30.0) -> Pezzo:
    """Solido a pianta qualsiasi (anche forata) fra due quote, a spigoli vivi."""
    v, f = [], []
    n = 0
    for an, verso in [(poligono.exterior, 1), *((i, -1) for i in poligono.interiors)]:
        c = np.array(an.coords)[:-1]
        if an.is_ccw != (verso == 1):
            c = c[::-1]
        m = len(c)
        v += [a_quota(c, z0), a_quota(c, z1)]
        i = np.arange(m)
        j = (i + 1) % m
        f += [np.c_[n + i, n + j, n + m + j], np.c_[n + i, n + m + j, n + m + i]]
        n += 2 * m
    v = np.vstack(v)
    chiave = {tuple(np.round(q, 7)): i for i, q in enumerate(v)}
    piani = []
    for t in mapbox_earcut_2d(list(poligono.exterior.coords)[:-1], [list(i.coords)[:-1] for i in poligono.interiors]):
        q = [(p.x, p.y) for p in t]
        if (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]) < 0:
            q = q[::-1]
        piani.append([[chiave[tuple(np.round((*a, z), 7))] for a in q] for z in (z0, z1)])
    piani = np.array(piani)
    f += [piani[:, 0, ::-1], piani[:, 1]]
    f = np.vstack(f).astype(int)
    return Pezzo(parte, v, _pulite(v, f), [], piega)


def cuscino(parte, x0, x1, y0, y1, z0, z1, r=0.05, gonfio=0.02) -> Pezzo:
    """Imbottitura: spigoli molto morbidi e superficie appena bombata."""
    r = min(r, (z1 - z0 - gonfio) * 0.49, (x1 - x0) * 0.4, (y1 - y0) * 0.4)

    def s(d):
        return rett(x0 + d, x1 - d, y0 + d, y1 - d, max(r * 1.2 - d * 0.6, 0.004), 6)

    sez = bordo(s, z0, r, -1, 5)
    alto = bordo(s, z1 - gonfio, r, 1, 6)
    cucitura = len(sez) + len(alto) // 2
    sez += alto
    ult = sez[-1]
    c = ult.mean(0)
    for t in (0.75, 0.45, 0.2):
        q = c + (ult - c) * [t, t, 1]
        q[:, 2] += gonfio * (1 - t**2)
        sez.append(q)
    return loft(parte, sez, colmo=gonfio * 0.04, piega=60, linee=(cucitura,))


# --- Normali e spigoli --------------------------------------------------------------------------


def separa(v, f, piega=38.0):
    """Reticolo con normali: i vertici sugli spigoli vivi sono sdoppiati.

    Restituisce vertici, normali, triangoli e i lati vivi (coppie di indici originali).
    """
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    area = np.linalg.norm(n, axis=1, keepdims=True)
    u = n / np.maximum(area, 1e-20)
    m = len(f)
    faccia = np.tile(np.arange(m), 3)
    a, b = np.r_[f[:, 0], f[:, 1], f[:, 2]], np.r_[f[:, 1], f[:, 2], f[:, 0]]
    ang_a, ang_b = np.r_[np.arange(m), np.arange(m) + m, np.arange(m) + 2 * m], np.r_[np.arange(m) + m, np.arange(m) + 2 * m, np.arange(m)]
    basso, alto = np.minimum(a, b), np.maximum(a, b)
    ordine = np.lexsort((alto, basso))
    basso, alto, faccia = basso[ordine], alto[ordine], faccia[ordine]
    # Per ogni lato, l'angolo della faccia sul vertice minore e su quello maggiore.
    minore = np.where(a < b, ang_a, ang_b)[ordine]
    maggiore = np.where(a < b, ang_b, ang_a)[ordine]
    uguale = (basso[1:] == basso[:-1]) & (alto[1:] == alto[:-1])
    k = np.flatnonzero(uguale)
    liscio = np.einsum("ij,ij->i", u[faccia[k]], u[faccia[k + 1]]) > np.cos(np.radians(piega))
    kk = k[liscio]
    righe, colonne = np.r_[minore[kk], maggiore[kk]], np.r_[minore[kk + 1], maggiore[kk + 1]]
    _, gruppo = connected_components(coo_matrix((np.ones(len(righe)), (righe, colonne)), (3 * m, 3 * m)), directed=False)
    nuovi, primo, inv = np.unique(gruppo, return_index=True, return_inverse=True)
    vert = v[f.T.ravel()[primo]]
    # Peso di ogni faccia: l'angolo che occupa nel vertice per la sua area, così le facce piane restano piane anche accanto a uno smusso.
    lati = np.stack([v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 1]], v[f[:, 0]] - v[f[:, 2]]], 1)
    lati /= np.maximum(np.linalg.norm(lati, axis=2, keepdims=True), 1e-20)
    ang = np.stack([np.arccos(np.clip(-np.einsum("ij,ij->i", lati[:, i], lati[:, i - 1]), -1, 1)) for i in range(3)])
    norm = np.zeros((len(nuovi), 3))
    np.add.at(norm, inv, np.tile(u, (3, 1)) * (ang * area[:, 0]).ravel()[:, None])
    norm /= np.maximum(np.linalg.norm(norm, axis=1, keepdims=True), 1e-20)
    # Lati vivi: pieghe e bordi liberi.
    doppio = np.zeros(len(basso), bool)
    doppio[k] = doppio[k + 1] = True
    vivi = np.r_[np.c_[basso, alto][k[~liscio]], np.c_[basso, alto][~doppio]]
    return vert, norm, inv.reshape(3, m).T, vivi


def volume(p: Pezzo) -> float:
    a, b, c = (p.v[p.f[:, i]] for i in range(3))
    return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)
