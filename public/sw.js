// Keeps the map usable when campus signal drops: the page from the network first, built files from the cache.
const CACHE = 'indicon-map-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const page = e.request.mode === 'navigate'
  const key = page ? url.origin + url.pathname : e.request
  const fromNet = async () => {
    const r = await fetch(e.request)
    if (r.ok) (await caches.open(CACHE)).put(key, r.clone())
    return r
  }
  e.respondWith(page ? fromNet().catch(async () => (await caches.match(key, { ignoreVary: true })) || Response.error())
    : caches.match(key, { ignoreVary: true }).then((hit) => hit || fromNet()))
})
// The first visit loads its files before this worker is in charge, so the page sends the list to keep.
self.addEventListener('message', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(e.data.map(async (u) => (await c.match(u, { ignoreVary: true })) || c.add(u)))))
})
