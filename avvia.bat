@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Rilievo3D - lascia aperta questa finestra
cd /d "%~dp0"

if not exist "requirements.txt" goto non_estratto
if not exist "rilievo3d\__main__.py" goto non_estratto

rem Il programma tiene Python e i componenti qui: percorso corto e fuori da OneDrive.
set "CASA=%LOCALAPPDATA%\Rilievo3D"
if "%LOCALAPPDATA%"=="" set "CASA=%~d0\Rilievo3D"
set "PRONTO=%CASA%\pronto-2.txt"
set "REGISTRO=%CASA%\installazione.txt"
set "PYEXE=%CASA%\python\tools\python.exe"
set "PYZIP=%CASA%\python.zip"
set "PYURL=https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg"
set "PYTHONHOME="
set "PYTHONPATH="
set "PYTHONNOUSERSITE=1"
set "PIP_USER=0"

if not exist "%PRONTO%" goto installa
set /p PYEXE=<"%PRONTO%"
set "PYEXE=%PYEXE:"=%"
if exist "%PYEXE%" goto avvia

:installa
echo.
echo  PRIMA INSTALLAZIONE
echo  Solo per questa volta servono Internet, circa 1 GB libero e alcuni minuti.
echo  Non chiudere questa finestra.
echo.
if not exist "%CASA%" mkdir "%CASA%"
if not exist "%CASA%" goto errore_cartella
set "PYEXE=%CASA%\python\tools\python.exe"
if exist "%CASA%\python\completo.txt" goto componenti

echo  [1 di 2] Scarico Python...
if exist "%PYZIP%" del /q "%PYZIP%"
"%SystemRoot%\System32\curl.exe" -L -f -s -S --retry 3 -o "%PYZIP%" "%PYURL%"
if errorlevel 1 goto altro_python
if not exist "%PYZIP%" goto altro_python
if not exist "%CASA%\python" mkdir "%CASA%\python"
"%SystemRoot%\System32\tar.exe" -xf "%PYZIP%" -C "%CASA%\python"
if errorlevel 1 goto altro_python
if not exist "%PYEXE%" goto altro_python
"%PYEXE%" -c "import ssl, ctypes, pip"
if errorlevel 1 goto altro_python
>"%CASA%\python\completo.txt" echo ok
del /q "%PYZIP%"

:componenti
echo  [2 di 2] Scarico i componenti...
"%PYEXE%" -m pip install --disable-pip-version-check --no-warn-script-location --only-binary=:all: --log "%REGISTRO%" -r requisiti-windows.txt
if errorlevel 1 goto altro_python
goto finito

rem Se la strada normale non riesce, si prova con il Python gia' installato nel computer.
:altro_python
echo.
echo  Provo con il Python installato nel computer...
set "TROVATO="
call :prova py -3.13
call :prova py -3.14
call :prova py -3.12
call :prova py -3.15
call :prova py -3.11
call :prova py -3.10
call :prova python
call :prova "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
call :prova "%LOCALAPPDATA%\Programs\Python\Python314\python.exe"
call :prova "%LOCALAPPDATA%\Programs\Python\Python315\python.exe"
call :prova "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
call :prova "%ProgramFiles%\Python313\python.exe"
call :prova "%ProgramFiles%\Python314\python.exe"
call :prova "%ProgramFiles%\Python315\python.exe"
call :prova "%ProgramFiles%\Python312\python.exe"
if not defined TROVATO goto errore
%TROVATO% -m venv "%CASA%\ambiente"
if errorlevel 1 goto errore
set "PYEXE=%CASA%\ambiente\Scripts\python.exe"
"%PYEXE%" -m pip install --disable-pip-version-check --only-binary=:all: --log "%REGISTRO%" -r requirements.txt
if errorlevel 1 goto errore

:finito
"%PYEXE%" -c "import rilievo3d.server"
if errorlevel 1 goto errore
>"%PRONTO%" echo "%PYEXE%"
echo.
echo  Installazione completata. Da adesso Internet non serve piu'.

:avvia
echo.
echo  Avvio Rilievo3D: tra poco si apre la finestra del programma.
echo.
"%PYEXE%" -m rilievo3d %*
if not errorlevel 1 goto fine
echo.
echo  Il programma si e' chiuso per un errore: e' scritto qui sopra.
echo  Se chiedi aiuto, manda una foto di questa finestra.
echo.
pause
exit /b 1

:prova
if defined TROVATO exit /b 0
%* -c "import sys, sysconfig; v = sys.version_info[:2]; sys.exit(0 if v in ((3,10),(3,11),(3,12),(3,13),(3,14),(3,15)) and sysconfig.get_platform() == 'win-amd64' else 3)" >nul 2>nul
if errorlevel 1 exit /b 0
if errorlevel 0 set "TROVATO=%*"
exit /b 0

:non_estratto
echo.
echo  Mancano gli altri file del programma.
echo  Fai clic destro sul file ZIP scaricato, scegli "Estrai tutto",
echo  poi apri la cartella estratta e fai doppio clic su avvia.bat.
echo.
pause
exit /b 1

:errore_cartella
echo  Non riesco a creare la cartella "%CASA%".
pause
exit /b 1

:errore
echo.
echo  INSTALLAZIONE NON RIUSCITA. Il motivo e' scritto qui sopra.
echo  - Controlla la connessione a Internet e riapri avvia.bat: riprende da dove era arrivato.
echo  - Se non basta, manda una foto di questa finestra e il file:
echo    "%REGISTRO%"
echo.
pause
exit /b 1

:fine
exit /b 0
