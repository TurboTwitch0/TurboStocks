const CACHE = 'turbo-shell-home-skyline';
const SHELL = ['/workspace-store.js', '/bootstrap.js', '/', '/styles.css', '/app.js', '/study-journal.js', '/study-chart.js', '/trade-history.js', '/ui.js', '/paper-engine.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/turbo-mark.svg', '/images/manhattan-night.webp', '/vendor/lightweight-charts.js', '/vendor/virtual-core.js'];
self.addEventListener('install', event => {event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));});
self.addEventListener('activate', event => {event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('turbo-shell-') && key !== CACHE).map(key => caches.delete(key)))));});
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || !SHELL.includes(url.pathname)) return;
    // Network-first shell only. No cached quotes, news, external scripts or account responses.
    event.respondWith(fetch(event.request).then(response => {
        // Shell query strings select browser views or bust the network cache, not different assets.
        // Refresh the same key used by installation and offline lookup, keeping one copy per path.
        if (response.ok) event.waitUntil(caches.open(CACHE).then(cache => cache.put(url.pathname,response.clone())));
        return response;
    }).catch(() => caches.open(CACHE).then(cache => cache.match(url.pathname))));
});


