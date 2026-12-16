// Keeps the map usable when campus signal drops: the page and the programme from the network first, built files from the cache.
const CACHE = 'indicon-map-v2'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((all) => Promise.all(all.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/admin')) return
  const content = url.pathname === '/api/content'
  if (url.pathname.startsWith('/api/') && !content) return
  const fresh = e.request.mode === 'navigate' || content
  const key = fresh ? url.origin + url.pathname : e.request
  const fromNet = async () => {
    const r = await fetch(e.request)
    if (r.ok) { const copy = r.clone(); (await caches.open(CACHE)).put(key, copy) }
    return r
  }
  e.respondWith(fresh ? fromNet().catch(async () => (await caches.match(key, { ignoreVary: true })) || Response.error())
    : caches.match(key, { ignoreVary: true }).then((hit) => hit || fromNet()))
})
// The first visit loads its files before this worker is in charge, so the page sends the list to keep.
self.addEventListener('message', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(e.data.filter((u) => !u.includes('/admin')).map(async (u) => (await c.match(u, { ignoreVary: true })) || c.add(u)))))
})
