const VERSION = 'gdg-recap-web-6';
const assets = [
  './', './index.html', './studio.css?v=1.0.6', './studio.mjs?v=1.0.6', './selection.mjs?v=1.0.6',
  './gdg-mark.png', './apple-touch-icon.png', './manifest.webmanifest'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(assets)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('gdg-recap-web-') && key !== VERSION)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !assets.some(path =>
    new URL(path, self.registration.scope).href === request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const response = await fetch(request);
      if (response.ok) {
        try { await cache.put(request, response.clone()); } catch {}
        return response;
      }
    } catch {
      // Use the app shell saved during the first successful online visit.
    }
    return await cache.match(request) ?? Response.error();
  })());
});
