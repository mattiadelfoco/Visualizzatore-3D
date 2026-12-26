"""Pianta, sezioni frontali, abaco degli elementi e tabelle. Unità dei disegni: millimetri."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import numpy as np
from ezdxf.enums import TextEntityAlignment as Al
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box
from shapely.ops import unary_union

from . import catalogo
from .foglio import Foglio, blocco, nuovo_documento, sposta_curva, svg  # noqa: F401
from .linee import Vista
from .modello import Elemento, Rilievo
from .proiezione import Corpo, Tratti, proietta
from .scena3d import MURO, guscio, pezzi_elemento, vani
from .verifica import misure_di_verifica
from .viste import linee_pianta, linee_sezione, viste_oggetto

QUALITA = 1.0  # suddivisione delle curve dei modelli nei disegni 2D


@dataclass
class OpzioniDisegno:
    quote_pianta: list[float] = field(default_factory=lambda: [1.10])  # altezze di taglio, metri
    sezione_x: float | None = None  # posizione del taglio delle sezioni C e D
    sezione_y: float | None = None  # posizione del taglio delle sezioni A e B
    spessore_muri: float = MURO  # lo scanner vede solo la faccia interna: è un valore indicativo
    titolo: str = "Rilievo"
    forme: str = "catalogo"  # oppure "rilievo": le linee della superficie misurata, solo con scanner precisi


@dataclass
class Taglio:
    """Sezione verticale: si guarda lungo `verso` dal piano per `punto`."""

    nome: str
    punto: tuple[float, float]
    verso: tuple[float, float]

    @property
    def destra(self) -> np.ndarray:
        return np.array([self.verso[1], -self.verso[0]], float)

    @property
    def vista(self) -> Vista:
        return Vista((*self.punto, 0), (*self.destra, 0), (0, 0, 1), (*self.verso, 0))

    def proietta(self, p) -> tuple[np.ndarray, np.ndarray]:
        q = np.atleast_2d(p) - self.punto
        return q @ self.destra, q @ np.array(self.verso, float)


def tagli(r: Rilievo, o: OpzioniDisegno) -> list[Taglio]:
    poli = Polygon(r.contorno)
    c = r.stazioni[0][:2] if r.stazioni else poli.representative_point().coords[0]
    x = c[0] if o.sezione_x is None else o.sezione_x
    y = c[1] if o.sezione_y is None else o.sezione_y
    x0, y0, x1, y1 = poli.bounds
    x, y = float(np.clip(x, x0 + 0.02, x1 - 0.02)), float(np.clip(y, y0 + 0.02, y1 - 0.02))
    return [Taglio("A", (x, y), (0, 1)), Taglio("B", (x, y), (0, -1)), Taglio("C", (x, y), (1, 0)), Taglio("D", (x, y), (-1, 0))]


# --- Dagli elementi alle linee --------------------------------------------------------------------


def _famiglia(x: Elemento) -> str:
    return "serramenti" if catalogo.modello(x.modello).ambiente == "serramenti" else "elementi"


def _nel_mondo(x: Elemento, muro) -> list:
    return [p.mosso((x.x, x.y, 0), x.rotazione) for p in pezzi_elemento(x, muro, QUALITA)]


def _usa_rilievo(e, o: OpzioniDisegno) -> bool:
    return o.forme == "rilievo" and e.superficie is not None


def _da_rilievo(e, lin, x: Elemento) -> Tratti | None:
    """Le linee misurate dell'oggetto da cui viene l'elemento."""
    i = next((k for k, y in enumerate(e.rilievo.oggetti) if y.codice == x.origine), None)
    if i is None:
        return None
    t = Tratti([c for c in lin.vista if c.oggetto == i and c.tipo != "spigolo"], [c for c in lin.vista if c.oggetto == i and c.tipo == "spigolo"])
    t.profili += [c for c in lin.sezione if c.oggetto == i]
    if i in lin.limiti:
        a, b, c, d = lin.limiti[i]
        t.limiti, t.visibile = (a, b, c, d), lin.visibile.get(i, 0) / max((c - a) * (d - b), 1e-6)
    return t


def _in_pianta(e, o: OpzioniDisegno, h: float) -> tuple[dict[str, Tratti], dict[str, Tratti]]:
    """(sotto il taglio, sopra il taglio)"""
    r = e.rilievo
    chiave = ("pianta2", round(h, 3), o.forme, round(o.spessore_muri, 3), _impronta(r))
    if chiave not in e.curve:
        sotto, sopra = [], []
        for x in r.visibili:
            if x.modello in ("porta", "vano"):
                continue
            (sopra if x.z0 >= h - 0.005 else sotto).append(Corpo(x.codice, _nel_mondo(x, o.spessore_muri)))
        giu = proietta(sotto, Vista((0, 0, h), (1, 0, 0), (0, 1, 0), (0, 0, -1)))
        su = proietta(sopra, Vista((0, 0, r.altezza + 1), (1, 0, 0), (0, 1, 0), (0, 0, -1)), spigoli=False)
        if _usa_rilievo(e, o):
            lin = linee_pianta(e, h)
            for x in r.visibili:
                if x.codice in giu and (t := _da_rilievo(e, lin, x)) is not None:
                    giu[x.codice] = t
        e.curve[chiave] = giu, su
    return e.curve[chiave]


def _in_sezione(e, o: OpzioniDisegno, t: Taglio) -> dict[str, Tratti]:
    r = e.rilievo
    chiave = ("sezione2", t.nome, tuple(np.round(t.punto, 4)), o.forme, round(o.spessore_muri, 3), _impronta(r))
    if chiave not in e.curve:
        corpi = [Corpo(x.codice, _nel_mondo(x, o.spessore_muri)) for x in r.visibili]
        for codice, base, pezzi in guscio(r, o.spessore_muri):
            if base is not None:
                corpi.append(Corpo("muro " + codice, [p.mosso((base.x, base.y, 0), base.rotazione) for p in pezzi]))
        fuori = proietta(corpi, t.vista, px=0.002)
        if _usa_rilievo(e, o):
            lin = linee_sezione(e, t)
            for x in r.visibili:
                if (s := _da_rilievo(e, lin, x)) is not None:
                    fuori[x.codice] = s
        e.curve[chiave] = fuori
    return e.curve[chiave]


def _impronta(r: Rilievo) -> int:
    """Cambia quando l'utente modifica un elemento: le linee vanno rifatte."""
    return hash(repr([(x.codice, x.modello, x.l, x.p, x.z0, x.z1, x.x, x.y, x.rotazione, x.opzioni, x.escluso) for x in r.elementi]) + repr(r.contorno) + repr(r.altezza))


def _disegna_tratti(f: Foglio, t: Tratti, tagliato="OGGETTI_SEZIONE", profilo="OGGETTI", spigolo="OGGETTI_SPIGOLI"):
    f.tagliato(t.tagliato, tagliato)
    if not t.vetro_tagliato.is_empty:
        f.geometria(t.vetro_tagliato, "SPECCHI_VETRI")
    for c in t.vetri:
        f.curva(c, "SPECCHI_VETRI")
    for c in t.profili:
        f.curva(c, profilo)
    for c in t.spigoli:
        f.curva(c, spigolo)


def _in_blocco(f: Foglio, x: Elemento, t: Tratti, vista: str, base, rotazione=0.0, **layer):
    """Un blocco per elemento, con il punto di inserimento sul muro: in CAD si seleziona e si sposta intero."""
    from shapely import affinity

    def porta(g):
        g = affinity.translate(g, -base[0], -base[1])
        return affinity.rotate(g, -rotazione, origin=(0, 0)) if rotazione else g

    g = blocco(f, f"{x.codice}_{x.modello}_{x.l * 1000:.0f}x{x.p * 1000:.0f}_{vista}", base, rotazione)
    giro = {k: [sposta_curva(c, base, rotazione) for c in getattr(t, k)] for k in ("profili", "spigoli", "vetri")}
    _disegna_tratti(g, Tratti(**giro, tagliato=porta(t.tagliato), vetro_tagliato=porta(t.vetro_tagliato)), **layer)
    for c in t.profili + t.spigoli + t.vetri:
        f.posti.disegnato(c.punti(0.012))


# --- Pianta ---------------------------------------------------------------------------------


def _muri_in_pianta(r: Rilievo, muro, h):
    """Area tagliata dei muri e, per ogni parete, i vani."""
    stanza = Polygon(r.contorno)
    pieno = stanza.buffer(muro, join_style="mitre").difference(stanza)
    buchi = []
    for w in r.pareti:
        a, d, n = np.array(w.a), w.direzione, -w.normale_interna
        for u0, u1, z0, z1, prof, ap in vani(r, w, muro):
            if z0 < h < z1:
                p = prof if ap.tipo == "nicchia" else muro + 0.02
                buchi.append(Polygon([a + d * u0 - n * 0.01, a + d * u1 - n * 0.01, a + d * u1 + n * p, a + d * u0 + n * p]))
            if ap.tipo == "nicchia" and prof > muro - 0.03:  # la nicchia ha comunque un fondo
                pieno = pieno.union(Polygon([a + d * (u0 - 0.05), a + d * (u1 + 0.05), a + d * (u1 + 0.05) + n * (prof + 0.05), a + d * (u0 - 0.05) + n * (prof + 0.05)]).difference(stanza))
    return pieno.difference(unary_union(buchi)) if buchi else pieno


def _porta_in_pianta(f: Foglio, x: Elemento, muro):
    """Telaio tagliato, anta aperta a 90° e verso di apertura."""
    t, spess = 0.030, 0.044
    l = x.l / 2
    g = blocco(f, f"{x.codice}_{x.modello}_{x.l * 1000:.0f}_PIANTA", (x.x, x.y), x.rotazione)
    for s in (-1, 1):
        g.poli([(s * l, 0), (s * (l - t), 0), (s * (l - t), -muro), (s * l, -muro)], "PORTE_FINESTRE")
        for y0, y1 in ((0.0, 0.012), (-muro - 0.012, -muro)):
            g.poli([(s * (l - 0.004), y0), (s * (l + 0.07), y0), (s * (l + 0.07), y1), (s * (l - 0.004), y1)], "PORTE_FINESTRE")
    g.linea((-l, 0), (l, 0), "MURI_PROIEZIONE")
    g.linea((-l, -muro), (l, -muro), "MURI_PROIEZIONE")
    if x.modello == "vano":
        return
    luce = x.l - 2 * t
    s = 1 if x.opzioni.get("mano", "destra") == "destra" else -1
    verso = 1 if x.p < 0.03 else -1  # l'anta a filo del muro interno apre verso la stanza
    y = 0.0 if verso > 0 else -muro
    c = (s * luce / 2, y)
    g.poli([c, (c[0] - s * spess, y), (c[0] - s * spess, y + verso * luce), (c[0], y + verso * luce)], "PORTE_FINESTRE")
    a0, a1 = sorted((90 * verso, 180 if s > 0 else 0)) if verso > 0 else sorted((-90, -180 if s > 0 else 0))
    g.arco(c, luce, a0, a1, "MURI_PROIEZIONE")
    q = x.nel_mondo(np.array([[c[0], y], [c[0], y + verso * luce], [c[0] - s * luce * 0.7, y + verso * luce * 0.7], [c[0] - s * luce, y]]))
    f.posti.disegnato(np.vstack([np.linspace(q[0], q[1], 30), np.linspace(q[1], q[2], 20), np.linspace(q[2], q[3], 20)]))


def disegna_pianta(f: Foglio, e, o: OpzioniDisegno, h: float, punti=None, titolo="PIANTA"):
    r = e.rilievo
    stanza = Polygon(r.contorno)
    s, muro = f.s, max(o.spessore_muri, 0.02)
    pieno = _muri_in_pianta(r, muro, h)
    f.campitura(pieno, "MURI_RIEMPIMENTO", "SOLID")
    f.geometria(pieno, "MURI")
    sotto, sopra = _in_pianta(e, o, h)
    for x in r.visibili:
        if x.modello in ("porta", "vano"):
            if x.z0 < h < x.z1:
                _porta_in_pianta(f, x, muro)
            continue
        if x.codice in sotto and not sotto[x.codice].vuoto:
            _in_blocco(f, x, sotto[x.codice], "PIANTA", (x.x, x.y), x.rotazione)
        elif x.codice in sopra and not sopra[x.codice].vuoto:
            _in_blocco(f, x, sopra[x.codice], "PIANTA", (x.x, x.y), x.rotazione, profilo="OGGETTI_SOPRA", spigolo="OGGETTI_SOPRA")
    for w in r.pareti:  # vani che il taglio non attraversa
        a, d, n = np.array(w.a), w.direzione, -w.normale_interna
        for u0, u1, z0, z1, prof, ap in vani(r, w, muro):
            if not z0 < h < z1:
                f.poli([a + d * u0, a + d * u1, a + d * u1 + n * min(prof, muro), a + d * u0 + n * min(prof, muro)], "OGGETTI_SOPRA")

    f.posti.disegnato(np.vstack([np.linspace(w.a, w.b, max(2, int(w.lunghezza / 0.03))) for w in r.pareti]))
    _quote_pareti(f, r, o, s, muro)
    _quote_sporgenze(f, r, stanza, s)
    for x, y, _ in r.stazioni[:1]:
        f.posti.occupa(x - 0.06, y - 0.06, x + 0.06, y + 0.06)
    for m, posto in zip((m for m in misure_di_verifica(r) if m.p0), (0.5, 0.5)):
        _linea_laser(f, m, posto)
    for x, y, _ in r.stazioni[:1]:
        f.cerchio((x, y), 0.03, "LINEE_SEZIONE")
        f.linea((x - 0.05, y), (x + 0.05, y), "LINEE_SEZIONE")
        f.linea((x, y - 0.05), (x, y + 0.05), "LINEE_SEZIONE")
    _codici_in_pianta(f, r, stanza)
    _segni_sezione(f, r, o, s)
    if punti is not None:
        _punti(f, punti[np.abs(punti[:, 2] - h) < 0.012][:, :2])
    x0, y0, x1, _ = stanza.bounds
    giu = y0 - muro - 13.5 * s
    f.testo(titolo, ((x0 + x1) / 2, giu), 2.0)
    f.testo(f"Taglio a {h * 1000:.0f} mm da terra", ((x0 + x1) / 2, giu - 2.4 * s), 1.0)


def _linea_laser(f: Foglio, m, posto):
    f.linea(m.p0, m.p1, "VERIFICA_LASER")
    a, b = np.array(m.p0), np.array(m.p1)
    d = b - a
    lung = np.hypot(*d)
    d /= lung
    n = np.array([-d[1], d[0]])
    testo = f"{m.codice} = {m.valore * 1000:.0f}"
    largo = 0.62 * 0.8 * f.s * len(testo)
    prove = []
    for t in np.linspace(0.12, 0.88, 20):
        for lato in (1, -1):
            q = a + d * lung * t + n * lato * 0.75 * f.s
            k = np.abs(d)
            lx, ly = (k[0] * largo + k[1] * f.s) / 2, (k[1] * largo + k[0] * f.s) / 2
            prove.append((f.posti.costo(q[0] - lx, q[1] - ly, q[0] + lx, q[1] + ly) + abs(t - posto), q, (q[0] - lx, q[1] - ly, q[0] + lx, q[1] + ly)))
    _, q, casella = min(prove, key=lambda x: x[0])
    f.testo(testo, q, 0.8, layer="VERIFICA_LASER", rot=90 if abs(d[1]) > abs(d[0]) else 0)
    f.posti.occupa(*casella)
    f.posti.disegnato(np.linspace(a, b, int(lung / 0.05) + 2))


def _lungo_parete(r: Rilievo, w) -> list[tuple[float, float, Elemento]]:
    """Elementi appoggiati alla parete, con inizio e fine lungo di essa."""
    fuori = []
    for x in r.visibili:
        if x.parete == w.codice and _famiglia(x) == "elementi" and x.modello not in ("specchio", "placca"):
            u = float((np.array([x.x, x.y]) - w.a) @ w.direzione)
            fuori.append((max(u - x.l / 2, 0.0), min(u + x.l / 2, w.lunghezza), x))
    return sorted(fuori, key=lambda y: y[0])


def _tacche(coppie, lung, minimo=0.006) -> list[float]:
    t = sorted({0.0, lung, *(v for a, b in coppie for v in (a, b))})
    fuori = [t[0]]
    for v in t[1:-1]:
        if v - fuori[-1] > minimo and lung - v > minimo:
            fuori.append(v)
    return [*fuori, lung]


def _quote_pareti(f: Foglio, r: Rilievo, o: OpzioniDisegno, s, muro):
    for w in r.pareti:
        a, d, fuori = np.array(w.a), w.direzione, -w.normale_interna

        def punto(u):
            return a + d * u + fuori * muro

        dist = 1.9 * s
        vani_ = [(u0, u1) for u0, u1, *_ in vani(r, w, muro)]
        if vani_:
            f.catena(_tacche(vani_, w.lunghezza), punto, -dist, "QUOTE")
            dist += 2.3 * s
        pezzi = _lungo_parete(r, w)
        if pezzi:
            f.catena(_tacche([(u0, u1) for u0, u1, _ in pezzi], w.lunghezza), punto, -dist, "QUOTE_OGGETTI")
            dist += 2.3 * s
        if vani_ or pezzi or w.lunghezza > 0.8:
            f.quota(punto(0), punto(w.lunghezza), -dist)
        else:  # i lati corti di una rientranza si pesterebbero: si cerca un posto libero, anche all'interno
            f.quota_dove_c_e_posto(a, a + d * w.lunghezza, [-dist - muro, 1.1 * s, 2.2 * s, 3.3 * s, -dist - muro - 2.3 * s], "QUOTE")
        if w.lunghezza > 0.5:
            ang = np.degrees(np.arctan2(d[1], d[0]))
            f.testo(w.codice, a + d * w.lunghezza / 2 + fuori * muro / 2, 0.75, rot=(ang + 90) % 180 - 90)


def _quote_sporgenze(f: Foglio, r: Rilievo, stanza, s):
    """Quanto ogni elemento sporge dal muro, accanto all'elemento."""
    for x in r.visibili:
        if _famiglia(x) != "elementi" or x.p < 0.05 or x.modello in ("specchio", "placca", "box_doccia", "colonna_doccia"):
            continue
        lati = []
        for segno in (1, -1):
            # Il numero sta sempre a sinistra o sopra la sua linea: se lì c'è l'elemento, la linea si allontana di una riga.
            fuori = segno * np.array(x.base[0])
            verso = fuori[0] < 0 if abs(fuori[0]) > abs(fuori[1]) else fuori[1] > 0
            for k in (0.9, 1.9, 2.9) if verso else (1.7, 2.7, 3.7):
                q = x.nel_mondo(np.array([[segno * (x.l / 2 + k * s), 0.02], [segno * (x.l / 2 + k * s), x.p * 0.95]]))
                if all(stanza.contains(Point(p)) for p in q):
                    lati.append((segno, k))
        lati += [(1, -1.4), (-1, -1.4)]
        numero = f"{'~' if 'p' in x.stimate else ''}{x.p * 1000:.0f}"
        prove = []
        for i, (segno, k) in enumerate(lati):
            a, b = x.nel_mondo(np.array([[segno * x.l / 2, 0], [segno * x.l / 2, x.p]]))
            dist = -segno * k * s
            prove.append((f.posti.costo(*f._casella_quota(a, b, dist, numero)) + 1.0 * i + (0 if k > 0 else 6), i, a, b, dist))
        _, _, a, b, dist = min(prove, key=lambda y: y[:2])
        f.quota(a, b, dist, "QUOTE_OGGETTI", "p" in x.stimate)


def _codici_in_pianta(f: Foglio, r: Rilievo, stanza):
    c = np.array(stanza.centroid.coords[0])
    for x in r.visibili:
        if x.modello == "placca":
            continue
        if _famiglia(x) == "serramenti":
            fuori = -0.24
            posti = [x.nel_mondo(np.array([[k * x.l, y]]))[0] for y in (0.10, 0.16, fuori) for k in (0, 0.25, -0.25)]
        elif x.p < 0.06:
            posti = [x.nel_mondo(np.array([[kx * x.l, x.p + k * f.s]]))[0] for k in (1.0, 2.0, 3.0) for kx in (0, 0.25, -0.25, 0.45, -0.45)]
        else:
            posti = [x.nel_mondo(np.array([[kx * x.l, ky * x.p]]))[0] for ky in (0.5, 0.62, 0.35, 0.8, 0.2) for kx in (0, 0.2, -0.2, 0.36, -0.36)]
            posti += [x.nel_mondo(np.array([[kx * x.l, x.p + 1.2 * f.s]]))[0] for kx in (0, 0.3, -0.3)]
        f.codice(x.codice, posti or [c])


def _segni_sezione(f: Foglio, r: Rilievo, o: OpzioniDisegno, s):
    x0, y0, x1, y1 = Polygon(r.contorno).bounds
    m = 9.6 * s + o.spessore_muri
    for t in tagli(r, o):
        d, v = t.destra, np.array(t.verso, float)
        # Ogni coppia di sezioni condivide la linea: ciascuna usa un tratto di frecce.
        est = np.array([x0 - m, x1 + m]) if t.verso[0] == 0 else np.array([y0 - m, y1 + m])
        for q in est:
            c = np.array([q, t.punto[1]]) if t.verso[0] == 0 else np.array([t.punto[0], q])
            verso_dentro = np.sign(np.subtract(t.punto, c) @ d) * d
            f.linea(c, c + verso_dentro * 1.6 * s, "LINEE_SEZIONE")
            punta = c + v * 1.6 * s
            f.linea(c, punta, "LINEE_SEZIONE")
            f.poli([punta, punta - v * 0.7 * s + d * 0.3 * s, punta - v * 0.7 * s - d * 0.3 * s], "LINEE_SEZIONE")
            f.testo(t.nome, c + v * 2.5 * s, 1.2, layer="LINEE_SEZIONE")


def punti_utili(r: Rilievo, punti):
    """Punti nella stanza e nelle rientranze; fuori restano i riflessi degli specchi."""
    from shapely import contains_xy

    zona = [Polygon(r.contorno).buffer(0.02)]
    for w in r.pareti:
        for a in w.aperture:
            if a.tipo != "specchio":
                q0, q1 = (np.array(w.a) + w.direzione * u for u in (a.u0 - 0.02, a.u1 + 0.02))
                n = -w.normale_interna * ((a.profondita or 0.25) + 0.05)
                zona.append(Polygon([q0, q1, q1 + n, q0 + n]))
    return punti[contains_xy(unary_union(zona), punti[:, 0], punti[:, 1])]


def _punti(f: Foglio, q, massimo=1500):
    if len(q) == 0:
        return
    _, k = np.unique((q / 0.01).round().astype(int), axis=0, return_index=True)
    if len(k) > massimo:
        k = np.random.default_rng(0).choice(k, massimo, replace=False)
    for x in q[k]:
        f.msp.add_point(f.p(x), {"layer": "PUNTI_RILIEVO"})


# --- Sezioni frontali ----------------------------------------------------------------------


def _tratti_tagliati(r: Rilievo, t: Taglio):
    """Intervalli della linea di sezione dentro la stanza."""
    lontano = t.destra * 100
    taglio = Polygon(r.contorno).intersection(LineString([np.array(t.punto) - lontano, np.array(t.punto) + lontano]))
    return sorted(tuple(sorted(map(float, t.proietta(g.coords)[0]))) for g in getattr(taglio, "geoms", [taglio]) if g.geom_type == "LineString" and g.length > 0.01)


def _muri_in_sezione(r: Rilievo, t: Taglio, tratti, muro):
    """Muri, pavimento e soffitto tagliati."""
    h = r.altezza
    a, b = tratti[0][0], tratti[-1][1]
    pieno = box(a - muro, -muro, b + muro, h + muro)
    vuoti = [box(x0, 0, x1, h) for x0, x1 in tratti]
    for x0, x1 in tratti:
        for u, segno in ((x0, -1), (x1, 1)):
            p = np.array(t.punto) + t.destra * u
            for w in r.pareti:
                q = p - w.a
                if abs(q @ w.normale_interna) > 2e-3 or not -1e-3 < q @ w.direzione < w.lunghezza + 1e-3:
                    continue
                for u0, u1, z0, z1, prof, ap in vani(r, w, muro):
                    if u0 < q @ w.direzione < u1:
                        x = u + segno * (prof if ap.tipo == "nicchia" else muro + 0.02)
                        vuoti.append(box(min(u - segno * 0.01, x), max(z0, 0), max(u - segno * 0.01, x), z1))
    return pieno.difference(unary_union(vuoti))


def disegna_sezione(f: Foglio, e, o: OpzioniDisegno, t: Taglio, punti=None):
    """Sezione verticale con in vista ciò che sta oltre il piano di taglio."""
    r = e.rilievo
    s, h, muro = f.s, r.altezza, max(o.spessore_muri, 0.02)
    tratti = _tratti_tagliati(r, t)
    if not tratti:
        return
    linee = _in_sezione(e, o, t)
    a, b = tratti[0][0], tratti[-1][1]
    pieno = _muri_in_sezione(r, t, tratti, muro)
    f.campitura(pieno, "MURI_RIEMPIMENTO", "SOLID")
    f.geometria(pieno, "MURI")
    for w in r.pareti:
        x = linee.get("muro " + w.codice)
        if x is not None:
            for c in x.profili + x.spigoli:
                f.curva(c, "MURI_PROIEZIONE")
    visti = []
    for x in r.visibili:
        d = linee.get(x.codice)
        if d is None or d.vuoto:
            continue
        base = np.array([float(t.proietta([[x.x, x.y]])[0][0]), x.z0])
        serr = _famiglia(x) == "serramenti"
        _in_blocco(f, x, d, f"SEZIONE_{t.nome}", base, tagliato="PORTE_FINESTRE" if serr else "OGGETTI_SEZIONE", profilo="PORTE_FINESTRE" if serr else "OGGETTI")
        visti.append((x, d))
    _quote_sezione(f, r, t, visti, tratti, s, muro)
    if punti is not None:
        ss, dd = t.proietta(punti[:, :2])
        ok = np.abs(dd) < 0.012
        _punti(f, np.c_[ss[ok], punti[ok, 2]])
    f.testo(f"SEZIONE {t.nome}-{t.nome}", ((a + b) / 2, -muro - 9.6 * s), 2.0)


def _frontale(x: Elemento, t: Taglio) -> bool:
    """Si vede di fronte (e non di fianco)."""
    return abs(x.base[1] @ np.array(t.verso)) > 0.7


def _quote_sezione(f: Foglio, r: Rilievo, t: Taglio, visti, tratti, s, muro):
    h = r.altezza
    a, b = tratti[0][0], tratti[-1][1]
    f.quota((a - muro, 0), (a - muro, h), 2.0 * s)
    coppie = []
    for x, d in visti:
        if x.modello == "placca" or (x.p < 0.05 and not _frontale(x, t)):  # di taglio non c'è nulla da quotare
            continue
        su = t.proietta(x.nel_mondo(np.array([[-x.l / 2, 0], [x.l / 2, 0], [x.l / 2, x.p], [-x.l / 2, x.p]])))[0]
        x0, x1 = float(su.min()), float(su.max())
        serr = _famiglia(x) == "serramenti"
        di_taglio = not d.tagliato.is_empty
        if serr and not _frontale(x, t):
            continue
        if d.visibile < 0.45 and not di_taglio:
            continue
        intero = d.visibile > 0.8 or di_taglio
        layer = "QUOTE" if serr else "QUOTE_OGGETTI"
        if intero and x.modello not in ("specchio", "box_doccia", "colonna_doccia", "termoarredo", "mensola") and x.z0 < 1.0:
            coppie.append((x0, x1))
        elif x1 - x0 > 0.1 and intero:  # ciò che sta in alto ha la sua larghezza accanto
            f.quota_dove_c_e_posto((x0, x.z1), (x1, x.z1), [1.0 * s, 1.9 * s, -1.2 * s, x.z0 - x.z1 - 1.1 * s], layer, "l" in x.stimate)
        # Altezza dell'elemento e da terra: fuori dalla sagoma se c'è posto.
        alti = [(x.z0, x.z1)] if x.z1 - x.z0 > 0.03 else []
        if 0.02 < x.z0 < 1.7:
            alti.append((0.0, x.z0))
        lato = [("s", k) for k in (0.8, 1.7)] + [("d", k) for k in (0.8, 1.7)] + [("s", -1.5), ("d", -1.5), ("s", -3.0), ("d", -3.0), ("s", -4.5)]
        prove = []
        for i, (dove, k) in enumerate(lato):
            u = x0 - k * s if dove == "s" else x1 + k * s
            if u < a + 0.4 * s or u > b - 0.4 * s:
                continue
            costo = 1.2 * i
            for z0, z1 in alti:
                costo += f.posti.costo(*f._casella_quota((u, z0), (u, z1), 0.0, f"{(z1 - z0) * 1000:.0f}"))
                corto = z1 - z0 < 2.0 * s
                costo += 3 * corto * (k < 0)
            prove.append((costo, i, u))
        if prove:
            u = min(prove)[2]
            for z0, z1 in alti:
                f.quota((u, z0), (u, z1), 0.0, layer, "z0" in x.stimate)
        l = d.limiti or d.tagliato.bounds
        if di_taglio:
            k = d.tagliato.bounds
            l = min(l[0], k[0]), min(l[1], k[1]), max(l[2], k[2]), max(l[3], k[3])
        posti = [((l[0] + l[2]) / 2 + kx * (l[2] - l[0]), l[1] + kz * (l[3] - l[1])) for kz in (0.5, 0.65, 0.35, 0.8, 0.2) for kx in (0, 0.22, -0.22, 0.38, -0.38)]
        f.codice(x.codice, posti)
    dist = 1.9 * s
    if coppie:
        tacche = [a]
        for v in sorted(v for c in coppie for v in c if a + 0.006 < v < b - 0.006):
            if v - tacche[-1] > 0.006:
                tacche.append(v)
        f.catena([*tacche, b], lambda u: (u, -muro), -dist, "QUOTE_OGGETTI")
        dist += 2.4 * s
    f.quota((a, -muro), (b, -muro), -dist)
    for z in (0.0, h):  # quote altimetriche
        u = b + muro + 0.8 * s
        f.poli([(u, z), (u + 0.45 * s, z + 0.6 * s), (u - 0.45 * s, z + 0.6 * s)], "QUOTE")
        f.linea((b + muro, z), (u + 3.4 * s, z), "QUOTE")
        f.testo(f"{'±' if z == 0 else '+'}{z:.3f}".replace(".", ","), (u + 0.8 * s, z + 0.65 * s), 0.85, Al.MIDDLE_LEFT, "QUOTE")


# --- Abaco degli elementi ----------------------------------------------------------------------

_FRONTE = Vista((0, 5, 0), (-1, 0, 0), (0, 0, 1), (0, -1, 0))
_FIANCO = Vista((-9, 0, 0), (0, 1, 0), (0, 0, 1), (1, 0, 0))
_ASSE = Vista((0, 0, 0), (0, 1, 0), (0, 0, 1), (1, 0, 0))
_SOPRA = Vista((0, 0, 9), (1, 0, 0), (0, 1, 0), (0, 0, -1))
CAVI = {"bidet_sospeso", "bidet_terra", "lavabo_sospeso", "vasca_incasso", "vasca_libera", "mobile_lavabo", "mobile_ciotola", "lavello"}


def viste_elemento(e, x: Elemento, muro) -> dict[str, Tratti]:
    """Fronte, fianco (o sezione sull'asse, per ciò che ha un catino) e pianta nel riferimento dell'elemento."""
    chiave = ("abaco", x.modello, x.l, x.p, x.z0, x.z1, repr(sorted(x.opzioni.items())), round(muro, 3))
    if chiave not in e.curve:
        c = [Corpo("x", list(pezzi_elemento(x, muro, QUALITA)))]
        cavo = x.modello in CAVI or x.opzioni.get("coperchio") == "alzato"
        e.curve[chiave] = {n: proietta(c, v)["x"] for n, v in (("fronte", _FRONTE), ("sezione" if cavo else "fianco", _ASSE if cavo else _FIANCO), ("pianta", _SOPRA))}
    return e.curve[chiave]


def _limiti(t: Tratti):
    q = [c.punti(0.01) for c in t.profili + t.spigoli + t.vetri]
    if not t.tagliato.is_empty:
        q.append(np.array(t.tagliato.bounds).reshape(2, 2))
    q = np.vstack(q) if q else np.zeros((1, 2))
    return (*q.min(0), *q.max(0))


def nell_abaco(r: Rilievo) -> list[Elemento]:
    return [x for x in r.visibili if x.modello not in ("placca", "vano")]


def ingombro_scheda(x: Elemento, s) -> tuple[float, float]:
    return x.l + max(x.p, 0.12) + 13 * s, (x.z1 - x.z0) + max(x.p, 0.12) + 17 * s


def _testo_scheda(x: Elemento) -> float:
    return float(np.clip(max(x.l, x.p, (x.z1 - x.z0) * 0.8) * 34, 22, 34))


def disegna_scheda(f: Foglio, e, x: Elemento, o: OpzioniDisegno) -> None:
    """Fronte in alto a sinistra, fianco o sezione a destra, pianta sotto. Origine: base dell'elemento sul fronte."""
    s, muro = f.s, max(o.spessore_muri, 0.02)
    viste = viste_elemento(e, x, muro)
    l, p, z0, z1 = x.l / 2, x.p, x.z0, x.z1
    serr = _famiglia(x) == "serramenti"
    r = e.rilievo
    # Fronte. Lo si guarda dalla stanza: l'asse x del modello va verso sinistra.
    g = f.spostato(0, -z0)
    t = viste["fronte"]
    _disegna_tratti(g, t)
    lim = _limiti(t)
    if z0 < 0.6 and not serr:
        g.linea((lim[0] - 1.2 * s, 0), (lim[2] + 1.2 * s, 0), "MURI")
    basso = 0.0 if z0 < 0.6 and not serr else z0
    g.quota((-l, basso), (l, basso), -1.6 * s, "QUOTE_OGGETTI", "l" in x.stimate)
    g.quota((-l, z0), (-l, z1), (1.4 * s + max(-l - lim[0], 0)), "QUOTE_OGGETTI", "z0" in x.stimate)
    if 0.02 < z0 < 0.6 and not serr:
        g.quota((-l, 0), (-l, z0), 1.4 * s + max(-l - lim[0], 0), "QUOTE_OGGETTI")
    cima = lim[3] - z0
    # Fianco o sezione.
    nome = "sezione" if "sezione" in viste else "fianco"
    t = viste[nome]
    lim = _limiti(t)
    dx = l + 5.2 * s + max(-lim[0], 0)
    g = f.spostato(dx, -z0)
    _disegna_tratti(g, t)
    g.linea((0, min(basso, z0) - 0.6 * s), (0, max(z1, lim[3]) + 0.8 * s), "MURI")
    if basso == 0.0 and not serr:
        g.linea((-0.6 * s, 0), (max(p, lim[2]) + 1.2 * s, 0), "MURI")
    if p > 0.03:
        verso = -p if serr else p
        g.quota((min(verso, 0), basso), (max(verso, 0), basso), -1.6 * s, "QUOTE_OGGETTI", "p" in x.stimate)
    if nome == "sezione":
        _quote_catino(g, x, t, s)
    cima = max(cima, lim[3] - z0)
    # Pianta: la parete è in alto, come guardando il fronte dall'alto.
    t = viste["pianta"]
    lim = _limiti(t)
    giu = basso - z0 - 5.0 * s
    g = f.spostato(0, giu + min(lim[1], 0))
    capovolta = Tratti(*([_mezzo_giro(c) for c in k] for k in (t.profili, t.spigoli, t.vetri)))
    _disegna_tratti(g, capovolta)
    g.linea((-l - 1.5 * s, 0), (l + 1.5 * s, 0), "MURI")
    if not serr:
        g.quota((l, -p), (l, 0), -2.2 * s, "QUOTE_OGGETTI", "p" in x.stimate)
        _raggi(g, capovolta.profili)
    # Scritte.
    y = cima + 1.2 * s
    w = r.parete(x.parete)
    nota = "a pavimento" if z0 < 0.005 else f"da terra {z0 * 1000:.0f}"
    if w is not None:
        u = float((np.array([x.x, x.y]) - w.a) @ w.direzione)
        nota += f" - parete {w.codice}: {max(w.lunghezza - u - l, 0) * 1000:.0f} dallo spigolo sinistro, {max(u - l, 0) * 1000:.0f} dal destro"
    f.testo(nota, (-l, y), 0.75, Al.MIDDLE_LEFT)
    f.testo(f"{x.codice}  {x.nome.upper()}  {x.l * 1000:.0f} x {x.p * 1000:.0f} h {(z1 - z0) * 1000:.0f}", (-l, y + 1.6 * s), 1.15, Al.MIDDLE_LEFT)


def _mezzo_giro(c):
    return sposta_curva(c, (0.0, 0.0), 180.0)


def _quote_catino(g: Foglio, x: Elemento, t: Tratti, s):
    """Profondità e lunghezza interna del catino, lette sulla sezione."""
    if t.tagliato.is_empty:
        return
    orlo = x.z1 - 0.012 if x.opzioni.get("coperchio") != "alzato" else x.z1 - 0.055
    corda = LineString([(0.0, orlo), (x.p + 0.05, orlo)]).difference(t.tagliato.buffer(1e-4))
    parti = [k for k in getattr(corda, "geoms", [corda]) if k.length > 0.12 and k.bounds[2] < x.p - 0.004]
    if not parti:
        return
    k = max(parti, key=lambda q: q.length)
    y0, y1 = k.bounds[0], k.bounds[2]
    fondo = [q for q in getattr(LineString([((y0 + y1) / 2, 0.0), ((y0 + y1) / 2, orlo)]).intersection(t.tagliato), "geoms", [LineString([((y0 + y1) / 2, 0.0), ((y0 + y1) / 2, orlo)]).intersection(t.tagliato)]) if not q.is_empty]
    if not fondo:
        return
    z = max(q.bounds[3] for q in fondo)
    if x.z1 - z < 0.03:
        return
    m = (y0 + y1) / 2 + (y1 - y0) * 0.16
    g.quota((m, z), (m, x.z1), 0.0, "QUOTE_OGGETTI")
    g.quota((y0, x.z1), (y1, x.z1), 0.9 * s, "QUOTE_OGGETTI")


def _raggi(f: Foglio, curve, massimo=3) -> None:
    """Quota i raggi più significativi del profilo in pianta."""
    archi = []
    for c in curve:
        for centro, raggio, ampiezza, mezzo in c.archi():
            if 0.015 < raggio < 0.6 and ampiezza > 25 and raggio * np.radians(ampiezza) > 0.04:
                archi.append((raggio * np.radians(ampiezza), centro, raggio, mezzo))
    if not archi:
        return
    # Solo il contorno esterno: dentro la sagoma i numeri coprirebbero il disegno.
    sagoma = MultiPoint(np.vstack([c.punti() for c in curve])).convex_hull
    archi.sort(key=lambda x: -x[0])
    fatti = []
    for _, centro, raggio, mezzo in archi:
        verso = (mezzo - centro) / raggio
        if sagoma.contains(Point(mezzo + verso * 0.012)) or any(np.hypot(*(mezzo - q)) < 3.0 * f.s for q in fatti):
            continue
        if any(abs(mezzo[0] + q[0]) < 0.03 and abs(mezzo[1] - q[1]) < 0.03 for q in fatti):
            continue  # il gemello simmetrico
        f.raggio(centro, raggio, float(np.degrees(np.arctan2(verso[1], verso[0]))))
        fatti.append(mezzo)
        if len(fatti) >= massimo:
            break


def disegna_abaco(f: Foglio, e, o: OpzioniDisegno, larghezza) -> float:
    """Una scheda per elemento, in righe. Restituisce l'altezza occupata."""
    pezzi = nell_abaco(e.rilievo)
    if not pezzi:
        return 0.0
    f.testo("ABACO DEGLI ELEMENTI", (0, 0), 2.0, Al.MIDDLE_LEFT)
    schede = [(x, _testo_scheda(x) / 1000) for x in pezzi]
    schede.sort(key=lambda y: (_famiglia(y[0]) == "serramenti" or y[0].p < 0.05, -round(y[0].z1 - y[0].z0, 1)))  # prima i sanitari, per altezza
    righe, qui, l = [], [], 0.0
    for x, s in schede:
        a, _ = ingombro_scheda(x, s)
        if qui and l + a > larghezza:
            righe.append(qui)
            qui, l = [], 0.0
        qui.append((x, s))
        l += a
    righe.append(qui)
    y = -3.0 * f.s
    for riga in righe:
        cima = max((x.z1 - x.z0) + _sporge_sopra(x) + 5 * s for x, s in riga)
        fondo = max(max(x.p, 0.12) + 9 * s + max(x.z0, 0) * (x.z0 < 0.6) for x, s in riga)
        q = 0.0
        for x, s in riga:
            disegna_scheda(f.spostato(q + x.l / 2 + 3.2 * s, y - cima, s * 1000), e, x, o)
            q += ingombro_scheda(x, s)[0]
        y -= cima + fondo
    return -y


def _sporge_sopra(x: Elemento) -> float:
    if x.opzioni.get("coperchio") == "alzato":
        return x.p
    return {"mobile_ciotola": 0.36, "lavabo_sospeso": 0.18, "mobile_lavabo": 0.18, "bidet_sospeso": 0.15, "bidet_terra": 0.15, "vasca_incasso": 0.18}.get(x.modello, 0.08)


# --- Tabelle ---------------------------------------------------------------------------------


def _mm(v) -> str:
    return "" if v is None else f"{v * 1000:.0f}"


def tabelle(r: Rilievo, titolo: str) -> list[tuple[str, list[int], list[list[str]]]]:
    """(titolo, larghezze in altezze di testo, righe). La prima riga è l'intestazione."""
    generali = [["Voce", "Valore"], ["Lavoro", titolo], ["Data", date.today().strftime("%d/%m/%Y")], ["Area", f"{r.area:.3f} m²".replace(".", ",")],
                ["Perimetro", f"{_mm(r.perimetro)} mm"], ["Altezza", f"{_mm(r.altezza)} mm" + ("" if r.soffitto_rilevato else " (stimata)")],
                ["Volume", f"{r.volume:.2f} m³".replace(".", ",")], ["Rumore scanner", f"±{r.rumore * 1000:.1f} mm sul singolo punto"]]  # fmt: skip
    pareti = [["Parete", "Lunghezza", "Vista"]]
    pareti += [[w.codice, _mm(w.lunghezza), f"{w.copertura:.0%}"] for w in r.pareti]
    aperture = [["Cod.", "Tipo", "Parete", "Largh.", "Altezza", "Da terra", "Da spigolo", "Rientro"]]
    for w in r.pareti:
        for a in w.aperture:
            x = "~" if a.parziale else ""
            y = next((y for y in r.visibili if y.origine == a.codice), None)
            aperture.append([y.codice if y else a.codice, (y.nome if y else a.tipo.capitalize()), w.codice, x + _mm(a.larghezza), x + _mm(a.altezza), _mm(a.z0), _mm(a.u0),
                             (f"+{_mm(a.profondita)}" if a.tipo == "specchio" else _mm(a.profondita)) if a.profondita else "-"])  # fmt: skip
        if w.gradino:
            aperture.append(["-", "Rivestimento", w.codice, "", "", _mm(w.gradino[0]), "", f"+{_mm(w.gradino[1])}"])
    elementi = [["Cod.", "Elemento", "Parete", "Largh.", "Sporg.", "Altezza", "Da terra", "Cima", "Dallo spigolo", "Note"]]
    aperte = {a.codice for w in r.pareti for a in w.aperture}
    for x in r.visibili:
        if x.origine in aperte:
            continue
        m = x.misurato
        note = []
        if x.nominali:
            letto = [f"{dict(l='largh.', p='sporg.', z1='altezza').get(k, k)} letta {_mm(m[k])}" for k in x.nominali if k in m and abs(m[k] - getattr(x, k)) > 0.002]
            note += letto[:2]
        if x.stimate:
            note.append("in parte non vista: " + ", ".join(dict(l="largh.", p="sporg.", z0="sotto", z1="cima").get(k, k) for k in x.stimate))
        w = r.parete(x.parete)
        u = "" if w is None else _mm(max(float((np.array([x.x, x.y]) - w.a) @ w.direzione) - x.l / 2, 0))
        elementi.append([x.codice, x.nome, x.parete or "-", _mm(x.l), _mm(x.p), _mm(x.z1 - x.z0), _mm(x.z0), _mm(x.z1), u, "; ".join(note)])
    verifica = [["Cod.", "Misura da ricontrollare", "Rilievo", "Laser", "Diff."]]
    verifica += [[m.codice, m.descrizione, _mm(m.valore), "", ""] for m in misure_di_verifica(r)]
    fuori = [("DATI GENERALI", [14, 26], generali), ("PARETI (mm)", [10, 12, 10], pareti)]
    if len(aperture) > 1:
        fuori.append(("PORTE, FINESTRE, SPECCHI (mm)", [6, 19, 8, 8, 9, 9, 11, 9], aperture))
    if len(elementi) > 1:
        fuori.append(("ELEMENTI (mm)", [6, 26, 8, 8, 8, 9, 9, 7, 13, 34], elementi))
    fuori.append(("VERIFICA CON METRO LASER (mm)", [6, 58, 9, 9, 9], verifica))
    return fuori


def disegna_tabelle(f: Foglio, r: Rilievo, titolo: str) -> tuple[float, float]:
    """Restituisce larghezza e altezza occupate."""
    s, y, largo = f.s, 0.0, 0.0
    for nome, larghezze, righe in tabelle(r, titolo):
        f.testo(nome, (0, y - 1.2 * s), 1.4, Al.MIDDLE_LEFT, "TABELLE")
        y -= 2.6 * s
        x = np.r_[0, np.cumsum(larghezze)] * s * 0.72
        largo = max(largo, x[-1])
        for i in range(len(righe) + 1):
            f.linea((0, y - i * 1.8 * s), (x[-1], y - i * 1.8 * s), "TABELLE")
        for v in x:
            f.linea((v, y), (v, y - len(righe) * 1.8 * s), "TABELLE")
        for i, riga in enumerate(righe):
            for v, t in zip(x, riga):
                if t:
                    f.testo(t, (v + 0.4 * s, y - (i + 0.5) * 1.8 * s), 0.85, Al.MIDDLE_LEFT, "TABELLE")
        y -= (len(righe) * 1.8 + 1.8) * s
    for t in ("Misure in millimetri. ~ = vista solo in parte dallo scanner: da verificare sul posto.",
              "Lo spessore dei muri è indicativo: lo scanner vede solo la faccia interna.", "Il verso di apertura delle porte è indicativo."):  # fmt: skip
        f.testo(t, (0, y), 0.85, Al.MIDDLE_LEFT, "TABELLE")
        y -= 1.5 * s
    return largo, -y


# --- Documenti ---------------------------------------------------------------------------------


def prepara(e, o: OpzioniDisegno) -> None:
    """Calcola in parallelo le proiezioni che servono a tutti i disegni."""
    r, muro = e.rilievo, max(o.spessore_muri, 0.02)
    for x in r.visibili:
        pezzi_elemento(x, muro, QUALITA)
    lavori = [lambda t=t: _in_sezione(e, o, t) for t in tagli(r, o)]
    lavori += [lambda h=h: _in_pianta(e, o, h) for h in o.quote_pianta]
    lavori += [lambda x=x: viste_elemento(e, x, muro) for x in nell_abaco(r)]
    with ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as gruppo:
        for f in [gruppo.submit(k) for k in lavori]:
            f.result()


def tavola_2d(e, o: OpzioniDisegno, punti=None):
    """Tutti i disegni 2D in un unico spazio modello, in scala 1:1."""
    r = e.rilievo
    prepara(e, o)
    doc = nuovo_documento()
    x0, y0, x1, y1 = Polygon(r.contorno).bounds
    base = Foglio(doc, r)
    s, muro = base.s, o.spessore_muri
    lato = 11.5 * s + muro
    # Fila in alto: piante, poi tabelle. Fila sotto: sezioni. In fondo l'abaco.
    x = lato - x0
    alto = -(y1 + 12.5 * s + muro)
    for h in o.quote_pianta:
        disegna_pianta(base.spostato(x, alto), e, o, h, punti, "PIANTA" if len(o.quote_pianta) == 1 else f"PIANTA A {h * 1000:.0f} mm")
        x += x1 - x0 + 2 * lato
    destra_tab = x - lato + x0 + 2 * s
    largo_tab, alto_tab = disegna_tabelle(base.spostato(destra_tab, -4 * s), r, o.titolo)
    fila = -max(y1 - y0 + 2 * muro + 31 * s, alto_tab + 8 * s)
    x = 0.0
    for t in tagli(r, o):
        ss, _ = t.proietta(r.contorno)
        x += 5 * s + muro
        disegna_sezione(base.spostato(x - ss.min(), fila - r.altezza - muro - 2 * s), e, o, t, punti)
        x += np.ptp(ss) + muro + 6.5 * s
    largo = max(x, destra_tab + largo_tab + 2 * s)
    y = fila - r.altezza - 2 * muro - 15 * s
    y -= disegna_abaco(base.spostato(2 * s, y), e, o, largo - 4 * s)
    _cartiglio(base, r, o, largo, y)
    return doc


def _cartiglio(f: Foglio, r: Rilievo, o: OpzioniDisegno, largo, y):
    s = f.s
    l, a = min(62 * s, largo), 9 * s
    y -= a + 1.5 * s
    f.poli([(-2 * s, 2 * s), (largo + 2 * s, 2 * s), (largo + 2 * s, y - 2 * s), (-2 * s, y - 2 * s)], "MURI")
    x = largo + 2 * s - l
    b = y - 2 * s
    f.poli([(x, b), (x + l, b), (x + l, b + a), (x, b + a)], "TABELLE")
    f.linea((x, b + 5 * s), (x + l, b + 5 * s), "TABELLE")
    f.testo(o.titolo.upper(), (x + s, b + 7 * s), 2.0, Al.MIDDLE_LEFT)
    f.testo("RILIEVO CON SCANNER 3D - PIANTA, SEZIONI E ABACO", (x + s, b + 3.4 * s), 1.0, Al.MIDDLE_LEFT)
    area = f"{r.area:.2f}".replace(".", ",")
    f.testo(f"Disegno in scala 1:1, unità millimetri - {date.today():%d/%m/%Y} - area {area} m², altezza {r.altezza * 1000:.0f} mm", (x + s, b + 1.4 * s), 0.9, Al.MIDDLE_LEFT)


def viste_singole(e, o: OpzioniDisegno, punti=None):
    """(nome, documento) per l'anteprima di ogni disegno."""
    r = e.rilievo
    for h in o.quote_pianta:
        doc = nuovo_documento()
        disegna_pianta(Foglio(doc, r), e, o, h, punti)
        yield f"Pianta {h * 1000:.0f}", doc
    for t in tagli(r, o):
        doc = nuovo_documento()
        disegna_sezione(Foglio(doc, r), e, o, t, punti)
        yield f"Sezione {t.nome}", doc
    for x in nell_abaco(r):
        doc = nuovo_documento()
        disegna_scheda(Foglio(doc, r, testo=_testo_scheda(x)), e, x, o)
        yield f"{x.codice} {x.nome}", doc


def salva_dxf(doc, percorso: Path) -> None:
    doc.saveas(percorso)
