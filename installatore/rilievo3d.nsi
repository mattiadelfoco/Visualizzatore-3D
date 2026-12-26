; Installatore di Rilievo3D. Si costruisce con: makensis /DVERSIONE=1.1.0 /DCONTENUTO=<cartella di prepara.py> /DUSCITA=<file .exe> rilievo3d.nsi
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

Name "Rilievo3D"
OutFile "${USCITA}"
InstallDir "$PROGRAMFILES64\Rilievo3D"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "Rilievo3D ${VERSIONE}"
VIProductVersion "${VERSIONE}.0"
VIAddVersionKey "ProductName" "Rilievo3D"
VIAddVersionKey "FileDescription" "Installazione di Rilievo3D"
VIAddVersionKey "FileVersion" "${VERSIONE}"
VIAddVersionKey "ProductVersion" "${VERSIONE}"
VIAddVersionKey "LegalCopyright" "Rilievo3D"

!define CHIAVE "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rilievo3D"
!define MUI_ICON "${CONTENUTO}\rilievo3d.ico"
!define MUI_UNICON "${CONTENUTO}\rilievo3d.ico"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Apri Rilievo3D"
!define MUI_FINISHPAGE_RUN_FUNCTION Apri
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Italian"

!macro ChiudiProgramma
  nsExec::Exec /TIMEOUT=20000 "powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -Command $\"Get-Process python, pythonw -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like '$INSTDIR\*' } | Stop-Process -Force$\""
  Pop $0
  Sleep 500
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Rilievo3D richiede Windows 10 o 11 a 64 bit." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Function Apri  ; passando da Esplora risorse il programma parte con i permessi normali, non da amministratore
  Exec '"$WINDIR\explorer.exe" "$SMPROGRAMS\Rilievo3D.lnk"'
FunctionEnd

Section
  SetShellVarContext all
  SetRegView 64
  !insertmacro ChiudiProgramma
  RMDir /r "$INSTDIR\python"
  SetOutPath "$INSTDIR"
  File /r "${CONTENUTO}\*"
  WriteUninstaller "$INSTDIR\Disinstalla.exe"
  SetOutPath "$INSTDIR\python"
  CreateShortcut "$SMPROGRAMS\Rilievo3D.lnk" "$INSTDIR\python\pythonw.exe" "-I -m rilievo3d" "$INSTDIR\rilievo3d.ico" 0 SW_SHOWNORMAL "" "Dalla scansione di una stanza ai disegni DWG"
  CreateShortcut "$DESKTOP\Rilievo3D.lnk" "$INSTDIR\python\pythonw.exe" "-I -m rilievo3d" "$INSTDIR\rilievo3d.ico" 0 SW_SHOWNORMAL "" "Dalla scansione di una stanza ai disegni DWG"
  ; Lascia arrivare al programma le letture dello scanner, e solo quelle.
  nsExec::Exec /TIMEOUT=20000 'netsh.exe advfirewall firewall delete rule name="Rilievo3D scanner"'
  Pop $0
  nsExec::Exec /TIMEOUT=20000 'netsh.exe advfirewall firewall add rule name="Rilievo3D scanner" dir=in action=allow protocol=UDP localport=6201 remoteip=192.168.1.62 profile=any program="$INSTDIR\python\pythonw.exe"'
  Pop $0
  WriteRegStr HKLM "${CHIAVE}" "DisplayName" "Rilievo3D"
  WriteRegStr HKLM "${CHIAVE}" "DisplayVersion" "${VERSIONE}"
  WriteRegStr HKLM "${CHIAVE}" "DisplayIcon" "$INSTDIR\rilievo3d.ico"
  WriteRegStr HKLM "${CHIAVE}" "UninstallString" '"$INSTDIR\Disinstalla.exe"'
  WriteRegStr HKLM "${CHIAVE}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKLM "${CHIAVE}" "NoModify" 1
  WriteRegDWORD HKLM "${CHIAVE}" "NoRepair" 1
SectionEnd

Section "Uninstall"  ; i progetti, nella cartella utente, restano
  SetShellVarContext all
  SetRegView 64
  !insertmacro ChiudiProgramma
  nsExec::Exec /TIMEOUT=60000 '"$INSTDIR\python\pythonw.exe" -I -m rilievo3d --togli-rete'
  Pop $0
  nsExec::Exec /TIMEOUT=20000 'netsh.exe advfirewall firewall delete rule name="Rilievo3D scanner"'
  Pop $0
  Delete "$SMPROGRAMS\Rilievo3D.lnk"
  Delete "$DESKTOP\Rilievo3D.lnk"
  RMDir /r "$INSTDIR\python"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\LICENZE.md"
  Delete "$INSTDIR\rilievo3d.ico"
  Delete "$INSTDIR\Disinstalla.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${CHIAVE}"
SectionEnd
