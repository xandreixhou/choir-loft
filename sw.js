/*
 * Offline support for the web version (laptop / iPad). Network first, so an update reaches people as soon
 * as they are online; the last copy is kept so the app still opens without internet.
 * The member data is not here: it lives in the browser's IndexedDB, never on the website.
 */
const CACHE = "choirloft";
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match("./"))));
});
