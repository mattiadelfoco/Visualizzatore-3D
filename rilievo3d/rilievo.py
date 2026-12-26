"""Dalle scansioni al rilievo completo: coordina tutte le fasi."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from typing import Callable

import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import Polygon

from .assestamento import assesta
from .bordi import rifila
from .geometria import direzione_dominante, leviga, mat4, normali, riduci, rot_z, scarta_riflessi, stima_rumore
from .linee import Visibilita
from .muri import filo_vero
from .modello import Apertura, Elemento, ErroreRilievo, Oggetto, Parete, Prisma, Rilievo, Scansione
from .oggetti import nome_da_forma, numera, trova_oggetti
from .registrazione import CONTRADDETTI, unisci
from .stanza import (
    contorno_stanza, gradino_rivestimento, pareti_da_contorno, quota_soffitto, rumore_pareti, trova_aperture,
)  # fmt: skip
from .superfici import Superficie, assegna, completa, misura, superficie_stanza


RUMORE_ALTO = 0.0045  # metri: oltre, le forme piccole non si distinguono e si usa solo il catalogo


@dataclass
class Opzioni:
    modo: str = "allineate"  # oppure "automatico"
    rotazioni: list[float | None] = field(default_factory=list)
    correzione: float = 0.0  # metri da aggiungere a ogni distanza misurata
    rifinisci: bool = True  # misure e forme corrette sui singoli raggi (circa un minuto)
    processi: int | None = None  # quanti calcoli insieme; None = secondo il computer


def correggi_distanza(s: Scansione, correzione: float) -> Scansione:
    if not correzione or s.origine is None:
        return s
    d = s.punti - s.origine
    r = np.linalg.norm(d, axis=1, keepdims=True)
    return Scansione(s.nome, s.origine + d * (1 + correzione / np.maximum(r, 0.05)), s.origine, s.colori)


def _senza_doppioni(s: Scansione) -> Scansione:
    """Un punto ripetuto identico non è una misura in più: lasciarlo farebbe sembrare vere le macchie di rumore."""
    x = np.ascontiguousarray(s.punti, np.float64).view(np.uint64).reshape(len(s.punti), 3)
    with np.errstate(over="ignore"):
        chiave = x[:, 0] * np.uint64(0x9E3779B97F4A7C15) ^ x[:, 1] * np.uint64(0xC2B2AE3D27D4EB4F) ^ x[:, 2] * np.uint64(0x165667B19E3779F9)
    _, k = np.unique(chiave, return_index=True)
    if len(k) == len(x):
        return s
    k.sort()
    return Scansione(s.nome, s.punti[k], s.origine, None if s.colori is None else s.colori[k])


def _prepara(s: Scansione, correzione: float, massimo=6_000_000) -> Scansione:
    s = correggi_distanza(_senza_doppioni(s), correzione)
    if len(s.punti) > massimo:
        k = np.sort(np.random.default_rng(0).choice(len(s.punti), massimo, replace=False))
        s = Scansione(s.nome, s.punti[k], s.origine, None if s.colori is None else s.colori[k])
    if s.origine is None:
        return s
    ok = scarta_riflessi(s.punti, s.origine)
    buoni = s.punti[ok]
    rumore = stima_rumore(buoni)
    if rumore > RUMORE_ALTO:  # sensori come l'L2: prima si ripulisce la nuvola
        return Scansione(s.nome, leviga(buoni, rumore), s.origine, None, s.punti[~ok], rumore, s.punti.astype(np.float32))
    return Scansione(s.nome, buoni, s.origine, None if s.colori is None else s.colori[ok], s.punti[~ok], rumore)


def _leggera(s: Scansione, massimo=900_000) -> Scansione:
    """Per riconoscere pareti e oggetti bastano meno punti; le superfici usano tutto."""
    if len(s.punti) <= massimo:
        return s
    rng = np.random.default_rng(0)
    k = np.sort(rng.choice(len(s.punti), massimo, replace=False))
    grezzi = s.grezzi  # i ritorni originali servono a rifinire le misure: se ne tengono di più
    if grezzi is not None and len(grezzi) > 2 * massimo:
        grezzi = grezzi[np.sort(rng.choice(len(grezzi), 2 * massimo, replace=False))]
    return Scansione(s.nome, s.punti[k], s.origine, None, s.scartati, s.rumore, grezzi)


@dataclass
class Esito:
    """Tutto ciò che serve per disegnare: misure, superficie rilevata e zone viste."""

    rilievo: Rilievo
    superficie: Superficie | None
    visibilita: Visibilita
    scansioni: list[Scansione] = field(default_factory=list)
    curve: dict = field(default_factory=dict)  # linee già calcolate, per vista


def _dubbio(note) -> float:
    """Quanto le riprese smentiscono gli angoli dichiarati: punti in contraddizione e posizioni fuori dal treppiede."""
    return max((n.get("contraddizione") or 0.0 for n in note), default=0.0) + sum(bool(n.get("spostata")) for n in note)


def elabora(
    scansioni: list[Scansione], opzioni: Opzioni | None = None, avanzamento: Callable[[int, str], None] = lambda p, t: None
) -> Esito:
    """Rilievo completo, nelle coordinate della stanza."""
    opz = opzioni or Opzioni()
    if not scansioni:
        raise ErroreRilievo("Nessuna scansione da elaborare.")
    avvisi: list[str] = []
    taratura = 0.0
    avanzamento(2, "Elimino i riflessi")
    with ThreadPoolExecutor(min(4, len(scansioni))) as gruppo:
        scansioni = list(gruppo.map(lambda s: _prepara(s, opz.correzione), scansioni))

    avanzamento(12, "Metto a piombo e unisco le riprese")
    giri = opz.rotazioni or None
    prima = scansioni
    scansioni, note = unisci(prima, opz.modo, giri)
    if giri and None not in giri and any(g % 180 for g in giri) and _dubbio(note) > CONTRADDETTI:
        # La testa può essere stata girata dall'altra parte: se così le riprese combaciano, vale quello.
        altri = [(-g) % 360 for g in giri]
        prova = unisci(prima, opz.modo, altri)
        if _dubbio(prova[1]) < 0.5 * _dubbio(note):
            (scansioni, note), giri = prova, altri
            avvisi.append("La testa è stata girata verso destra invece che verso sinistra: ne ho tenuto conto, il rilievo è corretto.")
    del prima
    for n in note:
        if n["sovrapposizione"] < 0.4:
            avvisi.append(f"«{n['scansione']}» si sovrappone poco alle altre ({n['sovrapposizione']:.0%}): controlla l'allineamento.")
        if n.get("contraddizione", 0) > CONTRADDETTI:
            avvisi.append(
                f"ATTENZIONE: «{n['scansione']}» non combacia con le altre riprese ({n['contraddizione']:.0%} dei punti è in contraddizione). "
                "La stanza può essere sbagliata: rifai quella ripresa prima di usare le misure."
            )
        if n.get("spostata"):
            avvisi.append(f"«{n['scansione']}»: lo scanner risulta spostato rispetto alla prima ripresa. Controlla che il treppiede sia rimasto fermo.")
        if n["ambigua"]:
            avvisi.append(f"«{n['scansione']}»: posizione ambigua, la stanza è molto simmetrica. Controlla la pianta.")

    avanzamento(25, "Cerco pavimento, soffitto e pareti")
    intere, scansioni = scansioni, [_leggera(s) for s in scansioni]
    grezzi = np.vstack([s.punti for s in scansioni])
    p, _ = riduci(grezzi, 0.025)
    nn, planarita = normali(p)
    ok = planarita < 0.12
    p, nn = p[ok], nn[ok]
    r = mat4(rot_z(-direzione_dominante(nn)))
    p, nn = p @ r[:3, :3].T, nn @ r[:3, :3].T
    scansioni = [s.trasformata(r) for s in scansioni]
    intere = [s.trasformata(r) for s in intere]
    altezza, soffitto = quota_soffitto(p, nn)
    if not soffitto:
        avvisi.append("Il soffitto non è stato ripreso: l'altezza della stanza è solo una stima.")
    raggi = [(s.origine, s.punti) for s in scansioni if s.origine is not None]
    if not raggi:
        avvisi.append(
            "La posizione dello scanner non è nel file: porte e finestre non sono verificabili con i raggi "
            "e il retro degli oggetti è stimato."
        )
    contorno = contorno_stanza(p, nn, altezza, soffitto, [o for o, _ in raggi], raggi)

    if raggi:
        avanzamento(30, "Assesto le riprese sui piani della stanza")
        intere, taratura, incerta = assesta(intere, contorno, altezza, soffitto, giri=giri)
        if incerta is not None and incerta > 0.0035:
            avvisi.append(f"La correzione della distanza dello scanner è incerta (±{incerta * 2000:.0f} mm sulle misure della stanza): prendi le tre misure con il metro laser, il programma corregge il resto.")
        scansioni = [_leggera(s) for s in intere]
        p, _ = riduci(np.vstack([s.punti for s in scansioni]), 0.025)
        nn, planarita = normali(p)
        ok = planarita < 0.12
        p, nn = p[ok], nn[ok]
        altezza, soffitto = quota_soffitto(p, nn)
        raggi = [(s.origine, s.punti) for s in scansioni if s.origine is not None]
        contorno = contorno_stanza(p, nn, altezza, soffitto, [o for o, _ in raggi], raggi)
        contorno, giro = filo_vero(contorno, intere, altezza)
        if giro:  # la parete più lunga esattamente in orizzontale o in verticale
            g = mat4(rot_z(-giro))
            contorno = contorno @ g[:2, :2].T
            scansioni, intere = [s.trasformata(g) for s in scansioni], [s.trasformata(g) for s in intere]
            p, nn = p @ g[:3, :3].T, nn @ g[:3, :3].T

    # Origine nello spigolo in basso a sinistra, lato più lungo in orizzontale.
    t = np.eye(4)
    if np.ptp(contorno[:, 1]) > np.ptp(contorno[:, 0]) * 1.02:
        t = mat4(rot_z(-90))
        contorno = contorno @ t[:2, :2].T
    sposta = np.r_[-contorno.min(0), 0]
    t = mat4(None, sposta) @ t
    contorno = contorno + sposta[:2]
    k = int(np.argmin(np.round(contorno.sum(1), 2)))
    contorno = np.roll(contorno, -k, axis=0)
    scansioni = [s.trasformata(t) for s in scansioni]
    intere = [s.trasformata(t) for s in intere]
    p, nn = p @ t[:3, :3].T + t[:3, 3], nn @ t[:3, :3].T
    raggi = [(s.origine, s.punti) for s in scansioni if s.origine is not None]
    grezzi = np.vstack([s.punti for s in scansioni])

    avanzamento(35, "Cerco porte, finestre e specchi")
    poligono = Polygon(contorno)
    pareti = pareti_da_contorno(contorno, p, nn)
    rumore = rumore_pareti(pareti, grezzi)
    from shapely import contains_xy

    dentro = p[contains_xy(poligono.buffer(0.30), p[:, 0], p[:, 1])]
    interni = cKDTree(dentro)
    sigle = {"porta": "PT", "finestra": "F", "nicchia": "N", "specchio": "S"}
    conta = dict.fromkeys(sigle, 0)
    for w in pareti:
        w.aperture = [rifila(w, a, intere, altezza) for a in trova_aperture(w, altezza, raggi, rumore, interni)]
        for a in w.aperture:
            conta[a.tipo] += 1
            a.codice = f"{sigle[a.tipo]}{conta[a.tipo]}"
        w.gradino = gradino_rivestimento(w, p, nn, rumore)
        if w.copertura < 0.4:
            avvisi.append(f"Parete {w.codice}: vista solo al {w.copertura:.0%}, misura da verificare.")

    avanzamento(45, "Riconosco gli oggetti e gli aggetti")
    if len(grezzi) > 2_000_000:
        grezzi = grezzi[np.random.default_rng(0).choice(len(grezzi), 2_000_000, replace=False)]
    dubbi = [s.scartati for s in scansioni if s.scartati is not None and len(s.scartati)]
    oggetti = trova_oggetti(grezzi, poligono, altezza, pareti, raggi, rumore, np.vstack(dubbi) if dubbi else None)
    if max(s.rumore for s in intere) > RUMORE_ALTO:
        avvisi.append(
            f"Rumore dello scanner elevato (±{max(s.rumore for s in intere) * 1000:.0f} mm sul singolo punto): "
            "verifica le misure con il metro laser prima di usarle in cantiere."
        )
    avanzamento(58, "Ricostruisco la superficie vera, punto per punto")
    vis = Visibilita(intere)
    grezzo = max((s.rumore for s in intere), default=0.0)
    sup = superficie_stanza(intere, contorno, altezza, pareti, rumore) if grezzo <= RUMORE_ALTO else None
    if sup is not None:
        avanzamento(85, "Misuro forme, curve e sporgenze")
        assegna(sup, oggetti)
        completa(sup, oggetti, pareti, altezza, vis)
        for i, o in enumerate(oggetti):
            if not o.schematico:
                misura(sup, o, i, pareti, altezza, vis)
                o.nome = nome_da_forma(o, sup.vertici[sup.oggetto == i], pareti)
        for o in oggetti:
            o.nome = o.nome.rstrip(" 0123456789")
        numera(oggetti)
    avanzamento(92, "Preparo i disegni")
    ril = Rilievo(
        contorno=[(float(x), float(y)) for x, y in contorno], altezza=float(altezza), soffitto_rilevato=soffitto, pareti=pareti,
        oggetti=oggetti, stazioni=[tuple(float(v) for v in o) for o, _ in raggi], area=float(poligono.area),
        perimetro=float(poligono.length), rumore=max(rumore, grezzo), avvisi=avvisi, allineamento=note, taratura=taratura,
    )  # fmt: skip
    esito = Esito(ril, sup, vis, [_leggera(s, 600_000) for s in intere])
    avanzamento(94, "Riconosco gli elementi e li modello sulla scansione")
    from .abbina import abbina

    ril.elementi = abbina(esito)
    if raggi and opz.rifinisci:
        from .raggi import rifinisci_tutti

        avanzamento(95, "Rifinisco misure e forme sui singoli raggi")
        ril.elementi = rifinisci_tutti(
            esito, ril.elementi, opz.processi, lambda fatti, tutti: avanzamento(95 + 4 * fatti // tutti, f"Rifinisco misure e forme sui singoli raggi ({fatti} di {tutti})")
        )
    return esito


# --- Salvataggio -----------------------------------------------------------------------


def salva_json(r: Rilievo, percorso: Path) -> None:
    d = asdict(r)
    for o in d["oggetti"]:
        o.pop("campione", None)
    percorso.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")


def carica_json(percorso: Path) -> Rilievo:
    d = json.loads(percorso.read_text(encoding="utf-8"))

    def crea(cls, x, **sotto):
        noti = {f.name for f in fields(cls)}
        return cls(**{k: sotto.get(k, v) for k, v in x.items() if k in noti})

    pareti = [crea(Parete, w, aperture=[crea(Apertura, a) for a in w["aperture"]]) for w in d["pareti"]]
    oggetti = [crea(Oggetto, o, prismi=[crea(Prisma, q) for q in o["prismi"]]) for o in d["oggetti"]]
    elementi = [crea(Elemento, x) for x in d.get("elementi", [])]
    return crea(Rilievo, d, pareti=pareti, oggetti=oggetti, elementi=elementi)
