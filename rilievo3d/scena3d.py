"""La stanza in tre dimensioni: muri con spessore e vani, più gli elementi del catalogo.

Da qui partono sia la visualizzazione nel browser sia il modello 3D per il DWG.
"""

from __future__ import annotations

import numpy as np
from ezdxf.math.triangulation import mapbox_earcut_2d
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from . import catalogo
from .catalogo.forme import Pezzo, scatola, separa
from .modello import Elemento, Rilievo

MURO = 0.12  # spessore disegnato: lo scanner vede solo la faccia interna
FINITURE = {"pavimento": "gres_grigio", "pareti": "pittura_bianca", "rivestimento": "piastrelle_chiare", "altezza_rivestimento": 0.0, "soffitto": "pittura_bianca"}
SUPERFICI = {  # finiture della stanza proposte nell'interfaccia; i disegni sono in web/src/materiali.js
    "pavimento": {"gres_grigio": "Gres grigio 60×60", "gres_chiaro": "Gres sabbia 60×60", "gres_antracite": "Gres antracite 60×60", "gres_marmo": "Gres effetto marmo 60×60", "parquet_rovere": "Parquet rovere", "parquet_noce": "Parquet noce", "resina": "Resina continua"},
    "rivestimento": {"piastrelle_chiare": "Piastrelle chiare 30×60", "piastrelle_metro": "Metro bianche 10×20", "piastrelle_verdi": "Smaltate verdi 7,5×20", "piastrelle_marmo": "Effetto marmo 30×60", "piastrelle_cemento": "Effetto cemento 60×60", "mosaico": "Mosaico 2,5×2,5"},
    "pareti": {"pittura_bianca": "Bianco", "pittura_calda": "Avorio", "pittura_grigia": "Grigio", "pittura_salvia": "Salvia", "pittura_blu": "Blu polvere", "pittura_terracotta": "Terracotta"},
}
SUPERFICI["soffitto"] = SUPERFICI["pareti"]
TESSUTI = {  # materiali con un disegno: servono coordinate a grandezza naturale
    "rovere", "noce", "frassino", "marmo", "ardesia", "quarzo", "resina_grigia", "tessuto_grigio", "tessuto_chiaro", "tessuto_blu", "tessuto_verde",
}  # fmt: skip


def finiture(r: Rilievo) -> dict:
    return {**FINITURE, **r.finiture}


def spessore_vano(a, muro=MURO) -> float:
    """Quanto entra nel muro il vano di una porta o finestra."""
    p = a.profondita or 0.10
    if a.tipo == "nicchia":
        return p
    return max(p + (0.075 if a.tipo == "finestra" else 0.05), muro)


def _piano(parte, poli, verso=1, z=0.0) -> list[Pezzo]:
    """Poligono orizzontale; verso 1 = guarda in alto."""
    fuori = []
    for g in getattr(poli, "geoms", [poli]):
        if g.geom_type != "Polygon" or g.area < 1e-6:
            continue
        v, f = _triangoli(g)
        fuori.append(Pezzo(parte, np.c_[v, np.full(len(v), z)], f if verso > 0 else f[:, ::-1]))
    return fuori


def _triangoli(g: Polygon):
    v, chiavi, f = [], {}, []
    for t in mapbox_earcut_2d(list(g.exterior.coords)[:-1], [list(i.coords)[:-1] for i in g.interiors]):
        k = []
        for p in t:
            c = (round(p.x, 6), round(p.y, 6))
            if c not in chiavi:
                chiavi[c] = len(v)
                v.append((p.x, p.y))
            k.append(chiavi[c])
        a, b, c = (np.array(v[i]) for i in k)
        if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0:
            k = k[::-1]
        f.append(k)
    return np.array(v), np.array(f, int).reshape(-1, 3)


def _verticale(parte, poli, y=0.0) -> list[Pezzo]:
    """Poligono nel piano (x, z) che guarda verso +y."""
    fuori = []
    for p in _piano(parte, poli):
        v = np.c_[p.v[:, 0], np.full(len(p.v), y), p.v[:, 1]]
        fuori.append(Pezzo(parte, v, p.f[:, ::-1]))
    return fuori


def vani(r: Rilievo, w, muro=MURO) -> list[tuple]:
    """(u0, u1, z0, z1, quanto entra nel muro, apertura) dei buchi della parete.

    Segue le misure dell'elemento messo nel vano, che l'utente può aver corretto.
    """
    fuori = []
    for a in w.aperture:
        if a.tipo == "specchio":
            continue
        e = next((x for x in r.elementi if x.origine == a.codice), None)
        if e is not None and e.escluso:
            continue
        if e is None:
            fuori.append((a.u0, a.u1, a.z0, a.z1, spessore_vano(a, muro), a))
        else:
            u = float((np.array([e.x, e.y]) - w.a) @ w.direzione)
            fuori.append((u - e.l / 2, u + e.l / 2, e.z0, e.z1, spessore_vano(a, muro), a))
    return fuori


def guscio(r: Rilievo, muro=MURO) -> list[tuple[str, Elemento | None, list[Pezzo]]]:
    """Pavimento, soffitto e pareti. Le pareti sono nel loro riferimento (x lungo la parete)."""
    fin = finiture(r)
    stanza = Polygon(r.contorno)
    soglie = []
    fuori = []
    hr = float(fin["altezza_rivestimento"] or 0)
    for w in r.pareti:
        base = Elemento(w.codice, "", w.codice, w.lunghezza, muro, 0, r.altezza, *map(float, w.a), float(np.degrees(np.arctan2(*w.direzione[::-1]))))
        buchi = vani(r, w, muro)
        faccia = box(0, 0, w.lunghezza, r.altezza).difference(unary_union([box(u0, z0 - (0.01 if z0 < 0.02 else 0), u1, z1) for u0, u1, z0, z1, _, _ in buchi]))
        pezzi = []
        if hr > 0.02:
            pezzi += _verticale("rivestimento", faccia.intersection(box(-1, 0, 99, hr)))
            if hr < r.altezza - 0.02:
                pezzi += _verticale("pareti", faccia.intersection(box(-1, hr, 99, 99)))
        else:
            pezzi += _verticale("pareti", faccia)
        for u0, u1, z0, z1, prof, a in buchi:
            z = max(z0, 0.0)
            # Spallette, architrave e davanzale.
            v = np.array([[u0, 0, z], [u0, -prof, z], [u0, -prof, z1], [u0, 0, z1], [u1, 0, z], [u1, -prof, z], [u1, -prof, z1], [u1, 0, z1]], float)
            f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [3, 7, 6], [3, 6, 2]]
            if z0 > 0.02:
                f += [[0, 1, 5], [0, 5, 4]]
            else:
                q = base.nel_mondo(np.array([[u0, 0.002], [u1, 0.002], [u1, -prof], [u0, -prof]]))
                soglie.append(Polygon(q))
            pezzi.append(Pezzo("pareti", v, _verso_dentro(v, np.array(f), np.array([(u0 + u1) / 2, -prof / 2, (z + z1) / 2]))))
            if a.tipo == "nicchia":
                pezzi += _verticale("pareti", box(u0, z, u1, z1), -prof)
        if hr <= 0.02:
            pezzi += _battiscopa(r, w, buchi)
        fuori.append((w.codice, base, pezzi))
    pav = unary_union([stanza, *soglie])
    fuori.append(("pavimento", None, _piano("pavimento", pav)))
    fuori.append(("soffitto", None, _piano("soffitto", stanza, -1, r.altezza)))
    for (_, base, pezzi), w, (a, b) in zip(fuori, r.pareti, _teste(r, muro)):  # spessore del muro visto dall'alto
        d, n = w.direzione, w.normale_interna
        q = np.array([w.a, w.b, b, a]) - np.array(w.a)
        pezzi += _piano("sezione_muri", Polygon(np.c_[q @ d, q @ n]), 1, r.altezza)
    return fuori


def _teste(r: Rilievo, muro) -> list[tuple[np.ndarray, np.ndarray]]:
    """Spigoli esterni di ogni parete."""
    n = len(r.pareti)
    esterni = []
    for i, w in enumerate(r.pareti):
        v, a = r.pareti[i - 1], np.array(w.a)
        n0, n1 = v.normale_interna, w.normale_interna
        m = np.array([n0, n1])
        ok = abs(np.linalg.det(m)) > 0.05
        esterni.append(a + (np.linalg.solve(m, [-muro, -muro]) if ok else -n1 * muro))
    return [(esterni[i], esterni[(i + 1) % n]) for i in range(n)]


def _verso_dentro(v, f, centro):
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    gira = np.einsum("ij,ij->i", n, centro - v[f].mean(1)) < 0
    f = f.copy()
    f[gira] = f[gira][:, ::-1]
    return f


def _battiscopa(r, w, buchi) -> list[Pezzo]:
    tratti = [(0.0, w.lunghezza)]
    for u0, u1, z0, *_ in buchi:
        if z0 < 0.08:
            tratti = [x for a, b in tratti for x in ((a, min(b, u0 - 0.07)), (max(a, u1 + 0.07), b)) if x[1] - x[0] > 0.02]
    for e in r.visibili:  # dietro a mobili e sanitari addossati non si vede
        if e.parete == w.codice and e.z0 < 0.08 and e.modello not in ("ingombro", "tavolo", "sedia"):
            u = float((np.array([e.x, e.y]) - w.a) @ w.direzione)
            tratti = [x for a, b in tratti for x in ((a, min(b, u - e.l / 2)), (max(a, u + e.l / 2), b)) if x[1] - x[0] > 0.02]
    return [scatola("battiscopa", a, b, 0, 0.010, 0, 0.075, 0.0005, 0.002) for a, b in tratti]


def pezzi_elemento(e: Elemento, muro=MURO, qualita=1.0) -> tuple[Pezzo, ...]:
    opz = dict(e.opzioni)
    if catalogo.modello(e.modello).ambiente == "serramenti":
        opz.setdefault("muro", round(max(muro, e.p + 0.05), 3))
    return catalogo.geometria(e.modello, e.l, e.p, e.z0, e.z1, opz, qualita)


def scena(r: Rilievo, muro=MURO, qualita=1.0) -> list[dict]:
    """Tutti i corpi: codice, riferimento, e i pezzi con il loro materiale."""
    fin = finiture(r)
    fuori = []
    for codice, base, pezzi in guscio(r, muro):
        mat = {"pareti": fin["pareti"], "rivestimento": fin["rivestimento"], "pavimento": fin["pavimento"], "soffitto": fin["soffitto"], "sezione_muri": "taglio", "battiscopa": "laccato_bianco"}
        fuori.append(dict(codice=codice, tipo="guscio", base=base, pezzi=[(p, mat[p.parte]) for p in pezzi]))
    for e in r.visibili:
        m = catalogo.modello(e.modello)
        fuori.append(dict(codice=e.codice, tipo="elemento", base=e, pezzi=[(p, catalogo.materiale(m, p.parte, e.finiture)) for p in pezzi_elemento(e, muro, qualita)]))
    return fuori


# --- Per il browser ---------------------------------------------------------------------------


def _coordinate(p: Pezzo, materiale: str, v, n, f):
    """Coordinate del disegno (metri), proiettate dalla direzione più frontale."""
    if materiale in TESSUTI or p.parte in ("pavimento", "rivestimento", "pareti", "soffitto", "sezione_muri"):
        nf = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        asse = np.abs(nf).argmax(1)
        chiave = f * 3 + asse[:, None]
        nuovi, inv = np.unique(chiave, return_inverse=True)
        k, a = nuovi // 3, nuovi % 3
        v, n, f = v[k], n[k], inv.reshape(f.shape)
        uv = np.where((a == 0)[:, None], v[:, [1, 2]], np.where((a == 1)[:, None], v[:, [0, 2]], v[:, [0, 1]]))
        # La venatura segue il lato lungo del pezzo.
        d = np.ptp(p.v, axis=0)
        lungo = int(d.argmax())
        ruota = ((lungo == 2) & (a != 2)) | ((lungo == 1) & (a == 2))
        if materiale in ("rovere", "noce", "frassino") and p.parte != "pavimento":
            uv[ruota] = uv[ruota][:, ::-1]
            uv = uv + (float(p.v[0].sum() * 7.3) % 3.0)  # ogni pezzo ha la sua venatura
        return v, n, f, uv
    return v, n, f, np.zeros((len(v), 2))


def per_browser(r: Rilievo, muro=MURO) -> tuple[dict, bytes]:
    """Descrizione e dati binari (posizioni, normali, coordinate, indici) dei corpi della scena."""
    corpi, blocchi, qui = [], [], 0

    def aggiungi(a):
        nonlocal qui
        b = a.tobytes()
        inizio, qui = qui, qui + len(b)
        blocchi.append(b)
        return inizio

    for c in scena(r, muro):
        gruppi: dict[tuple, list] = {}
        for p, mat in c["pezzi"]:
            if len(p.f):
                v, n, f, _ = separa(p.v, p.f, p.piega)
                gruppi.setdefault((mat, p.parte), []).append(_coordinate(p, mat, v, n, f))
        reticoli = []
        for (mat, parte), dati in gruppi.items():
            salto = np.cumsum([0, *(len(d[0]) for d in dati)])
            v, n, uv = (np.vstack([d[i] for d in dati]).astype("<f4") for i in (0, 1, 3))
            f = np.vstack([d[2] + s for d, s in zip(dati, salto)]).astype("<u4")
            reticoli.append(dict(materiale=mat, parte=parte, vertici=len(v), triangoli=len(f), v=aggiungi(v), n=aggiungi(n), uv=aggiungi(uv), f=aggiungi(f)))
        b = c["base"]
        d = dict(codice=c["codice"], tipo=c["tipo"], x=0.0, y=0.0, rotazione=0.0, reticoli=reticoli)
        if b is not None:
            d.update(x=b.x, y=b.y, rotazione=b.rotazione)
        if c["tipo"] == "elemento":
            d.update(nome=b.nome, modello=b.modello, l=b.l, p=b.p, z0=b.z0, z1=b.z1, parete=b.parete, serramento=catalogo.modello(b.modello).ambiente == "serramenti")
        corpi.append(d)
    finestre = [
        dict(parete=w.codice, u0=u0, u1=u1, z0=z0, z1=z1, prof=prof)
        for w in r.pareti for u0, u1, z0, z1, prof, a in vani(r, w, muro) if a.tipo == "finestra"
    ]  # fmt: skip
    stanza = Polygon(r.contorno)
    info = dict(altezza=r.altezza, contorno=[list(map(float, q)) for q in r.contorno], pareti=[dict(codice=w.codice, a=list(w.a), b=list(w.b)) for w in r.pareti],
                finestre=finestre, stazione=list(map(float, r.stazioni[0])) if r.stazioni else [*stanza.representative_point().coords[0], 1.5], corpi=corpi)  # fmt: skip
    return info, b"".join(blocchi)
