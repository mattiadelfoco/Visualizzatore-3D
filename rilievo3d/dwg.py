"""Conversione da DXF a DWG con il convertitore incluso (ACadSharp, licenza MIT)."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

from .modello import ErroreRilievo

CARTELLA = Path(__file__).parent / "convertitore"


def _comando() -> list[str]:
    exe = CARTELLA / "net48" / "dxf2dwg.exe"
    dll = CARTELLA / "net8.0" / "dxf2dwg.dll"
    if sys.platform == "win32":  # .NET Framework 4.8 fa parte di Windows 10 e 11
        return [str(exe)]
    if shutil.which("dotnet"):
        return ["dotnet", str(dll)]
    if shutil.which("mono"):
        return ["mono", str(exe)]
    raise ErroreRilievo(
        "Per creare i file DWG su Mac o Linux serve .NET 8 (gratuito): https://dotnet.microsoft.com/download. "
        "Intanto puoi usare i file DXF: si aprono in AutoCAD e in tutti i CAD."
    )


def _avvia(origine: Path, uscita: Path) -> subprocess.CompletedProcess:
    extra = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}
    return subprocess.run([*_comando(), str(origine), str(uscita)], capture_output=True, text=True, timeout=180, **extra)


def converti(dxf: Path, dwg: Path) -> None:
    """Scrive il DWG; il convertitore lo rilegge e controlla che sia completo."""
    try:
        esito = _avvia(dxf, dwg)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise ErroreRilievo(f"Il convertitore DWG non è partito: {e}. Usa il file DXF, che contiene lo stesso disegno.") from e
    if esito.returncode != 0 or not dwg.exists():
        dwg.unlink(missing_ok=True)
        raise ErroreRilievo(f"Conversione in DWG non riuscita: {esito.stderr.strip()[-400:]}. Usa il file DXF.")


def leggi(dwg: Path, dxf: Path) -> None:
    """Porta un DWG in DXF, per importare i modelli dell'utente."""
    try:
        esito = _avvia(dwg, dxf)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise ErroreRilievo(f"Il convertitore DWG non è partito: {e}. Salva il disegno come DXF e riprova.") from e
    if esito.returncode != 0 or not dxf.exists():
        raise ErroreRilievo(f"Non riesco a leggere questo DWG: {esito.stderr.strip()[-300:]}. Salvalo come DXF e riprova.")
