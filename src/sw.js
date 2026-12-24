// Tiene il programma sul dispositivo: si apre anche senza internet. Un file nuovo sul sito cambia la versione e lo sostituisce.
const V = 'v3d-/*VERSIONE*/', FILES = ['./', 'Visualizzatore3D.html', 'app/manifest.webmanifest', 'app/icona-180.png', 'app/icona-192.png', 'app/icona-512.png'];
addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('v3d-') && n !== V).map((n) => caches.delete(n)))).then(() => clients.claim())));
addEventListener('fetch', (e) => { if (e.request.method === 'GET') e.respondWith(caches.open(V).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r ?? fetch(e.request))); });
