/**
 * usage-ingest.test.ts - POST /usage/ingest and the merged GET /usage/daily
 * (server/usage.js): strict validation, idempotent upsert, no double count
 * with the status-line source, sensitive repos stored as "private".
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import request from 'supertest'
import { createUsage, hashSession, sensitiveSet } from '../server/usage.js'
import { loadOffice, removeOffice, type Office } from './helpers'

const NOON_WIB = Date.UTC(2026, 10, 9, 5, 0, 0) // 2026-11-09 12:00 WIB
const TODAY = '2026-11-09'

function fresh(sensitive?: Set<string>) {
  const db = new Database(':memory:')
  const usage = createUsage(db, { now: () => NOON_WIB, ...(sensitive ? { sensitive } : {}) })
  return { db, usage }
}

const row = (o: Record<string, unknown> = {}) => ({
  date: TODAY, repo: 'demo-app', agent: 'main', model: 'claude-sonnet-5-5',
  input: 100, output: 50, cacheRead: 1000, cacheWrite: 200, session: 'aaaaaaaaaaaaaaaa', ...o,
})

describe('usage.ingest validation', () => {
  it('stores a good row and answers the count', () => {
    const { usage } = fresh()
    expect(usage.ingest({ rows: [row()] })).toEqual({ ok: true, stored: 1 })
  })

  it.each([
    ['not an array', { rows: 'x' }],
    ['no body', undefined],
    ['empty', { rows: [] }],
    ['too many', { rows: Array.from({ length: 501 }, () => row()) }],
    ['row not object', { rows: [5] }],
    ['bad date shape', { rows: [row({ date: '2026-11-9' })] }],
    ['impossible date', { rows: [row({ date: '2026-02-31' })] }],
    ['far future', { rows: [row({ date: '2026-11-12' })] }],
    ['too old', { rows: [row({ date: '2024-01-01' })] }],
    ['path as repo', { rows: [row({ repo: '/home/u/app' })] }],
    ['space in agent', { rows: [row({ agent: 'a b' })] }],
    ['long model', { rows: [row({ model: 'm'.repeat(65) })] }],
    ['empty repo', { rows: [row({ repo: '' })] }],
    ['uppercase session', { rows: [row({ session: 'AAAAAAAAAAAAAAAA' })] }],
    ['short session', { rows: [row({ session: 'abc' })] }],
    ['negative', { rows: [row({ input: -1 })] }],
    ['float', { rows: [row({ output: 1.5 })] }],
    ['string number', { rows: [row({ cacheRead: '5' })] }],
    ['huge', { rows: [row({ cacheWrite: 1e12 })] }],
    ['missing field', { rows: [(({ cacheRead: _c, ...r }) => r)(row())] }],
  ])('refuses %s', (_n, body) => {
    const { usage, db } = fresh()
    const r = usage.ingest(body as never)
    expect(r.ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_ingest').get()).toEqual({ n: 0 })
  })

  it('one bad row refuses the whole body, nothing stored', () => {
    const { usage, db } = fresh()
    expect(usage.ingest({ rows: [row(), row({ input: -5, agent: 'x' })] }).ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_ingest').get()).toEqual({ n: 0 })
  })
})

describe('usage.ingest upsert', () => {
  it('re-sending the same cumulative totals changes nothing', () => {
    const { usage } = fresh()
    usage.ingest({ rows: [row()] })
    usage.ingest({ rows: [row()] })
    usage.ingest({ rows: [row()] })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 100, output: 50, cacheRead: 1000, cacheWrite: 200 })
  })

  it('a larger total replaces, a smaller one never lowers', () => {
    const { usage } = fresh()
    usage.ingest({ rows: [row()] })
    usage.ingest({ rows: [row({ input: 400, output: 10 })] })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 400, output: 50 })
  })

  it('rows of different sessions, agents and models add up', () => {
    const { usage } = fresh()
    usage.ingest({ rows: [
      row(), row({ agent: 'general-purpose' }), row({ model: 'claude-opus-5' }),
      row({ session: 'bbbbbbbbbbbbbbbb' }),
    ] })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 400, output: 200, cacheRead: 4000, cacheWrite: 800 })
  })
})

describe('usage.daily with ingest', () => {
  it('adds cache fields and breakdowns only on days that have ingest', () => {
    const { usage } = fresh()
    usage.ingest({ rows: [
      row({ repo: 'app-a', agent: 'main', input: 10, output: 0, cacheRead: 0, cacheWrite: 0 }),
      row({ repo: 'app-b', agent: 'Sasha', model: 'claude-opus-5', session: 'bbbbbbbbbbbbbbbb', input: 100, output: 100, cacheRead: 0, cacheWrite: 0 }),
    ] })
    const { days } = usage.daily(3)
    expect(Object.keys(days[0]).sort()).toEqual(['costUsd', 'date', 'input', 'output'])
    const d = days[2]
    expect(d.byAgent).toEqual([{ agent: 'Sasha', tokens: 200 }, { agent: 'main', tokens: 10 }])
    expect(d.byRepo).toEqual([{ repo: 'app-b', tokens: 200 }, { repo: 'app-a', tokens: 10 }])
    expect(d.byModel).toEqual([{ model: 'claude-opus-5', tokens: 200 }, { model: 'claude-sonnet-5-5', tokens: 10 }])
    expect(d.cacheRead).toBe(0)
  })

  it('no double count: a status-line session that has ingest rows that day gives its tokens to ingest, keeps its cost', () => {
    const { usage } = fresh()
    usage.note('real-session-id', { input: 5000, output: 900, cost: 2 })
    usage.note('other-session', { input: 300, output: 30, cost: 0.5 })
    usage.ingest({ rows: [row({ session: hashSession('real-session-id'), input: 7000, output: 1200 })] })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 7000 + 300, output: 1200 + 30, costUsd: 2.5 })
  })

  it('an ingest session of another day does not hide a status-line day', () => {
    const { usage } = fresh()
    usage.note('real-session-id', { input: 5000, output: 900, cost: 2 })
    usage.ingest({ rows: [row({ date: '2026-11-08', session: hashSession('real-session-id'), input: 1 })] })
    expect(usage.daily(1).days[0]).toMatchObject({ input: 5000, output: 900 })
  })

  it('stays zero-filled and oldest first', () => {
    const { usage } = fresh()
    usage.ingest({ rows: [row({ date: '2026-11-07' })] })
    const days = usage.daily(3).days
    expect(days.map(d => d.date)).toEqual(['2026-11-07', '2026-11-08', '2026-11-09'])
    expect(days[1].input).toBe(0)
  })
})

describe('sensitive repos', () => {
  it('Private-Vault is stored and returned as private, in any spelling', () => {
    const { usage, db } = fresh()
    usage.ingest({ rows: [
      row({ repo: 'Private-Vault' }),
      row({ repo: 'private_vault', session: 'bbbbbbbbbbbbbbbb' }),
      row({ repo: 'PRIVATE-VAULT', session: 'cccccccccccccccc' }),
    ] })
    const d = usage.daily(1).days[0]
    expect(d.byRepo).toEqual([{ repo: 'private', tokens: 3 * 1350 }])
    const dump = JSON.stringify(db.prepare('SELECT * FROM usage_ingest').all()) + JSON.stringify(d)
    expect(dump.toLowerCase()).not.toContain('vault')
  })

  it('the env list adds names; sensitiveSet parses it', () => {
    const set = sensitiveSet(' client-x , Other_Repo ,,')
    expect([...set].sort()).toEqual(['client-x', 'other-repo', 'private-vault'])
    const { usage } = fresh(set)
    usage.ingest({ rows: [row({ repo: 'Client-X' }), row({ repo: 'public-app', session: 'bbbbbbbbbbbbbbbb' })] })
    const repos = usage.daily(1).days[0].byRepo!.map(r => r.repo).sort()
    expect(repos).toEqual(['private', 'public-app'])
  })
})

describe('masking on read', () => {
  it('a name stored before the sensitive list grew, and an agent label, are masked when read', () => {
    const db = new Database(':memory:')
    const before = createUsage(db, { now: () => NOON_WIB, sensitive: new Set() })
    before.ingest({ rows: [
      row({ repo: 'client-x', agent: 'client-x' }),
      row({ repo: 'public-app', agent: 'main', session: 'bbbbbbbbbbbbbbbb' }),
      row({ repo: 'Client_X', agent: 'main', session: 'cccccccccccccccc' }),
    ] })
    const after = createUsage(db, { now: () => NOON_WIB, sensitive: sensitiveSet('client-x') })
    const d = after.daily(1).days[0]
    expect(d.byRepo!.map(r => r.repo).sort()).toEqual(['private', 'public-app'])
    expect(d.byRepo!.find(r => r.repo === 'private')!.tokens).toBe(2 * 1350)
    expect(d.byAgent!.map(a => a.agent).sort()).toEqual(['main', 'private'])
    expect(JSON.stringify(d).toLowerCase()).not.toContain('client')
  })
})

describe('HTTP', () => {
  let office: Office
  beforeAll(async () => { office = await loadOffice({ env: { AGENT_OFFICE_SENSITIVE_REPOS: 'secret-proj' } }) })
  afterAll(() => removeOffice(office))
  const post = (body: unknown, token: string | null = office?.server.AUTH_TOKEN) => {
    const r = request(office.server.app).post('/usage/ingest').send(body as object)
    return token === null ? r : r.set('Authorization', `Bearer ${token}`)
  }

  it('needs the token', async () => {
    expect((await post({ rows: [row()] }, null)).status).toBe(401)
    expect((await post({ rows: [row()] }, 'nope')).status).toBe(401)
  })

  it('an unauthenticated big body is never accepted or buffered at the ingest size', async () => {
    const r = await post({ rows: Array.from({ length: 1000 }, () => row()) }, null)
    expect([401, 413]).toContain(r.status)
    const g = await request(office.server.app).get('/usage/daily?days=1').set('Authorization', `Bearer ${office.server.AUTH_TOKEN}`)
    expect(g.body.days[0]).not.toHaveProperty('byAgent')
  })

  it('400 on a bad row, with the reason and no echo of the value', async () => {
    const r = await post({ rows: [row({ repo: '/secret/path' })] })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/rows\[0\]: repo/)
    expect(JSON.stringify(r.body)).not.toContain('/secret/path')
  })

  it('413 over the body limit', async () => {
    const r = await post({ rows: Array.from({ length: 2000 }, () => row()) })
    expect(r.status).toBe(413)
  })

  it('stores and shows up in GET /usage/daily (today is the real WIB today)', async () => {
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
    const r = await post({ rows: [row({ date: today, repo: 'secret-proj', agent: 'Sasha' }), row({ date: today, session: 'bbbbbbbbbbbbbbbb', repo: 'public-app' })] })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, stored: 2 })
    const g = await request(office.server.app).get('/usage/daily?days=7').set('Authorization', `Bearer ${office.server.AUTH_TOKEN}`)
    const d = g.body.days[6]
    expect(d).toMatchObject({ date: today, input: 200, output: 100, cacheRead: 2000, cacheWrite: 400 })
    expect(d.byRepo.map((x: { repo: string }) => x.repo).sort()).toEqual(['private', 'public-app'])
    expect(JSON.stringify(g.body)).not.toContain('secret-proj')
    expect(g.body.days[0]).not.toHaveProperty('byAgent')
  })
})
