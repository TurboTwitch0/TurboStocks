const CACHE = 'turbo-shell-market-desk-v5';
const SHELL = ['/market-clock.js','/market-context.js','/briefing.js','/icons/ui.svg', '/images/manhattan-night.webp','/images/manhattan-dawn.webp','/images/manhattan-day.webp', '/vendor/companies.svg', '/vendor/dm-sans.woff2', '/workspace-store.js', '/bootstrap.js', '/', '/styles.css', '/app.js', '/study-journal.js', '/study-chart.js', '/trade-history.js', '/ui.js', '/paper-engine.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/turbo-mark.svg', '/vendor/lightweight-charts.js', '/vendor/virtual-core.js'];
self.addEventListener('install', event => {event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));});
self.addEventListener('activate', event => {
    // The first page may go offline immediately after installation. Adopt it
    // once this shell is complete, keeping the normal wait for old tabs on updates.
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('turbo-shell-') && key !== CACHE).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});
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


