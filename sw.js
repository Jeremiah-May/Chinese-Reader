const VERSION = 'reader-v10';
const ASSETS = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'vendor/ts-fsrs.js',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'fonts/source-serif-4-latin-400-normal.woff2',
  'fonts/source-serif-4-latin-ext-400-normal.woff2',
  'fonts/source-serif-4-latin-400-italic.woff2',
  'fonts/source-serif-4-latin-ext-400-italic.woff2',
  'fonts/source-serif-4-latin-600-normal.woff2',
  'fonts/source-serif-4-latin-ext-600-normal.woff2',
  'fonts/source-sans-3-latin-400-normal.woff2',
  'fonts/source-sans-3-latin-ext-400-normal.woff2',
  'fonts/source-sans-3-latin-600-normal.woff2',
  'fonts/source-sans-3-latin-ext-600-normal.woff2',
];

self.addEventListener('install', (e) => {
  // The app shell must cache for the install to succeed. The large dictionary is cached
  // separately so a dropped download doesn't block the install; the page retries it.
  e.waitUntil(caches.open(VERSION).then(async (c) => {
    await c.addAll(ASSETS);
    try {
      const old = await caches.match('data/cedict.txt');
      if (old) await c.put('data/cedict.txt', old);
      else await c.add('data/cedict.txt');
    } catch (err) { /* fetched again on first use */ }
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first: the app works fully offline once installed. Bump VERSION to ship an update.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match('index.html')))
  );
});
