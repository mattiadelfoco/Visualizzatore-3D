"""Ricostruzione della superficie vera degli oggetti dai punti misurati.

Nessuna forma prestabilita: attorno ai punti si calcola la distanza (con segno) dalla
superficie locale e se ne estrae il reticolo a distanza zero. La media dei punti vicini
abbatte il rumore dello strumento; il peso sulle normali conserva gli spigoli vivi.
Dove lo scanner non ha visto non viene inventato nulla.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely import contains_xy
from shapely.geometry import Polygon
from shapely.ops import unary_union

from .modello import Parete


@dataclass
class Superficie:
    vertici: np.ndarray  # (N, 3) metri
    triangoli: np.ndarray  # (M, 3)
    normali: np.ndarray  # (N, 3) verso chi guarda
    oggetto: np.ndarray | None = None  # indice dell'oggetto per vertice, -1 = altro
    passo: float = 0.004
    dedotto: np.ndarray | None = None  # vertici non misurati, completati per simmetria
    assi: dict = field(default_factory=dict)  # oggetto -> (direzione x, y, posizione) della simmetria

    def parte(self, vertici: np.ndarray) -> "Superficie":
        """Solo i triangoli i cui vertici sono tutti nella maschera."""
        ogg = self.oggetto if self.oggetto is not None else np.full(len(self.vertici), -1)
        ded = self.dedotto if self.dedotto is not None else np.zeros(len(self.vertici), bool)
        v, f, n, o, d = _compatta(self.vertici, self.triangoli[vertici[self.triangoli].all(1)], self.normali, ogg, ded)
        return Superficie(v, f, n, o, self.passo, d, self.assi)

    def salva(self, percorso) -> None:
        np.savez_compressed(
            percorso, v=self.vertici.astype(np.float32), f=self.triangoli.astype(np.int32), n=(self.normali * 127).round().astype(np.int8),
            o=np.asarray(self.oggetto if self.oggetto is not None else np.full(len(self.vertici), -1), np.int16),
            d=np.asarray(self.dedotto if self.dedotto is not None else np.zeros(len(self.vertici), bool)), passo=self.passo,
            assi=json.dumps({str(k): list(v) for k, v in self.assi.items()}),
        )  # fmt: skip

    @staticmethod
    def carica(percorso) -> "Superficie":
        with np.load(percorso) as z:
            assi = {int(k): tuple(v) for k, v in json.loads(str(z["assi"])).items()}
            return Superficie(z["v"].astype(float), z["f"].astype(int), z["n"] / 127.0, z["o"].astype(int), float(z["passo"]), z["d"], assi)


def zona_utile(contorno, pareti: list[Parete], agio=0.02):
    """Pianta della stanza più i vani di porte e finestre; esclude i riflessi degli specchi."""
    zone = [Polygon(contorno).buffer(agio)]
    for w in pareti:
        for a in w.aperture:
            if a.tipo != "specchio":
                q0, q1 = (np.array(w.a) + w.direzione * u for u in (a.u0 - agio, a.u1 + agio))
                n = -w.normale_interna * ((a.profondita or 0.25) + 0.05)
                zone.append(Polygon([q0, q1, q1 + n, q0 + n]))
    return unary_union(zone)


def togli_piani(p, contorno, altezza, pareti: list[Parete], rumore) -> np.ndarray:
    """Maschera dei punti che non appartengono a pareti, pavimento e soffitto lisci.

    Il confronto è sulla media di piccole celle, non sul singolo punto: così emergono
    anche cornici, placche e battiscopa che sporgono di pochi millimetri.
    """
    cella = max(0.012, 4 * rumore)
    fascia = max(0.025, 6 * rumore)
    soglia = max(0.004, 1.2 * rumore)
    tieni = np.ones(len(p), bool)
    distanze = [p[:, 2], p[:, 2] - altezza]
    assi = [(p[:, 0], p[:, 1]), (p[:, 0], p[:, 1])]
    for w in pareti:
        r = p[:, :2] - w.a
        t = r @ w.direzione
        distanze.append(np.where((t > -0.03) & (t < w.lunghezza + 0.03), r @ w.normale_interna, 9.0))
        assi.append((t, p[:, 2]))
    d = np.stack(distanze, 1)
    # Negli spigoli ogni punto si confronta solo con la superficie più vicina.
    quale = np.argmin(np.abs(d), axis=1)
    for q, (u, v) in enumerate(assi):
        k = np.flatnonzero((quale == q) & (np.abs(d[:, q]) < fascia))
        if len(k) < 50:
            continue
        i, j = (u[k] / cella).astype(int), (v[k] / cella).astype(int)
        i, j = i - i.min(), j - j.min()
        dim = (i.max() + 1, j.max() + 1)
        c = i * dim[1] + j
        n = np.bincount(c, minlength=dim[0] * dim[1])
        media = np.bincount(c, d[k, q], minlength=dim[0] * dim[1]) / np.maximum(n, 1)
        mosso = ((n > 0) & (np.abs(media) > soglia + 1.5 * rumore / np.sqrt(np.maximum(n, 1)))).reshape(dim)
        # Celle isolate = rumore; quelle vere sono a gruppi.
        mosso &= ndimage.uniform_filter(mosso.astype(float), 3) > 0.3
        mosso = ndimage.binary_dilation(mosso, iterations=1)
        tieni[k[~mosso.ravel()[c]]] = False
    return tieni


def _normali(p, albero, origini, raggio, k=28):
    """Normali locali orientate verso la posizione dello scanner."""
    nn = np.empty((len(p), 3))
    buoni = np.empty(len(p), bool)
    for i in range(0, len(p), 100_000):
        b = slice(i, i + 100_000)
        d, idx = albero.query(p[b], k=k, workers=-1, distance_upper_bound=raggio)
        ok = np.isfinite(d)
        q = p[np.where(ok, idx, 0)]
        peso = np.where(ok, np.exp(-((d / raggio * 1.5) ** 2)), 0.0)[..., None]
        s = np.maximum(peso.sum(1, keepdims=True), 1e-12)
        c = q - (q * peso).sum(1, keepdims=True) / s
        cov = np.einsum("nki,nkj->nij", c * peso, c) / s
        _, v = np.linalg.eigh(cov)
        nn[b] = v[:, :, 0]
        buoni[b] = ok.sum(1) >= 6
    verso = np.einsum("ij,ij->i", nn, origini - p)
    nn[verso < 0] *= -1
    radente = np.abs(verso) / np.maximum(np.linalg.norm(origini - p, axis=1), 1e-9)
    return nn, buoni, radente


def _dirada(p, extra, passo):
    """Un punto medio per cubetto, con la media degli attributi."""
    k = np.floor((p - p.min(0)) / passo).astype(np.int64)
    dim = k.max(0) + 1
    _, inv, n = np.unique((k[:, 0] * dim[1] + k[:, 1]) * dim[2] + k[:, 2], return_inverse=True, return_counts=True)
    return [np.stack([np.bincount(inv, a[:, i]) / n for i in range(a.shape[1])], 1) for a in (p, *extra)], n


def _campo(v, albero, p, nn, h, k=14):
    """Distanza con segno dalla superficie locale (RIMLS) e affidabilità."""
    d, idx = albero.query(v, k=k, workers=-1, distance_upper_bound=h)
    ok = np.isfinite(d)
    idx = np.where(ok, idx, 0)
    q, n = p[idx], nn[idx]
    r = v[:, None] - q
    base = np.where(ok, (1 - (np.where(ok, d, h) / h) ** 2) ** 4, 0.0)
    alt = np.einsum("nki,nki->nk", r, n)
    grad = n[:, 0]
    f = alt[:, 0]
    for giro in range(3):
        diff = np.linalg.norm(n - grad[:, None], axis=2)
        w = base * np.exp(-((diff / (0.9 if giro == 0 else 0.55)) ** 2))
        if giro:
            w = w * np.exp(-(((alt - f[:, None]) / (0.35 * h)) ** 2))
        s = np.maximum(w.sum(1), 1e-12)
        f = (w * alt).sum(1) / s
        grad = np.einsum("nk,nki->ni", w, n) / s[:, None]
        grad /= np.maximum(np.linalg.norm(grad, axis=1, keepdims=True), 1e-9)
    c = np.einsum("nk,nki->ni", w, r) / s[:, None]
    c -= np.einsum("ni,ni->n", c, grad)[:, None] * grad
    fuori = np.linalg.norm(c, axis=1) / h  # vicino al limite del rilevato i punti stanno tutti da un lato
    valido = (ok.sum(1) >= 4) & (w.sum(1) > 0.02) & (fuori < 0.50)
    return f, grad, valido


def ricostruisci(punti, origini, rumore: float, passo: float | None = None) -> Superficie | None:
    """Reticolo della superficie. origini: posizione dello scanner per ogni punto."""
    from skimage.measure import marching_cubes

    if len(punti) < 100:
        return None
    s = passo or float(np.clip(2.0 * rumore, 0.004, 0.012))
    # Distanza tipica fra punti vicini: decide il raggio di lavoro.
    campione = np.random.default_rng(0).choice(len(punti), min(4000, len(punti)), replace=False)
    fitto = float(np.median(cKDTree(punti).query(punti[campione], k=7, workers=-1)[0][:, 6]))
    h = float(np.clip(max(2.6 * s, 2.2 * fitto, 4.0 * rumore), 0.009, 0.05))
    (p, o), _ = _dirada(punti, [origini], 0.6 * s)
    albero = cKDTree(p)
    nn, buoni, radente = _normali(p, albero, o, h)
    buoni &= radente > 0.05
    # Punti a mezz'aria sugli spigoli: pochi vicini rispetto alla media.
    vicini = albero.query(p, k=9, workers=-1)[0][:, 8]
    buoni &= vicini < max(2.2 * h, 0.02)
    p, nn = p[buoni], nn[buoni]
    if len(p) < 100:
        return None
    albero = cKDTree(p)

    blocco = 96
    lo = p.min(0) - 3 * s
    k = np.floor((p - lo) / s).astype(np.int64)
    vert, tri, norm, tot = [], [], [], 0
    chiave = k // blocco
    for b in np.unique(chiave, axis=0):
        base = b * blocco
        # Un cubetto di sovrapposizione: i blocchi vicini combaciano.
        vicini = np.all((k >= base - 3) & (k < base + blocco + 4), axis=1)
        occ = np.zeros((blocco + 1 + 6,) * 3, bool)
        kk = k[vicini] - base + 3
        occ[tuple(kk.T)] = True
        occ = ndimage.binary_dilation(occ, np.ones((3, 3, 3)), iterations=1 if fitto < 0.9 * s else 2)[3:-3, 3:-3, 3:-3]
        dove = np.argwhere(occ)
        if len(dove) == 0:
            continue
        v = lo + (dove + base) * s
        f, g, valido = _campo(v, albero, p, nn, h)
        campo = np.full(occ.shape, np.nan)
        campo[tuple(dove[valido].T)] = f[valido]
        pieno = np.isfinite(campo)
        # Un cubo si usa solo se tutti e otto gli angoli sono affidabili.
        cubi = ndimage.minimum_filter(pieno, 2, origin=-1)
        campo = np.where(pieno, campo, 1.0)
        if not cubi.any() or campo[pieno].min() > 0 or campo[pieno].max() < 0:
            continue
        maschera = pieno
        try:
            vv, ff, _, _ = marching_cubes(campo, 0.0, mask=maschera, allow_degenerate=False)
        except (ValueError, RuntimeError):
            continue
        if len(ff) == 0:
            continue
        vv = lo + (vv + base) * s
        # Via i triangoli che toccano celle non affidabili o troppo lunghi.
        c = np.floor((vv[ff].mean(1) - lo) / s - base).astype(int).clip(0, blocco - 1)
        ok = cubi[tuple(c.T)]
        if not ok.any():
            continue
        vert.append(vv)
        tri.append(ff[ok] + tot)
        tot += len(vv)
    if not vert:
        return None
    v, f = np.vstack(vert), np.vstack(tri)
    v, f = _salda(v, f, s * 1e-3)
    v, f = _senza_schegge(v, f, 40)
    if len(f) == 0:
        return None
    dist, grad, _ = _campo(v, albero, p, nn, h, k=20)
    v = v - grad * np.clip(dist, -s, s)[:, None] * 0.8  # ultimo ritocco sul valore esatto
    v, f, grad = _rifila(v, f, grad, p, nn, 1.6 * h)
    if len(f) == 0:
        return None
    v, grad = _distendi(v, grad, p, nn, rumore, max(0.024, 1.8 * h))
    n = _normali_reticolo(v, f)
    segno = np.sign(np.einsum("ij,ij->i", n, grad))
    if np.mean(segno) < 0:
        f = f[:, ::-1]
    return Superficie(v, f, grad, None, s)


def _rifila(v, f, n, p, nn, raggio):
    """Taglia il reticolo dove finiscono i punti misurati, con un bordo netto.

    Sul margine i punti stanno tutti da una parte: la distanza del loro baricentro dice
    con precisione dove passa il bordo, meglio di quanto farebbe il singolo punto.
    """
    from scipy.sparse import coo_matrix

    (q, m), peso_q = _dirada(p, [nn], raggio / 4.5)
    albero = cKDTree(q)
    fuori = np.empty(len(v))
    for i in range(0, len(v), 100_000):
        b = slice(i, i + 100_000)
        d, k = albero.query(v[b], k=48, workers=-1, distance_upper_bound=raggio)
        ok = np.isfinite(d)
        k = np.where(ok, k, 0)
        ok &= np.einsum("nki,ni->nk", m[k], n[b]) > 0.3
        w = np.where(ok, (1 - (np.where(ok, d, raggio) / raggio) ** 2) ** 4, 0.0)
        r = q[k] - v[b][:, None]
        c = np.einsum("nk,nki->ni", w, r) / np.maximum(w.sum(1), 1e-9)[:, None]
        c -= np.einsum("ni,ni->n", c, n[b])[:, None] * n[b]
        fuori[b] = np.where(ok.sum(1) >= 3, np.linalg.norm(c, axis=1) / raggio, 1.0)
    e = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    g = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v), len(v))).tocsr()
    g = g + g.T
    grado = np.maximum(np.asarray(g.sum(1)).ravel(), 1)
    for _ in range(3):
        fuori = 0.4 * fuori + 0.6 * (g @ fuori) / grado
    v, f, n, _ = _taglia_scalare(v, f, n, 0.30 - fuori)
    return v, f, n


def _distendi(v, n, p, nn, rumore, raggio):
    """Dove la superficie è regolare (piana o a curvatura dolce) media su un'area più ampia.

    Attorno a ogni vertice si adatta una superficie di secondo grado: se i punti le stanno
    vicini quanto il rumore, il vertice ci va sopra; vicino a spigoli e dettagli resta com'è.
    """
    (q, m), peso_q = _dirada(p, [nn], raggio / 5)
    m /= np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)
    albero = cKDTree(q)
    v, n = v.copy(), n.copy()
    for i in range(0, len(v), 60_000):
        b = slice(i, i + 60_000)
        x, z = v[b], n[b]
        d, k = albero.query(x, k=72, workers=-1, distance_upper_bound=raggio)
        ok = np.isfinite(d)
        k = np.where(ok, k, 0)
        ok &= np.einsum("nki,ni->nk", m[k], z) > 0.55
        r = q[k] - x[:, None]
        e = np.cross(z, np.where(np.abs(z[:, 2:]) < 0.9, [[0, 0, 1.0]], [[1.0, 0, 0]]))
        e /= np.linalg.norm(e, axis=1, keepdims=True)
        g = np.cross(z, e)
        a, c, t = (np.einsum("nki,ni->nk", r, y) for y in (e, g, z))
        ok &= np.abs(t) < 0.4 * raggio
        w = np.where(ok, (1 - (np.where(ok, d, raggio) / raggio) ** 2) ** 2, 0.0) * peso_q[k]
        s0 = np.maximum((w / peso_q[k]).sum(1), 1e-9)
        a1, c1 = a / raggio, c / raggio
        base = np.stack([np.ones_like(a), a1, c1, a1 * a1, a1 * c1, c1 * c1], 2)
        bw = base * w[..., None]
        ata = np.einsum("nki,nkj->nij", bw, base) + np.eye(6) * 1e-4
        sol = np.linalg.solve(ata, np.einsum("nki,nk->ni", bw, t)[..., None])[..., 0]
        s = np.maximum(w.sum(1), 1e-9)
        res = np.einsum("nkj,nj->nk", base, sol) - t
        rms = np.sqrt((w * res**2).sum(1) / s0)  # ogni cella mediata pesa per i punti che contiene
        # I punti devono stare tutt'attorno: sui bordi non si può estrapolare.
        centro = np.hypot((w * a1).sum(1) / s, (w * c1).sum(1) / s)
        buoni = (ok.sum(1) >= 18) & (rms < 0.0007 + 2.0 * rumore) & (centro < 0.30)
        quota = np.clip((0.0007 + 2.0 * rumore - rms) / (0.0003 + 0.4 * rumore), 0, 1) * buoni * np.clip((0.30 - centro) / 0.1, 0, 1)
        v[b] += z * (np.clip(sol[:, 0], -0.004, 0.004) * quota)[:, None]
        nuova = z - e * (sol[:, 1] / raggio)[:, None] - g * (sol[:, 2] / raggio)[:, None]
        nuova = z + (nuova / np.linalg.norm(nuova, axis=1, keepdims=True) - z) * quota[:, None]
        n[b] = nuova / np.linalg.norm(nuova, axis=1, keepdims=True)
    return v, n


def _salda(v, f, tol):
    chiave = np.round(v / tol).astype(np.int64)
    _, primo, inv = np.unique(chiave, axis=0, return_index=True, return_inverse=True)
    f = inv.ravel()[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return _compatta(v[primo], f)


def _compatta(v, f, *altri):
    usati = np.zeros(len(v), bool)
    usati[f.ravel()] = True
    nuovo = np.cumsum(usati) - 1
    return (v[usati], nuovo[f], *(a[usati] for a in altri))


def _componenti(v, f):
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    g = coo_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(len(v), len(v)))
    return connected_components(g, directed=False)[1]


def _senza_schegge(v, f, minimo):
    et = _componenti(v, f)
    quanti = np.bincount(et[f[:, 0]], minlength=et.max() + 1)
    return _compatta(v, f[quanti[et[f[:, 0]]] >= minimo])


def _normali_reticolo(v, f):
    t = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n = np.stack([np.bincount(f.ravel(), np.repeat(t[:, i], 3), minlength=len(v)) for i in range(3)], 1)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-15)


def superficie_stanza(scansioni, contorno, altezza, pareti, rumore) -> Superficie | None:
    """Tutto ciò che nella stanza non è parete, pavimento o soffitto liscio."""
    zona = zona_utile(contorno, pareti)
    pp, oo = [], []
    for s in scansioni:
        p = s.punti
        ok = (p[:, 2] > -0.03) & (p[:, 2] < altezza + 0.03)
        p = p[ok]
        p = p[contains_xy(zona, p[:, 0], p[:, 1])]
        o = s.origine if s.origine is not None else np.r_[np.mean(contorno, axis=0), 1.5]
        lontano = (np.hypot(*(p[:, :2] - o[:2]).T) > 0.20) | (p[:, 2] > o[2] + 0.1)  # treppiede
        pp.append(p[lontano])
        oo.append(np.broadcast_to(o, pp[-1].shape))
    p, o = np.vstack(pp), np.vstack(oo)
    ok = togli_piani(p, contorno, altezza, pareti, rumore)
    sup = ricostruisci(p[ok], o[ok], rumore)
    return None if sup is None else ritaglia(sup, altezza, pareti, max(0.004, 0.8 * rumore))


def distanza_involucro(v, altezza, pareti: list[Parete]) -> np.ndarray:
    """Distanza di ogni punto dalla parete, dal pavimento o dal soffitto più vicino."""
    g = np.minimum(np.abs(v[:, 2]), np.abs(v[:, 2] - altezza))
    for w in pareti:
        r = v[:, :2] - w.a
        t = r @ w.direzione
        g = np.minimum(g, np.where((t > -0.01) & (t < w.lunghezza + 0.01), np.abs(r @ w.normale_interna), 9.0))
    return g


def ritaglia(sup: Superficie, altezza, pareti, soglia) -> Superficie | None:
    """Taglia il reticolo a `soglia` da pareti, pavimento e soffitto: restano solo i corpi sporgenti."""
    g = distanza_involucro(sup.vertici, altezza, pareti) - soglia
    v, f, n, g = _taglia_scalare(sup.vertici, sup.triangoli, sup.normali, g)
    if len(f) == 0:
        return None
    # Bolle di rumore: pezzi che superano la soglia di pochissimo.
    et = _componenti(v, f)
    alto = np.full(et.max() + 1, -np.inf)
    np.maximum.at(alto, et, g)
    quanti = np.bincount(et[f[:, 0]], minlength=len(alto))
    ok = (alto > 0.7 * soglia) & (quanti >= 60)
    v, f, n = _compatta(v, f[ok[et[f[:, 0]]]], n)
    return Superficie(v, f, n, None, sup.passo) if len(f) else None


def _taglia_scalare(v, f, n, g):
    """Parte del reticolo dove g > 0, con i triangoli di confine tagliati di netto."""
    pos = g[f] > 0
    quanti = pos.sum(1)
    interi = f[quanti == 3]
    nuovi_v, nuovi_n, nuovi_f, tot = [v], [n], [interi], len(v)
    for caso in (1, 2):
        t, p = f[quanti == caso], pos[quanti == caso]
        if len(t) == 0:
            continue
        # Si ruota il triangolo in modo che il vertice "diverso" sia il primo.
        k = np.argmax(p if caso == 1 else ~p, axis=1)
        r = np.arange(len(t))
        a, b, c = t[r, k], t[r, (k + 1) % 3], t[r, (k + 2) % 3]
        for q in (b, c):
            s = (g[a] / (g[a] - g[q]))[:, None]
            nuovi_v.append(v[a] + (v[q] - v[a]) * s)
            nuovi_n.append(n[a] + (n[q] - n[a]) * s)
        ab, ac = tot + r, tot + len(t) + r
        tot += 2 * len(t)
        nuovi_f += [np.c_[a, ab, ac]] if caso == 1 else [np.c_[ab, b, c], np.c_[ab, c, ac]]
    v, n, f = np.vstack(nuovi_v), np.vstack(nuovi_n), np.vstack(nuovi_f)
    g = np.r_[g, np.zeros(len(v) - len(g))]
    # I punti di taglio sono doppi (uno per triangolo): si saldano.
    _, primo, inv = np.unique(np.round(v / 1e-6).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    f = inv.ravel()[f]
    v, n, g = v[primo], n[primo], g[primo]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    if len(f) == 0:
        return v[:0], f, n[:0], g[:0]
    v, f, n, g = _compatta(v, f, n, g)
    return v, f, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9), g


# --- Completamento per simmetria ---------------------------------------------------------


def simmetria(v, nn, dal_bordo, direzione, vis, passo) -> float | None:
    """Posizione dell'asse di simmetria lungo la parete, se i punti misurati la confermano.

    Ogni punto ribaltato deve cadere su un altro punto misurato oppure in una zona che lo
    scanner non ha visto. Se cade dove si è visto il vuoto, la simmetria è smentita.
    """
    rng = np.random.default_rng(0)
    k = rng.choice(len(v), min(3000, len(v)), replace=False)
    q, nq, albero = v[k], nn[k], cKDTree(v)
    e = np.array([*direzione, 0.0])
    u = v @ e
    lo, hi = np.percentile(u, [0.5, 99.5])
    if hi - lo < 0.12:
        return None

    def ribalta(p, c):
        return p + e * (2 * (c - p @ e))[:, None]

    def bilancio(c, tol, quanti=None):
        m = ribalta(q[:quanti], c)
        si = np.isfinite(albero.query(m, distance_upper_bound=tol, workers=-1)[0])
        # Smentito solo se si è visto il vuoto anche poco sotto la superficie ribaltata: sugli
        # orli arrotondati il raggio passa a filo e il punto esatto non dice nulla.
        dentro = m - (nq[:quanti] - 2 * (nq[:quanti] @ e)[:, None] * e) * 0.006
        return si, ~si & (vis.stato(dentro, 0.014) == 1)

    mezzo = float(np.percentile(u, 0.1) + np.percentile(u, 99.9)) / 2

    prove = np.arange((lo + hi) / 2 - 0.35 * (hi - lo), (lo + hi) / 2 + 0.35 * (hi - lo), 0.005)
    c = prove[int(np.argmax([si.mean() - 3 * no.mean() for si, no in (bilancio(c, 0.008, 1200) for c in prove)]))]
    vicine = c + np.arange(-0.008, 0.0081, 0.002)
    tol = max(0.005, 1.3 * passo)
    voti = np.array([si.mean() - 3 * no.mean() for si, no in (bilancio(c, tol) for c in vicine)])
    # Fra posizioni equivalenti si preferisce quella a metà dell'ingombro.
    pari = vicine[voti > voti.max() - 0.012]
    c = float(np.clip(mezzo, pari.min(), pari.max()))

    # Rifinitura sulle superfici che guardano di lato. Chi cade sul margine della zona vista
    # non conta: lì la superficie finisce per colpa dell'ombra e l'asse verrebbe spostato.
    lati = np.flatnonzero((np.abs(nn @ e) > 0.35) & (dal_bordo > 0.004))
    if len(lati) > 200:
        p = v[lati if len(lati) < 12_000 else rng.choice(lati, 12_000, replace=False)]
        prima = c
        for giro in range(15):
            m = ribalta(p, c)
            d, i = albero.query(m, distance_upper_bound=0.012 if giro < 6 else 0.007, workers=-1)
            ok = np.isfinite(d)
            ok[ok] = dal_bordo[i[ok]] > 0.007
            if ok.sum() < 150:
                break
            n = nn[i[ok]]
            ne = n @ e
            r = np.einsum("ij,ij->i", v[i[ok]] - m[ok], n)
            w = (np.abs(ne) > 0.3) / (1 + (r / 0.002) ** 2)
            # Servono tutti e due i lati, altrimenti non c'è nulla da mettere a confronto.
            if w.sum() < 50 or min(w[ne > 0].sum(), w[ne < 0].sum()) < 0.12 * w.sum():
                break
            passo_c = float((w * r * ne).sum() / (w * ne * ne).sum()) / 2
            c += passo_c
            if abs(passo_c) < 1e-5:
                break
        if abs(c - prima) > 0.010:
            c = prima
    trovati, smentiti = bilancio(c, tol)
    # I bordi e i dettagli piccoli (la leva di un rubinetto) non sono mai perfetti.
    if trovati.mean() < 0.30 or smentiti.sum() > 0.09 * (trovati.sum() + smentiti.sum()):
        return None
    return float(c)


def completa(sup: Superficie, oggetti, pareti: list[Parete], altezza, vis) -> list[bool]:
    """Aggiunge le parti in ombra degli oggetti simmetrici, segnandole come dedotte."""
    dire = {w.codice: w.direzione for w in pareti}
    fatto = [False] * len(oggetti)
    vv, ff, nn, oo = [sup.vertici], [sup.triangoli], [sup.normali], [sup.oggetto]
    tot = len(sup.vertici)
    tolti = np.zeros(tot, bool)
    for i, o in enumerate(oggetti):
        suoi = sup.oggetto == i
        if suoi.sum() < 1500 or o.nome.startswith(("Lastra", "Trave")):
            continue
        d = dire.get(o.parete)
        if d is None:
            d = np.array([np.cos(np.radians(o.rotazione)), np.sin(np.radians(o.rotazione))])
        v, n = sup.vertici[suoi], sup.normali[suoi]
        indice = np.full(len(sup.vertici), -1)
        indice[suoi] = np.arange(suoi.sum())
        mie = indice[sup.triangoli]
        dal_bordo = _dal_bordo(v, mie[(mie >= 0).all(1)])
        c = simmetria(v, n, dal_bordo, d, vis, sup.passo)
        if c is None:
            continue
        e = np.array([*d, 0.0])
        m = v + e * (2 * (c - v @ e))[:, None]
        mn = n - 2 * (n @ e)[:, None] * e
        # Ai margini dell'ombra il bordo è frastagliato: se dall'altra parte la stessa zona
        # è rilevata bene, si toglie il margine e si usa quella.
        vicino, quale = cKDTree(m).query(v, distance_upper_bound=1.6 * sup.passo, workers=-1)
        doppio = np.isfinite(vicino)
        meglio = np.zeros(len(v), bool)
        meglio[doppio] = dal_bordo[quale[doppio]] > dal_bordo[doppio] + 0.006
        togli = meglio & (dal_bordo < 0.010) & (distanza_involucro(v, altezza, pareti) > 0.02)
        tolti[np.flatnonzero(suoi)[togli]] = True
        dist, _ = cKDTree(sup.vertici[~tolti]).query(m, distance_upper_bound=1.6 * sup.passo, workers=-1)
        serve = ~np.isfinite(dist) & (vis.stato(m, 0.012) != 1) & (distanza_involucro(m, altezza, pareti) > 0.003)
        nuovo = np.full(len(sup.vertici), -1)
        nuovo[suoi] = np.arange(suoi.sum())
        f = nuovo[sup.triangoli]
        f = f[(f >= 0).all(1)]
        f = f[serve[f].any(1)][:, ::-1]
        if len(f) < 60:
            continue
        m, f, mn = _compatta(m, f, mn)
        m, f, mn = _togli_piccoli(m, f, mn, 60)
        if len(f) == 0:
            continue
        vv.append(m)
        ff.append(f + tot)
        nn.append(mn)
        oo.append(np.full(len(m), i))
        tot += len(m)
        fatto[i] = True
        sup.assi[i] = (float(d[0]), float(d[1]), c)
    sup.dedotto = np.r_[np.zeros(len(sup.vertici), bool), np.ones(tot - len(sup.vertici), bool)]
    ff[0] = ff[0][~tolti[ff[0]].any(1)]
    sup.vertici, sup.triangoli, sup.normali, sup.oggetto = np.vstack(vv), np.vstack(ff), np.vstack(nn), np.concatenate(oo)
    sup.vertici, sup.triangoli, sup.normali, sup.oggetto, sup.dedotto = _compatta(sup.vertici, sup.triangoli, sup.normali, sup.oggetto, sup.dedotto)
    return fatto


def _dal_bordo(v, f):
    """Distanza di ogni vertice dal margine del reticolo."""
    lati = np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    unici, quanti = np.unique(lati, axis=0, return_counts=True)
    margine = np.unique(unici[quanti == 1])
    if len(margine) == 0:
        return np.full(len(v), 1.0)
    return cKDTree(v[margine]).query(v, workers=-1)[0]


def _togli_piccoli(v, f, n, minimo):
    et = _componenti(v, f)
    quanti = np.bincount(et[f[:, 0]], minlength=et.max() + 1)
    return _compatta(v, f[quanti[et[f[:, 0]]] >= minimo], n)


# --- Oggetti sulla superficie ---------------------------------------------------------------


def assegna(sup: Superficie, oggetti) -> None:
    """Dice a quale oggetto appartiene ogni vertice; il resto (cornici, placche) è -1."""
    sup.oggetto = np.full(len(sup.vertici), -1)
    camp = [(i, o.campione) for i, o in enumerate(oggetti) if o.campione is not None and not o.nome.startswith("Lastra")]
    if not camp:
        return
    p = np.vstack([c for _, c in camp])
    di = np.concatenate([np.full(len(c), i) for i, c in camp])
    d, k = cKDTree(p).query(sup.vertici, distance_upper_bound=0.05, workers=-1)
    ok = np.isfinite(d)
    sup.oggetto[ok] = di[k[ok]]
    # Un pezzo connesso che è quasi tutto di un oggetto gli appartiene per intero.
    # I piatti doccia no: ci poggiano sopra vetri e profili che non ne fanno parte.
    for i, o in enumerate(oggetti):
        if o.nome.startswith(("Piatto doccia", "Pedana")):
            sup.oggetto[(sup.oggetto == i) & (sup.vertici[:, 2] > o.z1 + 0.02)] = -1
    et = _componenti(sup.vertici, sup.triangoli)
    n = et.max() + 1
    voti = np.zeros((n, len(oggetti) + 1))
    np.add.at(voti, (et, sup.oggetto + 1), 1)
    capo = voti[:, 1:].argmax(1)
    forte = voti[np.arange(n), capo + 1] > 0.6 * voti.sum(1)
    basso = np.array([o.nome.startswith(("Piatto doccia", "Pedana")) for o in oggetti])
    forte &= ~basso[capo]
    sup.oggetto = np.where(forte[et], capo[et], sup.oggetto)


def _estremo(s, faccia, segno):
    """Posizione di un lato: mediana della faccia se è piana, altrimenti il punto più sporgente."""
    x = segno * s
    alto = float(np.percentile(x, 99.93))
    vicini = x[faccia & (x > alto - 0.006)]
    if len(vicini) > 400 and len(vicini) > 0.5 * np.count_nonzero(x > alto - 0.012):
        return segno * float(np.median(vicini))
    return segno * alto


def misura(sup: Superficie, o, i, pareti: list[Parete], altezza, vis) -> None:
    """Riprende le misure dell'oggetto dalla superficie ricostruita."""
    suoi = sup.oggetto == i
    if suoi.sum() < 800:
        return
    v, n = sup.vertici[suoi], sup.normali[suoi]
    ded = sup.dedotto[suoi] if sup.dedotto is not None else np.zeros(len(v), bool)
    w = next((w for w in pareti if w.codice == o.parete), None)
    if w is not None:
        e, f, base = np.array([*w.direzione, 0]), np.array([*w.normale_interna, 0]), np.array([*w.a, 0])
    else:
        a = np.radians(o.rotazione)
        e, f, base = np.array([np.cos(a), np.sin(a), 0]), np.array([-np.sin(a), np.cos(a), 0]), np.array([*o.centro, 0])
    r = v - base
    lati, dubbi = {}, set()
    ez = np.array([0, 0, 1.0])
    for nome, asse, segno in (("sx", e, -1), ("dx", e, 1), ("dietro", f, -1), ("davanti", f, 1), ("sotto", ez, -1), ("sopra", ez, 1)):
        s = r @ asse
        x = _estremo(s, np.abs(n @ asse) > 0.96, segno)
        lati[nome] = x
        ultimi = np.abs(s - x) < 0.004
        fuori = v[ultimi] + asse * segno * 0.018
        if (vis.stato(fuori) == 0).mean() > 0.6 or ded[ultimi].mean() > 0.5:
            dubbi.add(nome)
    # Contro pareti e pavimento il reticolo è tagliato a filo: lì il lato è la parete stessa.
    agio = 0.014
    for x in pareti:
        for nome, asse, segno in (("sx", e, -1), ("dx", e, 1), ("dietro", f, -1), ("davanti", f, 1)):
            if x.normale_interna @ asse[:2] * -segno > 0.999:
                filo = float((np.array(x.a) - base[:2]) @ asse[:2])
                trasv = (r[:, :2] + base[:2] - x.a) @ x.direzione
                if abs(filo - lati[nome]) < agio and trasv.max() > 0 and trasv.min() < x.lunghezza:
                    lati[nome] = filo
                    dubbi.discard(nome)
    if lati["sotto"] < agio:
        lati["sotto"] = 0.0
        dubbi.discard("sotto")
    if lati["sopra"] > altezza - agio:
        lati["sopra"] = altezza
        dubbi.discard("sopra")
    if w is not None:
        lati["dietro"] = 0.0
        dubbi.discard("dietro")
    o.larghezza, o.profondita = lati["dx"] - lati["sx"], lati["davanti"] - lati["dietro"]
    c = base + e * (lati["dx"] + lati["sx"]) / 2 + f * (lati["davanti"] + lati["dietro"]) / 2
    o.centro = (float(c[0]), float(c[1]))
    o.z0, o.z1 = float(lati["sotto"]), float(lati["sopra"])
    piatti = np.abs(n[:, 2]) > 0.98
    z = v[piatti, 2]
    if len(z) > 1500:
        h, b = np.histogram(z, np.arange(z.min() - 0.004, z.max() + 0.006, 0.002))
        h3 = np.convolve(h, np.ones(5), "same")
        k = int(np.argmax(h3))
        if h3[k] > 0.25 * len(z):
            o.altezza_piano = float(np.median(z[np.abs(z - b[k] - 0.001) < 0.005]))
    o.incerte = [nome for nome, quali in (("larghezza", {"sx", "dx"}), ("profondità", {"davanti", "dietro"}), ("quota inferiore", {"sotto"})) if dubbi & quali]
    if i in sup.assi and w is not None:
        o.asse = float(sup.assi[i][2] - np.array(w.a) @ w.direzione)
