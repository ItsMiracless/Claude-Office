/**
 * approvals.js - Approval cards: Elaine asks Irvin before a risky action,
 * sends the card and ENDS her turn; a click on Approve starts a follow-up
 * task for exactly that action (docs/rencana-gerbang-elaine.md, section 5).
 *
 * A card is a single-use record: a random id, the exact action text and its
 * SHA-256, a 24 h expiry and a status. `decide` is the only way a status
 * moves, and it moves once (pending -> approved | denied); a second click, an
 * expired card or a hash that is not the card's own is refused. The store
 * knows nothing about who may click: server/index.js checks the signed-in
 * office page before it calls `decide`.
 *
 * Kept in a 0600 file under the runtime dir so a restart inside the 24 hours
 * does not strand a card Elaine already sent.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { readFileSync, writeFileSync, chmodSync } from 'fs'

export const CARD_TTL_MS = 24 * 60 * 60_000
export const MAX_PENDING = 20
export const MAX_ACTION_LEN = 1000
export const MAX_SUMMARY_LEN = 300
/** What a card may be about. `attach-repo` is for a repo that repoAccess says needs a card. */
// Control, zero-width and bidi characters could make a card read differently from what it says
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff]/
export const KINDS = Object.freeze(['merge', 'deploy', 'dns', 'database', 'send-external', 'delete', 'attach-repo'])
/** How long a decided or expired card stays listed, so the page can show what happened. */
const KEEP_DECIDED_MS = 10 * 60_000

/** SHA-256 hex of an action, whitespace-trimmed: the hash a click must present. */
export function actionHash(action) {
  return createHash('sha256').update(String(action).trim(), 'utf8').digest('hex')
}

function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

/**
 * @param {{ file?: string, now?: () => number, ttlMs?: number, maxPending?: number }} opts
 */
export function createApprovalStore({ file, now = Date.now, ttlMs = CARD_TTL_MS, maxPending = MAX_PENDING } = {}) {
  /** @type {Map<string, object>} */
  const cards = new Map()

  if (file) {
    try {
      for (const c of JSON.parse(readFileSync(file, 'utf8'))) if (c && typeof c.id === 'string') cards.set(c.id, c)
    } catch {}
  }

  function save() {
    if (!file) return
    try {
      writeFileSync(file, JSON.stringify([...cards.values()]), { mode: 0o600 })
      chmodSync(file, 0o600)
    } catch {}
  }

  function prune() {
    const t = now()
    let changed = false
    for (const c of cards.values()) {
      if (c.status === 'pending' && t >= c.expiresAt) { c.status = 'expired'; c.decidedAt = t; changed = true }
      if (c.status !== 'pending' && t - (c.decidedAt ?? c.expiresAt) > KEEP_DECIDED_MS) { cards.delete(c.id); changed = true }
    }
    if (changed) save()
  }

  /** The card as the page and the API show it (never more than the stored fields). */
  const view = c => ({
    id: c.id, kind: c.kind, action: c.action, actionHash: c.actionHash, summary: c.summary, impact: c.impact,
    createdAt: c.createdAt, expiresAt: c.expiresAt, status: c.status,
  })

  return {
    /**
     * Make a card. Fields are length-clamped by refusal, not truncation: an
     * action that is cut is no longer the action Irvin read.
     * @returns {{ ok: true, card: object } | { ok: false, reason: 'bad-kind' | 'bad-action' | 'bad-summary' | 'bad-impact' | 'full' }}
     */
    create({ kind, action, summary, impact }) {
      if (!KINDS.includes(kind)) return { ok: false, reason: 'bad-kind' }
      if (typeof action !== 'string' || !action.trim() || action.length > MAX_ACTION_LEN || HIDDEN.test(action)) return { ok: false, reason: 'bad-action' }
      if (typeof summary !== 'string' || !summary.trim() || summary.length > MAX_SUMMARY_LEN || HIDDEN.test(summary)) return { ok: false, reason: 'bad-summary' }
      if (typeof impact !== 'string' || !impact.trim() || impact.length > MAX_SUMMARY_LEN || HIDDEN.test(impact)) return { ok: false, reason: 'bad-impact' }
      prune()
      if ([...cards.values()].filter(c => c.status === 'pending').length >= maxPending) return { ok: false, reason: 'full' }
      const t = now()
      const card = {
        id: randomBytes(16).toString('hex'), kind, action: action.trim(), actionHash: actionHash(action),
        summary: summary.trim(), impact: impact.trim(), createdAt: t, expiresAt: t + ttlMs, status: 'pending',
      }
      cards.set(card.id, card)
      save()
      return { ok: true, card: view(card) }
    },

    /**
     * Decide a card once. `hash` must be the card's own action hash (what the
     * page read), so a click can only ever approve the text on the card.
     * @returns {{ ok: true, card: object } | { ok: false, reason: 'unknown' | 'expired' | 'used' | 'bad-hash' | 'bad-decision' }}
     */
    decide(id, decision, hash) {
      if (decision !== 'approve' && decision !== 'deny') return { ok: false, reason: 'bad-decision' }
      prune()
      const c = typeof id === 'string' ? cards.get(id) : undefined
      if (!c) return { ok: false, reason: 'unknown' }
      if (c.status === 'expired') return { ok: false, reason: 'expired' }
      if (c.status !== 'pending') return { ok: false, reason: 'used' }
      if (!sameHash(hash, c.actionHash) || actionHash(c.action) !== c.actionHash) return { ok: false, reason: 'bad-hash' }
      c.status = decision === 'approve' ? 'approved' : 'denied'
      c.decidedAt = now()
      save()
      return { ok: true, card: view(c) }
    },

    /** Put an approved card back to pending (the follow-up could not start), if it has not expired. */
    reopen(id) {
      const c = cards.get(id)
      if (!c || c.status !== 'approved' || now() >= c.expiresAt) return false
      c.status = 'pending'
      delete c.decidedAt
      save()
      return true
    },

    list() {
      prune()
      return [...cards.values()].map(view)
    },
    get(id) {
      prune()
      const c = cards.get(id)
      return c ? view(c) : null
    },
  }
}
