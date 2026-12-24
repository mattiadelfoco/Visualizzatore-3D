// IdroOre.exe: l'icona accanto all'orologio. Tiene acceso il programma vero (node.exe con server.mjs),
// lo riavvia se si ferma e apre la finestra. Opzioni: /sfondo parte senza finestra, /chiudi ferma quello aperto.
#define _WIN32_WINNT 0x0A00
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <stdio.h>
#include <wchar.h>

#define PORTA 47310
#define PORTA_FUORI 47311
#define LUNGO 1024
#define WM_VASSOIO (WM_APP + 1)
#define WM_APRI (WM_APP + 2)
#define WM_PRONTO (WM_APP + 3)
#define WM_FERMO (WM_APP + 4)
enum { M_APRI = 1, M_CARTELLA, M_AVVIO, M_SVEGLIO, M_CHIUDI };

static const wchar_t *CLASSE = L"IdroOreVassoio", *RUN = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", *CHIAVE = L"Software\\IdroOre";
static wchar_t qui[LUNGO], casa[LUNGO], dati[LUNGO];
static HWND finestra;
static HANDLE lavoro, processo, canale;
static volatile LONG chiudendo;
static BOOL aprire, pronto;
static UINT rinascita;

static void metti(wchar_t *dove, const wchar_t *formato, ...) { va_list a; va_start(a, formato); _vsnwprintf(dove, LUNGO - 1, formato, a); dove[LUNGO - 1] = 0; va_end(a); }
static BOOL esiste(const wchar_t *f) { return GetFileAttributesW(f) != INVALID_FILE_ATTRIBUTES; }

/** Il programma risponde sulla sua porta? */
static BOOL risponde(void) {
  SOCKET s = socket(AF_INET, SOCK_STREAM, 0);
  if (s == INVALID_SOCKET) return FALSE;
  struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(PORTA) };
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  DWORD attesa = 3000;
  setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (char *)&attesa, sizeof attesa);
  char r[2048] = "";
  int n = 0, tot = 0;
  if (connect(s, (struct sockaddr *)&a, sizeof a) == 0) {
    const char *q = "GET /salute HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n";
    send(s, q, (int)strlen(q), 0);
    while (tot < (int)sizeof r - 1 && (n = recv(s, r + tot, (int)sizeof r - 1 - tot, 0)) > 0) tot += n;
    r[tot] = 0;
  }
  closesocket(s);
  return strstr(r, "\"ok\":true") != NULL;
}

/** Percorso di un browser che sa aprire una pagina come programma, con finestra e icona sue. */
static BOOL browser(wchar_t *f) {
  const wchar_t *nomi[] = { L"msedge.exe", L"chrome.exe" };
  HKEY radici[] = { HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER };
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
    wchar_t k[LUNGO];
    DWORD n = LUNGO * sizeof(wchar_t);
    metti(k, L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\%ls", nomi[i]);
    if (RegGetValueW(radici[j], k, NULL, RRF_RT_REG_SZ, NULL, f, &n) == ERROR_SUCCESS && esiste(f)) return TRUE;
  }
  return FALSE;
}
static void apri(void) {
  if (!pronto) { aprire = TRUE; return; }
  wchar_t f[LUNGO], c[LUNGO * 2], indirizzo[64];
  metti(indirizzo, L"http://localhost:%d/", PORTA);
  if (browser(f)) {
    _snwprintf(c, LUNGO * 2, L"\"%ls\" --app=%ls --user-data-dir=\"%ls\\finestra\" --no-first-run --no-default-browser-check --window-size=1280,860", f, indirizzo, casa);
    STARTUPINFOW s = { .cb = sizeof s };
    PROCESS_INFORMATION p;
    if (CreateProcessW(f, c, NULL, NULL, FALSE, 0, NULL, NULL, &s, &p)) { AllowSetForegroundWindow(p.dwProcessId); CloseHandle(p.hThread); CloseHandle(p.hProcess); return; }
  }
  ShellExecuteW(NULL, L"open", indirizzo, NULL, NULL, SW_SHOWNORMAL);
}

/** Avvia node.exe. Quello che scrive finisce nel registro; il canale serve a dirgli di chiudere. */
static BOOL avvia(void) {
  wchar_t c[LUNGO * 2], f[LUNGO], n[32];
  metti(f, L"%ls\\registro.log", casa);
  WIN32_FILE_ATTRIBUTE_DATA info;
  if (GetFileAttributesExW(f, GetFileExInfoStandard, &info) && info.nFileSizeLow > 5000000) DeleteFileW(f);
  SECURITY_ATTRIBUTES ereditato = { sizeof ereditato, NULL, TRUE };
  HANDLE log = CreateFileW(f, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, &ereditato, OPEN_ALWAYS, 0, NULL), leggi = NULL;
  if (!CreatePipe(&leggi, &canale, &ereditato, 0)) return FALSE;
  SetHandleInformation(canale, HANDLE_FLAG_INHERIT, 0);
  SetEnvironmentVariableW(L"DATI", dati);
  metti(n, L"%d", PORTA); SetEnvironmentVariableW(L"PORTA", n);
  metti(n, L"%d", PORTA_FUORI); SetEnvironmentVariableW(L"PORTA_FUORI", n);
  SetEnvironmentVariableW(L"ASCOLTO", L"127.0.0.1");
  SetEnvironmentVariableW(L"CHIUDI_CON_STDIN", L"1");
  SetEnvironmentVariableW(L"NODE_ENV", L"production");
  SetEnvironmentVariableW(L"NODE_OPTIONS", NULL);
  metti(f, L"%ls\\web", qui); SetEnvironmentVariableW(L"PAGINE", f);
  metti(f, L"%ls\\cloudflared.exe", qui); SetEnvironmentVariableW(L"CLOUDFLARED", f);
  metti(f, L"%ls\\node.exe", qui);
  _snwprintf(c, LUNGO * 2, L"\"%ls\" --disable-warning=ExperimentalWarning \"%ls\\server.mjs\"", f, qui);
  STARTUPINFOW s = { .cb = sizeof s, .dwFlags = STARTF_USESTDHANDLES, .hStdInput = leggi, .hStdOutput = log, .hStdError = log };
  PROCESS_INFORMATION p;
  BOOL ok = CreateProcessW(f, c, NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED, NULL, qui, &s, &p);
  CloseHandle(leggi);
  if (log != INVALID_HANDLE_VALUE) CloseHandle(log);
  if (!ok) { CloseHandle(canale); canale = NULL; return FALSE; }
  AssignProcessToJobObject(lavoro, p.hProcess);
  ResumeThread(p.hThread);
  CloseHandle(p.hThread);
  processo = p.hProcess;
  return TRUE;
}

/** Sta a guardare: avvisa quando il programma è pronto e lo riavvia se si ferma. */
static DWORD WINAPI guardia(void *x) {
  (void)x;
  int cadute = 0;
  while (!chiudendo) {
    if (!avvia()) { PostMessageW(finestra, WM_FERMO, 0, 0); return 0; }
    DWORD inizio = GetTickCount();
    BOOL detto = FALSE;
    while (WaitForSingleObject(processo, detto ? INFINITE : 300) == WAIT_TIMEOUT)
      if (!detto && risponde()) { detto = TRUE; PostMessageW(finestra, WM_PRONTO, 0, 0); }
    CloseHandle(canale); canale = NULL;
    if (chiudendo) break;
    cadute = GetTickCount() - inizio > 60000 ? 1 : cadute + 1;
    if (cadute >= 4) { PostMessageW(finestra, WM_FERMO, 0, 0); return 0; }
    Sleep(2000);
  }
  return 0;
}

static void icona(DWORD azione) {
  NOTIFYICONDATAW n = { .cbSize = sizeof n, .hWnd = finestra, .uID = 1, .uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP, .uCallbackMessage = WM_VASSOIO };
  n.hIcon = LoadIconW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(1));
  wcscpy(n.szTip, L"IdroOre: riceve i dati dai telefoni");
  Shell_NotifyIconW(azione, &n);
}
static BOOL spuntato(const wchar_t *k, const wchar_t *v) { return RegGetValueW(HKEY_CURRENT_USER, k, v, RRF_RT_ANY, NULL, NULL, NULL) == ERROR_SUCCESS; }
static BOOL sveglio(void) { return !spuntato(CHIAVE, L"PuoDormire"); }
static void applicaSveglio(void) { SetThreadExecutionState(ES_CONTINUOUS | (sveglio() ? ES_SYSTEM_REQUIRED : 0)); }

static void menu(void) {
  HMENU m = CreatePopupMenu();
  AppendMenuW(m, MF_STRING, M_APRI, L"Apri IdroOre");
  AppendMenuW(m, MF_STRING, M_CARTELLA, L"Apri la cartella dei dati");
  AppendMenuW(m, MF_SEPARATOR, 0, NULL);
  AppendMenuW(m, MF_STRING | (spuntato(RUN, L"IdroOre") ? MF_CHECKED : 0), M_AVVIO, L"Parti insieme a Windows");
  AppendMenuW(m, MF_STRING | (sveglio() ? MF_CHECKED : 0), M_SVEGLIO, L"Non far addormentare il PC");
  AppendMenuW(m, MF_SEPARATOR, 0, NULL);
  AppendMenuW(m, MF_STRING, M_CHIUDI, L"Chiudi IdroOre");
  SetMenuDefaultItem(m, M_APRI, FALSE);
  POINT p;
  GetCursorPos(&p);
  SetForegroundWindow(finestra);
  TrackPopupMenu(m, TPM_RIGHTBUTTON, p.x, p.y, 0, finestra, NULL);
  DestroyMenu(m);
}
static void scegli(int cosa) {
  HKEY k;
  wchar_t c[LUNGO];
  switch (cosa) {
    case M_APRI: apri(); break;
    case M_CARTELLA: ShellExecuteW(NULL, L"open", dati, NULL, NULL, SW_SHOWNORMAL); break;
    case M_AVVIO:
      if (spuntato(RUN, L"IdroOre")) RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, L"IdroOre");
      else { metti(c, L"\"%ls\\IdroOre.exe\" /sfondo", qui); RegSetKeyValueW(HKEY_CURRENT_USER, RUN, L"IdroOre", REG_SZ, c, (DWORD)((wcslen(c) + 1) * sizeof(wchar_t))); }
      break;
    case M_SVEGLIO:
      if (RegCreateKeyW(HKEY_CURRENT_USER, CHIAVE, &k) == ERROR_SUCCESS) {
        if (sveglio()) RegSetValueExW(k, L"PuoDormire", 0, REG_SZ, (BYTE *)L"1", 4); else RegDeleteValueW(k, L"PuoDormire");
        RegCloseKey(k);
      }
      applicaSveglio();
      break;
    case M_CHIUDI:
      if (MessageBoxW(finestra, L"Se chiudi IdroOre i telefoni non possono più mandare i dati a questo PC finché non lo riapri. Nel frattempo i dati restano sui telefoni.\n\nVuoi chiuderlo?", L"IdroOre", MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2) == IDYES) DestroyWindow(finestra);
  }
}

static LRESULT CALLBACK messaggi(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (m == rinascita && rinascita) { icona(NIM_ADD); return 0; }
  switch (m) {
    case WM_VASSOIO: if (LOWORD(l) == WM_RBUTTONUP) menu(); else if (LOWORD(l) == WM_LBUTTONUP) apri(); return 0;
    case WM_COMMAND: scegli(LOWORD(w)); return 0;
    case WM_APRI: apri(); return 0;
    case WM_PRONTO: pronto = TRUE; if (aprire) { aprire = FALSE; apri(); } return 0;
    case WM_FERMO: {
      wchar_t t[LUNGO];
      pronto = FALSE;
      metti(t, L"IdroOre non riesce a partire. Forse un altro programma usa la stessa porta (%d), oppure manca un file: prova a riavviare il PC o a installarlo di nuovo. I dati non si toccano.\n\nI dettagli sono in %ls\\registro.log", PORTA, casa);
      MessageBoxW(h, t, L"IdroOre", MB_OK | MB_ICONERROR);
      DestroyWindow(h);
      return 0;
    }
    case WM_CLOSE: case WM_ENDSESSION: if (m == WM_CLOSE || w) DestroyWindow(h); return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
  }
  return DefWindowProcW(h, m, w, l);
}

int WINAPI wWinMain(HINSTANCE io, HINSTANCE prima, PWSTR argomenti, int mostra) {
  (void)prima; (void)mostra;
  BOOL chiudi = wcsstr(argomenti, L"/chiudi") != NULL, sfondo = wcsstr(argomenti, L"/sfondo") != NULL;
  HANDLE unico = CreateMutexW(NULL, FALSE, L"Local\\IdroOre");
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND altra = FindWindowW(CLASSE, NULL);
    if (altra) {
      DWORD pid;
      GetWindowThreadProcessId(altra, &pid);
      if (chiudi) { HANDLE p = OpenProcess(SYNCHRONIZE, FALSE, pid); PostMessageW(altra, WM_CLOSE, 0, 0); if (p) { WaitForSingleObject(p, 15000); CloseHandle(p); } }
      else if (!sfondo) { AllowSetForegroundWindow(pid); PostMessageW(altra, WM_APRI, 0, 0); }
    }
    return 0;
  }
  if (chiudi) return 0;

  GetModuleFileNameW(NULL, qui, LUNGO);
  *wcsrchr(qui, L'\\') = 0;
  wchar_t *locale;
  if (SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, NULL, &locale) != S_OK) return 1;
  metti(casa, L"%ls\\IdroOre", locale);
  metti(dati, L"%ls\\dati", casa);
  CoTaskMemFree(locale);
  SHCreateDirectoryExW(NULL, dati, NULL);

  WSADATA rete;
  WSAStartup(MAKEWORD(2, 2), &rete);
  // Se questo processo finisce, anche male, Windows chiude anche node e cloudflared.
  lavoro = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limiti = { 0 };
  limiti.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(lavoro, JobObjectExtendedLimitInformation, &limiti, sizeof limiti);

  WNDCLASSW c = { .lpfnWndProc = messaggi, .hInstance = io, .lpszClassName = CLASSE };
  RegisterClassW(&c);
  finestra = CreateWindowExW(0, CLASSE, L"IdroOre", 0, 0, 0, 0, 0, NULL, NULL, io, NULL);
  rinascita = RegisterWindowMessageW(L"TaskbarCreated");
  icona(NIM_ADD);
  applicaSveglio();
  aprire = !sfondo;
  HANDLE g = CreateThread(NULL, 0, guardia, NULL, 0, NULL);

  MSG m;
  while (GetMessageW(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }

  InterlockedExchange(&chiudendo, 1);
  icona(NIM_DELETE);
  if (canale) { HANDLE x = canale; canale = NULL; CloseHandle(x); }
  WaitForSingleObject(g, 6000);
  CloseHandle(lavoro);
  ReleaseMutex(unico);
  return 0;
}
