"""Modelli dell'utente: file dei produttori o disegnati in proprio, aggiunti al catalogo.

Formati: OBJ, STL, PLY, GLB/GLTF, OFF, DXF e DWG (con superfici: 3DFACE, polyface, mesh).
Ogni modello viene orientato come gli altri del catalogo (dietro contro il muro, appoggiato a
terra), misurato e salvato nella cartella del catalogo personale: resta disponibile per tutti i
rilievi e si adatta alle misure rilevate come quelli già inclusi.
"""

from __future__ import annotations

import json
import re
import tempfile
import unicodedata
from pathlib import Path

import numpy as np

from ..modello import ErroreRilievo
from . import LACCATI, MATERIALI, MODELLI, PARTI, SCELTE, Modello, aggiungi, togli
from .forme import Pezzo

ESTENSIONI = {".obj", ".stl", ".ply", ".glb", ".gltf", ".off", ".dxf", ".dwg"}
UNITA = {"mm": 0.001, "cm": 0.01, "m": 1.0, "pollici": 0.0254}
MASSIMO = 60_000  # triangoli: oltre, il modello viene alleggerito
PARTE = "personale"
PARTI.setdefault(PARTE, "ceramica")
for _k in range(12):  # un file può avere più materiali: ognuno diventa una parte con la sua finitura
    PARTI.setdefault(f"{PARTE}_{_k}", "ceramica")
    SCELTE.setdefault(f"{PARTE}_{_k}", [*LACCATI[:4], "ceramica", "ceramica_opaca", "ceramica_nera", "cromo", "cromo_satinato", "nero_opaco", "ottone", "acciaio", "rovere", "noce", "frassino", "marmo", "vetro", "resina_grigia", "tessuto_grigio", "tessuto_chiaro"])


def cartella() -> Path:
    """Catalogo personale dell'utente."""
    d = Path.home() / "Rilievo3D" / "catalogo"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _da_trimesh(percorso: Path) -> tuple[list[tuple[str, np.ndarray, np.ndarray, tuple | None]], str | None]:
    import trimesh

    try:
        s = trimesh.load(percorso, force="scene", process=False)
    except Exception as e:
        raise ErroreRilievo(f"Non riesco a leggere «{percorso.name}»: {e}") from e
    fuori = []
    for nodo in s.graph.nodes_geometry:
        m, nome = s.graph[nodo]
        g = s.geometry[nome]
        if not isinstance(g, trimesh.Trimesh) or not len(g.faces):
            continue
        v = np.asarray(g.vertices, float) @ m[:3, :3].T + m[:3, 3]
        f = np.asarray(g.faces, int)
        if np.linalg.det(m[:3, :3]) < 0:
            f = f[:, ::-1]
        mat = getattr(g.visual, "material", None)
        colore = getattr(mat, "main_color", None) if mat is not None else getattr(g.visual, "main_color", None)
        etichetta = getattr(mat, "name", None) or str(nome)
        fuori.append((etichetta, v, f, None if colore is None else tuple(int(c) for c in np.asarray(colore)[:3])))
    return fuori, s.units


def _da_dxf(percorso: Path):
    import ezdxf
    from ezdxf import path as _  # noqa: F401  (registra le conversioni)
    from ezdxf.colors import aci2rgb
    from ezdxf.disassemble import recursive_decompose
    from ezdxf.render import MeshBuilder

    try:
        doc = ezdxf.readfile(percorso)
    except Exception as e:
        raise ErroreRilievo(f"Non riesco a leggere «{percorso.name}»: {e}") from e
    gruppi: dict[str, list] = {}
    solidi = 0
    for e in recursive_decompose(doc.modelspace()):
        t = e.dxftype()
        facce = []
        if t in ("3DFACE", "SOLID", "TRACE"):
            q = [np.array(p) for p in e.wcs_vertices()]
            facce = [q[:3], [q[0], q[2], q[3]]] if len(q) == 4 else [q]
        elif t in ("MESH", "POLYLINE") and (t == "MESH" or e.is_poly_face_mesh or e.is_polygon_mesh):
            b = MeshBuilder.from_polyface(e) if t == "POLYLINE" else MeshBuilder()
            if t == "MESH":
                b.vertices, b.faces = list(e.vertices), [list(x) for x in e.faces]
            for x in b.faces_as_vertices():
                x = [np.array(p) for p in x]
                facce += [[x[0], x[i], x[i + 1]] for i in range(1, len(x) - 1)]
        elif t in ("3DSOLID", "BODY", "REGION", "SURFACE"):
            solidi += 1
        if facce:
            gruppi.setdefault(e.dxf.get("layer", "0"), []).extend(facce)
    if not gruppi:
        aiuto = " Contiene solidi ACIS: in AutoCAD usa il comando MESHSMOOTH (o esporta in STL) e riprova." if solidi else " Contiene solo linee 2D: serve un modello 3D."
        raise ErroreRilievo(f"In «{percorso.name}» non trovo superfici 3D.{aiuto}")
    fuori = []
    for layer, facce in gruppi.items():
        v = np.array(facce, float).reshape(-1, 3)
        colore = None
        if layer in doc.layers:
            la = doc.layers.get(layer)
            colore = la.rgb or tuple(aci2rgb(abs(la.color) if 0 < abs(la.color) < 256 else 7))
        fuori.append((layer, v, np.arange(len(v)).reshape(-1, 3), colore))
    unita = {1: "in", 4: "mm", 5: "cm", 6: "m"}.get(doc.header.get("$INSUNITS", 0))
    return fuori, unita


def _saldato(v, f):
    """Unisce i vertici coincidenti e toglie i triangoli nulli."""
    passo = max(float(np.ptp(v, axis=0).max()), 1e-9) * 1e-6
    _, primo, inv = np.unique(np.round(v / passo).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    v, f = v[primo], inv.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    usati = np.unique(f)
    nuovo = np.full(len(v), -1)
    nuovo[usati] = np.arange(len(usati))
    return v[usati], nuovo[f]


def _materiale_vicino(colore, nome):
    """Finitura del programma più simile a quella del file."""
    testo = (nome or "").lower()
    for parole, m in ((("chrom", "crom"), "cromo"), (("glass", "vetro"), "vetro"), (("mirror", "specchio"), "specchio"), (("wood", "legno", "oak", "rovere"), "rovere"), (("walnut", "noce"), "noce"),
                      (("ceram", "porcel"), "ceramica"), (("steel", "acciaio", "inox"), "acciaio"), (("brass", "ottone", "gold"), "ottone"), (("marble", "marmo"), "marmo")):  # fmt: skip
        if any(p in testo for p in parole):
            return m
    if colore is None:
        return "ceramica"
    adatti = [k for k in MATERIALI if not k.startswith(("vetro", "specchio", "intonaco", "tessuto", "acrilico", "paralume", "foglia", "terra", "display"))]
    return min(adatti, key=lambda k: float(np.abs(np.subtract(MATERIALI[k][1], colore)).sum()))


def leggi(percorso: Path, unita: str | None = None, su: str | None = None, giro: int = 0):
    """Pezzi [(nome, vertici, triangoli, colore)] in metri, nel riferimento del catalogo.

    unita: mm | cm | m | pollici (None = la capisce dal file o dalle dimensioni)
    su: "y" o "z", l'asse verticale del file; giro: gradi (0, 90, 180, 270) per mettere il dietro al muro.
    """
    percorso = Path(percorso)
    est = percorso.suffix.lower()
    if est not in ESTENSIONI:
        raise ErroreRilievo(f"Formato «{est}» non gestito. Usa: {', '.join(sorted(e[1:].upper() for e in ESTENSIONI))}.")
    if est == ".dwg":
        from ..dwg import leggi as leggi_dwg

        with tempfile.TemporaryDirectory() as d:
            dxf = Path(d) / (percorso.stem + ".dxf")
            leggi_dwg(percorso, dxf)
            pezzi, dichiarata = _da_dxf(dxf)
    elif est == ".dxf":
        pezzi, dichiarata = _da_dxf(percorso)
    else:
        pezzi, dichiarata = _da_trimesh(percorso)
    if not pezzi:
        raise ErroreRilievo(f"In «{percorso.name}» non trovo superfici 3D.")
    tutti = np.vstack([v for _, v, _, _ in pezzi])
    if not np.isfinite(tutti).all():
        raise ErroreRilievo(f"«{percorso.name}» contiene coordinate non valide.")
    if su is None:
        su = "y" if est in (".obj", ".glb", ".gltf") else "z"
    lato = float(np.ptp(tutti, axis=0).max())
    if lato <= 0:
        raise ErroreRilievo(f"«{percorso.name}» non ha dimensioni.")
    k = UNITA.get(unita or "")
    if k is None:
        k = {"in": 0.0254, "inches": 0.0254, "mm": 0.001, "millimeters": 0.001, "cm": 0.01, "centimeters": 0.01, "m": 1.0, "meters": 1.0}.get(dichiarata or "")
        if k is None or not 0.02 < lato * k < 12:  # unità assente o assurda: si sceglie quella che dà un oggetto da casa
            k = next((c for c in (1.0, 0.001, 0.01, 0.0254) if 0.10 < lato * c < 6.0), 0.001)
    m = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float) if su == "y" else np.eye(3)
    a = np.radians(giro)
    m = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]]) @ m * k
    tutti = tutti @ m.T
    lo, hi = tutti.min(0), tutti.max(0)
    base = np.array([(lo[0] + hi[0]) / 2, lo[1], lo[2]])
    # Il davanti dei file è di solito verso -y (o +z se l'asse verticale è y): nel catalogo guarda verso +y.
    gira = np.diag([-1.0, -1.0, 1.0])
    base2 = np.array([0.0, -(hi[1] - lo[1]), 0.0])
    per_nome: dict[str, list] = {}
    for nome, v, f, colore in pezzi:
        per_nome.setdefault(nome, []).append(((v @ m.T - base) @ gira - base2, f, colore))
    fuori = []
    totale = sum(len(f) for _, _, f, _ in pezzi)
    for nome, parti in per_nome.items():
        n = np.cumsum([0, *(len(v) for v, _, _ in parti)])
        v, f = _saldato(np.vstack([v for v, _, _ in parti]), np.vstack([f + i for (_, f, _), i in zip(parti, n)]))
        if len(f) == 0:
            continue
        if totale > MASSIMO and len(f) > 400:
            import fast_simplification

            v, f = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=min(0.98, 1 - MASSIMO / totale))
            v, f = _saldato(np.asarray(v, float), np.asarray(f, int))
        fuori.append((nome, v, f, parti[0][2]))
    return fuori


def _crea(pezzi, l0, p0, h0):
    def crea(l, p, z0, z1, **_):
        k = np.array([l / l0, p / p0, (z1 - z0) / h0])
        return [Pezzo(parte, v * k + [0, 0, z0], f, [], 32.0) for parte, v, f in pezzi]

    return crea


def _registra(dati: dict, pezzi) -> Modello:
    l, p, h = dati["l"], dati["p"], dati["h"]
    fisso = dati.get("fisso", False)  # un prodotto preciso non si deforma: si adatta solo di poco
    a, b = (0.97, 1.03) if fisso else (0.6, 1.6)
    m = Modello(dati["id"], dati["nome"], dati["famiglia"], _crea(pezzi, l, p, h), (l * a, l, l * b), (p * a, p, p * b), dati["z0"], dati["z0"] + h,
                dati["ambiente"], (l,) if fisso else (), (p,) if fisso else (), (h,) if fisso else (), dati["parete"], finiture=dati["finiture"], file=dati["file"])  # fmt: skip
    aggiungi(m)
    return m


def importa(percorso: Path, nome: str | None = None, famiglia: str = "Personali", ambiente: str = "bagno", unita: str | None = None, su: str | None = None,
            giro: int = 0, z0: float = 0.0, parete: bool = True, fisso: bool = False, dove: Path | None = None) -> Modello:  # fmt: skip
    """Legge un file 3D, lo aggiunge al catalogo e lo salva per i prossimi rilievi."""
    percorso = Path(percorso)
    letti = leggi(percorso, unita, su, giro)
    letti.sort(key=lambda q: -len(q[2]))
    pezzi, finiture = [], {}
    for i, (n, v, f, colore) in enumerate(letti):
        parte = f"{PARTE}_{min(i, 11)}"
        pezzi.append((parte, v, f))
        finiture.setdefault(parte, _materiale_vicino(colore, n))
    tutti = np.vstack([v for _, v, _ in pezzi])
    l, p, h = np.ptp(tutti, axis=0)
    if min(l, p, h) < 0.0005:
        raise ErroreRilievo(f"«{percorso.name}» è piatto: serve un modello 3D.")
    nome = (nome or percorso.stem.replace("_", " ")).strip()[:60] or "Modello personale"
    base = re.sub(r"[^a-z0-9]+", "_", unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().lower()).strip("_") or "modello"
    d = Path(dove) if dove else cartella()
    d.mkdir(parents=True, exist_ok=True)
    k, n = f"mio_{base}", 2
    while k in MODELLI or (d / f"{k}.npz").exists():
        k, n = f"mio_{base}_{n}", n + 1
    dati = dict(id=k, nome=nome, famiglia=famiglia, ambiente=ambiente, l=float(l), p=float(p), h=float(h), z0=float(z0), parete=bool(parete), fisso=bool(fisso), finiture=finiture, file=f"{k}.npz", origine=percorso.name)
    np.savez_compressed(d / f"{k}.npz", dati=np.array(json.dumps(dati)), parti=np.array([a for a, _, _ in pezzi]), **{f"v{i}": v.astype(np.float32) for i, (_, v, _) in enumerate(pezzi)}, **{f"f{i}": f.astype(np.int32) for i, (_, _, f) in enumerate(pezzi)})
    return _registra(dati, pezzi)


def carica_personali(dove: Path | None = None) -> list[Modello]:
    """Rimette nel catalogo i modelli importati in passato; quelli illeggibili si saltano."""
    fuori = []
    for file in sorted((Path(dove) if dove else cartella()).glob("mio_*.npz")):
        try:
            with np.load(file, allow_pickle=False) as z:
                dati = json.loads(str(z["dati"]))
                pezzi = [(str(a), z[f"v{i}"].astype(float), z[f"f{i}"].astype(int)) for i, a in enumerate(z["parti"])]
            fuori.append(_registra(dati, pezzi))
        except (OSError, ValueError, KeyError):
            continue
    return fuori


def elimina(nome: str, dove: Path | None = None) -> None:
    m = MODELLI.get(nome)
    if m is not None and m.file:
        ((Path(dove) if dove else cartella()) / Path(m.file).name).unlink(missing_ok=True)
        togli(nome)
