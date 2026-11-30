// Caches the app shell only. Account data and /api responses are never cached.
const CACHE = 'listennote-v2';
const SHELL = ['/', '/index.html', '/styles.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/fonts/inter-latin-wght-normal.woff2',
  '/js/theme.js', '/js/app.js', '/js/api.js', '/js/ui.js', '/js/queue.js', '/js/recorder.js', '/js/options.js', '/js/account.js', '/js/download.js', '/js/summarizer.js',
  '/js/views/landing.js', '/js/views/dashboard.js', '/js/views/new.js', '/js/views/settings.js', '/js/views/pricing.js', '/js/views/listen.js', '/js/views/notes.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first, so a new deployment shows immediately; cache only when offline.
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('/index.html'))));
});
