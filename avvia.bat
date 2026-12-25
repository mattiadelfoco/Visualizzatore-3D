@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Rilievo3D - lascia aperta questa finestra

if exist ".venv\pronto.txt" goto avvia

set "PY="
for %%V in (3.13 3.12 3.14 3.11 3.10) do (
  if not defined PY (
    py -%%V -c "import sys" >nul 2>nul && set "PY=py -%%V"
  )
)
if not defined PY (
  python -c "import sys; sys.exit(sys.version_info < (3,10) or sys.maxsize < 2**32)" >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo.
  echo Manca Python. Scaricalo da https://www.python.org/downloads/windows/
  echo Prendi la versione 3.13 a 64 bit e, durante l'installazione, spunta "Add python.exe to PATH".
  echo Poi fai di nuovo doppio clic su avvia.bat.
  echo.
  pause
  exit /b 1
)

echo Prima installazione: servono alcuni minuti e la connessione a Internet.
%PY% -m venv .venv || goto errore
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt || goto errore
echo ok> ".venv\pronto.txt"

:avvia
".venv\Scripts\python.exe" -m rilievo3d %*
if errorlevel 1 pause
exit /b

:errore
echo.
echo Installazione non riuscita. Controlla la connessione e riprova: riprende da dove si era fermata.
pause
exit /b 1
