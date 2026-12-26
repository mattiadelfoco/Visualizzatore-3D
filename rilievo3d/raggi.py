"""Rifinitura delle misure sui singoli raggi dello scanner.

Ripulire la nuvola aiuta a riconoscere gli oggetti, ma ne arrotonda e ne stringe i bordi. Le misure
finali si prendono quindi dai ritorni originali: per ogni raggio si calcola la distanza che avrebbe
letto se la stanza fosse fatta come il modello, e si correggono misure e forma finché le distanze
previste e quelle lette coincidono. Contano anche i raggi che passano accanto all'oggetto e finiscono
sul muro: sono loro a dire con precisione dove l'oggetto finisce.
"""

from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool
from contextlib import contextmanager
from dataclasses import dataclass, replace
from multiprocessing import get_context

import numpy as np

from . import catalogo
from .catalogo.forme import SAGOMA, sagomato
from .linee import rasterizza
from .modello import Elemento, Rilievo

TAGLIO = 3.0  # oltre tre scarti tipici un raggio conta sempre meno
FORMA = 0.003  # il modello di catalogo non è mai identico all'oggetto vero, metri
MARGINE = 0.07
# Errore che resta oltre a quello statistico dei raggi (bordi sfumati, forma vera diversa da quella di catalogo),
# in metri e come scarto tipico, osservato confrontando i bagni simulati con uno scanner da ±9 mm sul singolo punto.
RESIDUO = {"l": 0.0036, "p": 0.0018, "z0": 0.0042, "z1": 0.0019}
NOMINALE = 0.002  # quanto può scostarsi un prodotto dalla sua misura di commercio, oltre all'incertezza del rilievo

# Di quanto le misure possono allontanarsi dal valore di partenza (scarto tipico, metri).
GIOCO = {"u": 0.02, "l": 0.02, "p": 0.02, "z0": 0.012, "z1": 0.015}
# Di quanto si prova a muovere ogni misura, giro per giro: prima si cerca in largo con pochi raggi, poi si affina con tutti.
LARGHI = (0.012, 0.010, 0.008, 0.007, 0.006, 0.005)
FINI = (0.004, 0.003, 0.003, 0.002, 0.002, 0.0015)
LIBERTA = 0.05  # la sagoma rilevata si scosta dal catalogo di qualche punto percentuale
TRASPARENTI = {"lastra", "box_doccia"}
SALTA = {"placca", "vano", "porta", "porta_scorrevole", "finestra", "box_doccia", "colonna_doccia", "trave", "ingombro", "specchio", "specchio_contenitore"}


@dataclass
class Fascio:
    """I raggi che guardano verso l'elemento, nel riferimento dell'elemento."""

    o: np.ndarray  # (N, 3) origini
    d: np.ndarray  # (N, 3) direzioni
    r: np.ndarray  # (N,) distanze lette
    sigma: np.ndarray  # (N,) rumore della ripresa
    sfondo: np.ndarray  # (N,) distanza che si leggerebbe senza l'elemento

    def sfoltito(self, quanti) -> "Fascio":
        if len(self.r) <= quanti:
            return self
        k = np.random.default_rng(0).choice(len(self.r), quanti, replace=False)
        return Fascio(self.o[k], self.d[k], self.r[k], self.sigma[k], self.sfondo[k])


def _colpiti(v, f, o, d):
    """Distanza a cui ogni raggio incontra il reticolo (inf se lo manca) e triangolo colpito."""
    try:
        from embreex import rtcore_scene
        from embreex.mesh_construction import TriangleMesh
    except ImportError:
        return _colpiti_senza_embree(v, f, o, d)
    scena = rtcore_scene.EmbreeScene()
    TriangleMesh(scena, v[f].astype(np.float32))
    k = scena.run(o.astype(np.float32), d.astype(np.float32))
    t = np.full(len(d), np.inf)
    ok = k >= 0
    a, b, c = (v[f[k[ok], i]] for i in range(3))
    n = np.cross(b - a, c - a)
    giu = np.einsum("ij,ij->i", n, d[ok])
    t[ok] = np.where(np.abs(giu) > 1e-15, np.einsum("ij,ij->i", n, a - o[ok]) / np.where(np.abs(giu) > 1e-15, giu, 1), np.inf)
    return t, k


def _colpiti_senza_embree(v, f, o, d, passo=0.0014):
    """Lo stesso risultato, più lentamente, disegnando il reticolo visto da ogni posizione dello scanner."""
    t, k = np.full(len(d), np.inf), np.full(len(d), -1)
    for centro in np.unique(o, axis=0):
        qui = np.flatnonzero((o == centro).all(1))
        z = d[qui].mean(0)
        z /= np.linalg.norm(z)
        a = np.cross([0, 0, 1.0], z) if abs(z[2]) < 0.95 else np.cross([1.0, 0, 0], z)
        a /= np.linalg.norm(a)
        assi = np.array([a, np.cross(z, a), z])
        dd = d[qui] @ assi.T
        qui, dd = qui[dd[:, 2] > 0.1], dd[dd[:, 2] > 0.1]
        uv = dd[:, :2] / dd[:, 2:]
        lo = uv.min(0)
        nc, nr = ((uv.max(0) - lo) / passo).astype(int) + 2
        q = (v - centro) @ assi.T
        buoni = np.flatnonzero((q[:, 2] > 0.06)[f].all(1))
        zz = np.maximum(q[:, 2], 1e-3)
        _, quale = rasterizza(np.c_[q[:, 0] / zz, q[:, 1] / zz, -1 / zz], f[buoni], lo[0], lo[1], nr, nc, passo)
        j = quale[((uv[:, 1] - lo[1]) / passo).astype(int) * nc + ((uv[:, 0] - lo[0]) / passo).astype(int)]
        qui, j = qui[j >= 0], buoni[j[j >= 0]]
        a, b, c = (v[f[j, i]] for i in range(3))
        n = np.cross(b - a, c - a)
        giu = np.einsum("ij,ij->i", n, d[qui])
        t[qui] = np.where(np.abs(giu) > 1e-15, np.einsum("ij,ij->i", n, a - centro) / np.where(np.abs(giu) > 1e-15, giu, 1), np.inf)
        k[qui] = j
    return t, k


def _locali(x: Elemento):
    d, n, o = x.base
    m = np.array([[*d, 0], [*n, 0], [0, 0, 1.0]])
    return m, np.array([*o, 0.0])


class Raggi:
    """Tutti i raggi del rilievo, con le distanze lette davvero."""

    def __init__(self, e, massimo=1_500_000):
        self.r: Rilievo = e.rilievo
        self.riprese = []
        rng = np.random.default_rng(0)
        for s in e.scansioni:
            if s.origine is None:
                continue
            p = s.grezzi if s.grezzi is not None else s.punti
            if len(p) > massimo:
                p = p[np.sort(rng.choice(len(p), massimo, replace=False))]
            d = np.asarray(p, float) - s.origine
            r = np.linalg.norm(d, axis=1)
            ok = r > 0.05
            self.riprese.append((np.asarray(s.origine, float), (d[ok] / r[ok, None]), r[ok], max(s.rumore, 0.0015)))

    def guscio(self, o, d):
        """Distanza di pareti, pavimento e soffitto lungo i raggi."""
        t = np.full(len(d), np.inf)
        with np.errstate(divide="ignore", invalid="ignore"):
            for z in (0.0, self.r.altezza):
                k = (z - o[2]) / d[:, 2]
                t = np.where((k > 0.05) & (k < t), k, t)
            for w in self.r.pareti:
                n = w.normale_interna
                giu = d[:, :2] @ n
                k = ((np.array(w.a) - o[:2]) @ n) / giu
                u = (o[:2] + d[:, :2] * k[:, None] - w.a) @ w.direzione
                ok = (giu < 0) & (k > 0.05) & (k < t) & (u > -0.01) & (u < w.lunghezza + 0.01)
                for a in w.aperture:  # nel vano di porte e finestre il raggio va più lontano
                    if a.tipo != "specchio":
                        z = o[2] + d[:, 2] * k
                        ok &= ~((u > a.u0) & (u < a.u1) & (z > a.z0) & (z < a.z1))
                t = np.where(ok, k, t)
        return t

    def verso(self, x: Elemento, scatola, altri, massimo=24_000, vetri=()) -> Fascio | None:
        """I raggi che passano per la scatola attorno all'elemento.

        altri: elementi vicini, che fermano i raggi; vetri: quelli trasparenti, che ne fermano solo una parte.
        """
        m, base = _locali(x)
        lo, hi = np.array(scatola[0], float), np.array(scatola[1], float)
        lo[1] = max(lo[1], 0.0)
        fuori = []
        for o, d, r, sigma in self.riprese:
            o_ = m @ (o - base)
            dd = d @ m.T
            with np.errstate(divide="ignore", invalid="ignore"):
                t0, t1 = (lo - o_) / dd, (hi - o_) / dd
            entra, esce = np.minimum(t0, t1).max(1), np.maximum(t0, t1).min(1)
            k = np.flatnonzero((esce > np.maximum(entra, 0.0)))
            quota = massimo // max(len(self.riprese), 1)
            if len(k) > quota:
                k = np.random.default_rng(len(fuori)).choice(k, quota, replace=False)
            if len(k):
                fuori.append((np.repeat(o_[None], len(k), 0), dd[k], r[k], np.full(len(k), sigma), self.guscio(o, d[k])))
        if not fuori:
            return None
        fascio = Fascio(*(np.concatenate(y) for y in zip(*fuori)))
        if altri:
            n = np.cumsum([0, *(len(v) for v, _ in altri)])
            t, _ = _colpiti(np.vstack([v for v, _ in altri]), np.vstack([f + k for (_, f), k in zip(altri, n)]), fascio.o, fascio.d)
            fascio.sfondo = np.minimum(fascio.sfondo, np.where(t > 0.02, t, np.inf))
        for v, f in vetri:  # chi si è fermato sul vetro non dice niente di quello che c'è dietro
            t, _ = _colpiti(v, f, fascio.o, fascio.d)
            passa = ~(np.abs(fascio.r - t) < 4 * fascio.sigma + 0.01)
            fascio = Fascio(*(getattr(fascio, k)[passa] for k in ("o", "d", "r", "sigma", "sfondo")))
        return fascio


MISURE = ("u", "l", "p", "z0", "z1")
PIEGHE = tuple(f"s{k}" for k in range(SAGOMA))


class Forma:
    """Il modello di catalogo come funzione delle sue misure e della sua sagoma."""

    def __init__(self, modello, fisse, qualita=0.7):
        self.modello, self.fisse, self.qualita = modello, {k: o for k, o in fisse.items() if k != "sagoma"}, qualita
        self.chiave = self.pezzi = self.piano = None

    def ingombro(self, v):
        """Larghezza e sporgenza vere del corpo con la sagoma applicata, in rapporto a quelle del modello."""
        c = [v[k] for k in PIEGHE]
        self.reticolo(v)
        a, b = ([p.v for p in sagomato(self.pezzi, c, s) if p.parte in ("ceramica", "sedile")] for s in (True, False))
        a, b = np.vstack(a), np.vstack(b)
        return np.abs(b[:, 0]).max() / np.abs(a[:, 0]).max(), b[:, 1].max() / a[:, 1].max()

    def attorno(self, v, liberi, limiti):
        """Da qui in poi il modello varia in proporzione alle misure: vale vicino a v, ma è molto più veloce."""
        self.piano = None
        base, f = self.reticolo(v)
        self.liberi = list(liberi)
        moti = np.zeros((len(liberi), base.size))
        for j, k in enumerate(liberi):
            lo, hi = limiti.get(k, (-1e9, 1e9))
            dx = 0.004 if k in GIOCO else 0.02 if k in PIEGHE else 0.05 * (hi - lo)
            su, giu = {**v, k: min(v[k] + dx, hi)}, {**v, k: max(v[k] - dx, lo)}
            a, b = self.reticolo(su)[0], self.reticolo(giu)[0]
            if a.shape == b.shape == base.shape and su[k] > giu[k]:
                moti[j] = ((a - b) / (su[k] - giu[k])).ravel()
        self.piano = (np.array([v[k] for k in liberi]), base, f, moti)

    def reticolo(self, v):
        if self.piano is not None:
            v0, base, f, moti = self.piano
            return base + ((np.array([v[k] for k in self.liberi]) - v0) @ moti).reshape(base.shape), f
        chiave = tuple((k, a) for k, a in v.items() if k != "u" and k not in PIEGHE)
        if chiave != self.chiave:  # muovere solo la sagoma non richiede di ricostruire il modello
            forma = {k: a for k, a in chiave if k not in MISURE}
            self.pezzi = catalogo.crea(self.modello, v["l"], v["p"], v["z0"], v["z1"], {**self.fisse, **forma}, self.qualita)
            self.chiave = chiave
        pezzi = sagomato(self.pezzi, [v[k] for k in PIEGHE], False) if PIEGHE[0] in v else self.pezzi
        n = np.cumsum([0, *(len(p.v) for p in pezzi)])
        return np.vstack([p.v for p in pezzi]) + [v["u"], 0, 0], np.vstack([p.f + k for p, k in zip(pezzi, n)])


def _di(x: Elemento, qualita=0.3):
    """Reticolo di un elemento com'è, nel suo riferimento."""
    pezzi = catalogo.geometria(x.modello, x.l, x.p, x.z0, x.z1, x.opzioni, qualita)
    n = np.cumsum([0, *(len(p.v) for p in pezzi)])
    return np.vstack([p.v for p in pezzi]), np.vstack([p.f + k for p, k in zip(pezzi, n)])


class Confronto:
    """Quanto le distanze lette si scostano da quelle che il modello farebbe leggere."""

    def __init__(self, forma: Forma, fascio: Fascio):
        self.forma, self.fascio, self.sigma = forma, fascio, None
        self.forza = min(1.0, 2500 / len(fascio.r))  # raggi vicini sbagliano insieme: valgono meno del loro numero

    def pesa(self, v):
        """Scarto atteso di ogni raggio: il rumore più il poco che il modello non sa della forma vera."""
        q = self.fascio
        vv, ff = self.forma.reticolo(v)
        t, k = _colpiti(vv, ff, q.o, q.d)
        cos = np.ones(len(t))
        ok = np.isfinite(t) & (k >= 0)
        a, b, c = (vv[ff[k[ok], i]] for i in range(3))
        n = np.cross(b - a, c - a)
        cos[ok] = np.clip(np.abs(np.einsum("ij,ij->i", n, q.d[ok])) / np.maximum(np.linalg.norm(n, axis=1), 1e-20), 0.08, 1)
        self.sigma = np.sqrt(q.sigma**2 + (FORMA / cos) ** 2)

    def scarti(self, v):
        q = self.fascio
        t = np.minimum(_colpiti(*self.forma.reticolo(v), q.o, q.d)[0], q.sfondo)
        y = np.where(np.isfinite(t), (q.r - t) / self.sigma, 0.0).clip(-50, 50)
        return y / np.sqrt(1 + (y / TAGLIO) ** 2)

    def cerca_bordi(self, v, limiti, lontano=0.05, passo=0.01, alto=True):
        """Sposta un bordo alla volta anche di centimetri: per piccoli passi un bordo può restare fermo nel posto sbagliato."""
        self.forma.piano = None
        self.pesa(v)
        attuale = self.forza * float((self.scarti(v) ** 2).sum())
        for _ in range(2):
            mosso = False
            for sposta in (dict(l=1, u=0.5), dict(l=1, u=-0.5), dict(p=1), *([dict(z1=1)] if alto else [])):  # destra, sinistra, fronte, sopra
                prove = []
                for d in np.arange(-lontano, lontano + 1e-6, passo):
                    if abs(d) < 1e-6:
                        continue
                    w = {**v, **{k: v[k] + a * float(d) for k, a in sposta.items()}}
                    if all(lo <= w[k] <= hi for k, (lo, hi) in limiti.items() if k in sposta) and w["z1"] - w["z0"] > 0.02:
                        prove.append((self.forza * float((self.scarti(w) ** 2).sum()), w))
                c, w = min(prove, key=lambda q: q[0], default=(np.inf, v))
                if c < attuale - 6.0:  # solo se la differenza è netta
                    v, attuale, mosso = w, c, True
            if not mosso:
                break
        return v

    def regola(self, v, liberi, largo, limiti, attesi, passi):
        """Minimi quadrati smorzati; restituisce misure, calo dello scarto e incertezza di ogni parametro."""
        largo = np.array([largo[k] for k in liberi])

        def costo(f, w):
            return self.forza * (f @ f) + (((np.array([w[k] - attesi[k] for k in liberi])) / largo) ** 2).sum()

        freno, h = 1e-2, np.eye(len(liberi))
        self.forma.piano = None
        self.pesa(v)
        for giro, passo in enumerate(passi):
            if giro % 3 == 0:
                self.forma.attorno(v, liberi, limiti)
                f0 = self.scarti(v)
                c0 = costo(f0, v)
            jac = np.zeros((len(f0), len(liberi)))
            for j, k in enumerate(liberi):
                lo, hi = limiti.get(k, (-1e9, 1e9))
                dx = passo if k in GIOCO else passo * 4 if k in PIEGHE else passo * 12 * (hi - lo)
                su, giu = {**v, k: min(v[k] + dx, hi)}, {**v, k: max(v[k] - dx, lo)}
                if su[k] - giu[k] > 1e-9:
                    jac[:, j] = (self.scarti(su) - self.scarti(giu)) / (su[k] - giu[k])
            h = self.forza * jac.T @ jac + np.diag(1 / largo**2)
            g = -self.forza * jac.T @ f0 + np.array([attesi[k] - v[k] for k in liberi]) / largo**2
            calo = 0.0
            for _ in range(5):
                s = np.linalg.solve(h + freno * np.diag(np.diag(h)), g).clip(-0.8 * largo, 0.8 * largo)
                nuovo = {**v, **{k: float(np.clip(v[k] + dx, *limiti.get(k, (-1e9, 1e9)))) for k, dx in zip(liberi, s)}}
                f1 = self.scarti(nuovo)
                c1 = costo(f1, nuovo)
                if c1 < c0:
                    for lungo in (2.0, 4.0, 8.0):  # finché migliora si va più lontano nella stessa direzione
                        oltre = {**v, **{k: float(np.clip(v[k] + lungo * dx, *limiti.get(k, (-1e9, 1e9)))) for k, dx in zip(liberi, s)}}
                        f2 = self.scarti(oltre)
                        c2 = costo(f2, oltre)
                        if c2 >= c1:
                            break
                        nuovo, f1, c1 = oltre, f2, c2
                    calo = (c0 - c1) / c0
                    v, f0, c0, freno = nuovo, f1, c1, max(freno / 5, 1e-4)
                    break
                freno *= 6
        self.forma.piano = None
        return v, dict(zip(liberi, np.sqrt(np.diag(np.linalg.inv(h)))))


def _tratto(voti):
    """Intervallo di indici con la somma più alta."""
    s = np.r_[0.0, np.cumsum(voti)]
    minimi = np.minimum.accumulate(s)
    fine = int(np.argmax(s - minimi))
    return int(np.argmin(s[: fine + 1])), fine


def _montanti(x: Elemento, a, z, voto, passo=0.005) -> tuple[float, float] | None:
    """Fianchi di uno scaldasalviette: i due montanti fermano tutti i raggi, fuori nessuno."""
    alti = (z > x.z0 + 0.08) & (z < x.z1 - 0.08)
    lo = -x.l / 2 - 0.10
    n = int((x.l + 0.20) / passo)
    j = ((a[alti] - lo) / passo).astype(int)
    ok = (j >= 0) & (j < n)
    peso = np.convolve(np.bincount(j[ok], minlength=n), np.ones(3), "same")
    media = np.convolve(np.bincount(j[ok], voto[alti][ok], n), np.ones(3), "same") / np.maximum(peso, 30)
    pieni = np.flatnonzero(media > 1.2)
    if len(pieni) < 6:
        return None
    return lo + pieni[0] * passo, lo + (pieni[-1] + 1) * passo


def _tubi(x: Elemento, raggi: Raggi, ancora=True) -> Elemento:
    """Scaldasalviette: fra un tubo e l'altro i raggi arrivano al muro, sui tubi no. Si contano e si misurano così.

    I tubi si ripetono uguali: cercarli per tentativi rischia di scambiarne uno con il vicino.
    """
    passo, r = 0.004, 0.0115
    fascio = raggi.verso(x, ((-x.l / 2 - 0.10, 0, max(x.z0 - 0.22, 0)), (x.l / 2 + 0.10, x.p + 0.05, x.z1 + 0.22)), [], 400_000)
    if fascio is None or len(fascio.r) < 2000:
        return x
    q = fascio
    with np.errstate(divide="ignore", invalid="ignore"):
        t = (x.p - r - 0.006 - q.o[:, 1]) / q.d[:, 1]  # dove il raggio attraversa il piano dei tubi
    a, z = q.o[:, 0] + q.d[:, 0] * t, q.o[:, 2] + q.d[:, 2] * t
    stacco = q.sfondo - t
    ok = (t > 0) & (stacco > 3 * q.sigma) & (np.abs(q.r - t) < stacco + 4 * q.sigma)
    # Quanto è più probabile che il raggio si sia fermato lì piuttosto che sul muro dietro.
    voto = np.clip(((q.r - q.sfondo) ** 2 - (q.r - t) ** 2) / (2 * q.sigma**2), -2.5, 2.5)
    a, z, voto = a[ok], z[ok], voto[ok]
    capi = _montanti(x, a, z, voto)
    if ancora and capi and capi[1] - capi[0] > 0.28 and max(abs(capi[0] + x.l / 2), abs(capi[1] - x.l / 2)) > 0.03:
        # Un fianco era finito altrove (di solito contro il muro d'angolo): si riparte da quelli veri.
        d, _, base = x.base
        c = base + d * (capi[0] + capi[1]) / 2
        return _tubi(replace(x, l=float(capi[1] - capi[0]), x=float(c[0]), y=float(c[1])), raggi, False)
    lo = max(x.z0 - 0.20, 0.0)
    n = int((x.z1 + 0.20 - lo) / passo)
    dentro = np.abs(np.abs(a) - (x.l / 2 - 0.016)) < 0.013
    casella = ((z[dentro] - lo) / passo).astype(int).clip(0, n - 1)
    fila = np.bincount(casella, voto[dentro], n)
    i0, i1 = _tratto(fila)
    # Voto medio per raggio, non somma: in basso arrivano meno raggi, ma dicono la stessa cosa.
    media = np.convolve(fila, np.ones(3), "same") / np.maximum(np.convolve(np.bincount(casella, minlength=n), np.ones(3), "same"), 3)
    pieno = np.flatnonzero(media[i0:i1] > 1.2) if i1 - i0 > 20 else []
    if len(pieno):  # le code incerte ai due capi non sono montante
        i0, i1 = i0 + int(pieno[0]), i0 + int(pieno[-1]) + 1
    z0, z1 = lo + i0 * passo, lo + i1 * passo
    if abs(z0 - x.z0) > 0.18 or abs(z1 - x.z1) > 0.18:
        return x
    centro = np.abs(a) < x.l / 2 - 0.045
    j = ((z[centro] - z0) / passo).astype(int)
    n = int((z1 - z0) / passo)
    j_ok = (j >= 0) & (j < n)
    voti = np.r_[0.0, np.cumsum(np.bincount(j[j_ok], voto[centro][j_ok], n))]
    w = round(2 * r / passo)  # ogni tubo occupa w caselle: si sceglie la fila di tubi più credibile, senza sovrapposizioni
    meglio, scelta = np.zeros(n + 1), np.zeros(n + 1, bool)
    for i in range(1, n + 1):
        meglio[i] = meglio[i - 1]
        if i >= w:
            v = meglio[max(i - w - 1, 0)] + voti[i] - voti[i - w]
            if v > meglio[i] + 6:
                meglio[i], scelta[i] = v, True
    tubi, i = [], n
    while i > 0:
        if scelta[i]:
            tubi.append(round((i - w / 2) * passo, 4))
            i -= w + 1
        else:
            i -= 1
    if len(tubi) < 4:
        return x
    return replace(x, z0=float(z0), z1=float(z1), opzioni={**x.opzioni, "tubi": tubi[::-1]})


def _prepara(x: Elemento, raggi: Raggi, elementi: list[Elemento]) -> tuple[Elemento, Fascio | None]:
    """I raggi che servono a rifinire l'elemento; i vicini contano come sfondo già noto."""
    if x.modello == "termoarredo":
        x = _tubi(x, raggi)
    vert, _ = _di(x)
    lo, hi = vert.min(0) - MARGINE, vert.max(0) + MARGINE
    lo[2] = max(lo[2], 0.0)
    mio, base = _locali(x)
    altri, vetri = [], []
    for y in elementi:
        if y.codice == x.codice or y.escluso or y.modello == "vano" or np.hypot(*(np.array(y.centro)[:2] - np.array(x.centro)[:2])) > 2.5:
            continue
        w, g = _di(y)
        a, b = _locali(y)
        (vetri if y.modello in TRASPARENTI else altri).append(((w @ a + b - base) @ mio.T, g))
    fascio = raggi.verso(x, (lo, hi), altri, vetri=vetri)
    return x, fascio if fascio is not None and len(fascio.r) >= 400 else None


def _regola(x: Elemento, fascio: Fascio) -> tuple[Elemento, float]:
    m = catalogo.modello(x.modello)
    v = {"u": 0.0, "l": x.l, "p": x.p, "z0": x.z0, "z1": x.z1}
    v.update({k: float(np.clip(x.opzioni.get(k, t), a, b)) for k, (a, t, b) in m.forma.items()})
    fisse = {k: o for k, o in x.opzioni.items() if k not in m.forma}
    misure = ["u", "l", "p", "z1"] + (["z0"] if x.z0 > 0.02 else [])
    if x.opzioni.get("tubi"):  # altezza e tubi sono già stati contati e misurati sui raggi
        misure = ["u", "l", "p"]
    attesi = {**{k: v[k] for k in misure}, **{k: 0.5 * (v[k] + m.forma[k][1]) for k in m.forma}, **dict.fromkeys(PIEGHE, 0.0)}
    largo = {**GIOCO, **{k: (b - a) / 2.5 for k, (a, _, b) in m.forma.items()}, **dict.fromkeys(PIEGHE, LIBERTA)}
    limiti = {"l": (m.l[0], m.l[2]), "p": (m.p[0], m.p[2]), **{k: (a, b) for k, (a, _, b) in m.forma.items()}, **dict.fromkeys(PIEGHE, (-0.4, 0.4))}
    forma = Forma(x.modello, fisse)
    prova = Confronto(forma, fascio)
    prova.pesa(v)
    prima = float((prova.scarti(v) ** 2).sum())
    tutte = misure + list(m.forma)
    v, _ = prova.regola(v, tutte, largo, limiti, attesi, LARGHI)
    if m.sagoma:
        v.update(dict.fromkeys(PIEGHE, 0.0))
        tutte += PIEGHE
        v, _ = prova.regola(v, tutte, largo, limiti, attesi, LARGHI)
    v = prova.cerca_bordi(v, limiti, alto="z1" in misure)
    v, sd = prova.regola(v, tutte, largo, limiti, attesi, FINI)
    calo = 1 - float((prova.scarti(v) ** 2).sum()) / prima
    if calo < 0.001:
        return x, 0.0
    if PIEGHE[0] in v:  # le misure dichiarate sono quelle della sagoma rilevata
        kl, kp = forma.ingombro(v)
        v["l"], v["p"] = v["l"] * kl, v["p"] * kp
    opzioni = {**fisse, **{k: round(v[k], 4) for k in m.forma}}
    if PIEGHE[0] in v:
        opzioni["sagoma"] = [round(v[k], 4) for k in PIEGHE]
    sd = {k: round(float(np.hypot(sd[k], 0.001)), 4) for k in ("l", "p", "z0", "z1") if k in sd}
    misurato = {**x.misurato, **{k: float(v[k]) for k in sd}}
    nominali = []
    for k in x.nominali:  # la misura di commercio resta solo se anche i raggi la confermano
        if k in sd and abs(getattr(x, k) - v[k]) <= NOMINALE + 2 * sd[k]:
            v[k] = getattr(x, k)
            nominali.append(k)
        elif k not in sd:
            nominali.append(k)
    d = x.base[0]
    fuori = replace(x, l=v["l"], p=v["p"], z0=v["z0"], z1=v["z1"], x=float(x.x + d[0] * v["u"]), y=float(x.y + d[1] * v["u"]), opzioni=opzioni)
    fuori.misurato, fuori.nominali, fuori.incertezza = misurato, nominali, sd
    return fuori, float(calo)


def rifinisci(x: Elemento, raggi: Raggi, elementi: list[Elemento]) -> tuple[Elemento, float]:
    """L'elemento con misure e forma corrette sui raggi, e di quanto è calato lo scarto (0 = invariato)."""
    x, fascio = _prepara(x, raggi, elementi)
    return (x, 0.0) if fascio is None else _regola(x, fascio)


def _avvia():
    from .catalogo.importa import carica_personali

    carica_personali()


@contextmanager
def _un_filo():
    """I processi figli usano un processore ciascuno, altrimenti si rallentano a vicenda."""
    nomi = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS")
    prima = {k: os.environ.get(k) for k in nomi}
    os.environ.update(dict.fromkeys(nomi, "1"))
    try:
        yield
    finally:
        for k, v in prima.items():
            os.environ.pop(k) if v is None else os.environ.update({k: v})


def _spostato(x: Elemento, y: Elemento) -> float:
    """Di quanto si è mosso il bordo che si è mosso di più."""
    u = float((np.array([y.x - x.x, y.y - x.y])) @ x.base[0])
    return max(abs(u + (y.l - x.l) / 2), abs(u - (y.l - x.l) / 2), abs(y.p - x.p))


def rifinisci_tutti(e, elementi: list[Elemento], processi: int | None = None, avanzamento=lambda fatti, tutti: None) -> list[Elemento]:
    """Ogni elemento sui propri raggi, più elementi insieme se il computer ha più processori."""
    raggi = Raggi(e)
    if not raggi.riprese:
        return elementi
    if processi is None:
        processi = min(4, max(1, (os.cpu_count() or 2) - 1))
    nuovi = list(elementi)
    da_fare = [i for i, x in enumerate(elementi) if x.modello not in SALTA and not x.escluso and not x.modello.startswith(("porta", "finestra", "vetromattone"))]
    toccati, fatti = set(), 0
    for _ in range(3):
        prima = {i: nuovi[i] for i in da_fare}
        lavori = {}
        for i in da_fare:
            nuovi[i], fascio = _prepara(nuovi[i], raggi, nuovi)
            if fascio is not None:
                lavori[i] = fascio
        toccati |= set(lavori)
        rifatti = list(lavori)
        if processi > 1 and len(lavori) > 1:
            try:
                with _un_filo(), ProcessPoolExecutor(min(processi, len(lavori)), mp_context=get_context("spawn"), initializer=_avvia) as gruppo:
                    attese = {gruppo.submit(_regola, nuovi[i], lavori[i]): i for i in sorted(lavori, key=lambda i: -len(lavori[i].r))}
                    for a in as_completed(attese):
                        nuovi[attese[a]] = a.result()[0]
                        del lavori[attese[a]]
                        fatti += 1
                        avanzamento(fatti, fatti + len(lavori))
            except (BrokenProcessPool, OSError):  # processi figli non disponibili: si va avanti qui, più piano
                pass
        for i in list(lavori):
            nuovi[i] = _regola(nuovi[i], lavori.pop(i))[0]
            fatti += 1
            avanzamento(fatti, fatti + len(lavori))
        # Chi si è allargato molto è arrivato al limite dei raggi considerati: si riparte da dov'è adesso.
        da_fare = [i for i in rifatti if _spostato(prima[i], nuovi[i]) > 0.35 * MARGINE]
        if not da_fare:
            break
    for i, x in enumerate(nuovi):  # i tubi si contano di nuovo ora che larghezza e posto sono esatti
        if x.modello == "termoarredo" and not x.escluso and (y := _tubi(replace(x, opzioni={k: v for k, v in x.opzioni.items() if k != "tubi"}), raggi)).opzioni.get("tubi"):
            if not x.opzioni.get("tubi") or abs(y.z0 - x.z0) > 0.003 or abs(y.z1 - x.z1) > 0.003:
                nuovi[i] = rifinisci(y, raggi, elementi)[0]
    scala = float(np.clip(e.rilievo.rumore / 0.009, 0.3, 1.5))
    for i in toccati:
        nuovi[i] = replace(nuovi[i], incertezza={k: round(float(np.hypot(v, RESIDUO[k] * scala)), 4) for k, v in nuovi[i].incertezza.items()})
    return [_accosta(x, e.rilievo) for x in nuovi]


def _capi(x: Elemento, r: Rilievo, agio: float) -> dict:
    """Muri a fianco dell'elemento, misurati dalla sua mezzeria: a sinistra (-1) e a destra (1), se distano meno di agio."""
    d, n, base = x.base
    capi = {}
    for w in r.pareti:
        nw = w.normale_interna
        if abs(nw @ d) < 0.9:
            continue
        lungo = [(np.array(q) - base) @ n for q in (w.a, w.b)]
        if not min(lungo) < x.p / 2 < max(lungo):
            continue
        s = -np.sign(nw @ d)
        muro = float((np.array(w.a) - base - n * x.p / 2) @ nw / (d @ nw))
        if (muro - s * x.l / 2) * s < agio and muro * s > 0.05:
            capi[s] = muro
    return capi


def _accosta(x: Elemento, r: Rilievo) -> Elemento:
    """Vasche e piatti doccia in un angolo toccano il muro: quel capo non si vede, ma il muro è misurato molto bene."""
    piatto = x.modello == "piatto_doccia"
    if not (piatto or x.modello.startswith("vasca")) or x.parete is None:
        return _dentro_i_muri(x, r)
    d, _, base = x.base
    capi = _capi(x, r, 0.05 if piatto else 0.035)
    if not capi:
        return x
    lo, hi = capi.get(-1.0, -x.l / 2), capi.get(1.0, x.l / 2)
    l, nominali = hi - lo, [k for k in x.nominali if k != "l"]
    for serie in catalogo.modello(x.modello).serie_l:
        if len(capi) == 1 and -0.004 < l - serie < 0.021:  # contro un muro storto resta una fuga: vale il bordo che si vede
            lo, hi = (lo, lo + serie) if 1.0 in capi else (hi - serie, hi)
            l = serie
            nominali.append("l")
            break
        if len(capi) == 1 and abs(serie - l) <= NOMINALE + 0.002:
            lo, hi = (hi - serie, hi) if 1.0 in capi else (lo, lo + serie)
            l = serie
            nominali.append("l")
            break
    # Un capo nascosto e una misura che non è di serie: può esserci una fuga verso il muro, quindi va verificata.
    stimate = [k for k in x.stimate if k != "l"] + (["l"] if len(capi) == 1 and "l" not in nominali else [])
    c = base + d * (lo + hi) / 2
    return replace(x, l=float(l), x=float(c[0]), y=float(c[1]), nominali=nominali, stimate=stimate)


# Elettrodomestici da incasso o in serie: la larghezza è di norma, e il fianco contro il muro non si vede.
DI_NORMA = ("lavatrice", "asciugatrice", "lavastoviglie")


def _dentro_i_muri(x: Elemento, r: Rilievo) -> Elemento:
    """Il fianco nascosto contro un muro d'angolo non può finire dentro il muro."""
    if x.parete is None or x.modello in SALTA or x.modello.startswith(("porta", "finestra", "vetromattone", "trave")):
        return x
    d, _, base = x.base
    capi = _capi(x, r, 0.07)
    lo, hi, nominali = -x.l / 2, x.l / 2, list(x.nominali)
    if len(capi) == 1 and x.modello.startswith(DI_NORMA):
        serie = min(catalogo.modello(x.modello).serie_l or (0.60,), key=lambda v: abs(v - x.l))
        if 0.004 < abs(serie - x.l) < 0.12:
            lo, hi = (lo, lo + serie) if 1.0 in capi else (hi - serie, hi)
            nominali = [*(k for k in nominali if k != "l"), "l"]
    if lo < capi.get(-1.0, -9.0) - 0.003:
        lo = capi[-1.0]
    if hi > capi.get(1.0, 9.0) + 0.003:
        hi = capi[1.0]
    if hi - lo < 0.05 or (lo == -x.l / 2 and hi == x.l / 2):
        return x
    c = base + d * (lo + hi) / 2
    return replace(x, l=float(hi - lo), x=float(c[0]), y=float(c[1]), nominali=nominali)
