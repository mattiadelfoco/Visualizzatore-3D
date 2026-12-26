"""Mette insieme tutto ciò che va nell'installatore: Python, componenti e programma, già pronti e senza parti inutili.

Uso, su Windows: python installatore/prepara.py <cartella di uscita>
"""

import io
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

PYTHON = "3.13.17"
QUI = Path(__file__).resolve().parent.parent
VIA_CARTELLE = {"tests", "test", "testing_data", "idlelib", "ensurepip", "tkinter", "turtledemo", "lib2to3"}


def main(uscita: Path) -> None:
    py = uscita / "python"
    shutil.rmtree(uscita, ignore_errors=True)
    py.mkdir(parents=True)
    url = f"https://api.nuget.org/v3-flatcontainer/python/{PYTHON}/python.{PYTHON}.nupkg"
    with zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(url).read())) as z:
        for n in z.namelist():
            if n.startswith("tools/") and not n.endswith("/"):
                q = py / n[len("tools/") :]
                q.parent.mkdir(parents=True, exist_ok=True)
                q.write_bytes(z.read(n))
    exe = py / "python.exe"
    subprocess.run([exe, "-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location", "--no-compile", "--only-binary=:all:", "-r", QUI / "requisiti-windows.txt"], check=True)
    pacchetti = py / "Lib" / "site-packages"
    shutil.copytree(QUI / "rilievo3d", pacchetti / "rilievo3d", ignore=shutil.ignore_patterns("__pycache__", "src", "net8.0", "costruisci.sh"))
    subprocess.run([exe, "-m", "pip", "uninstall", "-y", "--disable-pip-version-check", "pip"], check=True)
    for d in sorted((d for d in py.rglob("*") if d.is_dir() and (d.name in VIA_CARTELLE or d.name == "__pycache__")), reverse=True):
        if d.name in VIA_CARTELLE and "rilievo3d" in d.parts:
            continue
        shutil.rmtree(d, ignore_errors=True)
    for nome in ("Scripts", "include", "libs", "tcl"):
        shutil.rmtree(py / nome, ignore_errors=True)
    for f in [*py.rglob("*.pdb"), *py.rglob("*.lib"), *py.rglob("*.pyx"), *py.rglob("*.c")]:
        f.unlink()
    subprocess.run([exe, "-I", "-m", "compileall", "-q", "--invalidation-mode", "unchecked-hash", py / "Lib"], check=False)
    subprocess.run([exe, "-I", "-c", "import rilievo3d.server, pye57, laspy, lazrs, skimage.measure, skimage.morphology, trimesh, fast_simplification, embreex.mesh_construction"], check=True)
    for nome in ("LICENZE.md", "README.md"):
        shutil.copy(QUI / nome, uscita / nome)
    shutil.copy(Path(__file__).parent / "rilievo3d.ico", uscita / "rilievo3d.ico")
    print(f"Pronto: {sum(f.stat().st_size for f in uscita.rglob('*') if f.is_file()) / 1e6:.0f} MB")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
