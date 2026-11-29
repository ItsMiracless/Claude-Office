// sw-stamp.mjs — give every build of the office its own service-worker cache.
//
// public/sw.js is copied to dist/ as is, with `const BUILD_ID = 'dev'`. After
// `vite build` this plugin hashes everything else in dist/ (the hashed
// bundles, index.html, sprites, rooms, icons) and writes that hash into
// dist/sw.js. A deploy that changes any file changes the worker's bytes, so
// the browser installs it, and its activate step drops the older caches.
// No dependencies: node:crypto and node:fs only.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const PLACEHOLDER = "const BUILD_ID = 'dev'"

/** Replace the placeholder build id in the worker's source. */
export function stampServiceWorker(source, buildId) {
  if (!source.includes(PLACEHOLDER)) throw new Error(`sw.js has no ${PLACEHOLDER} to stamp`)
  return source.replace(PLACEHOLDER, `const BUILD_ID = '${buildId}'`)
}

/** 12 hex digits over every file in dir (path + content), the worker itself excepted. */
export function buildIdOf(dir) {
  const hash = createHash('sha256')
  const walk = d => {
    for (const entry of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else {
        const rel = relative(dir, full).split(sep).join('/')
        if (rel === 'sw.js') continue
        hash.update(rel).update('\0').update(readFileSync(full)).update('\0')
      }
    }
  }
  walk(dir)
  return hash.digest('hex').slice(0, 12)
}

/** Vite plugin: stamp dist/sw.js once the build is written. */
export function serviceWorkerStamp() {
  let outDir = 'dist'
  return {
    name: 'sw-stamp',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
    closeBundle() {
      const file = join(outDir, 'sw.js')
      writeFileSync(file, stampServiceWorker(readFileSync(file, 'utf8'), buildIdOf(outDir)))
    },
  }
}
