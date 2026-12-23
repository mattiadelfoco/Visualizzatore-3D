"""Misure da ricontrollare con il metro laser e taratura dello scanner."""

from __future__ import annotations

from dataclasses import dataclass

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


def misure_di_verifica(r: Rilievo) -> list[Misura]:
    """Distanze libere da ostacoli, facili da rifare con un metro laser."""
    poli = Polygon(r.contorno)
    centro = r.stazioni[0][:2] if r.stazioni else poli.representative_point().coords[0]
    misure = []
    for asse, nome in ((0, "Larghezza"), (1, "Profondità")):
        corda = _corda_libera(r, poli, centro, asse)
        if corda:
            p0, p1, pareti, riferimento = corda
            misure.append(Misura("", f"{nome} da {pareti[0]} a {pareti[1]}, {riferimento}", float(np.hypot(*np.subtract(p1, p0))), p0, p1, True))
    if r.soffitto_rilevato:
        misure.append(Misura("", "Altezza pavimento-soffitto vicino allo scanner", r.altezza, passante=True))
    for w in r.pareti:
        if w.lunghezza >= 0.15:
            misure.append(Misura("", f"Parete {w.codice}, da spigolo a spigolo", w.lunghezza))
    for w in r.pareti:
        for a in w.aperture:
            misure.append(Misura("", f"{a.tipo.capitalize()} {a.codice}: larghezza", a.larghezza))
            misure.append(Misura("", f"{a.tipo.capitalize()} {a.codice}: altezza", a.altezza))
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


def correzione_da_laser(r: Rilievo, lette_mm: dict[str, float]) -> tuple[float, int]:
    """Quanto aggiungere a ogni distanza perché il rilievo coincida col laser.

    Nelle misure passanti lo scanner è fra le due superfici: un suo errore
    costante si somma da entrambi i lati, quindi vale metà della differenza.
    """
    scarti = [
        (lette_mm[m.codice] / 1000 - m.valore) / 2 for m in misure_di_verifica(r) if m.passante and lette_mm.get(m.codice)
    ]
    return (float(np.mean(scarti)), len(scarti)) if scarti else (0.0, 0)
