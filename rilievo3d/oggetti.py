"""Riconoscimento degli oggetti e ricostruzione della loro forma.

Due fonti di informazione:
- i punti misurati, che danno la posizione precisa delle facce visibili;
- i raggi, che dicono quali zone sono sicuramente vuote (un raggio le ha
  attraversate) e quali sono solo nascoste.
"""

from __future__ import annotations

import numpy as np
from contourpy import contour_generator
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely import contains_xy
from shapely.geometry import MultiPolygon, Point, Polygon
from shapely.ops import unary_union

from .geometria import normali, riduci
from .modello import Oggetto, Parete, Prisma

RAGGIO_TREPPIEDE = 0.20
CELLA = 0.02  # maglia per i contorni in pianta


class Griglia:
    """Volume della stanza in cubetti: `vuoto` = attraversato da almeno due raggi."""

    def __init__(self, poligono: Polygon, altezza: float, raggi, voxel: float):
        x0, y0, x1, y1 = poligono.bounds
        self.v = voxel
        self.lo = np.array([x0 - 2 * voxel, y0 - 2 * voxel, 0.0])
        self.dim = np.ceil((np.array([x1 + 2 * voxel, y1 + 2 * voxel, altezza + voxel]) - self.lo) / voxel).astype(int)
        passati = np.zeros(int(np.prod(self.dim)), np.int32)
        rng = np.random.default_rng(0)
        for o, p in raggi:
            if len(p) > 400_000:
                p = p[rng.choice(len(p), 400_000, replace=False)]
            d = p - o
            lung = np.linalg.norm(d, axis=1)
            d = d / lung[:, None]
            # Ci si ferma prima del punto colpito: quel cubetto non è vuoto.
            fine = np.minimum(lung - 1.8 * voxel, float(np.linalg.norm(self.dim * voxel)))
            for t in np.arange(0.1, fine.max(initial=0), 0.7 * voxel):
                vivi = fine > t
                d, fine = d[vivi], fine[vivi]
                k = self.indici(o + d * t)
                passati += np.bincount(k[k >= 0], minlength=len(passati)).astype(np.int32)
        self.passati = passati.reshape(self.dim)
        self.vuoto = self.passati >= 2
        self.con_raggi = bool(raggi)

    def indici(self, p):
        k = np.floor((p - self.lo) / self.v).astype(int)
        ok = (k >= 0).all(1) & (k < self.dim).all(1)
        return np.where(ok, (k[:, 0] * self.dim[1] + k[:, 1]) * self.dim[2] + k[:, 2], -1)

    def occupa(self, p):
        g = np.zeros(int(np.prod(self.dim)), bool)
        k = self.indici(p)
        g[k[k >= 0]] = True
        return g.reshape(self.dim)

    def colonne_in(self, poligono):
        ii, jj = np.meshgrid(np.arange(self.dim[0]), np.arange(self.dim[1]), indexing="ij")
        return contains_xy(poligono, self.lo[0] + (ii + 0.5) * self.v, self.lo[1] + (jj + 0.5) * self.v)

    def quota_vuota(self, punti) -> float:
        """Frazione di questi punti che cade in spazio sicuramente vuoto."""
        k = self.indici(punti)
        k = k[k >= 0]
        return float(self.vuoto.ravel()[k].mean()) if len(k) else 1.0


def trova_oggetti(p, poligono: Polygon, altezza, pareti: list[Parete], raggi, rumore, dubbi=None) -> list[Oggetto]:
    """p: punti grezzi in coordinate della stanza (pavimento a z = 0).

    dubbi: ritorni isolati scartati in precedenza, fra cui si cercano i vetri.
    """
    margine = max(0.03, 4 * rumore)
    basso = max(0.03, 4 * rumore)
    p = p[contains_xy(poligono, p[:, 0], p[:, 1])]
    pedane = _pedane(p, rumore, pareti, margine)
    pavimento = np.zeros(len(p))
    for forma, quota in pedane:
        pavimento[contains_xy(forma.buffer(0.02), p[:, 0], p[:, 1])] = quota
    ok = (p[:, 2] > pavimento + basso) & (p[:, 2] < altezza - margine)
    for w in pareti:
        r = p[:, :2] - w.a
        d, t = r @ w.normale_interna, r @ w.direzione
        ok &= ~((np.abs(d) < margine) & (t > -margine) & (t < w.lunghezza + margine))
    for o, _ in raggi:  # il treppiede sotto lo strumento
        ok &= ~((np.hypot(p[:, 0] - o[0], p[:, 1] - o[1]) < RAGGIO_TREPPIEDE) & (p[:, 2] < o[2] + 0.1))
    q = p[ok]
    oggetti = [_pedana(forma, quota, pareti) for forma, quota in pedane]
    if len(q) > 50:
        # Punti isolati: riflessi e spruzzi del laser.
        vicini = cKDTree(q).query(q, k=5, workers=-1)[0][:, 4]
        q = q[vicini < 0.05]
    if len(q) > 50:
        g = Griglia(poligono, altezza, raggi, 0.03 if poligono.area < 15 else 0.04)
        rng = np.random.default_rng(0)
        gruppi = [z for y in _gruppi(q, g) for x in _separa_vicini(y, pareti) for z in _separa_per_fondo(x, pareti, g)]
        for pq in _unisci_travi(gruppi, altezza - margine):
            ampiezza = np.sort(np.percentile(pq, 99, axis=0) - np.percentile(pq, 1, axis=0))
            if len(pq) < 40 or ampiezza[2] < 0.10 or ampiezza[1] < 0.05 or _solo_parete(pq, pareti, margine):
                continue
            ogg = _ricostruisci(pq, g, altezza, pareti, raggi, margine, pedane, rumore)
            if ogg is not None:
                ogg.campione = pq if len(pq) < 6000 else pq[rng.choice(len(pq), 6000, replace=False)]
                oggetti.append(ogg)
    oggetti = _ricomponi(_senza_doppioni(oggetti), pareti)
    if dubbi is not None:
        oggetti += _vetri(dubbi, poligono, pareti, rumore)
    oggetti.sort(key=lambda o: -o.volume)
    for i, o in enumerate(oggetti, 1):
        o.codice = f"O{i}"
    numera(oggetti)
    return oggetti


def numera(oggetti: list[Oggetto]) -> None:
    """Distingue gli oggetti con lo stesso nome: Lavabo, Lavabo 2..."""
    conta: dict[str, int] = {}
    for o in oggetti:
        conta[o.nome] = conta.get(o.nome, 0) + 1
        if conta[o.nome] > 1:
            o.nome = f"{o.nome} {conta[o.nome]}"


def _ricomponi(oggetti: list[Oggetto], pareti: list[Parete]) -> list[Oggetto]:
    """Riunisce piede e corpo separati dalla propria ombra: il vaso e la sua base, il lavabo e la colonna."""
    dire = {w.codice: (np.array(w.a), w.direzione, w.normale_interna) for w in pareti}
    fatto = True
    while fatto:
        fatto = False
        for sopra in oggetti:
            if sopra.parete not in dire or sopra.area_pianta > 0.75 or sopra.schematico:
                continue
            a, e, n = dire[sopra.parete]
            u, v = (np.array(sopra.centro) - a) @ e, (np.array(sopra.centro) - a) @ n
            for sotto in oggetti:
                if sotto is sopra or sotto.schematico or not -0.05 < sopra.z0 - sotto.z1 < 0.28:
                    continue
                # Ingombro del pezzo basso nel riferimento del pezzo alto.
                c = np.vstack([p.contorno for p in sotto.prismi]) - a
                us, vs = c @ e, c @ n
                largo = np.ptp(us)
                if abs((us.min() + us.max()) / 2 - u) < 0.09 and largo < 0.8 * sopra.larghezza and vs.max() < v + sopra.profondita / 2 + 0.03 and vs.min() > -0.02:
                    sopra.prismi += sotto.prismi
                    sopra.z0, sopra.z1 = min(sopra.z0, sotto.z0), max(sopra.z1, sotto.z1)
                    sopra.volume += sotto.volume
                    sopra.n_punti += sotto.n_punti
                    sopra.incerte = [x for x in sopra.incerte if x != "quota inferiore"] + [x for x in sotto.incerte if x == "quota inferiore"]
                    if sopra.campione is not None and sotto.campione is not None:
                        sopra.campione = np.vstack([sopra.campione, sotto.campione])
                    sopra.nome = _nome_probabile(sopra)
                    oggetti = [o for o in oggetti if o is not sotto]
                    fatto = True
                    break
            if fatto:
                break
    return oggetti


def _gruppi(q, g: Griglia):
    """Divide i punti in oggetti separati; le schegge vanno al vicino più prossimo."""
    et, n = ndimage.label(g.occupa(q), np.ones((3, 3, 3)))
    gruppo = et.ravel()[np.maximum(g.indici(q), 0)]
    quanti = np.bincount(gruppo, minlength=n + 1)
    quanti[0] = 0
    grandi = [i for i in np.argsort(-quanti) if quanti[i] >= 200]
    if not grandi:
        return [q[gruppo == i] for i in range(1, n + 1)]
    for i in np.flatnonzero((quanti > 0) & (quanti < 200)):
        scheggia = q[gruppo == i]
        for j in grandi:
            if quanti[i] < 0.15 * quanti[j]:
                d, _ = cKDTree(q[gruppo == j]).query(scheggia[:20], distance_upper_bound=2.2 * g.v)
                if np.isfinite(d).any():
                    gruppo[gruppo == i] = j
                    break
    return [q[gruppo == i] for i in np.unique(gruppo) if i > 0]


def _separa_vicini(q, pareti, passo=0.01, vuoto=0.025):
    """Divide due oggetti affiancati che pochi punti sparsi nel mezzo avevano fatto sembrare uno solo.

    Si taglia solo dove, da parte a parte e a ogni altezza, non c'è quasi nulla per almeno 2 o 3 cm:
    fra le gambe di un tavolo il piano c'è sempre, quindi il tavolo resta intero.
    """
    if len(q) < 800:
        return [q]
    assi = []
    for w in pareti:
        if all(abs(w.direzione @ a) < 0.95 for a in assi):
            assi.append(w.direzione)
    for a in assi:
        t = q[:, :2] @ a
        k = ((t - t.min()) / passo).astype(int)
        h = np.bincount(k)
        scarso = h <= max(2, 0.05 * np.median(h[h > 0]))
        et, n = ndimage.label(scarso)
        for i in range(1, n + 1):
            z = np.flatnonzero(et == i)
            prima, dopo = h[: z[0]].sum(), h[z[-1] + 1 :].sum()
            if len(z) * passo >= vuoto and min(prima, dopo) > max(300, 0.05 * len(q)):
                return [*_separa_vicini(q[k < z[0]], pareti), *_separa_vicini(q[k > z[-1]], pareti)]
    return [q]


def _separa_per_fondo(q, pareti, griglia, passo=0.03, minimo=0.33):
    """Divide un mobile sospeso da ciò che gli sta accanto fino a terra, anche se si toccano.

    Lungo la parete si guarda fin dove scende il frontale: dove passa di colpo da terra a sospeso cambia oggetto.
    Non vedere la parte bassa non basta, può essere coperta: sotto al mobile sospeso devono essere passati dei raggi.
    """
    if len(q) < 800 or q[:, 2].max() > 1.5 or q[:, 2].min() > 0.12:
        return [q]
    c = np.median(q[:, :2], axis=0)
    vicine = [w for w in pareti if 0 < (c - w.a) @ w.direzione < w.lunghezza]
    if not vicine:
        return [q]
    w = min(vicine, key=lambda w: abs((c - w.a) @ w.normale_interna))
    t, y = (q[:, :2] - w.a) @ w.direzione, (q[:, :2] - w.a) @ w.normale_interna
    if np.ptp(t) < 2 * minimo + 0.1 or np.percentile(y, 50) > 0.7:
        return [q]
    k = ((t - t.min()) / passo).astype(int)
    fondo = np.full(k.max() + 1, np.nan)
    for i in range(len(fondo)):
        qui = k == i
        if qui.sum() < 12:
            continue
        davanti = qui & (y > np.percentile(y[qui], 97) - 0.12) & (q[:, 2] < 0.75)
        if davanti.sum() >= 6:
            fondo[i] = np.percentile(q[davanti, 2], 4)
    noti = np.flatnonzero(np.isfinite(fondo))
    if len(noti) < 2 * minimo / passo:
        return [q]
    sospeso = ndimage.median_filter((np.interp(np.arange(len(fondo)), noti, fondo[noti]) > 0.19).astype(np.uint8), 5, mode="nearest")
    cambi = [0, *(np.flatnonzero(np.diff(sospeso)) + 1), len(sospeso)]
    tratti = [(a, b) for a, b in zip(cambi, cambi[1:])]
    if len(tratti) < 2 or min(b - a for a, b in tratti) * passo < minimo:
        return [q]
    for a, b in tratti:
        if sospeso[a]:
            fronte = np.percentile(y[(k >= a) & (k < b)], 97)
            uu, yy, zz = np.meshgrid(np.arange(a * passo + 0.04, b * passo - 0.04, 0.03), np.arange(fronte - 0.22, fronte - 0.05, 0.03), (0.06, 0.09, 0.12))
            sotto = np.array(w.a) + (uu.ravel() + t.min())[:, None] * w.direzione + yy.ravel()[:, None] * w.normale_interna
            if griglia.quota_vuota(np.c_[sotto, zz.ravel()]) < 0.15:
                return [q]
    parti = [q[(k >= a) & (k < b)] for a, b in tratti]
    return parti if min(len(x) for x in parti) > 300 else [q]


def _unisci_travi(gruppi, soffitto):
    """Una trave coperta a tratti dà più gruppi: stessa quota e stesso allineamento."""
    travi, altri = [], []
    for q in gruppi:
        if len(q) < 40 or np.percentile(q[:, 2], 1) < 1.7 or np.percentile(q[:, 2], 99) < soffitto - 0.06:
            altri.append(q)
            continue
        lo, hi = np.percentile(q, 1, axis=0), np.percentile(q, 99, axis=0)
        for t in travi:
            stessa = abs(t[0][2] - lo[2]) < 0.03 and any(abs(t[0][k] - lo[k]) < 0.04 and abs(t[1][k] - hi[k]) < 0.04 for k in (0, 1))
            if stessa:
                t[2].append(q)
                break
        else:
            travi.append((lo, hi, [q]))
    return altri + [np.vstack(t[2]) for t in travi]


def _senza_doppioni(oggetti: list[Oggetto]) -> list[Oggetto]:
    """Toglie il fondo delle vasche letto come pedana e le schegge staccate dalle travi."""
    piante = [unary_union([Polygon(p.contorno).buffer(0) for p in o.prismi]) for o in oggetti]
    tenuti = []
    for i, o in enumerate(oggetti):
        doppio = False
        for j, x in enumerate(oggetti):
            if i == j or x.nome == "Lastra di vetro":
                continue
            if o.z1 < 0.13 and x.z0 < 0.05 and x.z1 > 0.3 and piante[i].intersection(piante[j]).area > 0.6 * piante[i].area:
                doppio = True
            if o.nome == x.nome == "Trave" and abs(o.z0 - x.z0) < 0.04 and piante[i].area < 0.15 * piante[j].area:
                doppio |= piante[i].distance(piante[j]) < 0.10
        if not doppio:
            tenuti.append(o)
    return tenuti


def _solo_parete(q, pareti, margine):
    """Residui di intonaco, battiscopa e imperfezioni a ridosso del muro."""
    for w in pareti:
        d = (q[:, :2] - w.a) @ w.normale_interna
        if np.percentile(d, 98) < margine + 0.015 and np.percentile(d, 2) > -margine:
            return True
    return False


# --- Piatti doccia, gradini e pedane -------------------------------------------------


def _pedane(p, rumore, pareti, margine) -> list[tuple[Polygon, float]]:
    """Zone di pavimento rialzate di pochi centimetri."""
    passo = 0.05
    q = p[(p[:, 2] > -0.05) & (p[:, 2] < 0.13)]
    if len(q) < 200:
        return []
    lo = q[:, :2].min(0)
    k = ((q[:, :2] - lo) / passo).astype(int)
    dim = k.max(0) + 1
    chiave = k[:, 0] * dim[1] + k[:, 1]
    ordine = np.lexsort((q[:, 2], chiave))
    chiavi, inizio, n = np.unique(chiave[ordine], return_index=True, return_counts=True)
    mediana = q[ordine[inizio + n // 2], 2]
    alta = np.zeros(dim[0] * dim[1], bool)
    # Il pavimento misurato può stare qualche millimetro sotto o sopra lo zero: conta il rialzo rispetto a lui.
    vicino = np.abs(mediana) < 0.010
    zero = float(np.median(mediana[vicino])) if vicino.sum() > 30 else 0.0
    alta[chiavi] = (mediana - zero > np.maximum(0.012, 4 * rumore / np.sqrt(n))) & (n >= 3)
    alta = ndimage.binary_opening(ndimage.binary_closing(np.pad(alta.reshape(dim), 2)), iterations=2)[2:-2, 2:-2]
    et, quante = ndimage.label(alta)
    fuori = []
    for i in range(1, quante + 1):
        m = (et == i)[k[:, 0], k[:, 1]]
        if (et == i).sum() * passo**2 < 0.20:
            continue
        z = q[m, 2]
        quota = float(np.median(z))
        piatta = np.abs(z - quota) < max(0.006, 3 * rumore)
        if quota > 0.12 or piatta.mean() < 0.6:
            continue
        sopra = q[m][piatta][:, :2]
        rett = _rettangolo_minimo(sopra, pareti)
        if (et == i).sum() * passo**2 < 0.65 * rett.area:
            continue
        r = _accosta(_lati_sui_punti(np.array(rett.exterior.coords)[:4], sopra), pareti, margine)
        fuori.append((Polygon(r), quota))
    return fuori


def _pedana(forma: Polygon, quota: float, pareti) -> Oggetto:
    prisma = Prisma([(float(x), float(y)) for x, y in forma.exterior.coords[:-1]], 0.0, quota)
    o = _oggetto([prisma], forma, 0, None, pareti, [])
    o.nome = "Piatto doccia" if 0.4 < forma.area < 2.0 else "Pedana"
    xx, yy = np.meshgrid(*(np.arange(a, b, 0.03) for a, b in zip(forma.bounds[:2], forma.bounds[2:])))
    q = np.c_[xx.ravel(), yy.ravel()]
    q = q[contains_xy(forma, q[:, 0], q[:, 1])]
    o.campione = np.vstack([np.c_[q, np.full(len(q), z)] for z in (quota, quota / 2)])
    return o


# --- Ricostruzione di un oggetto -------------------------------------------------------


def _ricostruisci(q, g: Griglia, altezza, pareti, raggi, margine, pedane, rumore) -> Oggetto | None:
    if len(q) > 40_000:
        q = q[np.random.default_rng(0).choice(len(q), 40_000, replace=False)]
    nn, _ = normali(q, k=24, raggio=max(0.04, 4 * rumore))
    z1 = _cima(q, nn)
    z_min = float(np.percentile(q[:, 2], 0.2))
    base = _rettangolo_minimo(q[:, :2], pareti)
    lastra = _e_lastra(q, base, g, pareti)

    if z_min > 1.7 and z1 > altezza - margine - 0.06:  # attaccato al soffitto
        basso = _faccia_orizzontale(q, nn, z_min)
        return _blocco_unico(base, q, nn, basso, altezza, pareti, margine, [], "Trave")

    incerte: list[str] = []
    occhio = min((o[2] for o, _ in raggi), default=np.inf)
    presunta = False
    if raggi and z1 > occhio - 0.05:
        base, presunta = _fino_alla_parete(base, g, z_min, z1, pareti)
        if presunta:
            incerte.append("profondità")
    appoggio = _appoggio(base, pedane)
    lati = np.array(base.exterior.coords)
    sottile = np.sort(np.hypot(*np.diff(lati[:4], axis=0).T))[0] < 0.16
    if presunta or sottile or lastra:
        z0 = z_min if _sospeso(base, z_min, appoggio, g) else appoggio
        return _blocco_unico(base, q, nn, z0, z1, pareti, margine, incerte, "Lastra di vetro" if lastra else None)

    prismi = _strati(q, nn, g, z_min, z1, pareti, margine, appoggio, rumore)
    if not prismi:
        return _blocco_unico(base, q, nn, appoggio, z1, pareti, margine, incerte, None)
    rett = _lati_sui_punti(np.array(base.exterior.coords)[:4], q[:, :2], nn)
    rett = Polygon(_accosta(rett, pareti, margine))
    if len(prismi) == 1 and prismi[0].cerchio:
        x, y, raggio = prismi[0].cerchio
        rett = Point(x, y).buffer(raggio, quad_segs=1).envelope
    return _oggetto(prismi, rett, len(q), _piano_principale(q, nn), pareti, incerte + _lati_nascosti(rett, z1, g, pareti))


def _blocco_unico(base, q, nn, z0, z1, pareti, margine, incerte, nome):
    r = _lati_sui_punti(np.array(base.exterior.coords)[:4], q[:, :2], nn)
    r = _accosta(r, pareti, margine)
    rett = Polygon(r)
    if rett.area < 1e-5 or z1 - z0 < 0.02:
        return None
    prisma = Prisma([(float(x), float(y)) for x, y in r], float(z0), float(z1))
    o = _oggetto([prisma], rett, len(q), None, pareti, incerte)
    if nome:
        o.nome = nome
    return o


def _oggetto(prismi, rett: Polygon, n_punti, piano, pareti, incerte) -> Oggetto:
    """Misure d'insieme; per gli oggetti addossati la sporgenza parte dal muro."""
    forme = [Polygon(p.contorno, p.fori) for p in prismi]
    pianta = unary_union([Polygon(f.exterior) for f in forme])
    r = np.array(rett.exterior.coords)[:4]
    addossato = None
    for w in pareti:
        d, t = (r - w.a) @ w.normale_interna, (r - w.a) @ w.direzione
        vicini = np.argsort(d)[:2]
        if d[vicini].max() < 0.13 and np.ptp(d[vicini]) < 0.03 and t.max() > 0.02 and t.min() < w.lunghezza - 0.02:
            lungo = float(np.ptp(t))
            # In un angolo prevale la parete a contatto, poi quella con il lato più lungo.
            voto = (d[vicini].max() < 0.03, lungo)
            if addossato is None or voto > addossato[3]:
                addossato = (w, lungo, float(d.max()), voto)
    if addossato:
        w, largo, prof, _ = addossato
        ang = float(np.degrees(np.arctan2(w.direzione[1], w.direzione[0])))
        nome_parete = w.codice
    else:
        lati = r[1] - r[0], r[2] - r[1]
        i = int(np.hypot(*lati[1]) > np.hypot(*lati[0]))
        largo, prof = float(np.hypot(*lati[i])), float(np.hypot(*lati[1 - i]))
        ang = float(np.degrees(np.arctan2(lati[i][1], lati[i][0])))
        nome_parete = None
    c = r.mean(0)
    o = Oggetto(
        codice="", nome="", centro=(float(c[0]), float(c[1])), larghezza=largo, profondita=prof,
        z0=min(p.z0 for p in prismi), z1=max(p.z1 for p in prismi), rotazione=round((ang + 90) % 180 - 90, 1),
        parete=nome_parete, altezza_piano=piano, area_pianta=float(pianta.area),
        volume=float(sum(f.area * (p.z1 - p.z0) for f, p in zip(forme, prismi))), n_punti=n_punti,
        incerte=incerte, prismi=prismi,
    )  # fmt: skip
    o.nome = _nome_probabile(o)
    return o


def _cima(q, nn):
    """Quota superiore: il piano più alto se si vede, altrimenti il punto più alto."""
    piatti = q[np.abs(nn[:, 2]) > 0.85, 2]
    alto = float(np.percentile(q[:, 2], 99.9))
    vicini = piatti[np.abs(piatti - alto) < 0.03]
    if len(vicini) > max(15, 0.02 * len(q)):
        h, b = np.histogram(vicini, np.arange(alto - 0.034, alto + 0.036, 0.004))
        picco = b[int(np.argmax(np.convolve(h, [1, 1, 1], "same")))] + 0.002
        return float(np.median(vicini[np.abs(vicini - picco) < 0.012]))
    return alto


def _faccia_orizzontale(q, nn, quota):
    vicini = q[(np.abs(nn[:, 2]) > 0.85) & (np.abs(q[:, 2] - quota) < 0.03), 2]
    return float(np.median(vicini)) if len(vicini) > 15 else quota


def _piano_principale(q, nn):
    z = q[np.abs(nn[:, 2]) > 0.9, 2]
    if len(z) < 40:
        return None
    h, b = np.histogram(z, np.arange(z.min() - 0.01, z.max() + 0.03, 0.01))
    h3 = np.convolve(h, [1, 1, 1], "same")
    i = int(np.argmax(h3))
    return float(np.median(z[np.abs(z - b[i] - 0.005) < 0.015])) if h3[i] > 0.3 * len(z) else None


def _appoggio(base, pedane) -> float:
    for forma, quota in pedane:
        if forma.intersection(base).area > 0.5 * base.area:
            return quota
    return 0.0


def _bordo(rett: Polygon, passo, dentro=0.0):
    anello = rett.buffer(-dentro, join_style="mitre") if dentro else rett
    if anello.is_empty or anello.geom_type != "Polygon":
        anello = rett
    n = max(8, int(anello.exterior.length / passo))
    return np.array([anello.exterior.interpolate(i / n, normalized=True).coords[0] for i in range(n)])


def _sospeso(base, z_min, appoggio, g: Griglia) -> bool:
    """Vero se sotto l'oggetto passano dei raggi."""
    if z_min - appoggio < 0.06 or not g.con_raggi:
        return z_min - appoggio > 0.30
    quote = np.arange(appoggio + 0.5 * g.v, z_min - 0.7 * g.v, g.v)
    if len(quote) == 0:
        return False
    xy = _bordo(base, g.v, dentro=g.v * 0.5)
    passa = np.zeros(len(xy), bool)
    for z in quote:
        k = g.indici(np.c_[xy, np.full(len(xy), z)])
        passa |= np.where(k >= 0, g.vuoto.ravel()[k], False)
    return bool(passa.mean() > 0.12)


def _lati_nascosti(rett: Polygon, z1, g: Griglia, pareti) -> list[str]:
    """Lati accanto ai quali non passa nessun raggio: la misura può essere parziale."""
    if not g.con_raggi:
        return []
    r = np.array(rett.exterior.coords)
    c = r[:4].mean(0)
    nascoste = set()
    for a, b in zip(r, r[1:]):
        m, d = (a + b) / 2, b - a
        n = np.array([d[1], -d[0]]) / max(np.hypot(*d), 1e-9)
        n = n if n @ (m - c) > 0 else -n
        fuori = m + n * 0.06
        if any(-0.05 < (fuori - w.a) @ w.normale_interna < 0.09 and 0 < (fuori - w.a) @ w.direzione < w.lunghezza for w in pareti):
            continue
        tratti = a + d * np.linspace(0.1, 0.9, 7)[:, None] + n * 0.06
        quote = np.arange(max(z1 - 0.15, 0.02), z1 + 0.02, 0.04)
        punti = np.array([[x, y, z] for x, y in tratti for z in quote])
        if g.quota_vuota(punti) < 0.25:
            nascoste.add(tuple(np.round(np.abs(n), 1)))
    return ["ingombro"] if nascoste else []


def _e_lastra(q, base, g: Griglia, pareti) -> bool:
    """Superficie sottile attraversata dai raggi: vetro."""
    lati = np.array(base.exterior.coords)
    corto = np.sort(np.hypot(*np.diff(lati[:4], axis=0).T))[0]
    if corto > 0.09 or np.ptp(q[:, 2]) < 0.8 or not g.con_raggi:
        return False
    k = g.indici(q)
    k = k[k >= 0]
    colpiti = len(k)
    passati = g.passati.ravel()[np.unique(k)].sum() * 0.7  # più campioni per lo stesso raggio
    return bool(colpiti < 0.2 * (colpiti + passati))


def _vetri(dubbi, poligono, pareti, rumore) -> list[Oggetto]:
    """Lastre trasparenti: quasi tutti i raggi passano, i pochi ritorni sono su un piano."""
    q = dubbi[contains_xy(poligono.buffer(-0.02), dubbi[:, 0], dubbi[:, 1]) & (dubbi[:, 2] > 0.1)]
    for w in pareti:
        q = q[np.abs((q[:, :2] - w.a) @ w.normale_interna) > max(0.06, 4 * rumore)]
    rng = np.random.default_rng(0)
    tol = 0.008 + 2 * rumore
    trovati = []
    while len(q) > 60 and len(trovati) < 4:
        i, j = rng.integers(0, len(q), (2, 600))
        d = q[j, :2] - q[i, :2]
        lung = np.hypot(d[:, 0], d[:, 1])
        ok = lung > 0.15
        i, n = i[ok], np.c_[-d[ok, 1], d[ok, 0]] / lung[ok, None]
        if len(i) == 0:
            break
        vicini = np.abs(q[:, :2] @ n.T - np.einsum("ij,ij->i", q[i, :2], n)) < tol
        m = int(np.argmax(vicini.sum(0)))
        su = q[vicini[:, m]]
        # Tratto continuo più lungo, per non unire punti sparsi nella stanza.
        t = np.array([n[m][1], -n[m][0]])
        u = su[:, :2] @ t
        ordine = np.argsort(u)
        tagli = np.r_[0, np.flatnonzero(np.diff(u[ordine]) > 0.10) + 1, len(u)]
        k = int(np.argmax(np.diff(tagli)))
        su = su[ordine[tagli[k] : tagli[k + 1]]]
        u = su[:, :2] @ t
        largo, alto = (np.ptp(np.percentile(v, [1, 99])) for v in (u, su[:, 2])) if len(su) > 10 else (0, 0)
        if len(su) < 40 or largo < 0.3 or alto < 1.0 or len(su) / (largo * alto) < 40:
            break
        c = np.median(su[:, :2] @ n[m])
        u0, u1 = np.percentile(u, [0.5, 99.5])
        r = np.array([t * u0 + n[m] * (c - 0.004), t * u1 + n[m] * (c - 0.004), t * u1 + n[m] * (c + 0.004), t * u0 + n[m] * (c + 0.004)])
        z0, z1 = np.percentile(su[:, 2], [0.5, 99.5])
        o = _oggetto([Prisma([(float(x), float(y)) for x, y in r], float(z0), float(z1))], Polygon(r), len(su), None, pareti, ["ingombro"])
        o.nome = "Lastra di vetro"
        trovati.append(o)
        q = q[np.abs(q[:, :2] @ n[m] - c) > 3 * tol]
    return trovati


# --- Forma in pianta ----------------------------------------------------------------------


def _strati(q, nn, g: Griglia, z_min, z1, pareti, margine, appoggio, rumore) -> list[Prisma]:
    """Divide l'oggetto in blocchi a partire dalle superfici superiori visibili."""
    s = max(CELLA, 0.012 + rumore)
    lo = q[:, :2].min(0) - 3 * s
    k = np.floor((q[:, :2] - lo) / s).astype(int)
    dim = k.max(0) + 4
    chiave = k[:, 0] * dim[1] + k[:, 1]
    cima = np.full(dim[0] * dim[1], -np.inf)
    np.maximum.at(cima, chiave, q[:, 2])
    cima = cima.reshape(dim)
    piatti = np.abs(nn[:, 2]) > 0.8
    tol = max(0.018, 3 * rumore)

    livelli = _livelli(q[piatti, 2], tol) or [z1]
    if z1 - max(livelli) > 0.05:
        livelli.append(z1)
    assegnate = np.zeros(dim, bool)
    regioni = []
    for liv in sorted(livelli, reverse=True):
        m = np.zeros(dim[0] * dim[1], bool)
        m[chiave[piatti & (np.abs(q[:, 2] - liv) < tol)]] = True
        m = m.reshape(dim) & (cima < liv + 1.7 * tol)
        m |= np.abs(cima - liv) < tol
        m &= ~assegnate
        m = ndimage.binary_closing(np.pad(m, 4), np.ones((3, 3)), iterations=2)[4:-4, 4:-4] & ~assegnate
        et, n = ndimage.label(m)
        for i in range(1, n + 1):
            reg = et == i
            if reg.sum() * s * s < 0.004:
                continue
            assegnate |= reg
            regioni.append((liv, reg))
    if not regioni:
        return []

    prismi: list[Prisma] = []
    forme: list[tuple[Polygon, float]] = []
    for liv, reg in regioni:
        for contorno in _contorni(reg, lo, s):
            pieno = Polygon(contorno.exterior)
            vicino = contains_xy(pieno.buffer(1.5 * s), q[:, 0], q[:, 1]) & (q[:, 2] < liv + tol)
            forma, cerchio = _forma(pieno, q[vicino], nn[vicino], pareti, margine, liv, tol)
            if forma is None or Polygon(forma).area < 0.004:
                continue
            f = Polygon(forma)
            sopra = next((h for fo, h in forme if h < liv and fo.intersection(f).area > 0.8 * f.area), None)
            basi, sostegni = _sotto(f, liv, q[vicino], nn[vicino], g, z_min, appoggio)
            if sopra is not None and basi < sopra:
                basi, sostegni = sopra, []
            prismi.append(Prisma([(float(x), float(y)) for x, y in forma], float(basi), float(liv), cerchio))
            prismi += sostegni
            forme.append((f, liv))
    return _scava(prismi)


def _livelli(z, tol):
    """Quote dei piani orizzontali con abbastanza punti."""
    if len(z) < 25:
        return []
    passo = 0.005
    b = np.arange(z.min() - 0.02, z.max() + 0.03, passo)
    h, _ = np.histogram(z, b)
    lisce = np.convolve(h, np.ones(5), "same")
    fuori = []
    for i in np.argsort(-lisce):
        if lisce[i] < max(20, 0.03 * len(z)):
            break
        if all(abs(b[i] - a) > 2 * tol for a in fuori):
            vicini = z[np.abs(z - b[i] - passo / 2) < 0.012]
            if len(vicini) > 10:
                fuori.append(float(np.median(vicini)))
    return fuori


def _sotto(forma: Polygon, liv, q, nn, g: Griglia, z_min, appoggio):
    """Quota inferiore del blocco ed eventuali gambe o colonne di sostegno."""
    if not g.con_raggi:
        return (z_min if z_min - appoggio > 0.25 else appoggio), []
    colonne = g.colonne_in(forma)
    if not colonne.any():
        return appoggio, []
    k1 = max(1, min(int(liv / g.v) - 1, g.dim[2] - 1))
    k0 = int(np.ceil((appoggio + 0.01) / g.v))
    vuoto = g.vuoto[colonne][:, :k1]
    cavi = vuoto[:, k0:].sum(1) >= 2 if k1 > k0 else np.zeros(1, bool)
    if cavi.mean() > 0.22:
        # Primo spazio libero sotto la superficie, colonna per colonna.
        alti = np.array([np.flatnonzero(c)[-1] for c in vuoto[cavi]])
        fondo = (np.percentile(alti, 90) + 1) * g.v
        verticali = q[(np.abs(nn[:, 2]) < 0.4) & (q[:, 2] > fondo - 1.2 * g.v), 2]
        if len(verticali) > 15:
            basso = float(np.percentile(verticali, 0.3))
            if abs(basso - fondo) < 1.5 * g.v:
                fondo = basso
        if fondo < liv - 0.005:
            fondo = min(fondo, liv - 0.01)
            return fondo, _sostegni(forma, fondo, q, g, appoggio)
    z_facce = float(np.percentile(q[:, 2], 0.3)) if len(q) else appoggio
    if _sospeso(forma, z_facce, appoggio, g) and z_facce < liv - 0.03:
        return z_facce, []
    return appoggio, []


def _sostegni(forma, fondo, q, g: Griglia, appoggio) -> list[Prisma]:
    """Gambe e colonne: colonne di cubetti occupate per buona parte dell'altezza."""
    alto = fondo - appoggio
    if alto < 0.15:
        return []
    sotto = q[(q[:, 2] < fondo - 0.02) & (q[:, 2] > appoggio + 0.02)]
    if len(sotto) < 20:
        return []
    occ = g.occupa(sotto).sum(2) * g.v
    et, n = ndimage.label(occ > 0.45 * alto, np.ones((3, 3)))
    fuori = []
    for i in range(1, n + 1):
        ii, jj = np.nonzero(et == i)
        x, y = g.lo[0] + (ii + 0.5) * g.v, g.lo[1] + (jj + 0.5) * g.v
        m = (sotto[:, 0] > x.min() - g.v) & (sotto[:, 0] < x.max() + g.v) & (sotto[:, 1] > y.min() - g.v) & (sotto[:, 1] < y.max() + g.v)
        if m.sum() < 15:
            continue
        lo, hi = np.percentile(sotto[m, :2], 3, axis=0), np.percentile(sotto[m, :2], 97, axis=0)
        # Si vede solo la faccia verso lo scanner: spessore minimo realistico.
        meta = np.maximum((hi - lo) / 2, 0.015)
        c = (lo + hi) / 2
        ang = [(c[0] - meta[0], c[1] - meta[1]), (c[0] + meta[0], c[1] - meta[1]), (c[0] + meta[0], c[1] + meta[1]), (c[0] - meta[0], c[1] + meta[1])]
        fuori.append(Prisma([(float(a), float(b)) for a, b in ang], float(appoggio), float(fondo)))
    return fuori[:8]


def _scava(prismi: list[Prisma]) -> list[Prisma]:
    """Vasche e catini: un piano più basso racchiuso in uno più alto lo buca."""
    for a in prismi:
        fa = Polygon(a.contorno)
        for b in prismi:
            fb = Polygon(b.contorno)
            if b is not a and b.z1 < a.z1 - 0.03 and b.z0 <= a.z0 + 0.05 and fb.area > 0.01 and fa.buffer(0.01).covers(fb) and fb.area < 0.93 * fa.area:
                a.fori.append(b.contorno)
    return prismi


def _contorni(m, lo, s) -> list[Polygon]:
    """Poligoni che racchiudono le celle occupate."""
    z = np.pad(m.astype(float), 2).T
    x = lo[0] + (np.arange(z.shape[1]) - 1.5) * s
    y = lo[1] + (np.arange(z.shape[0]) - 1.5) * s
    anelli = [Polygon(a).buffer(0) for a in contour_generator(x, y, z).lines(0.5) if len(a) >= 4]
    fuori: list[Polygon] = []
    for a in sorted(anelli, key=lambda a: -a.area):
        for parte in a.geoms if isinstance(a, MultiPolygon) else [a]:
            if parte.area > 0.003 and not any(f.contains(parte.centroid) for f in fuori):
                fuori.append(parte)
    return fuori


def _forma(poli: Polygon, q, nn, pareti, margine, liv, tol):
    """Riconduce il contorno a cerchio o rettangolo, se gli somiglia davvero."""
    xy = q[:, :2]
    cerchio = _cerchio(xy, poli, xy[np.abs(nn[:, 2]) < 0.2]) if len(xy) >= 30 else None
    if cerchio is not None:
        a = np.linspace(0, 2 * np.pi, 48, endpoint=False)
        return np.c_[cerchio[0] + cerchio[2] * np.cos(a), cerchio[1] + cerchio[2] * np.sin(a)], cerchio
    rett = _rettangolo_minimo(_infittisci(np.array(poli.exterior.coords)), pareti)
    r = np.array(rett.exterior.coords)[:4]
    fine = _accosta(_lati_sui_punti(r, xy, nn) if len(xy) >= 30 else r, pareti, margine)
    if poli.area > 0.85 * rett.area or poli.area < 0.015:
        return fine, None
    # Forma libera: si adatta il contorno al rettangolo d'ingombro misurato.
    s = poli.buffer(0.02).buffer(-0.04).buffer(0.02)
    s = s if isinstance(s, Polygon) and not s.is_empty else poli
    s = s.simplify(0.008)
    c = np.array(s.exterior.coords)[:-1]
    e = (r[1] - r[0]) / max(np.hypot(*(r[1] - r[0])), 1e-9)
    f = np.array([-e[1], e[0]])
    fuori = np.zeros_like(c)
    for asse in (e, f):
        v, w = c @ asse, fine @ asse
        fuori += np.outer((v - v.min()) / max(np.ptp(v), 1e-9) * np.ptp(w) + w.min(), asse)
    return (fuori if Polygon(fuori).is_valid else np.array(poli.exterior.coords)[:-1]), None


def _infittisci(c, passo=0.01):
    return np.vstack([a + (b - a) * np.linspace(0, 1, max(2, int(np.hypot(*(b - a)) / passo)))[:, None] for a, b in zip(c, c[1:])])


def _rettangolo_minimo(xy, pareti) -> Polygon:
    """Rettangolo d'ingombro robusto; segue le pareti quando è quasi parallelo."""
    r, _ = riduci(np.c_[xy, np.zeros(len(xy))], 0.015)
    r = r[:, :2]

    def rett(ang):
        a = np.radians(ang)
        e, f = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])
        u0, u1 = np.percentile(r @ e, [0.5, 99.5])
        w0, w1 = np.percentile(r @ f, [0.5, 99.5])
        return (u1 - u0) * (w1 - w0), [e * x + f * y for x, y in ((u0, w0), (u1, w0), (u1, w1), (u0, w1))]

    angoli = np.arange(0, 90, 1.0)
    aree = np.array([rett(a)[0] for a in angoli])
    scelto = angoli[np.argmin(aree)]
    vicine = sorted(pareti, key=lambda w: abs((r.mean(0) - w.a) @ w.normale_interna))
    for w in vicine:  # fra orientamenti quasi equivalenti vince quello della parete più vicina
        aw = np.degrees(np.arctan2(*w.direzione[::-1])) % 90
        if rett(aw)[0] < 1.12 * aree.min() + 0.004:
            scelto = aw
            break
    lati = Polygon(rett(scelto)[1])
    return lati if lati.area > 1e-5 else lati.buffer(0.008, join_style="mitre")


def _lati_sui_punti(r, xy, nn=None):
    """Porta ogni lato del rettangolo sulla faccia misurata.

    Se la faccia è visibile si usa la mediana dei suoi punti, che annulla il
    rumore; altrimenti il bordo estremo della superficie superiore.
    """
    e = (r[1] - r[0]) / np.hypot(*(r[1] - r[0]))
    f = np.array([-e[1], e[0]])
    limiti = []
    for asse, altro in ((e, f), (f, e)):
        s, t = xy @ asse, xy @ altro
        rs, rt = r @ asse, r @ altro
        for lato, segno in ((rs.min(), -1), (rs.max(), 1)):
            ok = (np.abs(s - lato) < 0.04) & (t > rt.min() - 0.02) & (t < rt.max() + 0.02)
            if ok.sum() < 8:
                limiti.append(lato)
                continue
            if nn is not None:
                faccia = ok & (np.abs(nn[:, :2] @ asse) > 0.92)
                if faccia.sum() > max(25, 0.10 * ok.sum()) and np.std(s[faccia]) < 0.02:
                    m = np.median(s[faccia])
                    vicini = s[faccia & (np.abs(s - m) < 0.02)]
                    # Una faccia vera sta sul bordo, non più all'interno.
                    if np.percentile(segno * s[ok], 97) - segno * m < 0.008 + 2.5 * np.std(s[faccia & (np.abs(s - m) < 0.02)]):
                        limiti.append(float(np.median(vicini)))
                        continue
                piatti = ok & (np.abs(nn[:, 2]) > 0.8)
                ok = piatti if piatti.sum() > 25 else ok
            limiti.append(segno * float(np.percentile(segno * s[ok], 97)))
    a0, a1, b0, b1 = limiti
    if a1 - a0 < 0.01 or b1 - b0 < 0.01:
        return r
    return np.array([e * x + f * y for x, y in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))])


def _accosta(r, pareti, margine):
    """Lato a pochi centimetri dal muro: lì i punti sono stati attribuiti alla parete."""
    r = np.array(r, float)
    for w in pareti:
        d, t = (r - w.a) @ w.normale_interna, (r - w.a) @ w.direzione
        vicini = np.argsort(d)[:2]
        if t[vicini].max() < 0.02 or t[vicini].min() > w.lunghezza - 0.02:
            continue
        if np.ptp(d[vicini]) < 0.02 and np.all(d[vicini] < margine + 0.01) and np.all(d[vicini] > -0.10):
            r[vicini] -= d[vicini][:, None] * w.normale_interna
    return r


def _fino_alla_parete(base, g: Griglia, z0, z1, pareti, massimo=0.85):
    """Mobili alti addossati al muro: lo scanner ne vede solo il fronte.

    Se fra il fronte e una parete parallela non passa nessun raggio, la profondità
    arriva alla parete e viene segnalata come presunta.
    """
    c = np.array(base.exterior.coords)[:4]
    for w in pareti:
        d, t = (c - w.a) @ w.normale_interna, (c - w.a) @ w.direzione
        t0, t1 = max(t.min(), 0), min(t.max(), w.lunghezza)
        if t1 - t0 < 0.25 or d.min() < 0.07 or d.max() > massimo + 0.1 or np.ptp(d) > massimo:
            continue
        tt, dd, zz = np.meshgrid(
            np.arange(t0 + 0.06, t1 - 0.05, 0.04), np.arange(0.06, d.min() - 0.03, 0.04), np.arange(max(z0, 0.1), z1 - 0.12, 0.08)
        )
        if tt.size == 0:
            continue
        p = np.array(w.a) + tt.reshape(-1, 1) * w.direzione + dd.reshape(-1, 1) * w.normale_interna
        if g.quota_vuota(np.c_[p, zz.ravel()]) < 0.12:
            angoli = [(t0, 0), (t1, 0), (t1, d.max()), (t0, d.max())]
            return Polygon([np.array(w.a) + a * w.direzione + b * w.normale_interna for a, b in angoli]), True
    return base, False


def _cerchio(xy, poli: Polygon, fianco=None):
    """Cerchio ai minimi quadrati sul bordo visto; None se non è tondo."""
    if poli.area < 0.008:
        return None
    c = np.array(poli.centroid.coords[0])
    ang = np.arctan2(xy[:, 1] - c[1], xy[:, 0] - c[0])
    settori = ((ang + np.pi) / (2 * np.pi) * 36).astype(int).clip(0, 35)
    dist = np.hypot(*(xy - c).T)
    bordo = []
    for i in np.unique(settori):
        m = np.flatnonzero(settori == i)
        bordo.append(m[np.argsort(dist[m])[int(0.97 * (len(m) - 1))]])
    if len(bordo) < 20:
        return None
    b = xy[bordo]
    s, *_ = np.linalg.lstsq(np.c_[2 * b, np.ones(len(b))], (b**2).sum(1), rcond=None)
    r2 = s[2] + s[0] ** 2 + s[1] ** 2
    if r2 <= 0:
        return None
    r = float(np.sqrt(r2))
    if fianco is not None and len(fianco) > 60:  # il fianco visto dà un raggio più preciso
        t, *_ = np.linalg.lstsq(np.c_[2 * fianco, np.ones(len(fianco))], (fianco**2).sum(1), rcond=None)
        rf = np.sqrt(max(t[2] + t[0] ** 2 + t[1] ** 2, 0))
        if abs(rf - r) < 0.12 * r and np.hypot(t[0] - s[0], t[1] - s[1]) < 0.12 * r:
            s, r = t, float(rf)
    scarto = np.abs(np.hypot(b[:, 0] - s[0], b[:, 1] - s[1]) - r)
    disco = Point(s[0], s[1]).buffer(r)
    simile = disco.intersection(poli).area / disco.union(poli).area
    if np.percentile(scarto, 90) < max(0.012, 0.05 * r) and 0.06 < r < 1.5 and simile > 0.85:
        return float(s[0]), float(s[1]), r
    return None


def _nome_probabile(o: Oggetto) -> str:
    """Ipotesi dalle sole dimensioni: l'utente può sempre correggerla."""
    a, b = max(o.larghezza, o.profondita), min(o.larghezza, o.profondita)
    l, p, h = o.larghezza, o.profondita, o.altezza
    muro = o.parete is not None
    piano = o.altezza_piano or o.z1
    scavato = any(q.fori for q in o.prismi)
    vuoto = o.volume < 0.45 * o.area_pianta * h
    if muro and p < 0.20 and l > 0.3 and h > 0.45 and o.z0 > 0.04:
        return "Termosifone"
    if muro and l < 0.40 and 0.2 < p < 0.65 and o.z1 > 1.7 and h > 0.75 and o.z0 > 0.5:
        return "Colonna doccia"
    if o.z0 > 1.2:
        return "Pensile"
    if 1.3 < a < 2.0 and 0.6 < b < 1.0 and 0.42 < h < 0.70 and scavato:
        return "Vasca"
    if muro and 0.42 < a < 0.75 and 0.28 < b < 0.45 and 0.30 < o.z1 < 0.52:
        return "Sanitario"
    if muro and 0.72 < piano < 1.0 and 0.3 < p < 0.65 and 0.35 < l < 2.2 and (o.z0 > 0.12 or scavato):
        return "Lavabo"
    if muro and 0.55 < l < 0.65 and 0.40 < p < 0.68 and 0.80 < h < 0.92 and o.z0 < 0.05:
        return "Lavatrice"
    if h > 1.4 and b > 0.2 and a > 0.4:
        return "Armadio"
    if vuoto and 0.62 < piano < 0.95 and a > 0.55 and b > 0.45:
        return "Tavolo"
    if vuoto and a < 0.75 and 0.65 < h < 1.25:
        return "Sedia"
    if a > 1.7 and b > 0.7 and piano < 0.75 and a * b > 1.4:
        return "Letto"
    if 0.6 < h < 1.15 and 0.6 < b < 1.2 and a > 0.65 and piano < 0.6:
        return "Divano" if a > 1.3 else "Poltrona"
    if h < 0.6 and a < 0.65:
        return "Sgabello"
    if 0.6 < h <= 1.4 and b > 0.25 and a > 0.4:
        return "Mobile basso"
    return "Oggetto"


def nome_da_forma(o: Oggetto, v: np.ndarray, pareti: list[Parete]) -> str:
    """Nome riconosciuto dalla superficie rilevata (v = punti dell'oggetto)."""
    w = next((w for w in pareti if w.codice == o.parete), None)
    l, p = o.larghezza, o.profondita
    if o.nome.startswith(("Piatto doccia", "Pedana", "Lastra", "Trave", "Vasca")) or w is None or len(v) < 500:
        return o.nome
    u, d = (v[:, :2] - w.a) @ w.direzione, (v[:, :2] - w.a) @ w.normale_interna

    def largo(z0, z1, dmin=0.0):
        k = (v[:, 2] > z0) & (v[:, 2] < z1) & (d > dmin)
        return np.ptp(np.percentile(u[k], [1, 99])) if k.sum() > 40 else 0.0

    # Sanitari: seduta larga 30-45 cm a 34-50 cm da terra, che sporge almeno 40 cm.
    seduta = largo(0.33, 0.50, 0.15)
    if 0.27 < seduta < 0.47 and 0.27 < l < 0.50 and 0.42 < p < 0.80 and 0.34 < o.z1 < 1.05:
        alti = v[:, 2] > 0.475
        sopra = largo(0.475, 9.0)
        punta = (d[alti].max() if alti.any() else 0.0) > 0.12
        return "Bidet" if 0.0 < sopra < 0.13 and o.z1 < 0.68 and punta else "WC"
    piano = o.altezza_piano or 0.0
    if 0.35 < l < 2.2 and 0.28 < p < 0.68 and 0.70 < piano < 1.0 and o.z1 < 1.35 and (o.z0 > 0.08 or o.z1 > piano + 0.05):
        return "Lavabo"
    return _nome_probabile(o)
