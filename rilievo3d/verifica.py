"""Misure da ricontrollare con il metro laser e taratura dello scanner."""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np
from shapely.geometry import LineString, Polygon

from .modello import Rilievo


@dataclass
class Misura:
    codice: str
    descrizione: str
    valore: float  # metri
    p0: tuple[float, float] | None = None
    p1: tuple[float, float] | None = None
    passante: bool = False  # da superficie a superficie, ai due lati dello scanner
    genere: str = ""  # corda | altezza | parete | larghezza | altezza_vano
    pareti: tuple[str, ...] = ()  # pareti (o apertura) a cui si riferisce


def misure_di_verifica(r: Rilievo) -> list[Misura]:
    """Distanze libere da ostacoli, facili da rifare con un metro laser."""
    poli = Polygon(r.contorno)
    centro = r.stazioni[0][:2] if r.stazioni else poli.representative_point().coords[0]
    misure = []
    for asse, nome in ((0, "Larghezza"), (1, "Profondità")):
        corda = _corda_libera(r, poli, centro, asse)
        if corda:
            p0, p1, pareti, riferimento = corda
            misure.append(Misura("", f"{nome} da {pareti[0]} a {pareti[1]}, {riferimento}", float(np.hypot(*np.subtract(p1, p0))), p0, p1, True, "corda", tuple(pareti)))
    if r.soffitto_rilevato:
        misure.append(Misura("", "Altezza pavimento-soffitto vicino allo scanner", r.altezza, passante=True, genere="altezza"))
    for w in r.pareti:
        if w.lunghezza >= 0.15:
            misure.append(Misura("", f"Parete {w.codice}, da spigolo a spigolo", w.lunghezza, genere="parete", pareti=(w.codice,)))
    for w in r.pareti:
        for a in w.aperture:
            misure.append(Misura("", f"{a.tipo.capitalize()} {a.codice}: larghezza", a.larghezza, genere="larghezza", pareti=(a.codice,)))
            misure.append(Misura("", f"{a.tipo.capitalize()} {a.codice}: altezza", a.altezza, genere="altezza_vano", pareti=(a.codice,)))
    for i, m in enumerate(misure, 1):
        m.codice = f"M{i}"
    return misure


def _corda_libera(r: Rilievo, poli: Polygon, centro, asse):
    """Segmento parete-parete vicino allo scanner, a circa 1,2 m da terra."""
    ingombri = [Polygon(p.contorno).buffer(0.03) for o in r.oggetti if not o.escluso for p in o.prismi if p.z0 < 1.3 and p.z1 > 1.1]
    altro = 1 - asse
    lo, hi = poli.bounds[altro], poli.bounds[altro + 2]
    prove = np.arange(lo + 0.08, hi - 0.05, 0.05)
    for c in prove[np.argsort(np.abs(prove - centro[altro]))]:
        a, b = [0.0, 0.0], [0.0, 0.0]
        a[altro] = b[altro] = float(c)
        a[asse], b[asse] = poli.bounds[asse] - 1, poli.bounds[asse + 2] + 1
        taglio = poli.intersection(LineString([a, b]))
        parti = [g for g in getattr(taglio, "geoms", [taglio]) if g.length > 0.5]
        if len(parti) != 1 or any(parti[0].intersects(i) for i in ingombri):
            continue
        p0, p1 = sorted((parti[0].coords[0], parti[0].coords[-1]), key=lambda p: p[asse])
        estremi = [_parete_in(r, p) for p in (p0, p1)]
        if None in estremi or any(_su_apertura(w, p) for w, p in zip(estremi, (p0, p1))):
            continue
        # Distanza dal muro laterale più vicino, per ritrovare il punto.
        base = min(r.pareti, key=lambda w: abs((np.subtract(p0, w.a)) @ w.normale_interna) if abs(w.direzione[asse]) > 0.99 else np.inf)
        d = abs(float(np.subtract(p0, base.a) @ base.normale_interna))
        return p0, p1, [w.codice for w in estremi], f"a {d * 1000:.0f} mm da {base.codice} e 1200 mm da terra"
    return None


def _parete_in(r, p):
    for w in r.pareti:
        q = np.subtract(p, w.a)
        if abs(q @ w.normale_interna) < 1e-3 and -1e-3 < q @ w.direzione < w.lunghezza + 1e-3:
            return w
    return None


def _su_apertura(w, p):
    u = float(np.subtract(p, w.a) @ w.direzione)
    return u < 0.05 or u > w.lunghezza - 0.05 or any(a.u0 - 0.05 < u < a.u1 + 0.05 and a.z0 < 1.3 and a.z1 > 1.1 for a in w.aperture)


# --- Aggancio alle letture del metro laser --------------------------------------------------------

LASER = 0.0010  # precisione di un metro laser comune, metri
SCANNER = 0.0060  # errore di distanza che può restare comune a tutta la stanza
MURO = 0.0030  # errore di posizione del singolo piano, oltre a quello comune


@dataclass
class Aggancio:
    rilievo: Rilievo
    comune: float  # quanto lo scanner leggeva in meno su ogni distanza, metri
    scarti: dict[str, float]  # misura -> differenza rimasta fra disegno e laser, metri
    sospette: list[str]  # letture che non vanno d'accordo con le altre
    incertezza: dict[str, float]  # misura -> scarto tipico atteso, metri


def _linee(r: Rilievo):
    return np.array([w.normale_interna for w in r.pareti]), np.array([w.normale_interna @ w.a for w in r.pareti])


def _spigoli(n, c):
    """Incroci fra ogni parete e la precedente."""
    fuori = []
    for i in range(len(n)):
        m = np.array([n[i - 1], n[i]])
        fuori.append(np.linalg.solve(m, [c[i - 1], c[i]]) if abs(np.linalg.det(m)) > 1e-3 else None)
    return fuori


def _applica(r: Rilievo, s, quota) -> Rilievo:
    """Il rilievo con ogni parete spostata in fuori di s; ciò che è appoggiato a una parete la segue."""
    n, c = _linee(r)
    angoli = _spigoli(n, c - s)
    for i, a in enumerate(angoli):
        if a is None:  # pareti in continuità: lo spigolo si sposta con la parete
            angoli[i] = np.array(r.pareti[i].a) - n[i] * s[i]
    pareti, sposta = [], {}
    for i, w in enumerate(r.pareti):
        a, b = angoli[i], angoli[(i + 1) % len(angoli)]
        du = float((np.array(w.a) - a) @ w.direzione)
        aperture = [replace(q, u0=q.u0 + du, u1=q.u1 + du) for q in w.aperture]
        pareti.append(replace(w, a=tuple(map(float, a)), b=tuple(map(float, b)), aperture=aperture))
        sposta[w.codice] = -n[i] * s[i]
    fermo = np.zeros(2)

    def di(codice):
        return sposta.get(codice, fermo)

    def alto(z):  # ciò che tocca il soffitto lo segue
        return z + quota if abs(z - r.altezza) < 0.03 else z

    oggetti = [
        replace(o, centro=tuple(np.add(o.centro, di(o.parete))), z1=alto(o.z1),
                prismi=[replace(p, contorno=[tuple(np.add(q, di(o.parete))) for q in p.contorno], z1=alto(p.z1),
                                cerchio=None if p.cerchio is None else (*np.add(p.cerchio[:2], di(o.parete)), p.cerchio[2]),
                                fori=[[tuple(np.add(q, di(o.parete))) for q in f] for f in p.fori]) for p in o.prismi])
        for o in r.oggetti
    ]  # fmt: skip
    elementi = [replace(x, x=float(x.x + di(x.parete)[0]), y=float(x.y + di(x.parete)[1]), z1=alto(x.z1)) for x in r.elementi]
    contorno = [w.a for w in pareti]
    poli = Polygon(contorno)
    return replace(r, contorno=contorno, altezza=r.altezza + quota, pareti=pareti, oggetti=oggetti, elementi=elementi, area=float(poli.area), perimetro=float(poli.length))


def aggancia(r: Rilievo, lette_mm: dict[str, float]) -> Aggancio:
    """Corregge la stanza perché le quote coincidano con le letture del metro laser.

    Ogni lettura migliora anche le misure non rilette: dice di quanto sbaglia lo scanner su tutte
    le distanze. Una lettura che contraddice le altre (metro storto, battiscopa) pesa poco ed è segnalata.
    """
    quali = [m for m in misure_di_verifica(r) if lette_mm.get(m.codice)]
    nw = len(r.pareti)
    if not quali:
        return Aggancio(r, 0.0, {}, [], {})
    n, c = _linee(r)
    ordine = {w.codice: i for i, w in enumerate(r.pareti)}

    def valori(x, elenco):
        s, quota = x[0] + x[1 : nw + 1], 2 * x[0] + x[nw + 1]
        angoli = _spigoli(n, c - s)
        fuori = []
        for m in elenco:
            if m.genere == "altezza":
                fuori.append(m.valore + quota)
            elif m.genere == "corda":
                fuori.append(m.valore + sum(s[ordine[k]] * abs(float(n[ordine[k]] @ np.subtract(m.p1, m.p0))) / m.valore for k in m.pareti))
            elif m.genere == "parete":
                i = ordine[m.pareti[0]]
                a, b = angoli[i], angoli[(i + 1) % nw]
                w = r.pareti[i]
                a = np.array(w.a) if a is None else a
                b = np.array(w.b) if b is None else b
                fuori.append(float((b - a) @ w.direzione))
            else:
                fuori.append(m.valore)
        return np.array(fuori)

    stanza = [m for m in quali if m.genere in ("altezza", "corda", "parete")]
    x = np.zeros(nw + 2)
    largo = np.r_[SCANNER, np.full(nw + 1, MURO)]
    lette = np.array([lette_mm[m.codice] / 1000 for m in stanza])
    pesi = np.ones(len(stanza))

    def derivate(x, elenco):
        return np.array([(valori(x + d, elenco) - valori(x - d, elenco)) / 2e-4 for d in np.eye(len(x)) * 1e-4]).T

    h = np.diag(1 / largo**2)
    for _ in range(12 if stanza else 0):
        j = derivate(x, stanza)
        f = lette - valori(x, stanza)
        pesi = 1 / (1 + (f / (4 * LASER)) ** 2)  # una lettura sbagliata non deve trascinare le altre
        h = j.T @ (j * pesi[:, None]) / LASER**2 + np.diag(1 / largo**2)
        x = x + np.linalg.solve(h, j.T @ (pesi * f) / LASER**2 - x / largo**2)
    s, quota = x[0] + x[1 : nw + 1], 2 * x[0] + x[nw + 1]
    nuovo = _applica(r, s, quota)
    for m in quali:  # porte, finestre: valgono così come sono state lette, attorno al loro centro
        if m.genere in ("larghezza", "altezza_vano"):
            ap = next(a for w in nuovo.pareti for a in w.aperture if a.codice == m.pareti[0])
            v = lette_mm[m.codice] / 1000
            if m.genere == "larghezza":
                k = (ap.u0 + ap.u1) / 2
                ap.u0, ap.u1 = k - v / 2, k + v / 2
            else:
                ap.z1 = ap.z0 + v
            for e in nuovo.elementi:
                if e.origine == ap.codice:
                    if m.genere == "larghezza":
                        e.l = v
                    else:
                        e.z1 = e.z0 + v
    finali = dict(zip([m.codice for m in stanza], valori(x, stanza)))
    scarti = {m.codice: float(finali.get(m.codice, lette_mm[m.codice] / 1000) - lette_mm[m.codice] / 1000) for m in quali}
    sospette = [m.codice for m in quali if abs(scarti[m.codice]) > 4 * LASER]
    tutte = [m for m in misure_di_verifica(r) if m.genere in ("altezza", "corda", "parete")]
    j = derivate(x, tutte)
    sd = np.sqrt(np.maximum(np.einsum("ij,jk,ik->i", j, np.linalg.inv(h), j), 0))
    return Aggancio(nuovo, float(x[0]), scarti, sospette, {m.codice: float(a) for m, a in zip(tutte, sd)})
