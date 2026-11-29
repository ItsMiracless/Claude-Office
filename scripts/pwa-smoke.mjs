#!/usr/bin/env node
// pwa-smoke.mjs — is the built office installable? (Chromium's own verdict)
//
//   npm run build && node scripts/pwa-smoke.mjs
//
// Starts the office server on a spare port with a throwaway HOME (no real
// ~/.agent-office is touched), opens http://127.0.0.1:<port>/ in headless
// Chromium, waits for the service worker to control the page, then asks
// Chromium over CDP for Page.getAppManifest and Page.getInstallabilityErrors.
// Exits 1 when the list of installability errors is not empty.
//
// Needs Playwright with a Chromium (not a project dependency): a global
// `npm i -g playwright`, or PLAYWRIGHT_MODULE=/path/to/playwright. Set
// PLAYWRIGHT_BROWSERS_PATH / CHROMIUM_PATH to pick the browser.

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.SMOKE_PORT || 3391)
const BASE = `http://127.0.0.1:${PORT}`
// All the worker may ever store (public/sw.js)
const STATIC_PATH = /^\/(assets|sprites|rooms|icons)\/|^\/offline\.html$/

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', join(process.execPath, '..', '..', 'lib', 'node_modules', 'playwright')].filter(Boolean)
  for (const id of candidates) {
    try { return require(id) } catch { /* next */ }
  }
  console.error('Playwright not found: npm i -g playwright, or set PLAYWRIGHT_MODULE')
  process.exit(2)
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error('office server did not start')
}

const home = mkdtempSync(join(tmpdir(), 'pwa-smoke-'))
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, HOME: home, AGENT_OFFICE_HOME: join(home, '.agent-office'), AGENT_OFFICE_PORT: String(PORT) },
  stdio: 'ignore',
})

let failed = true
try {
  await waitForServer()
  const { chromium } = loadPlaywright()
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const page = await browser.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'load' })
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15_000 })
  const cdp = await page.context().newCDPSession(page)
  const manifest = await cdp.send('Page.getAppManifest')
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
  const sw = await page.evaluate(async () => {
    const keys = await caches.keys()
    const cached = []
    for (const k of keys) for (const r of await (await caches.open(k)).keys()) cached.push(new URL(r.url).pathname)
    return { scriptURL: navigator.serviceWorker.controller.scriptURL, keys, cached }
  })
  // (display-mode: standalone) cannot be emulated in headless Chromium: check that on a phone
  console.log(JSON.stringify({
    manifestUrl: manifest.url,
    manifestErrors: manifest.errors,
    installabilityErrors,
    serviceWorker: sw.scriptURL,
    caches: sw.keys,
    cachedPaths: sw.cached.length,
    cachedOutsideStatic: sw.cached.filter(p => !STATIC_PATH.test(p)),
  }, null, 2))
  failed = installabilityErrors.length > 0 || manifest.errors.length > 0 || sw.cached.some(p => !STATIC_PATH.test(p))
  await browser.close()
} finally {
  server.kill()
  rmSync(home, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
