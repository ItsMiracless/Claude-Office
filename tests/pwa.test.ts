/**
 * The installable office (PWA): the web app manifest, the hand-written
 * service worker in public/sw.js, its per-build stamp (scripts/sw-stamp.mjs),
 * the page-side registration rules (src/pwa.ts), and the server handing the
 * worker and the manifest out without a token while every data route keeps
 * its 401.
 *
 * public/sw.js is a classic worker script, not a module: it is run here in a
 * vm context with a fake `self`, `caches` and `fetch`, so the test drives the
 * real file the browser runs.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildIdOf, stampServiceWorker } from '../scripts/sw-stamp.mjs'
import { shouldRegisterServiceWorker } from '../src/pwa'
import { loadOffice, removeOffice, type Office } from './helpers'

const ROOT = join(__dirname, '..')
const SW_SOURCE = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8')
const ORIGIN = 'https://office.example.com'

// ---------------------------------------------------------------------------
// A fake service worker global for public/sw.js
// ---------------------------------------------------------------------------

type Listener = (event: any) => void

const keyOf = (req: any) => (typeof req === 'string' ? new URL(req, ORIGIN).href : req.url)

function fakeCaches(initial: Record<string, Map<string, Response>> = {}) {
  const store = new Map(Object.entries(initial))
  const open = async (name: string) => {
    if (!store.has(name)) store.set(name, new Map())
    const entries = store.get(name)!
    return {
      match: async (req: any) => entries.get(keyOf(req))?.clone(),
      put: async (req: any, res: Response) => { entries.set(keyOf(req), res) },
    }
  }
  return {
    store,
    api: {
      open,
      keys: async () => [...store.keys()],
      delete: async (name: string) => store.delete(name),
      match: async (req: any) => {
        for (const entries of store.values()) {
          const hit = entries.get(keyOf(req))
          if (hit) return hit.clone()
        }
        return undefined
      },
    },
  }
}

function loadWorker(opts: { source?: string; fetch?: (req: any, init?: any) => Promise<Response>; caches?: ReturnType<typeof fakeCaches> } = {}) {
  const listeners: Record<string, Listener> = {}
  const caches = opts.caches ?? fakeCaches()
  const calls = { skipWaiting: 0, claim: 0, fetched: [] as string[] }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn },
    skipWaiting: async () => { calls.skipWaiting++ },
    clients: { claim: async () => { calls.claim++ } },
  }
  const fetchImpl = opts.fetch ?? (async () => new Response('net', { status: 200 }))
  const context = vm.createContext({
    self,
    caches: caches.api,
    fetch: async (req: any, init?: any) => {
      calls.fetched.push(typeof req === 'string' ? req : req.url)
      return fetchImpl(req, init)
    },
    URL,
    Response,
    Headers,
    Promise,
  })
  vm.runInContext(opts.source ?? SW_SOURCE, context)
  return { context: context as any, listeners, caches, calls }
}

/** A request as a worker sees it (Node's Request refuses mode "navigate"). */
function req(path: string, init: { method?: string; mode?: string; headers?: Record<string, string>; origin?: string } = {}) {
  return {
    url: new URL(path, init.origin ?? ORIGIN).href,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
    headers: new Headers(init.headers ?? {}),
  }
}

/** Fire a fetch event; resolves to the response, or null when the worker left it to the network. */
async function dispatchFetch(worker: ReturnType<typeof loadWorker>, request: any): Promise<Response | null> {
  let responded: Promise<Response> | null = null
  worker.listeners.fetch({ request, respondWith: (p: Promise<Response>) => { responded = p } })
  return responded ? await responded : null
}

async function dispatchLifecycle(worker: ReturnType<typeof loadWorker>, type: 'install' | 'activate') {
  let waited: Promise<unknown> = Promise.resolve()
  worker.listeners[type]({ waitUntil: (p: Promise<unknown>) => { waited = p } })
  await waited
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

describe('public/sw.js: which requests the worker touches', () => {
  const { context } = loadWorker()
  const route = (r: any) => context.routeFor(r, ORIGIN)

  it('navigations to the office go network-first (offline page on failure)', () => {
    expect(route(req('/', { mode: 'navigate' }))).toBe('navigate')
    expect(route(req('/?sim', { mode: 'navigate' }))).toBe('navigate')
  })

  it('never touches the login gateway, even as a navigation', () => {
    for (const path of ['/login', '/login?next=/', '/logout', '/auth/check', '/_claude_office_auth']) {
      expect(route(req(path, { mode: 'navigate' })), path).toBe('network')
      expect(route(req(path)), path).toBe('network')
    }
  })

  it('serves the static art and hashed bundles cache-first', () => {
    for (const path of ['/assets/index-AbC123.js', '/assets/index-x.css', '/sprites/boss.webp', '/rooms/office/day.webp', '/icons/icon-192.png']) {
      expect(route(req(path)), path).toBe('cache-first')
    }
  })

  it('leaves the data routes, the API and the live channels to the network', () => {
    for (const path of ['/api/anything', '/agents', '/chat', '/config', '/health', '/status', '/ws', '/event', '/sw.js', '/manifest.webmanifest', '/index.html']) {
      expect(route(req(path)), path).toBe('network')
    }
  })

  it('leaves every non-GET to the network', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
      expect(route(req('/assets/a.js', { method })), method).toBe('network')
    }
  })

  it('leaves a request that carries credentials to the network', () => {
    expect(route(req('/sprites/a.png', { headers: { Authorization: 'Bearer x' } }))).toBe('network')
    expect(route(req('/', { mode: 'navigate', headers: { authorization: 'Bearer x' } }))).toBe('network')
  })

  it('leaves an event stream and a range request to the network', () => {
    expect(route(req('/assets/a.js', { headers: { Accept: 'text/event-stream' } }))).toBe('network')
    expect(route(req('/', { mode: 'navigate', headers: { Accept: 'text/event-stream' } }))).toBe('network')
    expect(route(req('/rooms/a.webp', { headers: { Range: 'bytes=0-10' } }))).toBe('network')
  })

  it('leaves other origins to the network', () => {
    expect(route(req('/assets/a.js', { origin: 'https://cdn.example.net' }))).toBe('network')
    expect(route(req('/', { mode: 'navigate', origin: 'https://evil.example' }))).toBe('network')
  })

  it('stores only a plain same-origin 200 that did not redirect and allows storing', () => {
    const ok = new Response('x', { status: 200 })
    expect(context.isCacheable({ ok: true, status: 200, type: 'basic', redirected: false, headers: ok.headers })).toBe(true)
    expect(context.isCacheable({ ok: true, status: 200, type: 'basic', redirected: true, headers: ok.headers })).toBe(false)
    expect(context.isCacheable({ ok: true, status: 200, type: 'opaque', redirected: false, headers: ok.headers })).toBe(false)
    expect(context.isCacheable({ ok: true, status: 206, type: 'basic', redirected: false, headers: ok.headers })).toBe(false)
    expect(context.isCacheable({ ok: false, status: 401, type: 'basic', redirected: false, headers: ok.headers })).toBe(false)
    const noStore = new Headers({ 'Cache-Control': 'private, no-store' })
    expect(context.isCacheable({ ok: true, status: 200, type: 'basic', redirected: false, headers: noStore })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Behaviour through the event listeners
// ---------------------------------------------------------------------------

describe('public/sw.js: event handlers', () => {
  it('does not call respondWith for an API or login request', async () => {
    const worker = loadWorker()
    expect(await dispatchFetch(worker, req('/agents'))).toBeNull()
    expect(await dispatchFetch(worker, req('/login', { mode: 'navigate' }))).toBeNull()
    expect(worker.calls.fetched).toEqual([])
  })

  it('a cache-first asset is fetched once, then answered from the cache', async () => {
    let n = 0
    const worker = loadWorker({ fetch: async () => new Response(`body${++n}`, { status: 200 }) })
    // Node's Response has type "default"; a browser's same-origin one is "basic"
    worker.context.isCacheable = (res: Response) => res.status === 200
    const first = await dispatchFetch(worker, req('/assets/a.js'))
    const second = await dispatchFetch(worker, req('/assets/a.js'))
    expect(await first!.text()).toBe('body1')
    expect(await second!.text()).toBe('body1')
    expect(n).toBe(1)
  })

  it('does not cache a login redirect answered for an asset', async () => {
    let n = 0
    const worker = loadWorker({ fetch: async () => { n++; return new Response('<login>', { status: 200 }) } })
    worker.context.isCacheable = () => false
    await dispatchFetch(worker, req('/sprites/a.png'))
    await dispatchFetch(worker, req('/sprites/a.png'))
    expect(n).toBe(2)
  })

  it('a navigation returns the live page, never a cached copy of it', async () => {
    const worker = loadWorker({ fetch: async () => new Response('fresh page', { status: 200 }) })
    const res = await dispatchFetch(worker, req('/', { mode: 'navigate' }))
    expect(await res!.text()).toBe('fresh page')
    for (const entries of worker.caches.store.values()) expect(entries.has(`${ORIGIN}/`)).toBe(false)
  })

  it('an offline navigation gets the offline page', async () => {
    const caches = fakeCaches({ 'kantor-ai-dev': new Map([[`${ORIGIN}/offline.html`, new Response('offline page')]]) })
    const worker = loadWorker({ caches, fetch: async () => { throw new TypeError('Failed to fetch') } })
    const res = await dispatchFetch(worker, req('/', { mode: 'navigate' }))
    expect(await res!.text()).toBe('offline page')
  })

  it('an offline navigation without the offline page still answers (503)', async () => {
    const worker = loadWorker({ fetch: async () => { throw new TypeError('Failed to fetch') } })
    const res = await dispatchFetch(worker, req('/', { mode: 'navigate' }))
    expect(res!.status).toBe(503)
  })

  it('install stores the offline page and takes over without waiting', async () => {
    const worker = loadWorker({ fetch: async () => new Response('offline page', { status: 200 }) })
    worker.context.isCacheable = () => true
    await dispatchLifecycle(worker, 'install')
    expect(worker.calls.fetched).toEqual(['/offline.html'])
    expect(worker.caches.store.get('kantor-ai-dev')?.has(`${ORIGIN}/offline.html`)).toBe(true)
    expect(worker.calls.skipWaiting).toBe(1)
  })

  it('activate drops the caches of older builds only, then claims the pages', async () => {
    const caches = fakeCaches({ 'kantor-ai-old1': new Map(), 'kantor-ai-dev': new Map(), 'someone-else': new Map() })
    const worker = loadWorker({ caches })
    await dispatchLifecycle(worker, 'activate')
    expect([...caches.store.keys()].sort()).toEqual(['kantor-ai-dev', 'someone-else'])
    expect(worker.calls.claim).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Per-build stamp
// ---------------------------------------------------------------------------

describe('scripts/sw-stamp.mjs', () => {
  it('stamps the build id into the cache name', () => {
    const stamped = stampServiceWorker(SW_SOURCE, 'abc123def456')
    const { context } = loadWorker({ source: stamped })
    expect(context.cacheName()).toBe('kantor-ai-abc123def456')
  })

  it('refuses a worker without the placeholder', () => {
    expect(() => stampServiceWorker('self.addEventListener()', 'x')).toThrow(/BUILD_ID/)
  })

  it('the build id follows the content of the build, not the worker itself', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-office-sw-'))
    try {
      mkdirSync(join(dir, 'sprites'))
      writeFileSync(join(dir, 'index.html'), 'a')
      writeFileSync(join(dir, 'sprites', 'x.png'), 'b')
      writeFileSync(join(dir, 'sw.js'), 'one')
      const first = buildIdOf(dir)
      expect(first).toMatch(/^[0-9a-f]{12}$/)
      writeFileSync(join(dir, 'sw.js'), 'two')
      expect(buildIdOf(dir)).toBe(first)
      writeFileSync(join(dir, 'sprites', 'x.png'), 'changed')
      expect(buildIdOf(dir)).not.toBe(first)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// Registration rules
// ---------------------------------------------------------------------------

describe('src/pwa.ts: shouldRegisterServiceWorker', () => {
  const ok = { prod: true, secure: true, supported: true, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile' }

  it('registers in a production build over a secure context', () => {
    expect(shouldRegisterServiceWorker(ok)).toBe(true)
  })

  it('not in dev, not over plain http, not without the API', () => {
    expect(shouldRegisterServiceWorker({ ...ok, prod: false })).toBe(false)
    expect(shouldRegisterServiceWorker({ ...ok, secure: false })).toBe(false)
    expect(shouldRegisterServiceWorker({ ...ok, supported: false })).toBe(false)
  })

  it('not in the desktop app', () => {
    expect(shouldRegisterServiceWorker({ ...ok, userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140 Electron/45.3.3 Safari/537.36' })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Manifest + index.html
// ---------------------------------------------------------------------------

function pngSize(file: string): [number, number] {
  const buf = readFileSync(file)
  expect(buf.subarray(1, 4).toString()).toBe('PNG')
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)]
}

describe('public/manifest.webmanifest', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'manifest.webmanifest'), 'utf8'))

  it('names the app and opens it standalone at the root', () => {
    expect(manifest).toMatchObject({
      name: 'Kantor AI',
      short_name: 'Kantor AI',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      lang: 'id',
    })
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('carries a 192 and a 512 icon for "any" and a maskable 512, and each file has its stated size', () => {
    const purposes = (icon: any) => String(icon.purpose ?? 'any').split(/\s+/)
    const any = manifest.icons.filter((i: any) => purposes(i).includes('any')).map((i: any) => i.sizes)
    expect(any).toEqual(expect.arrayContaining(['192x192', '512x512']))
    expect(manifest.icons.some((i: any) => purposes(i).includes('maskable') && i.sizes === '512x512')).toBe(true)
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/icons/'), icon.src).toBe(true)
      expect(icon.type).toBe('image/png')
      const [w, h] = pngSize(join(ROOT, 'public', icon.src))
      expect(`${w}x${h}`, icon.src).toBe(icon.sizes)
    }
  })
})

describe('index.html: install tags', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8')

  it('links the manifest, the touch icon and the theme colours', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"')
    expect(html).toMatch(/<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon-180\.png"/)
    expect(html).toMatch(/<meta name="theme-color" content="#[0-9a-fA-F]{6}" media="\(prefers-color-scheme: light\)"/)
    expect(html).toMatch(/<meta name="theme-color" content="#[0-9a-fA-F]{6}" media="\(prefers-color-scheme: dark\)"/)
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes"')
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes"')
    expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"')
    expect(html).toContain('viewport-fit=cover')
    expect(pngSize(join(ROOT, 'public', 'icons', 'apple-touch-icon-180.png'))).toEqual([180, 180])
  })
})

// ---------------------------------------------------------------------------
// The server: worker + manifest without a token, data routes still 401
// ---------------------------------------------------------------------------

describe('server: the install files go without a token, the data does not', () => {
  const NAME = 'office.example.com'
  let office: Office
  let uiDir: string

  beforeAll(async () => {
    uiDir = mkdtempSync(join(tmpdir(), 'agent-office-pwa-ui-'))
    mkdirSync(join(uiDir, 'icons'))
    writeFileSync(join(uiDir, 'index.html'), '<!DOCTYPE html><html></html>')
    writeFileSync(join(uiDir, 'sw.js'), SW_SOURCE)
    writeFileSync(join(uiDir, 'manifest.webmanifest'), '{"name":"Kantor AI"}')
    writeFileSync(join(uiDir, 'offline.html'), '<!DOCTYPE html><p>offline</p>')
    writeFileSync(join(uiDir, 'icons', 'icon-192.png'), 'png')
    office = await loadOffice({ env: { AGENT_OFFICE_UI_DIR: uiDir, AGENT_OFFICE_ALLOWED_HOSTS: NAME } })
  })

  afterAll(() => {
    removeOffice(office)
    rmSync(uiDir, { recursive: true, force: true })
  })

  it('serves /sw.js through the proxy name as JavaScript that is revalidated every time', async () => {
    const res = await request(office.server.app).get('/sw.js').set('Host', NAME)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/^(application|text)\/javascript/)
    expect(res.headers['cache-control']).toBe('no-cache')
  })

  it('serves the manifest with its own type, revalidated every time', async () => {
    const res = await request(office.server.app).get('/manifest.webmanifest').set('Host', NAME)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/^application\/manifest\+json/)
    expect(res.headers['cache-control']).toBe('no-cache')
  })

  it('serves the offline page and the icons without a token', async () => {
    expect((await request(office.server.app).get('/offline.html').set('Host', NAME)).status).toBe(200)
    expect((await request(office.server.app).get('/icons/icon-192.png').set('Host', NAME)).status).toBe(200)
  })

  it('the same headers on the loopback page (desktop, npm run server)', async () => {
    const res = await request(office.server.app).get('/sw.js')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-cache')
  })

  it('keeps every data route at 401 without a token', async () => {
    for (const path of ['/api/agents', '/agents', '/chat', '/config', '/sessions', '/status']) {
      expect((await request(office.server.app).get(path).set('Host', NAME)).status, path).toBe(401)
    }
  })
})
