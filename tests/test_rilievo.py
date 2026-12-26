"""Prove rapide: python -m pytest -q"""

import json
import time

import numpy as np
import pytest

from rilievo3d import catalogo
from rilievo3d import unitree_l2 as l2
from rilievo3d.modello import Elemento, ErroreRilievo, Parete, Rilievo, Scansione


def stanza(l=3.0, p=2.4, h=2.7) -> Rilievo:
    c = [(0, 0), (l, 0), (l, p), (0, p)]
    pareti = [Parete(f"P{i + 1}", c[i], c[(i + 1) % 4], 1.0) for i in range(4)]
    wc = catalogo.modello("wc_sospeso")
    el = [Elemento("E1", "wc_sospeso", wc.nome, 0.36, 0.54, 0.05, 0.42, 1.0, 0.0, 0.0, "P1"), Elemento("E2", "porta", "Porta", 0.8, 0.06, 0, 2.1, l, 1.0, 90.0, "P2")]
    return Rilievo(contorno=c, altezza=h, soffitto_rilevato=True, pareti=pareti, oggetti=[], stazioni=[(1.5, 1.2, 1.3)], area=l * p, perimetro=2 * (l + p), rumore=0.01, avvisi=[], allineamento=[], elementi=el)


@pytest.mark.parametrize("id", [m for m in catalogo.MODELLI if m != "vano"])
def test_modelli_nelle_misure_chieste(id):
    m = catalogo.modello(id)
    v = np.vstack([p.v for p in catalogo.geometria(id, m.l[1], m.p[1], m.z0, m.z1, {}, 0.5)])
    assert np.isfinite(v).all() and v[:, 2].max() <= m.z1 + 0.6
    assert np.ptp(v[:, 0]) > 0.3 * m.l[1]
    if id != "porta_esterna":  # il binario corre sulla parete oltre la porta
        assert np.ptp(v[:, 0]) <= m.l[1] + 0.25


def test_pacchetti_unitree():
    assert l2.PACCHETTO_PUNTI.itemsize == 1044 and l2.PACCHETTO_IMU.itemsize == 80
    dati, imu = l2.pacchetti_simulati(lambda d: np.full(len(d), 2.0), 0.2, [1.0, 0, 0])
    assert l2.valido(imu) and all(l2.valido(b) for b in dati) and not l2.valido(dati[0][:-1])
    q = l2.punti(np.frombuffer(b"".join(dati), l2.PACCHETTO_PUNTI))
    assert len(q) > 5000 and np.abs(np.linalg.norm(q, axis=1) - 2.0).max() < 0.05


def test_metro_laser_corregge_la_stanza():
    from rilievo3d.verifica import aggancia, misure_di_verifica

    r = stanza()
    m = misure_di_verifica(r)[:3]
    a = aggancia(r, {x.codice: x.valore * 1000 + 6 for x in m})
    dopo = {x.codice: x.valore for x in misure_di_verifica(a.rilievo)}
    assert all(abs(dopo[x.codice] - x.valore - 0.006) < 0.0015 for x in m)
    assert r.altezza == 2.7  # il rilievo di partenza non cambia


def test_pavimento_a_zero():
    from rilievo3d.assestamento import _a_terra

    rng = np.random.default_rng(0)
    p = np.c_[rng.uniform(-1, 1, (20000, 2)), rng.normal(0.007, 0.01, 20000)]
    p[:4000, 2] += 0.04  # un piatto doccia
    s = _a_terra([Scansione("a", p, np.array([0, 0, 1.4]))])[0]
    assert abs(np.median(s.punti[4000:, 2])) < 0.0015


def test_json_andata_e_ritorno(tmp_path):
    from rilievo3d.rilievo import carica_json, salva_json

    r = stanza()
    r.elementi[0].incertezza, r.elementi[0].opzioni = {"l": 0.002}, {"sagoma": [0.1] * 24, "coperchio": "chiuso"}
    salva_json(r, tmp_path / "r.json")
    q = carica_json(tmp_path / "r.json")
    assert q.elementi[0] == r.elementi[0] and q.pareti[0].codice == "P1" and json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))


def test_dwg_andata_e_ritorno(tmp_path):
    import ezdxf

    from rilievo3d.disegno import OpzioniDisegno, salva_dxf, tavola_2d
    from rilievo3d.dwg import converti, leggi
    from rilievo3d.modello3d import modello_3d
    from rilievo3d.rilievo import Esito

    e = Esito(stanza(), None, None)
    for nome, doc in (("2d", tavola_2d(e, OpzioniDisegno(quote_pianta=[1.1]))), ("3d", modello_3d(e, 0.12))):
        salva_dxf(doc, tmp_path / f"{nome}.dxf")
        try:
            converti(tmp_path / f"{nome}.dxf", tmp_path / f"{nome}.dwg")
        except ErroreRilievo as x:
            pytest.skip(str(x))
        leggi(tmp_path / f"{nome}.dwg", tmp_path / f"{nome}_r.dxf")
        a, b = (ezdxf.readfile(tmp_path / f) for f in (f"{nome}.dxf", f"{nome}_r.dxf"))
        quote = lambda d: sorted(round(q.get_measurement(), 3) for q in d.modelspace().query("DIMENSION"))
        assert quote(a) == quote(b) and len(a.modelspace()) == len(b.modelspace()) and not b.audit().errors
        if nome == "2d":
            assert {3000.0, 2400.0, 2700.0, 360.0} <= set(quote(a))


def test_importa_modello(tmp_path, monkeypatch):
    import trimesh

    from rilievo3d.catalogo import importa as imp

    monkeypatch.setattr(imp, "cartella", lambda: tmp_path)
    trimesh.creation.box((600, 400, 850)).export(tmp_path / "mobile.stl")
    m = imp.importa(tmp_path / "mobile.stl", "Mobile di prova", unita="mm")
    try:
        v = np.vstack([p.v for p in catalogo.geometria(m.id, m.l[1], m.p[1], 0, m.z1 - m.z0, {}, 1)])
        assert np.allclose(np.ptp(v, axis=0), [0.6, 0.4, 0.85], atol=1e-4)
    finally:
        imp.elimina(m.id)


@pytest.fixture
def cliente(tmp_path):
    from rilievo3d.rilievo import salva_json
    from rilievo3d.server import crea_app

    app = crea_app(tmp_path)
    p = app.archivio.crea("Bagno di prova")
    salva_json(stanza(), p.cartella / "rilievo.json")
    c = app.test_client()
    c.environ_base["HTTP_HOST"] = "127.0.0.1"
    return c, p


def test_interfaccia_solo_da_questo_computer(cliente):
    c, _ = cliente
    assert c.get("/", headers={"Host": "altro.example"}).status_code == 403
    assert c.post("/api/progetti", json={}).status_code == 403
    assert c.get("/web/../server.py").status_code == 404 and c.get("/api/progetti/..%2f..").status_code in (400, 404)


def test_interfaccia_correzioni(cliente):
    c, p = cliente
    ok = {"X-Rilievo": "1"}
    u = f"/api/progetti/{p.id}"
    assert c.patch(f"{u}/elementi/E1", json={"l": 380, "sinistra": 1500}, headers=ok).status_code == 200
    x = next(x for x in c.get(f"{u}/rilievo").json["elementi"] if x["codice"] == "E1")
    assert (x["l"], x["sinistra"], x["destra"]) == (380, 1500, 1120)
    assert c.patch(f"{u}/elementi/E1", json={"l": "abc"}, headers=ok).status_code == 400
    codice = c.post(f"{u}/elementi", json={"modello": "lavatrice", "parete": "P3"}, headers=ok).json["codice"]
    assert codice == "E3" and c.get(f"{u}/scena.json").status_code == 200 and len(c.get(f"{u}/scena.bin").data) > 10000
    c.post(f"{u}/annulla", json={}, headers=ok)
    c.post(f"{u}/annulla", json={}, headers=ok)
    r = c.get(f"{u}/rilievo").json
    assert len(r["elementi"]) == 2 and next(x for x in r["elementi"] if x["codice"] == "E1")["l"] == 360
    assert c.post(f"{u}/laser", json={"M1": 9999}, headers=ok).status_code == 400
    f = c.post(f"{u}/esporta", json={"che": ["csv", "glb"]}, headers=ok).json
    assert len(f) == 2 and c.get(f"{u}/disegni/{f[0]['file']}").status_code == 200
    assert c.get(f"{u}/viste/0.svg").data.startswith(b"<")


def test_scanner_simulato_in_rete():
    from rilievo3d.bagni import genera_bagno

    b = genera_bagno(3)
    porta = 16201
    lidar, finto = l2.Lidar(porta), l2.ScannerSimulato(b, porta)
    lidar.apri()
    finto.avvia()
    try:
        fine = time.time() + 20
        while not lidar.stato().collegato and time.time() < fine:
            time.sleep(0.2)
        s = lidar.riprendi(1.5, "prova")
        assert len(s.punti) > 20_000
        assert np.linalg.norm(s.punti, axis=1).max() < 8
    finally:
        finto.ferma()
        lidar.chiudi()


def test_un_rettangolo_smussato_non_diventa_un_cerchio():
    from rilievo3d.proiezione import compatta

    l, p, s = 1.94, 0.279, 0.0006
    q = [(s, 0), (l - s, 0), (l - s / 3, s / 3), (l, s), (l, p - s), (l - s / 3, p - s / 3), (l - s, p), (s, p), (s / 3, p - s / 3), (0, p - s), (0, s), (s / 3, s / 3)]
    c = compatta(np.array(q), chiusa=True)
    v = np.array(c.vertici)
    assert v[:, 0].min() > -0.01 and v[:, 0].max() < l + 0.01 and v[:, 1].min() > -0.01 and v[:, 1].max() < p + 0.01
    lunghi = np.hypot(*np.diff(np.vstack([v, v[:1]])[:, :2], axis=0).T) > 0.1
    assert lunghi.sum() == 4 and np.abs(v[lunghi, 2]).max() < 1e-9
    a = np.linspace(0, 2 * np.pi, 32, endpoint=False)
    assert len(compatta(np.c_[0.2 * np.cos(a), 0.2 * np.sin(a)], chiusa=True).vertici) == 2


def test_angolo_visto_male_torna_netto_e_lo_smusso_vero_resta():
    from rilievo3d.stanza import _spigoli_netti

    stanza = np.array([[0.305, 0.0], [2.4, 0.0], [2.4, 2.34], [0.0, 2.34], [0.0, 0.315], [0.055, 0.299], [0.305, 0.299]])
    c = _spigoli_netti(stanza)
    assert len(c) == 6 and np.hypot(*(c - [0.0, 0.299]).T).min() < 1e-9
    smusso = np.array([[0.0, 0.0], [2.0, 0.0], [2.0, 1.92], [1.92, 2.0], [0.0, 2.0]])
    assert len(_spigoli_netti(smusso)) == 5


def test_mobile_sospeso_e_lavatrice_che_si_toccano_sono_due_oggetti():
    from rilievo3d.modello import Parete
    from rilievo3d.oggetti import _separa_per_fondo

    muro = Parete("P1", (0.0, 0.0), (3.0, 0.0), 1.0)
    caso = np.random.default_rng(0)

    def scatola(u0, u1, z0, z1, p, n=4000):
        fronte = np.c_[caso.uniform(u0, u1, n), np.full(n, p), caso.uniform(z0, z1, n)]
        sopra = np.c_[caso.uniform(u0, u1, n), caso.uniform(0.02, p, n), np.full(n, z1)]
        return np.vstack([fronte, sopra]) + caso.normal(0, 0.008, (2 * n, 3))

    lavatrice, mobile = scatola(0.3, 0.9, 0.0, 0.85, 0.58), scatola(0.9, 1.8, 0.35, 0.86, 0.5)
    class Raggi:
        def __init__(self, vuoto):
            self.quota_vuota = lambda punti: vuoto

    parti = _separa_per_fondo(np.vstack([lavatrice, mobile]), [muro], Raggi(0.8))
    assert len(parti) == 2 and abs(np.percentile(parti[0][:, 0], 99.5) - 0.9) < 0.06
    assert len(_separa_per_fondo(np.vstack([lavatrice, mobile]), [muro], Raggi(0.0))) == 1  # la parte bassa è solo coperta
    assert len(_separa_per_fondo(scatola(0.3, 1.9, 0.0, 0.86, 0.58), [muro], Raggi(0.8))) == 1
    assert len(_separa_per_fondo(scatola(0.3, 1.9, 0.30, 0.86, 0.58), [muro], Raggi(0.8))) == 1


def test_gradino_di_pochi_millimetri_non_spezza_il_muro():
    from rilievo3d.stanza import _senza_gradini

    c = np.array([[1.42, 1.795], [-1.463, 1.795], [-1.463, -1.493], [-1.46, -1.493], [-1.46, -1.748], [1.42, -1.748]])
    for k in range(6):  # qualunque sia il vertice da cui si parte
        r = _senza_gradini(np.roll(c, k, 0))
        assert len(r) == 4
        assert abs(np.ptp(r[:, 0]) - 2.883) < 1e-6 and abs(np.ptp(r[:, 1]) - 3.543) < 1e-6


def test_retta_fra_due_piani_vicini_segue_le_superfici():
    from rilievo3d.stanza import _non_di_traverso

    rng = np.random.default_rng(0)
    x = np.r_[rng.uniform(-1, 0, 900), rng.uniform(0, 1, 400)]
    q = np.c_[x, np.where(x < 0, 0.0, 0.05) + rng.normal(0, 0.003, len(x))]
    n0 = np.array([-0.045, 1.0]) / np.hypot(0.045, 1.0)
    n, d = _non_di_traverso(n0, 0.025, q, np.tile([0.0, 1.0], (len(q), 1)), 0.03)
    assert abs(n[0]) < 0.01 and abs(d) < 0.005


def test_riprese_unite_attorno_al_perno():
    """Le riprese girate sullo stesso treppiede finiscono dove dice il perno, non dove scivolerebbero."""
    from rilievo3d.bagni import genera_bagno
    from rilievo3d.collaudo import scansiona_bagno
    from rilievo3d.registrazione import unisci

    b = genera_bagno(3)
    scansioni, opz, _ = scansiona_bagno(b, "unitree-l2", 3)
    for s in scansioni:
        s.punti = s.punti[::4]
    fatte, note = unisci(scansioni, opz.modo, opz.rotazioni)
    o = np.array([s.origine[:2] for s in fatte])
    assert abs(np.hypot(*(o[0] - o[2])) - 0.06) < 0.006 and abs(np.hypot(*(o[1] - o[3])) - 0.06) < 0.006
    assert not any(n["spostata"] for n in note)


def test_numero_di_catini_scelto_e_non_imposto():
    from rilievo3d import catalogo

    m = catalogo.modello("mobile_lavabo")
    quanti = [len(catalogo.geometria("mobile_lavabo", 1.2, 0.5, 0.32, 0.86, {"vasche": v}, 0.4)) for v in ("una", "due")]
    assert "vasche" in m.opzioni and quanti[0] < quanti[1]


def test_scaldasalviette_vicino_all_angolo_si_ferma_ai_montanti():
    from rilievo3d.raggi import _montanti

    rng = np.random.default_rng(0)
    x = Elemento("E1", "termoarredo", "Termoarredo", 0.62, 0.1, 0.4, 2.0, 0.0, 0.0, 0.0)
    a, z = rng.uniform(-0.41, 0.41, 20000), rng.uniform(0.4, 2.0, 20000)
    lato = np.minimum(np.abs(a + 0.31), np.abs(a - 0.19)) < 0.016  # veri montanti a -0.31 e +0.19, non al muro a +0.31
    tubo = (a > -0.31) & (a < 0.19) & (z % 0.06 < 0.024)
    voto = np.where(lato | tubo, 2.0, -2.0) + rng.normal(0, 1.0, len(a))
    capi = _montanti(x, a, z, voto)
    assert abs(capi[0] + 0.31) < 0.025 and abs(capi[1] - 0.19) < 0.025
    assert _montanti(x, a, z, np.full(len(a), -2.0)) is None


def test_comando_di_partenza_uguale_a_quello_del_costruttore():
    # Byte catturati da unilidar_sdk2: startLidarRotation e stopLidarRotation. I 6 byte dopo il controllo non hanno significato.
    for valore, visto in ((0, "55aa050a6400000020000000020000000000000014d80727"), (1, "55aa050a6400000020000000020000000100000071bfbb9f")):
        b = l2.comando(l2.RIPOSO, valore)
        assert len(b) == 32 and b[:24].hex() == visto and b[-2:].hex() == "00ff" and l2.valido(b)


def test_il_programma_avvia_e_ferma_lo_scanner():
    """Uno scanner a riposo trasmette solo dopo il comando di partenza e si ferma quando lo si scollega."""
    import socket
    import threading

    presa = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    presa.bind(("127.0.0.1", 0))
    presa.settimeout(0.02)
    dati, _ = l2.pacchetti_simulati(lambda d: np.full(len(d), 2.0), 0.2, [1.0, 0, 0])
    visti, vivo, gira = [], [True], [False]

    def scanner():
        k, verso = 0, None
        while vivo[0]:
            try:
                b, verso = presa.recvfrom(100)
                visti.append(b)
                gira[0] = b[16:20] == b"\0\0\0\0"
            except socket.timeout:
                pass
            if gira[0]:
                presa.sendto(dati[k % len(dati)], verso)
                k += 1

    filo = threading.Thread(target=scanner, daemon=True)
    filo.start()
    lidar = l2.Lidar(16399, sensore=presa.getsockname())
    lidar.apri()
    try:
        fine = time.monotonic() + 5
        while not lidar.stato().collegato and time.monotonic() < fine:
            time.sleep(0.05)
        assert lidar.stato().collegato and visti[0] == l2.comando(l2.RIPOSO, 0)
    finally:
        lidar.chiudi()
        time.sleep(0.2)
        vivo[0] = False
        filo.join(1)
        presa.close()
    assert visti[-1] == l2.comando(l2.RIPOSO, 1) and not gira[0]


def test_finestra_propria_senza_accesso_alla_rete(tmp_path):
    from rilievo3d.finestra import comando

    c = comando("msedge.exe", "http://127.0.0.1:8350", tmp_path)
    assert "--app=http://127.0.0.1:8350" in c and any(x.startswith("--proxy-server=http://127.0.0.1:") for x in c)


def test_punti_ripetuti_contano_una_volta():
    from rilievo3d.rilievo import _senza_doppioni

    p = np.random.default_rng(0).normal(0, 1, (5000, 3))
    s = _senza_doppioni(Scansione("x", np.vstack([p, p, p]), np.zeros(3)))
    assert len(s.punti) == 5000 and np.array_equal(s.punti, p)
    uguale = Scansione("x", p, np.zeros(3))
    assert _senza_doppioni(uguale) is uguale


def test_scanner_simulato_trasmette_dati_sempre_nuovi():
    from rilievo3d.bagni import genera_bagno

    finto = l2.ScannerSimulato(genera_bagno(101))
    a, b = (l2.punti(np.frombuffer(b"".join(finto._riprende(0, 0.5, k)[0]), l2.PACCHETTO_PUNTI)) for k in (0, 1))
    insieme = np.vstack([a, b])
    assert len(np.unique(insieme, axis=0)) > 0.99 * len(insieme)


def test_presa_giusta_per_lo_scanner():
    from rilievo3d import rete

    def presa(i, cavo=True, attiva=True, internet=False, indirizzi=()):
        return dict(indice=i, nome=str(i), cavo=cavo, attiva=attiva, internet=internet, indirizzi=list(indirizzi))

    wifi, casa = presa(3, cavo=False, internet=True, indirizzi=["192.168.1.40"]), presa(5, internet=True, indirizzi=["10.0.0.7"])
    sola = presa(9, indirizzi=["169.254.8.1"])
    assert rete.situazione([wifi, presa(9, attiva=False)]) == ("staccata", None)
    assert rete.situazione([wifi, casa]) == ("staccata", None)  # il cavo del router non è quello dello scanner
    assert rete.situazione([wifi, casa, sola]) == ("da_impostare", sola)
    assert rete.situazione([wifi, presa(9, indirizzi=["192.168.1.2"])])[0] == "pronta"
    assert rete.situazione([presa(3, cavo=False, indirizzi=["192.168.1.2"]), sola])[0] == "occupata"
    # Con il Wi-Fi sugli stessi numeri si aggiunge solo l'indirizzo dello scanner: Internet continua a funzionare.
    stretti, larghi = rete.comandi(sola, [wifi, sola]), rete.comandi(sola, [casa, sola])
    assert "mask=255.255.255.255" in stretti[1] and "prefix=192.168.1.62/32" in stretti[2]
    assert "mask=255.255.255.0" in larghi[1] and len(larghi) == 2
    # Con `store` la convivenza varrebbe solo dal riavvio e la presa perderebbe l'indirizzo automatico.
    assert not any("store" in x for c in larghi for x in c)
    assert rete.comandi(sola, [casa, sola], convive=False)[1][-1] == "store=active"


def test_chiusa_la_finestra_si_chiude_il_programma(tmp_path):
    from rilievo3d.server import _guardiano, crea_app

    app, spento = crea_app(tmp_path), []
    servizio = type("S", (), {"shutdown": lambda self: spento.append(1)})()
    filo = __import__("threading").Thread(target=_guardiano, args=(servizio, app, 0.02, 10_000), daemon=True)
    c = app.test_client()
    c.get("/api/vivo")
    filo.start()
    c.get("/api/vivo?chiudo", headers={"X-Rilievo": "1"})
    c.get("/api/progetti")  # era solo un ricaricamento della pagina
    time.sleep(0.3)
    assert not spento
    app.archivio.al_lavoro = lambda: True
    c.get("/api/vivo?chiudo", headers={"X-Rilievo": "1"})
    time.sleep(0.3)
    assert not spento  # prima si finisce il lavoro
    app.archivio.al_lavoro = lambda: False
    filo.join(2)
    assert spento


def test_si_parla_dalla_presa_dello_scanner(monkeypatch):
    """L'indirizzo compare dopo l'avvio, quando si attacca il cavo, e sparisce se lo si stacca: l'ascolto deve seguirlo."""
    from rilievo3d import unitree_l2 as l2

    monkeypatch.setattr(l2, "IP_COMPUTER", "127.0.0.2")
    cavo = [False]
    monkeypatch.setattr(l2, "_ha_indirizzo", lambda: cavo[0])
    lidar = l2.Lidar(porta=6399, sensore=("127.0.0.1", 6398))
    lidar.apri()
    try:
        for attaccato, voluto in ((False, "0.0.0.0"), (True, "127.0.0.2"), (False, "0.0.0.0"), (True, "127.0.0.2")):
            cavo[0] = attaccato
            fine = time.time() + 4
            while lidar._da != voluto and time.time() < fine:
                time.sleep(0.05)
            assert lidar._da == voluto and lidar._presa.getsockname() == (voluto, 6399)
    finally:
        lidar.chiudi()
