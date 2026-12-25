#!/bin/sh
# Avvio su Mac e Linux
cd "$(dirname "$0")" || exit 1
if [ ! -f .venv/pronto.txt ]; then
  PY=""
  for v in python3.13 python3.12 python3.14 python3.11 python3.10 python3; do
    if command -v "$v" >/dev/null 2>&1 && "$v" -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then PY="$v"; break; fi
  done
  if [ -z "$PY" ]; then echo "Serve Python 3.10 o successivo: https://www.python.org/downloads/"; exit 1; fi
  echo "Prima installazione: servono alcuni minuti e la connessione a Internet."
  "$PY" -m venv .venv && .venv/bin/python -m pip install --disable-pip-version-check -r requirements.txt || { echo "Installazione non riuscita: controlla la connessione e riprova."; exit 1; }
  echo ok > .venv/pronto.txt
fi
exec .venv/bin/python -m rilievo3d "$@"
