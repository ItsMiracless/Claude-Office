/**
 * pwa.ts — register the service worker (public/sw.js) that makes the office
 * installable on a phone ("Install app" / "Add to Home Screen").
 *
 * Only a production build in a secure context (https, or 127.0.0.1) asks for
 * it: under `vite` the worker would cache dev modules. The desktop app never
 * does: Electron loads the office from the local server and is already an app.
 */

export interface SwEnvironment {
  prod: boolean
  secure: boolean
  supported: boolean
  userAgent: string
}

export function shouldRegisterServiceWorker(env: SwEnvironment): boolean {
  return env.prod && env.secure && env.supported && !/\bElectron\//.test(env.userAgent)
}

export function registerServiceWorker(): void {
  const env: SwEnvironment = {
    prod: import.meta.env.PROD,
    secure: window.isSecureContext,
    supported: 'serviceWorker' in navigator,
    userAgent: navigator.userAgent,
  }
  if (!shouldRegisterServiceWorker(env)) return
  // After load, so the worker's install never competes with the first paint
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(err => {
      console.warn('[pwa] service worker not registered:', err)
    })
  })
}
