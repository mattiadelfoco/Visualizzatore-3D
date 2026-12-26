"""Collegamento di rete con l'L2 su Windows: trova la presa a cui è attaccato e le dà l'indirizzo che lo scanner si aspetta.

Windows chiede il permesso una sola volta. L'indirizzo si aggiunge a quelli che la presa ha già,
quindi la stessa presa continua a funzionare anche con il router di casa.
"""

from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
from pathlib import Path

from .unitree_l2 import IP_COMPUTER, IP_SENSORE

NASCOSTO = 0x08000000  # CREATE_NO_WINDOW
RETE = IP_COMPUTER.rsplit(".", 1)[0] + "."

_ELENCO = r"""
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$tutti = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object ifIndex, IPAddress)
$uscite = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | ForEach-Object { $_.ifIndex })
$schede = @(Get-NetAdapter QUALI -ErrorAction SilentlyContinue | ForEach-Object {
  $i = $_.ifIndex
  $ip = Get-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -ErrorAction SilentlyContinue
  if (-not $ip) { return }
  [pscustomobject]@{ indice = $i; nome = $_.Name; cavo = ($_.MediaType -eq '802.3'); attiva = ($_.Status -eq 'Up'); internet = ($uscite -contains $i)
    automatico = ("$($ip.Dhcp)" -eq 'Enabled')
    indirizzi = @($tutti | Where-Object { $_.ifIndex -eq $i } | ForEach-Object { $_.IPAddress }) } })
ConvertTo-Json -InputObject $schede -Depth 4 -Compress
"""


def schede(tutte=False) -> list[dict]:
    """Le prese di rete vere del computer (cavo e Wi-Fi), con gli indirizzi che hanno adesso. `tutte` aggiunge quelle virtuali."""
    r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-InputFormat", "None", "-ExecutionPolicy", "Bypass", "-Command", _ELENCO.replace("QUALI", "" if tutte else "-Physical")], capture_output=True, stdin=subprocess.DEVNULL, timeout=40, creationflags=NASCOSTO)
    return json.loads(r.stdout.decode("utf-8", "replace").strip() or "[]")


def situazione(elenco: list[dict]) -> tuple[str, dict | None]:
    """pronta, da_impostare, staccata, occupata: che cosa manca per parlare con lo scanner, e su quale presa."""
    cavi = [s for s in elenco if s["cavo"]]
    if any(IP_COMPUTER in s["indirizzi"] for s in cavi if s["attiva"]):
        return "pronta", None
    if any(IP_COMPUTER in s["indirizzi"] for s in elenco if s["attiva"] and not s["cavo"]):
        return "occupata", None
    libere = [s for s in cavi if s["attiva"] and not s["internet"]]  # quella con Internet va al router, non allo scanner
    return ("da_impostare", libere[0]) if libere else ("staccata", None)


def comandi(scheda: dict, elenco: list[dict], convive=True) -> list[list[str]]:
    """I comandi di Windows che preparano la presa. Se un'altra rete usa gli stessi numeri si tocca solo l'indirizzo dello scanner.

    `dhcpstaticipcoexistence` lascia alla presa l'indirizzo automatico (vale subito solo se non si indica `store`),
    `skipassource` evita che altri programmi usino quello nuovo. Se la presa non accetta la convivenza l'indirizzo
    dura fino al riavvio: così non le si toglie mai quello automatico.
    """
    i = str(int(scheda["indice"]))
    doppia = any(a.startswith(RETE) for s in elenco if s["indice"] != scheda["indice"] for a in s["indirizzi"])
    c = [
        ["interface", "ipv4", "set", "interface", f"interface={i}", "dhcpstaticipcoexistence=enabled"],
        ["interface", "ipv4", "add", "address", f"name={i}", f"address={IP_COMPUTER}", "mask=" + ("255.255.255.255" if doppia else "255.255.255.0"), "skipassource=true", *([] if convive else ["store=active"])],
    ]
    if doppia:
        c.append(["interface", "ipv4", "add", "route", f"prefix={IP_SENSORE}/32", f"interface={i}", *([] if convive else ["store=active"])])
    return c


def _memoria() -> Path:
    return Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Rilievo3D" / "rete.json"


def imposta(indice: int) -> int:
    """Da eseguire con i permessi di amministratore. 0 se la presa ha l'indirizzo giusto."""
    elenco = schede(tutte=True)
    scheda = next((s for s in elenco if s["indice"] == indice), None)
    if scheda is None:
        return 2

    def netsh(c):
        r = subprocess.run(["netsh.exe", *c], capture_output=True, stdin=subprocess.DEVNULL, creationflags=NASCOSTO)
        print("netsh", *c, "->", r.returncode, r.stdout.decode("oem" if sys.platform == "win32" else "utf-8", "replace").strip())
        return r.returncode == 0

    convive = netsh(comandi(scheda, elenco)[0]) or not scheda.get("automatico")
    if not all([netsh(c) for c in comandi(scheda, elenco, convive)[1:]]):
        return 3
    m = _memoria()
    m.parent.mkdir(parents=True, exist_ok=True)
    m.write_text(json.dumps({"indice": scheda["indice"], "automatico": bool(scheda.get("automatico"))}), encoding="utf-8")
    return 0


def togli() -> int:
    """Toglie solo ciò che è stato aggiunto da `imposta`: serve alla disinstallazione."""
    m = _memoria()
    try:
        prima = json.loads(m.read_text(encoding="utf-8"))
        i = str(int(prima["indice"]))
    except (OSError, ValueError, KeyError):
        return 0
    for c in (["delete", "route", f"prefix={IP_SENSORE}/32", f"interface={i}"], ["delete", "address", f"name={i}", f"address={IP_COMPUTER}"]):
        for dove in ([], ["store=persistent"]):  # il secondo serve se la presa in quel momento è staccata
            subprocess.run(["netsh.exe", "interface", "ipv4", *c, *dove], capture_output=True, stdin=subprocess.DEVNULL, creationflags=NASCOSTO)
    if prima.get("automatico") and any(s["indice"] == int(i) and not s["automatico"] for s in schede(tutte=True)):
        subprocess.run(["netsh.exe", "interface", "ipv4", "set", "address", f"name={i}", "source=dhcp"], capture_output=True, creationflags=NASCOSTO)
    m.unlink(missing_ok=True)
    return 0


def chiedi_e_imposta(indice: int) -> bool:
    """Fa comparire la richiesta di permesso di Windows ed esegue `imposta`. Falso se la persona rifiuta o se non riesce."""
    from ctypes import wintypes

    if ctypes.windll.shell32.IsUserAnAdmin():
        return imposta(indice) == 0

    class Richiesta(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("fMask", wintypes.ULONG), ("hwnd", wintypes.HWND), ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR),
                    ("lpParameters", wintypes.LPCWSTR), ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE), ("lpIDList", ctypes.c_void_p),
                    ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY), ("dwHotKey", wintypes.DWORD), ("hIcon", wintypes.HANDLE), ("hProcess", wintypes.HANDLE)]  # fmt: skip

    casa = Path(__file__).parent.parent
    if casa.name == "site-packages":  # installato: si carica solo ciò che sta nella cartella protetta del programma
        argomenti = f"-I -m rilievo3d --prepara-rete {int(indice)}"
    else:
        argomenti = f"-c \"import sys; sys.path.insert(0, r'{casa}'); from rilievo3d import rete; sys.exit(rete.imposta({int(indice)}))\""
    r = Richiesta(cbSize=ctypes.sizeof(Richiesta), fMask=0x40, lpVerb="runas", lpFile=sys.executable, lpParameters=argomenti, nShow=0)
    if not ctypes.windll.shell32.ShellExecuteExW(ctypes.byref(r)) or not r.hProcess:
        return False
    k = ctypes.windll.kernel32
    k.WaitForSingleObject.argtypes, k.GetExitCodeProcess.argtypes, k.CloseHandle.argtypes = [wintypes.HANDLE, wintypes.DWORD], [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)], [wintypes.HANDLE]
    k.WaitForSingleObject(r.hProcess, 90_000)
    codice = wintypes.DWORD(1)
    k.GetExitCodeProcess(r.hProcess, ctypes.byref(codice))
    k.CloseHandle(r.hProcess)
    return codice.value == 0
