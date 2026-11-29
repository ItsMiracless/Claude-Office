/*
 * sw.js — the office's service worker: what makes it installable as an app.
 *
 * It does as little as possible, on purpose:
 *   - GET /assets/, /sprites/, /rooms/, /icons/ (same origin): cache-first.
 *     /assets/ names are content-hashed; the others change only with a new
 *     build, and every build gets its own cache (BUILD_ID, stamped by
 *     scripts/sw-stamp.mjs), so an old copy never outlives its deploy.
 *   - A navigation (opening the office): network-first, never cached, so a
 *     signed-out page is never shown from a cache. Only when the network is
 *     down does it answer /offline.html.
 *   - Everything else (the data routes, the WebSocket, an event stream,
 *     /login, /logout, /auth/*, any non-GET, any request with an
 *     Authorization or Range header, other origins): not touched at all,
 *     the browser goes to the network as if there were no worker.
 *
 * A new build takes over at once (skipWaiting + clients.claim) without
 * reloading anyone: navigations are never cached and the bundles are hashed,
 * so a page that is open keeps running and the next open gets the new build.
 *
 * Plain script, no imports: the tests (tests/pwa.test.ts) run this very file.
 */

const BUILD_ID = 'dev'
const CACHE_PREFIX = 'kantor-ai-'
const OFFLINE_URL = '/offline.html'
const CACHE_FIRST = ['/assets/', '/sprites/', '/rooms/', '/icons/']
const GATEWAY = ['/login', '/logout']
const GATEWAY_PREFIXES = ['/auth/', '/_claude_office']

function cacheName() {
  return CACHE_PREFIX + BUILD_ID
}

/** 'navigate' | 'cache-first' | 'network' (left alone) for one request. */
function routeFor(request, origin) {
  if (request.method !== 'GET') return 'network'
  const url = new URL(request.url)
  if (url.origin !== origin) return 'network'
  const headers = request.headers
  if (headers.has('authorization') || headers.has('range')) return 'network'
  if ((headers.get('accept') || '').includes('text/event-stream')) return 'network'
  const path = url.pathname
  if (GATEWAY.includes(path) || GATEWAY_PREFIXES.some(p => path.startsWith(p))) return 'network'
  if (request.mode === 'navigate') return 'navigate'
  if (CACHE_FIRST.some(p => path.startsWith(p))) return 'cache-first'
  return 'network'
}

/** Only a plain same-origin 200 that was not a redirect (to /login) and may be stored. */
function isCacheable(response) {
  return response.ok && response.status === 200 && response.type === 'basic' && !response.redirected
    && !/no-store/i.test(response.headers.get('cache-control') || '')
}

function offline() {
  return caches.match(OFFLINE_URL).then(page => page || new Response('Offline', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  }))
}

function cacheFirst(request) {
  return caches.open(cacheName()).then(cache => cache.match(request).then(hit => hit || fetch(request).then(response => {
    if (isCacheable(response)) cache.put(request, response.clone())
    return response
  })))
}

self.addEventListener('install', event => {
  event.waitUntil(
    fetch(OFFLINE_URL, { cache: 'reload' })
      .then(response => (isCacheable(response) ? caches.open(cacheName()).then(cache => cache.put(OFFLINE_URL, response)) : null))
      // The offline page is a nicety: a failed fetch must not keep the worker out
      .catch(() => null)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== cacheName()).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const route = routeFor(event.request, self.location.origin)
  if (route === 'navigate') event.respondWith(fetch(event.request).catch(offline))
  else if (route === 'cache-first') event.respondWith(cacheFirst(event.request))
})
