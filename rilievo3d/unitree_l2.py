"""Collegamento diretto allo scanner Unitree L2 con il cavo di rete.

Il sensore trasmette pacchetti UDP (300 distanze ciascuno) all'indirizzo del computer. Il programma gli dà
il comando di partenza e, alla fine, quello di riposo; i pacchetti vengono ascoltati, controllati e trasformati in punti con la geometria del costruttore
(unilidar_sdk2, licenza BSD-3). Non serve installare nulla nel sensore, che non contiene un computer.

L2 vede mezza sfera: per una stanza intera si monta coricato sul treppiede e si fanno quattro
riprese ruotandolo di 90 gradi. L'accelerometro interno dice dov'è l'alto.
"""

from __future__ import annotations

import socket
import struct
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

import numpy as np

from .modello import ErroreRilievo, Scansione

IP_COMPUTER, PORTA_COMPUTER = "192.168.1.2", 6201
IP_SENSORE, PORTA_SENSORE = "192.168.1.62", 6101
TESTA, CODA = b"\x55\xaa\x05\x0a", b"\x00\xff"
COMANDO, PUNTI, IMU = 100, 102, 104
RIPOSO = 2  # comando del costruttore: valore 0 parte, valore 1 si ferma
N = 300

_TESTATA = np.dtype([("testa", "4u1"), ("tipo", "<u4"), ("lunghezza", "<u4")])
_CODA = np.dtype([("crc", "<u4"), ("verifica", "<u4"), ("riserva", "2u1"), ("coda", "2u1")])
_INFO = [("seq", "<u4"), ("dimensione", "<u4"), ("sec", "<u4"), ("nsec", "<u4")]
PACCHETTO_PUNTI = np.dtype([
    ("t", _TESTATA), *_INFO,
    ("giri_sistema", "<u4"), ("giri_specchio", "<u4"), ("sporco", "<f4"), ("stato", "<f4", 6),
    ("a_asse", "<f4"), ("b_asse", "<f4"), ("theta_bias", "<f4"), ("alpha_bias", "<f4"), ("beta", "<f4"), ("xi", "<f4"), ("range_bias", "<f4"), ("range_scale", "<f4"),
    ("theta0", "<f4"), ("theta_passo", "<f4"), ("periodo", "<f4"), ("range_min", "<f4"), ("range_max", "<f4"), ("alpha0", "<f4"), ("alpha_passo", "<f4"), ("tempo_passo", "<f4"),
    ("quanti", "<u4"), ("r", "<u2", N), ("intensita", "u1", N), ("c", _CODA),
])  # fmt: skip
PACCHETTO_IMU = np.dtype([("t", _TESTATA), *_INFO, ("quaternione", "<f4", 4), ("giro", "<f4", 3), ("accelerazione", "<f4", 3), ("c", _CODA)])


def valido(b: bytes) -> bool:
    """Testata, lunghezza e coda a posto. L'integrità dei dati la controlla già la rete (checksum UDP)."""
    return len(b) >= 24 and b[:4] == TESTA and b[-2:] == CODA and struct.unpack_from("<I", b, 8)[0] == len(b)


def direzioni(p):
    """Per ogni punto dei pacchetti: direzione del raggio e suo punto di partenza, nel riferimento del sensore."""
    j = np.arange(N)
    alpha = p["alpha0"][:, None] + p["alpha_bias"][:, None] + j * p["alpha_passo"][:, None]
    theta = p["theta0"][:, None] + p["theta_bias"][:, None] + j * p["theta_passo"][:, None]
    sb, cb, sx, cx = (f(p[k]).astype(float)[:, None] for k in ("beta", "xi") for f in (np.sin, np.cos))
    sa, ca, st, ct = np.sin(alpha), np.cos(alpha), np.sin(theta), np.cos(theta)
    a, b, c = -cb * sx + sb * cx * sa, ca * cx, sb * sx + cb * cx * sa
    d = np.stack([ct * a - st * b, st * a + ct * b, c], -1)
    o = np.stack([ct * p["b_asse"][:, None], st * p["b_asse"][:, None], np.broadcast_to(p["a_asse"][:, None], ct.shape)], -1)
    return o, d


def punti(p) -> np.ndarray:
    """Punti (N, 3) in metri di un gruppo di pacchetti."""
    p = np.atleast_1d(p)
    r = p["range_scale"][:, None].astype(float) * (p["r"].astype(float) + p["range_bias"][:, None])
    ok = (p["r"] >= 1) & (np.arange(N) < p["quanti"][:, None]) & (r >= p["range_min"][:, None]) & (r <= p["range_max"][:, None])
    o, d = direzioni(p)
    return (o + d * r[..., None])[ok]


def comando(tipo: int, valore: int) -> bytes:
    """Pacchetto di comando, uguale byte per byte a quello di unilidar_sdk2 (il controllo copre solo i dati)."""
    dati = struct.pack("<II", tipo, valore)
    return TESTA + struct.pack("<II", COMANDO, 32) + dati + struct.pack("<II", zlib.crc32(dati), 0) + b"\x00\x00" + CODA


def _ha_indirizzo() -> bool:
    """Vero se una scheda di rete di questo computer ha l'indirizzo a cui trasmette lo scanner."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.bind((IP_COMPUTER, 0))
            return True
        except OSError:
            return False


@dataclass
class Stato:
    collegato: bool = False
    punti_al_secondo: int = 0
    inclinazione: float | None = None  # gradi fra l'asse del sensore e l'orizzontale; 0 = coricato bene
    fermo: bool = True
    sporco: float = 0.0
    messaggio: str = ""


@dataclass
class Lidar:
    """Ascolta il sensore in sottofondo; `riprendi` raccoglie i punti per il tempo richiesto."""

    porta: int = PORTA_COMPUTER
    sensore: tuple = (IP_SENSORE, PORTA_SENSORE)
    comanda: bool = True  # avviare e fermare il motore dello scanner
    _presa: socket.socket | None = None
    _vivo: bool = False
    _recenti: list = field(default_factory=list)  # (istante, punti ricevuti)
    _imu: list = field(default_factory=list)
    _raccolta: list | None = None
    _da: str = ""
    _ultimo: float = 0.0
    _sporco: float = 0.0
    _filo: threading.Thread | None = None
    scartati: int = 0

    def apri(self) -> None:
        if self._vivo:
            return
        try:
            self._presa = self._nuova_presa("0.0.0.0")
        except OSError as e:
            raise ErroreRilievo(f"La porta {self.porta} è già usata da un altro programma. Chiudi Unilidar 2 o altre finestre di Rilievo3D e riprova.") from e
        self._vivo = True
        self._filo = threading.Thread(target=self._ascolta, daemon=True)
        self._filo.start()

    def _nuova_presa(self, indirizzo: str) -> socket.socket:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8 << 20)
            s.settimeout(0.3)
            s.bind((indirizzo, self.porta))
        except OSError:
            s.close()
            raise
        self._da = indirizzo
        return s

    def _segui_cavo(self) -> None:
        """Appena la presa di rete ha l'indirizzo dello scanner si parla da quello; se si stacca il cavo si torna in ascolto ovunque."""
        voluto = IP_COMPUTER if _ha_indirizzo() else "0.0.0.0"
        if voluto != self._da:
            self._presa.close()
            try:
                self._presa = self._nuova_presa(voluto)
            except OSError:
                self._presa = self._nuova_presa("0.0.0.0")

    def _motore(self, acceso: bool) -> None:
        try:
            self._presa.sendto(comando(RIPOSO, 0 if acceso else 1), self.sensore)
        except OSError:  # cavo staccato o indirizzo mancante: lo dice `stato`
            pass

    def chiudi(self) -> None:
        if self.comanda and self._presa and self._ultimo:
            self._motore(False)
        self._vivo = False
        if self._filo:
            self._filo.join(1.0)
        if self._presa:
            self._presa.close()
        self._presa = self._filo = None

    def _ascolta(self) -> None:
        chiesto = 0.0
        while self._vivo:
            ora = time.monotonic()
            if self.comanda and ora - self._ultimo > 1.0 and ora - chiesto > 1.0:  # finché tace gli si chiede di partire
                try:
                    self._segui_cavo()
                except OSError:  # la porta è occupata per un attimo: si riprova al giro dopo
                    pass
                self._motore(True)
                chiesto = ora
            try:
                b, _ = self._presa.recvfrom(4096)
            except (TimeoutError, socket.timeout, ConnectionResetError):  # Windows segnala così che dall'altra parte non c'è ancora nessuno
                continue
            except OSError:
                if not self._vivo:
                    break
                time.sleep(0.3)
                continue
            if not valido(b):
                self.scartati += 1
                continue
            tipo, ora = struct.unpack_from("<I", b, 4)[0], time.monotonic()
            if tipo == PUNTI and len(b) == PACCHETTO_PUNTI.itemsize:
                self._ultimo = ora
                self._recenti.append(ora)
                if len(self._recenti) > 600:
                    del self._recenti[:300]
                if self._raccolta is not None:
                    self._raccolta.append(b)
            elif tipo == IMU and len(b) == PACCHETTO_IMU.itemsize:
                self._imu.append(np.frombuffer(b, PACCHETTO_IMU)[0]["accelerazione"].astype(float))
                if len(self._imu) > 400:
                    del self._imu[:200]

    def stato(self) -> Stato:
        ora = time.monotonic()
        if not self._vivo:
            return Stato(messaggio="Scanner non avviato.")
        if ora - self._ultimo > 1.5:
            if self.comanda and not _ha_indirizzo():
                return Stato(messaggio=f"Accendi l'L2 e collegalo con il cavo di rete. Se non parte, dai alla presa di rete del computer l'indirizzo {IP_COMPUTER}, maschera 255.255.255.0.")
            return Stato(messaggio="Ho chiesto allo scanner di partire, ma non arrivano dati. Controlla che l'alimentatore da 12 V sia acceso e il cavo di rete collegato, e che Unilidar 2 sia chiuso. L'avvio può richiedere qualche secondo.")
        s = Stato(True, sum(ora - t < 1 for t in list(self._recenti)) * N)
        a = np.array(self._imu[-100:])
        if len(a) >= 20:
            su = a.mean(0)
            s.inclinazione = float(np.degrees(np.arcsin(np.clip(abs(su[2]) / np.linalg.norm(su), 0, 1))))
            s.fermo = bool(a.std(0).max() < 0.25)
            if s.inclinazione > 20:
                s.messaggio = "Lo scanner non è coricato: la cupola deve guardare una parete, non il soffitto."
            elif not s.fermo:
                s.messaggio = "Lo scanner si sta muovendo: aspetta che sia fermo."
        return s

    def riprendi(self, secondi: float, nome: str, avanza=lambda quota, quanti: None, basta=lambda: False) -> Scansione:
        """Una ripresa da fermo, con l'asse z verso l'alto."""
        if not self.stato().collegato:
            raise ErroreRilievo(self.stato().messaggio)
        self._imu.clear()
        self._raccolta, inizio = [], time.monotonic()
        try:
            while (passati := time.monotonic() - inizio) < secondi and not basta():
                time.sleep(0.1)
                avanza(min(passati / secondi, 1.0), len(self._raccolta) * N)
                if time.monotonic() - self._ultimo > 3:
                    raise ErroreRilievo("Lo scanner ha smesso di trasmettere: controlla il cavo e rifai la ripresa.")
            presi = self._raccolta
        finally:
            self._raccolta = None
        if not presi:
            raise ErroreRilievo("Nessun punto ricevuto.")
        acc = np.array(self._imu)
        if len(acc) >= 20 and acc.std(0).max() > 0.6:
            raise ErroreRilievo("Il treppiede si è mosso durante la ripresa: rifalla senza toccarlo.")
        q = punti(np.frombuffer(b"".join(presi), PACCHETTO_PUNTI))
        return raddrizza(q, acc.mean(0) if len(acc) >= 20 else None, nome)


def raddrizza(q, accelerazione, nome) -> Scansione:
    """Dal riferimento del sensore coricato a uno con z in alto e x nella direzione in cui guarda la cupola."""
    su = np.array([1.0, 0, 0]) if accelerazione is None else np.asarray(accelerazione, float)
    su = su / np.linalg.norm(su)  # da fermo l'accelerometro misura la spinta che lo sostiene: punta in alto
    if abs(su[2]) > np.sin(np.radians(35)):
        raise ErroreRilievo("Lo scanner non è coricato: la cupola deve guardare una parete, non il soffitto o il pavimento.")
    x = np.array([0, 0, 1.0]) - su[2] * su
    x /= np.linalg.norm(x)
    m = np.array([x, np.cross(su, x), su])
    return Scansione(nome, q @ m.T, np.zeros(3))


# --- Scanner simulato: per provare il programma e per collaudarlo senza lo strumento -----------------------


def _impacchetta(p) -> list[bytes]:
    fuori = []
    for i in range(len(p)):
        b = bytearray(p[i].tobytes())
        struct.pack_into("<I", b, len(b) - 12, zlib.crc32(bytes(b[:-12])))
        fuori.append(bytes(b))
    return fuori


def _vuoto(tipo, dt, n):
    p = np.zeros(n, dt)
    p["t"]["testa"], p["t"]["tipo"], p["t"]["lunghezza"] = np.frombuffer(TESTA, "u1"), tipo, dt.itemsize
    p["c"]["coda"] = np.frombuffer(CODA, "u1")
    return p


def pacchetti_simulati(misura, secondi: float, su, seme=0) -> tuple[list[bytes], bytes]:
    """I pacchetti che manderebbe un L2: `misura(direzioni) -> distanze` nel riferimento del sensore, inf se manca."""
    n = int(secondi * 216)  # un giro dello specchio ogni pacchetto, 216 al secondo
    rng = np.random.default_rng(seme)
    p = _vuoto(PUNTI, PACCHETTO_PUNTI, n)
    k = np.arange(n)
    p["seq"], p["quanti"] = k, N
    p["range_scale"], p["range_max"], p["range_min"], p["periodo"] = 0.001, 50, 0.05, 1 / 216
    p["alpha0"], p["alpha_passo"] = 0.0, 2 * np.pi / N
    giro = 2 * np.pi * 5.553 / 216
    p["theta0"], p["theta_passo"] = (k * giro + rng.uniform(0, 6)) % (2 * np.pi), giro / N
    p["alpha_bias"] = (k * 0.61803 % 1) * 2 * np.pi / N
    o, d = direzioni(p)
    r = np.zeros((n, N))
    vede = d[..., 2] > 0.0  # mezza sfera
    r[vede] = misura(d[vede])
    p["r"] = np.where(np.isfinite(r) & (r > 0.05), np.round(r * 1000), 0).clip(0, 65535)
    i = _vuoto(IMU, PACCHETTO_IMU, 1)
    i["quaternione"], i["accelerazione"] = [1, 0, 0, 0], np.asarray(su, float) * 9.81
    return _impacchetta(p), _impacchetta(i)[0]


class ScannerSimulato:
    """Trasmette via rete, dentro questo computer, le riprese di una stanza virtuale."""

    def __init__(self, bagno, porta=PORTA_COMPUTER, rumore=0.010, errore=0.0, velocita=1.0, giro=20.0):
        self.bagno, self.porta, self.rumore, self.errore, self.velocita, self.giro = bagno, porta, rumore, errore, velocita, giro
        self.angolo, self._vivo, self._filo = 0, False, None

    def _riprende(self, angolo, secondi=6.0, blocco=0):
        a = np.radians(angolo + self.giro)
        asse = np.array([np.cos(a), np.sin(a), 0.0])
        # Sensore coricato: il suo z è l'asse, il suo x punta in alto.
        m = np.array([[0, 0, 1.0], np.cross(asse, [0, 0, 1.0]), asse])
        origine = np.array(self.bagno.scanner) + asse * 0.03

        def misura(d):
            return self.bagno.scena.distanze(origine, d @ m, self.rumore, self.errore, seme=angolo + 1000 * blocco)

        return pacchetti_simulati(misura, secondi, [1.0, 0, 0], angolo + 1000 * blocco)

    def avvia(self):
        self._vivo = True
        self._filo = threading.Thread(target=self._trasmetti, daemon=True)
        self._filo.start()

    def ruota(self, gradi=90):
        self.angolo = (self.angolo + gradi) % 360

    def ferma(self):
        self._vivo = False
        if self._filo:
            self._filo.join(3)

    def _trasmetti(self):
        """Dati sempre nuovi, come da uno strumento vero: il blocco seguente si calcola mentre si trasmette il precedente."""
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        with ThreadPoolExecutor(1) as aiuto:
            angolo, blocco, dati, imu, prossimo = None, 0, [], b"", None
            inizio, k, spediti = time.monotonic(), 0, 0
            while self._vivo:
                if self.angolo != angolo:
                    angolo, blocco = self.angolo, 0
                    dati, imu = self._riprende(angolo)
                    prossimo = aiuto.submit(self._riprende, angolo, 6.0, 1)
                    inizio, k, spediti = time.monotonic(), 0, 0
                elif k >= len(dati):
                    k = 0  # se il computer è lento e il blocco non è pronto si ripete: i punti doppi vengono scartati
                    if prossimo.done():
                        blocco += 1
                        dati, imu = prossimo.result()
                        prossimo = aiuto.submit(self._riprende, angolo, 6.0, blocco + 1)
                for b in dati[k : k + 8]:
                    s.sendto(b, ("127.0.0.1", self.porta))
                k += 8
                spediti += 8
                s.sendto(imu, ("127.0.0.1", self.porta))
                attesa = inizio + spediti / (216 * self.velocita) - time.monotonic()
                if attesa > 0:
                    time.sleep(attesa)
        s.close()
