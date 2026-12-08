const CACHE = 'gymtracker-v28';
const STATIC = [
  '/',
  '/index.html',
  '/login.html',
  '/profile.html',
  '/workout.html',
  '/exercises.html',
  '/history.html',
  '/measurements.html',
  '/nutrition.html',
  '/exercise-stats.html',
  '/assessment.html',
  '/coaching.html',
  '/js/coaching.js',
  '/css/style.css',
  '/js/api.js',
  '/js/cache.js',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(STATIC)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // API calls: network first, no caching
  if (url.pathname.startsWith('/api/')) return;

  // Static assets: cache first, fallback to network
  e.respondWith(
    caches.match(e.request).then(cached => {
      const fetchPromise = fetch(e.request).then(res => {
        if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone()));
        return res;
      });
      return cached || fetchPromise;
    })
  );
});
