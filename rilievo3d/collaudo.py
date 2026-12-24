"""Collaudo su bagni virtuali: confronta le misure ottenute con quelle vere."""

from __future__ import annotations

import csv
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon

from .bagni import Bagno, genera_bagno
from .modello import Rilievo
from .rilievo import Opzioni, elabora
from .simulatore import in_coordinate_scanner

# Errori tipici degli strumenti: rumore sul singolo punto e scostamento costante (metri).
STRUMENTI = {
    "professionale": dict(rumore=0.002, scostamento=0.002, riprese=1, passo=0.15, divergenza=0.0004),
    "unitree-l2": dict(rumore=0.010, scostamento=0.010, riprese=4, passo=0.20, divergenza=0.003),
}
NOMI_ATTESI = {
    "Mobile lavabo": "Lavabo", "Water": "Sanitario", "Bidet": "Sanitario", "Termoarredo": "Termosifone",
}  # fmt: skip


def scansiona_bagno(b: Bagno, strumento: str, seme: int):
    """Scansioni come uscirebbero dallo strumento, nel suo riferimento."""
    st = STRUMENTI[strumento]
    rng = np.random.default_rng(seme)
    errore = float(rng.uniform(-1, 1)) * st["scostamento"]
    giro = float(rng.uniform(0, 360))
    if st["riprese"] == 1:
        s = b.scena.scansiona(b.scanner, "ripresa", st["passo"], st["rumore"], seme=seme, errore_distanza=errore, divergenza=st["divergenza"])
        return [in_coordinate_scanner(s, giro, 0.8)], Opzioni(), errore
    riprese, rotazioni = [], []
    for k in range(st["riprese"]):
        ang = 360 / st["riprese"] * k
        a = np.radians(ang - giro)
        asse = np.array([np.cos(a), np.sin(a), 0])
        o = np.array(b.scanner) + asse * 0.03
        s = b.scena.scansiona(o, f"ripresa {k + 1}", st["passo"], st["rumore"], semisfera=asse, seme=seme * 10 + k, errore_distanza=errore, divergenza=st["divergenza"])
        riprese.append(in_coordinate_scanner(s, giro - ang, 0.8))
        rotazioni.append(ang)
    return riprese, Opzioni("automatico", rotazioni), errore


def _riporta(b: Bagno, r: Rilievo):
    """Rotazione (multipla di 90°) e spostamento fra coordinate vere e rilevate."""
    mis = Polygon(r.contorno)
    centri = [np.array(o.centro) for o in r.oggetti]
    migliore = None
    for k in range(4):
        rot = np.round(np.array([[np.cos(k * np.pi / 2), -np.sin(k * np.pi / 2)], [np.sin(k * np.pi / 2), np.cos(k * np.pi / 2)]]))
        v = np.array(b.contorno) @ rot.T
        t = np.array(mis.bounds[:2]) - v.min(0)
        p = Polygon(v + t).buffer(0)
        voto = p.intersection(mis).area / p.union(mis).area
        for o in b.oggetti:
            c = rot @ [o["cx"], o["cy"]] + t
            if centri and min(np.hypot(*(c - x)) for x in centri) < 0.25:
                voto += 0.2
        if migliore is None or voto > migliore[0]:
            migliore = (voto, rot, t)
    return migliore[1], migliore[2]


def confronta(b: Bagno, r: Rilievo) -> list[dict]:
    """Una riga per ogni misura: voce, vera, rilevata (None se non trovata), in mm."""
    rot, t = _riporta(b, r)
    righe = []

    def riga(voce, dettaglio, vera, rilevata, incerta=False):
        righe.append(dict(voce=voce, dettaglio=dettaglio, vera=vera * 1000, rilevata=None if rilevata is None else rilevata * 1000, incerta=incerta))

    riga("altezza stanza", "", b.altezza, r.altezza)
    c = np.array(b.contorno) @ rot.T + t
    estremi = np.array([[w.a, w.b] for w in r.pareti])
    corrisponde = {}
    for i in range(len(c)):
        a, d = c[i], c[(i + 1) % len(c)]
        e = np.minimum(
            np.hypot(*(estremi[:, 0] - a).T) + np.hypot(*(estremi[:, 1] - d).T),
            np.hypot(*(estremi[:, 1] - a).T) + np.hypot(*(estremi[:, 0] - d).T),
        )
        j = int(np.argmin(e))
        corrisponde[i] = j if e[j] < 0.3 else None
        riga("parete", f"{i + 1}", float(np.hypot(*(d - a))), r.pareti[j].lunghezza if e[j] < 0.3 else None)
    for v in b.aperture:
        j = corrisponde[v["parete"]]
        cand = [] if j is None else [x for x in r.pareti[j].aperture if x.tipo == v["tipo"]]
        meta = (v["u0"] + v["u1"]) / 2
        a = min(cand, key=lambda x: abs((x.u0 + x.u1) / 2 - meta), default=None)
        riga(f"{v['tipo']} larghezza", "", v["u1"] - v["u0"], a and a.larghezza, bool(a and a.parziale))
        riga(f"{v['tipo']} altezza", "", v["z1"] - v["z0"], a and a.altezza, bool(a and a.parziale))
        if v["tipo"] != "porta":
            riga(f"{v['tipo']} quota da terra", "", v["z0"], a and a.z0, bool(a and a.parziale))
        riga(f"{v['tipo']} posizione", "", v["u0"], a and a.u0, bool(a and a.parziale))
    liberi = list(r.oggetti)
    for o in b.oggetti:
        p = rot @ [o["cx"], o["cy"]] + t
        x = min(
            (x for x in liberi if x.nome != "Lastra di vetro" and abs(x.z1 - o["z1"]) < 0.15),
            key=lambda x: np.hypot(*(p - x.centro)), default=None,
        )  # fmt: skip
        if x is not None and np.hypot(*(p - x.centro)) > 0.25:
            x = None
        if x is not None:
            liberi.remove(x)
        nome = o["nome"]
        inc = bool(x and x.incerte)
        largo = None if x is None else x.larghezza
        prof = None if x is None else x.profondita
        # In un angolo l'oggetto tocca due pareti: larghezza e sporgenza sono scambiabili.
        if x and abs(largo - o["p"]) + abs(prof - o["l"]) < abs(largo - o["l"]) + abs(prof - o["p"]):
            largo, prof = prof, largo
        riga(f"{nome} larghezza", "", o["l"], largo, inc)
        riga(f"{nome} sporgenza", "", o["p"], prof, inc)
        riga(f"{nome} altezza", "", o["z1"] - o["z0"], x and x.altezza, inc)
        righe[-1]["nome_ok"] = bool(x and x.nome.startswith(NOMI_ATTESI.get(nome, nome)))
    righe.append(dict(voce="oggetti in più", dettaglio=", ".join(x.nome for x in liberi if x.nome != "Lastra di vetro"), vera=0, incerta=False,
                      rilevata=float(sum(x.nome != "Lastra di vetro" for x in liberi))))  # fmt: skip
    return righe


def prova(argomenti) -> list[dict]:
    seme, strumento = argomenti
    b = genera_bagno(seme)
    try:
        scansioni, opz, errore = scansiona_bagno(b, strumento, seme)
        r, _ = elabora(scansioni, opz)
        righe = confronta(b, r)
    except Exception as e:  # il collaudo deve arrivare in fondo e riportare i fallimenti
        righe, errore = [dict(voce="ERRORE", dettaglio=f"{type(e).__name__}: {e}", vera=0, rilevata=None, incerta=False)], 0.0
    return [dict(bagno=seme, strumento=strumento, errore_strumento_mm=round(errore * 1000, 2), **x) for x in righe]


def collauda(semi, strumento: str, processi: int = 4) -> list[dict]:
    with ProcessPoolExecutor(processi) as ex:
        return [x for r in ex.map(prova, [(s, strumento) for s in semi]) for x in r]


def riassumi(righe: list[dict]) -> list[dict]:
    """Per ogni voce: quante trovate, errore mediano e 95° percentile in mm."""
    voci: dict[str, list[dict]] = {}
    for x in righe:
        if x["voce"] not in ("oggetti in più", "ERRORE"):
            voci.setdefault(x["voce"], []).append(x)
    tabella = []
    for voce, xs in voci.items():
        e = np.array([x["rilevata"] - x["vera"] for x in xs if x["rilevata"] is not None])
        a = np.abs(e) if len(e) else np.array([np.nan])
        tabella.append(
            dict(voce=voce, misure=len(xs), trovate=len(e), errore_mediano=round(float(np.median(a)), 1),
                 errore_95=round(float(np.percentile(a, 95)), 1), errore_massimo=round(float(a.max()), 1),
                 scarto_medio=round(float(e.mean()), 1) if len(e) else None)
        )  # fmt: skip
    return tabella


def scrivi_csv(righe: list[dict], percorso: Path) -> None:
    campi = ["bagno", "strumento", "errore_strumento_mm", "voce", "dettaglio", "vera", "rilevata", "errore", "incerta"]
    with open(percorso, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(campi)
        for x in righe:
            err = "" if x["rilevata"] is None else round(x["rilevata"] - x["vera"], 1)
            v = [x["bagno"], x["strumento"], x["errore_strumento_mm"], x["voce"], x["dettaglio"], round(x["vera"], 1),
                 "non trovata" if x["rilevata"] is None else round(x["rilevata"], 1), err, "sì" if x["incerta"] else ""]  # fmt: skip
            w.writerow([str(c).replace(".", ",") if isinstance(c, float) else c for c in v])
