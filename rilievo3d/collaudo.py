"""Collaudo su bagni virtuali: confronta le misure ottenute con quelle vere, che nella simulazione si conoscono.

    python -m rilievo3d.collaudo 100 --cartella collaudo
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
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
# Modelli di catalogo che sono la risposta giusta per ogni oggetto dei bagni virtuali.
GIUSTI = {
    "Piatto doccia": ("piatto",), "Vasca": ("vasca",), "Lavabo": ("mobile_lavabo", "mobile_ciotola", "lavabo"), "WC": ("wc",), "Bidet": ("bidet",),
    "Termoarredo": ("termoarredo",), "Lavatrice": ("lavatrice",), "Trave": ("trave",),
}  # fmt: skip
APERTURE = {"porta": ("porta", "vano"), "finestra": ("finestra",), "specchio": ("specchio",)}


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


def _giusto(o: dict, x) -> bool:
    return x.modello.startswith(GIUSTI[o["nome"]])


def orienta(b: Bagno, r: Rilievo):
    """Rotazione (multipla di 90°) e spostamento fra coordinate vere e rilevate."""
    mis = Polygon(r.contorno)
    migliore = None
    for k in range(4):
        rot = np.round(np.array([[np.cos(k * np.pi / 2), -np.sin(k * np.pi / 2)], [np.sin(k * np.pi / 2), np.cos(k * np.pi / 2)]]))
        v = np.array(b.contorno) @ rot.T
        t = np.array(mis.bounds[:2]) - v.min(0)
        p = Polygon(v + t)
        voto = 10 * p.intersection(mis).area / p.union(mis).area
        for o in b.oggetti:
            c = rot @ [o["cx"], o["cy"]] + t
            voto += any(_giusto(o, x) and np.hypot(*(np.array(x.centro)[:2] - c)) < 0.15 for x in r.elementi)
        if migliore is None or voto > migliore[0]:
            migliore = (voto, rot, t)
    return migliore[1], migliore[2]


def confronta(b: Bagno, r: Rilievo) -> list[dict]:
    """Una riga per ogni misura: voce, vera, rilevata (None se non trovata), in mm."""
    rot, t = orienta(b, r)
    righe = []

    def riga(voce, dettaglio, vera, rilevata, incerta=False, dichiarata=None):
        righe.append(dict(voce=voce, dettaglio=dettaglio, vera=vera * 1000, rilevata=None if rilevata is None else float(rilevata) * 1000,
                          incerta=bool(incerta), dichiarata=None if dichiarata is None else dichiarata * 1000))  # fmt: skip

    riga("stanza: altezza", "", b.altezza, r.altezza)
    c = np.array(b.contorno) @ rot.T + t
    estremi = np.array([[w.a, w.b] for w in r.pareti])
    corrisponde = {}
    for i in range(len(c)):
        a, d = c[i], c[(i + 1) % len(c)]
        e = np.minimum(np.hypot(*(estremi[:, 0] - a).T) + np.hypot(*(estremi[:, 1] - d).T), np.hypot(*(estremi[:, 1] - a).T) + np.hypot(*(estremi[:, 0] - d).T))
        j = int(np.argmin(e))
        corrisponde[i] = j if e[j] < 0.3 else None
        riga("stanza: parete", f"{i + 1}", float(np.hypot(*(d - a))), r.pareti[j].lunghezza if e[j] < 0.3 else None)
    liberi = [x for x in r.elementi]
    for v in b.aperture:
        i = v["parete"]
        a, d = c[i], c[(i + 1) % len(c)]
        meta = a + (d - a) / np.hypot(*(d - a)) * (v["u0"] + v["u1"]) / 2
        x = min((x for x in liberi if x.modello.startswith(APERTURE[v["tipo"]]) and np.hypot(*(meta - (x.x, x.y))) < 0.25), key=lambda x: np.hypot(*(meta - (x.x, x.y))), default=None)
        if x is not None:
            liberi.remove(x)
        sti = x.stimate if x else []
        riga(f"{v['tipo']}: larghezza", "", v["u1"] - v["u0"], x and x.l, "l" in sti)
        riga(f"{v['tipo']}: altezza", "", v["z1"] - v["z0"], x and x.z1 - x.z0, "z1" in sti or "z0" in sti)
        if v["tipo"] != "porta":
            riga(f"{v['tipo']}: quota da terra", "", v["z0"], x and x.z0, "z0" in sti)
        riga(f"{v['tipo']}: posizione", "", 0.0, x and float((np.array([x.x, x.y]) - meta) @ (d - a) / np.hypot(*(d - a))), "l" in sti)
    for o in b.oggetti:
        p = rot @ [o["cx"], o["cy"]] + t
        x = min((x for x in liberi if _giusto(o, x) and np.hypot(*(p - np.array(x.centro)[:2])) < 0.2), key=lambda x: np.hypot(*(p - np.array(x.centro)[:2])), default=None)
        nome = o["nome"].lower()
        if x is None:
            for che in ("larghezza", "sporgenza", "altezza", "posizione", *(["tipo giusto"] if o.get("tipo") else [])):
                riga(f"{nome}: {che}", "", o["z1" if che == "altezza" else "l"], None)
            continue
        liberi.remove(x)
        if o.get("tipo"):  # la forma: un catino incassato non è una ciotola, un monoblocco non è un sospeso
            riga(f"{nome}: tipo giusto", x.modello, 0.0, 0.0 if x.modello.startswith(o["tipo"]) else None)
        largo, prof = o["l"], o.get("corpo") or o["p"]  # le maniglie dei cassetti non sono la profondità del mobile
        if x.parete is None or o["nome"] in ("Piatto doccia", "Vasca"):  # in un angolo larghezza e sporgenza sono scambiabili
            if abs(x.l - prof) + abs(x.p - largo) < abs(x.l - largo) + abs(x.p - prof):
                largo, prof = prof, largo
        riga(f"{nome}: larghezza", x.modello, largo, x.l, "l" in x.stimate, x.incertezza.get("l"))
        riga(f"{nome}: sporgenza", x.modello, prof, x.p, "p" in x.stimate, x.incertezza.get("p"))
        riga(f"{nome}: altezza", x.modello, o["piano"] or o["z1"], x.z1, "z1" in x.stimate, x.incertezza.get("z1"))
        if o["z0"] > 0.02:
            riga(f"{nome}: quota da terra", x.modello, o["z0"], x.z0, "z0" in x.stimate, x.incertezza.get("z0"))
        riga(f"{nome}: posizione", x.modello, 0.0, float((np.array(x.centro)[:2] - p) @ x.base[0]))
    return righe


def prova(argomenti) -> dict:
    seme, strumento = argomenti
    inizio = time.time()
    b = genera_bagno(seme)
    errore, note = 0.0, []
    try:
        scansioni, opz, errore = scansiona_bagno(b, strumento, seme)
        b.scena._motore = None
        opz.processi = 1
        r = elabora(scansioni, opz).rilievo
        righe, note = confronta(b, r), r.avvisi
        extra = dict(taratura_mm=round(r.taratura * 1000, 2))
    except Exception as e:  # il collaudo deve arrivare in fondo e riportare i fallimenti
        righe, extra = [dict(voce="ERRORE", dettaglio=f"{type(e).__name__}: {e}", vera=0, rilevata=None, incerta=False, dichiarata=None)], {}
    return dict(bagno=seme, strumento=strumento, errore_strumento_mm=round(errore * 1000, 2), secondi=round(time.time() - inizio), avvisi=note, righe=righe, **extra)


def collauda(semi, strumento: str, cartella: Path, processi: int = 4) -> list[dict]:
    """Un file per bagno: se si interrompe, riprende da dove era arrivato."""
    cartella.mkdir(parents=True, exist_ok=True)
    fatto = lambda s: cartella / f"{strumento}_{s:03d}.json"
    for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
        os.environ.setdefault(v, "1")
    with ProcessPoolExecutor(processi) as ex:
        lavori = [ex.submit(prova, (s, strumento)) for s in semi if not fatto(s).exists()]
        for k, f in enumerate(as_completed(lavori)):
            x = f.result()
            fatto(x["bagno"]).write_text(json.dumps(x, ensure_ascii=False), encoding="utf-8")
            print(f"{k + 1}/{len(lavori)} bagno {x['bagno']} {x['secondi']} s", flush=True)
    return [json.loads(fatto(s).read_text(encoding="utf-8")) for s in semi if fatto(s).exists()]


def riassumi(prove: list[dict]) -> list[dict]:
    """Per ogni voce: quante trovate, errore mediano, 90° percentile e massimo in mm."""
    voci: dict[str, list[dict]] = {}
    for p in prove:
        for x in p["righe"]:
            if x["voce"] != "ERRORE":
                voci.setdefault(x["voce"], []).append(x)
    tabella = []
    for voce, xs in sorted(voci.items()):
        e = np.array([x["rilevata"] - x["vera"] for x in xs if x["rilevata"] is not None])
        a = np.abs(e) if len(e) else np.array([np.nan])
        tabella.append(dict(voce=voce, misure=len(xs), trovate=len(e), errore_mediano=round(float(np.median(a)), 1), errore_90=round(float(np.percentile(a, 90)), 1),
                            errore_massimo=round(float(a.max()), 1), scarto_medio=round(float(e.mean()), 1) if len(e) else None))  # fmt: skip
    return tabella


def scrivi_csv(prove: list[dict], percorso: Path) -> None:
    with open(percorso, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["bagno", "strumento", "errore_strumento_mm", "voce", "modello", "vera_mm", "rilevata_mm", "errore_mm", "segnalata_da_verificare"])
        for p in prove:
            for x in p["righe"]:
                err = "" if x["rilevata"] is None else round(x["rilevata"] - x["vera"], 1)
                v = [p["bagno"], p["strumento"], p["errore_strumento_mm"], x["voce"], x["dettaglio"], round(x["vera"], 1), "non trovata" if x["rilevata"] is None else round(x["rilevata"], 1), err, "sì" if x["incerta"] else ""]
                w.writerow([str(c).replace(".", ",") if isinstance(c, float) else c for c in v])


def main() -> None:
    a = argparse.ArgumentParser(description="Collaudo su bagni virtuali")
    a.add_argument("quanti", type=int)
    a.add_argument("--primo", type=int, default=0)
    a.add_argument("--strumento", choices=STRUMENTI, default="unitree-l2")
    a.add_argument("--cartella", type=Path, default=Path("collaudo"))
    a.add_argument("--processi", type=int, default=4)
    x = a.parse_args()
    prove = collauda(range(x.primo, x.primo + x.quanti), x.strumento, x.cartella, x.processi)
    scrivi_csv(prove, x.cartella / f"{x.strumento}_misure.csv")
    for t in riassumi(prove):
        print(f"{t['voce']:28s} {t['trovate']:4d}/{t['misure']:<4d} mediano {t['errore_mediano']:6.1f}  90% {t['errore_90']:6.1f}  massimo {t['errore_massimo']:6.1f}  scarto {t['scarto_medio']}")


if __name__ == "__main__":
    main()
