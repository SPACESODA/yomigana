const CACHE_NAME = 'yomu-v18';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './yomu.js',
  './speech.js',
  './yomigana-setup.js',
  './yomigana-overrides.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  '../src/yomigana.css',
  '../dist/offline/kuromoji-dict.js',
  '../dist/offline/runtime.js'
];

self.addEventListener('install', (event) => {
  // A failed precache must fail installation: activating anyway would delete
  // the previous cache and leave the app without its offline assets.
  // `reload` bypasses the HTTP cache so a release never precaches stale files.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // For HTML navigation: Network-First with Cache Fallback.
  // When online, installed PWAs fetch the newest version from the network.
  // When offline, fall back to the cached index.html.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match('./index.html').then((res) => res || caches.match('./')))
    );
    return;
  }

  // The large offline runtime and dictionary change only with a release, which
  // also changes CACHE_NAME: serve them cache-first instead of re-downloading
  // ~24 MB in the background on every visit.
  if (url.pathname.includes('/dist/offline/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return response;
      }))
    );
    return;
  }

  // For static assets: Stale-While-Revalidate with Cache Fallback.
  // Serve from cache immediately for instant offline loading; update in background when online.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        fetch(event.request)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(event.request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return response;
      });
    })
  );
});
