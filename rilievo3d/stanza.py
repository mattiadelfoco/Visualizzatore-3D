"""Riconoscimento di pavimento, soffitto, pareti e aperture."""

from __future__ import annotations

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from .geometria import livelli_orizzontali
from .modello import Apertura, ErroreRilievo, Parete


def quota_soffitto(p, nn) -> tuple[float, bool]:
    """Altezza della stanza e se il soffitto è stato davvero ripreso."""
    livelli = [(q, n) for q, n in livelli_orizzontali(p, nn) if q > 1.6]
    if livelli:
        massimo = max(n for _, n in livelli)
        alto = [q for q, n in livelli if n > 0.3 * massimo][-1]
        vicini = p[(np.abs(p[:, 2] - alto) < 0.04) & (np.abs(nn[:, 2]) > 0.9), 2]
        pavimento = np.count_nonzero(np.abs(p[:, 2]) < 0.05)
        if len(vicini) > 0.2 * max(pavimento, 1):
            return float(np.median(vicini)), True
    verticali = p[np.abs(nn[:, 2]) < 0.2, 2]
    return float(np.percentile(verticali, 99.5)), False


def _rette(p2, n2, seme=0, tolleranza=0.03, minimo=0.25, massimo=36):
    """Rette delle pareti in pianta: lista di (normale, distanza)."""
    rng = np.random.default_rng(seme)
    resto = np.arange(len(p2))
    trovate = []
    while len(resto) > 30 and len(trovate) < massimo:
        q, m = p2[resto], n2[resto]
        scelti = rng.choice(len(resto), min(200, len(resto)), replace=False)
        voti = np.zeros(len(scelti))
        for j, i in enumerate(scelti):
            ok = (np.abs((q - q[i]) @ m[i]) < tolleranza) & (np.abs(m @ m[i]) > 0.94)
            voti[j] = ok.sum()
        i = scelti[np.argmax(voti)]
        n, d = m[i], q[i] @ m[i]
        for _ in range(4):
            ok = (np.abs(q @ n - d) < tolleranza) & (np.abs(m @ n) > 0.94)
            if ok.sum() < 8:
                break
            c = q[ok].mean(0)
            _, _, vt = np.linalg.svd(q[ok] - c, full_matrices=False)
            n, d = vt[1], c @ vt[1]
        n, d = _non_di_traverso(n, d, q, m, tolleranza)
        ok = (np.abs(q @ n - d) < 1.5 * tolleranza) & (np.abs(m @ n) > 0.85)
        if ok.sum() < 8:
            resto = np.delete(resto, np.argmax(resto == resto[i]))
            continue
        t = q[ok] @ np.array([-n[1], n[0]])
        lunghezza = len(np.unique((t / 0.05).astype(int))) * 0.05
        # Una parete è un tratto quasi continuo, non due gruppi di punti lontani. Un tratto corto ma pieno
        # (una rientranza, un pilastro) vale anche se altrove sulla stessa retta cade qualche punto isolato.
        if lunghezza >= minimo and (lunghezza > 0.5 * np.ptp(t) or lunghezza > 1.5 or _tratto_pieno(t) >= max(minimo, 0.3)):
            trovate.append((n, d, lunghezza))
        elif voti.max() < 12:
            break
        resto = resto[~ok]
    return trovate


def _non_di_traverso(n, d, q, m, tolleranza, massimo=2.0):
    """Una retta tesa fra due piani paralleli vicini (muro e trave) è storta rispetto alle superfici che tocca:
    in quel caso si tiene la direzione delle superfici e il piano con più punti."""
    ok = (np.abs(q @ n - d) < tolleranza) & (np.abs(m @ n) > 0.94)
    if ok.sum() < 30:
        return n, d
    v = np.median(m[ok] * np.sign(m[ok] @ n)[:, None], 0)
    v /= np.hypot(*v)
    if v @ n > np.cos(np.radians(massimo)):
        return n, d
    x = np.sort(q[ok] @ v)
    quanti = np.searchsorted(x, x + tolleranza) - np.arange(len(x))
    i = int(np.argmax(quanti))
    return v, float(np.median(x[i : i + quanti[i]]))


def _tratto_pieno(t, passo=0.05, salto=0.15):
    """Lunghezza coperta dal tratto continuo più lungo."""
    k = np.unique((t / passo).astype(int))
    tratti = np.split(k, np.flatnonzero(np.diff(k) * passo > salto) + 1)
    return max(len(x) for x in tratti) * passo


def _squadra(n, d, lunghezza, punto_medio, tolleranza=0.01):
    """Raddrizza una retta solo se lo scarto rientra nell'errore di misura."""
    ang = np.degrees(np.arctan2(n[1], n[0]))
    dritto = round(ang / 90) * 90
    if abs(ang - dritto) <= np.degrees(np.arctan(tolleranza / max(lunghezza, 0.05))):
        n = np.array([np.cos(np.radians(dritto)), np.sin(np.radians(dritto))]).round(12)
        d = n @ punto_medio
    return n, d


def _copertura(a, b, p2, tolleranza=0.05, passo=0.05):
    """Quota del segmento a-b con punti vicini."""
    a, b = np.asarray(a), np.asarray(b)
    lung = np.hypot(*(b - a))
    if lung < 1e-6 or len(p2) == 0:
        return 0.0
    u = (b - a) / lung
    q = p2 - a
    t = q @ u
    ok = (np.abs(q @ [-u[1], u[0]]) < tolleranza) & (t >= 0) & (t <= lung)
    celle = max(1, round(lung / passo))
    return len(np.unique((t[ok] / lung * celle).astype(int).clip(0, celle - 1))) / celle


def contorno_stanza(p, nn, altezza, soffitto, stazioni, raggi):
    """Poligono interno della stanza.

    Le rette delle pareti dividono la pianta in celle; partendo da quella dello
    scanner ci si allarga finché non si incontra una parete.
    raggi: lista di (origine, punti) con cui segnare lo spazio attraversato.
    """
    verticali = np.abs(nn[:, 2]) < 0.25
    n2 = nn[:, :2] / np.maximum(np.linalg.norm(nn[:, :2], axis=1, keepdims=True), 1e-9)
    # Fascia sotto il soffitto: sopra mobili, porte e finestre restano solo i muri.
    # Si aggiungono le superfici lunghe sopra i sanitari, per i muri nascosti da travi.
    media = verticali & (p[:, 2] > 1.0) & (p[:, 2] <= altezza - 0.3)
    alta = verticali & (p[:, 2] > altezza - 0.45) & (p[:, 2] < altezza - 0.04)
    rette = _rette(p[alta, :2], n2[alta], massimo=24) + _rette(p[media, :2], n2[media], minimo=0.8, massimo=16)
    if len(rette) < 3:
        raise ErroreRilievo("Non riconosco le pareti: servono almeno tre superfici verticali estese vicino al soffitto.")

    # Si riadatta ogni retta usando i punti a tutte le altezze.
    affinate = []
    for n, d, lung in sorted(rette, key=lambda x: -x[2]):
        ok = verticali & (np.abs(p[:, :2] @ n - d) < 0.03) & (np.abs(n2 @ n) > 0.94)
        q = p[ok, :2] if ok.sum() > 20 else p[alta, :2][np.abs(p[alta, :2] @ n - d) < 0.03]
        c = q.mean(0)
        _, _, vt = np.linalg.svd(q - c, full_matrices=False)
        n, d = vt[1], np.median(q @ vt[1])
        # Un tratto corto non basta a dire che è storto: la pendenza vera si misura dopo, sui punti grezzi.
        n, d = _squadra(n, d, lung, c + n * (d - c @ n), 0.01 if lung > 1.5 else 0.02)
        # Doppione: poggia in gran parte sui punti di una parete già trovata.
        if not any(np.mean(np.abs(q @ m - f) < 0.035) > 0.5 for m, f in affinate):
            affinate.append((n, d))

    lo, hi = p[:, :2].min(0) - 1, p[:, :2].max(0) + 1
    centro, diag = (lo + hi) / 2, float(np.hypot(*(hi - lo)))
    linee = []
    for n, d in affinate:
        c = centro + n * (d - centro @ n)
        t = np.array([-n[1], n[0]])
        linee.append(LineString([c - t * diag, c + t * diag]))
    cornice = Polygon([(lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1])]).exterior
    rete = unary_union([*linee, cornice])
    celle = [c for c in polygonize(rete) if c.area > 1e-5]

    passo = 0.04
    libero = _pianta_libera(p, altezza, soffitto, raggi, lo, hi, passo)
    yy, xx = np.mgrid[: libero.shape[0], : libero.shape[1]]
    centri = np.stack([lo[0] + (xx.ravel() + 0.5) * passo, lo[1] + (yy.ravel() + 0.5) * passo], 1)
    albero = STRtree(celle)
    quale = np.full(len(centri), -1)
    ip, ic = albero.query([Point(c) for c in centri], predicate="within")
    quale[ip] = ic
    ok = quale >= 0
    tot = np.bincount(quale[ok], minlength=len(celle))
    lib = np.bincount(quale[ok], libero.ravel()[ok], minlength=len(celle))
    frazione = np.where(tot > 0, lib / np.maximum(tot, 1), 1.0)  # celle minuscole: decide la vicina

    vicine: dict[int, list[tuple[int, bool]]] = {i: [] for i in range(len(celle))}
    prova = _ProvaMuro(p, nn, altezza, raggi)
    for seg in rete.geoms:
        a, b = np.array(seg.coords[0]), np.array(seg.coords[-1])
        lung = np.hypot(*(b - a))
        if lung < 1e-4:
            continue
        m, t = (a + b) / 2, (b - a) / lung
        fianco = np.array([-t[1], t[0]]) * min(1e-3, lung / 10)
        ia, ib = (albero.query(Point(m + s * fianco), predicate="within") for s in (1, -1))
        if len(ia) and len(ib) and ia[0] != ib[0]:
            i, j = int(ia[0]), int(ib[0])
            muro = prova.muro(a, b)
            vicine[i].append((j, muro and not prova.trave(a, b, celle[j])))
            vicine[j].append((i, muro and not prova.trave(a, b, celle[i])))

    if stazioni:
        iniziali = {int(i) for s in stazioni for i in albero.query(Point(s[:2]), predicate="within")}
    else:
        iniziali = {int(np.argmax(lib))}
    dentro, coda = set(iniziali), list(iniziali)
    while coda:
        for j, muro in vicine[coda.pop()]:
            if j not in dentro and not muro and frazione[j] > (0.5 if celle[j].area > 0.05 else 0.25):
                dentro.add(j)
                coda.append(j)
    unione = unary_union([celle[i].buffer(1e-6, join_style="mitre") for i in dentro]).buffer(-1e-6, join_style="mitre")
    if unione.geom_type != "Polygon":
        unione = max(unione.geoms, key=lambda g: g.area)
    c = np.array(Polygon(unione.exterior).simplify(0.004).exterior.coords)[:-1]
    if Polygon(c).exterior.is_ccw is False:
        c = c[::-1]
    c = _senza_gradini(_al_picco(_spigoli_netti(_senza_allineati(_senza_pieghe(_senza_allineati(c), p[verticali]))), p, nn, altezza))
    if len(c) < 3 or Polygon(c).area < 1:
        raise ErroreRilievo("Il contorno della stanza non è chiuso: lo scanner deve essere dentro la stanza e vedere le pareti.")
    return c


class _ProvaMuro:
    """Decide se un tratto di retta è un muro o solo il filo di un mobile o di una trave."""

    def __init__(self, p, nn, altezza, raggi):
        self.h = altezza
        self.p = p[np.abs(nn[:, 2]) < 0.3]
        self.piani = p[np.abs(nn[:, 2]) > 0.9]
        rng = np.random.default_rng(0)
        self.raggi = [(o, q if len(q) < 80_000 else q[rng.choice(len(q), 80_000, replace=False)]) for o, q in raggi]

    def _su_tratto(self, a, b):
        lung = np.hypot(*(b - a))
        u = (b - a) / lung
        q = self.p[:, :2] - a
        t = q @ u
        ok = (np.abs(q @ [-u[1], u[0]]) < 0.05) & (t >= 0) & (t <= lung)
        return t[ok], self.p[ok, 2], lung

    def _attraversato(self, a, b, z0, z1):
        """Quota di lunghezza attraversata da raggi fra le altezze date."""
        lung = np.hypot(*(b - a))
        u = (b - a) / lung
        n = np.array([-u[1], u[0]])
        celle = max(1, round(lung / 0.08))
        viste = np.zeros(celle, bool)
        for o, q in self.raggi:
            do, dq = (o[:2] - a) @ n, (q[:, :2] - a) @ n
            ok = (do * dq < 0) & (np.abs(dq) > 0.15)
            f = do / (do - dq[ok])
            x = o + (q[ok] - o) * f[:, None]
            t = (x[:, :2] - a) @ u
            ok = (t > 0) & (t < lung) & (x[:, 2] > z0) & (x[:, 2] < z1)
            viste[(t[ok] / lung * celle).astype(int).clip(0, celle - 1)] = True
        return float(viste.mean())

    def muro(self, a, b):
        t, z, lung = self._su_tratto(a, b)
        if len(t) == 0:
            return False
        celle = max(1, round(lung / 0.05))
        k = (t / lung * celle).astype(int).clip(0, celle - 1)
        cima = (z > self.h - 0.28) & (z < self.h - 0.04)
        if len(np.unique(k[cima])) / celle >= 0.5:
            return True
        # Muro con la cima nascosta (trave, controsoffitto): pieno sotto, chiuso sopra.
        righe = max(1, round((self.h - 0.5) / 0.1))
        celle = max(1, round(lung / 0.1))
        ok = z > 0.1
        k = (t[ok] / lung * celle).astype(int).clip(0, celle - 1)
        r = ((z[ok] - 0.1) / 0.1).astype(int)
        pieno = len(np.unique(k * 1000 + r)) / (celle * righe)
        return pieno > 0.4 and self._attraversato(a, b, self.h - 0.28, self.h - 0.04) < 0.2

    def trave(self, a, b, cella):
        """Il tratto è il fianco di una trave: sotto si passa e se ne vede l'intradosso."""
        t, z, lung = self._su_tratto(a, b)
        if len(z) == 0:
            return False
        celle = max(1, round(lung / 0.1))
        k = (t / lung * celle).astype(int).clip(0, celle - 1)
        fondi = []
        for i in np.unique(k):
            quote = np.sort(z[k == i])[::-1]
            salti = np.flatnonzero(np.diff(quote) < -0.10)
            fondi.append(quote[salti[0]] if len(salti) else quote[-1])
        zb = float(np.median(fondi))
        if zb < 1.8 or zb > self.h - 0.05:
            return False
        # Sotto una trave si passa fino in basso; sotto l'architrave di una finestra no.
        if self._attraversato(a, b, zb - 0.30, zb - 0.03) < 0.6 or self._attraversato(a, b, 0.1, 0.88) < 0.5:
            return False
        from shapely import contains_xy

        sotto = self.piani[(self.piani[:, 2] > zb - 0.10) & (self.piani[:, 2] < zb + 0.03)]
        sotto = sotto[contains_xy(cella, sotto[:, 0], sotto[:, 1])]
        visti = len(np.unique((sotto[:, :2] / 0.08).astype(int), axis=0)) * 0.08**2
        return visti > 0.35 * cella.area


def _al_picco(c, p, nn, altezza):
    """Porta ogni parete dove si addensano davvero i punti, correggendone posizione e inclinazione.

    Una retta può essere finita su una cornice o su un battiscopa, oppure essere stata piegata da un
    termosifone o da un mobile: si cercano la posizione e l'angolo che coprono più superficie di muro.
    """
    c = np.asarray(c, float)
    k = len(c)
    rette = []
    bordi = np.arange(-0.08, 0.0801, 0.004)
    for i in range(k):
        a, b = c[i], c[(i + 1) % k]
        lung = np.hypot(*(b - a))
        u = (b - a) / lung
        n = np.array([-u[1], u[0]])
        d = float(a @ n)
        q = p[:, :2] - (a + b) / 2
        t, s = q @ u, q @ n
        ok = (np.abs(t) < lung / 2 - 0.03) & (np.abs(s) < 0.12) & (np.abs(nn[:, :2] @ n) > 0.9) & (p[:, 2] > 0.15) & (p[:, 2] < altezza - 0.05)
        if ok.sum() > 60:
            t, s, z = t[ok], s[ok], p[ok, 2]
            # Contano i riquadri coperti, non i punti: una zona fitta non deve vincere da sola.
            riquadro = (t / 0.06).astype(int) * 1000 + (z / 0.06).astype(int)

            def coperti(pendenza):
                g = np.digitize(s - t * pendenza, bordi)
                h = np.bincount(np.unique(np.c_[g, riquadro], axis=0)[:, 0], minlength=len(bordi) + 1)
                h[[0, -1]] = 0
                return np.convolve(h, [1, 1, 1], "same")

            # Oltre un grado e mezzo, o 6 cm agli estremi, non è più un errore di stima.
            limite = min(0.026, 0.12 / lung)
            pendenze = np.linspace(-limite, limite, 2 * int(np.ceil(limite * lung / 0.008)) + 1)
            prove = [coperti(x) for x in pendenze]
            dritta = prove[len(prove) // 2]
            qui = max(dritta[np.digitize(0.0, bordi)], 1)
            meglio = int(np.argmax([h.max() for h in prove]))
            if prove[meglio].max() <= 1.3 * dritta.max():
                meglio = len(prove) // 2  # a parità, meglio non inclinare
            h, x = prove[meglio], pendenze[meglio]
            if h.max() > (1.4 if x else 2.0) * qui:
                centro = bordi[max(int(h.argmax()) - 1, 0)] + 0.002
                for raggio in (0.014, 0.010):  # si affina sui soli punti del muro
                    vicini = np.abs(s - t * x - centro) < raggio
                    if x and vicini.sum() > 30:
                        dx, centro = np.polyfit(t[vicini], s[vicini], 1)
                        x = float(dx)
                    else:
                        centro = float(np.median((s - t * x)[vicini]))
                n1 = n - u * x
                n1 /= np.hypot(*n1)
                m = (a + b) / 2 + n * centro
                n, d = _squadra(n1, float(m @ n1), lung, m)
        rette.append((n, d))
    fuori = c.copy()
    for i in range(k):
        (n1, d1), (n2, d2) = rette[i - 1], rette[i]
        if abs(n1[0] * n2[1] - n1[1] * n2[0]) > 0.17:
            fuori[i] = np.linalg.solve(np.array([n1, n2]), [d1, d2])
    return fuori


def _spigoli_netti(c, massimo=0.16):
    """Un trattino obliquo di una spanna fra due muri ad angolo è un angolo visto male, non uno smusso."""
    i = 0
    while i < len(c) and len(c) > 4:
        k = len(c)
        a0, a, b, b1 = c[i - 1], c[i], c[(i + 1) % k], c[(i + 2) % k]
        lung = np.hypot(*(b - a))
        u0, u1, u2 = ((y - x) / max(np.hypot(*(y - x)), 1e-9) for x, y in ((a0, a), (a, b), (b, b1)))
        gira = lambda x, y: abs(x[0] * y[1] - x[1] * y[0])
        if lung < 1.5 * massimo and gira(u0, u2) > 0.95 and min(gira(u0, u1), gira(u1, u2)) > 0.1:
            t = np.linalg.solve(np.c_[u0, -u2], b - a)[0]
            v = a + u0 * t
            corto, lungo = sorted((np.hypot(*(v - a)), np.hypot(*(v - b))))
            if lungo < massimo and (corto < 0.5 * lungo or lung < 0.05):  # uno smusso vero ha i due lati simili
                c = c.copy()
                c[i] = v
                c = np.delete(c, (i + 1) % k, 0)
                i = 0
                continue
        i += 1
    return c


def _senza_gradini(c, minimo=0.012):
    """Due tratti dello stesso muro sfalsati di pochi millimetri sono un muro solo: vale il filo del più lungo."""
    i = 0
    while i < len(c) and len(c) > 5:
        k = len(c)
        a0, a, b, b1 = c[i - 1], c[i], c[(i + 1) % k], c[(i + 2) % k]
        u, v = a - a0, b1 - b
        if np.hypot(*(b - a)) > minimo or abs(u[0] * v[1] - u[1] * v[0]) > 0.05 * np.hypot(*u) * np.hypot(*v) or u @ v < 0:
            i += 1
            continue
        # Il tratto corto sparisce: il muro che lo chiudeva arriva fino al filo di quello lungo.
        j, punto, asse, oltre = (i + 2, a, u, c[(i + 3) % k]) if u @ u >= v @ v else (i - 1, b, v, c[i - 2])
        y, fianco = c[j % k], oltre - c[j % k]
        nor = np.array([-asse[1], asse[0]]) / np.hypot(*asse)
        if abs(nor @ fianco) < 0.3 * np.hypot(*fianco):
            i += 1
            continue
        c = c.copy()
        c[j % k] = y + fianco * (((punto - y) @ nor) / (nor @ fianco))
        c = np.delete(c, [i, (i + 1) % k], 0)
        i = 0
    return c


def _senza_allineati(c):
    """Toglie i vertici che non cambiano direzione."""
    cambiato = True
    while cambiato and len(c) > 3:
        cambiato = False
        for i in range(len(c)):
            a, b, d = c[i - 1], c[i], c[(i + 1) % len(c)]
            u, v = b - a, d - b
            if min(np.hypot(*u), np.hypot(*v)) < 2e-3 or abs(u[0] * v[1] - u[1] * v[0]) < 1e-3 * np.hypot(*u) * np.hypot(*v):
                c = np.delete(c, i, 0)
                cambiato = True
                break
    return c


def _senza_pieghe(c, p, angolo=8.0, scarto=0.04):
    """Toglie le pieghe leggere vicino agli angoli, se i punti stanno altrettanto bene sul prolungamento del muro lungo."""
    i = 0
    while i < len(c) and len(c) > 4:
        n = len(c)
        a, b, d = c[i - 1], c[i], c[(i + 1) % n]
        u, v = b - a, d - b
        piega = abs(np.degrees(np.arctan2(u[0] * v[1] - u[1] * v[0], u @ v)))
        if piega > angolo:
            i += 1
            continue
        lungo_prima = np.hypot(*u) >= np.hypot(*v)
        x, y, oltre, k = (a, d, c[(i + 2) % n], (i + 1) % n) if lungo_prima else (d, a, c[i - 2], (i - 1) % n)
        asse = (b - x) / np.hypot(*(b - x))
        nor = np.array([-asse[1], asse[0]])
        corto = (y - b) / np.hypot(*(y - b))
        t = (p[:, :2] - b) @ corto
        vicino = (t > 0) & (t < np.hypot(*(y - b))) & (np.abs((p[:, :2] - b) @ [-corto[1], corto[0]]) < 0.06)
        q = p[vicino, :2] - b
        dopo = oltre - y
        det = nor @ dopo
        if abs((y - b) @ nor) > scarto or abs(det) < 0.3 * np.hypot(*dopo) or (
            len(q) > 20 and np.median(np.abs(q @ nor)) > np.median(np.abs(q @ [-corto[1], corto[0]])) + 0.003
        ):  # fmt: skip
            i += 1
            continue
        c = c.copy()
        c[k] = y - dopo * (((y - b) @ nor) / det)
        c = np.delete(c, i, 0)
        i = 0
    return c


def _pianta_libera(p, altezza, soffitto, raggi, lo, hi, passo):
    """Maschera delle zone viste: attraversate da un raggio o con pavimento/soffitto."""
    n = np.ceil((hi - lo) / passo).astype(int)
    g = np.zeros((n[1], n[0]), bool)

    def segna(q):
        k = ((q - lo) / passo).astype(int)
        ok = (k >= 0).all(1) & (k < n).all(1)
        g[k[ok, 1], k[ok, 0]] = True

    piani = np.abs(p[:, 2]) < 0.05
    if soffitto:
        piani |= np.abs(p[:, 2] - altezza) < 0.05
    segna(p[piani, :2])
    rng = np.random.default_rng(0)
    for o, q in raggi:
        if len(q) > 60_000:
            q = q[rng.choice(len(q), 60_000, replace=False)]
        d = q[:, :2] - o[:2]
        lung = np.hypot(d[:, 0], d[:, 1])
        for t in np.arange(0, lung.max(), 0.9 * passo):
            ok = lung > t
            segna(o[:2] + d[ok] * (t / lung[ok])[:, None])
    return ndimage.binary_closing(g, iterations=2)


def pareti_da_contorno(c, p, nn) -> list[Parete]:
    verticali = np.abs(nn[:, 2]) < 0.3
    pareti = []
    for i in range(len(c)):
        a, b = c[i], c[(i + 1) % len(c)]
        cop = _copertura(a, b, p[verticali, :2])
        pareti.append(Parete(f"P{i + 1}", (float(a[0]), float(a[1])), (float(b[0]), float(b[1])), round(cop, 3)))
    return pareti


def gradino_rivestimento(w: Parete, p, nn, rumore: float) -> tuple[float, float] | None:
    """Cambio di filo lungo l'altezza: piastrelle che sporgono dall'intonaco."""
    q = p[np.abs(nn[:, 2]) < 0.2]
    d, t = (q[:, :2] - w.a) @ w.normale_interna, (q[:, :2] - w.a) @ w.direzione
    ok = (np.abs(d) < 0.035) & (t > 0.05) & (t < w.lunghezza - 0.05)
    d, z = d[ok], q[ok, 2]
    if len(d) < 300:
        return None
    fasce = np.arange(0.1, z.max() - 0.05, 0.05)
    med = np.array([np.median(d[(z >= f) & (z < f + 0.05)]) if ((z >= f) & (z < f + 0.05)).sum() > 15 else np.nan for f in fasce])
    buone = np.flatnonzero(np.isfinite(med))
    migliore = None
    for i in buone[5:-3]:
        sotto, sopra = med[:i][np.isfinite(med[:i])], med[i:][np.isfinite(med[i:])]
        salto = np.median(sotto) - np.median(sopra)
        disperso = max(np.std(sotto), np.std(sopra))
        if salto > max(0.005, rumore) and salto > 4 * disperso and (migliore is None or salto / (disperso + 1e-4) > migliore[2]):
            migliore = (float(fasce[i]), float(salto), salto / (disperso + 1e-4))
    return migliore[:2] if migliore else None


def rumore_pareti(pareti, p) -> float:
    """Scarto tipico (robusto) dei punti grezzi dal filo delle pareti."""
    scarti = []
    for w in pareti:
        q = p[:, :2] - w.a
        d, t = q @ w.normale_interna, q @ w.direzione
        ok = (np.abs(d) < 0.05) & (t > 0.1) & (t < w.lunghezza - 0.1)
        if ok.sum() > 50:
            scarti.append(1.4826 * np.median(np.abs(d[ok] - np.median(d[ok]))))
    return float(np.median(scarti)) if scarti else 0.0


def trova_aperture(parete: Parete, altezza: float, raggi, rumore: float, interni: cKDTree | None = None) -> list[Apertura]:
    """Porte, finestre e nicchie: dove i raggi superano il filo della parete.

    Per ogni raggio si calcola dove incontra il piano della parete e si guarda se
    il punto misurato è sulla parete, prima (coperta) o oltre (aperta). Dove non
    torna nulla c'è di solito un vetro. Gli specchi mostrano una stanza fantasma
    oltre la parete: ribaltandola si sovrappone ai punti veri (`interni`).
    """
    a, u, n = np.array(parete.a), parete.direzione, parete.normale_interna
    lung = parete.lunghezza
    if lung < 0.5:
        return []
    soglia = max(0.035, 4 * rumore)
    uz_m, uz_o, uz_c, prof, filo, oltre = [], [], [], [], [], []
    for o, p in raggi:
        do = float((o[:2] - a) @ n)
        if do < 0.15:
            continue
        dp = (p[:, :2] - a) @ n
        verso = dp < do - 0.02
        q, dq = p[verso], dp[verso]
        t = do / (do - dq)  # frazione del raggio fino al piano della parete
        x = o + (q - o) * t[:, None]
        uz = np.stack([(x[:, :2] - a) @ u, x[:, 2]], 1)
        ok = (uz[:, 0] > 0) & (uz[:, 0] < lung) & (uz[:, 1] > 0) & (uz[:, 1] < altezza)
        uz, dq, q = uz[ok], dq[ok], q[ok]
        oltre.append(np.hstack([q, np.broadcast_to(o, q.shape)])[dq < -soglia])
        muro = np.abs(dq) <= soglia
        # Sul muro vale la posizione del punto: gli stipiti non falsano il bordo.
        uz_m.append(np.stack([(q[muro, :2] - a) @ u, q[muro, 2]], 1))
        filo.append(-dq[muro])
        uz_o.append(uz[dq < -soglia])
        prof.append(-dq[dq < -soglia])
        uz_c.append(uz[dq > soglia])
    if not uz_m:
        return []
    uz_m, uz_o, uz_c = np.vstack(uz_m), np.vstack(uz_o), np.vstack(uz_c)
    prof, filo, oltre = np.concatenate(prof), np.concatenate(filo), np.vstack(oltre)
    n_tot = len(uz_m) + len(uz_o) + len(uz_c)
    if n_tot < 200:
        return []
    cella = float(np.clip(2.2 / np.sqrt(n_tot / (lung * altezza)), 0.025, 0.08))
    forma = (max(4, round(altezza / cella)), max(4, round(lung / cella)))

    def conta(uz, pesi=None):
        return np.histogram2d(uz[:, 1], uz[:, 0], bins=forma, range=[[0, altezza], [0, lung]], weights=pesi)[0]

    m, o, c = conta(uz_m), conta(uz_o), conta(uz_c)
    vuoto = m + o + c == 0
    # Un vuoto conta solo se attorno ci sono raggi: altrimenti è zona cieca.
    # Profondità media attorno a ogni cella: così emergono anche le porte chiuse,
    # rientrate di pochi centimetri, quando il rumore copre il singolo punto.
    somma = conta(uz_m, filo.clip(-0.07, 0.07)) + conta(uz_o, prof.clip(-0.07, 0.07))
    media = ndimage.uniform_filter(somma, 3) / np.maximum(ndimage.uniform_filter(m + o, 3), 1e-9)
    aperto = (m + o > 0) & (media > 0.035) & (m + o >= c)
    aperto |= vuoto | ((m + o + c <= 1) & (ndimage.uniform_filter(vuoto.astype(float), 5) > 0.5))
    aperto &= ~((c > 0) & (c >= o))
    aperto = ndimage.binary_opening(ndimage.binary_closing(np.pad(aperto, 3), iterations=1), iterations=2)[3:-3, 3:-3]
    etichette, quante = ndimage.label(aperto)
    dz, du = altezza / forma[0], lung / forma[1]
    trovate = []
    for i in range(1, quante + 1):
        zona = etichette == i
        colonne = np.flatnonzero(zona.sum(0) >= 0.4 * zona.sum(0).max())
        righe = np.flatnonzero(zona.sum(1) >= 0.4 * zona.sum(1).max())
        c0, c1, r0, r1 = colonne[0], colonne[-1] + 1, righe[0], righe[-1] + 1
        u0, u1, z0, z1 = c0 * du, c1 * du, r0 * dz, r1 * dz
        if u1 - u0 < 0.35 or z1 - z0 < 0.35 or zona[r0:r1, c0:c1].mean() < 0.6:
            continue
        coperto = c[r0:r1, c0:c1] > 0
        q = np.concatenate([prof, filo])[
            _in_rettangolo(np.vstack([uz_o, uz_m]), u0 + cella, u1 - cella, z0 + cella, z1 - cella)
        ]
        limite = 0.004 + 2.2 * rumore
        if len(q) > 10:
            limite = min(limite, float(np.median(q)) / 2)
        u0, u1, z0, z1 = _bordi(uz_m[np.abs(filo) < limite], u0, u1, z0, z1, cella, lung, altezza)
        sotto = c[: max(r0, 1), c0:c1] > 0
        # Coperta anche se appena fuori dal bordo c'è un oggetto davanti: può proseguire.
        fasce = c[r0:r1, max(c0 - 2, 0) : c0], c[r0:r1, c1 : c1 + 2], c[max(r0 - 2, 0) : r0, c0:c1], c[r1 : r1 + 2, c0:c1]
        parziale = bool(coperto.mean() > 0.05 or any(f.size and (f > 0).mean() > 0.4 for f in fasce))
        dentro = _in_rettangolo(uz_o, u0, u1, z0, z1)
        if interni is not None and dentro.sum() > 40:
            sporgenza = _specchio(oltre[dentro], prof[dentro], a, n, interni)
            if sporgenza is not None:
                largo = _in_rettangolo(uz_o, u0 - 0.1, u1 + 0.1, z0 - 0.1, z1 + 0.1)
                bordi = _bordi_specchio(oltre[largo], prof[largo], a, u, n, sporgenza, interni) or (u0, u1, z0, z1)
                # Il bordo della parete attorno allo specchio è più netto: vi si riporta la
                # posizione tenendo conto che la lastra è più vicina allo scanner.
                o = oltre[dentro][0, 3:]
                k = sporgenza / max(float((o[:2] - a) @ n), 0.2)
                ou, oz = float((o[:2] - a) @ u), float(o[2])
                netti = u0 + (ou - u0) * k, u1 + (ou - u1) * k, z0 + (oz - z0) * k, z1 + (oz - z1) * k
                bordi = tuple(x if abs(x - y) < 0.05 else y for x, y in zip(netti, bordi))
                # A ridosso di un angolo lo specchio riflette solo la parete accanto: il bordo da quella parte è incerto.
                parziale |= bordi[0] < 0.12 or bordi[1] > lung - 0.12
                trovate.append(Apertura("", "specchio", *map(float, bordi), sporgenza, bool(parziale)))
                continue
        # Se sotto l'apertura c'è un oggetto che la copre, prosegue fino a terra.
        if z0 < 0.25 or (z0 < 0.9 and sotto.mean() > 0.6 and z1 > 1.8):
            parziale |= z0 >= 0.25
            z0 = 0.0
        dentro = _in_rettangolo(uz_o, u0, u1, z0, z1)
        attesi = (m + o + c)[~aperto].mean() * (r1 - r0) * (c1 - c0) if (~aperto).any() else 0
        fondo = prof[dentro]
        profondita = None  # None = passante, oppure solo vetro
        if len(fondo) > max(20, 0.15 * attesi) and np.median(fondo) < 0.6:
            profondita = float(np.median(fondo))
        if z0 == 0 and z1 > 1.7:
            tipo = "porta"
        elif profondita is not None and np.std(fondo) < 0.03:
            tipo = "nicchia"
        else:
            tipo = "finestra"
        trovate.append(Apertura("", tipo, float(u0), float(u1), float(z0), float(z1), profondita, bool(parziale)))
    return sorted(trovate, key=lambda x: x.u0)


def _ribalta(oltre, prof, n, sporgenza):
    """Simmetrico dei punti fantasma rispetto al piano dello specchio."""
    return oltre[:, :3] + np.r_[n, 0] * (2 * (prof + sporgenza))[:, None]


def _specchio(oltre, prof, a, n, interni):
    """Sporgenza dello specchio dalla parete, o None se dietro c'è spazio vero."""
    # Uno specchio mostra la stanza intera; il vano di una finestra è profondo pochi decimetri. Vicino a un angolo però
    # anche lo specchio mostra solo cose vicine: lì si accetta solo se quasi tutti i punti sono riflessi di cose vere.
    vicino = np.median(prof) < 0.45
    if np.median(prof) < 0.20:
        return None
    if len(oltre) > 4000:
        k = np.random.default_rng(0).choice(len(oltre), 4000, replace=False)
        oltre, prof = oltre[k], prof[k]
    prove = []
    for s in np.arange(-0.03, 0.21, 0.01):
        d, _ = interni.query(_ribalta(oltre, prof, n, s), distance_upper_bound=0.05)
        prove.append((np.isfinite(d).mean(), s))
    quota, s = max(prove)
    if quota < (0.80 if vicino else 0.55):
        return None
    k = np.random.default_rng(1).choice(len(oltre), min(2000, len(oltre)), replace=False)
    prove = np.arange(-0.03, 0.2101, 0.002)
    scarti = np.array([np.minimum(interni.query(_ribalta(oltre[k], prof[k], n, x), distance_upper_bound=0.05)[0], 0.05).mean() for x in prove])
    # Se nello specchio si vede solo una parete perpendicolare, ogni sporgenza va bene: vale quella di uno specchio comune.
    buone = prove[scarti < scarti.min() + 0.0004]
    return round(float(buone[np.argmin(np.abs(buone - 0.02))]), 4)


def _bordi_specchio(oltre, prof, a, u, n, sporgenza, interni):
    """Bordi ricavati da dove i raggi riflessi toccano davvero la lastra."""
    d, _ = interni.query(_ribalta(oltre, prof, n, sporgenza), distance_upper_bound=0.05)
    q, o = oltre[np.isfinite(d), :3], oltre[np.isfinite(d), 3:]
    if len(q) < 30:
        return None
    do, dq = (o[:, :2] - a) @ n - sporgenza, (q[:, :2] - a) @ n - sporgenza
    x = o + (q - o) * (do / (do - dq))[:, None]
    uu, zz = (x[:, :2] - a) @ u, x[:, 2]
    # Il 2% fra le due code scarta i riflessi sparsi delle piastrelle lucide.
    lati = []
    for v, t in ((uu, zz), (zz, uu)):
        fasce = ((t - t.min()) / max(np.ptp(t) / 12, 1e-6)).astype(int)
        for segno in (-1, 1):
            estremi = [segno * np.percentile(segno * v[fasce == k], 98.5) for k in np.unique(fasce) if (fasce == k).sum() > 15]
            lati.append(float(np.median(estremi)) if estremi else segno * float(np.percentile(segno * v, 98.5)))
    return lati[0], lati[1], lati[2], lati[3]


def _in_rettangolo(uz, u0, u1, z0, z1):
    return (uz[:, 0] > u0) & (uz[:, 0] < u1) & (uz[:, 1] > z0) & (uz[:, 1] < z1)


def _bordi(uz_m, u0, u1, z0, z1, cella, lung, altezza):
    """Affina i quattro bordi con i punti di parete più vicini al vuoto."""

    def bordo(valori, traverso, t0, t1, stima, segno):
        m = (t1 - t0) * 0.1
        ok = (traverso > t0 + m) & (traverso < t1 - m) & (np.abs(valori - stima) < 3 * cella)
        v, t = valori[ok], traverso[ok]
        if len(v) < 6:
            return stima
        fasce = ((t - t.min()) / (3 * cella)).astype(int)
        estremi = [segno * np.max(segno * v[fasce == k]) for k in np.unique(fasce)]
        return float(np.median(estremi)) if len(estremi) >= 3 else stima

    v, z = uz_m[:, 0], uz_m[:, 1]
    n0 = bordo(v, z, z0, z1, u0, 1) if u0 > cella else 0.0
    n1 = bordo(v, z, z0, z1, u1, -1) if u1 < lung - cella else lung
    q0 = bordo(z, v, u0, u1, z0, 1) if z0 > cella else z0
    q1 = bordo(z, v, u0, u1, z1, -1) if z1 < altezza - cella else altezza
    return n0, n1, q0, q1
