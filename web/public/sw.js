// Сначала сеть, без неё — кэш. Музыка лежит в IndexedDB и сюда не попадает.
const CACHE = "mytunes-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    try {
      const res = await fetch(r);
      if (res.status === 200) cache.put(r, res.clone());
      return res;
    } catch {
      return (await cache.match(r, { ignoreSearch: true, ignoreVary: true })) ?? Response.error();
    }
  }));
});
