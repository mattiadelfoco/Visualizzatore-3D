"""Ciò che serve solo su Windows, prima di caricare le librerie scientifiche."""

from __future__ import annotations

import ctypes
import os
import sys
from pathlib import Path


def prepara() -> None:
    _runtime_microsoft()
    sblocca(Path(__file__).parent / "convertitore")


def _runtime_microsoft() -> None:
    """Alcuni componenti usano msvcp140.dll, che non tutti i computer hanno: si usa la copia installata con il programma."""
    for nome in ("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "vcomp140.dll"):
        for posto in (None, Path(sys.prefix), Path(sys.prefix) / "Scripts", Path(sys.base_prefix)):
            if posto is not None and not (posto / nome).is_file():
                continue
            try:
                ctypes.WinDLL(nome if posto is None else str(posto / nome))
                break
            except OSError:
                continue


def sblocca(cartella: Path) -> None:
    """Toglie ai file del convertitore il segno «scaricato da Internet», che può impedirne l'avvio."""
    for f in cartella.rglob("*"):
        try:
            os.remove(f"{f}:Zone.Identifier")
        except OSError:
            pass
