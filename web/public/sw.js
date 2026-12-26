// Fa aprire l'app anche senza rete (cantine, locali caldaia). I bollettini in attesa stanno in IndexedDB, non qui.
const APP = 'app-v3', DATI = 'dati-v3';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(APP).then((c) => c.addAll(['/', '/icona.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== APP && x !== DATI).map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('message', (e) => { if (e.data === 'esci') e.waitUntil(caches.delete(DATI)); });

const OFFLINE_API = /^\/api\/(io|stato|oggi|clienti|impianti|commesse|interventi|mensile|assenze|scadenze|bollettini|cartelle|modello)(\/|\?|$)/;
const conLimite = (req, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('lento')), ms); fetch(req).then((r) => { clearTimeout(t); ok(r); }, no); });
// A PC dell'ufficio spento non manca la rete: risponde Cloudflare con una sua pagina di errore (502, 530). Per chi lavora è lo stesso.
const spento = (r) => { if (r.status >= 500) throw new Error('spento'); return r; };

self.addEventListener('fetch', (e) => {
  const { request: r } = e, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(conLimite(r, 6000).then(spento).then((x) => { if (x.ok) { const y = x.clone(); e.waitUntil(caches.open(APP).then((c) => c.put('/', y))); } return x; }).catch(async (err) => (await caches.match('/')) || fetch(r).catch(() => Promise.reject(err))));
  } else if (/^\/(assets|pdfjs)\//.test(u.pathname)) {
    e.respondWith(caches.match(r).then((x) => x || fetch(r).then((y) => { if (y.ok) { const z = y.clone(); e.waitUntil(caches.open(APP).then((c) => c.put(r, z))); } return y; })));
  } else if (OFFLINE_API.test(u.pathname) && !/\/(pdf|excel)$/.test(u.pathname)) {
    e.respondWith(fetch(r).then(spento).then((x) => { if (x.ok) { const y = x.clone(); e.waitUntil(caches.open(DATI).then((c) => c.put(r, y))); } return x; }).catch(async (err) => (await caches.match(r)) || Promise.reject(err)));
  }
});
