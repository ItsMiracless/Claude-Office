/**
 * usage.test.ts - tokens and cost per day (server/usage.js): the WIB day,
 * growth of cumulative totals, a session that crosses midnight, and
 * GET /usage/daily (token required, days validated, numbers only).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import request from 'supertest'
import { createUsage, parseDays, wibDate, USAGE_TZ } from '../server/usage.js'
import { loadOffice, postAuthed, removeOffice, type Office } from './helpers'

// 2026-11-09 12:00 WIB = 05:00 UTC
const NOON_WIB = Date.UTC(2026, 10, 9, 5, 0, 0)
const HOUR = 3_600_000

function fresh(start = NOON_WIB) {
  const clock = { t: start }
  const usage = createUsage(new Database(':memory:'), { now: () => clock.t })
  return { usage, clock }
}

describe('wibDate', () => {
  it('uses UTC+7, whatever the server time zone is', () => {
    expect(wibDate(Date.UTC(2026, 10, 9, 16, 59, 59))).toBe('2026-11-09')
    expect(wibDate(Date.UTC(2026, 10, 9, 17, 0, 0))).toBe('2026-11-10')
    expect(wibDate(Date.UTC(2026, 11, 31, 17, 0, 0))).toBe('2027-01-01')
  })
})

describe('parseDays', () => {
  it.each([[undefined, 30], ['7', 7], ['30', 30], ['90', 90], ['1', 1]])('%s -> %s', (raw, n) => {
    expect(parseDays(raw)).toBe(n)
  })
  it.each([['0'], ['91'], ['-1'], ['1.5'], ['abc'], [''], ['1e2'], ['0007x']])('%j is refused', raw => {
    expect(parseDays(raw as string)).toBeNull()
  })
  it('refuses a repeated query value', () => {
    expect(parseDays(['7', '8'] as unknown as string)).toBeNull()
  })
})

describe('createUsage', () => {
  it('days with nothing noted are zeros, oldest first, today last', () => {
    const { usage } = fresh()
    const r = usage.daily(7)
    expect(r.tz).toBe(USAGE_TZ)
    expect(r.estimated).toBe(true)
    expect(r.days).toHaveLength(7)
    expect(r.days[0].date).toBe('2026-11-03')
    expect(r.days[6].date).toBe('2026-11-09')
    expect(r.days.every(d => d.input === 0 && d.output === 0 && d.costUsd === 0)).toBe(true)
  })

  it('books the growth of a session cumulative totals, not the totals', () => {
    const { usage } = fresh()
    usage.note('s1', { input: 100, output: 10, cost: 0.5 })
    usage.note('s1', { input: 400, output: 50, cost: 1.25 })
    usage.note('s2', { input: 1000, output: 200, cost: 2 })
    expect(usage.daily(1).days[0]).toEqual({ date: '2026-11-09', input: 1400, output: 250, costUsd: 3.25 })
  })

  it('a lower reading never takes anything back', () => {
    const { usage } = fresh()
    usage.note('s1', { input: 500, output: 50, cost: 1 })
    usage.note('s1', { input: 20, output: 5, cost: 0.1 })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 500, output: 50, costUsd: 1 })
  })

  it('a session across WIB midnight books only the new growth on the new day', () => {
    const { usage, clock } = fresh(Date.UTC(2026, 10, 9, 16, 0, 0)) // 23:00 WIB
    usage.note('s1', { input: 1000, output: 100, cost: 1 })
    clock.t += 2 * HOUR // 01:00 WIB next day
    usage.note('s1', { input: 1300, output: 130, cost: 1.4 })
    const [d9, d10] = usage.daily(2).days
    expect(d9).toEqual({ date: '2026-11-09', input: 1000, output: 100, costUsd: 1 })
    expect(d10).toEqual({ date: '2026-11-10', input: 300, output: 30, costUsd: 0.4 })
  })

  it('a session idle for days resumes from its last total', () => {
    const { usage, clock } = fresh()
    usage.note('s1', { input: 1000, output: 100, cost: 1 })
    clock.t += 3 * 24 * HOUR
    usage.note('s1', { input: 1200, output: 150, cost: 1.5 })
    const days = usage.daily(4).days
    expect(days[0]).toMatchObject({ date: '2026-11-09', input: 1000 })
    expect(days[1].input + days[2].input).toBe(0)
    expect(days[3]).toMatchObject({ date: '2026-11-12', input: 200, output: 50, costUsd: 0.5 })
  })

  it('totals over 7 and 30 days add up the days', () => {
    const { usage, clock } = fresh()
    for (let i = 0; i < 10; i++) {
      usage.note(`s${i}`, { input: 100 * (i + 1), output: 10, cost: 1 })
      clock.t += 24 * HOUR
    }
    clock.t -= 24 * HOUR
    const sum = (n: number) => usage.daily(n).days.reduce((a, d) => a + d.input, 0)
    expect(sum(30)).toBe(5500)
    expect(sum(7)).toBe(100 * (4 + 5 + 6 + 7 + 8 + 9 + 10))
  })

  it('refuses junk readings and keeps going', () => {
    const { usage } = fresh()
    usage.note('', { input: 5 })
    usage.note('s1', { input: -1 })
    usage.note('s1', { input: Number.NaN })
    usage.note('s1', { input: '5' as unknown as number })
    usage.note('s1', { input: 7, output: 3 })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 7, output: 3 })
  })

  it('daily() clamps days to 1..90', () => {
    const { usage } = fresh()
    expect(usage.daily(0).days).toHaveLength(1)
    expect(usage.daily(500).days).toHaveLength(90)
  })

  it('survives a restart: a new store on the same db continues the same totals', () => {
    const db = new Database(':memory:')
    const a = createUsage(db, { now: () => NOON_WIB })
    a.note('s1', { input: 100, output: 10, cost: 1 })
    const b = createUsage(db, { now: () => NOON_WIB + HOUR })
    b.note('s1', { input: 150, output: 20, cost: 1.5 })
    expect(b.daily(1).days[0]).toMatchObject({ input: 150, output: 20, costUsd: 1.5 })
  })
})

describe('GET /usage/daily', () => {
  let office: Office
  beforeAll(async () => { office = await loadOffice() })
  afterAll(() => removeOffice(office))

  const get = (qs = '', token?: string) => {
    const r = request(office.server.app).get(`/usage/daily${qs}`)
    return token === undefined ? r : r.set('Authorization', `Bearer ${token}`)
  }

  it('needs the office token', async () => {
    expect((await get()).status).toBe(401)
    expect((await get('', 'wrong')).status).toBe(401)
  })

  it('answers 30 zero days by default, with the contract fields', async () => {
    const res = await get('', office.server.AUTH_TOKEN)
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body.tz).toBe('Asia/Jakarta')
    expect(res.body.estimated).toBe(true)
    expect(res.body.days).toHaveLength(30)
    expect(Object.keys(res.body.days[0]).sort()).toEqual(['costUsd', 'date', 'input', 'output'])
  })

  it('rejects a bad days value', async () => {
    for (const q of ['?days=0', '?days=91', '?days=x', '?days=1&days=2']) {
      expect((await get(q, office.server.AUTH_TOKEN)).status).toBe(400)
    }
  })

  it('a status report lands in today', async () => {
    const { server } = office
    const post = await postAuthed(server, '/status', {
      type: 'session_status', sessionId: 'usage-s1', project: 'demo', model: 'Sonnet',
      cost: 0.75, context: { used: 10, size: 200000, input: 12000, output: 3000 },
    })
    expect(post.status).toBe(200)
    const res = await get('?days=7', server.AUTH_TOKEN)
    const today = res.body.days[6]
    expect(today).toMatchObject({ input: 12000, output: 3000, costUsd: 0.75 })
    expect(JSON.stringify(res.body)).not.toContain('demo')
    expect(JSON.stringify(res.body)).not.toContain('usage-s1')
  })
})
