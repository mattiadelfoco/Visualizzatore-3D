"""Catalogo di sanitari, arredi e serramenti: modelli parametrici in misura reale.

Ogni modello si adatta alle misure rilevate (larghezza, profondità, quote) e fornisce
geometria 3D, materiali e disegni 2D. L'utente può aggiungere i propri file (vedi importa).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np

from . import altri_arredi, altri_serramenti, altro_bagno, arredi, bagno, serramenti
from .forme import SAGOMA, Pezzo, finezza, sagomato

# parte del modello -> materiale di partenza
PARTI = {
    "ceramica": "ceramica", "sedile": "ceramica", "rubinetteria": "cromo", "flessibile": "acciaio", "ante": "laccato_bianco", "gola": "nero_opaco",
    "piano": "quarzo", "maniglie": "nero_opaco", "piatto": "resina_bianca", "pannello": "acrilico", "vetro": "vetro", "profili": "cromo",
    "smalto": "smalto_bianco", "placca": "cromo_satinato", "specchio": "specchio", "bordo_specchio": "vetro_bordo", "elettrodomestico": "lamiera_bianca",
    "cornice_oblo": "cromo_satinato", "oblo": "vetro_scuro", "display": "vetro_nero", "manopola": "plastica_grigia", "gomma": "gomma", "carta": "carta",
    "plastica": "plastica_bianca", "telaio": "laccato_bianco", "anta": "laccato_bianco", "infisso": "pvc_bianco", "vetro_finestra": "vetro",
    "davanzale": "marmo", "zoccolo": "alluminio", "lavello": "acciaio", "vetro_nero": "vetro_nero", "serigrafia": "plastica_grigia", "acciaio": "acciaio",
    "frigo": "acciaio", "piano_legno": "rovere", "gambe": "rovere", "seduta": "tessuto_grigio", "rivestimento": "tessuto_grigio", "cuscini": "tessuto_chiaro",
    "piedini": "nero_opaco", "giroletto": "tessuto_grigio", "materasso": "tessuto_chiaro", "coperta": "tessuto_blu", "nero": "nero_opaco",
    "schermo": "vetro_nero", "paralume": "paralume", "foglia": "foglia", "terra": "terra", "generico": "argilla", "muratura": "intonaco",
}  # fmt: skip

MATERIALI = {  # nome: (descrizione, colore RGB)
    "ceramica": ("Ceramica bianca lucida", (246, 246, 243)), "ceramica_opaca": ("Ceramica bianca opaca", (240, 239, 235)),
    "ceramica_nera": ("Ceramica nera opaca", (38, 38, 40)), "acrilico": ("Acrilico bianco", (245, 246, 247)),
    "resina_bianca": ("Resina bianca", (238, 238, 234)), "resina_grigia": ("Resina effetto pietra", (120, 118, 114)),
    "cromo": ("Cromo lucido", (205, 210, 216)), "cromo_satinato": ("Cromo satinato", (178, 182, 186)), "acciaio": ("Acciaio spazzolato", (168, 171, 174)),
    "ottone": ("Ottone spazzolato", (190, 152, 92)), "nero_opaco": ("Nero opaco", (30, 31, 33)), "alluminio": ("Alluminio", (165, 168, 172)),
    "vetro": ("Vetro trasparente", (205, 226, 226)), "vetro_satinato": ("Vetro satinato", (222, 232, 232)), "vetro_bordo": ("Bordo in vetro", (150, 180, 172)),
    "vetro_scuro": ("Vetro scuro", (40, 46, 52)), "vetro_nero": ("Vetro nero", (14, 15, 18)), "specchio": ("Specchio", (222, 229, 232)),
    "laccato_bianco": ("Laccato bianco opaco", (240, 239, 235)), "laccato_grigio": ("Laccato grigio", (124, 128, 130)), "laccato_verde": ("Laccato salvia", (134, 148, 130)),
    "laccato_blu": ("Laccato blu notte", (44, 58, 78)), "rovere": ("Rovere naturale", (188, 150, 108)), "noce": ("Noce", (104, 72, 50)), "frassino": ("Frassino chiaro", (212, 190, 158)),
    "marmo": ("Marmo di Carrara", (232, 231, 228)), "quarzo": ("Quarzo bianco", (228, 226, 221)), "ardesia": ("Pietra scura", (62, 63, 66)),
    "smalto_bianco": ("Smalto bianco", (244, 244, 242)), "lamiera_bianca": ("Lamiera verniciata", (242, 243, 244)), "pvc_bianco": ("PVC bianco", (243, 243, 240)),
    "plastica_bianca": ("Plastica bianca", (238, 238, 236)), "plastica_grigia": ("Plastica grigia", (120, 123, 127)), "gomma": ("Gomma", (28, 28, 28)),
    "carta": ("Carta", (246, 245, 242)), "tessuto_grigio": ("Tessuto grigio", (142, 143, 144)), "tessuto_chiaro": ("Tessuto chiaro", (226, 221, 211)),
    "tessuto_blu": ("Tessuto blu", (76, 94, 118)), "tessuto_verde": ("Tessuto verde", (92, 108, 90)), "argilla": ("Neutro", (204, 199, 190)), "paralume": ("Diffusore opalino", (250, 244, 230)), "foglia": ("Foglie", (74, 110, 62)), "terra": ("Terriccio", (62, 46, 34)), "intonaco": ("Intonaco", (240, 238, 233)),
}  # fmt: skip

LACCATI = ["laccato_bianco", "laccato_grigio", "laccato_verde", "laccato_blu", "rovere", "noce", "frassino"]
METALLI = ["cromo", "cromo_satinato", "nero_opaco", "ottone"]
SCELTE = {  # finiture proposte nell'interfaccia
    "ceramica": ["ceramica", "ceramica_opaca", "ceramica_nera"], "rubinetteria": METALLI, "profili": METALLI, "ante": LACCATI, "maniglie": METALLI,
    "piano": ["quarzo", "marmo", "ardesia", "rovere", "noce", "ceramica_opaca"], "piatto": ["resina_bianca", "resina_grigia", "ardesia"],
    "smalto": ["smalto_bianco", "nero_opaco", "cromo"], "anta": LACCATI, "telaio": LACCATI, "infisso": ["pvc_bianco", "rovere", "noce", "laccato_grigio", "alluminio"],
    "vetro": ["vetro", "vetro_satinato"], "piano_legno": ["rovere", "noce", "frassino", "laccato_bianco"], "gambe": ["rovere", "noce", "frassino", "laccato_bianco", "nero_opaco"],
    "rivestimento": ["tessuto_grigio", "tessuto_chiaro", "tessuto_blu", "tessuto_verde"], "seduta": ["tessuto_grigio", "tessuto_chiaro", "tessuto_blu", "tessuto_verde"],
    "giroletto": ["tessuto_grigio", "tessuto_chiaro", "tessuto_blu", "tessuto_verde", "rovere", "noce"], "coperta": ["tessuto_blu", "tessuto_grigio", "tessuto_chiaro", "tessuto_verde"],
    "placca": ["cromo_satinato", "cromo", "plastica_bianca", "nero_opaco"], "davanzale": ["marmo", "ardesia", "quarzo"], "elettrodomestico": ["lamiera_bianca", "laccato_grigio", "nero_opaco"],
    "frigo": ["acciaio", "lamiera_bianca", "nero_opaco"], "pannello": ["acrilico", "laccato_grigio", "rovere"],
}  # fmt: skip


@dataclass(frozen=True)
class Modello:
    """Le misure sono in metri; i limiti dicono fin dove il modello resta credibile."""

    id: str
    nome: str
    famiglia: str
    crea: Callable[..., list[Pezzo]]
    l: tuple[float, float, float]  # minima, tipica, massima
    p: tuple[float, float, float]
    z0: float
    z1: float
    ambiente: str = "bagno"  # bagno | cucina | casa | serramenti
    serie_l: tuple[float, ...] = ()  # misure di commercio, se ne esistono di fisse
    serie_p: tuple[float, ...] = ()
    serie_h: tuple[float, ...] = ()
    parete: bool = True  # addossato al muro
    opzioni: dict = field(default_factory=dict)  # nome -> valori ammessi (il primo è quello di partenza)
    finiture: dict = field(default_factory=dict)  # parti con un materiale diverso dal solito
    file: str | None = None  # per i modelli aggiunti dall'utente
    forma: dict = field(default_factory=dict)  # nome -> (minimo, abituale, massimo): regolati sui punti misurati

    @property
    def sagoma(self) -> bool:
        """I sanitari in ceramica prendono la sagoma rilevata (opzione "sagoma", vedi forme.sagomato)."""
        return self.id.startswith(("wc_", "bidet_", "lavabo_"))


def _passi(a, b, passo):
    return tuple(round(a + i * passo, 4) for i in range(int(round((b - a) / passo)) + 1))


_B, _C, _A, _S = bagno, arredi, arredi, serramenti
_50 = _passi(0.5, 2.0, 0.05)
_100 = _passi(0.6, 2.4, 0.10)
_ELENCO = [
    Modello("wc_sospeso", "WC sospeso", "Sanitari", _B.wc_sospeso, (0.32, 0.36, 0.42), (0.44, 0.53, 0.72), 0.08, 0.43, opzioni={"coperchio": ("chiuso", "alzato")}, forma={**_B.FORMA_VASO, **_B.FORMA_CATINO, **_B.FORMA_SEDILE}),
    Modello("wc_terra", "WC a terra", "Sanitari", _B.wc_terra, (0.32, 0.36, 0.42), (0.44, 0.54, 0.72), 0.0, 0.43, opzioni={"coperchio": ("chiuso", "alzato")}, forma={**_B.FORMA_TERRA, **_B.FORMA_CATINO, **_B.FORMA_SEDILE}),
    Modello("wc_monoblocco", "WC con cassetta", "Sanitari", _B.wc_monoblocco, (0.32, 0.37, 0.45), (0.56, 0.66, 0.76), 0.0, 0.82, opzioni={"coperchio": ("chiuso", "alzato")}, forma={**_B.FORMA_TERRA, **_B.FORMA_CATINO, **_B.FORMA_SEDILE, "seduta": (0.37, 0.43, 0.50), "cassetta": (0.11, 0.165, 0.24)}),
    Modello("bidet_sospeso", "Bidet sospeso", "Sanitari", _B.bidet_sospeso, (0.32, 0.36, 0.42), (0.44, 0.53, 0.62), 0.08, 0.40, forma=_B.FORMA_BIDET),
    Modello("bidet_terra", "Bidet a terra", "Sanitari", _B.bidet_terra, (0.32, 0.36, 0.42), (0.44, 0.54, 0.62), 0.0, 0.40, forma=_B.FORMA_BIDET_TERRA),
    Modello("placca", "Placca di scarico", "Sanitari", _B.placca, (0.18, 0.245, 0.30), (0.008, 0.012, 0.03), 0.93, 1.095),
    Modello("mobile_lavabo", "Mobile con lavabo integrato", "Lavabi", _B.mobile_lavabo, (0.45, 0.80, 1.80), (0.35, 0.46, 0.60), 0.33, 0.85, serie_l=_50, opzioni={"cassetti": (2, 1, 3), "vasche": ("automatico", "una", "due")}),
    Modello("mobile_ciotola", "Mobile con lavabo da appoggio", "Lavabi", _B.mobile_ciotola, (0.60, 1.00, 2.00), (0.40, 0.50, 0.60), 0.40, 0.80, serie_l=_50, opzioni={"vasche": ("automatico", "una", "due")}, finiture={"ante": "rovere"}, forma=_B.FORMA_CIOTOLA),
    Modello("lavabo_sospeso", "Lavabo in ceramica", "Lavabi", _B.lavabo_sospeso, (0.38, 0.60, 0.80), (0.30, 0.48, 0.60), 0.38, 0.85, forma=_B.FORMA_LAVABO),
    Modello("vasca_incasso", "Vasca pannellata", "Vasche e docce", _B.vasca_incasso, (1.20, 1.70, 1.90), (0.65, 0.70, 0.95), 0.0, 0.57, serie_l=_100, serie_p=_passi(0.65, 0.95, 0.05), opzioni={"gruppo": ("parete", "nessuno")}, forma=_B.FORMA_VASCA),
    Modello("vasca_libera", "Vasca da centro stanza", "Vasche e docce", _B.vasca_libera, (1.40, 1.70, 1.90), (0.65, 0.80, 0.95), 0.0, 0.58, parete=False),
    Modello("piatto_doccia", "Piatto doccia", "Vasche e docce", _B.piatto_doccia, (0.65, 0.90, 2.00), (0.65, 0.80, 1.20), 0.0, 0.035, serie_l=_50, serie_p=_50, forma={"incavo": (0.001, 0.010, 0.030)}),
    Modello("piatto_angolare", "Piatto doccia semicircolare", "Vasche e docce", _B.piatto_angolare, (0.75, 0.90, 1.00), (0.70, 0.90, 1.00), 0.0, 0.04, serie_l=(0.8, 0.9, 1.0), serie_p=(0.7, 0.8, 0.9, 1.0)),
    Modello("lastra", "Parete doccia in vetro", "Vasche e docce", _B.lastra, (0.25, 0.90, 1.80), (0.02, 0.022, 0.04), 0.035, 2.0, parete=False),
    Modello("box_doccia", "Cabina doccia", "Vasche e docce", _B.box_doccia, (0.65, 0.90, 2.00), (0.65, 0.80, 1.20), 0.035, 2.0,
            opzioni={"lati": ("fronte", "fronte+destra", "fronte+sinistra", "destra", "sinistra", "fronte+sinistra+destra"), "apre": ("destra", "sinistra")}),
    Modello("colonna_doccia", "Colonna doccia", "Vasche e docce", _B.colonna_doccia, (0.18, 0.25, 0.40), (0.30, 0.45, 0.60), 1.0, 2.05),
    Modello("soffione", "Soffione a parete", "Vasche e docce", _B.soffione, (0.15, 0.25, 0.40), (0.25, 0.42, 0.60), 2.05, 2.11),
    Modello("termoarredo", "Termoarredo", "Riscaldamento", _B.termoarredo, (0.35, 0.50, 0.80), (0.05, 0.08, 0.14), 0.50, 1.70),
    Modello("radiatore", "Radiatore tubolare", "Riscaldamento", _B.radiatore, (0.25, 0.80, 2.50), (0.06, 0.12, 0.25), 0.12, 0.75, ambiente="casa"),
    Modello("scaldabagno", "Scaldabagno", "Riscaldamento", _B.scaldabagno, (0.28, 0.45, 0.60), (0.28, 0.47, 0.60), 1.50, 2.25),
    Modello("climatizzatore", "Climatizzatore", "Riscaldamento", _A.climatizzatore, (0.65, 0.85, 1.20), (0.15, 0.20, 0.30), 2.10, 2.40, ambiente="casa"),
    Modello("lavatrice", "Lavatrice", "Elettrodomestici", _B.lavatrice, (0.45, 0.60, 0.70), (0.38, 0.57, 0.70), 0.0, 0.85, serie_l=(0.60,), serie_h=(0.85,)),
    Modello("specchio", "Specchio", "Accessori", _B.specchio, (0.20, 0.80, 2.50), (0.004, 0.02, 0.06), 1.10, 1.90, serie_l=_50, opzioni={"tondo": (False, True)}),
    Modello("specchio_contenitore", "Specchio contenitore", "Accessori", _B.specchio_contenitore, (0.40, 0.80, 1.50), (0.08, 0.14, 0.25), 1.15, 1.85, serie_l=_50),
    Modello("pensile", "Pensile", "Accessori", _B.pensile, (0.25, 0.60, 1.60), (0.10, 0.20, 0.45), 1.40, 2.00, serie_l=_50),
    Modello("colonna_mobile", "Colonna contenitore", "Accessori", _B.colonna_mobile, (0.25, 0.35, 0.60), (0.15, 0.30, 0.60), 0.35, 1.95, serie_l=(0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.60)),
    Modello("mensola", "Mensola", "Accessori", _B.mensola, (0.15, 0.60, 2.50), (0.08, 0.18, 0.45), 1.20, 1.235, finiture={"piano": "rovere"}),
    Modello("portasalviette", "Portasalviette", "Accessori", _B.portasalviette, (0.20, 0.50, 0.90), (0.04, 0.07, 0.14), 1.05, 1.09),
    Modello("portarotolo", "Portarotolo", "Accessori", _B.portarotolo, (0.13, 0.16, 0.20), (0.08, 0.12, 0.15), 0.68, 0.80),
    Modello("estrattore", "Aspiratore", "Accessori", _B.estrattore, (0.12, 0.16, 0.35), (0.02, 0.04, 0.15), 2.15, 2.31),
    Modello("base_cucina", "Basi cucina", "Cucina", _C.base_cucina, (0.30, 2.40, 4.50), (0.45, 0.60, 0.75), 0.0, 0.90, "cucina", serie_l=_passi(0.3, 4.5, 0.15), serie_p=(0.60, 0.65),
            opzioni={"lavello": (True, False), "piano_cottura": (True, False), "forno": (True, False)}),
    Modello("pensili_cucina", "Pensili cucina", "Cucina", _C.pensili_cucina, (0.30, 1.80, 4.50), (0.25, 0.35, 0.45), 1.45, 2.17, "cucina", serie_l=_passi(0.3, 4.5, 0.15)),
    Modello("colonna_forno", "Colonna forno", "Cucina", _C.colonna_forno, (0.55, 0.60, 0.65), (0.50, 0.60, 0.70), 0.0, 2.17, "cucina", serie_l=(0.60,)),
    Modello("frigorifero", "Frigorifero", "Cucina", _C.frigorifero, (0.50, 0.60, 0.95), (0.50, 0.65, 0.80), 0.0, 1.86, "cucina", serie_l=(0.55, 0.60, 0.70, 0.75, 0.90)),
    Modello("cappa", "Cappa a camino", "Cucina", _C.cappa, (0.50, 0.90, 1.20), (0.35, 0.50, 0.65), 1.60, 2.60, "cucina", serie_l=(0.60, 0.70, 0.80, 0.90, 1.20)),
    Modello("tavolo", "Tavolo", "Arredi", _A.tavolo, (0.60, 1.60, 3.00), (0.50, 0.85, 1.30), 0.0, 0.75, "casa", parete=False),
    Modello("tavolo_tondo", "Tavolo tondo", "Arredi", _A.tavolo_tondo, (0.50, 1.10, 1.60), (0.50, 1.10, 1.60), 0.0, 0.75, "casa", parete=False),
    Modello("sedia", "Sedia", "Arredi", _A.sedia, (0.36, 0.45, 0.60), (0.38, 0.52, 0.65), 0.0, 0.84, "casa", parete=False),
    Modello("sgabello", "Sgabello", "Arredi", _A.sgabello, (0.25, 0.36, 0.50), (0.25, 0.36, 0.50), 0.0, 0.46, "casa", parete=False),
    Modello("divano", "Divano", "Arredi", _A.divano, (1.20, 2.10, 3.20), (0.70, 0.92, 1.15), 0.0, 0.84, "casa"),
    Modello("poltrona", "Poltrona", "Arredi", _A.poltrona, (0.55, 0.82, 1.15), (0.60, 0.86, 1.10), 0.0, 0.84, "casa", parete=False),
    Modello("letto", "Letto", "Arredi", _A.letto, (0.75, 1.65, 2.05), (1.80, 2.08, 2.30), 0.0, 1.00, "casa"),
    Modello("comodino", "Comodino", "Arredi", _A.comodino, (0.30, 0.48, 0.70), (0.28, 0.40, 0.55), 0.0, 0.52, "casa"),
    Modello("armadio", "Armadio", "Arredi", _A.armadio, (0.40, 2.00, 4.00), (0.35, 0.60, 0.75), 0.0, 2.35, "casa"),
    Modello("cassettiera", "Cassettiera", "Arredi", _A.cassettiera, (0.35, 1.00, 1.80), (0.35, 0.48, 0.60), 0.0, 0.85, "casa"),
    Modello("scrivania", "Scrivania", "Arredi", _A.scrivania, (0.80, 1.40, 2.20), (0.50, 0.70, 0.90), 0.0, 0.74, "casa"),
    Modello("libreria", "Libreria", "Arredi", _A.libreria, (0.40, 1.20, 3.50), (0.20, 0.32, 0.45), 0.0, 2.00, "casa"),
    Modello("mobile_tv", "Mobile basso", "Arredi", _A.mobile_tv, (0.80, 1.80, 3.00), (0.30, 0.42, 0.60), 0.0, 0.48, "casa"),
    Modello("televisore", "Televisore", "Arredi", _A.televisore, (0.60, 1.23, 1.90), (0.04, 0.07, 0.30), 0.95, 1.66, "casa"),
    Modello("quadro_elettrico", "Quadro elettrico", "Accessori", _A.quadro_elettrico, (0.20, 0.35, 0.60), (0.015, 0.03, 0.10), 1.40, 1.80, "casa"),
    Modello("ingombro", "Volume semplice", "Altro", _A.ingombro, (0.03, 0.50, 6.00), (0.03, 0.40, 6.00), 0.0, 0.60, "casa", parete=False),
    Modello("trave", "Trave o veletta", "Altro", _A.trave, (0.10, 2.00, 12.0), (0.05, 0.30, 2.00), 2.40, 2.70, "casa"),
    Modello("porta", "Porta a battente", "Porte e finestre", _S.porta, (0.50, 0.80, 1.40), (0.0, 0.08, 0.60), 0.0, 2.10, "serramenti", serie_l=(0.60, 0.70, 0.75, 0.80, 0.90), serie_h=(2.10,),
            opzioni={"mano": ("destra", "sinistra"), "bugne": (0, 1, 2)}),
    Modello("porta_scorrevole", "Porta scorrevole", "Porte e finestre", _S.porta_scorrevole, (0.50, 0.80, 1.40), (0.0, 0.05, 0.60), 0.0, 2.10, "serramenti", serie_l=(0.60, 0.70, 0.80, 0.90), serie_h=(2.10,), opzioni={"mano": ("destra", "sinistra")}),
    Modello("finestra", "Finestra", "Porte e finestre", _S.finestra, (0.30, 1.00, 3.50), (0.0, 0.15, 0.60), 0.95, 2.20, "serramenti", opzioni={"ante": (0, 1, 2, 3)}),
    Modello("vano", "Passaggio aperto", "Porte e finestre", _S.vano, (0.30, 0.90, 4.00), (0.0, 0.10, 1.00), 0.0, 2.10, "serramenti"),
]  # fmt: skip
_P, _Q, _T = altro_bagno, altri_arredi, altri_serramenti
_MANO = {"mano": ("destra", "sinistra")}
_ELENCO += [
    Modello("lavabo_colonna", "Lavabo su colonna", "Lavabi", _P.lavabo_colonna, (0.45, 0.62, 0.80), (0.36, 0.50, 0.60), 0.0, 0.85, forma=_B.FORMA_LAVABO),
    Modello("lavamani", "Lavamani", "Lavabi", _P.lavamani, (0.25, 0.40, 0.60), (0.18, 0.24, 0.40), 0.72, 0.85),
    Modello("mobile_doppio", "Mobile con due lavabi", "Lavabi", _P.mobile_doppio, (1.10, 1.40, 2.40), (0.40, 0.50, 0.60), 0.33, 0.85, serie_l=_50),
    Modello("lavatoio", "Lavatoio", "Lavabi", _P.lavatoio, (0.45, 0.60, 1.20), (0.45, 0.60, 0.70), 0.0, 0.88),
    Modello("orinatoio", "Orinatoio", "Sanitari", _P.orinatoio, (0.28, 0.36, 0.45), (0.28, 0.35, 0.45), 0.62, 1.22),
    Modello("turca", "Vaso alla turca", "Sanitari", _P.turca, (0.45, 0.60, 0.80), (0.55, 0.80, 0.95), 0.0, 0.02),
    Modello("cassetta_esterna", "Cassetta di scarico esterna", "Sanitari", _P.cassetta_alta, (0.33, 0.38, 0.48), (0.10, 0.14, 0.22), 0.95, 1.35),
    Modello("rubinetto_muro", "Miscelatore a muro", "Lavabi", _P.rubinetto_muro, (0.14, 0.20, 0.30), (0.12, 0.19, 0.28), 1.00, 1.12),
    Modello("vasca_angolare", "Vasca angolare", "Vasche e docce", _P.vasca_angolare, (1.10, 1.40, 1.60), (1.10, 1.40, 1.60), 0.0, 0.57, serie_l=_100, serie_p=_100),
    Modello("vasca_piedini", "Vasca con piedini", "Vasche e docce", _P.vasca_piedini, (1.40, 1.70, 1.90), (0.65, 0.78, 0.95), 0.0, 0.62, parete=False),
    Modello("canalina", "Canalina di scarico", "Vasche e docce", _P.canalina, (0.30, 0.80, 1.50), (0.04, 0.07, 0.15), 0.0, 0.004),
    Modello("soffione_soffitto", "Soffione a soffitto", "Vasche e docce", _P.soffione_soffitto, (0.15, 0.30, 0.60), (0.15, 0.30, 0.60), 2.15, 2.60, parete=False),
    Modello("sedile_doccia", "Sedile doccia", "Vasche e docce", _P.sedile_doccia, (0.30, 0.38, 0.60), (0.28, 0.36, 0.50), 0.36, 0.48),
    Modello("maniglione", "Maniglione di sicurezza", "Accessori", _P.maniglione, (0.25, 0.60, 1.20), (0.06, 0.09, 0.12), 0.80, 0.834),
    Modello("maniglione_ribaltabile", "Maniglione ribaltabile", "Accessori", _P.maniglione_ribaltabile, (0.08, 0.10, 0.16), (0.50, 0.80, 0.95), 0.60, 0.80),
    Modello("asciugatrice", "Asciugatrice", "Elettrodomestici", _P.asciugatrice, (0.45, 0.60, 0.70), (0.45, 0.62, 0.70), 0.0, 0.85, serie_l=(0.60,), serie_h=(0.85,)),
    Modello("colonna_bucato", "Colonna lavatrice e asciugatrice", "Elettrodomestici", _P.colonna_bucato, (0.55, 0.60, 0.70), (0.45, 0.62, 0.70), 0.0, 1.71, serie_l=(0.60,)),
    Modello("piastra", "Radiatore a piastra", "Riscaldamento", _P.piastra, (0.30, 1.00, 2.60), (0.05, 0.10, 0.18), 0.12, 0.72),
    Modello("radiatore_ghisa", "Radiatore in ghisa", "Riscaldamento", _P.radiatore_ghisa, (0.18, 0.72, 2.40), (0.08, 0.15, 0.25), 0.0, 0.75),
    Modello("ventilconvettore", "Ventilconvettore", "Riscaldamento", _P.ventilconvettore, (0.65, 1.00, 1.60), (0.13, 0.22, 0.30), 0.0, 0.58, "casa"),
    Modello("caldaia", "Caldaia murale", "Riscaldamento", _P.caldaia, (0.36, 0.42, 0.60), (0.22, 0.30, 0.45), 1.30, 2.05),
    Modello("specchio_tondo", "Specchio tondo", "Accessori", _P.specchio_tondo, (0.25, 0.70, 1.20), (0.01, 0.025, 0.06), 1.15, 1.85),
    Modello("dispenser", "Dosatore di sapone", "Accessori", _P.dispenser, (0.055, 0.07, 0.10), (0.08, 0.11, 0.16), 1.00, 1.18),
    Modello("scopino", "Scopino", "Accessori", _P.scopino, (0.08, 0.10, 0.14), (0.08, 0.10, 0.14), 0.0, 0.38, parete=False),
    Modello("cestino", "Cestino", "Accessori", _P.cestino, (0.15, 0.20, 0.45), (0.15, 0.20, 0.45), 0.0, 0.27, parete=False),
    Modello("cesta", "Portabiancheria", "Accessori", _P.cesta, (0.28, 0.42, 0.65), (0.22, 0.32, 0.50), 0.0, 0.58, parete=False),
    Modello("appendino", "Ganci per accappatoi", "Accessori", _P.appendino, (0.05, 0.40, 1.20), (0.03, 0.05, 0.10), 1.60, 1.68),
    Modello("asciugacapelli", "Asciugacapelli a muro", "Accessori", _P.asciugacapelli, (0.14, 0.19, 0.28), (0.07, 0.10, 0.18), 1.30, 1.55),
    Modello("asciugamani", "Asciugamani elettrico", "Accessori", _P.asciugamani, (0.18, 0.28, 0.35), (0.10, 0.18, 0.28), 1.05, 1.35),
    Modello("lampada_specchio", "Lampada per specchio", "Illuminazione", _P.lampada_specchio, (0.25, 0.60, 1.20), (0.05, 0.10, 0.18), 1.95, 1.99),
    Modello("isola_cucina", "Isola cucina", "Cucina", _Q.isola_cucina, (0.80, 1.80, 3.60), (0.60, 0.90, 1.30), 0.0, 0.90, "cucina", parete=False),
    Modello("cucina_gas", "Cucina a gas", "Cucina", _Q.cucina_gas, (0.50, 0.60, 0.95), (0.50, 0.60, 0.70), 0.0, 0.90, "cucina", serie_l=(0.50, 0.60, 0.80, 0.90)),
    Modello("lavello", "Base con lavello", "Cucina", _Q.lavello, (0.45, 0.90, 1.80), (0.50, 0.60, 0.70), 0.0, 0.90, "cucina"),
    Modello("lavastoviglie", "Lavastoviglie", "Cucina", _Q.lavastoviglie, (0.44, 0.60, 0.62), (0.52, 0.60, 0.65), 0.0, 0.85, "cucina", serie_l=(0.45, 0.60)),
    Modello("forno_microonde", "Forno a microonde", "Cucina", _Q.forno_microonde, (0.42, 0.50, 0.62), (0.30, 0.38, 0.55), 0.90, 1.20, "cucina"),
    Modello("frigo_americano", "Frigorifero a due ante", "Cucina", _Q.frigo_americano, (0.80, 0.91, 1.00), (0.62, 0.75, 0.90), 0.0, 1.78, "cucina"),
    Modello("cantinetta", "Cantinetta vini", "Cucina", _Q.cantinetta, (0.28, 0.60, 0.70), (0.45, 0.58, 0.70), 0.0, 1.20, "cucina"),
    Modello("cappa_isola", "Cappa a isola", "Cucina", _Q.cappa_isola, (0.60, 0.90, 1.20), (0.45, 0.60, 0.70), 1.60, 2.70, "cucina", parete=False),
    Modello("letto_castello", "Letto a castello", "Arredi", _Q.letto_castello, (0.80, 0.98, 1.40), (1.80, 2.08, 2.20), 0.0, 1.65, "casa"),
    Modello("culla", "Culla", "Arredi", _Q.culla, (0.50, 0.68, 0.85), (0.90, 1.28, 1.50), 0.0, 0.95, "casa", parete=False),
    Modello("pouf", "Pouf", "Arredi", _Q.pouf, (0.35, 0.60, 1.20), (0.35, 0.50, 1.00), 0.0, 0.42, "casa", parete=False),
    Modello("tavolino", "Tavolino", "Arredi", _Q.tavolino, (0.40, 1.00, 1.60), (0.35, 0.60, 1.00), 0.0, 0.42, "casa", parete=False),
    Modello("panca", "Panca", "Arredi", _Q.panca, (0.60, 1.20, 2.40), (0.25, 0.36, 0.50), 0.0, 0.46, "casa", parete=False),
    Modello("poltrona_ufficio", "Sedia da ufficio", "Arredi", _Q.poltrona_ufficio, (0.55, 0.66, 0.75), (0.55, 0.66, 0.75), 0.0, 1.10, "casa", parete=False),
    Modello("armadio_scorrevole", "Armadio scorrevole", "Arredi", _Q.armadio_scorrevole, (1.20, 2.40, 4.50), (0.55, 0.65, 0.75), 0.0, 2.35, "casa"),
    Modello("scarpiera", "Scarpiera", "Arredi", _Q.scarpiera, (0.45, 0.75, 1.40), (0.15, 0.22, 0.38), 0.0, 1.20, "casa"),
    Modello("scaffale", "Scaffale metallico", "Arredi", _Q.scaffale, (0.50, 0.90, 2.00), (0.25, 0.40, 0.70), 0.0, 1.80, "casa"),
    Modello("appendiabiti", "Appendiabiti", "Arredi", _Q.appendiabiti, (0.35, 0.50, 0.65), (0.35, 0.50, 0.65), 0.0, 1.78, "casa", parete=False),
    Modello("pianoforte", "Pianoforte verticale", "Arredi", _Q.pianoforte, (1.35, 1.48, 1.58), (0.48, 0.60, 0.70), 0.0, 1.15, "casa"),
    Modello("tappeto", "Tappeto", "Arredi", _Q.tappeto, (0.40, 1.60, 4.00), (0.40, 2.30, 4.00), 0.0, 0.010, "casa", parete=False),
    Modello("tenda", "Tenda", "Arredi", _Q.tenda, (0.50, 1.60, 4.00), (0.08, 0.14, 0.25), 0.0, 2.55, "casa"),
    Modello("pianta", "Pianta in vaso", "Arredi", _Q.pianta, (0.25, 0.70, 1.40), (0.25, 0.70, 1.40), 0.0, 1.35, "casa", parete=False),
    Modello("quadro", "Quadro", "Accessori", _Q.quadro, (0.15, 0.60, 2.00), (0.01, 0.025, 0.06), 1.25, 1.75, "casa"),
    Modello("lampada_terra", "Lampada da terra", "Illuminazione", _Q.lampada_terra, (0.25, 0.42, 0.60), (0.25, 0.42, 0.60), 0.0, 1.60, "casa", parete=False),
    Modello("lampadario", "Lampada a sospensione", "Illuminazione", _Q.lampadario, (0.15, 0.40, 0.90), (0.15, 0.40, 0.90), 1.70, 2.70, "casa", parete=False),
    Modello("plafoniera", "Plafoniera", "Illuminazione", _Q.plafoniera, (0.18, 0.36, 0.70), (0.18, 0.36, 0.70), 2.60, 2.70, "casa", parete=False),
    Modello("faretto", "Faretto a incasso", "Illuminazione", _Q.faretto, (0.05, 0.085, 0.16), (0.05, 0.085, 0.16), 2.66, 2.70, "casa", parete=False),
    Modello("applique", "Applique", "Illuminazione", _Q.applique, (0.08, 0.14, 0.40), (0.08, 0.14, 0.25), 1.60, 1.85, "casa"),
    Modello("camino", "Camino", "Riscaldamento", _Q.camino, (0.90, 1.30, 2.00), (0.25, 0.45, 0.90), 0.0, 2.70, "casa"),
    Modello("stufa_pellet", "Stufa a pellet", "Riscaldamento", _Q.stufa_pellet, (0.40, 0.50, 0.65), (0.40, 0.55, 0.70), 0.0, 1.05, "casa"),
    Modello("scala", "Rampa di scale", "Edificio", _Q.scala, (0.60, 0.90, 2.00), (0.50, 3.00, 6.00), 0.0, 2.80, "casa"),
    Modello("ringhiera", "Ringhiera", "Edificio", _Q.ringhiera, (0.40, 2.00, 6.00), (0.03, 0.05, 0.12), 0.0, 1.00, "casa", parete=False),
    Modello("pilastro", "Pilastro o cassonetto", "Edificio", _Q.pilastro, (0.08, 0.30, 1.50), (0.05, 0.30, 1.50), 0.0, 2.70, "casa"),
    Modello("colonna_tonda", "Colonna tonda", "Edificio", _Q.colonna_tonda, (0.10, 0.30, 0.90), (0.10, 0.30, 0.90), 0.0, 2.70, "casa", parete=False),
    Modello("gradino", "Gradino o pedana", "Edificio", _Q.gradino, (0.30, 0.90, 6.00), (0.15, 0.30, 6.00), 0.0, 0.17, "casa"),
    Modello("presa", "Presa o interruttore", "Impianti", _Q.presa, (0.07, 0.12, 0.30), (0.004, 0.009, 0.02), 0.26, 0.34, "casa"),
    Modello("citofono", "Videocitofono", "Impianti", _Q.citofono, (0.08, 0.13, 0.30), (0.015, 0.025, 0.07), 1.35, 1.55, "casa"),
    Modello("porta_vetro", "Porta con vetro", "Porte e finestre", _T.porta_vetro, (0.55, 0.80, 1.20), (0.0, 0.08, 0.60), 0.0, 2.10, "serramenti", serie_l=(0.60, 0.70, 0.75, 0.80, 0.90), serie_h=(2.10,), opzioni=_MANO),
    Modello("porta_doppia", "Porta a due ante", "Porte e finestre", _T.porta_doppia, (0.90, 1.20, 2.20), (0.0, 0.08, 0.60), 0.0, 2.10, "serramenti", serie_h=(2.10,)),
    Modello("porta_libro", "Porta a libro", "Porte e finestre", _T.porta_libro, (0.50, 0.80, 1.20), (0.0, 0.05, 0.60), 0.0, 2.10, "serramenti", serie_l=(0.60, 0.70, 0.80, 0.90), serie_h=(2.10,)),
    Modello("porta_esterna", "Porta scorrevole esterna", "Porte e finestre", _T.porta_esterna, (0.55, 0.85, 1.40), (0.0, 0.05, 0.60), 0.0, 2.10, "serramenti", opzioni=_MANO),
    Modello("porta_blindata", "Portoncino d'ingresso", "Porte e finestre", _T.porta_blindata, (0.75, 0.90, 1.20), (0.0, 0.08, 0.60), 0.0, 2.10, "serramenti", serie_l=(0.80, 0.90, 1.00), serie_h=(2.10,), opzioni=_MANO),
    Modello("portafinestra", "Portafinestra", "Porte e finestre", _T.portafinestra, (0.60, 1.20, 3.50), (0.0, 0.15, 0.60), 0.0, 2.20, "serramenti", opzioni={"ante": (0, 1, 2, 3)}),
    Modello("finestra_scorrevole", "Finestra scorrevole", "Porte e finestre", _T.finestra_scorrevole, (0.90, 1.80, 4.00), (0.0, 0.12, 0.60), 0.95, 2.20, "serramenti"),
    Modello("finestra_fissa", "Vetrata fissa", "Porte e finestre", _T.finestra_fissa, (0.20, 1.00, 4.00), (0.0, 0.15, 0.60), 0.95, 2.20, "serramenti"),
    Modello("vetromattone", "Vetromattone", "Porte e finestre", _T.vetromattone, (0.18, 1.00, 4.00), (0.0, 0.02, 0.30), 0.95, 2.20, "serramenti"),
]  # fmt: skip
MODELLI: dict[str, Modello] = {m.id: m for m in _ELENCO}


def aggiungi(m: Modello) -> None:
    """Mette un modello nel catalogo (o lo sostituisce, se l'id c'è già)."""
    MODELLI[m.id] = m
    _geometria.cache_clear()


def togli(nome: str) -> None:
    if nome in MODELLI and MODELLI[nome].file:
        del MODELLI[nome]
        _geometria.cache_clear()


def modello(nome: str) -> Modello:
    """Modello per id; se un file dell'utente è stato tolto si ripiega sul volume semplice."""
    return MODELLI.get(nome, MODELLI["ingombro"])


@lru_cache(maxsize=256)
def _geometria(nome, l, p, z0, z1, opzioni, qualita) -> tuple[Pezzo, ...]:
    m = modello(nome)
    opz = dict(opzioni)
    sagoma = opz.pop("sagoma", None)
    with finezza(qualita):
        pezzi = m.crea(l, p, z0, z1, **opz)
    return tuple(pezzi if sagoma is None else sagomato(pezzi, sagoma))


def crea(nome: str, l, p, z0, z1, opzioni: dict, qualita=1.0) -> tuple[Pezzo, ...]:
    """Come geometria, ma senza arrotondare né ricordare: serve mentre si regola una forma."""
    m = modello(nome)
    with finezza(qualita):
        return tuple(m.crea(l, p, z0, z1, **{k: v for k, v in opzioni.items() if k in m.opzioni or k in m.forma or k == "tubi"}))


def geometria(nome: str, l, p, z0, z1, opzioni: dict | None = None, qualita=1.0) -> tuple[Pezzo, ...]:
    """Pezzi del modello alle misure date, nel suo riferimento (vedi forme)."""
    m = modello(nome)
    buone = {k: v for k, v in (opzioni or {}).items() if k in m.opzioni or k == "muro" and m.ambiente == "serramenti"}
    if m.sagoma and len((opzioni or {}).get("sagoma") or ()) == SAGOMA:
        buone["sagoma"] = tuple(round(float(np.clip(v, -0.5, 0.5)), 4) for v in opzioni["sagoma"])
    if nome == "termoarredo" and (opzioni or {}).get("tubi"):
        buone["tubi"] = tuple(round(float(v), 4) for v in opzioni["tubi"])
    for k, v in (opzioni or {}).items():
        if k in m.forma:
            buone[k] = round(float(np.clip(v, m.forma[k][0], m.forma[k][2])), 4)
    return _geometria(m.id, round(l, 4), round(p, 4), round(z0, 4), round(z1, 4), tuple(sorted(buone.items())), qualita)


def materiale(m: Modello, parte: str, finiture: dict | None = None) -> str:
    return (finiture or {}).get(parte) or m.finiture.get(parte) or PARTI.get(parte, "argilla")


def ingombro_di(pezzi) -> tuple[np.ndarray, np.ndarray]:
    v = np.vstack([p.v for p in pezzi])
    return v.min(0), v.max(0)
