"""Rilievo3D: dalla scansione di una stanza a piante e sezioni in DWG."""

__version__ = "1.2.0"

import sys as _sys

if _sys.platform == "win32":
    from .windows import prepara as _prepara

    _prepara()
