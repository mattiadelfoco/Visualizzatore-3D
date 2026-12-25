"""Scanner virtuale: genera scansioni di una stanza di cui si conoscono le misure.

Serve per provare il programma senza hardware e, nei test, per confrontare le
misure ottenute con quelle vere.
"""

from __future__ import annotations

import numpy as np

from .modello import Scansione


MATERIALI = {"opaco": 0, "vetro": 1, "specchio": 2, "lucido": 3}


class Scena:
    """Superfici come triangoli, ciascuna con il suo materiale."""

    def __init__(self):
        self.pezzi: list[tuple[np.ndarray, np.ndarray, str, str]] = []  # vertici, triangoli, materiale, nome
        self._motore = None

    def reticolo(self, v, f, materiale="opaco", nome=""):
        self.pezzi.append((np.asarray(v, float), np.asarray(f, int), materiale, nome))
        self._motore = None

    def rettangolo(self, o, u, v, materiale="opaco", nome=""):
        o, u, v = (np.array(x, float) for x in (o, u, v))
        if np.linalg.norm(np.cross(u, v)) > 1e-12:
            self.reticolo([o, o + u, o + u + v, o + v], [[0, 1, 2], [0, 2, 3]], materiale, nome)

    def scatola(self, cx, cy, lx, ly, z0, z1, rot=0.0, materiale="opaco", nome=""):
        """Parallelepipedo con centro in pianta, lati, quote e rotazione in gradi."""
        a = np.radians(rot)
        ex = np.array([np.cos(a), np.sin(a), 0]) * lx
        ey = np.array([-np.sin(a), np.cos(a), 0]) * ly
        ez = np.array([0, 0, z1 - z0])
        o = np.array([cx, cy, z0]) - ex / 2 - ey / 2
        for base, u, v in ((o, ex, ey), (o + ez, ex, ey), (o, ex, ez), (o + ey, ex, ez), (o, ey, ez), (o + ex, ey, ez)):
            self.rettangolo(base, u, v, materiale, nome)

    def cilindro(self, cx, cy, r, z0, z1, materiale="opaco", nome=""):
        from .sanitari import tubo

        v, f = tubo([(cx, cy, z0), (cx, cy, z1)], r, 120)
        self.reticolo(v, f, materiale, nome)

    def appoggia(self, pezzi, a, direzione, u, materiale="opaco", nome="", distacco=0.0):
        """Mette a parete un oggetto di `sanitari`; a e direzione definiscono la parete."""
        d = np.array(direzione, float)
        n = np.array([-d[1], d[0]])
        for v, f in pezzi:
            xy = np.asarray(a) + np.outer(v[:, 0] + u, d) + np.outer(v[:, 1] + distacco, n)
            self.reticolo(np.c_[xy, v[:, 2]], f, materiale, nome)

    def stanza(self, contorno, h, aperture=(), materiale="opaco"):
        """Pareti (contorno antiorario), pavimento e soffitto.

        aperture: (indice parete, u0, u1, z0, z1, profondità, chiusura) con
        chiusura in {"aperta", "porta", "vetro"}.
        """
        c = np.array(contorno, float)
        for i in range(len(c)):
            a, b = c[i], c[(i + 1) % len(c)]
            lung = np.hypot(*(b - a))
            d = np.array([*(b - a) / lung, 0])
            fuori = np.array([d[1], -d[0], 0])
            p = np.array([*a, 0.0])
            z = np.array([0, 0, 1.0])
            u_prec = 0.0
            for _, u0, u1, z0, z1, prof, chiusura in sorted(x for x in aperture if x[0] == i):
                self.rettangolo(p + d * u_prec, d * (u0 - u_prec), z * h, materiale)
                if z0 > 0:
                    self.rettangolo(p + d * u0, d * (u1 - u0), z * z0, materiale)
                self.rettangolo(p + d * u0 + z * z1, d * (u1 - u0), z * (h - z1), materiale)
                q = p + d * u0 + z * z0
                self.rettangolo(q, fuori * prof, z * (z1 - z0))
                self.rettangolo(q + d * (u1 - u0), fuori * prof, z * (z1 - z0))
                self.rettangolo(q, d * (u1 - u0), fuori * prof)
                self.rettangolo(q + z * (z1 - z0), d * (u1 - u0), fuori * prof)
                if chiusura != "aperta":
                    self.rettangolo(q + fuori * prof, d * (u1 - u0), z * (z1 - z0), "vetro" if chiusura == "vetro" else "opaco")
                else:  # corridoio oltre la porta
                    o = p + d * (u0 - 1.0) + fuori * prof
                    self.rettangolo(o, d * (u1 - u0 + 2), fuori * 1.3)
                    self.rettangolo(o + z * h, d * (u1 - u0 + 2), fuori * 1.3)
                    self.rettangolo(o + fuori * 1.3, d * (u1 - u0 + 2), z * h)
                u_prec = u1
            self.rettangolo(p + d * u_prec, d * (lung - u_prec), z * h, materiale)
        from shapely import constrained_delaunay_triangles
        from shapely.geometry import Polygon

        tri = np.array([np.array(t.exterior.coords)[:3] for t in constrained_delaunay_triangles(Polygon(c)).geoms])
        for quota, mat in ((0.0, materiale), (h, "opaco")):
            v = np.c_[tri.reshape(-1, 2), np.full(len(tri) * 3, quota)]
            self.reticolo(v, np.arange(len(v)).reshape(-1, 3), mat)

    # --- Raggi ---------------------------------------------------------------------------

    def _prepara(self):
        if self._motore is not None:
            return self._motore
        from embreex import rtcore_scene
        from embreex.mesh_construction import TriangleMesh

        tutti = []
        for quali in (lambda m: True, lambda m: m != "specchio"):  # la seconda serve ai raggi già riflessi
            tri = np.vstack([v[f] for v, f, m, _ in self.pezzi if quali(m)])
            mat = np.concatenate([np.full(len(f), MATERIALI[m], np.int8) for _, f, m, _ in self.pezzi if quali(m)])
            scena = rtcore_scene.EmbreeScene()
            TriangleMesh(scena, tri.astype(np.float32))
            nn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
            nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-15)
            tutti.append((scena, mat, nn, np.einsum("ij,ij->i", nn, tri[:, 0])))
        self._motore = tutti
        return tutti

    def _colpisci(self, o, dirs, senza_specchi=False):
        """Distanza, materiale, incidenza e normale della prima superficie incontrata."""
        scena, mat, nn, d = self._prepara()[int(senza_specchi)]
        o = np.broadcast_to(np.asarray(o, float), dirs.shape)
        k = scena.run(o.astype(np.float32), dirs.astype(np.float32), query="INTERSECT")
        ok = k >= 0
        t = np.full(len(dirs), np.inf)
        n = nn[k]
        den = np.einsum("ij,ij->i", dirs, n)
        with np.errstate(divide="ignore", invalid="ignore"):  # distanza ricalcolata in doppia precisione
            t[ok] = ((d[k] - np.einsum("ij,ij->i", o, n)) / den)[ok]
        t[t < 1e-4] = np.inf
        return t, np.where(ok, mat[k], 0), np.abs(den), n

    def scansiona(
        self, origine, nome="scansione", passo_gradi=0.12, rumore=0.002, semisfera=None, seme=0, errore_distanza=0.0, divergenza=0.0004
    ) -> Scansione:
        """Lancia i raggi e restituisce i punti in coordinate della scena.

        semisfera: direzione dell'asse del sensore se vede solo mezza sfera (L2).
        errore_distanza: scostamento costante dello strumento, aggiunto a ogni misura.
        divergenza: larghezza del raggio in radianti; sugli spigoli le distanze si mescolano.

        Specchi: il raggio rimbalza e lo scanner vede una stanza fantasma dietro la
        parete. Superfici lucide: ritorni persi agli angoli radenti, più rumore e
        una piccola parte di raggi riflessi. Vetro: il raggio passa oltre.
        """
        rng = np.random.default_rng(seme)
        if semisfera is None:  # testa rotante: righe in verticale, giro in orizzontale
            az = np.radians(np.arange(0, 360, passo_gradi) + rng.uniform(0, passo_gradi))
            el = np.radians(np.arange(-62, 90, passo_gradi))  # sotto il treppiede è cieco
            # Vicino allo zenit le righe si addensano: se ne tiene una parte.
            aa, ee = (x.ravel() for x in np.meshgrid(az, el, indexing="ij"))
            tieni = rng.random(len(ee)) < np.maximum(np.cos(ee) * 3, 0.02)
            aa, ee = aa[tieni], ee[tieni]
            dirs = np.stack([np.cos(ee) * np.cos(aa), np.cos(ee) * np.sin(aa), np.sin(ee)], 1)
        else:
            n = int(4 * np.pi / np.radians(passo_gradi) ** 2)
            k = np.arange(n) + 0.5
            zz = 1 - 2 * k / n
            fi = np.pi * (1 + 5**0.5) * k + rng.uniform(0, 2 * np.pi)
            rr = np.sqrt(1 - zz**2)
            dirs = np.stack([rr * np.cos(fi), rr * np.sin(fi), zz], 1)
            asse = np.array(semisfera, float)
            dirs = dirs[dirs @ (asse / np.linalg.norm(asse)) > 0]
        o = np.array(origine, float)
        t = self._ritorni(o, dirs, rng, rumore, errore_distanza, divergenza)
        visti = np.isfinite(t)
        return Scansione(nome, o + dirs[visti] * t[visti, None], o)

    def distanze(self, origine, dirs, rumore=0.010, errore_distanza=0.0, divergenza=0.003, seme=0) -> np.ndarray:
        """Distanza letta lungo ogni raggio; inf dove non torna nulla."""
        return self._ritorni(np.array(origine, float), np.asarray(dirs, float), np.random.default_rng(seme), rumore, errore_distanza, divergenza)

    def _ritorni(self, o, dirs, rng, rumore, errore_distanza, divergenza) -> np.ndarray:
        t, mat, inc, norm = self._colpisci(o, dirs)
        if divergenza:  # il raggio ha una sezione: sui bordi colpisce due superfici
            d2 = dirs + rng.normal(0, divergenza, dirs.shape)
            d2 /= np.linalg.norm(d2, axis=1, keepdims=True)
            t2, m2, *_ = self._colpisci(o, d2)
            misti = np.flatnonzero(np.isfinite(t) & np.isfinite(t2) & (mat % 3 == 0) & (m2 % 3 == 0) & (np.abs(t - t2) > 0.02))
            quota = rng.random(len(misti)).clip(0.0, 0.6)
            t[misti] += (t2[misti] - t[misti]) * np.where(quota > 0.3, quota, 0)
        caso = rng.random(len(dirs))

        vetro = np.flatnonzero((mat == MATERIALI["vetro"]) & (caso > 0.04))
        if len(vetro):  # attraversa la lastra e colpisce ciò che c'è dietro
            t2, m2, i2, n2 = self._colpisci(o + dirs[vetro] * (t[vetro, None] + 1e-3), dirs[vetro])
            t[vetro] = np.where(m2 == MATERIALI["vetro"], np.inf, t[vetro] + 1e-3 + t2)
            mat[vetro], inc[vetro], norm[vetro] = m2, i2, n2
        lucido = mat == MATERIALI["lucido"]
        riflessi = np.flatnonzero(((mat == MATERIALI["specchio"]) & (caso > 0.02)) | (lucido & (caso < 0.03)))
        if len(riflessi):
            d = dirs[riflessi]
            d2 = d - 2 * np.einsum("ij,ij->i", d, norm[riflessi])[:, None] * norm[riflessi]
            t2, *_ = self._colpisci(o + d * t[riflessi, None] + d2 * 1e-3, d2, senza_specchi=True)
            t[riflessi] += t2
        persi = lucido & (rng.random(len(dirs)) > np.clip(inc / 0.35, 0.05, 1.0))
        t[persi] = np.inf
        visti = np.isfinite(t)
        sigma = rumore * np.where(lucido[visti], 1.5, 1.0)
        letti = t[visti] + errore_distanza + rng.normal(0, 1, visti.sum()) * sigma
        # Pochi punti sparsi a caso, come sulle cromature.
        spuri = rng.random(len(letti)) < 5e-4
        letti[spuri] *= rng.uniform(0.3, 1.0, spuri.sum())
        t[visti] = letti
        return t


# Stanza dimostrativa: a L, con arredo comune. Le misure sono quelle vere.
CONTORNO_DEMO = [(0, 0), (5.6, 0), (5.6, 3.0), (4.2, 3.0), (4.2, 4.4), (0, 4.4)]
ALTEZZA_DEMO = 2.70
APERTURE_DEMO = [
    (0, 0.45, 1.35, 0.0, 2.10, 0.12, "aperta"),
    (1, 0.90, 2.30, 0.95, 2.35, 0.22, "vetro"),
    (4, 2.90, 3.70, 0.0, 2.10, 0.07, "porta"),
]
OGGETTI_DEMO = {
    "armadio": (0.30, 2.60, 0.60, 1.80, 2.20),
    "letto": (3.40, 3.40, 1.60, 2.00, 0.50),
    "tavolo": (3.70, 0.95, 1.40, 0.80, 0.75),
    "sgabello": (1.90, 0.60, 0.40, 0.40, 0.46),
    "poltrona": (1.80, 3.95, 0.80, 0.90, 0.80),
}


def scena_demo() -> Scena:
    s = Scena()
    s.stanza(CONTORNO_DEMO, ALTEZZA_DEMO, APERTURE_DEMO)
    s.scatola(0.30, 2.60, 0.60, 1.80, 0, 2.20)  # armadio contro la parete sinistra
    s.scatola(3.40, 3.40, 1.60, 2.00, 0, 0.50)  # letto con la testa alla parete alta
    s.scatola(3.70, 0.95, 1.40, 0.80, 0.71, 0.75)  # tavolo: piano e quattro gambe
    for dx in (-0.64, 0.64):
        for dy in (-0.34, 0.34):
            s.scatola(3.70 + dx, 0.95 + dy, 0.06, 0.06, 0, 0.71)
    s.cilindro(1.90, 0.60, 0.20, 0, 0.46)  # sgabello tondo
    s.scatola(1.80, 3.85, 0.80, 0.70, 0, 0.42)  # poltrona: seduta e schienale
    s.scatola(1.80, 4.30, 0.80, 0.20, 0, 0.80)
    return s


def scansione_demo(rumore=0.004, passo_gradi=0.36, ruota=0.0) -> list[Scansione]:
    """Una sola ripresa dal centro della stanza, come con uno scanner a 360°."""
    s = scena_demo().scansiona((2.35, 2.05, 1.50), "stanza demo", passo_gradi, rumore)
    return [in_coordinate_scanner(s, ruota)]


def in_coordinate_scanner(s: Scansione, ruota: float, inclina: float = 0.0) -> Scansione:
    """Riporta i punti nel riferimento dello strumento (origine nello scanner)."""
    a, b = np.radians(ruota), np.radians(inclina)
    rz = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
    rx = np.array([[1, 0, 0], [0, np.cos(b), -np.sin(b)], [0, np.sin(b), np.cos(b)]])
    m = np.eye(4)
    m[:3, :3] = rx @ rz
    m[:3, 3] = -m[:3, :3] @ s.origine
    return s.trasformata(m)
