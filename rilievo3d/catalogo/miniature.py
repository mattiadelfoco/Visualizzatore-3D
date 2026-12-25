"""Anteprime dei modelli del catalogo, disegnate con i raggi."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

import numpy as np

from . import MATERIALI, Modello, geometria, materiale
from .forme import separa

CARTELLA = Path(__file__).parent.parent / "web" / "miniature"



def disegna(m: Modello, lato=220, fitto=2) -> bytes:
    """Anteprima WEBP su fondo trasparente."""
    from embreex import rtcore_scene
    from embreex.mesh_construction import TriangleMesh
    from PIL import Image

    vv, nn, ff, cc, k = [], [], [], [], 0
    for q in geometria(m.id, m.l[1], m.p[1], m.z0, m.z1, {}, 0.8):
        v, n, f, _ = separa(q.v, q.f, q.piega)
        vv.append(v), nn.append(n), ff.append(f + k)
        k += len(v)
        cc += [MATERIALI[materiale(m, q.parte)][1]] * len(f)
    v, n, f, c = np.vstack(vv), np.vstack(nn), np.vstack(ff), np.array(cc, float)
    scena = rtcore_scene.EmbreeScene()
    TriangleMesh(scena, v[f].astype(np.float32))
    centro, raggio = (v.min(0) + v.max(0)) / 2, np.linalg.norm(np.ptp(v, 0)) / 2
    d = np.array([0.55, 1.0, 0.55]) / np.linalg.norm([0.55, 1.0, 0.55])
    a = np.cross([0, 0, 1.0], d)
    a /= np.linalg.norm(a)
    b = np.cross(d, a)
    px = lato * fitto
    x, y = np.meshgrid(np.linspace(-1, 1, px), np.linspace(1, -1, px))
    q = v - centro
    raggio = max(np.abs(q @ a).max(), np.abs(q @ b).max()) * 1.06 or raggio
    centro = centro + a * ((q @ a).max() + (q @ a).min()) / 2 + b * ((q @ b).max() + (q @ b).min()) / 2
    o = centro + d * 8 * raggio + (x.ravel()[:, None] * a + y.ravel()[:, None] * b) * raggio
    preso = scena.run(o.astype(np.float32), np.tile(-d, (len(o), 1)).astype(np.float32))
    ok = preso >= 0
    t = f[preso[ok]]
    p0, p1, p2 = (v[t[:, i]] for i in range(3))
    g = np.cross(p1 - p0, p2 - p0)
    p = o[ok] - d * (np.einsum("ij,ij->i", g, p0 - o[ok]) / np.einsum("j,ij->i", -d, g))[:, None]
    area = np.einsum("ij,ij->i", g, g)
    pesi = [np.einsum("ij,ij->i", np.cross(e1 - p, e2 - p), g) / area for e1, e2 in ((p1, p2), (p2, p0), (p0, p1))]
    nr = sum(w[:, None] * n[t[:, i]] for i, w in enumerate(pesi))
    nr /= np.linalg.norm(nr, axis=1, keepdims=True)
    luce, lato2 = np.array([0.2, 0.75, 0.9]), np.array([-0.9, 0.5, 0.2])
    luce, lato2 = luce / np.linalg.norm(luce), lato2 / np.linalg.norm(lato2)
    mezzo = (luce + d) / np.linalg.norm(luce + d)
    chiaro = 0.40 + 0.55 * np.clip(nr @ luce, 0, 1) + 0.16 * np.clip(nr @ lato2, 0, 1)
    im = np.zeros((len(o), 4))
    im[ok, :3] = np.clip(c[preso[ok]] * chiaro[:, None] + 60 * np.clip(nr @ mezzo, 0, 1)[:, None] ** 40, 0, 255)
    im[ok, 3] = 255
    foto = Image.fromarray(im.reshape(px, px, 4).astype(np.uint8), "RGBA").resize((lato, lato), Image.LANCZOS)
    b = BytesIO()
    foto.save(b, "WEBP", quality=82)
    return b.getvalue()


if __name__ == "__main__":  # rigenera le anteprime incluse nel programma
    from . import _ELENCO

    CARTELLA.mkdir(parents=True, exist_ok=True)
    for m in _ELENCO:
        if m.id != "vano":
            (CARTELLA / f"{m.id}.webp").write_bytes(disegna(m))
