/**
 * office-words.test.ts - a realistic stretch of a working day, as the hooks
 * report it (anonymised): every chat line and bubble the office makes from it
 * is plain Indonesian, the boss's row is only what the boss typed, and a red
 * test run in a worker's checkout is a chat line, not "PROD IS DOWN".
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { reduceOffice, initialOfficeState, stepOffice, BOSS_ID, MAIN_ROOM, type OfficeState, type OfficeEnv, type OfficeEffect, type OfficeAction } from '../src/officeReducer'
import { createAgent } from '../src/agentManager'
import { initialStaff } from '../src/residentStaff'
import { reduceIncident, createIncidentState, type IncidentInput } from '../src/incident'
import { TECH_TEXT } from '../shared/activity.js'
import { applyLanguage } from '../src/i18n'
import request from 'supertest'
import { loadOffice, removeOffice, type Office } from './helpers'

beforeAll(() => applyLanguage('id'))
afterAll(() => applyLanguage('en'))

const T0 = 1_000_000
const env = (over: Partial<OfficeEnv> = {}): OfficeEnv => ({ now: T0, live: true, computePath: () => [], random: () => 0.5, ...over })
const WS = { sessionId: 'ab030d27-0000-4000-8000-000000000001', project: 'claude-workspace', cwd: '/home/user/claude-workspace' }

function office(): OfficeState {
  const spot = MAIN_ROOM.agentSpots.find(s => s.id === 'spot-1')!
  const boss = createAgent({ id: BOSS_ID, name: 'Boss', role: 'boss', spot, hiredAt: T0 })
  const permanent = [{ ...boss, state: 'working' as const, position: { ...boss.deskPosition }, pathQueue: [] }]
  // The owner's team is in the office all day: a run is played by its staff member
  return initialOfficeState([...permanent, ...initialStaff(permanent, undefined, () => 0.3, T0)], T0)
}

/** Every bubble and callout on screen after each event, not only at the end */
function bubblesOf(state: OfficeState): string[] {
  return state.agents.flatMap(a => [a.statusText ?? '', a.callout?.text ?? ''])
}

function play(actions: OfficeAction[]): { state: OfficeState; effects: OfficeEffect[]; bubbles: string[] } {
  let state = office()
  const effects: OfficeEffect[] = []
  const bubbles: string[] = []
  for (const a of actions) {
    const r = reduceOffice(state, a, env())
    state = r.state
    effects.push(...r.effects)
    bubbles.push(...bubblesOf(state))
    for (let i = 0; i < 400; i++) {
      const s = stepOffice(state, 3, env())
      effects.push(...s.effects)
      if (!s.changed) break
      state = s.state
    }
    bubbles.push(...bubblesOf(state))
  }
  return { state, effects, bubbles }
}

const sasha = { id: 'agent-toolu_01S', name: 'Sasha', role: 'debugger', agentType: 'qa-security-reviewer', task: 'Sasha: review PR #9 milik Adel (denah & cahaya kantor)' }
const linglong = { id: 'agent-toolu_01L', name: 'Linglong', role: 'code-reviewer', agentType: 'backend-senior-engineer', task: 'Linglong: jalankan `npx vitest run` di /home/user/app' }
const DAY: OfficeAction[] = [
  { type: 'session_started', ...WS },
  { type: 'session_prompt', ...WS, text: 'Sprite messagenya mohon direvisi' },
  { type: 'agent_spawned', ...WS, agent: sasha },
  { type: 'agent_spawned', ...WS, agent: linglong },
  { type: 'agent_working', ...WS, agentId: linglong.id, tool: 'Bash', status: 'running: ls /tmp/claude-0/pwa-icons/ 2>&1; cd /home/user/Claude-Offic' },
  { type: 'agent_working', ...WS, agentId: linglong.id, tool: 'Bash', status: 'running: cd /home/user/app && npx vitest run tests/pwa.test.ts' },
  { type: 'agent_working', ...WS, agentId: linglong.id, tool: 'Bash', status: 'failed: Bash — FAIL tests/pwa.test.ts', failed: true },
  { type: 'signal', ...WS, agentId: linglong.id, kind: 'test_failed', target: 'agent-a2e43c27e306083dd', detail: 'FAIL tests/pwa.test.ts [ tests/pwa.test.ts ]' },
  { type: 'agent_working', ...WS, agentId: sasha.id, tool: 'Read', status: 'reading OfficeFloor.tsx' },
  { type: 'agent_working', ...WS, agentId: sasha.id, tool: 'mcp__github__pull_request_read', status: 'using mcp__github__pull_request_read' },
  { type: 'agent_working', ...WS, agentId: sasha.id, tool: 'SubagentHandback', status: 'using SubagentHandback' },
  { type: 'agent_working', ...WS, tool: 'Bash', status: 'running: sha=9cbfb4b1e2; git push -u origin HEAD:deploy/x' },
  { type: 'session_prompt', ...WS, text: '<agent-message from="aecff43ffb1ad6c89"> [Subagent hand-back] The text below is Sasha\'s report: KEMBALIKAN' },
  { type: 'agent_completed', ...WS, agentId: sasha.id, result: 'Putusan: KEMBALIKAN ke Adel' },
  // From Sasha's sweep of round 1: envelopes that got through, and tasks with code in them
  { type: 'session_prompt', ...WS, text: '<\\agent-message from="a7c3e9f1b2d4">neutralized report /home/user/a.ts</agent-message>' },
  { type: 'session_prompt', ...WS, text: '<webhook-payload>{"event":"republished","url":"https://claude.ai/artifact/abc123"}</webhook-payload>' },
  { type: 'session_prompt', ...WS, text: '<wake reason="external-event"><event source="github" pr="11">review</event></wake>' },
  { type: 'session_prompt', ...WS, text: '\u200b<child-session-event session="session_01BxMFE8">failed</child-session-event>' },
  { type: 'agent_spawned', ...WS, agent: { id: 'agent-toolu_01D', name: 'Dion', role: 'devops-engineer', agentType: 'website-maintainer', task: 'Dion: deploy hotfix ainmanagement.id ke VPS 203.0.113.5 (`pm2 restart ain`)' } },
  { type: 'agent_spawned', ...WS, agent: { id: 'agent-toolu_01A', name: 'Adel', role: 'frontend-developer', agentType: 'ui-ux-designer', task: 'Polish denah kantor (agent-ac907c2a646caa08d)' } },
  { type: 'agent_spawned', ...WS, agent: { id: 'agent-toolu_01E', name: 'Explorer', role: 'general-purpose', agentType: 'Explore', task: 'Explore the codebase for `x` in `src/` and `y`' } },
  { type: 'agent_working', ...WS, agentId: 'agent-toolu_01D', tool: 'Bash', status: 'running: curl -sI https://ainmanagement.id' },
  { type: 'agent_working', ...WS, agentId: 'agent-toolu_01D', tool: 'Read', status: 'reading .env.local' },
] as OfficeAction[]

describe('a day at the office in plain words', () => {
  it('no chat line or bubble carries a command, path, id, tool name or tag', () => {
    const { effects, bubbles } = play(DAY)
    const lines = effects.flatMap(e => (e.kind === 'msg' ? [e.text] : []))
    expect(lines.length).toBeGreaterThan(5)
    for (const line of [...lines, ...bubbles]) expect(TECH_TEXT.test(line) || /203\.0|\(\)|agent-ac9|session_/.test(line), line).toBe(false)
    expect(lines.filter(l => l.startsWith('📬'))).toHaveLength(5)
    expect(lines).toContain('sedang menjalankan tes untuk perbaikan kode')
    expect(lines.filter(l => l.startsWith('❌ Tes gagal'))).toEqual(['❌ Tes gagal di pekerjaan Linglong — sedang diperbaiki'])
  })

  it('a member called in says who called it in, for what, in words', () => {
    const { bubbles } = play(DAY)
    expect(bubbles).toContain('Elaine memanggil Sasha untuk review PR #9 milik Adel (denah & cahaya kantor)')
    // Nothing left of the task in words: the member's usual work
    expect(bubbles).toContain('Elaine memanggil Linglong untuk perbaikan kode')
    expect(bubbles.some(b => b.includes('dipanggil kerja'))).toBe(false)
  })

  it('a permission bubble names who asks, and keeps the command the boss decides on', () => {
    const { effects, bubbles } = play([...DAY, { type: 'session_needs_you', ...WS, kind: 'permission', toolName: 'Bash', summary: 'git push origin main' }] as OfficeAction[])
    const asking = 'Elaine minta izin menjalankan perintah: git push origin main'
    expect(bubbles.some(b => b.endsWith(asking))).toBe(true)
    expect(effects.some(e => e.kind === 'msg' && e.text.endsWith(asking))).toBe(true)
  })

  it("a red run names the worker the server names, even one the page has not seated", () => {
    const { effects } = play([{ type: 'session_started', ...WS }, { type: 'signal', ...WS, agentId: 'agent-unknown', agentName: 'Linglong', kind: 'test_failed', target: 'agent-a2e43c27e306083dd' }] as OfficeAction[])
    const lines = effects.flatMap(e => (e.kind === 'msg' ? [e.text] : []))
    expect(lines).toContain('❌ Tes gagal di pekerjaan Linglong — sedang diperbaiki')
  })

  it('the boss row is only what the boss typed; a report is a short note', () => {
    const { effects } = play(DAY)
    const boss = effects.flatMap(e => (e.kind === 'msg' && e.tag === 'prompt' ? [e.text] : []))
    expect(boss).toEqual(['Sprite messagenya mohon direvisi'])
    const lines = effects.flatMap(e => (e.kind === 'msg' ? [e.text] : []))
    expect(lines).toContain('📬 Laporan dari Sasha diterima')
    expect(lines.some(l => l.includes('agent-message'))).toBe(false)
  })

})

describe('the server writes the hand-back in words', () => {
  let office: Office
  let i18n: typeof import('../server/i18n.js')
  beforeAll(async () => {
    office = await loadOffice()
    i18n = await import('../server/i18n.js')
    i18n.setLanguage('id')
  })
  afterAll(() => { i18n.setLanguage('en'); removeOffice(office) })

  it("what, to whom, and the reviewer's verdict; never the report", async () => {
    office.server.processEvent({ type: 'agent_spawned', ...WS, agent: sasha })
    office.server.processEvent({ type: 'agent_completed', agentId: sasha.id, result: 'Laporan panjang... `npm test` ... Putusan: KEMBALIKAN ke Adel' })
    const chat = await request(office.server.app).get('/chat')
    const texts = chat.body.messages.map((m: { text: string }) => m.text)
    expect(texts).toEqual([
      'mulai mengerjakan: review PR #9 milik Adel (denah & cahaya kantor)',
      'menyerahkan hasil review PR #9 milik Adel (denah & cahaya kantor) ke Elaine — putusan: dikembalikan ke Adel',
    ])
  })

  it('a report in the prompt is not a Boss row', async () => {
    const before = (await request(office.server.app).get('/chat')).body.messages.length
    const ev = office.server.processEvent({ type: 'session_prompt', ...WS, text: '<agent-message from="aecff43ffb1ad6c89"> [Subagent hand-back] The text below is Sasha\'s report' })
    expect(ev).toMatchObject({ isWakeup: true, text: '', wakeupAgentId: 'aecff43ffb1ad6c89', wakeupName: 'Sasha' })
    expect((await request(office.server.app).get('/chat')).body.messages.length).toBe(before)
  })
})

describe('incident mode opens on production only', () => {
  const at = (s: number) => T0 + s * 1000
  const run = (inputs: IncidentInput[]) => inputs.reduce((st, i) => reduceIncident(st, i).state, createIncidentState())

  it('failed tool calls and a red test run in a worker checkout are not prod down', () => {
    const st = run([
      { type: 'failure', at: at(1), tool: 'Bash', sessionId: WS.sessionId },
      { type: 'failure', at: at(2), tool: 'Bash', sessionId: WS.sessionId },
      { type: 'failure', at: at(3), tool: 'Edit', sessionId: WS.sessionId },
      { type: 'signal', at: at(4), kind: 'test_failed', target: 'agent-a2e43c27e306083dd', sessionId: WS.sessionId },
      { type: 'signal', at: at(5), kind: 'build_failed', target: 'web', sessionId: WS.sessionId },
    ])
    expect(st.variant).toBe('none')
  })

  it('a deploy that failed is', () => {
    const st = run([{ type: 'signal', at: at(1), kind: 'deploy_fail', target: 'office' }])
    expect(st.variant).toBe('incident')
  })
})
