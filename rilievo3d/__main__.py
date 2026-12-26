"""Avvio: python -m rilievo3d"""

import argparse
import os
import sys
import tempfile
import traceback
from pathlib import Path


def _registro(nome="registro") -> Path:
    d = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "Rilievo3D"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{nome}.txt"


def _mostra_errore(testo: str) -> None:
    """Senza finestra nera un errore deve comparire in un messaggio, altrimenti sembra che non succeda nulla."""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, testo, "Rilievo3D", 0x10)
    else:
        print(testo, file=sys.stderr)


def main() -> None:
    a = argparse.ArgumentParser(prog="rilievo3d", description="Dalla scansione di una stanza ai disegni DWG.")
    a.add_argument("--porta", type=int, default=8350)
    a.add_argument("--senza-browser", action="store_true", help="non apre la finestra da solo")
    a.add_argument("--cartella", type=Path, help="dove tenere i progetti (predefinita: Rilievo3D nella cartella utente)")
    a.add_argument("--prepara-rete", type=int, metavar="PRESA", help=argparse.SUPPRESS)
    a.add_argument("--togli-rete", action="store_true", help=argparse.SUPPRESS)
    senza_finestra, x = sys.stdout is None, a.parse_args()
    per_la_rete = x.prepara_rete is not None or x.togli_rete
    if senza_finestra:  # pythonw: ciò che verrebbe scritto a schermo va nel registro
        sys.stdout = sys.stderr = open(_registro("registro-rete" if per_la_rete else "registro"), "w", encoding="utf-8", buffering=1)
    if per_la_rete:
        from . import rete

        sys.exit(rete.togli() if x.togli_rete else rete.imposta(x.prepara_rete))
    try:
        from .modello import ErroreRilievo
        from .server import avvia

        try:
            avvia(x.porta, not x.senza_browser, x.cartella)
        except ErroreRilievo as e:
            if senza_finestra:
                _mostra_errore(str(e))
            sys.exit(str(e))
    except Exception:
        traceback.print_exc()
        if senza_finestra:
            _mostra_errore(f"Il programma non è riuscito a partire.\n\n{traceback.format_exc()[-900:]}\n\nI dettagli sono in {_registro()}")
        sys.exit(1)


if __name__ == "__main__":
    main()
