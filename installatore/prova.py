"""Prova dell'installatore su un Windows vero (GitHub Actions). Uso: python installatore/prova.py <Rilievo3D-Installa.exe>

Installa in silenzio, apre il programma dal collegamento, fa un rilievo simulato fino al DWG, prepara la rete,
fa partire uno scanner finto all'indirizzo di quello vero, chiude la finestra e disinstalla.
"""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

CASA = Path(os.environ["ProgramFiles"]) / "Rilievo3D"
PY = CASA / "python" / "python.exe"
B = "http://127.0.0.1:8350"
SCANNER = r'''
import socket, numpy as np
from rilievo3d import unitree_l2 as l
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((l.IP_SENSORE, l.PORTA_SENSORE)); s.settimeout(0.004)
d, i = l.pacchetti_simulati(lambda x: np.full(len(x), 2.0), 0.5, [1.0, 0, 0]); k, gira = 0, False
while True:
    try:
        b, chi = s.recvfrom(100); gira = b == l.comando(l.RIPOSO, 0); print("comando", b[12:20].hex(), "da", chi, flush=True)
    except TimeoutError: pass
    if gira: s.sendto(d[k % len(d)], (l.IP_COMPUTER, l.PORTA_COMPUTER)); s.sendto(i, (l.IP_COMPUTER, l.PORTA_COMPUTER)); k += 1
'''


def chiama(dove, dati=None):
    r = urllib.request.Request(B + dove, None if dati is None else json.dumps(dati).encode(), {"Content-Type": "application/json", "X-Rilievo": "1"})
    try:
        return json.loads(urllib.request.urlopen(r, timeout=300).read() or b"null")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{dove}: {e.read().decode()}") from e


def ps(testo):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", testo], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=90)
    return (r.stdout + r.stderr).strip()


def aspetta(che, quanto, cosa):
    fine = time.time() + quanto
    while time.time() < fine:
        try:
            if v := che():
                return v
        except (OSError, SystemExit):
            pass
        time.sleep(0.5)
    raise SystemExit(f"NON RIUSCITO: {cosa}\n{registro()}")


def registro():
    f = Path(os.environ["LOCALAPPDATA"]) / "Rilievo3D" / "registro.txt"
    return f.read_text(encoding="utf-8", errors="replace")[-3000:] if f.exists() else "(nessun registro)"


def acceso():
    """Guarda solo se la porta è aperta: una richiesta vera varrebbe come una finestra ancora aperta."""
    try:
        socket.create_connection(("127.0.0.1", 8350), 2).close()
        return True
    except OSError:
        return False


def passo(n, testo):
    print(f"[{n}] {testo}", flush=True)


def scheda_finta():
    """Aggiunge la scheda di rete di prova che c'è in ogni Windows. Quella vera tiene collegata la macchina: non si tocca."""
    import ctypes
    from ctypes import wintypes as w

    class Guid(ctypes.Structure):
        _fields_ = [("a", w.DWORD), ("b", w.WORD), ("c", w.WORD), ("d", ctypes.c_ubyte * 8)]

    class Dati(ctypes.Structure):
        _fields_ = [("cbSize", w.DWORD), ("guid", Guid), ("istanza", w.DWORD), ("riservato", ctypes.c_void_p)]

    s, n = ctypes.WinDLL("setupapi", use_last_error=True), ctypes.WinDLL("newdev", use_last_error=True)
    s.SetupDiCreateDeviceInfoList.restype = w.HANDLE
    rete = Guid(0x4D36E972, 0xE325, 0x11CE, (ctypes.c_ubyte * 8)(0xBF, 0xC1, 0x08, 0x00, 0x2B, 0xE1, 0x03, 0x18))
    h, d, nome, riavvio = w.HANDLE(s.SetupDiCreateDeviceInfoList(ctypes.byref(rete), None)), Dati(cbSize=ctypes.sizeof(Dati)), ctypes.create_unicode_buffer("*MSLOOP\0"), w.BOOL()
    for bene in (
        lambda: s.SetupDiCreateDeviceInfoW(h, "Net", ctypes.byref(rete), None, None, 1, ctypes.byref(d)),
        lambda: s.SetupDiSetDeviceRegistryPropertyW(h, ctypes.byref(d), 1, nome, ctypes.sizeof(nome)),
        lambda: s.SetupDiCallClassInstaller(0x19, h, ctypes.byref(d)),
        lambda: n.UpdateDriverForPlugAndPlayDevicesW(None, "*MSLOOP", os.environ["WINDIR"] + r"\INF\netloop.inf", 0, ctypes.byref(riavvio)),
    ):
        if not bene():
            raise ctypes.WinError(ctypes.get_last_error())
    return aspetta(lambda: ps("(Get-NetAdapter | Where-Object { $_.InterfaceDescription -like '*KM-TEST*' }).ifIndex"), 40, "manca la scheda di prova")


def situazione(i):
    return ps(f"(Get-NetIPAddress -InterfaceIndex {i} -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object {{ $_.IPAddress + '/' + $_.PrefixLength }}) -join ' '; 'automatico: ' + (Get-NetIPInterface -InterfaceIndex {i} -AddressFamily IPv4).Dhcp").split("\n")


t = time.time()
try:
    subprocess.run([sys.argv[1], "/S"], check=True, timeout=240)
except subprocess.TimeoutExpired:
    raise SystemExit("NON RIUSCITO: installazione ferma\n" + ps("Get-CimInstance Win32_Process | Sort-Object CreationDate -Descending | Select-Object -First 14 Name,CommandLine | Format-List | Out-String -Width 400")) from None
assert PY.is_file() and (CASA / "Disinstalla.exe").is_file()
collegamento = Path(os.environ["PUBLIC"]) / "Desktop" / "Rilievo3D.lnk"
assert collegamento.is_file(), "manca l'icona sul desktop"
passo(1, f"installato in {time.time() - t:.0f} s; regola di rete: {'Rilievo3D' in ps('Get-NetFirewallRule -DisplayName *Rilievo3D* | Select -Expand DisplayName')}")

t = time.time()
os.startfile(collegamento)
aspetta(acceso, 90, "il programma non parte")
passo(2, f"programma acceso in {time.time() - t:.0f} s")
finestra = aspetta(lambda: ps("Get-Process | Where-Object { $_.MainWindowTitle -like '*Rilievo3D*' } | ForEach-Object { $_.ProcessName + ' | ' + $_.MainWindowTitle }"), 60, "la finestra non compare")
passo(3, f"finestra: {finestra}")
time.sleep(4)
print(ps("Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; "
         "$g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save('schermo.png'); \"$($b.Width)x$($b.Height)\""))  # fmt: skip

# La schermata finisce nel registro della prova, in piccolo.
subprocess.run([PY, "-I", "-c", "import base64, io; from PIL import Image; b = io.BytesIO(); Image.open('schermo.png').convert('RGB').save(b, 'JPEG', quality=45); print('SCHERMO', base64.b64encode(b.getvalue()).decode())"], check=False)
i = chiama("/api/progetti", {"nome": "Prova installatore"})["id"]
chiama("/api/scanner", {"prova": 3})
for g in (0, 90, 180, 270):
    chiama(f"/api/progetti/{i}/riprendi", {"rotazione": g, "secondi": 8})
    time.sleep(1)
    aspetta(lambda: not chiama("/api/scanner")["ripresa"]["attiva"], 60, "ripresa")
chiama("/api/scanner", {"azione": "scollega"})
t = time.time()
chiama(f"/api/progetti/{i}/elabora", {})
ultimo = ""
while (w := chiama(f"/api/progetti/{i}")["lavoro"])["attivo"]:
    if w["testo"] != ultimo:
        ultimo = w["testo"]
        print(f"    {time.time() - t:5.0f} s  {ultimo}", flush=True)
    if time.time() - t > 420:
        raise SystemExit(f"NON RIUSCITO: elaborazione ferma a «{ultimo}»\n{registro()}\n" + ps("Get-Process python,pythonw | Format-Table Id,CPU,WorkingSet,StartTime | Out-String"))
    time.sleep(1)
assert not w["errore"], w["errore"]
r = chiama(f"/api/progetti/{i}/rilievo")
pareti = [p["lunghezza"] for p in r["pareti"]]
passo(4, f"rilievo in {time.time() - t:.0f} s: pareti {pareti} (vere 2145 e 2335), {len(r['elementi'])} elementi")
assert len(pareti) == 4 and all(min(abs(p - 2145), abs(p - 2335)) <= 5 for p in pareti)
fatti = chiama(f"/api/progetti/{i}/esporta", {"che": ["dwg2d", "dwg3d", "glb", "csv"]})
dwg = [Path(f["percorso"]) for f in fatti if f.get("percorso", "").endswith(".dwg")]
assert len(dwg) == 2 and all(d.read_bytes()[:6] == b"AC1015" for d in dwg), fatti
passo(5, f"file creati: {[(f['file'], f['dimensione']) for f in fatti]}")

chiama("/api/scanner", {})
time.sleep(6)
passo(6, f"senza scanner dice: {chiama('/api/scanner')['messaggio']}")
chiama("/api/scanner", {"azione": "scollega"})
print("    prese viste dal programma:", subprocess.run([PY, "-I", "-c", "from rilievo3d import rete; e = rete.schede(); print(e, rete.situazione(e)[0])"], capture_output=True, text=True, timeout=90).stdout.strip())
prima = scheda_finta()
print("    scheda di prova, prima:", situazione(prima), flush=True)
esito = subprocess.run([PY, "-I", "-m", "rilievo3d", "--prepara-rete", prima], timeout=120).returncode
stato = situazione(prima)
passo(7, f"rete preparata (esito {esito}): {stato}")
assert esito == 0 and "192.168.1.2/24" in stato[0] and "Enabled" in stato[1]
subprocess.run(["netsh", "interface", "ipv4", "add", "address", f"name={prima}", "address=192.168.1.62", "mask=255.255.255.255", "store=active"], check=True)
time.sleep(4)
finto = subprocess.Popen([PY, "-I", "-c", SCANNER], stdout=open("scanner.txt", "w"), stderr=subprocess.STDOUT)
chiama("/api/scanner", {})
s = aspetta(lambda: (x := chiama("/api/scanner"))["collegato"] and x, 40, "lo scanner finto non viene avviato: " + Path("scanner.txt").read_text())
time.sleep(2)
passo(8, f"scanner avviato dal programma: {chiama('/api/scanner')['punti_al_secondo']} punti al secondo")
chiama("/api/scanner", {"azione": "scollega"})
time.sleep(1)
finto.kill()
print(Path("scanner.txt").read_text())
assert "0200000001000000" in Path("scanner.txt").read_text(), "lo scanner non è stato fermato"

ps("Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Rilievo3D*' } | ForEach-Object { $_.CloseMainWindow() }")
aspetta(lambda: not acceso(), 40, "chiusa la finestra il programma resta acceso")
passo(9, "chiusa la finestra si è chiuso anche il programma")

subprocess.run([CASA / "Disinstalla.exe", "/S"], check=True)  # si copia altrove e prosegue da sola: si aspetta che la cartella sparisca
aspetta(lambda: not CASA.exists(), 150, "la disinstallazione non finisce: " + ", ".join(p.name for p in CASA.glob("*")))
resta = situazione(prima)
assert not collegamento.exists() and "192.168.1.2/" not in resta[0] and "Enabled" in resta[1], resta
assert dwg[0].is_file(), "i progetti devono restare"
passo(10, "disinstallato: programma, icona e indirizzo di rete tolti, progetti rimasti")
