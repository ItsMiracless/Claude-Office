/**
 * usage.js - token and cost per day, for GET /usage/daily.
 *
 * server/recap.js already keeps one row per day, but only counts (and a cost
 * in the server's local time). Nobody keeps how many tokens a day used. This
 * module does, the same way recap books payroll: the Claude Code status line
 * reports each session's CUMULATIVE totals (context_window.total_input_tokens,
 * total_output_tokens and cost.total_cost_usd), and what a day used is the
 * growth of those totals during that day, summed over the sessions seen.
 *
 * ## The day
 *
 * A day is a calendar date in Asia/Jakarta (WIB, UTC+7, no daylight saving),
 * whatever time zone the server runs in, so a client of the endpoint never
 * has to guess. It is a fixed offset, so no Intl or tz database is needed.
 *
 * ## What is counted
 *
 * Per (date, session): the highest cumulative input, output and cost seen
 * that day (`max_*`) and what the session had reached by the last earlier day
 * it was seen (`base_*`, 0 for a session never seen before). A day's figure
 * is SUM(max - base): a session that runs past midnight books its morning
 * spend on the new day, not its whole total twice. A total that goes down
 * (a counter reset) is ignored until it passes the old maximum again.
 *
 * ## What this cannot know
 *
 *   - The status line reports input and output only. There is no cache read
 *     or cache write split, so `cacheRead` / `cacheWrite` are left out.
 *   - Only sessions whose status line reaches the office are counted. Plugin
 *     installs and `claude -p` send no status line, so they add nothing.
 *   - A session first seen after the office started keeping this table counts
 *     its whole total on its first day (there is no earlier row to subtract).
 *   - There is no per-agent split: the status line is per session.
 *
 * ## The second source: POST /usage/ingest
 *
 * The status line sees only interactive sessions that reach the office, and
 * only input/output. The ingest source closes the gap: a client script
 * (hooks/usage-report.py) reads each local transcript and sends, per
 * (session, WIB day, agent, model), the CUMULATIVE input, output, cache read
 * and cache write tokens of that day, plus the repo's folder name. Table
 * `usage_ingest`, upsert per (session, date, agent, model) keeping the larger
 * value of each column, so a re-send never doubles anything.
 *
 * No double counting: on a given date, a status-line session whose hashed id
 * (sha256, first 16 hex, the same hash the client sends as `session`) has
 * ingest rows that date is left out of the token totals (the transcript
 * covers it, subagents included); every other status-line session still
 * counts. `costUsd` always comes from the status line (a transcript has no
 * cost and this office keeps no price table), so it is a lower bound once a
 * session is only seen through ingest.
 *
 * Sensitive repos (Private-Vault and AGENT_OFFICE_SENSITIVE_REPOS) are stored
 * as `private` and masked again when read (repo and agent labels): the list
 * applies to what is read, not only to later ingests.
 *
 * So every figure is an estimate (`estimated: true` in the response), not a
 * bill. The table holds session ids and numbers, never text.
 */

export const USAGE_TZ = 'Asia/Jakarta'
export const DEFAULT_DAYS = 30
export const MAX_DAYS = 90
// Rows older than this are dropped (the base of a session unseen that long
// is then 0: such a session is a new one for every practical purpose)
const KEEP_DAYS = 400

import { createHash } from 'node:crypto'

const WIB_OFFSET_MS = 7 * 3_600_000
const DAY_MS = 86_400_000

/** The WIB calendar date (YYYY-MM-DD) of an epoch-ms timestamp. */
export function wibDate(t) {
  return new Date(t + WIB_OFFSET_MS).toISOString().slice(0, 10)
}

/** A WIB date `days` before another (both YYYY-MM-DD). */
function daysBefore(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Parse the `days` query value: undefined -> 30, otherwise a whole number of
 * 1..MAX_DAYS. Returns null for anything else (the route answers 400).
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseDays(raw) {
  if (raw === undefined) return DEFAULT_DAYS
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw)) return null
  const n = Number(raw)
  return n >= 1 && n <= MAX_DAYS ? n : null
}

export const PRIVATE_LABEL = 'private'
export const DEFAULT_SENSITIVE_REPOS = ['Private-Vault']
export const MAX_INGEST_ROWS = 500
const MAX_TOKENS = 1e11
const LABEL_RE = /^[A-Za-z0-9._:-]{1,64}$/
const SESSION_RE = /^[0-9a-f]{8,64}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** The anonymous session key shared by client and server. */
export function hashSession(id) {
  return createHash('sha256').update(String(id).slice(0, 200)).digest('hex').slice(0, 16)
}

const sensKey = name => String(name).toLowerCase().replace(/[\s_]+/g, '-')

/** Sensitive repo names from the default list plus a comma-separated env value. */
export function sensitiveSet(extra = process.env.AGENT_OFFICE_SENSITIVE_REPOS) {
  const names = [...DEFAULT_SENSITIVE_REPOS, ...String(extra ?? '').split(',')]
  return new Set(names.map(n => n.trim()).filter(Boolean).map(sensKey))
}

const roundUsd = n => Math.round(n * 1e6) / 1e6
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0

/**
 * @param {import('better-sqlite3').Database} db  chat.db in production, in-memory in tests
 * @param {{ now?: () => number }} [opts]
 */
export function createUsage(db, { now = () => Date.now(), sensitive = sensitiveSet() } = {}) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS daily_session_usage (' +
    '  date TEXT NOT NULL, session_id TEXT NOT NULL,' + // WIB YYYY-MM-DD
    '  base_input REAL NOT NULL, max_input REAL NOT NULL,' +
    '  base_output REAL NOT NULL, max_output REAL NOT NULL,' +
    '  base_cost REAL NOT NULL, max_cost REAL NOT NULL,' +
    '  PRIMARY KEY (date, session_id)' +
    ') WITHOUT ROWID'
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS usage_ingest (' +
    '  session TEXT NOT NULL, date TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL,' +
    '  repo TEXT NOT NULL,' +
    '  input INTEGER NOT NULL, output INTEGER NOT NULL,' +
    '  cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,' +
    '  PRIMARY KEY (session, date, agent, model)' +
    ') WITHOUT ROWID'
  )
  db.exec('CREATE INDEX IF NOT EXISTS usage_ingest_date ON usage_ingest (date)')
  const stmtUpsert = db.prepare(
    'INSERT INTO usage_ingest VALUES (@session, @date, @agent, @model, @repo, @input, @output, @cacheRead, @cacheWrite) ' +
    'ON CONFLICT (session, date, agent, model) DO UPDATE SET repo = excluded.repo, ' +
    'input = MAX(input, excluded.input), output = MAX(output, excluded.output), ' +
    'cache_read = MAX(cache_read, excluded.cache_read), cache_write = MAX(cache_write, excluded.cache_write)'
  )
  const stmtIngSessions = db.prepare('SELECT DISTINCT date, session FROM usage_ingest WHERE date >= ? AND date <= ?')
  const stmtIngDay = db.prepare(
    'SELECT date, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cr, SUM(cache_write) AS cw ' +
    'FROM usage_ingest WHERE date >= ? AND date <= ? GROUP BY date'
  )
  const ingBy = col => db.prepare(
    `SELECT date, ${col} AS label, SUM(input + output + cache_read + cache_write) AS tokens ` +
    'FROM usage_ingest WHERE date >= ? AND date <= ? GROUP BY date, label ORDER BY date, tokens DESC'
  )
  const stmtByAgent = ingBy('agent')
  const stmtByRepo = ingBy('repo')
  const stmtByModel = ingBy('model')
  const stmtIngPrune = db.prepare('DELETE FROM usage_ingest WHERE date < ?')
  const stmtRows = db.prepare(
    'SELECT date, session_id, max_input - base_input AS input, max_output - base_output AS output, max_cost - base_cost AS cost ' +
    'FROM daily_session_usage WHERE date >= ? AND date <= ?'
  )
  const stmtRow = db.prepare('SELECT * FROM daily_session_usage WHERE date = ? AND session_id = ?')
  const stmtBefore = db.prepare('SELECT max_input, max_output, max_cost FROM daily_session_usage WHERE session_id = ? AND date < ? ORDER BY date DESC LIMIT 1')
  const stmtInsert = db.prepare('INSERT INTO daily_session_usage VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const stmtUpdate = db.prepare('UPDATE daily_session_usage SET max_input = ?, max_output = ?, max_cost = ? WHERE date = ? AND session_id = ?')
  const stmtPrune = db.prepare('DELETE FROM daily_session_usage WHERE date < ?')
  let prunedFor = ''

  /**
   * A status-line reading: the session's cumulative totals so far.
   * @param {string} sessionId
   * @param {{ input?: number, output?: number, cost?: number }} totals
   */
  function note(sessionId, { input = 0, output = 0, cost = 0 } = {}) {
    if (typeof sessionId !== 'string' || !sessionId) return
    if (![input, output, cost].every(valid)) return
    const id = sessionId.slice(0, 200)
    const date = wibDate(now())
    if (prunedFor !== date) {
      prunedFor = date
      stmtPrune.run(daysBefore(date, KEEP_DAYS))
    }
    const row = stmtRow.get(date, id)
    if (!row) {
      const b = stmtBefore.get(id, date) ?? { max_input: 0, max_output: 0, max_cost: 0 }
      stmtInsert.run(date, id,
        b.max_input, Math.max(input, b.max_input),
        b.max_output, Math.max(output, b.max_output),
        b.max_cost, Math.max(cost, b.max_cost))
    } else if (input > row.max_input || output > row.max_output || cost > row.max_cost) {
      stmtUpdate.run(Math.max(input, row.max_input), Math.max(output, row.max_output), Math.max(cost, row.max_cost), date, id)
    }
  }

  /**
   * Validate and store one POST /usage/ingest body. Strict: one bad row
   * refuses the whole body (nothing stored), so a client bug is loud.
   * @param {unknown} body  { rows: [...] }
   * @returns {{ ok: true, stored: number } | { ok: false, error: string }}
   */
  function ingest(body) {
    const rows = body && typeof body === 'object' && !Array.isArray(body) ? body.rows : null
    if (!Array.isArray(rows)) return { ok: false, error: 'rows must be an array' }
    if (rows.length === 0 || rows.length > MAX_INGEST_ROWS) return { ok: false, error: `rows must hold 1 to ${MAX_INGEST_ROWS} entries` }
    const today = wibDate(now())
    const oldest = daysBefore(today, KEEP_DAYS)
    const clean = []
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const bad = why => ({ ok: false, error: `rows[${i}]: ${why}` })
      if (!r || typeof r !== 'object' || Array.isArray(r)) return bad('not an object')
      if (typeof r.date !== 'string' || !DATE_RE.test(r.date) || Number.isNaN(Date.parse(`${r.date}T00:00:00Z`))
        || new Date(Date.parse(`${r.date}T00:00:00Z`)).toISOString().slice(0, 10) !== r.date) return bad('date must be a real YYYY-MM-DD')
      if (r.date < oldest || r.date > daysBefore(today, -1)) return bad('date out of range')
      for (const k of ['repo', 'agent', 'model']) {
        if (typeof r[k] !== 'string' || !LABEL_RE.test(r[k])) return bad(`${k} must be 1-64 of A-Z a-z 0-9 . _ : -`)
      }
      if (typeof r.session !== 'string' || !SESSION_RE.test(r.session)) return bad('session must be 8-64 lowercase hex')
      const n = {}
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) {
        const v = r[k]
        if (!Number.isInteger(v) || v < 0 || v > MAX_TOKENS) return bad(`${k} must be a whole number 0..${MAX_TOKENS}`)
        n[k] = v
      }
      const hide = x => (sensitive.has(sensKey(x)) ? PRIVATE_LABEL : x)
      clean.push({ session: r.session, date: r.date, agent: r.agent, model: r.model, repo: hide(r.repo), ...n })
    }
    db.transaction(() => { for (const c of clean) stmtUpsert.run(c) })()
    const pruneBefore = daysBefore(today, KEEP_DAYS)
    stmtIngPrune.run(pruneBefore)
    return { ok: true, stored: clean.length }
  }

  /**
   * The response of GET /usage/daily: the last `days` WIB days, oldest first,
   * today last, a day with nothing noted as zeros. A day that has ingest rows
   * also carries cacheRead, cacheWrite, byAgent, byRepo and byModel.
   * @param {number} [days]
   */
  function daily(days = DEFAULT_DAYS) {
    const n = Math.min(MAX_DAYS, Math.max(1, Math.floor(days)))
    const end = wibDate(now())
    const start = daysBefore(end, n - 1)
    const owned = new Set(stmtIngSessions.all(start, end).map(r => `${r.date}|${r.session}`))
    const sl = new Map()
    for (const r of stmtRows.all(start, end)) {
      const a = sl.get(r.date) ?? { input: 0, output: 0, cost: 0 }
      a.cost += r.cost
      // Tokens of a session the transcript covers that day come from ingest
      if (!owned.has(`${r.date}|${hashSession(r.session_id)}`)) { a.input += r.input; a.output += r.output }
      sl.set(r.date, a)
    }
    const ing = new Map(stmtIngDay.all(start, end).map(r => [r.date, r]))
    // Sensitive names are masked again on read, so a name stored before the
    // list grew (or as an agent label) still never leaves
    const group = stmt => {
      const m = new Map()
      for (const r of stmt.all(start, end)) {
        const list = m.get(r.date) ?? []
        const label = sensitive.has(sensKey(r.label)) ? PRIVATE_LABEL : r.label
        const same = list.find(x => x[0] === label)
        if (same) same[1] += r.tokens
        else list.push([label, r.tokens])
        m.set(r.date, list)
      }
      for (const list of m.values()) list.sort((a, b) => b[1] - a[1])
      return m
    }
    const byAgent = group(stmtByAgent), byRepo = group(stmtByRepo), byModel = group(stmtByModel)
    const out = []
    for (let i = n - 1; i >= 0; i--) {
      const date = daysBefore(end, i)
      const s = sl.get(date)
      const g = ing.get(date)
      const day = {
        date,
        input: Math.round((s?.input ?? 0) + (g?.input ?? 0)),
        output: Math.round((s?.output ?? 0) + (g?.output ?? 0)),
        costUsd: roundUsd(s?.cost ?? 0),
      }
      if (g) {
        day.cacheRead = g.cr
        day.cacheWrite = g.cw
        day.byAgent = byAgent.get(date).map(([agent, tokens]) => ({ agent, tokens }))
        day.byRepo = byRepo.get(date).map(([repo, tokens]) => ({ repo, tokens }))
        day.byModel = byModel.get(date).map(([model, tokens]) => ({ model, tokens }))
      }
      out.push(day)
    }
    return { tz: USAGE_TZ, estimated: true, days: out }
  }

  return { note, daily, ingest }
}
