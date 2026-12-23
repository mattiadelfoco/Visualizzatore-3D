"""Linee vere di ogni disegno: pianta, sezioni e dettaglio dei singoli oggetti."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from shapely import contains_xy
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from .linee import Curva, Mappa, Vista, linee_vista, taglia
from .modello import Oggetto, Rilievo
from .superfici import Superficie

FILO = 0.009  # entro questa distanza da pareti e aperture la linea è già nel disegno


@dataclass
class LineeDisegno:
    vista: list[Curva] = field(default_factory=list)  # ciò che si vede oltre il taglio
    sezione: list[Curva] = field(default_factory=list)  # ciò che il piano di taglio attraversa
    sopra: list[Curva] = field(default_factory=list)  # solo pianta: ciò che sta sopra il taglio
    coperto: Polygon = field(default_factory=Polygon)  # zona in cui un oggetto nasconde la parete
    visibile: dict[int, float] = field(default_factory=dict)  # oggetto -> area in vista, m²
    limiti: dict[int, tuple] = field(default_factory=dict)  # oggetto -> a0, b0, a1, b1 visibili


def superficie_attiva(e) -> Superficie | None:
    """La superficie senza gli oggetti esclusi dall'utente."""
    sup = e.superficie
    if sup is None:
        return None
    via = [i for i, o in enumerate(e.rilievo.oggetti) if o.escluso]
    return sup.parte(~np.isin(sup.oggetto, via)) if via else sup


def linee_pianta(e, h: float) -> LineeDisegno:
    r: Rilievo = e.rilievo
    chiave = ("pianta", round(h, 4), _esclusi(r))
    if chiave in e.curve:
        return e.curve[chiave]
    fuori = LineeDisegno()
    sup = superficie_attiva(e)
    if sup is not None and len(sup.triangoli):
        c = np.array(r.contorno)
        limiti = (*(c.min(0) - 0.02), *(c.max(0) + 0.02))

        def salta(a, b):
            q = np.c_[a, b]
            via = np.zeros(len(q), bool)
            for w in r.pareti:
                x = q - w.a
                t = x @ w.direzione
                via |= (np.abs(x @ w.normale_interna) < FILO) & (t > -0.02) & (t < w.lunghezza + 0.02)
            return via

        giu = Vista((0, 0, h), (1, 0, 0), (0, 1, 0), (0, 0, -1))
        curve, m = linee_vista(sup, giu, limiti, e.visibilita, salta=salta)
        fuori.vista = [x for x in curve if not _a_filo(x, r)]
        fuori.sezione = [x for x in taglia(sup, giu) if not _a_filo(x, r)]
        _presenze(fuori, m)
        # Pensili, soffioni, travi: solo il contorno, e solo dove non c'è già altro disegnato.
        gia = [x.punti() for x in fuori.vista + fuori.sezione]
        albero = cKDTree(np.vstack(gia)) if gia else None

        def salta_sopra(a, b):
            via = salta(a, b)
            return via if albero is None else via | (albero.query(np.c_[a, b])[0] < 0.015)

        cima = Vista((0, 0, r.altezza), (1, 0, 0), (0, 1, 0), (0, 0, -1))
        curve, _ = linee_vista(sup, cima, limiti, e.visibilita, massima=r.altezza - h, salta=salta_sopra, spigoli=False)
        fuori.sopra = [x for x in curve if not _a_filo(x, r)]
    e.curve[chiave] = fuori
    return fuori


def linee_sezione(e, t) -> LineeDisegno:
    """t: piano di taglio verticale (vedi disegno.Taglio)."""
    r: Rilievo = e.rilievo
    chiave = ("sezione", t.nome, tuple(np.round(t.punto, 4)), _esclusi(r))
    if chiave in e.curve:
        return e.curve[chiave]
    fuori = LineeDisegno()
    sup = superficie_attiva(e)
    if sup is not None and len(sup.triangoli):
        ss, _ = t.proietta(r.contorno)
        limiti = (ss.min() - 0.02, 0.0, ss.max() + 0.02, r.altezza)
        spigoli, rett = [], []
        fondo = []
        for w in r.pareti:
            (sa, sb), (da, db) = t.proietta([w.a, w.b])
            if max(da, db) < 0:
                continue
            spigoli += [sa, sb]
            if w.normale_interna @ np.array(t.verso) < -0.05:
                fondo.append((min(sa, sb), max(sa, sb), min(da, db)))
                for x in w.aperture:
                    su = sorted(t.proietta([np.array(w.a) + w.direzione * u for u in (x.u0, x.u1)])[0])
                    rett.append((su[0], x.z0, su[1], x.z1))

        stanza = Polygon(r.contorno)
        lontano = t.destra * 100
        corda = stanza.intersection(LineString([np.array(t.punto) - lontano, np.array(t.punto) + lontano]))
        tratti = [sorted(t.proietta(g.coords)[0]) for g in getattr(corda, "geoms", [corda]) if g.geom_type == "LineString"]

        def salta(a, b):
            via = (b < FILO) | (b > r.altezza - FILO)
            via |= ~np.any([(a > x0 - 1e-3) & (a < x1 + 1e-3) for x0, x1 in tratti], axis=0)  # dietro il muro tagliato
            for s in spigoli:
                via |= np.abs(a - s) < FILO
            for x0, z0, x1, z1 in rett:
                dentro = (a > x0 - FILO) & (a < x1 + FILO) & (b > z0 - FILO) & (b < z1 + FILO)
                bordo = (np.abs(a - x0) < FILO) | (np.abs(a - x1) < FILO) | (np.abs(b - z0) < FILO) | (np.abs(b - z1) < FILO)
                via |= dentro & bordo
            return via

        verso = Vista((*t.punto, 0), (*t.destra, 0), (0, 0, 1), (*t.verso, 0))
        fuori.vista, m = linee_vista(sup, verso, limiti, e.visibilita, salta=salta)
        fuori.sezione = taglia(sup, verso)
        _presenze(fuori, m)
        # Copre la parete solo ciò che ne sporge davvero (non le cornici).
        a, _ = m.coordinate(0, np.arange(m.prof.shape[1]))
        dietro = np.full(len(a), np.inf)
        for x0, x1, d in fondo:
            k = (a >= x0) & (a <= x1)
            dietro[k] = np.minimum(dietro[k], d)
        fuori.coperto = _poligoni(np.isfinite(m.prof) & (m.prof < dietro[None] - 0.035), m)
    e.curve[chiave] = fuori
    return fuori


def viste_oggetto(e, i: int) -> dict[str, tuple[LineeDisegno, float]]:
    """Pianta, fronte e fianco di un oggetto, nel suo riferimento.

    a = lungo la parete (0 al centro), b = quota da terra oppure distanza dalla parete.
    Il numero è la quota misurata (non dedotta) dell'area in vista.
    """
    r: Rilievo = e.rilievo
    o = r.oggetti[i]
    chiave = ("oggetto", i, o.codice)
    if chiave in e.curve:
        return e.curve[chiave]
    sup = e.superficie.parte(e.superficie.oggetto == i)
    fuori: dict[str, tuple[LineeDisegno, float]] = {}
    if len(sup.triangoli) > 100:
        ex, n, base = riferimento(r, o)
        l, p = o.larghezza / 2 + 0.03, o.profondita + 0.03
        cima = o.z1 + 0.05
        sotto = max(o.z0 - 0.05, 0.0)
        d = np.array([-n[1], n[0]])  # la destra di chi guarda verso la parete
        filo = {"pianta": lambda a, b: b > -0.0 - FILO, "fronte": lambda a, b: b < FILO, "fianco": lambda a, b: (b < FILO) | (a < FILO)}
        if o.parete is None:
            filo["pianta"], filo["fianco"] = (lambda a, b: np.zeros(len(a), bool)), filo["fronte"]
        dritte = {
            "pianta": (Vista((*base, cima), (*d, 0), (*n * -1, 0), (0, 0, -1)), (-l, -p, l, 0.03)),
            "fronte": (Vista((*(base + n * (p + 0.2)), 0), (*d, 0), (0, 0, 1), (*-n, 0)), (-l, sotto, l, cima)),
        }
        fianchi = []
        for s in (1, -1):  # il fianco visto meglio
            v = Vista((*(base - d * s * (l + 0.2)), 0), (*n * s, 0), (0, 0, 1), (*d * s, 0))
            lim = (-0.03, sotto, p, cima) if s == 1 else (-p, sotto, 0.03, cima)
            fianchi.append((v, lim))
        for nome, (v, lim) in dritte.items():
            fuori[nome] = _vista_oggetto(sup, v, lim, e.visibilita, filo[nome])
        due = [_vista_oggetto(sup, v, lim, e.visibilita, filo["fianco"] if k == 0 else (lambda a, b: (b < FILO) | (a > -FILO))) for k, (v, lim) in enumerate(fianchi)]
        k = int(due[1][1] > due[0][1] * 1.15)
        fuori["fianco" if k == 0 else "fianco destro"] = due[k]
    e.curve[chiave] = fuori
    return fuori


def riferimento(r: Rilievo, o: Oggetto):
    """Direzione lungo la parete, normale verso la stanza e punto della parete al centro dell'oggetto."""
    w = next((w for w in r.pareti if w.codice == o.parete), None)
    if w is not None:
        ex, n = w.direzione, w.normale_interna
        return ex, n, np.array(w.a) + ex * ((np.array(o.centro) - w.a) @ ex)
    a = np.radians(o.rotazione)
    ex, n = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])
    return ex, n, np.array(o.centro) - n * o.profondita / 2


def _vista_oggetto(sup, v, lim, vis, salta):
    d = LineeDisegno()
    d.vista, m = linee_vista(sup, v, lim, vis, px=0.0015, salta=salta)
    pieni = np.isfinite(m.prof)
    return d, float((pieni & ~m.ded).sum()) * m.px**2


def _esclusi(r: Rilievo):
    return tuple(o.escluso for o in r.oggetti)


def _a_filo(c: Curva, r: Rilievo) -> bool:
    """Cornici e battiscopa: in pianta sono solo un raddoppio della parete."""
    if c.oggetto >= 0:
        return False
    p = c.punti()
    if contains_xy(Polygon(r.contorno), p[:, 0], p[:, 1]).mean() < 0.3:
        return True  # nel vano di porte e finestre, già disegnato con le sue misure
    return any(np.abs((p - w.a) @ w.normale_interna).max() < 0.03 for w in r.pareti)


def _presenze(d: LineeDisegno, m: Mappa) -> None:
    for i in np.unique(m.ogg):
        if i < 0:
            continue
        k = (m.ogg == i) & np.isfinite(m.prof)
        rr, cc = np.flatnonzero(k.any(1)), np.flatnonzero(k.any(0))
        if len(rr) == 0:
            continue
        a, b = m.coordinate(rr[[0, -1]], cc[[0, -1]])
        d.visibile[int(i)] = float(k.sum()) * m.px**2
        d.limiti[int(i)] = (float(a[0]), float(b[0]), float(a[1]), float(b[1]))


def _poligoni(maschera, m: Mappa) -> Polygon:
    from skimage.measure import find_contours

    pezzi = []
    for an in find_contours(np.pad(maschera.astype(float), 1), 0.5):
        if len(an) < 12:
            continue
        a, b = m.coordinate(an[:, 0] - 1, an[:, 1] - 1)
        g = Polygon(np.c_[a, b]).simplify(0.002).buffer(0)
        if g.area > 2e-4:
            pezzi.append(g)
    pezzi.sort(key=lambda g: -g.area)
    fuori = Polygon()
    for g in pezzi:  # un contorno dentro un altro è un foro
        fuori = fuori.symmetric_difference(g)
    return unary_union(fuori).buffer(0)
