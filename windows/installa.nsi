; Installatore per Windows 10 e 11. Si installa per la persona che lo apre, senza bisogno dell'amministratore.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
Name "MexiA"
OutFile "${USCITA}"
InstallDir "$LOCALAPPDATA\Programs\MexiA"
RequestExecutionLevel user
!ifdef VELOCE
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
!endif
BrandingText "MexiA ${VERSIONE}"
VIProductVersion "${VERSIONE}.0"
VIAddVersionKey /LANG=1040 ProductName "MexiA"
VIAddVersionKey /LANG=1040 FileDescription "Installazione di MexiA"
VIAddVersionKey /LANG=1040 FileVersion "${VERSIONE}"
VIAddVersionKey /LANG=1040 LegalCopyright "S.I.A.B. Sagl"
VIAddVersionKey /LANG=1040 CompanyName "S.I.A.B. Sagl"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\MexiA"
!define MUI_ICON "${COSTRUZIONE}\mexia.ico"
!define MUI_UNICON "${COSTRUZIONE}\mexia.ico"
!define MUI_WELCOMEPAGE_TITLE "MexiA"
!define MUI_WELCOMEPAGE_TEXT "Ore, bollettini e appuntamenti della S.I.A.B. Sagl.$\r$\n$\r$\nInstallalo sul PC dell'ufficio che resta acceso: qui arrivano i dati dei telefoni e qui restano. Se MexiA c'è già viene aggiornato, e i dati non si toccano."
!define MUI_FINISHPAGE_TITLE "MexiA è installato"
!define MUI_FINISHPAGE_TEXT "Si apre dall'icona sul desktop. Quando chiudi la finestra resta acceso accanto all'orologio, per ricevere i dati dai telefoni."
!define MUI_FINISHPAGE_RUN "$INSTDIR\MexiA.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Apri MexiA adesso"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Italian"

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "MexiA richiede Windows 10 o 11 a 64 bit." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section
  ; Una versione aperta va chiusa, altrimenti i file sono occupati.
  IfFileExists "$INSTDIR\MexiA.exe" 0 +2
    ExecWait '"$INSTDIR\MexiA.exe" /chiudi'
  RMDir /r "$INSTDIR\web"
  SetOutPath "$INSTDIR"
  File /r "${COSTRUZIONE}\programma\*"
  WriteUninstaller "$INSTDIR\Disinstalla.exe"
  CreateShortcut "$DESKTOP\MexiA.lnk" "$INSTDIR\MexiA.exe"
  CreateShortcut "$SMPROGRAMS\MexiA.lnk" "$INSTDIR\MexiA.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MexiA" '"$INSTDIR\MexiA.exe" /sfondo'
  WriteRegStr HKCU "${REG}" "DisplayName" "MexiA"
  WriteRegStr HKCU "${REG}" "Publisher" "S.I.A.B. Sagl"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSIONE}"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\MexiA.exe"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Disinstalla.exe"'
  WriteRegStr HKCU "${REG}" "QuietUninstallString" '"$INSTDIR\Disinstalla.exe" /S'
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
SectionEnd

Section Uninstall
  ExecWait '"$INSTDIR\MexiA.exe" /chiudi'
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MexiA"
  DeleteRegKey HKCU "${REG}"
  DeleteRegKey HKCU "Software\MexiA"
  Delete "$DESKTOP\MexiA.lnk"
  Delete "$SMPROGRAMS\MexiA.lnk"
  RMDir /r "$INSTDIR\web"
  RMDir /r "$INSTDIR\licenze"
  Delete "$INSTDIR\MexiA.exe"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\cloudflared.exe"
  Delete "$INSTDIR\server.mjs"
  Delete "$INSTDIR\Disinstalla.exe"
  RMDir "$INSTDIR"
  RMDir /r "$LOCALAPPDATA\MexiA\finestra"
  ; I dati di lavoro restano: chi disinstalla per sbaglio non deve perdere le ore di nessuno.
  MessageBox MB_OK "MexiA è stato tolto. I dati (ore, bollettini e foto) sono rimasti in $LOCALAPPDATA\MexiA\dati: se non servono più, elimina quella cartella a mano." /SD IDOK
SectionEnd
