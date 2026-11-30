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
 * So every figure is an estimate (`estimated: true` in the response), not a
 * bill. The table holds session ids and numbers, never text.
 */

export const USAGE_TZ = 'Asia/Jakarta'
export const DEFAULT_DAYS = 30
export const MAX_DAYS = 90
// Rows older than this are dropped (the base of a session unseen that long
// is then 0: such a session is a new one for every practical purpose)
const KEEP_DAYS = 400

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

const roundUsd = n => Math.round(n * 1e6) / 1e6
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0

/**
 * @param {import('better-sqlite3').Database} db  chat.db in production, in-memory in tests
 * @param {{ now?: () => number }} [opts]
 */
export function createUsage(db, { now = () => Date.now() } = {}) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS daily_session_usage (' +
    '  date TEXT NOT NULL, session_id TEXT NOT NULL,' + // WIB YYYY-MM-DD
    '  base_input REAL NOT NULL, max_input REAL NOT NULL,' +
    '  base_output REAL NOT NULL, max_output REAL NOT NULL,' +
    '  base_cost REAL NOT NULL, max_cost REAL NOT NULL,' +
    '  PRIMARY KEY (date, session_id)' +
    ') WITHOUT ROWID'
  )
  const stmtRow = db.prepare('SELECT * FROM daily_session_usage WHERE date = ? AND session_id = ?')
  const stmtBefore = db.prepare('SELECT max_input, max_output, max_cost FROM daily_session_usage WHERE session_id = ? AND date < ? ORDER BY date DESC LIMIT 1')
  const stmtInsert = db.prepare('INSERT INTO daily_session_usage VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const stmtUpdate = db.prepare('UPDATE daily_session_usage SET max_input = ?, max_output = ?, max_cost = ? WHERE date = ? AND session_id = ?')
  const stmtRange = db.prepare(
    'SELECT date, SUM(max_input - base_input) AS input, SUM(max_output - base_output) AS output, SUM(max_cost - base_cost) AS cost ' +
    'FROM daily_session_usage WHERE date >= ? AND date <= ? GROUP BY date'
  )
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
   * The response of GET /usage/daily: the last `days` WIB days, oldest first,
   * today last, a day with nothing noted as zeros.
   * @param {number} [days]
   */
  function daily(days = DEFAULT_DAYS) {
    const n = Math.min(MAX_DAYS, Math.max(1, Math.floor(days)))
    const end = wibDate(now())
    const start = daysBefore(end, n - 1)
    const byDate = new Map(stmtRange.all(start, end).map(r => [r.date, r]))
    const out = []
    for (let i = n - 1; i >= 0; i--) {
      const date = daysBefore(end, i)
      const r = byDate.get(date)
      out.push({
        date,
        input: Math.round(r?.input ?? 0),
        output: Math.round(r?.output ?? 0),
        costUsd: roundUsd(r?.cost ?? 0),
      })
    }
    return { tz: USAGE_TZ, estimated: true, days: out }
  }

  return { note, daily }
}
