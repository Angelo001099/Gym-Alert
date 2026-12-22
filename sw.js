// KENSEI senza rete: la pagina e il codice arrivano dalla rete quando c'è (così gli aggiornamenti si vedono subito) e dalla copia
// salvata quando non c'è; motore MediaPipe, modello del corpo e caratteri, che non cambiano mai, sempre dalla copia.
const CACHE = 'kensei-1', FIXED = u => /\/vendor\//.test(u.pathname) || (u.host === 'storage.googleapis.com' && u.pathname.startsWith('/mediapipe-models/')) || /^fonts\.(googleapis|gstatic)\.com$/.test(u.host);
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', 'js/app.js', 'js/engine.js', 'js/segment.js', 'js/dropbox.js', 'js/voice.js', 'manifest.webmanifest', 'icon.png']))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), fixed = FIXED(u); if (e.request.method !== 'GET' || (!fixed && u.origin !== location.origin)) return;
  const key = fixed ? e.request : u.origin + u.pathname;
  // no-cache: chiede sempre se c'è una versione più nuova, così pagina e codice non restano mai di due versioni diverse
  const net = () => (fixed ? fetch(e.request) : fetch(e.request.url, { cache: 'no-cache' })).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(key, c))); } return r; });
  e.respondWith(caches.match(key).then(hit => fixed ? hit || net() : net().catch(() => hit || Response.error())));
});
