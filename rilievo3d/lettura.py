"""Lettura delle nuvole di punti esportate dagli scanner."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .modello import ErroreRilievo, Scansione

FORMATI = (".e57", ".ply", ".las", ".laz", ".pcd", ".xyz", ".txt", ".csv", ".pts", ".asc", ".npz")
PORTATA_MASSIMA = 40.0
MASSIMO_PUNTI = 3_000_000


def carica(percorso: str | Path, asse_verticale: str = "z", unita: str = "auto") -> list[Scansione]:
    """Legge un file e restituisce una Scansione per ogni posizione dello scanner."""
    percorso = Path(percorso)
    est = percorso.suffix.lower()
    lettori = {".e57": _e57, ".ply": _ply, ".las": _las, ".laz": _las, ".pcd": _pcd, ".npz": _npz}
    if est not in FORMATI:
        raise ErroreRilievo(f"Formato {est or 'sconosciuto'} non supportato. Formati accettati: {', '.join(FORMATI)}.")
    try:
        grezze = lettori.get(est, _testo)(percorso)
    except ErroreRilievo:
        raise
    except Exception as e:
        raise ErroreRilievo(f"Impossibile leggere {percorso.name}: {e}") from e
    if est == ".npz":  # salvate da noi: unità, assi e origine sono già a posto
        return [_pulisci(s) for s in grezze]
    scansioni = []
    for s in grezze:
        s = _in_metri(s, unita)
        s = _z_in_alto(s, asse_verticale)
        s = _pulisci(s)
        if s.origine is None:
            s.origine = _origine_plausibile(s.punti)
        scansioni.append(s)
    return scansioni


def salva_npz(percorso: Path, s: Scansione) -> None:
    dati = {"punti": s.punti.astype(np.float32), "nome": np.array(s.nome)}
    if s.origine is not None:
        dati["origine"] = s.origine
    if s.colori is not None:
        dati["colori"] = s.colori
    np.savez_compressed(percorso, **dati)


def _npz(percorso):
    with np.load(percorso, allow_pickle=False) as d:
        return [
            Scansione(
                str(d["nome"]) if "nome" in d else percorso.stem,
                d["punti"].astype(float),
                d["origine"] if "origine" in d else None,
                d["colori"] if "colori" in d else None,
            )
        ]


def _in_metri(s: Scansione, unita: str) -> Scansione:
    fattori = {"m": 1.0, "cm": 0.01, "mm": 0.001}
    if unita == "auto":
        finiti = s.punti[np.isfinite(s.punti).all(1)]
        if len(finiti) == 0:
            return s
        ampiezza = np.max(np.percentile(finiti, 95, axis=0) - np.percentile(finiti, 5, axis=0))
        k = 0.001 if ampiezza > 500 else 1.0  # 500 m per una stanza: sono millimetri
    else:
        k = fattori[unita]
    if k != 1.0:
        s = Scansione(s.nome, s.punti * k, None if s.origine is None else s.origine * k, s.colori)
    return s


def _z_in_alto(s: Scansione, asse: str) -> Scansione:
    if asse == "z":
        return s
    r = {"y": [[1, 0, 0], [0, 0, -1], [0, 1, 0]], "x": [[0, 1, 0], [0, 0, 1], [1, 0, 0]]}[asse]
    m = np.eye(4)
    m[:3, :3] = r
    return s.trasformata(m)


def _pulisci(s: Scansione) -> Scansione:
    p = s.punti
    centro = s.origine if s.origine is not None else np.nanmedian(p, axis=0)
    with np.errstate(invalid="ignore"):
        d = np.linalg.norm(p - centro, axis=1)
        ok = np.isfinite(d) & (d < PORTATA_MASSIMA) & ((d > 0.05) | (s.origine is None))
    if s.origine is None:
        ok &= np.abs(p).sum(1) > 1e-9  # molti file marcano così i raggi a vuoto
    idx = np.flatnonzero(ok)
    if len(idx) < 1000:
        raise ErroreRilievo(f"{s.nome}: solo {len(idx)} punti validi, troppo pochi per un rilievo.")
    if len(idx) > MASSIMO_PUNTI:
        idx = np.sort(np.random.default_rng(0).choice(idx, MASSIMO_PUNTI, replace=False))
    return Scansione(s.nome, p[idx], s.origine, None if s.colori is None else s.colori[idx])


def _origine_plausibile(p: np.ndarray) -> np.ndarray | None:
    """Gli scanner esportano di norma con l'origine nello strumento.

    La si accetta solo se è dentro la nuvola e circondata da uno spazio vuoto.
    """
    basso, alto = np.percentile(p, 2, axis=0), np.percentile(p, 98, axis=0)
    dentro = np.all(basso[:2] < 0) and np.all(alto[:2] > 0) and basso[2] - 0.3 < 0 < alto[2] + 0.3
    libero = np.count_nonzero(np.linalg.norm(p, axis=1) < 0.15) < 1e-3 * len(p)
    return np.zeros(3) if dentro and libero else None


def _e57(percorso):
    try:
        import pye57
    except ImportError as e:
        raise ErroreRilievo("Per i file E57 serve il modulo pye57: esegui  pip install pye57") from e
    f = pye57.E57(str(percorso))
    try:
        risultato = []
        for i in range(f.scan_count):
            testata = f.get_header(i)
            campi = set(testata.point_fields)
            con_colori = {"colorRed", "colorGreen", "colorBlue"} <= campi
            d = f.read_scan(i, ignore_missing_fields=True, colors=con_colori, transform=True)
            p = np.stack([d["cartesianX"], d["cartesianY"], d["cartesianZ"]], 1).astype(float)
            col = None
            if con_colori and "colorRed" in d:
                col = np.stack([d["colorRed"], d["colorGreen"], d["colorBlue"]], 1)
                col = np.clip(col / max(1, col.max() / 255), 0, 255).astype(np.uint8)
            origine = np.array(testata.translation, float) if testata.has_pose() else None
            risultato.append(Scansione(f"{percorso.stem} {i + 1}" if f.scan_count > 1 else percorso.stem, p, origine, col))
        return risultato
    finally:
        f.close()


_TIPI_PLY = {
    "char": "i1", "int8": "i1", "uchar": "u1", "uint8": "u1", "short": "i2", "int16": "i2", "ushort": "u2",
    "uint16": "u2", "int": "i4", "int32": "i4", "uint": "u4", "uint32": "u4", "float": "f4", "float32": "f4",
    "double": "f8", "float64": "f8",
}  # fmt: skip


def _ply(percorso):
    with open(percorso, "rb") as f:
        if f.readline().strip() != b"ply":
            raise ErroreRilievo(f"{percorso.name} non è un file PLY.")
        formato, elementi = None, []
        while True:
            riga = f.readline()
            if not riga:
                raise ErroreRilievo(f"{percorso.name}: intestazione PLY incompleta.")
            t = riga.decode("ascii", "replace").split()
            if not t or t[0] in ("comment", "obj_info"):
                continue
            if t[0] == "format":
                formato = t[1]
            elif t[0] == "element":
                elementi.append((t[1], int(t[2]), []))
            elif t[0] == "property":
                elementi[-1][2].append((t[-1], None if t[1] == "list" else _TIPI_PLY[t[1]]))
            elif t[0] == "end_header":
                break
        if not elementi or elementi[0][0] != "vertex" or any(tp is None for _, tp in elementi[0][2]):
            raise ErroreRilievo(f"{percorso.name}: struttura PLY non gestita (i vertici devono essere il primo elemento).")
        _, n, prop = elementi[0]
        if formato == "ascii":
            righe = np.loadtxt(f, max_rows=n, ndmin=2)
            dati = {nome: righe[:, i] for i, (nome, _) in enumerate(prop)}
        else:
            ordine = "<" if formato == "binary_little_endian" else ">"
            dati = np.fromfile(f, dtype=[(nome, ordine + tp) for nome, tp in prop], count=n)
        nomi = {nome for nome, _ in prop}
        p = np.stack([dati["x"], dati["y"], dati["z"]], 1).astype(float)
        col = None
        if {"red", "green", "blue"} <= nomi:
            col = np.stack([dati["red"], dati["green"], dati["blue"]], 1).astype(np.uint8)
    return [Scansione(percorso.stem, p, None, col)]


def _las(percorso):
    try:
        import laspy
    except ImportError as e:
        raise ErroreRilievo("Per i file LAS/LAZ serve il modulo laspy: esegui  pip install laspy lazrs") from e
    las = laspy.read(percorso)
    p = np.stack([las.x, las.y, las.z], 1).astype(float)
    col = None
    if "red" in las.point_format.dimension_names:
        col = np.stack([las.red, las.green, las.blue], 1).astype(float)
        col = (col / (256 if col.max() > 255 else 1)).astype(np.uint8)
    # Coordinate geografiche o di cantiere: si riportano vicino a zero.
    if np.abs(np.median(p, axis=0)).max() > 1000:
        p = p - np.median(p, axis=0)
    return [Scansione(percorso.stem, p, None, col)]


def _pcd(percorso):
    with open(percorso, "rb") as f:
        testata = {}
        while "DATA" not in testata:
            riga = f.readline()
            if not riga:
                raise ErroreRilievo(f"{percorso.name}: intestazione PCD incompleta.")
            t = riga.decode("ascii", "replace").split()
            if t and not t[0].startswith("#"):
                testata[t[0]] = t[1:]
        campi = testata["FIELDS"]
        conta = [int(c) for c in testata.get("COUNT", ["1"] * len(campi))]
        n = int(testata["POINTS"][0])
        modo = testata["DATA"][0]
        if modo == "ascii":
            col = np.cumsum([0] + conta)
            righe = np.loadtxt(f, max_rows=n, ndmin=2)
            p = np.stack([righe[:, col[campi.index(a)]] for a in "xyz"], 1)
        elif modo == "binary":
            tipi = {"F": "f", "I": "i", "U": "u"}
            dt = [
                (f"{nome}_{i}", f"<{tipi[t]}{s}", (c,)) if c > 1 else (nome if nome != "_" else f"_{i}", f"<{tipi[t]}{s}")
                for i, (nome, t, s, c) in enumerate(zip(campi, testata["TYPE"], testata["SIZE"], conta))
            ]
            d = np.fromfile(f, dtype=dt, count=n)
            p = np.stack([d["x"], d["y"], d["z"]], 1)
        else:
            raise ErroreRilievo(f"{percorso.name}: PCD compresso non supportato, esportalo come 'binary' o 'ascii'.")
    return [Scansione(percorso.stem, p.astype(float))]


def _testo(percorso):
    """XYZ, PTS, ASC, CSV: x y z e, facoltativi, intensità e colori r g b."""
    with open(percorso, encoding="latin-1") as f:
        testa = [f.readline() for _ in range(20)]
    # Il separatore si deduce da una riga di dati; "1,25;3,40" usa la virgola decimale.
    campione = next((r for r in reversed(testa) if sum(c.isdigit() for c in r) >= 3), "")
    decimale = ";" in campione and "," in campione
    sep = ";" if ";" in campione else "," if "," in campione else None

    def numeri(riga):
        if decimale:
            riga = riga.replace(",", ".")
        try:
            return [float(v) for v in riga.split(sep) if v.strip()]
        except ValueError:
            return []

    salta = 0
    while salta < len(testa) and len(numeri(testa[salta])) < 3:
        salta += 1
    if salta == len(testa):
        raise ErroreRilievo(f"{percorso.name}: non trovo colonne X Y Z.")
    with open(percorso, encoding="latin-1") as f:
        righe = (r.replace(",", ".") for r in f) if decimale else f
        d = np.loadtxt(righe, delimiter=sep, skiprows=salta, ndmin=2)
    col = None
    if d.shape[1] >= 6:
        ultime = d[:, -3:]
        if ultime.min() >= 0 and 1 < ultime.max() <= 255 and np.allclose(ultime[:1000], ultime[:1000].round()):
            col = ultime.astype(np.uint8)
    return [Scansione(percorso.stem, d[:, :3], None, col)]
