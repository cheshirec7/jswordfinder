'use strict';

// Bump APP_CACHE on every release. Bump WORDLIST_CACHE when the word lists change
// (lists are also refreshed in the background, so a bump just makes it immediate).
const APP_CACHE = 'jswordfinder-app-v5';
const WORDLIST_CACHE = 'jswordfinder-wordlists-v1';
const FONT_CACHE = 'jswordfinder-fonts-v1';

const APP_SHELL = [
    '/',
    '/index.html',
    '/css/styles.css',
    '/js/engine.js',
    '/js/search-worker.js',
    '/js/wordfinder.js',
    '/favicons/manifest.json'
];

// How long to wait for the network before showing a cached page.
const NAV_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(APP_CACHE)
            // 'reload' skips the HTTP cache so a new release never caches stale files
            .then((cache) => cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' }))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    const keep = new Set([APP_CACHE, WORDLIST_CACHE, FONT_CACHE]);
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

function isCacheable(res) {
    // Font CSS loads without CORS, so its response is opaque (status 0) but still usable
    return res && (res.ok || res.type === 'opaque');
}

// Serve from cache at once; fetch a fresh copy in the background for next time.
function staleWhileRevalidate(event, cacheName) {
    const req = event.request;
    return caches.open(cacheName).then((cache) =>
        cache.match(req).then((cached) => {
            const refresh = fetch(req).then((res) => {
                if (isCacheable(res)) return cache.put(req, res.clone()).then(() => res);
                return res;
            });
            if (cached) {
                event.waitUntil(refresh.catch(() => {}));
                return cached;
            }
            return refresh;
        })
    );
}

function cacheFirst(req, cacheName) {
    return caches.open(cacheName).then((cache) =>
        cache.match(req).then((cached) => cached || fetch(req).then((res) => {
            if (isCacheable(res)) cache.put(req, res.clone());
            return res;
        }))
    );
}

// App shell: network first so every file comes from the same release; cache when offline.
// Page loads such as /?q=abc are keyed by path only, so shared links work offline
// and each query does not add its own cache entry.
function networkFirst(req, url) {
    const isNavigation = req.mode === 'navigate';
    const cacheKey = isNavigation ? url.pathname : req;

    return caches.open(APP_CACHE).then((cache) => {
        const fromCache = () => cache.match(cacheKey)
            .then((hit) => hit || (isNavigation ? cache.match('/index.html') : undefined));

        const network = fetch(req, isNavigation ? undefined : { cache: 'no-cache' }).then((res) => {
            if (res.ok) cache.put(cacheKey, res.clone());
            return res;
        });

        const withFallback = network.catch(() => fromCache().then((hit) => hit || Response.error()));
        if (!isNavigation) return withFallback;

        // On a slow connection, show the cached page instead of waiting indefinitely
        const timeout = new Promise((resolve) => {
            setTimeout(() => fromCache().then((hit) => { if (hit) resolve(hit); }), NAV_TIMEOUT_MS);
        });
        return Promise.race([withFallback, timeout]);
    });
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);

    if (url.origin === 'https://fonts.gstatic.com') {
        event.respondWith(cacheFirst(req, FONT_CACHE));
        return;
    }
    if (url.origin === 'https://fonts.googleapis.com') {
        event.respondWith(staleWhileRevalidate(event, FONT_CACHE));
        return;
    }
    if (url.origin !== self.location.origin) return;

    if (url.pathname.startsWith('/wordlists/')) {
        event.respondWith(staleWhileRevalidate(event, WORDLIST_CACHE));
        return;
    }

    event.respondWith(networkFirst(req, url));
});
