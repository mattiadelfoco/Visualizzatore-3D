"""Disegno esatto di corpi tridimensionali: contorni, spigoli in vista e parti tagliate.

Qui non si interpreta nulla: le linee sono la proiezione ortogonale dei reticoli, con le parti
nascoste tolte, e le curve tornano archi e cerchi veri entro tre decimi di millimetro.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import shapely
from scipy.ndimage import maximum_filter
from scipy.spatial import cKDTree
from shapely.geometry import Polygon

from .catalogo.forme import Pezzo, separa
from .linee import Curva, Vista, rasterizza

TRASPARENTI = {"vetro", "vetro_finestra"}  # lasciano vedere ciò che sta dietro


@dataclass
class Corpo:
    nome: str
    pezzi: list[Pezzo]  # già nel riferimento della stanza


@dataclass
class Tratti:
    """Ciò che si disegna di un corpo."""

    profili: list[Curva] = field(default_factory=list)
    spigoli: list[Curva] = field(default_factory=list)
    vetri: list[Curva] = field(default_factory=list)
    tagliato: Polygon = field(default_factory=Polygon)
    vetro_tagliato: Polygon = field(default_factory=Polygon)
    visibile: float = 0.0  # quota dell'ingombro non coperta da altri corpi
    limiti: tuple | None = None  # a0, b0, a1, b1 della parte in vista

    @property
    def vuoto(self) -> bool:
        return not (self.profili or self.spigoli or self.vetri or not self.tagliato.is_empty)


def proietta(corpi: list[Corpo], vista: Vista, px=0.0015, spigoli=True, tol=0.0003) -> dict[str, Tratti]:
    """Si vede ciò che sta oltre il piano della vista; ciò che il piano attraversa viene tagliato."""
    lavoro = []
    fuori = {c.nome: Tratti() for c in corpi}
    tagli: dict[str, list] = {c.nome: [] for c in corpi}
    tagli_vetro: dict[str, list] = {c.nome: [] for c in corpi}
    for c in corpi:
        for p in c.pezzi:
            if not len(p.f):
                continue
            q = vista.proietta(p.v)
            if q[:, 2].max() < 1e-5:
                continue
            linee = [vista.proietta(x) for x in p.linee]
            f = p.f
            if q[:, 2].min() < -1e-5:
                sez = _fetta(q, f)
                if not sez.is_empty:
                    (tagli_vetro if p.parte in TRASPARENTI else tagli)[c.nome].append(sez)
                q, f = _oltre(q, f)
                linee = [x for l in linee for x in _oltre_linea(l)]
                if not len(f):
                    continue
            n = np.cross(q[f[:, 1]] - q[f[:, 0]], q[f[:, 2]] - q[f[:, 0]])
            # Nel riferimento (destra, alto, verso) l'orientamento è invertito rispetto alla stanza.
            segno = np.sign(np.dot(np.cross(vista.destra, vista.alto), vista.verso)) or -1.0
            davanti = n[:, 2] * segno < -1e-12
            if davanti.any():
                lavoro.append((c.nome, p, q, f, davanti, linee))
    for nome in fuori:
        fuori[nome].tagliato = shapely.unary_union(tagli[nome]) if tagli[nome] else Polygon()
        fuori[nome].vetro_tagliato = shapely.unary_union(tagli_vetro[nome]) if tagli_vetro[nome] else Polygon()
    if not lavoro:
        return fuori
    lim = np.array([[*q[f[d]].reshape(-1, 3)[:, :2].min(0), *q[f[d]].reshape(-1, 3)[:, :2].max(0)] for _, _, q, f, d, _ in lavoro])
    a0, b0 = lim[:, :2].min(0) - 4 * px
    nc, nr = (np.ceil((lim[:, 2:].max(0) + 4 * px - (a0, b0)) / px)).astype(int)
    fondo = np.full((nr, nc), np.inf)

    # Mappe di profondità: una per pezzo, limitata al suo riquadro, e quella complessiva.
    mappe = []
    for (nome, p, q, f, davanti, _), l in zip(lavoro, lim):
        c0, r0 = (np.floor((l[:2] - (a0, b0)) / px)).astype(int) - 2
        c1, r1 = (np.ceil((l[2:] - (a0, b0)) / px)).astype(int) + 3
        c0, r0, c1, r1 = max(c0, 0), max(r0, 0), min(c1, nc), min(r1, nr)
        prof, _ = rasterizza(q, f[davanti], a0 + c0 * px, b0 + r0 * px, r1 - r0, c1 - c0, px, indici=False)
        prof = prof.reshape(r1 - r0, c1 - c0)
        mappe.append((r0, c0, prof))
        if p.parte not in TRASPARENTI:
            zona = fondo[r0:r1, c0:c1]
            np.minimum(zona, prof, out=zona)
    for t in fuori.values():  # la faccia tagliata copre tutto ciò che le sta dietro
        for g in getattr(t.tagliato, "geoms", [t.tagliato]):
            if g.is_empty:
                continue
            x0, y0, x1, y1 = g.bounds
            c0, r0 = max(int((x0 - a0) / px) - 1, 0), max(int((y0 - b0) / px) - 1, 0)
            c1, r1 = min(int((x1 - a0) / px) + 2, nc), min(int((y1 - b0) / px) + 2, nr)
            aa, bb = np.meshgrid(a0 + (np.arange(c0, c1) + 0.5) * px, b0 + (np.arange(r0, r1) + 0.5) * px)
            fondo[r0:r1, c0:c1][shapely.contains_xy(g, aa, bb)] = -1.0
    largo = maximum_filter(fondo, 3)  # vicino a un bordo basta che il corpo si veda da un lato

    # Sagoma intera e sagoma in vista di ogni corpo: i pezzi che si coprono fra loro non lo rendono «nascosto».
    quanto = {n: [0, 0] for n in fuori}
    sagoma, in_luce, di_chi = np.zeros((nr, nc), bool), np.zeros((nr, nc), bool), None

    def chiudi():
        if di_chi is not None:
            quanto[di_chi][0] += int(in_luce.sum())
            quanto[di_chi][1] += int(sagoma.sum())
            in_luce[:], sagoma[:] = False, False

    grezzi = {n: [] for n in fuori}
    for (nome, p, q, f, davanti, linee), (r0, c0, prof) in zip(lavoro, mappe):
        zona = fondo[r0 : r0 + prof.shape[0], c0 : c0 + prof.shape[1]]
        pieno = np.isfinite(prof)
        visto = pieno & (prof <= zona + 0.0015)
        if nome != di_chi:
            chiudi()
            di_chi = nome
        sagoma[r0 : r0 + prof.shape[0], c0 : c0 + prof.shape[1]] |= pieno
        in_luce[r0 : r0 + prof.shape[0], c0 : c0 + prof.shape[1]] |= visto
        if visto.any():
            rr, cc = np.nonzero(visto)
            l = (a0 + (c0 + cc.min()) * px, b0 + (r0 + rr.min()) * px, a0 + (c0 + cc.max() + 1) * px, b0 + (r0 + rr.max() + 1) * px)
            t = fuori[nome]
            t.limiti = l if t.limiti is None else (min(t.limiti[0], l[0]), min(t.limiti[1], l[1]), max(t.limiti[2], l[2]), max(t.limiti[3], l[3]))
        vicino = maximum_filter(visto.astype(np.uint8), 3).astype(bool)

        def in_vista(x):
            i = np.floor((x[:, 1] - b0) / px).astype(int) - r0
            j = np.floor((x[:, 0] - a0) / px).astype(int) - c0
            ok = (i >= 0) & (j >= 0) & (i < vicino.shape[0]) & (j < vicino.shape[1])
            esito = np.zeros(len(x), bool)
            esito[ok] = vicino[i[ok], j[ok]]
            return esito

        def spigolo_in_vista(x):
            i = np.floor((x[:, 1] - b0) / px).astype(int).clip(0, nr - 1)
            j = np.floor((x[:, 0] - a0) / px).astype(int).clip(0, nc - 1)
            return x[:, 2] <= largo[i, j] + 0.0025

        for anello in _contorni(q, f[davanti]):
            grezzi[nome] += [(0, p.parte, x) for x in _visibili(anello, True, in_vista, px)]
        if spigoli:
            for l in linee:
                chiusa = len(l) > 3 and np.linalg.norm(l[0] - l[-1]) < 1e-6
                grezzi[nome] += [(1, p.parte, x) for x in _visibili(l[:-1] if chiusa else l, chiusa, spigolo_in_vista, px)]
            for l in _pieghe(q, f, davanti, p.piega):
                chiusa = len(l) > 3 and np.linalg.norm(l[0] - l[-1]) < 1e-6
                grezzi[nome] += [(2, p.parte, x) for x in _visibili(l[:-1] if chiusa else l, chiusa, spigolo_in_vista, px)]

    chiudi()
    for nome, tutti in grezzi.items():
        t = fuori[nome]
        t.visibile = quanto[nome][0] / max(quanto[nome][1], 1)
        for ordine, parte, (x, chiusa) in _senza_doppioni(tutti):
            c = compatta(x, chiusa, tol, "spigolo" if ordine else "profilo")
            if c is not None:
                (t.vetri if parte in TRASPARENTI else t.spigoli if ordine else t.profili).append(c)
    return fuori


# --- Taglio con il piano della vista ------------------------------------------------------------


def _oltre(q, f):
    """La parte di reticolo oltre il piano (profondità positiva)."""
    d = q[:, 2]
    dentro = d[f] >= 0
    quanti = dentro.sum(1)
    interi = f[quanti == 3]
    v, nuovi, tot = [q], [interi], len(q)
    for n in (1, 2):
        g, m = f[quanti == n], dentro[quanti == n]
        if not len(g):
            continue
        solo = (m if n == 1 else ~m).argmax(1)  # il vertice diverso dagli altri due
        i = np.arange(len(g))
        a, b, c = g[i, solo], g[i, (solo + 1) % 3], g[i, (solo + 2) % 3]
        t1, t2 = d[a] / (d[a] - d[b]), d[a] / (d[a] - d[c])
        p1, p2 = q[a] + (q[b] - q[a]) * t1[:, None], q[a] + (q[c] - q[a]) * t2[:, None]
        k1, k2 = tot + i, tot + len(g) + i
        v += [p1, p2]
        tot += 2 * len(g)
        nuovi += [np.c_[a, k1, k2]] if n == 1 else [np.c_[k1, b, c], np.c_[k1, c, k2]]
    return np.vstack(v), np.vstack(nuovi).astype(int)


def _oltre_linea(l):
    """Tratti di una spezzata oltre il piano."""
    fuori, qui = [], []
    for a, b in zip(l, l[1:]):
        if a[2] >= 0 and not qui:
            qui = [a]
        if (a[2] >= 0) != (b[2] >= 0):
            x = a + (b - a) * a[2] / (a[2] - b[2])
            if a[2] >= 0:
                fuori.append(np.array([*qui, x]))
                qui = []
            else:
                qui = [x, b]
        elif b[2] >= 0:
            qui.append(b)
    if len(qui) > 1:
        fuori.append(np.array(qui))
    return fuori


def _fetta(q, f) -> Polygon:
    """Area in cui il piano attraversa un corpo chiuso."""
    d = q[:, 2] + 3.1e-7  # mai esattamente su un vertice
    s = d[f] > 0
    k = s.any(1) & ~s.all(1)
    g, m = f[k], s[k]
    if not len(g):
        return Polygon()
    solo = np.where(m.sum(1) == 1, m.argmax(1), (~m).argmax(1))
    i = np.arange(len(g))
    a, b, c = g[i, solo], g[i, (solo + 1) % 3], g[i, (solo + 2) % 3]
    p1 = q[a] + (q[b] - q[a]) * (d[a] / (d[a] - d[b]))[:, None]
    p2 = q[a] + (q[c] - q[a]) * (d[a] / (d[a] - d[c]))[:, None]
    seg = np.stack([p1[:, :2], p2[:, :2]], 1).round(6)
    seg = seg[np.abs(seg[:, 0] - seg[:, 1]).max(1) > 0]
    if len(seg) < 3:
        return Polygon()
    anelli = shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.linestrings(seg))))
    poli = []
    for x in anelli:
        c = np.asarray(x.coords)
        if len(c) >= 4 and (x.is_closed or np.hypot(*(c[0] - c[-1])) < 0.002):
            poli.append(Polygon(c).buffer(0))
    esito = Polygon()
    for g in sorted(poli, key=lambda x: -x.area):
        esito = esito.symmetric_difference(g)
    return esito


# --- Linee --------------------------------------------------------------------------------------


def _contorni(q, f):
    """Anelli che racchiudono l'ombra del pezzo, fori compresi."""
    t = q[f][:, :, :2]
    x, y = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    area = np.abs(x[:, 0] * y[:, 1] - x[:, 1] * y[:, 0])
    t = t[area > 1e-11]
    if not len(t):
        return
    ombra = shapely.union_all(shapely.polygons(t.round(7)))
    ombra = ombra.buffer(3e-5, join_style="mitre").buffer(-3e-5, join_style="mitre")
    for g in getattr(ombra, "geoms", [ombra]):
        if g.geom_type != "Polygon" or g.is_empty:
            continue
        for x in (g.exterior, *g.interiors):
            if x is g.exterior or Polygon(x).area > 4e-6:
                yield np.asarray(shapely.remove_repeated_points(x, 1e-5).coords)[:-1]


def _pieghe(q, f, davanti, piega):
    """Spigoli vivi del pezzo che guardano verso l'osservatore, uniti in spezzate."""
    usati, inv = np.unique(f, return_inverse=True)
    v, f = q[usati], inv.reshape(f.shape)
    *_, vivi = separa(v, f, piega)
    if not len(vivi):
        return
    m = len(v)
    lati = np.sort(np.vstack([f[davanti][:, [0, 1]], f[davanti][:, [1, 2]], f[davanti][:, [2, 0]]]), axis=1)
    buoni = np.unique(lati[:, 0] * m + lati[:, 1])
    vivi = np.unique(np.sort(vivi, axis=1), axis=0)
    vivi = vivi[np.isin(vivi[:, 0] * m + vivi[:, 1], buoni)]
    seg = v[vivi]
    seg = seg[np.hypot(*(seg[:, 0, :2] - seg[:, 1, :2]).T) > 2e-4]
    if len(seg):
        for x in shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.linestrings(seg.round(7))))):
            yield shapely.get_coordinates(x, include_z=True)


def _visibili(p, chiusa, prova, px):
    """[(spezzata, chiusa)] dei soli tratti in vista. I vertici originali restano dove sono."""
    q = np.vstack([p, p[:1]]) if chiusa else p
    lung = np.hypot(*np.diff(q[:, :2], axis=0).T)
    if lung.sum() < 0.002:
        return
    n = np.maximum((lung / (1.5 * px)).astype(int), 1)
    seg = np.repeat(np.arange(len(n)), n)
    t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / n[seg]
    x = np.vstack([q[seg] + (q[seg + 1] - q[seg]) * t[:, None], q[-1:]])
    vero = np.r_[t == 0, True]
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(x[:, :2], axis=0).T))]
    ok = prova(x)
    if chiusa:
        ok[-1] = ok[0]
    # Interruzioni e frammenti di pochi pixel sono incertezze della griglia.
    ok = _pulisci(ok, s, True, 3.5 * px)
    ok = _pulisci(ok, s, False, max(4 * px, 0.005))
    if ok.all():
        yield (x[vero][:-1] if chiusa else x[vero]), chiusa
        return
    if not ok.any():
        return
    if chiusa:  # si riparte da un punto nascosto
        k = int((~ok[:-1]).argmax())
        x, vero, ok = (np.concatenate([y[k:-1], y[:k], y[k : k + 1]]) for y in (x, vero, ok))
    cambi = np.flatnonzero(np.diff(np.r_[0, ok.astype(int), 0]))
    for i, j in cambi.reshape(-1, 2):
        tieni = vero[i:j].copy()
        tieni[[0, -1]] = True
        if j - i > 1:
            yield x[i:j][tieni], False


def _pulisci(ok, s, valore, corto):
    """Toglie i tratti più corti di `corto` che valgono `not valore` se sono in mezzo a tratti `valore`."""
    ok = ok.copy()
    cambi = np.flatnonzero(np.diff(ok.astype(int))) + 1
    confini = np.r_[0, cambi, len(ok)]
    for i, j in zip(confini, confini[1:]):
        if ok[i] != valore and (i > 0 or not valore) and (j < len(ok) or not valore) and s[min(j, len(s) - 1)] - s[max(i - 1, 0)] < corto:
            ok[i:j] = valore
    return ok


def _senza_doppioni(tutti):
    """Prima i contorni, poi gli spigoli segnati, poi le pieghe: dove due linee coincidono ne resta una."""
    gia, fuori = [], []
    for ordine, parte, (x, chiusa) in sorted(tutti, key=lambda y: y[0]):
        q = np.vstack([x, x[:1]]) if chiusa else x
        fitti, vero = _infittisci(q[:, :2], 0.0015)
        lim = np.r_[fitti.min(0) - 0.003, fitti.max(0) + 0.003]
        vicini = [y for l, y in gia if l[0] < lim[2] and l[2] > lim[0] and l[1] < lim[3] and l[3] > lim[1]]
        if vicini:
            d, _ = cKDTree(np.vstack(vicini)).query(fitti, distance_upper_bound=0.0026 if ordine else 0.0009)
            nuovo = ~np.isfinite(d)
        else:
            nuovo = np.ones(len(fitti), bool)
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(fitti, axis=0).T))]
        nuovo = _pulisci(nuovo, s, True, 0.006)
        nuovo = _pulisci(nuovo, s, False, 0.006)
        if nuovo.all():
            fuori.append((ordine, parte, (x[:, :2], chiusa)))
        elif nuovo.any():
            if chiusa:
                k = int((~nuovo[:-1]).argmax())
                fitti, vero, nuovo = (np.concatenate([y[k:-1], y[:k], y[k : k + 1]]) for y in (fitti, vero, nuovo))
            for i, j in np.flatnonzero(np.diff(np.r_[0, nuovo.astype(int), 0])).reshape(-1, 2):
                i, j = max(i - 1, 0), min(j + 1, len(fitti))
                tieni = vero[i:j].copy()
                tieni[[0, -1]] = True
                fuori.append((ordine, parte, (fitti[i:j][tieni], False)))
        gia.append((lim, fitti))
    return fuori


def _infittisci(q, passo):
    lung = np.hypot(*np.diff(q, axis=0).T)
    n = np.maximum(np.ceil(lung / passo).astype(int), 1)
    seg = np.repeat(np.arange(len(n)), n)
    t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / n[seg]
    return np.vstack([q[seg] + (q[seg + 1] - q[seg]) * t[:, None], q[-1:]]), np.r_[t == 0, True]


# --- Da spezzate ad archi ----------------------------------------------------------------------


def _cerchio(a, b, c):
    """Centro e raggio per tre punti; None se allineati."""
    d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
    if abs(d) < 1e-14:
        return None
    a2, b2, c2 = a @ a, b @ b, c @ c
    o = np.array([a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1]), a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])]) / d
    return o, float(np.hypot(*(a - o)))


def compatta(p, chiusa=False, tol=0.0003, tipo="profilo") -> Curva | None:
    """Pochi segmenti e archi al posto di una spezzata di vertici esatti."""
    p = np.asarray(p, float)[:, :2]
    tieni = np.r_[True, np.hypot(*np.diff(p, axis=0).T) > 2e-5]
    p = p[tieni]
    if chiusa and len(p) > 1 and np.hypot(*(p[0] - p[-1])) < 2e-5:
        p = p[:-1]
    if len(p) < 2 or (chiusa and len(p) < 3):
        return None
    if chiusa:
        if len(p) >= 10:
            a, b, c = p[0], p[len(p) // 3], p[2 * len(p) // 3]
            k = _cerchio(a, b, c)
            # Gli angoli di un rettangolo stanno tutti su un cerchio: contano anche i lati, che devono essere corti.
            lato = np.hypot(*(np.roll(p, -1, 0) - p).T).max()
            if k and lato < 0.7 * k[1] and np.abs(np.hypot(*(p - k[0]).T) - k[1]).max() < tol:
                (x, y), r = k
                return Curva(np.array([[x - r, y, 1.0], [x + r, y, 1.0]]), True, tipo)
        # Si parte dallo spigolo più vivo, così nessun arco lo scavalca.
        d = np.roll(p, -1, 0) - p
        prima = np.roll(d, 1, 0)
        giro = np.abs(np.arctan2(prima[:, 0] * d[:, 1] - prima[:, 1] * d[:, 0], (prima * d).sum(1)))
        p = np.roll(p, -int(giro.argmax()), axis=0)
        p = np.vstack([p, p[:1]])
    d = np.diff(p, axis=0)
    lung = np.hypot(*d.T)
    ang = np.arctan2(d[:-1, 0] * d[1:, 1] - d[:-1, 1] * d[1:, 0], (d[:-1] * d[1:]).sum(1))  # svolta in ogni vertice interno
    n = len(p)
    fuori, i = [], 0
    while i < n - 1:
        j_retta = _retta(p, i, n, min(tol, 1.5e-4))
        j_arco, k = _arco(p, i, n, ang, lung, tol)
        if j_arco > j_retta and j_arco - i >= 3:
            fuori.append([*p[i], k])
            i = j_arco
        else:
            fuori.append([*p[i], 0.0])
            i = j_retta
    if not chiusa:
        fuori.append([*p[-1], 0.0])
    v = np.array(fuori)
    if chiusa and len(v) < 2:
        return None
    return Curva(v, chiusa, tipo)


def _retta(p, i, n, tol):
    """Fin dove i punti da i restano su una retta."""
    j = i + 1
    while j + 1 < n:
        c = p[j + 1] - p[i]
        l = np.hypot(*c)
        x = p[i + 1 : j + 1] - p[i]
        if l < 1e-9 or np.abs(x[:, 0] * c[1] - x[:, 1] * c[0]).max() / l > tol or (x @ c).max() > l * l or (x @ c).min() < 0:
            break
        j += 1
    return j


def _arco(p, i, n, ang, lung, tol):
    """Fin dove i punti da i restano su un arco, e la sua curvatura (bulge)."""
    if i + 3 >= n or abs(ang[i]) < 1e-4:
        return i + 1, 0.0
    verso = np.sign(ang[i])
    meglio, k_meglio = i + 1, 0.0
    j, totale, errori = i + 2, abs(ang[i]), 0
    while j < n:
        if j > i + 2:
            svolta = ang[j - 2]
            # Uno spigolo o un cambio di verso chiudono l'arco.
            if svolta * verso < 1e-4 or abs(svolta) > np.radians(32):
                break
            totale += abs(svolta)
        if totale > np.radians(300):
            break
        if j >= i + 3:
            c = _cerchio(p[i], p[(i + j) // 2], p[j])
            if c is None or c[1] > 60:
                break
            r = np.hypot(*(p[i : j + 1] - c[0]).T)
            # I vertici stanno sull'arco e i lati sono corti: un lato lungo è dritto davvero.
            if np.abs(r - c[1]).max() < tol and lung[i:j].max() ** 2 / (8 * c[1]) < 0.0006 and lung[i:j].max() < 1.2 * c[1]:
                a = p[i] - c[0]
                b = p[j] - c[0]
                ap = np.arctan2(a[0] * b[1] - a[1] * b[0], a @ b) % (2 * np.pi)
                ap = ap if verso > 0 else ap - 2 * np.pi
                meglio, k_meglio, errori = j, float(np.tan(ap / 4)), 0
            else:
                errori += 1
                if errori > 3:
                    break
        j += 1
    return meglio, k_meglio
