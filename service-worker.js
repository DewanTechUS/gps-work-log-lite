/* GPS Work Log Lite — service worker (offline support)
   Developed by Dewan Mahmud
   Bump CACHE_VERSION whenever any file in APP_SHELL changes. */
const CACHE_VERSION = 'v2.1.3';
const CACHE_NAME = `gps-work-log-lite-${CACHE_VERSION}`;
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './report.css',
  './script.js',
  './manifest.webmanifest',
  './privacy.html',
  './support.html',
  './assets/app-logo.png',
  './assets/favicon-64.png',
  './assets/apple-touch-icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('gps-work-log-lite') && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle this app's own files. Map/geocoding requests always go to the network.
  if (url.origin !== self.location.origin) return;

  // Pages: network first so updates arrive quickly, cached copy when offline.
  // Each page is cached under its own URL (query strings such as ?open=report are ignored).
  if (req.mode === 'navigate') {
    const pageKey = url.origin + url.pathname;
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(pageKey, copy)); }
          return res;
        })
        .catch(() => caches.match(pageKey, { ignoreSearch: true })
          .then(r => r || caches.match('./index.html'))
          .then(r => r || caches.match('./')))
    );
    return;
  }

  // Static files: serve from cache immediately, refresh the cache in the background.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(req, copy)); }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// Focus the app when a notification is tapped.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) { if ('focus' in client) return client.focus(); }
      return self.clients.openWindow ? self.clients.openWindow('./') : undefined;
    })
  );
});
