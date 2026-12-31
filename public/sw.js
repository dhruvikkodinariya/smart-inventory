const CACHE_NAME = 'stocksense-shell-v11';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/home.html',
  '/dashboard.html',
  '/inventory.html',
  '/sales.html',
  '/billing.html',
  '/analytics.html',
  '/reports.html',
  '/notices.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/css/main.css',
  '/css/dashboard.css',
  '/css/tables.css',
  '/js/firebase-client-config.js',
  '/js/i18n.js',
  '/js/components.js',
  '/js/ui.js',
  '/js/measurements.js',
  '/js/api.js',
  '/js/auth.js',
  '/js/home.js',
  '/js/charts.js',
  '/js/dashboard.js',
  '/js/inventory.js',
  '/js/sales.js',
  '/js/billing.js',
  '/js/analytics.js',
  '/js/reports.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache authenticated API calls or Netlify function responses
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) {
    return;
  }

  // Only cache same-origin static assets; network-first so updates land quickly
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html')))
    );
  }
});
