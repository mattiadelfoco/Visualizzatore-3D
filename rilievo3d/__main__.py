"""Avvio: python -m rilievo3d"""

import argparse
import sys
from pathlib import Path


def main() -> None:
    a = argparse.ArgumentParser(prog="rilievo3d", description="Dalla scansione di una stanza ai disegni DWG.")
    a.add_argument("--porta", type=int, default=8350)
    a.add_argument("--senza-browser", action="store_true", help="non apre la pagina da solo")
    a.add_argument("--cartella", type=Path, help="dove tenere i progetti (predefinita: Rilievo3D nella cartella utente)")
    x = a.parse_args()
    from .modello import ErroreRilievo
    from .server import avvia

    try:
        avvia(x.porta, not x.senza_browser, x.cartella)
    except ErroreRilievo as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
