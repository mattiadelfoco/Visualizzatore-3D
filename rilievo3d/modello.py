"""Strutture dati condivise da tutto il programma. Unità interne: metri."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


class ErroreRilievo(Exception):
    """Errore con un messaggio destinato direttamente all'utente."""


@dataclass
class Scansione:
    """Punti ripresi da una singola posizione dello scanner."""

    nome: str
    punti: np.ndarray  # (N, 3)
    origine: np.ndarray | None = None  # posizione dello scanner; None = sconosciuta
    colori: np.ndarray | None = None  # (N, 3) uint8
    scartati: np.ndarray | None = None  # ritorni isolati: riflessi, ma anche vetri
    rumore: float = 0.0  # scarto tipico del singolo punto, misurato sulla nuvola originale
    grezzi: np.ndarray | None = None  # (N, 3) float32: ogni ritorno com'è uscito dallo scanner, se `punti` è stato ripulito

    def trasformata(self, m: np.ndarray) -> "Scansione":
        """Applica una matrice 4x4."""
        r, t = m[:3, :3], m[:3, 3]
        o = None if self.origine is None else r @ self.origine + t
        dubbi = None if self.scartati is None else self.scartati @ r.T + t
        grezzi = None if self.grezzi is None else self.grezzi @ r.T.astype(np.float32) + t.astype(np.float32)
        return Scansione(self.nome, self.punti @ r.T + t, o, self.colori, dubbi, self.rumore, grezzi)


@dataclass
class Apertura:
    codice: str
    tipo: str  # porta | finestra | nicchia | specchio
    u0: float  # distanza dallo spigolo iniziale della parete
    u1: float
    z0: float
    z1: float
    profondita: float | None  # rientro oltre il filo parete; per gli specchi è la sporgenza
    parziale: bool = False  # in parte coperta da un oggetto

    @property
    def larghezza(self) -> float:
        return self.u1 - self.u0

    @property
    def altezza(self) -> float:
        return self.z1 - self.z0


@dataclass
class Parete:
    codice: str
    a: tuple[float, float]
    b: tuple[float, float]  # percorrendo a -> b l'interno è a sinistra
    copertura: float  # quota di lunghezza realmente vista dallo scanner
    aperture: list[Apertura] = field(default_factory=list)
    gradino: tuple[float, float] | None = None  # (quota, sporgenza) del rivestimento

    @property
    def lunghezza(self) -> float:
        return float(np.hypot(self.b[0] - self.a[0], self.b[1] - self.a[1]))

    @property
    def direzione(self) -> np.ndarray:
        d = np.subtract(self.b, self.a)
        return d / np.hypot(*d)

    @property
    def normale_interna(self) -> np.ndarray:
        d = self.direzione
        return np.array([-d[1], d[0]])


@dataclass
class Prisma:
    """Porzione di oggetto con pianta costante fra due quote."""

    contorno: list[tuple[float, float]]
    z0: float
    z1: float
    cerchio: tuple[float, float, float] | None = None  # cx, cy, raggio
    fori: list[list[tuple[float, float]]] = field(default_factory=list)


@dataclass
class Oggetto:
    codice: str
    nome: str
    centro: tuple[float, float]
    larghezza: float  # lato lungo la parete se addossato, altrimenti lato maggiore
    profondita: float  # l'altro lato; se addossato è la sporgenza dal muro
    z0: float
    z1: float
    rotazione: float  # gradi, del lato `larghezza` rispetto all'asse X
    parete: str | None  # codice della parete a cui è addossato
    altezza_piano: float | None  # quota del piano orizzontale principale
    area_pianta: float
    volume: float
    n_punti: int
    incerte: list[str] = field(default_factory=list)  # misure non viste per intero
    prismi: list[Prisma] = field(default_factory=list)
    escluso: bool = False
    asse: float | None = None  # posizione lungo la parete dell'asse di simmetria, se verificato
    campione: np.ndarray | None = field(default=None, repr=False, compare=False)  # punti misurati, non salvati

    @property
    def altezza(self) -> float:
        return self.z1 - self.z0

    @property
    def schematico(self) -> bool:
        """Disegnato da poche misure: vetri (il laser li attraversa) e travi (piane)."""
        return self.nome.startswith(("Lastra", "Trave"))


@dataclass
class Elemento:
    """Pezzo del catalogo messo al posto di ciò che è stato rilevato.

    Il punto (x, y) è la mezzeria del lato dietro, a filo parete; il modello sporge a sinistra
    della direzione indicata da `rotazione`.
    """

    codice: str
    modello: str  # id nel catalogo
    nome: str
    l: float
    p: float
    z0: float
    z1: float
    x: float
    y: float
    rotazione: float  # gradi
    parete: str | None = None
    opzioni: dict = field(default_factory=dict)
    finiture: dict = field(default_factory=dict)  # parte -> materiale scelto dall'utente
    origine: str | None = None  # codice dell'oggetto o dell'apertura rilevata; None = aggiunto a mano
    misurato: dict = field(default_factory=dict)  # misure rilevate, prima degli arrotondamenti
    nominali: list[str] = field(default_factory=list)  # misure portate al valore di commercio
    stimate: list[str] = field(default_factory=list)  # misure non viste dallo scanner
    escluso: bool = False
    incertezza: dict = field(default_factory=dict)  # misura -> scarto tipico atteso, metri (l'interfaccia ne mostra il doppio)

    @property
    def base(self) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Direzione della larghezza, direzione della sporgenza e punto di appoggio, in pianta."""
        a = np.radians(self.rotazione)
        d = np.array([np.cos(a), np.sin(a)])
        return d, np.array([-d[1], d[0]]), np.array([self.x, self.y])

    @property
    def centro(self) -> np.ndarray:
        _, n, o = self.base
        return o + n * self.p / 2

    def nel_mondo(self, q) -> np.ndarray:
        """Punti (N, 2) o (N, 3) dal riferimento del modello a quello della stanza."""
        q = np.asarray(q, float)
        d, n, o = self.base
        xy = o + q[:, :1] * d + q[:, 1:2] * n
        return xy if q.shape[1] == 2 else np.c_[xy, q[:, 2]]


@dataclass
class Rilievo:
    contorno: list[tuple[float, float]]
    altezza: float
    soffitto_rilevato: bool
    pareti: list[Parete]
    oggetti: list[Oggetto]
    stazioni: list[tuple[float, float, float]]
    area: float
    perimetro: float
    rumore: float  # scarto tipico dei punti dai piani delle pareti
    avvisi: list[str] = field(default_factory=list)
    allineamento: list[dict] = field(default_factory=list)
    elementi: list[Elemento] = field(default_factory=list)  # ciò che va nei disegni e nel 3D
    finiture: dict = field(default_factory=dict)  # pavimento, pareti, rivestimento
    taratura: float = 0.0  # errore di distanza dello scanner, stimato e già corretto

    @property
    def volume(self) -> float:
        return self.area * self.altezza

    def parete(self, codice: str | None) -> Parete | None:
        return next((w for w in self.pareti if w.codice == codice), None)

    @property
    def visibili(self) -> list[Elemento]:
        return [e for e in self.elementi if not e.escluso]
