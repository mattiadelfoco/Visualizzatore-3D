"""Dal rilievo agli elementi del catalogo.

Per ogni cosa trovata nella stanza si provano i modelli plausibili: ciascuno viene spostato e
ridimensionato finché combacia con i punti misurati, e vince quello che li spiega meglio.
Le misure molto vicine a una misura di commercio vengono portate a quella e segnalate.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import Polygon

from . import catalogo
from .modello import Elemento, Oggetto, Parete, Rilievo

SMENTITO = 1  # Visibilita.stato: un raggio è passato oltre, lì non c'è niente


@dataclass
class Riferimento:
    """Piano di appoggio di un elemento: x lungo il muro, y verso la stanza."""

    a: np.ndarray
    d: np.ndarray
    n: np.ndarray
    parete: Parete | None = None

    def locali(self, q):
        s = q[:, :2] - self.a
        return np.c_[s @ self.d, s @ self.n, q[:, 2]]

    def mondo(self, q):
        return np.c_[self.a + q[:, :1] * self.d + q[:, 1:2] * self.n, q[:, 2]]

    @property
    def gradi(self):
        return float(np.degrees(np.arctan2(self.d[1], self.d[0])))


class Contesto:
    def __init__(self, e):
        self.r: Rilievo = e.rilievo
        self.vis = e.visibilita
        self.p = np.vstack([s.punti for s in e.scansioni])
        self.occhi = np.array([s.origine for s in e.scansioni if s.origine is not None]).reshape(-1, 3)
        # Entro questo scarto una misura può essere quella di commercio.
        self.tol = float(np.clip(1.6 * self.r.rumore, 0.004, 0.018))
        self.stanza = Polygon(self.r.contorno)
        # I punti dei muri e del pavimento non aiutano a riconoscere gli oggetti.
        via = self.p[:, 2] < 0.012
        for w in self.r.pareti:
            s = self.p[:, :2] - w.a
            t = s @ w.direzione
            via |= (np.abs(s @ w.normale_interna) < 0.014) & (t > -0.02) & (t < w.lunghezza + 0.02)
        self.pavimento = self.p[self.p[:, 2] < 0.012]
        self.liberi = self.p[~via & (self.p[:, 2] < self.r.altezza - 0.02)]
        # Quota di punti veri che la mappa dello sguardo smentirebbe (bordi, superfici radenti): è lo zero della scala.
        self.agio, self.fondo = max(0.02, 2.5 * self.r.rumore), 0.0
        if self.vis is not None and len(self.liberi):
            k = np.random.default_rng(0).choice(len(self.liberi), min(8000, len(self.liberi)), replace=False)
            self.fondo = float((self.vis.stato(self.liberi[k], agio=self.agio) == SMENTITO).mean())

    def di_parete(self, w: Parete) -> Riferimento:
        return Riferimento(np.array(w.a), w.direzione, w.normale_interna, w)

    def di_oggetto(self, o: Oggetto) -> tuple[Riferimento, float]:
        """Riferimento dell'oggetto e sua mezzeria lungo x."""
        w = self.r.parete(o.parete)
        if w is not None:
            rif = self.di_parete(w)
            return rif, float((np.array(o.centro) - w.a) @ w.direzione)
        a = np.radians(o.rotazione)
        d = np.array([np.cos(a), np.sin(a)])
        n = np.array([-d[1], d[0]])
        return Riferimento(np.array(o.centro) - n * o.profondita / 2, d, n), 0.0

    def zona(self, rif: Riferimento, u0, u1, y0, y1, z0, z1, massimo=4000):
        c = rif.mondo(np.array([[(u0 + u1) / 2, (y0 + y1) / 2, 0.0]]))[0, :2]
        m = np.hypot(u1 - u0, y1 - y0) / 2
        q = self.liberi[(np.abs(self.liberi[:, :2] - c) < m).all(1)]
        q = rif.locali(q)
        q = q[(q[:, 0] > u0) & (q[:, 0] < u1) & (q[:, 1] > y0) & (q[:, 1] < y1) & (q[:, 2] > z0) & (q[:, 2] < z1)]
        if len(q) > massimo:
            q = q[np.random.default_rng(0).choice(len(q), massimo, replace=False)]
        return q


@dataclass
class Prova:
    modello: str
    u: float
    l: float
    p: float
    z0: float
    z1: float
    opzioni: dict
    voto: float = 9.0


def _campiona(pezzi, quanti, rng):
    """Punti e normali sparsi sulla superficie, in proporzione all'area."""
    a = np.vstack([q.v[q.f[:, 0]] for q in pezzi])
    b = np.vstack([q.v[q.f[:, 1]] for q in pezzi])
    c = np.vstack([q.v[q.f[:, 2]] for q in pezzi])
    n = np.cross(b - a, c - a)
    area = np.linalg.norm(n, axis=1)
    k = rng.choice(len(a), quanti, p=area / area.sum())
    s, t = rng.random((2, quanti))
    giu = s + t > 1
    s[giu], t[giu] = 1 - s[giu], 1 - t[giu]
    return a[k] + s[:, None] * (b - a)[k] + t[:, None] * (c - a)[k], n[k] / area[k, None]


def _combacia(ctx: Contesto, rif: Riferimento, q, prova: Prova, liberi=("u", "l", "p", "z1"), giri=5, incerto=0.025) -> Prova:
    """Sposta e ridimensiona il modello sui punti q (nel riferimento rif) e gli dà un voto."""
    m = catalogo.modello(prova.modello)
    x = dict(u=prova.u, l=prova.l, p=prova.p, z0=prova.z0, z1=prova.z1)
    partenza = dict(x)
    rng = np.random.default_rng(1)
    occhi = rif.locali(ctx.occhi) if len(ctx.occhi) else np.zeros((0, 3))
    limiti = {"l": (m.l[0], m.l[2]), "p": (m.p[0], m.p[2])}

    def superficie(quanti):
        pezzi = catalogo.geometria(prova.modello, round(x["l"], 3), round(x["p"], 3), round(x["z0"], 3), round(x["z1"], 3), prova.opzioni, 0.4)
        s, n = _campiona(pezzi, quanti, rng)
        s[:, 0] += x["u"]
        if len(occhi):  # solo le facce rivolte a uno scanner
            visto = np.any([np.einsum("ij,ij->i", n, o - s) > 0.12 * np.linalg.norm(o - s, axis=1) for o in occhi], axis=0)
            s, n = s[visto], n[visto]
        return s, n

    if len(q) < 60:
        return prova
    scala = max(0.006, 1.2 * ctx.r.rumore)
    for _ in range(giri):
        s, n = superficie(5000)
        if len(s) < 50:
            return prova
        d, k = cKDTree(s).query(q, distance_upper_bound=0.06, workers=-1)
        ok = np.isfinite(d)
        if ok.sum() < 40:
            return prova
        sk, nk, qk = s[k[ok]], n[k[ok]], q[ok]
        res = np.einsum("ij,ij->i", nk, qk - sk)
        w = 1 / (1 + (res / scala) ** 2) ** 2
        jac = np.zeros((len(res), len(liberi)))
        for j, nome in enumerate(liberi):
            if nome == "u":
                jac[:, j] = nk[:, 0]
            elif nome == "l":
                jac[:, j] = nk[:, 0] * (sk[:, 0] - x["u"]) / x["l"]
            elif nome == "p":
                jac[:, j] = nk[:, 1] * sk[:, 1] / x["p"]
            elif nome == "z1":
                jac[:, j] = nk[:, 2] * np.clip((sk[:, 2] - x["z0"]) / max(x["z1"] - x["z0"], 0.02), 0, 1.0)
            elif nome == "z0":
                jac[:, j] = nk[:, 2] * np.clip((x["z1"] - sk[:, 2]) / max(x["z1"] - x["z0"], 0.02), 0, 1.0)
        peso = 1 / scala**2 * 40 / max(w.sum(), 40)  # l'insieme dei punti vale come 40 misure buone
        h = (jac * w[:, None]).T @ jac * peso + np.eye(len(liberi)) / incerto**2
        g = (jac * w[:, None]).T @ res * peso + np.array([partenza[v] - x[v] for v in liberi]) / incerto**2
        passo = np.clip(np.linalg.solve(h, g), -0.02, 0.02)
        for v, dx in zip(liberi, passo):
            x[v] = float(np.clip(x[v] + dx, *limiti.get(v, (-1e9, 1e9))))
        if np.abs(passo).max() < 4e-4:
            break
    s, n = superficie(3000)
    if len(s) < 50:
        return prova
    d, _ = cKDTree(s).query(q, distance_upper_bound=0.05, workers=-1)
    lontani = np.minimum(np.where(np.isfinite(d), d, 0.05), 0.05).mean() / 0.05
    falso = 0.0
    if ctx.vis is not None:
        falso = float((ctx.vis.stato(rif.mondo(s - n * 0.012), agio=ctx.agio) == SMENTITO).mean())
        falso = max(0.0, falso - ctx.fondo) / (1 - ctx.fondo)
    return Prova(prova.modello, x["u"], x["l"], x["p"], x["z0"], x["z1"], prova.opzioni, lontani + 1.6 * falso)


def _diradati(q, passo=0.009):
    """Un punto per ogni cubetto: le zone vicine allo scanner non devono comandare da sole."""
    k = np.floor(q / passo).astype(np.int64)
    _, i = np.unique(k[:, 0] * 73_856_093 ^ k[:, 1] * 19_349_663 ^ k[:, 2] * 83_492_791, return_index=True)
    return q[i]


# Quanto le misure possono allontanarsi dal valore di partenza (deviazione tipica, metri).
GIOCO = {"u": 0.006, "l": 0.007, "p": 0.007, "z0": 0.030, "z1": 0.008}


def _adatta(ctx: Contesto, rif: Riferimento, x: Prova, misure=("u", "l", "p", "z1"), forma=None, giri=9) -> Prova:
    """Modella l'elemento sulla scansione: regola insieme le misure e i parametri di forma del catalogo.

    La superficie viene fatta passare per i punti. Dove lo scanner non ha visto nulla ogni parametro
    resta vicino al suo valore abituale, quindi le parti nascoste sono plausibili ma non misurate.
    """
    m = catalogo.modello(x.modello)
    nomi = [k for k in m.forma if forma is None or k in forma]
    v = {k: getattr(x, k) for k in ("u", "l", "p", "z0", "z1")}
    v.update({k: float(x.opzioni.get(k, m.forma[k][1])) for k in nomi})
    partenza = {**{k: v[k] for k in misure}, **{k: m.forma[k][1] for k in nomi}}
    liberi = [*misure, *nomi]
    largo = np.array([GIOCO[k] if k in GIOCO else (m.forma[k][2] - m.forma[k][0]) / 3 for k in liberi])
    limiti = {k: (m.forma[k][0], m.forma[k][2]) for k in nomi} | {"l": (m.l[0], m.l[2]), "p": (m.p[0], m.p[2])}
    # Fin dove arrivano rubinetti, ciotole e coperchi sopra la quota nominale.
    cima = 0.42 if x.modello == "mobile_ciotola" else 0.24 if "rub_h" in m.forma else 0.05 if x.modello == "wc_monoblocco" else 0.55 if x.opzioni.get("coperchio") == "alzato" else 0.10
    q = ctx.zona(rif, x.u - x.l / 2 - 0.05, x.u + x.l / 2 + 0.05, 0.012, x.p + 0.06, 0.015, x.z1 + cima, 60_000)
    q = _diradati(q)
    if len(q) < 150:
        return x
    if len(q) > 14_000:
        q = q[np.random.default_rng(0).choice(len(q), 14_000, replace=False)]
    occhi = rif.locali(ctx.occhi) if len(ctx.occhi) else np.zeros((0, 3))
    fisse = {k: o for k, o in x.opzioni.items() if k not in nomi}

    def reticolo(w):
        pezzi = catalogo.crea(x.modello, w["l"], w["p"], w["z0"], w["z1"], {**fisse, **{k: w[k] for k in nomi}}, 0.4)
        n, f = 0, []
        for y in pezzi:
            f.append(y.f + n)
            n += len(y.v)
        vert = np.vstack([y.v for y in pezzi])
        return vert + [w["u"], 0, 0], np.vstack(f)

    rng = np.random.default_rng(2)
    scala = 0.012
    for giro in range(giri):
        vert, facce = reticolo(v)
        a, b, c = (vert[facce[:, k]] for k in range(3))
        nn = np.cross(b - a, c - a)
        area = np.linalg.norm(nn, axis=1)
        k = rng.choice(len(facce), 14_000, p=area / area.sum())
        s, t = rng.random((2, len(k)))
        giu = s + t > 1
        s[giu], t[giu] = 1 - s[giu], 1 - t[giu]
        peso = np.c_[1 - s - t, s, t]
        sup, nor = np.einsum("ij,ijk->ik", peso, vert[facce[k]]), nn[k] / area[k, None]
        if len(occhi):
            visto = np.any([np.einsum("ij,ij->i", nor, o - sup) > 0.08 * np.linalg.norm(o - sup, axis=1) for o in occhi], axis=0)
            k, peso, sup, nor = k[visto], peso[visto], sup[visto], nor[visto]
        if len(sup) < 100:
            return x
        d, i = cKDTree(sup).query(q, distance_upper_bound=max(0.09 - 0.012 * giro, 0.03), workers=-1)
        ok = np.isfinite(d)
        if ok.sum() < 100:
            return x
        i, qk = i[ok], q[ok]
        res = np.einsum("ij,ij->i", nor[i], qk - sup[i])
        # Un punto lontano di lato (oltre il bordo della superficie) non dice nulla in quella direzione.
        lato = np.sqrt(np.maximum(d[ok] ** 2 - res**2, 0))
        w = 1 / (1 + (res / (2 * scala)) ** 2) ** 2 / (1 + (lato / 0.02) ** 2)
        jac = np.zeros((len(res), len(liberi)))
        for j, nome in enumerate(liberi):
            dx = 0.002 if nome in GIOCO else 0.03 * (limiti[nome][1] - limiti[nome][0])
            if nome in limiti and v[nome] + dx > limiti[nome][1]:
                dx = -dx
            if nome == "u":
                jac[:, j] = nor[i, 0]
                continue
            nuovo, stesse = reticolo({**v, nome: v[nome] + dx})
            if stesse.shape != facce.shape or len(nuovo) != len(vert):
                continue  # cambia il reticolo: questo parametro aspetta il prossimo giro
            mossa = np.einsum("ij,ijk->ik", peso[i], (nuovo - vert)[facce[k[i]]]) / dx
            jac[:, j] = np.einsum("ij,ij->i", nor[i], mossa)
        # I punti vicini si somigliano: tutti insieme valgono come 250 misure indipendenti.
        forza = 250 / max(w.sum(), 250) / max(scala, 0.004) ** 2
        h = (jac * w[:, None]).T @ jac * forza + np.diag(1 / largo**2)
        g = (jac * w[:, None]).T @ res * forza + np.array([partenza[k] - v[k] for k in liberi]) / largo**2
        passo = np.clip(np.linalg.solve(h, g), -0.9 * largo, 0.9 * largo)
        for nome, dx in zip(liberi, passo):
            v[nome] = float(np.clip(v[nome] + dx, *limiti.get(nome, (-1e9, 1e9))))
        scala = float(np.clip(1.4826 * np.median(np.abs(res)), max(0.0025, 0.4 * ctx.r.rumore), 0.012))
        if giro > 3 and np.abs(passo / largo).max() < 0.03:
            break
    return Prova(x.modello, v["u"], v["l"], v["p"], v["z0"], v["z1"], {**x.opzioni, **{k: round(v[k], 4) for k in nomi}}, x.voto)


# --- Misure di commercio ----------------------------------------------------------------------


def _serie(ctx: Contesto, x: Prova, tolleranza=None):
    """Porta le misure al valore di commercio quando lo scarto sta nell'errore di misura."""
    tolleranza = ctx.tol if tolleranza is None else tolleranza
    m = catalogo.modello(x.modello)
    nominali = []
    for nome, serie in (("l", m.serie_l), ("p", m.serie_p)):
        v = getattr(x, nome)
        if serie:
            s = min(serie, key=lambda s: abs(s - v))
            if abs(s - v) <= tolleranza:
                setattr(x, nome, s)
                nominali.append(nome)
    if m.serie_h:
        s = min(m.serie_h, key=lambda s: abs(s - (x.z1 - x.z0)))
        if abs(s - (x.z1 - x.z0)) <= tolleranza:
            x.z1 = x.z0 + s
            nominali.append("z1")
    return nominali


def _angolo(ctx: Contesto, rif: Riferimento, x: Prova, agio=None):
    """Se un fianco è quasi contro un altro muro, lo si appoggia."""
    w = rif.parete
    if w is None:
        return
    agio = agio or max(0.018, 1.5 * ctx.tol)
    k = ctx.r.pareti.index(w)
    prima, dopo = ctx.r.pareti[k - 1], ctx.r.pareti[(k + 1) % len(ctx.r.pareti)]
    # Contano solo gli spigoli rientranti (il muro accanto viene verso la stanza).
    if abs(x.u - x.l / 2) < agio and prima.normale_interna @ w.direzione > 0.9:
        x.u = x.l / 2
    elif abs(x.u + x.l / 2 - w.lunghezza) < agio and dopo.normale_interna @ -w.direzione > 0.9:
        x.u = w.lunghezza - x.l / 2


# --- Riconoscimento ---------------------------------------------------------------------------


def ambiente(r: Rilievo) -> str:
    """bagno | casa, da ciò che contiene la stanza."""
    segni = 0
    for o in r.oggetti:
        a, b, h = max(o.larghezza, o.profondita), min(o.larghezza, o.profondita), o.altezza
        if o.z0 < 0.03 and h < 0.13 and 0.6 < b and a < 2.1 and o.nome != "Pedana":
            segni += 1
        elif 1.2 < a < 2.0 and 0.6 < b < 1.0 and 0.40 < h < 0.70 and o.nome == "Vasca":
            segni += 2
        elif o.parete and 0.28 < o.larghezza < 0.50 and 0.42 < o.profondita < 0.80 and 0.33 < o.z1 < 1.05:
            segni += 1
        elif o.nome == "Termosifone" and o.z1 > 1.3:
            segni += 1
    return "bagno" if segni >= 2 or (segni == 1 and r.area < 9) else "casa"


def _picchi(z, passo=0.005, largo=3):
    """Quote in cui si addensano i punti: sono i piani orizzontali."""
    if len(z) < 20:
        return []
    b = np.arange(z.min() - passo, z.max() + 2 * passo, passo)
    h = np.convolve(np.histogram(z, b)[0], np.ones(largo), "same")
    fuori = []
    for i in np.argsort(-h):
        if h[i] < 0.12 * h.max() or len(fuori) == 4:
            break
        q = (b[i] + b[i + 1]) / 2
        if all(abs(q - x) > 0.03 for x in fuori):
            fuori.append(float(np.median(z[np.abs(z - q) < passo * largo])))
    return fuori


def _denso(v, passo=0.005, quota=0.10, salto=2, tutto=False):
    """Estremi del tratto più lungo in cui i punti sono fitti: le scie sparse non contano."""
    if len(v) < 40:
        return None
    b = np.arange(v.min() - passo, v.max() + 2 * passo, passo)
    h = np.histogram(v, b)[0].astype(float)
    pieni = h[h > 0]
    ok = np.flatnonzero(h >= max(quota * np.percentile(pieni, 60), 2))
    if len(ok) == 0:
        return None
    gruppi = np.split(ok, np.flatnonzero(np.diff(ok) > salto) + 1)
    if tutto:  # anche oltre un vuoto (il catino), purché dall'altra parte ci sia davvero qualcosa
        buoni = [g for g in gruppi if h[g[0] : g[-1] + 1].sum() > 0.08 * len(v)]
        g = np.concatenate(buoni) if buoni else max(gruppi, key=len)
    else:
        g = max(gruppi, key=lambda g: h[g[0] : g[-1] + 1].sum())
    return float(b[g[0]] + passo / 2), float(b[g[-1] + 1] - passo / 2)


def _sospeso(ctx: Contesto, rif, u, l, p) -> bool:
    """Un sanitario a terra ha punti fino al pavimento; sotto uno sospeso c'è il vuoto."""
    return _base(ctx, rif, u, l, p) < 0.014


def _base(ctx: Contesto, rif, u, l, p) -> float:
    """Punti a filo del pavimento, in rapporto a quelli del corpo."""
    q = rif.locali(ctx.liberi)
    q = q[(np.abs(q[:, 0] - u) < l * 0.45) & (q[:, 1] > p * 0.30) & (q[:, 1] < p), 2]
    return np.count_nonzero((q > 0.02) & (q < 0.08)) / max(1, np.count_nonzero((q > 0.08) & (q < 0.60)))


def _stessa_serie(ctx: Contesto, fuori: list[Elemento]):
    """WC e bidet sono della stessa serie: se di uno il piede non si vede, perché coperto, vale quello dell'altro."""
    vasi = [x for x in fuori if x.modello.startswith(("wc", "bidet")) and x.parete is not None]
    a_terra = {}
    for x in vasi:
        w = ctx.r.parete(x.parete)
        rif = ctx.di_parete(w)
        u = float((np.array([x.x, x.y]) - w.a) @ w.direzione)
        a_terra[x.codice] = x.modello.endswith("monoblocco") or _base(ctx, rif, u, x.l, x.p) > 0.03
        if ctx.vis is not None:
            gx, gy, gz = np.meshgrid(np.linspace(-0.25, 0.25, 7) * x.l + u, np.linspace(0.35, 0.8, 8) * x.p, [0.03, 0.05])
            vuoto = float((ctx.vis.stato(rif.mondo(np.c_[gx.ravel(), gy.ravel(), gz.ravel()]), agio=0.03) == SMENTITO).mean())
        else:
            vuoto = 1.0
        if x.modello.endswith("_sospeso") and vuoto < 0.45 and any(y is not x and a_terra.get(y.codice, y.modello.endswith("_terra")) for y in vasi):
            x.modello, x.z0 = x.modello.replace("_sospeso", "_terra"), 0.0
            x.nome, x.stimate = catalogo.modello(x.modello).nome, [k for k in x.stimate if k != "z0"]


def _appoggi(ctx: Contesto, o: Oggetto):
    """Pareti contro cui può stare l'oggetto: quella trovata e, negli angoli, quella accanto."""
    rif, u = ctx.di_oggetto(o)
    fuori = [(rif, u, o.larghezza, o.profondita)]
    qui = ctx.r.parete(o.parete)
    c = np.array(o.centro)
    for w in ctx.r.pareti:
        if qui is None or w is qui or abs(w.direzione @ qui.direzione) > 0.2:
            continue
        t, y = (c - w.a) @ w.direzione, (c - w.a) @ w.normale_interna
        if -0.02 < y - o.larghezza / 2 < 0.16 and 0 < t < w.lunghezza:
            fuori.append((ctx.di_parete(w), float(t), o.profondita, float(y + o.larghezza / 2)))
    return fuori


def _sanitario(ctx: Contesto, o: Oggetto) -> tuple[Riferimento, Prova] | None:
    prove = []
    for rif, u, l, p in _appoggi(ctx, o):
        if 0.27 < l < 0.56 and 0.40 < p < 0.82:
            x = _vaso(ctx, rif, u, l, p, o.z1)
            if x is not None:
                prove.append((rif, x))
    return min(prove, key=lambda y: y[1].voto) if prove else None


def _vaso_a_pezzi(ctx: Contesto, o: Oggetto) -> tuple[Riferimento, Prova] | None:
    """Un vaso visto solo in cima, perché coperto da un mobile o da una lavatrice, resta un frammento staccato dal muro."""
    if not (0.33 < o.z1 < 0.50 and max(o.larghezza, o.profondita) < 0.62 and min(o.larghezza, o.profondita) > 0.12):
        return None
    prove = []
    c, a = np.array(o.centro), np.radians(o.rotazione)
    for w in ctx.r.pareti:
        t, y = (c - w.a) @ w.direzione, (c - w.a) @ w.normale_interna
        lungo = abs(np.array([np.cos(a), np.sin(a)]) @ w.direzione) > 0.7
        l, p = (o.larghezza, o.profondita) if lungo else (o.profondita, o.larghezza)
        if 0.10 < t < w.lunghezza - 0.10 and 0.42 < y + p / 2 < 0.78 and 0.26 < l < 0.56:
            rif = ctx.di_parete(w)
            x = _vaso(ctx, rif, float(t), float(l), float(y + p / 2), o.z1)
            if x is not None and x.voto < 1.3:
                prove.append((rif, x))
    return min(prove, key=lambda y: y[1].voto) if prove else None


def _vaso(ctx: Contesto, rif, u, l, p, z1) -> Prova | None:
    """WC o bidet: decidono il catino aperto o chiuso, il rubinetto, la cassetta e l'appoggio a terra."""
    q = ctx.zona(rif, u - l / 2 - 0.05, u + l / 2 + 0.05, 0.012, p + 0.06, 0.03, max(min(z1 + 0.10, 1.10), 1.00), 16000)
    seduta = q[(q[:, 2] > 0.33) & (q[:, 2] < 0.52) & (q[:, 1] > 0.18)]
    quote = [z for z in _picchi(seduta[:, 2]) if 0.34 < z < 0.50]
    if len(q) < 60 or not quote:
        return None
    z = max(quote[:2])
    fascia = q[(q[:, 2] > z - 0.12) & (q[:, 2] < z + 0.03) & (q[:, 1] > 0.15)]
    ex = _denso(fascia[:, 0])
    if ex is None or not 0.26 < ex[1] - ex[0] < 0.48:
        return None
    u, l = (ex[0] + ex[1]) / 2, ex[1] - ex[0]
    ey = _denso(fascia[np.abs(fascia[:, 0] - u) < 0.10, 1], tutto=True)
    if ey is None or not 0.40 < ey[1] < 0.80:
        return None
    p = ey[1]
    x = np.abs(q[:, 0] - u)
    centro = q[(x < 0.09) & (q[:, 1] > p * 0.45) & (q[:, 1] < p * 0.75) & (q[:, 2] > z - 0.25) & (q[:, 2] < z + 0.03), 2]
    aperto = len(centro) > 15 and np.median(centro) < z - 0.045
    davanti = q[(x < l * 0.45) & (q[:, 1] > p * 0.55) & (q[:, 1] < p + 0.03)]
    if len(davanti) > 60 and (davanti[:, 2] > z + 0.15).mean() > 0.25:
        return None  # un vaso si abbassa davanti: se è alto anche lì è un mobile o una lavatrice
    alto = q[(q[:, 2] > z + 0.20) & (x < l * 0.5)]
    # Coperchio alzato o cassetta: qualcosa di largo che sale dalla seduta senza interruzioni.
    basso = q[(q[:, 2] > z + 0.06) & (q[:, 2] < z + 0.20) & (x < l * 0.5) & (q[:, 1] > 0.02) & (q[:, 1] < 0.30)]
    dietro = min(len(alto), len(basso)) > 60 and min(np.ptp(_denso(y[:, 0]) or (0, 0)) for y in (alto, basso)) > 0.18
    su = _sospeso(ctx, rif, u, l, p)
    z0 = 0.09 if su else 0.0  # il sotto non si vede mai: quota abituale
    if dietro:
        spesso = float(np.percentile(alto[:, 1], 85))
        cima = float(np.percentile(alto[:, 2], 98.5))
        piatto = alto[alto[:, 2] > cima - 0.03]
        # La cassetta ha un piano sopra, profondo almeno una decina di centimetri; il coperchio alzato no.
        ripiano = p > 0.56 and len(piatto) > 25 and np.ptp(np.percentile(piatto[:, 1], [5, 95])) > 0.07
        if spesso > 0.10 and (ripiano or p > 0.62):  # e nessun vaso senza cassetta sporge più di 62 cm
            seduta = min((0.38, 0.40, 0.42, 0.44, 0.46), key=lambda s: abs(s - (z + (0.015 if aperto else 0.0))))
            y = Prova("wc_monoblocco", u, l, p, 0.0, cima, {"seduta": seduta, "cassetta": float(np.clip(np.percentile(alto[alto[:, 2] > cima - 0.012, 1], 90), 0.11, 0.24)), "coperchio": "alzato" if aperto else "chiuso"})
            return _combacia(ctx, rif, q, y, ("p", "z1"), giri=3, incerto=0.008)
        # Coperchio alzato: z1 è la quota della seduta chiusa, più alta dell'anello misurato.
        libero = Prova("bidet_sospeso" if su else "bidet_terra", u, l, min(p, 0.62), z0, z, {})
        voto = _combacia(ctx, rif, q[q[:, 2] < z + 0.03], libero, ("p",), giri=2, incerto=0.008).voto
        return Prova("wc_sospeso" if su else "wc_terra", u, l, min(p, 0.72), z0, z + 0.020, {"coperchio": "alzato"}, voto)
    tipo = "bidet" if aperto else "wc"
    return _combacia(ctx, rif, q, Prova(f"{tipo}_{'sospeso' if su else 'terra'}", u, l, min(p, 0.62 if aperto else 0.72), z0, z, {}), ("u", "l", "p"), giri=3, incerto=0.006)


def _cima_larga(q, u, l, p, passo=0.015, largo=0.20) -> float | None:
    """Quota più alta a cui l'oggetto è ancora largo: rubinetti e flaconi, che sono stretti, non contano."""
    q = q[(np.abs(q[:, 0] - u) < l * 0.5) & (q[:, 1] > 0.06) & (q[:, 1] < p + 0.03) & (q[:, 2] > 0.6)]
    if len(q) < 60:
        return None
    k = ((q[:, 2] - 0.6) / passo).astype(int)
    for i in range(k.max(), -1, -1):
        x = q[k == i, 0]
        if len(x) >= 12 and np.ptp(np.percentile(x, [10, 90])) > largo and len(np.unique((x / 0.03).astype(int))) >= 5:
            return 0.6 + (i + 1) * passo
    return None


def _lavabo(ctx: Contesto, o: Oggetto) -> Prova | None:
    rif, u = ctx.di_oggetto(o)
    l, p = o.larghezza, float(np.clip(o.profondita, 0.32, 0.60))
    q = ctx.zona(rif, u - l / 2 - 0.05, u + l / 2 + 0.05, 0.012, p + 0.06, 0.12, 1.20, 9000)
    if len(q) < 60:
        return None
    alti = q[(q[:, 2] > 0.60) & (q[:, 2] < 1.02)]
    quote = _picchi(alti[:, 2])
    piano = o.altezza_piano if o.altezza_piano and 0.6 < o.altezza_piano < 1.05 else None
    if piano and all(abs(piano - z) > 0.02 for z in quote):
        quote.append(piano)
    quote = [z for z in quote if z > 0.62][:4]
    if not quote:
        return None
    cima = q[(np.abs(q[:, 2] - (piano or quote[0]) + 0.02) < 0.05) & (q[:, 1] > p * 0.12)]
    ex = _denso(cima[:, 0])
    if ex is not None and 0.34 < ex[1] - ex[0] < o.larghezza + 0.08:
        u, l = (ex[0] + ex[1]) / 2, ex[1] - ex[0]
        ey = _denso(cima[np.abs(cima[:, 0] - u) < l * 0.4, 1], tutto=True)
        if ey is not None and 0.28 < ey[1] < 0.68:
            p = ey[1]
    # Fin dove scende il frontale: è il fondo del mobile.
    # Solo la parte centrale: di fianco può esserci una lavatrice, che arriva a terra.
    fronte = q[(q[:, 1] > p - 0.07) & (q[:, 1] < p + 0.02) & (q[:, 2] < 0.75) & (np.abs(q[:, 0] - u) < 0.42 * l)]
    z0 = float(np.percentile(fronte[:, 2], 1.5)) if len(fronte) > 80 else None
    if z0 is not None and z0 < 0.14:
        z0 = 0.0
    # Il frontale di un mobile è un piano pieno: la sua larghezza si legge meglio di quella del piano.
    ef = _denso(q[(q[:, 1] > p - 0.05) & (q[:, 2] < 0.76), 0], quota=0.3)
    uf, lf = ((ef[0] + ef[1]) / 2, ef[1] - ef[0]) if ef is not None and ef[1] - ef[0] > 0.8 * l else (u, l)
    prove = []
    cima = _cima_larga(q, u, l, p)
    for z in quote:
        # Una ciotola d'appoggio sporge larga sopra il piano; sopra un catino incassato c'è solo il rubinetto.
        ciotola = cima is None or 0.06 < cima - z < 0.24
        incassato = cima is None or cima - z < 0.06
        if z0 is not None and z - z0 > 0.18 and l > 0.44:
            vasche = ({"vasche": "una"}, {"vasche": "due"}) if lf > 0.95 else ({},)
            if incassato:
                prove += [Prova("mobile_lavabo", uf, lf, p, z0, z, dict(k)) for k in vasche]
            if l > 0.55 and ciotola:
                prove += [Prova("mobile_ciotola", uf, lf, p, z0, z, {"ciotola": c, **k}) for c in (0.13, 0.15) for k in vasche]
        if l < 0.82:
            prove.append(Prova("lavabo_sospeso", u, l, p, 0.38 if o.z0 > 0.05 or z0 is None else 0.0, z, {}))
    if not prove:
        return None
    return min((_combacia(ctx, rif, q, x, incerto=0.008) for x in prove), key=lambda x: x.voto)


CANDIDATI = {  # nome dato dal riconoscimento per misure -> modelli da provare
    "Letto": ["letto"], "Divano": ["divano"], "Poltrona": ["poltrona"], "Tavolo": ["tavolo", "scrivania", "tavolo_tondo"], "Sedia": ["sedia", "poltrona"],
    "Sgabello": ["sgabello", "comodino", "ingombro"], "Armadio": ["armadio", "libreria", "frigorifero", "colonna_forno"], "Mobile basso": ["cassettiera", "mobile_tv", "base_cucina", "comodino"],
    "Pensile": ["pensile", "pensili_cucina", "mensola", "climatizzatore", "scaldabagno"], "Termosifone": ["radiatore"],
}  # fmt: skip


def _generico(ctx: Contesto, o: Oggetto, dove: str) -> Prova:
    nome = o.nome.rstrip(" 0123456789")
    rif, u = ctx.di_oggetto(o)
    base = Prova("ingombro", u, o.larghezza, o.profondita, o.z0, o.z1, {})
    if dove == "bagno":
        ids = {"Mobile basso": ["cassettiera", "colonna_mobile"], "Armadio": ["colonna_mobile"], "Pensile": ["pensile", "specchio_contenitore", "scaldabagno", "mensola"]}.get(nome, [])
    else:
        ids = CANDIDATI.get(nome, [])
    q = ctx.zona(rif, u - o.larghezza / 2 - 0.04, u + o.larghezza / 2 + 0.04, 0.012 if o.parete else -0.04, o.profondita + 0.04, max(o.z0, 0.02), o.z1 + 0.04)
    prove = []
    for i in ids:
        m = catalogo.modello(i)
        if m.l[0] * 0.9 <= o.larghezza <= m.l[2] * 1.1 and m.p[0] * 0.85 <= o.profondita <= m.p[2] * 1.15 and abs((o.z1 - o.z0) - (m.z1 - m.z0)) < 0.55 * max(m.z1 - m.z0, 0.3) + 0.1:
            prove.append(Prova(i, u, o.larghezza, o.profondita, o.z0, o.z1, {}))
    if not prove or len(q) < 60:
        return base
    prove = [_combacia(ctx, rif, q, x, giri=3) for x in prove]
    ingombro = _combacia(ctx, rif, q, base, giri=0)
    migliore = min(prove, key=lambda x: x.voto)
    return migliore if migliore.voto < max(ingombro.voto * 1.25, 0.45) else base


def _maniglia(ctx: Contesto, w: Parete, a) -> str:
    """Lato delle cerniere, dedotto dalla posizione della maniglia."""
    rif = ctx.di_parete(w)
    y = -(a.profondita or 0.0)
    q = rif.locali(ctx.p[(ctx.p[:, 2] > 0.85) & (ctx.p[:, 2] < 1.20)])
    q = q[(q[:, 0] > a.u0 + 0.03) & (q[:, 0] < a.u1 - 0.03) & (q[:, 1] > y + 0.025) & (q[:, 1] < y + 0.09)]
    if len(q) < 8:
        return "destra"
    return "destra" if np.median(q[:, 0]) < (a.u0 + a.u1) / 2 else "sinistra"


# --- Tutto insieme --------------------------------------------------------------------------------


def _elemento(ctx: Contesto, rif: Riferimento, x: Prova, codice: str, origine: str | None, misurato: dict, nominali=(), stimate=()) -> Elemento:
    m = catalogo.modello(x.modello)
    c = rif.a + rif.d * x.u
    return Elemento(codice, x.modello, m.nome, *(round(float(v), 4) for v in (x.l, x.p, x.z0, x.z1)), float(c[0]), float(c[1]), rif.gradi,
                    rif.parete.codice if rif.parete is not None else None, dict(x.opzioni), {}, origine, misurato, list(nominali), list(stimate))  # fmt: skip


def _pianta(rif: Riferimento, x: Prova, agio=0.0) -> Polygon:
    q = np.array([[x.u - x.l / 2 - agio, -agio, 0], [x.u + x.l / 2 + agio, -agio, 0], [x.u + x.l / 2 + agio, x.p + agio, 0], [x.u - x.l / 2 - agio, x.p + agio, 0]])
    return Polygon(rif.mondo(q)[:, :2])


def abbina(e, avanzamento=lambda p, t: None, dove: str | None = None) -> list[Elemento]:
    ctx = Contesto(e)
    r = ctx.r
    dove = dove or ambiente(r)
    fatti: list[tuple[Polygon, float, float]] = []  # pianta, z0, z1 di ciò che è già sistemato
    fuori: list[Elemento] = []
    presi: set[str] = set()

    def metti(rif, x: Prova | None, o: Oggetto | None, serie=True, stimate=(), nome=None):
        if x is None:
            return None
        misurato = {k: round(float(getattr(x, k)), 4) for k in ("l", "p", "z0", "z1")}
        nominali = _serie(ctx, x) if serie else []
        _angolo(ctx, rif, x)
        el = _elemento(ctx, rif, x, f"E{len(fuori) + 1}", o.codice if o else None, misurato, nominali, stimate)
        if nome:
            el.nome = nome
        fuori.append(el)
        fatti.append((_pianta(rif, x), x.z0, x.z1 + (0.16 if x.modello.startswith(("mobile", "lavabo", "bidet")) else 0.0)))
        if o:
            presi.add(o.codice)
        return el

    def gia_fatto(o: Oggetto):
        """L'oggetto è un frammento di qualcosa che è già stato sistemato."""
        rif, u = ctx.di_oggetto(o)
        g = _pianta(rif, Prova("", u, max(o.larghezza, 0.02), max(o.profondita, 0.02), 0, 0, {}))
        for q, z0, z1 in fatti:
            alto = min(o.z1, z1 + 0.05) - max(o.z0, z0 - 0.05)
            if alto > 0.35 * (o.z1 - o.z0) and g.intersection(q.buffer(0.035)).area > 0.5 * g.area:
                return True
        return False

    oggetti = [o for o in r.oggetti if not o.escluso]
    grandi = sorted(oggetti, key=lambda o: -o.larghezza * o.profondita * max(o.altezza, 0.05))

    # 1. Piatti doccia e vasche: hanno sempre misure di commercio e stanno contro i muri.
    docce = []
    for o in grandi:
        a, b = max(o.larghezza, o.profondita), min(o.larghezza, o.profondita)
        vasca = 1.15 < a < 2.0 and 0.6 < b < 1.0 and 0.40 < o.z1 < 0.72 and o.z0 < 0.17 and (dove == "bagno" or o.nome == "Vasca")
        piatto = dove == "bagno" and o.z0 < 0.03 and o.z1 < 0.14 and 0.62 < b and a < 2.1
        if not (vasca or piatto) or gia_fatto(o):
            continue
        rif, u = ctx.di_oggetto(o)
        if vasca and rif.parete is not None and o.profondita > o.larghezza:
            rif, u = _altra_parete(ctx, o) or (rif, u)
        l, p = (o.larghezza, o.profondita) if rif.parete is not None and rif.parete.codice == o.parete else (o.profondita, o.larghezza)
        x = Prova("vasca_incasso" if vasca else "piatto_doccia", u, l, p, 0.0, o.z1, {})
        if vasca and rif.parete is None:
            x.modello = "vasca_libera"
        if rif.parete is not None:
            q = ctx.zona(rif, u - l / 2 - 0.05, u + l / 2 + 0.05, 0.012, p + 0.06, 0.014, o.z1 + 0.05)
            if piatto:
                l, p, u = _bordi_piatto(ctx, rif, u, l, p, o.z1)
                x.u, x.l, x.p = u, l, p
            if vasca:
                sopra = ctx.zona(rif, u - l * 0.45, u + l * 0.45, 0.025, 0.24, o.z1 + 0.05, o.z1 + 0.45)
                x.opzioni = {"gruppo": "parete" if len(sopra) > 60 else "nessuno"}  # il rubinetto si disegna solo se c'è
                orlo = ctx.zona(rif, u - l / 2 - 0.05, u + l / 2 + 0.05, 0.012, p, o.z1 - 0.06, o.z1 + 0.02, 40_000)
                ex = _denso(orlo[:, 0], quota=0.5, salto=4)
                if ex is not None and abs(ex[1] - ex[0] - l) < 0.10:
                    a = 0.0 if ex[0] < 0.04 else ex[0]
                    b = rif.parete.lunghezza if rif.parete.lunghezza - ex[1] < 0.04 else ex[1]
                    x.u, x.l = (a + b) / 2, b - a
                x = _adatta(ctx, rif, _combacia(ctx, rif, q, x, incerto=0.02))
            else:
                _bordo_rialzato(rif, x, q)
        el = metti(rif, x, o)
        if piatto:
            docce.append((rif, x, el))

    # 2. Dentro la doccia: vetri, profili e colonna, spesso visti solo a pezzi.
    for rif, x, el in docce:
        _doccia(ctx, rif, x, oggetti, presi, metti)

    # 3. Sanitari, lavabi, elettrodomestici, riscaldamento. Prima i vasi visti a pezzi, che altrimenti resterebbero ingombri.
    if dove == "bagno":
        for o in grandi:
            if o.codice in presi or gia_fatto(o) or (o.parete is not None and min(o.larghezza, o.profondita) > 0.27):
                continue
            y = _vaso_a_pezzi(ctx, o)
            if y is not None:
                metti(y[0], _adatta(ctx, *y), o, serie=False, stimate=["z0"] if y[1].z0 > 0.02 else [])
    for o in grandi:
        if o.codice in presi or gia_fatto(o):
            continue
        rif, u = ctx.di_oggetto(o)
        l, p, h, muro = o.larghezza, o.profondita, o.altezza, o.parete is not None
        nome = o.nome.rstrip(" 0123456789")
        if muro and l < 0.17 and p > 0.30 and h > 0.40 and o.z0 > 0.04 and (altra := _altra_parete(ctx, o)):
            (rif, u), l = altra, p  # sottile e in un angolo: sta appeso all'altra parete
            p = float((np.array(o.centro) - rif.parete.a) @ rif.parete.normale_interna + o.larghezza / 2)  # sporge fin qui, anche se staccato dal muro
        if nome == "Trave":
            metti(rif, Prova("trave", u, l, p, o.z0, r.altezza, {}), o, serie=False)
            continue
        if nome == "Lastra di vetro":
            continue
        if dove == "bagno" and muro:
            if min(l, p) < 0.56 and max(l, p) < 0.90 and min(l, p) > 0.27 and 0.33 < o.z1 < 1.08:
                y = _sanitario(ctx, o)
                if y is not None and y[1].voto < 1.6:
                    y = (y[0], _adatta(ctx, *y, misure=("u", "l", "p", "z1") if y[1].z0 < 0.02 else ("u", "l", "p", "z0", "z1")))
                    metti(y[0], y[1], o, serie=False, stimate=["z0"] if y[1].z0 > 0.02 else [])
                    continue
            if 0.54 < l < 0.80 and 0.36 < p < 0.72 and 0.78 < o.z1 < 0.93 and o.z0 < 0.12:
                q = ctx.zona(rif, u - l / 2 - 0.05, u + l / 2 + 0.05, 0.012, p + 0.06, 0.03, o.z1 + 0.05, 9000)
                ex = _denso(q[q[:, 1] > p - 0.09, 0]) or (u - l / 2, u + l / 2)
                la = _combacia(ctx, rif, q, Prova("lavatrice", sum(ex) / 2, min(ex[1] - ex[0], 0.64), p, 0.0, o.z1, {}), incerto=0.01)
                lb = _lavabo(ctx, o)
                # A decidere è il sopra: un lavabo ha il catino e il rubinetto, una lavatrice è piatta.
                sopra = q[(np.abs(q[:, 0] - la.u) < 0.36 * la.l) & (q[:, 1] > 0.12 * la.p) & (q[:, 1] < 0.85 * la.p) & (q[:, 2] > o.z1 - 0.25)]
                piano = len(sopra) > 100 and (np.abs(sopra[:, 2] - la.z1) < max(0.02, 2 * r.rumore)).mean() > 0.9
                # E poggia a terra: se davanti, in basso, non c'è nulla ed è più larga di una lavatrice, è un mobile sospeso.
                fronte = q[(q[:, 1] > p - 0.05) & (np.abs(q[:, 0] - u) < 0.4 * l), 2]
                appeso = l > 0.66 and len(fronte) > 100 and (fronte < 0.25).mean() < 0.02
                if not (appeso and lb is not None and lb.voto < 1.3) and (lb is None or la.voto < lb.voto or (piano and la.voto < 0.9)):
                    metti(rif, _adatta(ctx, rif, la), o)
                    continue
            if 0.34 < l < 2.1 and 0.26 < p < 0.68 and 0.68 < o.z1 < 1.32:
                x = _lavabo(ctx, o)
                if x is not None and x.voto < 1.3:
                    if x.modello == "lavabo_sospeso":
                        x.z0 = _sotto_colonna(rif, ctx, x)
                    else:
                        _filo_piano(ctx, rif, x)
                    sotto = x.modello == "lavabo_sospeso" and x.z0 > 0.02  # la ceramica si restringe verso il basso: il fondo si vede di striscio
                    metti(rif, _adatta(ctx, rif, x), o, stimate=["z0"] if sotto else [])
                    continue
        if muro and p < 0.17 and 0.30 < l and h > 0.40 and o.z0 > 0.04:
            alto = o.z1 > 1.25 or h > 1.0
            x = Prova("termoarredo" if alto else "radiatore", u, l, p, o.z0, o.z1, {})
            _estremi(ctx, rif, x)
            metti(rif, x, o, serie=False)
            continue
        # Frammenti: cornici, maniglie, riflessi. Restano nell'elenco del rilievo ma non nel disegno.
        if min(l, p) < 0.045 or o.n_punti < 250 or l * p < 0.012 or (p < 0.07 and h < 0.4):
            continue
        x = _generico(ctx, o, dove)
        metti(rif, x, o, stimate=["p"] if "profondità" in o.incerte else [])

    # 4. Ciò che sta nelle pareti.
    for w in r.pareti:
        rif = ctx.di_parete(w)
        for a in w.aperture:
            u, l = (a.u0 + a.u1) / 2, a.u1 - a.u0
            if a.tipo == "specchio":
                sporge = float(np.clip(a.profondita or 0.02, 0.005, 0.25))
                tipo = "specchio_contenitore" if sporge > 0.075 else "specchio"
                x = Prova(tipo, u, l, sporge, a.z0, a.z1, {})
            elif a.tipo == "porta":
                x = Prova("porta" if a.profondita is not None else "vano", u, l, a.profondita or 0.10, a.z0, a.z1, {"mano": _maniglia(ctx, w, a)} if a.profondita is not None else {})
            elif a.tipo == "finestra" or (a.tipo == "nicchia" and a.z0 > 0.5 and a.z1 - a.z0 > 0.6 and l > 0.4):
                # Un vano così grande a mezz'altezza è una finestra di cui non è tornato il vetro.
                x = Prova("finestra", u, l, a.profondita or 0.12, a.z0, a.z1, {})
            else:
                continue
            misurato = {k: round(float(getattr(x, k)), 4) for k in ("l", "p", "z0", "z1")}
            nominali = _serie(ctx, x, 0.003)  # i bordi sono misurati sui raggi: basta poco per dire che non è quella di commercio
            fuori.append(_elemento(ctx, rif, x, f"E{len(fuori) + 1}", a.codice, misurato, nominali, ["l"] if a.parziale else []))
    if dove == "bagno":
        # Un bagno ha sempre un WC: se c'è solo un «bidet» era un WC ripreso senza coperchio.
        solo = [x for x in fuori if x.modello.startswith("bidet")]
        if solo and not any(x.modello.startswith("wc") for x in fuori):
            x = solo[0]
            x.modello = x.modello.replace("bidet", "wc")
            x.nome, x.z1 = catalogo.modello(x.modello).nome, round(x.z1 + 0.018, 4)
        _stessa_serie(ctx, fuori)
        _placche(ctx, fuori)
    return fuori


def _bordo_rialzato(rif, x: Prova, q):
    """Il fondo del piatto sta di solito un centimetro sotto il bordo: z1 è il bordo, quello che si misura col metro."""
    dx = np.minimum(q[:, 0] - (x.u - x.l / 2), x.u + x.l / 2 - q[:, 0])
    dy = x.p - q[:, 1]
    vicino = np.minimum(dx, dy)
    orlo, fondo = q[(vicino > 0.004) & (vicino < 0.030) & (q[:, 2] < 0.13), 2], q[(vicino > 0.09) & (q[:, 1] > 0.09) & (q[:, 2] < 0.13), 2]
    if len(orlo) < 60 or len(fondo) < 60:
        return
    basso, alto = float(np.median(fondo)), float(np.percentile(orlo, 70))
    if 0.004 < alto - basso < 0.035:
        x.z1, x.opzioni = alto, {"incavo": round(alto - basso, 4)}
    else:
        x.z1, x.opzioni = basso, {"incavo": 0.001}


def _filo_piano(ctx: Contesto, rif, x: Prova):
    """Sporgenza del piano di un mobile: dove si addensa il suo bordo davanti, maniglie escluse."""
    q = ctx.zona(rif, x.u - x.l * 0.48, x.u + x.l * 0.48, x.p - 0.09, x.p + 0.05, x.z1 - 0.040, x.z1 + 0.004, 20_000)
    if len(q) < 80:
        return
    b = np.arange(x.p - 0.09, x.p + 0.054, 0.004)
    h = np.convolve(np.histogram(q[:, 1], b)[0], np.ones(3), "same")
    k = int(h.argmax())
    vicini = q[np.abs(q[:, 1] - (b[k] + 0.002)) < 0.008, 1]
    if h[k] > 0.25 * len(q) and len(vicini) > 40:
        x.p = float(np.median(vicini)) + 0.002


def _sotto_colonna(rif, ctx: Contesto, x: Prova) -> float:
    """Fin dove scende la semicolonna; 0 se è una colonna che arriva a terra."""
    q = ctx.zona(rif, x.u - 0.12, x.u + 0.12, 0.05, 0.30, 0.03, x.z1 - 0.15, 8000)
    d = _denso(q[:, 2], passo=0.01, quota=0.25)
    return x.z0 if d is None else (0.0 if d[0] < 0.06 else float(d[0]))


def _estremi(ctx: Contesto, rif, x: Prova):
    """Larghezza e altezza lette dove i punti sono fitti, non fino all'ultimo punto sparso."""
    q = ctx.zona(rif, x.u - x.l / 2 - 0.10, x.u + x.l / 2 + 0.10, 0.02, x.p + 0.04, max(x.z0 - 0.08, 0.02), x.z1 + 0.08, 30_000)
    ex, ez = _denso(q[:, 0], quota=0.35), _denso(q[:, 2], quota=0.25, salto=8)
    if ex is not None and abs(ex[1] - ex[0] - x.l) < 0.12:
        x.u, x.l = (ex[0] + ex[1]) / 2, ex[1] - ex[0]
    if ez is not None and abs(ez[1] - ez[0] - (x.z1 - x.z0)) < 0.15:
        x.z0, x.z1 = ez


def _bordi_piatto(ctx: Contesto, rif, u, l, p, z1):
    """Un piatto alto due o tre centimetri si misura solo dai bordi: quello verso il muro è il muro stesso."""
    w = rif.parete
    q = ctx.zona(rif, u - l / 2 - 0.12, u + l / 2 + 0.12, 0.015, p + 0.10, max(0.012, z1 * 0.55), z1 + 0.02, 20000)
    ex, ey = _denso(q[:, 0], quota=0.35, salto=4), _denso(q[:, 1], quota=0.35, salto=4)
    a, b = ex if ex is not None else (u - l / 2, u + l / 2)
    y = ey[1] if ey is not None else p
    # Fra il piatto e il muro d'angolo non resta mai una fessura: se non si vede il bordo è perché è nascosto.
    if a < 0.14:
        a = 0.0
    if b > w.lunghezza - 0.14:
        b = w.lunghezza
    if abs((b - a) - l) > 0.16 or abs(y - p) > 0.10:
        return l, p, u
    # Se di fronte c'è un altro muro il piatto arriva fin lì.
    k = ctx.r.pareti.index(w)
    for v in (ctx.r.pareti[k - 1], ctx.r.pareti[(k + 1) % len(ctx.r.pareti)]):
        if abs(v.lunghezza - y) < 0.07 and v.normale_interna @ w.normale_interna < 0.2 and min(a, w.lunghezza - b) < 1e-6:
            y = v.lunghezza if (a == 0.0) == (v is ctx.r.pareti[k - 1]) else y
    return b - a, y, (a + b) / 2


def _altra_parete(ctx: Contesto, o: Oggetto):
    """Parete perpendicolare a quella trovata, contro cui sta il lato lungo."""
    qui = ctx.r.parete(o.parete)
    c = np.array(o.centro)
    for w in ctx.r.pareti:
        if abs(w.direzione @ qui.direzione) > 0.2:
            continue
        t, y = (c - w.a) @ w.direzione, (c - w.a) @ w.normale_interna
        if abs(y - o.larghezza / 2) < 0.06 and 0 < t < w.lunghezza:
            return ctx.di_parete(w), float(t)
    return None


def _doccia(ctx: Contesto, rif: Riferimento, x: Prova, oggetti, presi, metti):
    """Vetri sui lati liberi del piatto e colonna sulla parete, dai frammenti che ne ha visto il laser."""
    zona = _pianta(rif, x, 0.09)
    z0 = x.z1
    sul_bordo = {"fronte": [], "sinistra": [], "destra": []}
    colonna = []
    for o in oggetti:
        if o.codice in presi or not zona.contains(Polygon([np.array(o.centro) + q for q in ((-1e-3, 0), (1e-3, 0), (0, 1e-3))])):
            continue
        r2, u2 = ctx.di_oggetto(o)
        q = rif.locali(np.c_[np.array(_pianta(r2, Prova("", u2, o.larghezza, o.profondita, 0, 0, {})).exterior.coords)[:4], np.zeros(4)])
        a0, b0 = q.min(0)[:2] - [x.u - x.l / 2, 0]
        a1, b1 = q.max(0)[:2] - [x.u - x.l / 2, 0]
        alto = o.z1 > 1.5 and o.altezza > 0.5
        if alto and min(a1 - a0, b1 - b0) < 0.14:
            if a1 < 0.13:
                sul_bordo["sinistra"].append((o, b0, b1))
                continue
            if a0 > x.l - 0.13:
                sul_bordo["destra"].append((o, b0, b1))
                continue
            if b0 > x.p - 0.13:
                sul_bordo["fronte"].append((o, a0, a1))
                continue
        if o.z1 > 1.7 and o.larghezza < 0.7 and o.profondita < 0.75:
            colonna.append(o)
    # Un lato contro il muro non può avere il vetro.
    w = rif.parete
    k = ctx.r.pareti.index(w)
    libero = {"fronte": True, "sinistra": x.u - x.l / 2 > 0.06 or ctx.r.pareti[k - 1].lunghezza < x.p * 0.5,
              "destra": x.u + x.l / 2 < w.lunghezza - 0.06 or ctx.r.pareti[(k + 1) % len(ctx.r.pareti)].lunghezza < x.p * 0.5}  # fmt: skip
    # Il fronte può essere a sua volta contro un muro (piatto passante).
    fondo = rif.mondo(np.array([[x.u, x.p + 0.06, 0]]))[0, :2]
    if not ctx.stanza.contains(Polygon([fondo + q for q in ((-1e-3, 0), (1e-3, 0), (0, 1e-3))])):
        libero["fronte"] = False
    vetri = {}
    for lato, parti in sul_bordo.items():
        if not libero[lato] or not parti:
            continue
        lung = x.l if lato == "fronte" else x.p
        esteso = max(b for _, _, b in parti) - min(a for _, a, _ in parti)
        if esteso > 0.35 * lung or any(o.larghezza > 0.3 or o.profondita > 0.3 for o, _, _ in parti) or len(parti) > 1:
            vetri[lato] = parti
    for lato, parti in vetri.items():
        for o, _, _ in parti:
            presi.add(o.codice)
        cima = float(np.clip(np.median([o.z1 for o, _, _ in parti]), 1.70, 2.20))
        passo = 0.05
        cima = round(cima / passo) * passo if abs(cima - round(cima / passo) * passo) < 1.5 * ctx.tol else cima
        if lato == "fronte":
            sotto = Riferimento(rif.a + rif.n * (x.p - 0.025), rif.d, rif.n)
            metti(sotto, Prova("lastra", x.u, x.l, 0.022, z0, cima, {}), parti[0][0], serie=False)
        else:  # x lungo la sporgenza, con il profilo a muro contro la parete
            s = -1 if lato == "sinistra" else 1
            q = rif.a + rif.d * (x.u + s * (x.l / 2 - 0.0125))
            sotto = Riferimento(q + rif.d * 0.011, rif.n, -rif.d)
            metti(sotto, Prova("lastra", x.p / 2, x.p, 0.022, z0, cima, {}), parti[0][0], serie=False)
    if colonna:
        o = max(colonna, key=lambda o: o.n_punti)
        for c in colonna:
            presi.add(c.codice)
        r2, u2 = ctx.di_oggetto(o)
        if r2.parete is not None:
            q = ctx.zona(r2, u2 - 0.25, u2 + 0.25, 0.012, 0.65, 0.8, min(o.z1 + 0.1, ctx.r.altezza - 0.03))
            alti = q[q[:, 2] > o.z1 - 0.12]
            if len(alti) > 20:
                u2 = float(np.median(alti[:, 0]))
            metti(r2, Prova("colonna_doccia", u2, 0.25, float(np.clip(o.profondita, 0.35, 0.60)), max(o.z1 - 1.12, 0.9), o.z1 - 0.055, {}), o, serie=False)


def _placche(ctx: Contesto, fuori: list[Elemento]):
    """La placca di scarico è a filo muro: lo scanner non la distingue, ma con un WC senza cassetta c'è sempre."""
    for w in [x for x in fuori if x.modello in ("wc_sospeso", "wc_terra")]:
        m = catalogo.modello("placca")
        fuori.append(Elemento(f"E{len(fuori) + 1}", "placca", m.nome, m.l[1], m.p[1], m.z0, m.z1, w.x, w.y, w.rotazione, w.parete, {}, {}, None, {}, [], ["posizione"]))
