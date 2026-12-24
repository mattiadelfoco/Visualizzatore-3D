"""Dalla superficie rilevata alle linee del disegno: profili, spigoli e sezioni.

Per ogni vista si proietta la superficie su una griglia fine e si cercano i bordi veri:
profili (dove la superficie finisce o ne copre un'altra) e spigoli (dove cambia
direzione). Le linee diventano poi segmenti e archi, come le disegnerebbe una persona.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

from .superfici import Superficie


@dataclass
class Vista:
    """Proiezione ortogonale: a = destra, b = alto, si guarda lungo `verso`."""

    origine: np.ndarray
    destra: np.ndarray
    alto: np.ndarray
    verso: np.ndarray

    def __post_init__(self):
        self.origine, self.destra, self.alto, self.verso = (np.asarray(x, float) for x in (self.origine, self.destra, self.alto, self.verso))

    def proietta(self, p):
        q = p - self.origine
        return np.stack([q @ self.destra, q @ self.alto, q @ self.verso], 1)

    def punto(self, a, b, prof):
        return self.origine + np.multiply.outer(a, self.destra) + np.multiply.outer(b, self.alto) + np.multiply.outer(prof, self.verso)


@dataclass
class Curva:
    """Linea fatta di segmenti e archi. Ogni vertice: a, b, curvatura del tratto che segue (bulge)."""

    vertici: np.ndarray  # (N, 3)
    chiusa: bool
    tipo: str  # profilo | spigolo | dedotta | sezione
    oggetto: int = -1

    def archi(self):
        """(centro, raggio, apertura in gradi, punto di mezzo) dei tratti curvi."""
        v = self.vertici
        n = len(v) if self.chiusa else len(v) - 1
        for i in range(n):
            a, b, k = v[i, :2], v[(i + 1) % len(v), :2], v[i, 2]
            if abs(k) > 1e-4:
                c, r = _centro(a, b, k)
                corda = b - a
                mezzo = (a + b) / 2 + np.array([corda[1], -corda[0]]) / 2 * k
                yield c, r, float(np.degrees(4 * np.arctan(abs(k)))), mezzo

    def punti(self, passo=0.003):
        """La stessa linea come spezzata fitta."""
        v = self.vertici
        n = len(v) if self.chiusa else len(v) - 1
        fuori = [v[:1, :2]]
        for i in range(n):
            a, b, k = v[i, :2], v[(i + 1) % len(v), :2], v[i, 2]
            if abs(k) > 1e-4:
                c, r = _centro(a, b, k)
                t0 = np.arctan2(*(a - c)[::-1])
                ap = 4 * np.arctan(k)
                m = max(3, int(abs(ap) * r / passo) + 1)
                t = t0 + ap * np.linspace(0, 1, m)[1:]
                fuori.append(c + r * np.c_[np.cos(t), np.sin(t)])
            else:
                fuori.append(b[None])
        return np.vstack(fuori)


def _centro(a, b, k):
    corda = b - a
    lung = np.hypot(*corda)
    r = lung * (1 + k * k) / (4 * abs(k))
    h = lung / 2 * (1 - k * k) / (2 * k)  # distanza con segno del centro dalla corda
    return (a + b) / 2 + np.array([-corda[1], corda[0]]) / max(lung, 1e-12) * h, r


# --- Visibilità -------------------------------------------------------------------------


class Visibilita:
    """Per ogni posizione dello scanner, fin dove arrivava lo sguardo in ogni direzione."""

    def __init__(self, scansioni, passo=None):
        if passo is None:  # celle con circa tre punti ciascuna
            fitti = [np.degrees(np.sqrt(4 * np.pi / max(len(s.punti), 1))) for s in scansioni if s.origine is not None]
            passo = float(np.clip(1.6 * np.median(fitti), 0.18, 1.5)) if fitti else 0.35
        self.passo = np.radians(passo)
        self.dim = (int(np.ceil(2 * np.pi / self.passo)), int(np.ceil(np.pi / self.passo)))
        self.viste = []
        for s in scansioni:
            if s.origine is None:
                continue
            k, r = self._celle(s.punti - s.origine)
            ordine = np.lexsort((r, k))
            c, inizio, n = np.unique(k[ordine], return_index=True, return_counts=True)
            g = np.full(self.dim[0] * self.dim[1], np.nan)
            g[c] = r[ordine[inizio + n // 2]]
            self.viste.append((np.asarray(s.origine, float), g))

    def _celle(self, d):
        r = np.linalg.norm(d, axis=1)
        az = np.arctan2(d[:, 1], d[:, 0]) % (2 * np.pi)
        el = np.arcsin(np.clip(d[:, 2] / np.maximum(r, 1e-9), -1, 1)) + np.pi / 2
        i = (az / self.passo).astype(int) % self.dim[0]
        j = (el / self.passo).astype(int).clip(0, self.dim[1] - 1)
        return i * self.dim[1] + j, r

    def stato(self, p, agio=0.012):
        """1 = visto libero, 0 = nascosto, 2 = c'è una superficie proprio lì."""
        if not self.viste:
            return np.ones(len(p), int)
        esito = np.zeros(len(p), int)
        for o, g in self.viste:
            k, r = self._celle(p - o)
            m = g[k]
            esito[np.isfinite(m) & (np.abs(m - r) <= agio) & (esito == 0)] = 2
            esito[np.isfinite(m) & (m > r + agio)] = 1
        return esito


# --- Proiezione ----------------------------------------------------------------------------


@dataclass
class Mappa:
    prof: np.ndarray  # (righe, colonne) profondità lungo la vista; inf = nulla
    norm: np.ndarray  # (righe, colonne, 3) nel riferimento della vista
    ogg: np.ndarray
    ded: np.ndarray  # parti completate per simmetria o per continuità
    a0: float
    b0: float
    px: float

    def coordinate(self, riga, colonna):
        return self.a0 + (np.asarray(colonna) + 0.5) * self.px, self.b0 + (np.asarray(riga) + 0.5) * self.px


def rasterizza(q, f, a0, b0, nr, nc, px, indici=True):
    """Per ogni punto della griglia, profondità e indice del triangolo più vicino a chi guarda."""
    prof = np.full(nr * nc, np.inf)
    quale = np.full(nr * nc, -1)
    if len(f):
        u, v, z = ((q[f][:, :, 0] - a0) / px - 0.5), ((q[f][:, :, 1] - b0) / px - 0.5), q[f][:, :, 2]
        c0, r0 = np.ceil(u.min(1)).astype(int).clip(0), np.ceil(v.min(1)).astype(int).clip(0)
        c1, r1 = np.floor(u.max(1)).astype(int).clip(max=nc - 1), np.floor(v.max(1)).astype(int).clip(max=nr - 1)
        larg, alte = (c1 - c0 + 1).clip(0), (r1 - r0 + 1).clip(0)
        tot = larg * alte
        ok = np.flatnonzero(tot > 0)
        for blocco in np.array_split(ok, max(1, int(tot[ok].sum() // 3_000_000) + 1)):
            t = np.repeat(blocco, tot[blocco])
            inizio = np.repeat(np.cumsum(tot[blocco]) - tot[blocco], tot[blocco])
            k = np.arange(len(t)) - inizio
            c, r = c0[t] + k % larg[t], r0[t] + k // larg[t]
            ua, va = u[t], v[t]
            det = (va[:, 1] - va[:, 2]) * (ua[:, 0] - ua[:, 2]) + (ua[:, 2] - ua[:, 1]) * (va[:, 0] - va[:, 2])
            with np.errstate(divide="ignore", invalid="ignore"):
                l0 = ((va[:, 1] - va[:, 2]) * (c - ua[:, 2]) + (ua[:, 2] - ua[:, 1]) * (r - va[:, 2])) / det
                l1 = ((va[:, 2] - va[:, 0]) * (c - ua[:, 2]) + (ua[:, 0] - ua[:, 2]) * (r - va[:, 2])) / det
            l2 = 1 - l0 - l1
            buono = (np.abs(det) > 1e-9) & (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
            t, c, r = t[buono], c[buono], r[buono]
            zz = l0[buono] * z[t, 0] + l1[buono] * z[t, 1] + l2[buono] * z[t, 2]
            cella = r * nc + c
            if not indici:
                np.minimum.at(prof, cella, zz)
                continue
            ordine = np.lexsort((zz, cella))
            cc, primo = np.unique(cella[ordine], return_index=True)
            primo = ordine[primo]
            meglio = zz[primo] < prof[cc]
            prof[cc[meglio]], quale[cc[meglio]] = zz[primo][meglio], t[primo][meglio]
    return prof, quale


def proietta(sup: Superficie, vista: Vista, limiti, px=0.002, minima=0.0, massima=np.inf) -> Mappa:
    """Ciò che si vede guardando lungo la vista, fra due profondità."""
    a0, b0, a1, b1 = limiti
    nc, nr = int(np.ceil((a1 - a0) / px)), int(np.ceil((b1 - b0) / px))
    q = vista.proietta(sup.vertici)
    asse = np.stack([vista.destra, vista.alto, vista.verso], 1)
    nn = sup.normali @ asse
    f = sup.triangoli
    dentro = (q[:, 2] >= minima) & (q[:, 2] <= massima)
    f = f[dentro[f].all(1)]
    prof, quale = rasterizza(q, f, a0, b0, nr, nc, px)
    norm = np.zeros((nr * nc, 3))
    ogg = np.full(nr * nc, -1)
    pieni = quale >= 0
    norm[pieni] = nn[f[quale[pieni]]].mean(1)
    if sup.oggetto is not None:
        ogg[pieni] = sup.oggetto[f[quale[pieni], 0]]
    ded = np.zeros(nr * nc, bool)
    if sup.dedotto is not None:
        ded[pieni] = sup.dedotto[f[quale[pieni]]].any(1)
    norm *= -np.where(norm[:, 2:] > 0, 1, -1)  # sempre verso chi guarda
    return Mappa(prof.reshape(nr, nc), norm.reshape(nr, nc, 3), ogg.reshape(nr, nc), ded.reshape(nr, nc), a0, b0, px)


def _tappa(m: Mappa, giri=2):
    """Chiude i forellini della griglia copiando il vicino."""
    pieno = np.isfinite(m.prof)
    chiuso = ndimage.binary_closing(np.pad(pieno, 4), iterations=giri)[4:-4, 4:-4]
    buchi = chiuso & ~pieno
    if buchi.any():
        idx = ndimage.distance_transform_edt(~pieno, return_distances=False, return_indices=True)
        r, c = idx[0][buchi], idx[1][buchi]
        m.prof[buchi], m.norm[buchi], m.ogg[buchi], m.ded[buchi] = m.prof[r, c], m.norm[r, c], m.ogg[r, c], m.ded[r, c]


def _falde(m: Mappa, salto):
    """Porzioni di superficie continua: i pixel vicini senza salti di profondità."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    nr, nc = m.prof.shape
    pieno = np.isfinite(m.prof)
    pend = np.hypot(m.norm[..., 0], m.norm[..., 1]) / np.maximum(np.abs(m.norm[..., 2]), 0.12)
    indice = np.arange(nr * nc).reshape(nr, nc)
    ii, jj = [], []
    for a, b in ((np.s_[:, :-1], np.s_[:, 1:]), (np.s_[:-1, :], np.s_[1:, :])):
        with np.errstate(invalid="ignore"):
            dz = np.abs(m.prof[a] - m.prof[b])
        ok = pieno[a] & pieno[b] & (dz < salto + 1.4 * m.px * np.maximum(pend[a], pend[b])) & (m.ogg[a] == m.ogg[b])
        ii.append(indice[a][ok])
        jj.append(indice[b][ok])
    ii, jj = np.concatenate(ii), np.concatenate(jj)
    _, et = connected_components(coo_matrix((np.ones(len(ii), np.int8), (ii, jj)), shape=(nr * nc,) * 2), directed=False)
    et = np.where(pieno.ravel(), et, -1)
    presenti, inv, n = np.unique(et, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    if presenti[0] == -1:
        return (inv - 1).reshape(nr, nc), n[1:]
    return inv.reshape(nr, nc), n


def _riempi_facce(m: Mappa, vista: Vista, vis: Visibilita, et, quanti):
    """Una faccia piana con un'ombra in mezzo resta una faccia: l'ombra si riempie.

    Vale solo dove lo scanner non ha visto; un vero foro, visto vuoto, resta aperto.
    """
    from skimage.morphology import convex_hull_image

    caselle = ndimage.find_objects(et + 1)
    cambiato = False
    # Fori: si chiudono, copiando la profondità dal bordo, se dentro non si è visto il vuoto.
    for i in np.flatnonzero(quanti * m.px**2 > 4e-4):
        fetta = caselle[i]
        zona = et[fetta] == i
        buchi, n = ndimage.label(ndimage.binary_fill_holes(zona) & ~zona)
        if n == 0:
            continue
        rr, cc = np.nonzero(buchi)
        idx = ndimage.distance_transform_edt(~zona, return_distances=False, return_indices=True)
        vr, vc = idx[0][rr, cc] + fetta[0].start, idx[1][rr, cc] + fetta[1].start
        zz = m.prof[vr, vc]
        gr, gc = rr + fetta[0].start, cc + fetta[1].start
        a, b = m.coordinate(gr, gc)
        libero = vis.stato(vista.punto(a, b, zz), 0.02) == 1
        k = buchi[rr, cc]
        area = np.bincount(k, minlength=n + 1)
        visti = np.bincount(k, libero, minlength=n + 1) / np.maximum(area, 1)
        davanti = np.bincount(k, m.prof[gr, gc] < zz, minlength=n + 1) / np.maximum(area, 1)
        chiudi = (area * m.px**2 < 0.004) & (visti < 0.6) & (davanti < 0.3)
        ok = chiudi[k]
        if ok.any():
            m.prof[gr[ok], gc[ok]], m.norm[gr[ok], gc[ok]] = zz[ok], m.norm[vr[ok], vc[ok]]
            m.ogg[gr[ok], gc[ok]], m.ded[gr[ok], gc[ok]] = m.ogg[vr[ok], vc[ok]], m.ded[vr[ok], vc[ok]]
            cambiato = True
    if cambiato:
        return True
    for i in np.argsort(-quanti):
        if quanti[i] * m.px**2 < 0.02:
            break
        fetta = caselle[i]
        zona = et[fetta] == i
        r, c = np.nonzero(zona)
        z = m.prof[fetta][zona]
        nz = np.abs(m.norm[fetta][zona][:, 2])
        if np.median(nz) < 0.97 or quanti[i] > 0.985 * zona.size:
            continue
        g = np.c_[r, c, np.ones(len(r))]
        k = slice(None, None, max(1, len(r) // 5000))
        sol, *_ = np.linalg.lstsq(g[k], z[k], rcond=None)
        res = np.abs(z - g @ sol)
        if np.percentile(res, 85) > 0.004:
            continue
        buchi = convex_hull_image(zona) & ~zona
        rr, cc = np.nonzero(buchi)
        if len(rr) < 30:
            continue
        zz = np.c_[rr, cc, np.ones(len(rr))] @ sol
        davanti = m.prof[fetta][buchi] > zz + 0.006
        rr, cc, zz = rr[davanti], cc[davanti], zz[davanti]
        a, b = m.coordinate(rr + fetta[0].start, cc + fetta[1].start)
        ombra = vis.stato(vista.punto(a, b, zz)) == 0
        rr, cc, zz = rr[ombra] + fetta[0].start, cc[ombra] + fetta[1].start, zz[ombra]
        if len(rr) < 30:
            continue
        m.prof[rr, cc], m.norm[rr, cc] = zz, np.median(m.norm[fetta][zona], axis=0)
        m.ogg[rr, cc], m.ded[rr, cc] = np.bincount(m.ogg[fetta][zona] + 1).argmax() - 1, True
        cambiato = True
    return cambiato


def linee_vista(sup: Superficie, vista: Vista, limiti, vis: Visibilita, px=0.002, minima=0.0, massima=np.inf,
                salta=None, spigoli=True, tol=0.0016) -> tuple[list[Curva], Mappa]:  # fmt: skip
    """Profili e spigoli visibili nella vista.

    salta: funzione (a, b) -> maschera dei punti già disegnati come pareti e aperture.
    """
    from skimage.measure import find_contours

    m = proietta(sup, vista, limiti, px, minima, massima)
    _tappa(m)
    salto = max(0.009, 2.0 * sup.passo)
    et, quanti = _falde(m, salto)
    for _ in range(3):  # prima i forellini, poi le ombre sulle facce piane
        if not _riempi_facce(m, vista, vis, et, quanti):
            break
        _tappa(m)
        et, quanti = _falde(m, salto)
    curve: list[Curva] = []
    fuori_px = max(2.5, 1.2 * sup.passo / px)
    caselle = ndimage.find_objects(et + 1)
    for i in np.flatnonzero(quanti * px * px > 1.2e-4):
        fetta = caselle[i]
        r0, c0 = max(fetta[0].start - 6, 0), max(fetta[1].start - 6, 0)
        r1, c1 = min(fetta[0].stop + 6, et.shape[0]), min(fetta[1].stop + 6, et.shape[1])
        zona = et[r0:r1, c0:c1] == i
        # Il bordo del reticolo è seghettato alla scala del passo: si leviga un poco.
        liscia = ndimage.gaussian_filter(np.pad(zona.astype(float), 4), max(1.0, 0.45 * sup.passo / px))
        ogg = int(np.bincount(m.ogg[r0:r1, c0:c1][zona] + 1).argmax()) - 1
        for an in find_contours(liscia, 0.5):
            if len(an) < 8:
                continue
            an = an - 4
            lung = np.hypot(*np.diff(an, axis=0).T).sum() * px
            if lung < 0.045:
                continue
            chiusa = bool(np.hypot(*(an[0] - an[-1])) < 1.5)
            tg = np.gradient(ndimage.gaussian_filter1d(an, 2, axis=0, mode="wrap" if chiusa else "nearest"), axis=0)
            tg /= np.maximum(np.hypot(*tg.T), 1e-9)[:, None]
            nor = np.c_[tg[:, 1], -tg[:, 0]]
            prova = np.round(an + nor * 2).astype(int) + 4
            prova = prova.clip(0, np.array(liscia.shape) - 1)
            if liscia[tuple(prova.T)].mean() > 0.5:
                nor = -nor
            # Profondità del bordo e di ciò che sta subito fuori.
            dentro = np.round(an - nor * 1.5).astype(int) + (r0, c0)
            dentro = dentro.clip(0, np.array(et.shape) - 1)
            z = m.prof[tuple(dentro.T)]
            z = np.where(np.isfinite(z), z, np.nan)
            z = np.where(np.isnan(z), np.nanmedian(z), z)
            est = np.round(an + nor * fuori_px).astype(int) + (r0, c0)
            nel = ((est >= 0) & (est < et.shape)).all(1)
            est = est.clip(0, np.array(et.shape) - 1)
            ze = np.where(nel, m.prof[tuple(est.T)], np.inf)
            a, b = m.coordinate(an[:, 0] + r0, an[:, 1] + c0)
            pieno = np.isfinite(ze)
            # Il bordo è vero se subito fuori lo scanner ha visto il vuoto o un'altra superficie;
            # se lì non ha visto, è solo il limite della zona rilevata e non si disegna.
            ded = m.ded[tuple(dentro.T)]
            prove = [vista.punto(*m.coordinate(an[:, 0] + nor[:, 0] * k + r0, an[:, 1] + nor[:, 1] * k + c0), z)
                     for k in (fuori_px, 0.014 / px, 0.023 / px)]  # fmt: skip
            if ogg in sup.assi and ded.any():  # le parti dedotte si controllano dal lato visto
                ex, ey, c = sup.assi[ogg]
                e = np.array([ex, ey, 0.0])
                for q in prove:
                    q[ded] += e * (2 * (c - q[ded] @ e))[:, None]
            stato = np.where(np.sum([vis.stato(q) == 0 for q in prove], axis=0) >= 2, -1, 1)
            # Se la superficie lì sta girando dietro, è comunque il profilo vero di un corpo curvo.
            stato[np.abs(m.norm[tuple(dentro.T)][:, 2]) < 0.42] = 1
            stato[pieno & (ze < z + salto / 2)] = -1  # lo copre un'altra falda: la linea è sua
            stato[ded & (stato == 1)] = 0
            if salta is not None:
                stato[salta(a, b)] = -1
            stato = _maggioranza(stato, chiusa, 9)
            for tratto, val, intero in _tratti(stato, chiusa):
                if val < 0:
                    continue
                p = np.c_[a[tratto], b[tratto]]
                if len(p) < 6 or np.hypot(*np.diff(p, axis=0).T).sum() < (0.024 if val == 1 else 0.04):
                    continue
                if not intero and _frastagliato(p):
                    continue
                curve.append(adatta(p, intero, "profilo" if val == 1 else "dedotta", ogg, tol))
    if spigoli:
        curve += _spigoli(m, et, sup.passo, tol, salta)
    return [c for c in curve if c is not None and not _scarabocchio(c)], m


def _frastagliato(p, finestra=0.04) -> bool:
    """Bordo che ondeggia di millimetri in pochi centimetri: è il limite dell'ombra."""
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    if s[-1] < 0.05 or s[-1] > 0.5:
        return False
    t = np.linspace(0, s[-1], max(12, int(s[-1] / 0.002)))
    q = np.c_[np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])]
    q = ndimage.gaussian_filter1d(q, 1.5, axis=0, mode="nearest")
    d = np.diff(q, axis=0)
    giri = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    giri = ndimage.gaussian_filter1d(giri, 2.0, mode="nearest")
    # Quanto gira in tutto la linea rispetto a quanto gira davvero da un capo all'altro.
    tutto, netto = np.abs(np.diff(giri)).sum(), np.ptp(ndimage.gaussian_filter1d(giri, finestra / 0.004, mode="nearest"))
    return bool(tutto > np.radians(150) and tutto > 2.5 * netto + np.radians(40) * s[-1] / 0.1)


def _scarabocchio(c: Curva) -> bool:
    """Linee corte e contorte: limiti sfrangiati di una zona in ombra, non bordi veri."""
    if c.chiusa:
        return False
    p = c.punti()
    lung = np.hypot(*np.diff(p, axis=0).T).sum()
    corda = np.hypot(*(p[-1] - p[0]))
    return bool(len(c.vertici) > 3 and lung / (len(c.vertici) - 1) < 0.011 and (lung < 0.15 or lung > 1.6 * corda))


def _maggioranza(stato, chiusa, n):
    """Toglie i cambi di stato di pochi punti."""
    voti = np.stack([ndimage.uniform_filter1d((stato == v).astype(float), n, mode="wrap" if chiusa else "nearest") for v in (-1, 0, 1)])
    return np.argmax(voti + np.array([0, 0, 1e-3])[:, None], axis=0) - 1


def _tratti(stato, chiusa):
    cambi = np.flatnonzero(np.diff(stato)) + 1
    if len(cambi) == 0:
        yield np.arange(len(stato)), stato[0], chiusa
        return
    if chiusa:
        idx = np.roll(np.arange(len(stato)), -cambi[0])
        cambi = np.r_[0, np.flatnonzero(np.diff(stato[idx])) + 1, len(stato)]
    else:
        idx = np.arange(len(stato))
        cambi = np.r_[0, cambi, len(stato)]
    for i, j in zip(cambi, cambi[1:]):
        yield idx[i:j], stato[idx[i]], False


def _spigoli(m: Mappa, et, passo, tol, salta=None) -> list[Curva]:
    """Linee dove la superficie continua ma cambia direzione."""
    from skimage.morphology import skeletonize

    px = m.px
    d = max(3, int(round(1.6 * passo / px)))
    # Normali mediate dentro ogni falda, senza mescolare falde diverse.
    pieno = (et >= 0).astype(float)
    sigma = max(1.0, 0.5 * passo / px)
    peso = np.maximum(ndimage.gaussian_filter(pieno, sigma), 1e-6)
    n = np.stack([ndimage.gaussian_filter(m.norm[..., k] * pieno, sigma) / peso for k in range(3)], -1)
    n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9)
    forza, bordo = np.zeros(et.shape), np.zeros(et.shape, bool)
    for dr, dc in ((0, d), (d, 0), (d * 7 // 10, d * 7 // 10), (d * 7 // 10, -(d * 7 // 10))):
        a = np.roll(n, (dr, dc), (0, 1))
        b = np.roll(n, (-dr, -dc), (0, 1))
        ea, eb = np.roll(et, (dr, dc), (0, 1)), np.roll(et, (-dr, -dc), (0, 1))
        ok = (ea == et) & (eb == et) & (et >= 0)
        bordo |= ~((ea == et) & (eb == et))
        ang = np.where(ok, 1 - np.einsum("ijk,ijk->ij", a, b), 0)
        forza = np.maximum(forza, ang)
    forza = ndimage.gaussian_filter(forza, 1.0)
    forza[ndimage.binary_dilation(bordo, iterations=max(1, int(0.011 / px) - d))] = 0  # lungo i profili c'è già la linea
    forte, debole = 1 - np.cos(np.radians(40)), 1 - np.cos(np.radians(24))
    lab, k = ndimage.label(forza > debole, np.ones((3, 3)))
    if k == 0:
        return []
    massimo = ndimage.maximum(forza, lab, np.arange(k + 1))
    massimo[0] = 0
    segno = massimo[lab] > forte
    # Zone larghe = superfici curve, non spigoli.
    spesso = ndimage.binary_opening(segno, iterations=int(d * 1.6))
    segno &= ~ndimage.binary_dilation(spesso, iterations=int(d * 1.2))
    curve = []
    rami = [p for p in _percorsi(skeletonize(segno)) if len(p) * px > 0.012]
    for p in _ricuci(rami, 0.035 / px):
        lung = np.hypot(*np.diff(p, axis=0).T).sum() * px
        if lung < 0.045:
            continue
        chiusa = len(p) > 20 and np.hypot(*(p[0] - p[-1])) < 2.5
        q = _centra(p.astype(float), forza)
        a, b = m.coordinate(q[:, 0], q[:, 1])
        r, c = np.round(p[len(p) // 2]).astype(int)
        if salta is not None and salta(a, b).mean() > 0.5:
            continue
        tipo = "dedotta" if m.ded[tuple(np.round(p).astype(int).T)].mean() > 0.5 else "spigolo"
        curve.append(adatta(np.c_[a, b], bool(chiusa), tipo, int(m.ogg[r, c]), tol))
    return curve


def _centra(p, forza):
    """Sposta ogni punto sul massimo della piega e leviga il percorso."""
    r = np.arange(-3, 4)
    dr, dc = np.meshgrid(r, r, indexing="ij")
    rr = (p[:, 0, None] + dr.ravel()).round().astype(int).clip(0, forza.shape[0] - 1)
    cc = (p[:, 1, None] + dc.ravel()).round().astype(int).clip(0, forza.shape[1] - 1)
    w = forza[rr, cc] ** 3 + 1e-9
    q = np.c_[(w * rr).sum(1), (w * cc).sum(1)] / w.sum(1)[:, None]
    s = ndimage.gaussian_filter1d(q, 2.0, axis=0, mode="nearest")
    s[0], s[-1] = q[0], q[-1]
    return s


def _percorsi(sk) -> list[np.ndarray]:
    """Spezzate lungo uno scheletro largo un pixel, da un nodo all'altro."""
    sk = sk.copy()
    vicini = ndimage.convolve(sk.astype(int), np.ones((3, 3), int), mode="constant") - 1
    nodi = sk & (vicini > 2)
    rami = sk & ~nodi
    et, n = ndimage.label(rami, np.ones((3, 3)))
    if n == 0:
        return []
    fuori = []
    punti = np.argwhere(rami)
    gruppo = et[tuple(punti.T)]
    ordine = np.argsort(gruppo, kind="stable")
    for idx in np.split(ordine, np.flatnonzero(np.diff(gruppo[ordine])) + 1):
        q = punti[idx]
        if len(q) < 4:
            continue
        posto = {tuple(x): i for i, x in enumerate(q)}
        adia = [[posto[t] for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx or dy) and (t := (x + dx, y + dy)) in posto] for x, y in q]
        capi = [i for i, a in enumerate(adia) if len(a) == 1]
        i = capi[0] if capi else 0
        visto, giro = {i}, [i]
        while True:
            avanti = [j for j in adia[i] if j not in visto]
            if not avanti:
                break
            i = min(avanti, key=lambda j: np.abs(q[j] - q[i]).sum())
            visto.add(i)
            giro.append(i)
        p = q[giro]
        for capo, dove in ((p[0], 0), (p[-1], len(p))):  # riattacca al nodo
            x, y = capo
            z = np.argwhere(nodi[max(x - 1, 0) : x + 2, max(y - 1, 0) : y + 2])
            if len(z):
                p = np.insert(p, dove if dove == 0 else len(p), z[0] + (max(x - 1, 0), max(y - 1, 0)), axis=0)
        fuori.append(p)
    return _unisci_rami(fuori)


def _unisci_rami(rami):
    """Prosegue una linea oltre un nodo quando la direzione è la stessa."""
    rami = [r for r in rami if len(r) >= 4]
    cambiato = True
    while cambiato:
        cambiato = False
        capi = {}
        for i, r in enumerate(rami):
            for lato in (0, -1):
                capi.setdefault(tuple(r[lato]), []).append((i, lato))
        for lista in capi.values():
            if len(lista) < 2:
                continue
            migliore = None
            for x in range(len(lista)):
                for y in range(x + 1, len(lista)):
                    (i, li), (j, lj) = lista[x], lista[y]
                    if i == j:
                        continue
                    di, dj = _uscita(rami[i], li), _uscita(rami[j], lj)
                    voto = -(di @ dj)
                    if voto > 0.85 and (migliore is None or voto > migliore[0]):
                        migliore = (voto, i, li, j, lj)
            if migliore:
                _, i, li, j, lj = migliore
                a = rami[i][::-1] if li == 0 else rami[i]
                b = rami[j] if lj == 0 else rami[j][::-1]
                nuovo = np.vstack([a, b[1:]])
                rami = [r for k, r in enumerate(rami) if k not in (i, j)] + [nuovo]
                cambiato = True
                break
    return rami


def _ricuci(rami, distanza):
    """Unisce i tratti interrotti che proseguono nella stessa direzione."""
    if len(rami) < 2:
        return rami
    capi = np.array([r[lato] for r in rami for lato in (0, -1)], float)
    dire = np.array([_uscita(r, lato, 12) for r in rami for lato in (0, -1)])
    coppie = cKDTree(capi).query_pairs(distanza, output_type="ndarray")
    a, b = coppie.T
    s = capi[b] - capi[a]
    d = np.hypot(*s.T)
    segue = np.einsum("ij,ij->i", dire[a], dire[b]) < -0.90
    in_linea = (d <= 4) | (-np.einsum("ij,ij->i", dire[a], s) > 0.93 * d)
    ok = segue & in_linea & (a // 2 != b // 2)
    legame, gruppo = {}, list(range(len(rami)))

    def capo(i):
        while gruppo[i] != i:
            i = gruppo[i]
        return i

    for k in np.flatnonzero(ok)[np.argsort(d[ok])]:
        x, y = int(a[k]), int(b[k])
        if x in legame or y in legame or capo(x // 2) == capo(y // 2):
            continue
        legame[x], legame[y] = y, x
        gruppo[capo(x // 2)] = capo(y // 2)
    fuori, fatti = [], set()
    for inizio in range(2 * len(rami)):
        if inizio in legame or inizio // 2 in fatti:
            continue
        pezzi, x = [], inizio
        while True:  # si entra dal capo x e si esce dall'altro
            fatti.add(x // 2)
            pezzi.append(rami[x // 2] if x % 2 == 0 else rami[x // 2][::-1])
            altro = x ^ 1
            if altro not in legame:
                break
            x = legame[altro]
        fuori.append(np.vstack(pezzi))
    return fuori


def _uscita(r, lato, n=8):
    r = r if lato == 0 else r[::-1]
    d = (r[min(n, len(r) - 1)] - r[0]).astype(float)
    return d / max(np.hypot(*d), 1e-9)


# --- Segmenti e archi ------------------------------------------------------------------------


def adatta(p, chiusa=False, tipo="profilo", oggetto=-1, tol=0.0016) -> Curva | None:
    """Sostituisce una spezzata fitta con pochi segmenti e archi entro la tolleranza."""
    p = np.asarray(p, float)
    if chiusa and np.hypot(*(p[0] - p[-1])) < 1e-9:
        p = p[:-1]
    if len(p) < 3:
        return None
    # Punti a passo costante, levigati alla scala del rumore del bordo.
    q = np.vstack([p, p[:1]]) if chiusa else p
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    n = max(8, int(s[-1] / 0.002))
    t = np.linspace(0, s[-1], n, endpoint=not chiusa)
    q = np.c_[np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])]
    angoli = _angoli(q, chiusa)
    if chiusa:
        inizio = angoli[0] if len(angoli) else 0
        q = np.roll(q, -inizio, axis=0)
        angoli = [(a - inizio) % n for a in angoli]
        q = np.vstack([q, q[:1]])
        nodi = sorted({0, n, *angoli})
        if len(nodi) == 2:  # curva liscia: niente spigoli da cui partire
            if (c := _cerchio_intero(q[:-1], tol)) is not None:
                x, y, r = c
                return Curva(np.array([[x - r, y, 1.0], [x + r, y, 1.0]]), True, tipo, oggetto)
            nodi = [0, n // 2, n]
    else:
        nodi = sorted({0, n - 1, *angoli})
    q = q.copy()
    pezzi = []
    for i, j in zip(nodi, nodi[1:]):
        if j - i > 8:  # gli spigoli restano dove sono, il resto si leviga un poco
            q[i + 1 : j] = ndimage.gaussian_filter1d(q[i : j + 1], 1.5, axis=0, mode="nearest")[1:-1]
        if j > i:
            pezzi += _dividi(q, i, j, tol)
    pezzi = _fondi(q, pezzi, tol)
    v = _raddrizza(_senza_tacche(_vertici(q, pezzi, chiusa), chiusa), chiusa)
    return Curva(v, chiusa, tipo, oggetto)


def _vertici(q, pezzi, chiusa):
    """Vertici finali: gli estremi si mettono all'incrocio delle rette medie dei tratti.

    Così la posizione di uno spigolo dipende da tutti i punti dei due lati e non da uno solo.
    """
    rette = []
    for i, j, k in pezzi:
        if k == 0 and j - i >= 8:
            m = max(1, min(3, (j - i) // 8))
            x = q[i + m : j + 1 - m]
            c = x.mean(0)
            rette.append((c, np.linalg.svd(x - c, full_matrices=False)[2][0]))
        else:
            rette.append(None)

    def nodo(i, prima, dopo):
        p = q[i]
        if prima is not None and dopo is not None:
            (c, d), (e, g) = prima, dopo
            det = d[0] * -g[1] + g[0] * d[1]
            if abs(det) > 0.2:
                t = ((e - c)[0] * -g[1] + g[0] * (e - c)[1]) / det
                x = c + d * t
                if np.hypot(*(x - p)) < 0.015:
                    return x
        lati = [c + d * ((p - c) @ d) for c, d in (r for r in (prima, dopo) if r is not None)]
        return np.mean(lati, axis=0) if lati else p

    n = len(pezzi)
    v = []
    for a in range(n):
        prima = rette[a - 1] if a or (chiusa and n > 1) else None
        v.append(nodo(pezzi[a][0], prima, rette[a]))
    fine = v[0] if chiusa else nodo(pezzi[-1][1], rette[-1], None)
    estremi = [*v, fine]
    fuori = []
    for a, (i, j, k) in enumerate(pezzi):
        if k:
            nuovo, _ = _bulge(np.vstack([estremi[a], q[i + 1 : j], estremi[a + 1]]), 0, j - i)
            k = nuovo if abs(nuovo - k) < 0.03 + 0.3 * abs(k) else k
        fuori.append([*estremi[a], k])
    if not chiusa:
        fuori.append([*fine, 0.0])
    return np.array(fuori)


def _angoli(q, chiusa, braccio=6, minimo=32.0):
    """Indici degli spigoli vivi: la direzione cambia in pochi millimetri."""
    n = len(q)
    if n < 2 * braccio + 3:
        return []
    k = np.arange(n) if chiusa else np.arange(braccio, n - braccio)
    prima, dopo = q[k] - q[(k - braccio) % n], q[(k + braccio) % n] - q[k]
    ang = np.abs(np.degrees(np.arctan2(prima[:, 0] * dopo[:, 1] - prima[:, 1] * dopo[:, 0], np.einsum("ij,ij->i", prima, dopo))))
    # Un arco stretto gira uguale prima e dopo; uno spigolo gira tutto in un punto.
    largo = 3 * braccio
    pl, dl = q[k] - q[(k - largo) % n if chiusa else np.maximum(k - largo, 0)], q[(k + largo) % n if chiusa else np.minimum(k + largo, n - 1)] - q[k]
    angl = np.abs(np.degrees(np.arctan2(pl[:, 0] * dl[:, 1] - pl[:, 1] * dl[:, 0], np.einsum("ij,ij->i", pl, dl))))
    voto = np.where((ang > minimo) & (ang > 0.62 * angl) & (angl > 14), ang, 0)
    trovati = []
    for i in np.argsort(-voto):
        if voto[i] == 0:
            break
        if all(min(abs(k[i] - j), n - abs(k[i] - j) if chiusa else n) > braccio for j in trovati):
            trovati.append(int(k[i]))
    return sorted(trovati)


def _bulge(q, i, j):
    """Arco per gli estremi che segue meglio i punti; restituisce curvatura e scarto."""
    a, b = q[i], q[j]
    c = b - a
    lung = np.hypot(*c)
    if lung < 1e-6:
        return 0.0, np.array([np.inf])
    e, f = c / lung, np.array([-c[1], c[0]]) / lung
    x, y = (q[i : j + 1] - a) @ e, (q[i : j + 1] - a) @ f
    dritto = y
    if j - i < 4:
        return 0.0, dritto
    # x² + y² - L x - 2h y = 0 con h distanza del centro dalla corda.
    m, z = 2 * y, x * x + y * y - lung * x
    den = float(m @ m)
    if den < 1e-14:
        return 0.0, dritto
    h = float(m @ z) / den
    r = np.hypot(h, lung / 2)
    scarto = np.hypot(x - lung / 2, y - h) - r
    freccia = float(y[np.argmax(np.abs(y))])
    # Con h opposto alla freccia l'arco è meno di mezzo cerchio.
    alt = h + np.sign(freccia) * r
    k = -alt / (lung / 2)
    return float(k), scarto


def _dividi(q, i, j, tol):
    """Tratti più lunghi possibile, ciascuno segmento o arco."""
    fuori = []
    while i < j:
        lo, hi, meglio = i + 1, j, (i + 1, 0.0)
        prova = j
        while True:
            k = _tratto(q, i, prova, tol)
            if k is not None:
                meglio, lo = (prova, k), prova + 1
            else:
                hi = prova - 1
            if lo > hi:
                break
            prova = (lo + hi + 1) // 2
        fuori.append((i, meglio[0], meglio[1]))
        i = meglio[0]
    return fuori


def _tratto(q, i, j, tol):
    """Curvatura del tratto se basta un segmento o un arco, altrimenti None."""
    if j - i < 2:
        return 0.0
    a, b = q[i], q[j]
    lung = np.hypot(*(b - a))
    if lung < 1e-9:
        return None
    x = q[i : j + 1]
    c = x.mean(0)
    e = np.linalg.svd(x - c, full_matrices=False)[2][0]
    d = (x - c) @ np.array([-e[1], e[0]])
    if _va_bene(d, tol) or _dritta(d, lung, tol):
        return 0.0
    k, d = _bulge(q, i, j)
    if abs(k) < 1e-6 or abs(k) > 2.5 or not _va_bene(d, tol):
        return None
    # La lunghezza dell'arco deve essere quella del percorso: niente cerchi interi per un ricciolo.
    corda = np.hypot(*(x[-1] - x[0]))
    arco = 4 * np.arctan(abs(k)) * corda * (1 + k * k) / (4 * abs(k))
    return k if abs(arco - (j - i) * np.hypot(*np.diff(x, axis=0).T).mean()) < 0.12 * arco + 0.002 else None


def _dritta(d, lung, tol):
    """Un bordo lungo si disegna dritto se ondeggia soltanto, senza piegare davvero."""
    if lung < 0.25 or np.abs(d).max() > 4.5 * tol or np.sqrt(np.mean(d * d)) > 1.7 * tol:
        return False
    finestra = max(7, int(len(d) * 0.12 / lung))
    return bool(np.abs(ndimage.uniform_filter1d(d, finestra, mode="nearest")).max() < 1.3 * tol)


def _va_bene(d, tol):
    """Il rumore può spostare qualche punto, non l'andamento della linea."""
    massimo = np.abs(d).max()
    if massimo < tol:
        return True
    if massimo > 4.0 * tol or len(d) < 20 or np.mean(np.abs(d) > 2.2 * tol) > 0.08:
        return False
    andamento = ndimage.uniform_filter1d(d, max(7, len(d) // 6), mode="nearest")
    return bool(np.abs(andamento).max() < 0.8 * tol and np.sqrt(np.mean(d * d)) < 1.2 * tol)


def _fondi(q, pezzi, tol):
    """Unisce tratti vicini che insieme sono ancora un solo segmento o arco."""
    i = 0
    while i < len(pezzi) - 1:
        (a, _, _), (_, c, _) = pezzi[i], pezzi[i + 1]
        k = _tratto(q, a, c, tol)
        if k is not None and (q[a] != q[c]).any():
            pezzi[i : i + 2] = [(a, c, k)]
            i = max(i - 1, 0)
        else:
            i += 1
    return pezzi


def _cerchio_intero(q, tol):
    s, *_ = np.linalg.lstsq(np.c_[2 * q, np.ones(len(q))], (q**2).sum(1), rcond=None)
    r = np.sqrt(max(s[2] + s[0] ** 2 + s[1] ** 2, 0))
    if r > 0 and _va_bene(np.hypot(*(q - s[:2]).T) - r, tol + 0.003 * r):
        return float(s[0]), float(s[1]), float(r)
    return None


def _senza_tacche(v, chiusa, alta=0.006, larga=0.06):
    """Due tratti dritti allineati, interrotti da un dentino di pochi millimetri, sono un tratto solo."""
    if chiusa:  # si parte dal tratto dritto più lungo, così la giuntura non cade su un dentino
        lung = np.hypot(*(np.roll(v[:, :2], -1, axis=0) - v[:, :2]).T) * (v[:, 2] == 0)
        v = np.roll(v, -int(np.argmax(lung)), axis=0)
        v = np.vstack([v, [*v[0, :2], 0.0]])
    fuori, i, n = [], 0, len(v) - 1
    while i < n:
        a, b = v[i, :2], v[i + 1, :2]
        lung = np.hypot(*(b - a))
        meglio = None
        if v[i, 2] == 0 and lung > 0.03:
            d = (b - a) / lung
            nor = np.array([-d[1], d[0]])
            salto = 0.0
            for j in range(i + 1, n):
                x = v[j + 1, :2] - v[j, :2]
                lx = np.hypot(*x)
                if abs((v[j, :2] - a) @ nor) > alta:
                    break
                if v[j, 2] == 0 and lx > 0.03 and salto > 0 and x @ d > 0.998 * lx and abs((v[j, :2] - a) @ nor) < 0.0025:
                    meglio, salto = j, 0.0
                else:
                    salto += lx
                    if salto > larga:
                        break
        if meglio is None:
            fuori.append(v[i])
            i += 1
        else:
            fuori.append([*a, 0.0])
            i = meglio + 1
    if not chiusa:
        fuori.append(v[-1])
    return np.array(fuori)


def _raddrizza(v, chiusa):
    """Segmenti quasi orizzontali o verticali diventano esatti."""
    n = len(v) if chiusa else len(v) - 1
    for i in range(n):
        j = (i + 1) % len(v)
        if v[i, 2]:
            continue
        d = v[j, :2] - v[i, :2]
        for asse in (0, 1):
            if abs(d[asse]) < min(0.0025, 0.03 * abs(d[1 - asse])):
                v[i, asse] = v[j, asse] = (v[i, asse] + v[j, asse]) / 2
    return v


# --- Sezioni --------------------------------------------------------------------------------


def taglia(sup: Superficie, vista: Vista, tol=0.0016) -> list[Curva]:
    """Curve in cui il piano della vista (profondità zero) taglia la superficie."""
    q = vista.proietta(sup.vertici)
    f = sup.triangoli
    d = q[:, 2] + 1e-9
    segno = d[f] > 0
    f = f[segno.any(1) & ~segno.all(1)]
    if len(f) == 0:
        return []
    lati = np.stack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]], 1)
    attraversa = (d[lati[..., 0]] > 0) != (d[lati[..., 1]] > 0)
    due = attraversa.sum(1) == 2
    lati = np.sort(lati[due][attraversa[due]].reshape(-1, 2, 2), axis=2)
    unici, inv = np.unique(lati.reshape(-1, 2), axis=0, return_inverse=True)
    seg = inv.reshape(-1, 2)
    t = d[unici[:, 0]] / (d[unici[:, 0]] - d[unici[:, 1]])
    p = q[unici[:, 0], :2] + (q[unici[:, 1], :2] - q[unici[:, 0], :2]) * t[:, None]
    ogg = sup.oggetto[unici[:, 0]] if sup.oggetto is not None else np.full(len(unici), -1)
    adia: dict[int, list[int]] = {}
    for a, b in seg:
        if a != b:
            adia.setdefault(int(a), []).append(int(b))
            adia.setdefault(int(b), []).append(int(a))
    usati: set[int] = set()
    curve = []
    for capo in [*(k for k, x in adia.items() if len(x) == 1), *adia]:
        if capo in usati:
            continue
        giro, i = [capo], capo
        usati.add(capo)
        while True:
            avanti = [j for j in adia[i] if j not in usati]
            if not avanti:
                break
            i = avanti[0]
            usati.add(i)
            giro.append(i)
        if len(giro) < 6:
            continue
        chiusa = giro[0] in adia[giro[-1]] and len(giro) > 10
        x = ndimage.gaussian_filter1d(p[giro], 1.2, axis=0, mode="wrap" if chiusa else "nearest")
        if np.hypot(*np.diff(x, axis=0).T).sum() < 0.02:
            continue
        curve.append(adatta(x, chiusa, "sezione", int(np.bincount(ogg[giro] + 1).argmax()) - 1, tol))
    return [c for c in curve if c is not None]
