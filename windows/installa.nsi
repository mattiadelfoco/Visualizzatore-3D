; Installatore per Windows 10 e 11. Si installa per la persona che lo apre, senza bisogno dell'amministratore.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
Name "IdroOre"
OutFile "${USCITA}"
InstallDir "$LOCALAPPDATA\Programs\IdroOre"
RequestExecutionLevel user
!ifdef VELOCE
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
!endif
BrandingText "IdroOre ${VERSIONE}"
VIProductVersion "${VERSIONE}.0"
VIAddVersionKey /LANG=1040 ProductName "IdroOre"
VIAddVersionKey /LANG=1040 FileDescription "Installazione di IdroOre"
VIAddVersionKey /LANG=1040 FileVersion "${VERSIONE}"
VIAddVersionKey /LANG=1040 LegalCopyright ""
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\IdroOre"
!define MUI_ICON "${COSTRUZIONE}\idroore.ico"
!define MUI_UNICON "${COSTRUZIONE}\idroore.ico"
!define MUI_WELCOMEPAGE_TITLE "IdroOre"
!define MUI_WELCOMEPAGE_TEXT "Ore, bollettini e appuntamenti della ditta.$\r$\n$\r$\nInstallalo sul PC dell'ufficio che resta acceso: qui arrivano i dati dei telefoni e qui restano. Se IdroOre c'è già viene aggiornato, e i dati non si toccano."
!define MUI_FINISHPAGE_TITLE "IdroOre è installato"
!define MUI_FINISHPAGE_TEXT "Si apre dall'icona sul desktop. Quando chiudi la finestra resta acceso accanto all'orologio, per ricevere i dati dai telefoni."
!define MUI_FINISHPAGE_RUN "$INSTDIR\IdroOre.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Apri IdroOre adesso"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Italian"

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "IdroOre richiede Windows 10 o 11 a 64 bit." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section
  ; Una versione aperta va chiusa, altrimenti i file sono occupati.
  IfFileExists "$INSTDIR\IdroOre.exe" 0 +2
    ExecWait '"$INSTDIR\IdroOre.exe" /chiudi'
  RMDir /r "$INSTDIR\web"
  SetOutPath "$INSTDIR"
  File /r "${COSTRUZIONE}\programma\*"
  WriteUninstaller "$INSTDIR\Disinstalla.exe"
  CreateShortcut "$DESKTOP\IdroOre.lnk" "$INSTDIR\IdroOre.exe"
  CreateShortcut "$SMPROGRAMS\IdroOre.lnk" "$INSTDIR\IdroOre.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IdroOre" '"$INSTDIR\IdroOre.exe" /sfondo'
  WriteRegStr HKCU "${REG}" "DisplayName" "IdroOre"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSIONE}"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\IdroOre.exe"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Disinstalla.exe"'
  WriteRegStr HKCU "${REG}" "QuietUninstallString" '"$INSTDIR\Disinstalla.exe" /S'
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
SectionEnd

Section Uninstall
  ExecWait '"$INSTDIR\IdroOre.exe" /chiudi'
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IdroOre"
  DeleteRegKey HKCU "${REG}"
  DeleteRegKey HKCU "Software\IdroOre"
  Delete "$DESKTOP\IdroOre.lnk"
  Delete "$SMPROGRAMS\IdroOre.lnk"
  RMDir /r "$INSTDIR\web"
  RMDir /r "$INSTDIR\licenze"
  Delete "$INSTDIR\IdroOre.exe"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\cloudflared.exe"
  Delete "$INSTDIR\server.mjs"
  Delete "$INSTDIR\Disinstalla.exe"
  RMDir "$INSTDIR"
  RMDir /r "$LOCALAPPDATA\IdroOre\finestra"
  ; I dati di lavoro restano: chi disinstalla per sbaglio non deve perdere le ore di nessuno.
  MessageBox MB_OK "IdroOre è stato tolto. I dati (ore, bollettini e foto) sono rimasti in $LOCALAPPDATA\IdroOre\dati: se non servono più, elimina quella cartella a mano." /SD IDOK
SectionEnd
