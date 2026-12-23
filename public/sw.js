const CACHE_PREFIX = 'spot-ghost-buses-';
const CACHE_NAME = 'spot-ghost-buses-v32';
const APP_SHELL = [
  '/',
  '/styles.css',
  '/app.js',
  '/outbox.js',
  '/manifest.webmanifest',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/icon-maskable-512.png',
  '/assets/apple-touch-icon.png'
];
const CACHE_FIRST_ASSETS = new Set([
  ...APP_SHELL.filter(path => path.startsWith('/assets/')),
  '/assets/stencil-storm.webp'
]);
const RUNTIME_PUBLIC_PAGES = new Set([
  '/dashboard',
  '/dashboard.html',
  '/dashboard.js',
  '/privacy',
  '/privacy.html'
]);
const STALE_WHILE_REVALIDATE = new Set(['/api/routes', '/api/stops/catalogue']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL.map(path => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const appNavigation = request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname);
  const cacheFirst = CACHE_FIRST_ASSETS.has(url.pathname);
  const swr = !url.search && STALE_WHILE_REVALIDATE.has(url.pathname);
  const runtimePublic = !url.search && RUNTIME_PUBLIC_PAGES.has(url.pathname);
  const cacheable = !url.search && (APP_SHELL.includes(url.pathname) || cacheFirst || swr || runtimePublic);
  if (!appNavigation && !cacheable) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (cacheable && cacheFirst) {
      const cached = await cache.match(request);
      if (cached) return cached;
    }
    if (swr) {
      const cached = await cache.match(request);
      const networkFetch = fetch(request)
        .then(res => {
          if (res.ok) void cache.put(request, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return (await networkFetch) || Response.error();
    }
    try {
      const res = await fetch(request);
      if (res.ok && cacheable) {
        await cache.put(request, res.clone()).catch(() => {});
      }
      return res;
    } catch {
      return (await cache.match(appNavigation ? '/' : request)) || Response.error();
    }
  })());
});

self.addEventListener('sync', (event) => {
  if (event.tag !== 'sgb-outbox-sync') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: 'sgb-sync-outbox' });
      }
    })
  );
});
