/**
 * sweep-words.test.ts - a sweep of ~100 realistic hook events (anonymised)
 * through the whole pipeline the owner reads: POST /event to the real server,
 * what it broadcasts on the office WebSocket (its snapshot first), the office
 * reducer (chat lines and bubbles), the server's own chat rows, then the
 * inspector card of every character and the hover text of every session pill.
 *
 * Nothing may read as code: no tag, path, IP, dotfile, raw command, session
 * id or model name. Two exceptions: the boss's own rows (exactly what he
 * typed, tags in a question included) and a permission bubble, which keeps
 * the command (or file) he decides on after "<nama> minta izin ...:".
 *
 * Run again: npx vitest run tests/sweep-words.test.ts
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import request from 'supertest'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { reduceOffice, initialOfficeState, stepOffice, BOSS_ID, MAIN_ROOM, type OfficeState, type OfficeEnv, type OfficeAction } from '../src/officeReducer'
import { createAgent } from '../src/agentManager'
import { initialStaff } from '../src/residentStaff'
import { applyLanguage } from '../src/i18n'
import AgentCard from '../src/components/AgentCard'
import { pillTooltip } from '../src/components/SessionStrip'
import { isMainAgent } from '../src/mainState'
import { TECH_TEXT } from '../shared/activity.js'
import type { Agent, SessionInfo } from '../src/types'
import WebSocket from 'ws'
import { listen, loadOffice, officeProtocols, postEvent, removeOffice, type Office } from './helpers'

const WS = { sessionId: 'ab030d27-0000-4000-8000-000000000001', project: 'claude-workspace', cwd: '/home/user/claude-workspace' }
const AIN = { sessionId: 'c0ffee00-0000-4000-8000-000000000002', project: 'AIN-Management', cwd: '/home/user/AIN-Management' }

/** What Irvin typed: his rows show it as it is */
const IRVIN = [
  'Linglong, tolong rapikan chat kantor supaya pakai bahasa manusia',
  '<system-reminder> muncul di chat, kenapa?',
  '<\\agent-message> itu apa',
  'Sasha, review PR #11 ya',
  'Dion cek SSL ainmanagement.id',
]

/** Every envelope Claude Code puts in a prompt, and the invisible characters before one */
const ENVELOPES = [
  '<agent-message from="aecff43ffb1ad6c89"> [Subagent hand-back] The text below is Sasha\'s report: KEMBALIKAN',
  '<\\agent-message from="a7c3e9f1b2d4">neutralized report /home/user/a.ts</agent-message>',
  '<\\agent-message>\nlaporan Linglong: npm test lulus\n<\\/agent-message>',
  '<webhook-payload>{"event":"republished","url":"https://claude.ai/artifact/abc123"}</webhook-payload>',
  '<wake reason="external-event"><event source="github" pr="11">review requested</event></wake>',
  '<child-session-event session="session_01BxMFE8">failed: exit 1</child-session-event>',
  '<task-notification>\n<task-id>b1c2d3</task-id>\n<status>completed</status>\n</task-notification>',
  '<system-reminder>\nThe task tools have not been used recently.\n</system-reminder>',
  '​<system-reminder>x</system-reminder>',
  '‌<agent-message from="a1b2c3d4e5">x</agent-message>',
  '‍<wake reason="timer">',
  '﻿<child-session-event session="session_02">ok</child-session-event>',
  '⁠<webhook-payload>{"a":1}</webhook-payload>',
  ' \n​<task-notification><task-id>x9</task-id></task-notification>',
]

const MEMBERS = {
  sasha: { id: 'agent-toolu_01S', name: 'Sasha', role: 'debugger', agentType: 'qa-security-reviewer', task: 'Sasha: review PR #9 milik Adel (denah & cahaya kantor)' },
  linglong: { id: 'agent-toolu_01L', name: 'Linglong', role: 'code-reviewer', agentType: 'backend-senior-engineer', task: 'Linglong: jalankan `npx vitest run` di /home/user/co-pr11 lalu push' },
  dion: { id: 'agent-toolu_01D', name: 'Dion', role: 'devops-engineer', agentType: 'website-maintainer', task: 'Dion: deploy hotfix ke VPS 203.0.113.5 (`pm2 restart ain`)' },
  adel: { id: 'agent-toolu_01A', name: 'Adel', role: 'frontend-developer', agentType: 'ui-ux-designer', task: 'Adel: edit .env.local dan src/styles/office.css' },
  theo: { id: 'agent-toolu_01T', name: 'Theo', role: 'typescript-pro', agentType: 'tools-officer', task: 'Theo: petakan tools untuk Linglong (agent-ac907c2a646caa08d)' },
  explorer: { id: 'agent-toolu_01E', name: 'Explorer', role: 'general-purpose', agentType: 'Explore', task: 'Explore the codebase for `x` in `src/` and `y`' },
}

const CALLS = [
  { tool: 'Bash', status: 'running: cd /home/user/co-pr11 && npx vitest run tests/humanize.test.ts' },
  { tool: 'Bash', status: 'running: git push -u origin claude/office-bahasa-manusia' },
  { tool: 'Bash', status: 'running: ssh root@203.0.113.5 "pm2 restart ain"' },
  { tool: 'Bash', status: 'running: curl -sI https://ainmanagement.id' },
  { tool: 'Bash', status: 'running: cat .env.local | grep TOKEN' },
  { tool: 'Read', status: 'reading /home/user/co-pr11/shared/activity.js' },
  { tool: 'Read', status: 'reading .gitignore' },
  { tool: 'Edit', status: 'editing src/officeReducer.ts' },
  { tool: 'Write', status: 'writing tests/sweep-words.test.ts' },
  { tool: 'Grep', status: 'searching for MACHINE_PROMPT' },
  { tool: 'mcp__github__pull_request_read', status: 'using mcp__github__pull_request_read' },
  { tool: 'SubagentHandback', status: 'using SubagentHandback' },
]

/** ~100 events: two sessions, six workers, Irvin's prompts, every envelope, tool calls, a red test, permissions */
function sweep(): Record<string, unknown>[] {
  const ev: Record<string, unknown>[] = [
    { type: 'session_started', ...WS, model: 'claude-test-1', source: 'startup' },
    { type: 'session_started', ...AIN, model: 'claude-test-2', source: 'resume' },
  ]
  IRVIN.forEach((text, i) => {
    ev.push({ type: 'session_prompt', ...WS, text })
    ev.push({ type: 'session_prompt', ...WS, text: ENVELOPES[i] })
  })
  for (const m of Object.values(MEMBERS)) ev.push({ type: 'agent_spawned', ...WS, agent: m })
  for (const m of Object.values(MEMBERS)) {
    for (const c of CALLS) ev.push({ type: 'agent_working', ...WS, agentId: m.id, ...c })
  }
  for (const text of ENVELOPES.slice(IRVIN.length)) ev.push({ type: 'session_prompt', ...WS, text })
  ev.push(
    // A red test run in the worker's checkout: the hook sends what the command meant with the call
    { type: 'agent_working', ...WS, agentId: MEMBERS.linglong.id, tool: 'Bash', status: 'failed: Bash — FAIL tests/pwa.test.ts', failed: true,
      signals: [{ kind: 'test_failed', target: 'agent-a2e43c27e306083dd', detail: 'FAIL tests/pwa.test.ts' }] },
    { type: 'session_needs_you', ...WS, kind: 'permission', toolName: 'Bash', summary: 'git push origin main' },
    { type: 'session_tool_done', ...WS, toolName: 'Bash' },
    { type: 'session_needs_you', ...AIN, kind: 'permission', toolName: 'Bash', summary: 'rm -rf /home/user/AIN-Management/.next' },
    { type: 'session_needs_you', ...WS, kind: 'permission', toolName: 'Edit', summary: 'src/App.tsx' },
    { type: 'agent_working', ...AIN, tool: 'Bash', status: 'running: npm run build 2>&1 | tail -5' },
    { type: 'session_prompt', ...AIN, text: 'tolong cek build AIN' },
    { type: 'agent_completed', ...WS, agentId: MEMBERS.sasha.id, result: 'Laporan panjang `npm test` /home/user/x.ts ... Putusan: KEMBALIKAN ke Adel' },
    { type: 'agent_completed', ...WS, agentId: MEMBERS.linglong.id, result: 'selesai, sha 9cbfb4b1e2' },
    { type: 'agent_completed', ...WS, agentId: MEMBERS.dion.id, result: 'LOLOS' },
    { type: 'agent_completed', ...WS, agentId: MEMBERS.explorer.id, result: 'found 3 files in src/' },
    { type: 'session_turn_end', ...WS },
  )
  return ev
}

/** Code in a line the owner reads, beyond TECH_TEXT: an IP, a dotfile, empty brackets, a session id, a model, a tag */
const LEAK = new RegExp([
  TECH_TEXT.source,
  String.raw`\b\d{1,3}(\.\d{1,3}){3}\b`,
  String.raw`(^|[\s(:])\.[a-z][\w.-]*`,
  String.raw`\(\s*\)`,
  String.raw`session_|[0-9a-f]{8}-[0-9a-f]{4}-`,
  String.raw`claude-[a-z]+-\d`,
  String.raw`[<>]`,
  String.raw`\b(pm2|rm -rf|ssh|cat|tail)\b`,
].join('|'), 'i')

/** "Elaine minta izin menjalankan perintah: git push ..." / "... mengubah file: src/App.tsx": what Irvin decides on stays */
const ASKING = /minta izin [^:]+: /

/**
 * A line leaks when it reads as code. A permission is judged on what comes
 * before its command; Irvin's own words (his row, Elaine's "✍ ..." bubble
 * quoting him) are taken out first.
 */
function leaks(line: string): boolean {
  const m = ASKING.exec(line)
  let s = m ? line.slice(0, m.index) : line
  for (const said of IRVIN) s = s.split(said).join('')
  return LEAK.test(s)
}

const T0 = 1_000_000
const env = (): OfficeEnv => ({ now: T0, live: true, computePath: () => [], random: () => 0.5 })

function office(): OfficeState {
  const spot = MAIN_ROOM.agentSpots.find(s => s.id === 'spot-1')!
  const boss = createAgent({ id: BOSS_ID, name: 'Boss', role: 'boss', spot, hiredAt: T0 })
  const permanent = [{ ...boss, state: 'working' as const, position: { ...boss.deskPosition }, pathQueue: [] }]
  return initialOfficeState([...permanent, ...initialStaff(permanent, undefined, () => 0.3, T0)], T0)
}

function visibleCard(agent: Agent, sessions: SessionInfo[]): string {
  const html = renderToStaticMarkup(React.createElement(AgentCard, { agentId: agent.id, agent, sessions, onClose: () => {} }))
  const shown = html.split('<details')[0] + (html.split('</details>')[1] ?? '')
  return shown.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
}

interface Read { boss: string[]; chat: string[]; bubbles: string[]; cards: string[]; pills: string[] }

describe('a sweep of ~100 events through server, office, card and pill', () => {
  let office_: Office
  let i18n: typeof import('../server/i18n.js')
  let read: Read
  let events: Record<string, unknown>[]

  beforeAll(async () => {
    applyLanguage('id')
    office_ = await loadOffice()
    i18n = await import('../server/i18n.js')
    i18n.setLanguage('id')
    const server = office_.server
    events = sweep()
    let state = office()
    read = { boss: [], chat: [], bubbles: [], cards: [], pills: [] }
    const play = (action: unknown) => {
      const r = reduceOffice(state, action as OfficeAction, env())
      state = r.state
      for (const e of r.effects) if (e.kind === 'msg') (e.tag === 'prompt' ? read.boss : read.chat).push(e.text)
      for (let i = 0; i < 400; i++) {
        const s = stepOffice(state, 3, env())
        for (const e of s.effects) if (e.kind === 'msg') read.chat.push(e.text)
        if (!s.changed) break
        state = s.state
      }
      read.bubbles.push(...state.agents.flatMap(a => [a.statusText ?? '', a.callout?.text ?? '']).filter(Boolean))
    }
    // The office page's socket: everything the server broadcasts, its snapshot first
    const port = await listen(server.httpServer)
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, officeProtocols(server))
    const inbox: Array<Record<string, unknown>> = []
    ws.on('message', raw => inbox.push(JSON.parse(raw.toString())))
    await new Promise(resolve => ws.once('open', resolve))
    const quiet = async (ms: number) => {
      for (let n = -1; n !== inbox.length;) { n = inbox.length; await new Promise(r => setTimeout(r, ms)) }
    }
    await quiet(100)
    for (const raw of events) {
      const res = await postEvent(server, raw)
      expect(res.status, JSON.stringify(raw)).toBe(200)
      // A permission is broadcast after the server's short debounce
      if (raw.type === 'session_needs_you') await quiet(400)
    }
    await quiet(200)
    ws.close()
    for (const msg of inbox) {
      if (msg.type === 'snapshot') play({ type: 'snapshot', activeAgents: msg.activeAgents ?? [], sessions: msg.sessions ?? [], timestamp: T0 })
      else play(msg)
    }
    const headers = { Authorization: `Bearer ${server.AUTH_TOKEN}` }
    const sessions: SessionInfo[] = (await request(server.app).get('/sessions').set(headers)).body.sessions ?? []
    const agents = (await request(server.app).get('/agents').set(headers)).body
    // A reconnect: the office rebuilt from the server's snapshot
    play({ type: 'snapshot', activeAgents: Array.isArray(agents) ? agents : agents.agents ?? [], sessions, timestamp: T0 })
    for (const m of (await request(server.app).get('/chat')).body.messages as Array<{ text: string; role?: string }>) {
      (IRVIN.includes(m.text) || m.text === 'tolong cek build AIN' ? read.boss : read.chat).push(m.text)
    }
    read.cards = state.agents.filter(a => a.id !== BOSS_ID).map(a => visibleCard(a, sessions))
    read.pills = sessions.map(s => pillTooltip(s, state.agents.find(a => isMainAgent(a) && (a.sessionId === s.id || !!a.mains?.[s.id])), 2, 1))
  })
  afterAll(() => { i18n.setLanguage('en'); applyLanguage('en'); office_.server.httpServer.close(); removeOffice(office_) })

  it('is about a hundred events', () => {
    expect(events.length).toBeGreaterThanOrEqual(95)
  })

  for (const part of ['chat', 'bubbles', 'cards', 'pills'] as const) {
    it(`no ${part} line reads as code`, () => {
      expect(read[part].length).toBeGreaterThan(0)
      const leaked = [...new Set(read[part].filter(leaks))]
      expect(leaked).toEqual([])
    })
  }

  it('no line says the same word twice in a row ("mengerjakan mengerjakan")', () => {
    const doubled = [...read.chat, ...read.bubbles, ...read.cards, ...read.pills].filter(l => /\b(\p{L}{3,}) \1\b/iu.test(l))
    expect([...new Set(doubled)]).toEqual([])
  })

  it('the boss rows are only what Irvin typed', () => {
    expect([...new Set(read.boss)].every(t => IRVIN.includes(t) || t === 'tolong cek build AIN')).toBe(true)
    expect(read.boss).toEqual(expect.arrayContaining(['<system-reminder> muncul di chat, kenapa?', '<\\agent-message> itu apa']))
  })

  it('a permission keeps its command, after who asks', () => {
    expect(read.bubbles).toContain('✋ Elaine minta izin menjalankan perintah: git push origin main')
    expect(read.bubbles).toContain('✋ Elaine minta izin menjalankan perintah: rm -rf /home/user/AIN-Management/.next')
  })

  it('no red test in a worker opens an incident', () => {
    expect(read.chat.some(l => /INCIDENT|PROD/i.test(l))).toBe(false)
    expect(read.chat).toContain('❌ Tes gagal di pekerjaan Linglong — sedang diperbaiki')
  })
})
