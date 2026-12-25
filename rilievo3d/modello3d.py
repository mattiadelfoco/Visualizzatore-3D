"""Il modello 3D per il DWG: un blocco per elemento, un layer per materiale."""

from __future__ import annotations

from functools import lru_cache

import ezdxf
import numpy as np
from ezdxf.colors import aci2rgb

from . import catalogo
from .foglio import nome_blocco
from .scena3d import MURO, scena

QUALITA = 0.45  # suddivisione delle curve: più bassa che nei disegni 2D, il file resta leggero
SPIGOLO = np.cos(np.radians(28))  # oltre questo angolo fra due facce lo spigolo si vede
GUSCIO = {"pareti": ("3D_PARETI", 9), "rivestimento": ("3D_RIVESTIMENTO", 254), "pavimento": ("3D_PAVIMENTO", 8), "soffitto": ("3D_SOFFITTO", 254), "sezione_muri": ("3D_MURI_TAGLIO", 8), "battiscopa": ("3D_BATTISCOPA", 254)}


@lru_cache(None)
def _aci(rgb) -> int:
    """Colore AutoCAD più vicino, escluso il 7 che cambia con lo sfondo."""
    return min((i for i in range(1, 256) if i != 7), key=lambda i: sum((a - b) ** 2 for a, b in zip(aci2rgb(i), rgb)))


def _spigoli_nascosti(v, f):
    """Per ogni triangolo i lati da non disegnare: quelli in mezzo a una superficie piana o curva."""
    passo = 1e-5
    _, k = np.unique(np.round(v / passo).astype(np.int64), axis=0, return_inverse=True)
    g = k.reshape(-1)[f]
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-20)
    lati = np.stack([np.sort(g[:, [i, (i + 1) % 3]], axis=1) for i in range(3)], 1).reshape(-1, 2)
    chiave = lati[:, 0].astype(np.int64) * (g.max() + 1) + lati[:, 1]
    ordine = np.argsort(chiave, kind="stable")
    c = chiave[ordine]
    coppia = np.flatnonzero((c[1:] == c[:-1]) & np.r_[True, c[1:-1] != c[:-2]] & np.r_[c[2:] != c[1:-1], True])
    a, b = ordine[coppia], ordine[coppia + 1]
    liscio = np.einsum("ij,ij->i", n[a // 3], n[b // 3]) > SPIGOLO
    nasc = np.zeros(len(chiave), bool)
    nasc[a[liscio]] = nasc[b[liscio]] = True
    nasc = nasc.reshape(-1, 3)
    # Il quarto vertice ripete il terzo: il lato 3-4 è nullo, il 4-1 è l'ultimo del triangolo.
    return nasc[:, 0] * 1 + nasc[:, 1] * 2 + 4 + nasc[:, 2] * 8


def modello_3d(e, muro=MURO, qualita=QUALITA):
    """Disegno in millimetri: muri con i vani, pavimento, soffitto (layer spento) e un blocco per ogni elemento."""
    r = e.rilievo
    doc = ezdxf.new("R2000", setup=["linetypes"])
    doc.units = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$DIMSTYLE"] = "Standard"
    msp = doc.modelspace()

    def layer(nome, colore):
        if nome not in doc.layers:
            doc.layers.add(nome, color=colore)
        return nome

    for c in scena(r, muro, qualita):
        base = c["base"]
        if c["tipo"] == "elemento":
            nome = nome_blocco(f"{base.codice}_{base.nome}_3D")
            spazio = doc.blocks.new(nome)
        else:
            spazio = msp
        for p, mat in c["pezzi"]:
            if not len(p.f):
                continue
            if c["tipo"] == "elemento":
                rgb = tuple(int(x) for x in catalogo.MATERIALI[mat][1])
                la = layer(f"3D_{mat.upper()}", _aci(rgb))
                v = p.v
            else:
                la = layer(*GUSCIO[p.parte])
                v = p.v if base is None else base.nel_mondo(p.v)
            v = v * 1000
            nasc = _spigoli_nascosti(v, p.f)
            for t, h in zip(v[p.f].tolist(), nasc.tolist()):
                spazio.add_3dface((*t, t[2]), dxfattribs={"layer": la, "invisible_edges": h})
        if c["tipo"] == "elemento":
            msp.add_blockref(nome, (base.x * 1000, base.y * 1000, 0), dxfattribs={"layer": layer("3D_ELEMENTI", 7), "rotation": base.rotazione})
    if "3D_SOFFITTO" in doc.layers:
        doc.layers.get("3D_SOFFITTO").off()  # spento, per vedere l'interno
    x0, y0 = np.min(r.contorno, axis=0) * 1000
    x1, y1 = np.max(r.contorno, axis=0) * 1000
    doc.set_modelspace_vport(height=max(x1 - x0, y1 - y0) * 1.6, center=((x0 + x1) / 2, (y0 + y1) / 2))
    vp = doc.viewports.get("*Active")[0]
    vp.dxf.direction = (-1.0, -1.4, 1.5)
    vp.dxf.target = ((x0 + x1) / 2, (y0 + y1) / 2, r.altezza * 400)
    vp.dxf.center = (0, 0)
    return doc
