"""Prova dell'installatore su un Windows vero (GitHub Actions). Uso: python installatore/prova.py <Rilievo3D-Installa.exe>

Installa in silenzio, apre il programma dal collegamento, fa un rilievo simulato fino al DWG, prepara la rete,
fa partire uno scanner finto all'indirizzo di quello vero, chiude la finestra e disinstalla.
"""

import json
import os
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
    try:
        urllib.request.urlopen(B + "/api/progetti", timeout=2)
        return True
    except OSError:
        return False


def passo(n, testo):
    print(f"[{n}] {testo}", flush=True)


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

prima = ps("$r = Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Select -First 1; $r.ifIndex")
chiama("/api/scanner", {})
time.sleep(6)
passo(6, f"senza cavo dice: {chiama('/api/scanner')['messaggio']}")
chiama("/api/scanner", {"azione": "scollega"})
esito = subprocess.run([PY, "-I", "-m", "rilievo3d", "--prepara-rete", prima]).returncode
stato = ps(f"(Get-NetIPAddress -InterfaceIndex {prima} -AddressFamily IPv4).IPAddress -join ','; (Get-NetIPInterface -InterfaceIndex {prima} -AddressFamily IPv4).Dhcp")
passo(7, f"rete preparata (esito {esito}): {stato.split()}; Internet funziona ancora: {urllib.request.urlopen('https://api.nuget.org/v3/index.json', timeout=30).status == 200}")
assert esito == 0 and "192.168.1.2" in stato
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

subprocess.run([CASA / "Disinstalla.exe", "/S", f"_?={CASA}"], check=True)
resta = ps(f"(Get-NetIPAddress -InterfaceIndex {prima} -AddressFamily IPv4).IPAddress -join ','")
assert not PY.exists() and not collegamento.exists() and "192.168.1.2," not in resta + ",", resta
assert dwg[0].is_file(), "i progetti devono restare"
passo(10, "disinstallato: programma, icona e indirizzo di rete tolti, progetti rimasti")
