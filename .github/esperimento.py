import os, subprocess, time, ctypes, socket, struct


def ps(testo):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", testo], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=90)
    return (r.stdout + r.stderr).strip()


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
    for _ in range(30):
        if i := ps("(Get-NetAdapter | Where-Object { $_.InterfaceDescription -like '*KM-TEST*' }).ifIndex"):
            return i
        time.sleep(1)
    raise SystemExit("manca la scheda di prova")



def sh(*a):
    r = subprocess.run(a, capture_output=True, text=True); print("   $", " ".join(a), "->", r.returncode, (r.stdout + r.stderr).strip()[:300], flush=True)

I = scheda_finta(); print("scheda", I)
GUID = ps(f"(Get-NetAdapter -InterfaceIndex {I}).InterfaceGuid")
def stato(t):
    print("==", t, "|", ps(f"(Get-NetIPAddress -InterfaceIndex {I} -AddressFamily IPv4 -ErrorAction SilentlyContinue | % {{ $_.IPAddress + '/' + $_.PrefixLength + ' ' + $_.PrefixOrigin + ' salta=' + $_.SkipAsSource + ' ' + $_.Store }}) -join '; '; 'dhcp ' + (Get-NetIPInterface -InterfaceIndex {I} -AddressFamily IPv4).Dhcp; $r = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{GUID}'; 'registro dhcp=' + $r.EnableDHCP + ' ip=' + ($r.IPAddress -join ',')").replace("\n", " | "), flush=True)
def pulisci():
    sh("netsh", "interface", "ipv4", "delete", "address", f"name={I}", "address=192.168.1.2")
    sh("netsh", "interface", "ipv4", "set", "address", f"name={I}", "source=dhcp"); time.sleep(3); stato("ripulito")
N = ["netsh", "interface", "ipv4"]
time.sleep(4); stato("inizio")
print(ps(f"netsh interface ipv4 show interface {I}"))
print("\n#### A coesistenza senza store"); sh(*N, "set", "interface", f"interface={I}", "dhcpstaticipcoexistence=enabled"); print(ps(f"netsh interface ipv4 show interface {I} | Select-String -Pattern 'DHCP'"))
sh(*N, "add", "address", f"name={I}", "address=192.168.1.2", "mask=255.255.255.0"); time.sleep(2); stato("A"); pulisci()
print("\n#### B coesistenza, con skipassource"); sh(*N, "add", "address", f"name={I}", "address=192.168.1.2", "mask=255.255.255.0", "skipassource=true"); time.sleep(2); stato("B"); pulisci()
print("\n#### C store=active"); sh(*N, "add", "address", f"name={I}", "address=192.168.1.2", "mask=255.255.255.0", "skipassource=true", "store=active"); time.sleep(2); stato("C"); pulisci()
print("\n#### D New-NetIPAddress attivo"); print(ps(f"New-NetIPAddress -InterfaceIndex {I} -IPAddress 192.168.1.2 -PrefixLength 24 -SkipAsSource $true -PolicyStore ActiveStore | Out-Null")); time.sleep(2); stato("D"); pulisci()
print("\n#### E CreateUnicastIpAddressEntry")
class Riga(ctypes.Structure):  # MIB_UNICASTIPADDRESS_ROW
    _fields_ = [("Address", ctypes.c_ubyte * 28), ("_p", ctypes.c_uint32), ("InterfaceLuid", ctypes.c_uint64), ("InterfaceIndex", ctypes.c_uint32), ("PrefixOrigin", ctypes.c_int), ("SuffixOrigin", ctypes.c_int), ("ValidLifetime", ctypes.c_uint32), ("PreferredLifetime", ctypes.c_uint32), ("OnLinkPrefixLength", ctypes.c_uint8), ("SkipAsSource", ctypes.c_uint8), ("DadState", ctypes.c_int), ("ScopeId", ctypes.c_uint32), ("CreationTimeStamp", ctypes.c_int64)]
print("   dimensione", ctypes.sizeof(Riga))
ip = ctypes.WinDLL("iphlpapi"); r = Riga(); ip.InitializeUnicastIpAddressEntry(ctypes.byref(r))
b = struct.pack("<HH4s", 2, 0, socket.inet_aton("192.168.1.2")); ctypes.memmove(r.Address, b, len(b))
r.InterfaceIndex, r.OnLinkPrefixLength, r.SkipAsSource, r.DadState = int(I), 24, 1, 4
print("   esito", ip.CreateUnicastIpAddressEntry(ctypes.byref(r))); time.sleep(2); stato("E")
sh("netsh", "interface", "set", "interface", ps(f"(Get-NetAdapter -InterfaceIndex {I}).Name"), "admin=disabled"); time.sleep(2)
print(ps(f"Get-NetAdapter -IncludeHidden | ? InterfaceIndex -eq {I} | Enable-NetAdapter -Confirm:$false")); time.sleep(6); stato("E dopo aver staccato e riattaccato")
pulisci()
print("\n#### F coesistenza + persistente scritto prima nel registro"); print(ps(f"$k='HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{GUID}'; Get-ItemProperty $k | Out-String"))
