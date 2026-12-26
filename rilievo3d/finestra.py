"""La finestra del programma: una pagina del motore di Edge o Chrome, senza barra degli indirizzi e isolata dalla rete."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def _motore() -> str | None:
    """Edge c'è in ogni Windows 10 e 11; altrove si usa Chrome o Chromium, se c'è."""
    if sys.platform == "win32":
        basi = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        posti = [Path(b) / c for c in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe") for b in basi if b]
        return next((str(p) for p in posti if p.is_file()), None)
    if sys.platform == "darwin":
        posti = [Path(f"/Applications/{n}.app/Contents/MacOS/{n}") for n in ("Google Chrome", "Microsoft Edge", "Chromium")]
        return next((str(p) for p in posti if p.is_file()), None)
    return next((p for n in ("google-chrome", "microsoft-edge", "chromium", "chromium-browser") if (p := shutil.which(n))), None)


def comando(motore: str, indirizzo: str, profilo: Path) -> list[str]:
    return [
        motore, f"--app={indirizzo}", f"--user-data-dir={profilo}", "--window-size=1500,950", "--no-first-run", "--no-default-browser-check",
        "--disable-background-mode", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-features=Translate,msEdgeTranslate",
        "--proxy-server=http://127.0.0.1:9",  # tutto ciò che non è questo computer finisce in un vicolo cieco
    ]  # fmt: skip


def apri(indirizzo: str) -> subprocess.Popen | None:
    """Apre la finestra e restituisce il suo processo, che finisce quando la si chiude. None se non c'è un motore adatto."""
    motore = _motore()
    if motore is None:
        return None
    casa = Path(os.environ["LOCALAPPDATA"]) / "Rilievo3D" if os.environ.get("LOCALAPPDATA") else Path(tempfile.gettempdir()) / "Rilievo3D"
    profilo = casa / f"finestra-{indirizzo.rsplit(':', 1)[-1]}"
    try:
        profilo.mkdir(parents=True, exist_ok=True)
        return subprocess.Popen(comando(motore, indirizzo, profilo), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        return None
