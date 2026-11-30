/**
 * elaine-gateway.js - Forwards an ordinary office chat line to Elaine, the
 * head of the team, who runs in a cloud session (docs/rencana-gerbang-elaine.md).
 *
 * Off unless AGENT_OFFICE_ELAINE=1 and a trigger URL and token are set. The
 * forward is one HTTPS POST to a claude.ai "routine" API trigger; each call
 * starts a new cloud session, so everything here exists to keep that cheap
 * and safe: one session per message (idempotency), a cap on sessions running
 * at once and per day, a rate limit, a URL allowlist (the token is only ever
 * sent to api.anthropic.com), and no message text or token in any log line.
 *
 * Pure logic with injected fetch and clock; server/index.js owns the chat
 * lines (received / forwarded / failed) and the login check.
 */

import { createHash } from 'crypto'

export const TRIGGER_HOST = 'api.anthropic.com'
const TRIGGER_PATH = /^\/v1\/claude_code\/routines\/[A-Za-z0-9_-]{1,80}\/fire$/
/** The routines API is a research preview: the beta header may change, so it is configurable. */
export const DEFAULT_BETA = 'experimental-cc-routine-2026-04-01'
export const MAX_TEXT_LEN = 2000
export const DEFAULT_MAX_CONCURRENT = 2
export const DEFAULT_MAX_PER_DAY = 20
export const DEFAULT_RATE_PER_MIN = 5
/** The same sender and text inside this window is the same message (a double click, a retry). */
export const IDEMPOTENCY_MS = 2 * 60_000
/** A session with no reply after this long no longer counts as running. */
export const ACTIVE_TTL_MS = 30 * 60_000
const FIRE_TIMEOUT_MS = 15_000

/**
 * The text Elaine should get from a chat line, or null when the line is not
 * for her: slash commands, empty lines and a bare `@elaine`. A leading
 * `@elaine` (with : or ,) is stripped; anything else stays as typed.
 * @param {unknown} text
 * @returns {string | null}
 */
export function elaineBody(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed || trimmed.startsWith('/')) return null
  const m = /^@elaine\b[:,]?\s*([\s\S]*)$/i.exec(trimmed)
  const body = (m ? m[1] : trimmed).trim()
  return body || null
}

/**
 * The trigger URL if it is exactly https://api.anthropic.com/v1/claude_code/routines/<id>/fire
 * (no port, credentials, query or fragment), else null.
 * @param {unknown} value
 * @returns {string | null}
 */
export function validTriggerUrl(value) {
  if (typeof value !== 'string') return null
  let u
  try { u = new URL(value) } catch { return null }
  if (u.protocol !== 'https:' || u.hostname !== TRIGGER_HOST || u.port || u.username || u.password || u.search || u.hash) return null
  return TRIGGER_PATH.test(u.pathname) ? u.toString() : null
}

/** SHA-256 of sender and text: the idempotency key. */
export function messageKey(sender, text) {
  return createHash('sha256').update(`${sender}\n${text}`).digest('hex')
}

/**
 * @param {{ url?: string, token?: string, beta?: string, fetchImpl?: typeof fetch, now?: () => number,
 *           maxConcurrent?: number, maxPerDay?: number, ratePerMin?: number }} opts
 */
export function createElaineGateway({
  url, token, beta = DEFAULT_BETA, fetchImpl = globalThis.fetch, now = Date.now,
  maxConcurrent = DEFAULT_MAX_CONCURRENT, maxPerDay = DEFAULT_MAX_PER_DAY, ratePerMin = DEFAULT_RATE_PER_MIN,
} = {}) {
  const fireUrl = validTriggerUrl(url)
  const enabled = !!(fireUrl && typeof token === 'string' && token.length >= 8 && typeof fetchImpl === 'function')
  /** @type {Map<string, number>} key -> when seen */
  const seen = new Map()
  /** @type {number[]} start times of sessions believed to be running */
  let active = []
  /** @type {number[]} start times, for the daily count and the rate limit */
  let starts = []

  const dayStart = () => { const d = new Date(now()); d.setHours(0, 0, 0, 0); return d.getTime() }

  function prune() {
    const t = now()
    for (const [k, at] of seen) if (t - at >= IDEMPOTENCY_MS) seen.delete(k)
    active = active.filter(at => t - at < ACTIVE_TTL_MS)
    starts = starts.filter(at => at >= dayStart())
  }

  function usage() {
    prune()
    return { today: starts.length, running: active.length, maxPerDay, maxConcurrent }
  }

  /**
   * Forward one chat line. Never throws. The token and the text never appear
   * in the result's `reason`.
   * @param {{ sender: string, text: string, messageId?: number }} msg
   * @returns {Promise<{ status: 'forwarded', sessionUrl: string | null, usage: object }
   *   | { status: 'disabled' | 'duplicate' | 'busy' | 'daily-limit' | 'rate-limit' | 'too-long' | 'empty' | 'failed', reason?: string, usage?: object }>}
   */
  async function forward({ sender, text, messageId }) {
    if (!enabled) return { status: 'disabled' }
    const body = elaineBody(text)
    if (!body) return { status: 'empty' }
    if (body.length > MAX_TEXT_LEN) return { status: 'too-long' }
    prune()
    const key = messageKey(String(sender ?? ''), body)
    // Why before the limits: a duplicate costs nothing and must not eat the budget
    if (seen.has(key)) return { status: 'duplicate' }
    if (starts.length >= maxPerDay) return { status: 'daily-limit', usage: usage() }
    if (active.length >= maxConcurrent) return { status: 'busy', usage: usage() }
    if (starts.filter(at => now() - at < 60_000).length >= ratePerMin) return { status: 'rate-limit', usage: usage() }

    // Reserve before the await, so two requests racing cannot both pass the checks
    const at = now()
    seen.set(key, at)
    active.push(at)
    starts.push(at)
    const release = () => { const i = active.indexOf(at); if (i >= 0) active.splice(i, 1) }

    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), FIRE_TIMEOUT_MS)
    try {
      const res = await fetchImpl(fireUrl, {
        method: 'POST',
        signal: ctl.signal,
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${token}`,
          'anthropic-beta': beta,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: `office-chat message ${messageId ?? ''} from ${String(sender ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 40)}:\n${body}` }),
      })
      if (!res.ok) {
        release(); seen.delete(key)
        return { status: 'failed', reason: `HTTP ${res.status}`, usage: usage() }
      }
      let sessionUrl = null
      try {
        const data = await res.json()
        const u = data?.claude_code_session_url
        if (typeof u === 'string' && /^https:\/\/claude\.ai\//.test(u)) sessionUrl = u
      } catch {}
      return { status: 'forwarded', sessionUrl, usage: usage() }
    } catch (err) {
      release(); seen.delete(key)
      return { status: 'failed', reason: err?.name === 'AbortError' ? 'timeout' : 'network error', usage: usage() }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Elaine answered: one running session is over. */
  function noteReply() {
    active.shift()
  }

  return { enabled, forward, noteReply, usage }
}

/**
 * Split a long answer into parts of at most `max` characters, at a paragraph,
 * line or space when one is near, each tagged `(i/n) ` so the chat reads in
 * order. A text that fits comes back as is. The server clamps a chat line to
 * 2000 characters; without this a long answer would be cut silently.
 * @param {string} text
 * @param {number} [max]
 * @returns {string[]}
 */
export function splitReply(text, max = MAX_TEXT_LEN) {
  if (typeof text !== 'string') return []
  if (text.length <= max) return [text]
  // Room for the "(10/12) " tag
  const room = max - 9
  const parts = []
  let rest = text
  while (rest.length > room) {
    let cut = Math.max(rest.lastIndexOf('\n\n', room), rest.lastIndexOf('\n', room), rest.lastIndexOf(' ', room))
    if (cut < room / 2) cut = room
    // Never cut a surrogate pair in half
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1] ?? '')) cut -= 1
    parts.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) parts.push(rest)
  return parts.map((p, i) => `(${i + 1}/${parts.length}) ${p}`)
}
