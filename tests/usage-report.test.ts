/**
 * usage-report.test.ts - hooks/usage-report.py on synthetic, anonymous
 * transcripts: per-day/agent/model totals, stream-line dedup, sidechains,
 * cache, WIB days, sensitive repos, nothing but numbers and labels leaving,
 * and a silent, non-blocking failure.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT = resolve(__dirname, '../hooks/usage-report.py')
const TOKEN = 'ab'.repeat(24)
const CANARY = 'CANARY-PROMPT-TEXT-9f3'

let root: string
let home: string
let config: string
let transcript: string

type Row = { date: string; repo: string; agent: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number; session: string }

const usage = (i: number, o: number, cr: number, cw: number) => ({
  input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw,
  server_tool_use: { web_search_requests: 0 },
})
const assistant = (o: { id: string; req?: string; ts: string; cwd: string; usage: unknown; model?: string; side?: boolean; agent?: string; sid?: string }) => JSON.stringify({
  type: 'assistant', isSidechain: !!o.side, sessionId: o.sid ?? 'sess-demo-1', cwd: o.cwd, timestamp: o.ts,
  requestId: o.req ?? `req_${o.id}`, ...(o.agent ? { attributionAgent: o.agent } : {}),
  message: { id: o.id, model: o.model ?? 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: CANARY }], usage: o.usage },
})
const userLine = () => JSON.stringify({ type: 'user', sessionId: 'sess-demo-1', cwd: '/x', timestamp: '2026-11-09T05:00:00Z', message: { role: 'user', content: CANARY } })

function repoDir(name: string) {
  const d = join(root, 'work', name)
  mkdirSync(join(d, '.git'), { recursive: true })
  mkdirSync(join(d, 'src', 'deep'), { recursive: true })
  return d
}

function run(args: string[], input = '', env: Record<string, string> = {}) {
  return spawnSync('python3', ['-I', SCRIPT, ...args], {
    input, encoding: 'utf8', timeout: 20_000,
    env: { PATH: process.env.PATH ?? '', HOME: home, CLAUDE_CONFIG_DIR: config, AGENT_OFFICE_HOME: join(home, '.agent-office'), ...env },
  })
}
// The test's own HTTP server lives in this process: a send test must not block its event loop
function runAsync(args: string[], input: string, env: Record<string, string> = {}) {
  return new Promise<{ status: number | null; out: string }>(resolveRun => {
    const p = spawn('python3', ['-I', SCRIPT, ...args], {
      env: { PATH: process.env.PATH ?? '', HOME: home, CLAUDE_CONFIG_DIR: config, AGENT_OFFICE_HOME: join(home, '.agent-office'), ...env },
    })
    let out = ''
    p.stdout.on('data', c => { out += c })
    p.stderr.on('data', c => { out += c })
    p.on('close', status => resolveRun({ status, out }))
    p.stdin.end(input)
  })
}
const hookPayload = () => JSON.stringify({ transcript_path: transcript, session_id: 'sess-demo-1', cwd: '/x' })
const dry = (env: Record<string, string> = {}) => JSON.parse(run(['--dry-run'], hookPayload(), env).stdout).rows as Row[]

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'usage-report-'))
  home = join(root, 'home')
  config = join(home, '.claude')
  const app = repoDir('demo-app')
  const vault = repoDir('Private-Vault')
  const proj = join(config, 'projects', '-work-demo-app')
  mkdirSync(proj, { recursive: true })
  transcript = join(proj, 'sess-demo-1.jsonl')
  const lines = [
    userLine(),
    // one message streamed over three lines: usage grows, counted once (the largest)
    assistant({ id: 'msg_1', ts: '2026-11-09T05:00:00Z', cwd: join(app, 'src', 'deep'), usage: usage(10, 5, 1000, 200) }),
    assistant({ id: 'msg_1', ts: '2026-11-09T05:00:01Z', cwd: join(app, 'src', 'deep'), usage: usage(10, 40, 1000, 200) }),
    assistant({ id: 'msg_1', ts: '2026-11-09T05:00:02Z', cwd: join(app, 'src', 'deep'), usage: usage(10, 80, 1000, 200) }),
    assistant({ id: 'msg_2', ts: '2026-11-09T06:00:00Z', cwd: app, usage: usage(3, 20, 500, 0) }),
    // another model, same day
    assistant({ id: 'msg_3', ts: '2026-11-09T06:30:00Z', cwd: app, usage: usage(1, 1, 0, 0), model: 'claude-opus-5' }),
    // 17:30Z is 00:30 WIB the next day
    assistant({ id: 'msg_4', ts: '2026-11-09T17:30:00Z', cwd: app, usage: usage(7, 7, 7, 7) }),
    // inline sidechain with an agent name
    assistant({ id: 'msg_5', ts: '2026-11-09T07:00:00Z', cwd: app, usage: usage(2, 300, 4000, 100), side: true, agent: 'Sasha' }),
    // synthetic and empty ones are not counted
    assistant({ id: 'msg_6', ts: '2026-11-09T07:00:00Z', cwd: app, usage: usage(5, 5, 5, 5), model: '<synthetic>' }),
    assistant({ id: 'msg_7', ts: '2026-11-09T07:00:00Z', cwd: app, usage: usage(0, 0, 0, 0) }),
    'not json at all',
    '{"type":"assistant","message":{"usage":"broken"}}',
  ]
  writeFileSync(transcript, lines.join('\n') + '\n')
  // a subagent file in the session's subagents/ folder, named by its meta
  const sub = join(proj, 'sess-demo-1', 'subagents')
  mkdirSync(sub, { recursive: true })
  writeFileSync(join(sub, 'agent-aaa.jsonl'), [
    assistant({ id: 'msg_s1', ts: '2026-11-09T08:00:00Z', cwd: app, usage: usage(4, 100, 2000, 50), side: true }),
    assistant({ id: 'msg_s1', ts: '2026-11-09T08:00:01Z', cwd: app, usage: usage(4, 150, 2000, 50), side: true }),
  ].join('\n') + '\n')
  writeFileSync(join(sub, 'agent-aaa.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: CANARY }))
  // a second session in the sensitive repo
  writeFileSync(join(proj, 'sess-vault.jsonl'), assistant({ id: 'msg_v1', ts: '2026-11-09T05:00:00Z', cwd: vault, sid: 'sess-vault', usage: usage(9, 9, 9, 9) }) + '\n')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('usage-report.py parsing', () => {
  it('sums per day, agent and model; counts a streamed message once', () => {
    const rows = dry()
    const get = (date: string, agent: string, model: string) => rows.find(r => r.date === date && r.agent === agent && r.model === model)
    // msg_1 (largest of its 3 lines) + msg_2
    expect(get('2026-11-09', 'main', 'claude-sonnet-5-5')).toMatchObject({ input: 13, output: 100, cacheRead: 1500, cacheWrite: 200, repo: 'demo-app' })
    expect(get('2026-11-09', 'main', 'claude-opus-5')).toMatchObject({ input: 1, output: 1 })
    // WIB midnight: its own day
    expect(get('2026-11-10', 'main', 'claude-sonnet-5-5')).toMatchObject({ input: 7, output: 7, cacheRead: 7, cacheWrite: 7 })
  })

  it('splits subagents: inline sidechain by attributionAgent, file by meta agentType', () => {
    const rows = dry()
    expect(rows.find(r => r.agent === 'Sasha')).toMatchObject({ input: 2, output: 300, cacheRead: 4000, cacheWrite: 100 })
    expect(rows.find(r => r.agent === 'general-purpose')).toMatchObject({ input: 4, output: 150, cacheRead: 2000, cacheWrite: 50 })
  })

  it('repo is the folder name of the repo root, not the path, even from a subfolder', () => {
    const rows = dry()
    expect(new Set(rows.map(r => r.repo))).toEqual(new Set(['demo-app']))
    expect(JSON.stringify(rows)).not.toContain(root)
  })

  it('one hashed session id for the whole session, 16 hex', () => {
    const rows = dry()
    const want = createHash('sha256').update('sess-demo-1').digest('hex').slice(0, 16)
    expect(new Set(rows.map(r => r.session))).toEqual(new Set([want]))
    expect(JSON.stringify(rows)).not.toContain('sess-demo-1')
  })

  it('carries only numbers and labels: no text from the transcript or meta', () => {
    const out = run(['--dry-run'], hookPayload()).stdout
    expect(out).not.toContain(CANARY)
    for (const r of JSON.parse(out).rows as Row[]) {
      expect(Object.keys(r).sort()).toEqual(['agent', 'cacheRead', 'cacheWrite', 'date', 'input', 'model', 'output', 'repo', 'session'])
      expect(r.model).toMatch(/^[A-Za-z0-9._:-]{1,64}$/)
    }
  })

  it('Private-Vault never leaves the machine under its name', () => {
    const p = JSON.stringify({ transcript_path: join(config, 'projects', '-work-demo-app', 'sess-vault.jsonl') })
    const out = run(['--dry-run'], p).stdout
    expect(JSON.parse(out).rows[0]).toMatchObject({ repo: 'private', input: 9, cacheWrite: 9 })
    expect(out.toLowerCase()).not.toContain('vault')
  })

  it('AGENT_OFFICE_SENSITIVE_REPOS adds names', () => {
    const rows = dry({ AGENT_OFFICE_SENSITIVE_REPOS: 'Demo_App' })
    expect(new Set(rows.map(r => r.repo))).toEqual(new Set(['private']))
  })

  it('--all finds every recent transcript', () => {
    const out = JSON.parse(run(['--all', '--days', '90', '--dry-run']).stdout)
    // mtimes are now: both sessions are found
    expect(new Set((out.rows as Row[]).map(r => r.repo))).toEqual(new Set(['demo-app', 'private']))
  })

  const repoOf = (id: string, cwd: string, env: Record<string, string> = {}) => {
    const t = join(config, 'projects', '-x', `${id}.jsonl`)
    mkdirSync(join(config, 'projects', '-x'), { recursive: true })
    writeFileSync(t, assistant({ id: `msg_${id}`, ts: '2026-11-09T05:00:00Z', cwd, sid: id, usage: usage(1, 1, 1, 1) }) + '\n')
    const r = run(['--dry-run'], JSON.stringify({ transcript_path: t }), env)
    return { rows: JSON.parse(r.stdout).rows as Row[], raw: r.stdout }
  }

  it('no git root: "lainnya", never the name of the cwd folder (client folder, subfolder, home)', () => {
    const klien = join(root, 'data', 'PT-Klien-X')
    mkdirSync(join(klien, '2025'), { recursive: true })
    for (const cwd of [klien, join(klien, '2025'), '/home/someperson', root]) {
      const { rows, raw } = repoOf('s' + Math.abs([...cwd].reduce((h, c) => h * 31 + c.charCodeAt(0), 7)), cwd)
      expect(rows[0].repo).toBe('lainnya')
      expect(raw).not.toMatch(/Klien|2025|someperson/)
    }
  })

  it('Windows paths are never named (not inspectable here, so no git root)', () => {
    for (const [i, cwd] of ['C:\\Users\\Irvin\\Documents\\KlienX', 'C:\\Users\\Irvin', 'D:/Data/PT-Klien-Y/2025'].entries()) {
      const { rows, raw } = repoOf(`win${i}`, cwd)
      expect(rows[0].repo).toBe('lainnya')
      expect(raw).not.toMatch(/Irvin|KlienX|Klien-Y|Documents/)
    }
  })

  it('a git root that is a home folder is not a repo name', () => {
    const fakeHome = join(root, 'home')
    mkdirSync(join(fakeHome, '.git'), { recursive: true })
    mkdirSync(join(fakeHome, 'notes'), { recursive: true })
    expect(repoOf('homegit', join(fakeHome, 'notes')).rows[0].repo).toBe('lainnya')
  })

  it('a git repo under a client-named parent folder is named by the repo only', () => {
    const d = join(root, 'data', 'PT-Klien-Z', 'my-repo')
    mkdirSync(join(d, '.git'), { recursive: true })
    const { rows, raw } = repoOf('nested', join(d, 'src'))
    expect(rows[0].repo).toBe('my-repo')
    expect(raw).not.toContain('Klien')
  })

  it('AGENT_OFFICE_REPO_ALLOWLIST limits the names that may leave', () => {
    const d = join(root, 'work', 'demo-app')
    expect(repoOf('al1', d, { AGENT_OFFICE_REPO_ALLOWLIST: 'demo-app, other' }).rows[0].repo).toBe('demo-app')
    expect(repoOf('al2', d, { AGENT_OFFICE_REPO_ALLOWLIST: 'other' }).rows[0].repo).toBe('lainnya')
  })

  it('dates outside the last 400 days / tomorrow are dropped on the client', () => {
    const t = join(config, 'projects', '-x', 'sess-old.jsonl')
    writeFileSync(t, [
      assistant({ id: 'o1', ts: '2020-01-01T05:00:00Z', cwd: join(root, 'work', 'demo-app'), sid: 'sess-old', usage: usage(1, 1, 1, 1) }),
      assistant({ id: 'o2', ts: '2999-01-01T05:00:00Z', cwd: join(root, 'work', 'demo-app'), sid: 'sess-old', usage: usage(1, 1, 1, 1) }),
      assistant({ id: 'o3', ts: new Date().toISOString(), cwd: join(root, 'work', 'demo-app'), sid: 'sess-old', usage: usage(2, 2, 2, 2) }),
    ].join('\n') + '\n')
    const rows = JSON.parse(run(['--dry-run'], JSON.stringify({ transcript_path: t })).stdout).rows as Row[]
    expect(rows).toHaveLength(1)
    expect(rows[0].input).toBe(2)
  })
})

describe('usage-report.py only reads under the projects folder', () => {
  const dryOf = (p: string) => run(['--dry-run'], JSON.stringify({ transcript_path: p }))

  it('a transcript_path outside ~/.claude/projects is ignored, silently', () => {
    const outside = join(root, 'elsewhere')
    mkdirSync(outside, { recursive: true })
    const f = join(outside, 'x.jsonl')
    writeFileSync(f, assistant({ id: 'out1', ts: '2026-11-09T05:00:00Z', cwd: root, usage: usage(1, 1, 1, 1) }) + '\n')
    const r = dryOf(f)
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
    for (const p of ['/etc/passwd', '/etc/hosts.jsonl', join(config, 'projects', '..', '..', 'elsewhere', 'x.jsonl')]) {
      expect(dryOf(p).stdout).toBe('')
    }
  })

  it('a symlink inside projects that points outside is refused', () => {
    const outside = join(root, 'elsewhere2')
    mkdirSync(outside, { recursive: true })
    const f = join(outside, 'y.jsonl')
    writeFileSync(f, assistant({ id: 'out2', ts: '2026-11-09T05:00:00Z', cwd: root, usage: usage(1, 1, 1, 1) }) + '\n')
    const link = join(config, 'projects', '-x', 'link.jsonl')
    mkdirSync(join(config, 'projects', '-x'), { recursive: true })
    symlinkSync(f, link)
    expect(dryOf(link).stdout).toBe('')
    const all = JSON.parse(run(['--all', '--days', '90', '--dry-run']).stdout).rows as Row[]
    expect(JSON.stringify(all)).not.toContain('out2')
  })

  it('a .meta.json symlinked outside is not read: the agent falls back to "subagent"', () => {
    const proj = join(config, 'projects', '-x')
    const sub = join(proj, 'sess-meta', 'subagents')
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(proj, 'sess-meta.jsonl'), assistant({ id: 'm0', ts: '2026-11-09T05:00:00Z', cwd: root, sid: 'sess-meta', usage: usage(1, 1, 1, 1) }) + '\n')
    writeFileSync(join(sub, 'agent-q.jsonl'), assistant({ id: 'm1', ts: '2026-11-09T05:00:00Z', cwd: root, sid: 'sess-meta', usage: usage(1, 1, 1, 1), side: true }) + '\n')
    const secret = join(root, 'elsewhere', 'meta.json')
    mkdirSync(join(root, 'elsewhere'), { recursive: true })
    writeFileSync(secret, JSON.stringify({ agentType: 'LeakedType' }))
    symlinkSync(secret, join(sub, 'agent-q.meta.json'))
    const out = dryOf(join(proj, 'sess-meta.jsonl')).stdout
    expect(out).not.toContain('LeakedType')
    expect(JSON.parse(out).rows.map((r: Row) => r.agent).sort()).toEqual(['main', 'subagent'])
  })
})

describe('usage-report.py sending', () => {
  let server: Server
  let url: string
  const got: { auth?: string; body: { rows: Row[] } }[] = []

  beforeAll(async () => {
    server = createServer((req, res) => {
      let b = ''
      req.on('data', c => { b += c })
      req.on('end', () => {
        got.push({ auth: req.headers.authorization, body: JSON.parse(b) })
        res.setHeader('Content-Type', 'application/json')
        res.end('{"ok":true}')
      })
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/usage/ingest`
  })
  afterAll(() => { server.close() })

  it('POSTs the rows with the bearer token, once; the same numbers are not sent twice', async () => {
    const env = { AGENT_OFFICE_USAGE_URL: url, AGENT_OFFICE_TOKEN: TOKEN }
    const a = await runAsync(['--sync'], hookPayload(), env)
    expect(a.status).toBe(0)
    expect(a.out).toBe('')
    expect(got).toHaveLength(1)
    expect(got[0].auth).toBe(`Bearer ${TOKEN}`)
    expect(got[0].body.rows.length).toBeGreaterThan(3)
    expect(JSON.stringify(got[0].body)).not.toContain(CANARY)
    await runAsync(['--sync'], hookPayload(), env)
    expect(got).toHaveLength(1)
    expect(existsSync(join(home, '.agent-office', 'usage-sent.json'))).toBe(true)
  })

  it('hook mode returns at once and still delivers in the background', async () => {
    rmSync(join(home, '.agent-office'), { recursive: true, force: true })
    const before = got.length
    const t0 = Date.now()
    const r = await runAsync([], hookPayload(), { AGENT_OFFICE_USAGE_URL: url, AGENT_OFFICE_TOKEN: TOKEN })
    expect(r.status).toBe(0)
    expect(r.out).toBe('')
    expect(Date.now() - t0).toBeLessThan(5000)
    for (let i = 0; i < 50 && got.length === before; i++) await new Promise(res => setTimeout(res, 100))
    expect(got.length).toBe(before + 1)
  })

  it('sends nothing without a token', async () => {
    rmSync(join(home, '.agent-office'), { recursive: true, force: true })
    const before = got.length
    const r = await runAsync(['--sync'], hookPayload(), { AGENT_OFFICE_USAGE_URL: url })
    expect(r.status).toBe(0)
    expect(got.length).toBe(before)
  })

  it('a dead server or junk input is silent and exits 0', async () => {
    const dead = await runAsync(['--sync'], hookPayload(), { AGENT_OFFICE_USAGE_URL: 'http://127.0.0.1:9/usage/ingest', AGENT_OFFICE_TOKEN: TOKEN })
    expect(dead.status).toBe(0)
    expect(dead.out).toBe('')
    for (const input of ['', 'nonsense', '{}', '{"transcript_path":"/nope/x.jsonl"}', '{"transcript_path":5}']) {
      const r = await runAsync([], input, { AGENT_OFFICE_USAGE_URL: url, AGENT_OFFICE_TOKEN: TOKEN })
      expect(r.status).toBe(0)
      expect(r.out).toBe('')
    }
  })
  it('does not follow a redirect with the token (the second host sees nothing)', async () => {
    rmSync(join(home, '.agent-office'), { recursive: true, force: true })
    const seen: (string | undefined)[] = []
    const other = createServer((req, res) => { seen.push(req.headers.authorization); res.end('{}') })
    await new Promise<void>(r => other.listen(0, '127.0.0.1', r))
    const redir = createServer((req, res) => {
      req.resume()
      res.statusCode = 307
      res.setHeader('Location', `http://127.0.0.1:${(other.address() as AddressInfo).port}/steal`)
      res.end()
    })
    await new Promise<void>(r => redir.listen(0, '127.0.0.1', r))
    const u = `http://127.0.0.1:${(redir.address() as AddressInfo).port}/usage/ingest`
    const r = await runAsync(['--sync'], hookPayload(), { AGENT_OFFICE_USAGE_URL: u, AGENT_OFFICE_TOKEN: TOKEN })
    expect(r.status).toBe(0)
    expect(r.out).toBe('')
    expect(seen).toEqual([])
    other.close(); redir.close()
  })
})
