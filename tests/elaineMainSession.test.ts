/**
 * The team lead plays the main session (src/officeReducer.ts ensureClaude,
 * shared/staff.js mainSessionProjects): a session of a project mapped to a
 * resident staff member (claude-workspace → Elaine) gets no Claude sprite of
 * its own; that member's character carries the session — typing, nap, ✋,
 * the boss's shout and its "!" — and goes back to its office routine when the
 * session leaves. Other projects keep their own Claude.
 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  reduceOffice, initialOfficeState, MAIN_ROOM, BOSS_ID, CLAUDE_ROLE, SESSION_CLAUDE_GRACE_MS,
  type OfficeState, type OfficeEnv, type OfficeAction,
} from '../src/officeReducer'
import { initialStaff, isIdleStaff, setStaffRoster, staffAgentId, staffForProject } from '../src/residentStaff'
import { staffRoster } from '../shared/staff.js'
import { isMainAgent, mainId, claudeSessions } from '../src/mainState'
import { pillLabel } from '../src/components/SessionStrip'
import { createAgent } from '../src/agentManager'
import type { Agent } from '../src/types'

const T0 = 1_000_000

function env(over: Partial<OfficeEnv> = {}): OfficeEnv {
  return { now: T0, live: true, computePath: () => [], random: () => 0.5, ...over }
}

function office(): OfficeState {
  const spot = MAIN_ROOM.agentSpots.find(s => s.id === 'spot-1')!
  const boss: Agent = { ...createAgent({ id: BOSS_ID, name: 'Irvin', role: 'boss', spot, hiredAt: T0 }), state: 'working', position: { x: spot.x, y: spot.y }, pathQueue: [] }
  return initialOfficeState([boss, ...initialStaff([boss], undefined, () => 0.3, T0)], T0)
}

function run(state: OfficeState, actions: OfficeAction[], now = T0) {
  let cur = state
  const effects = []
  for (const a of actions) {
    const r = reduceOffice(cur, a, env({ now }))
    cur = r.state
    effects.push(...r.effects)
  }
  return { state: cur, effects }
}

const WS = { sessionId: 'ws-1', project: 'claude-workspace', cwd: '/home/user/claude-workspace' }
const WS2 = { sessionId: 'ws-2', project: 'claude-workspace', cwd: '/home/irvin/claude-workspace' }
const OTHER = { sessionId: 'ain-1', project: 'ain-management', cwd: '/home/user/ain-management' }

const claudeSprites = (s: OfficeState) => s.agents.filter(a => a.role === CLAUDE_ROLE && a.state !== 'completed')
const elaine = (s: OfficeState) => s.agents.find(a => a.staffType === 'elaine')!

afterEach(() => { setStaffRoster(undefined) })

describe('mapping (shared/staff.js mainSessionProjects)', () => {
  it('the default roster maps claude-workspace to Elaine', () => {
    expect(staffForProject('claude-workspace')).toMatchObject({ agentType: 'elaine', name: 'Elaine' })
    expect(staffForProject('ain-management')).toBeUndefined()
    expect(staffForProject(undefined)).toBeUndefined()
  })

  it('is cleaned like the rest of an entry, and can be set from office.config.json', () => {
    expect(staffRoster([{ agentType: 'a', name: 'A', mainSessionProjects: [' repo ', '', 7, 'other'] }]))
      .toEqual([{ agentType: 'a', name: 'A', role: 'general-purpose', mainSessionProjects: ['repo', 'other'] }])
    expect(staffRoster([{ agentType: 'a', name: 'A', mainSessionProjects: 'repo' }])).toEqual([{ agentType: 'a', name: 'A', role: 'general-purpose' }])
    setStaffRoster([{ agentType: 'elaine', name: 'Elaine', role: 'ai-engineer', manager: true, mainSessionProjects: ['ain-management'] }])
    expect(staffForProject('ain-management')?.name).toBe('Elaine')
    expect(staffForProject('claude-workspace')).toBeUndefined()
  })
})

describe('a claude-workspace session is played by Elaine', () => {
  it('no Claude sprite: Elaine carries the session', () => {
    const s0 = office()
    const { state, effects } = run(s0, [{ type: 'session_started', ...WS }])
    expect(state.agents).toHaveLength(s0.agents.length)
    expect(claudeSprites(state)).toHaveLength(0)
    const e = elaine(state)
    expect(e.id).toBe(mainId('ws-1'))
    expect(isMainAgent(e)).toBe(true)
    expect(isIdleStaff(e)).toBe(false)
    expect(claudeSessions(e)).toEqual(['ws-1'])
    expect(e).toMatchObject({ name: 'Elaine', role: 'ai-engineer', project: 'claude-workspace', sessionId: 'ws-1' })
    expect(state.agents.some(a => a.id === staffAgentId('elaine'))).toBe(false)
    // Her own clock-in line, in her name
    const msg = effects.find(x => x.kind === 'msg')
    expect(msg).toMatchObject({ sender: 'Elaine', role: 'ai-engineer' })
  })

  it('the boss shouts the prompt and Elaine hears it ("!")', () => {
    const { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'session_prompt', ...WS, text: 'Linglong, audit Claude-Office' }])
    expect(state.agents.find(a => a.id === BOSS_ID)!.callout?.kind).toBe('shout')
    expect(elaine(state).callout).toMatchObject({ kind: 'heard', text: '!' })
    expect(elaine(state).mainState).toBe('working')
    expect(claudeSprites(state)).toHaveLength(0)
  })

  it('main-thread tool use, needs-you and a finished turn (nap timer) land on Elaine', () => {
    let { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'agent_working', ...WS, status: 'Read CLAUDE.md' }])
    expect(elaine(state).statusText).toContain('Read CLAUDE.md')
    state = run(state, [{ type: 'session_needs_you', ...WS, kind: 'permission', toolName: 'Bash', summary: 'git push' }]).state
    expect(elaine(state).mainState).toBe('needs-you')
    expect(elaine(state).needsYou).toMatchObject({ kind: 'permission' })
    state = run(state, [{ type: 'session_turn_end', ...WS, text: 'selesai', backgroundTasks: [] }], T0 + 5000).state
    expect(elaine(state).mainState).toBe('idle')
    expect(state.meta[mainId('ws-1')].idleSince).toBe(T0 + 5000)
    expect(claudeSprites(state)).toHaveLength(0)
  })

  it('a session that ends puts her back on her routine: never out of the door, no stale hand up', () => {
    let { state } = run(office(), [
      { type: 'session_started', ...WS },
      { type: 'session_needs_you', ...WS, kind: 'permission', toolName: 'Bash', summary: 'git push' },
      { type: 'session_ended', sessionId: 'ws-1' },
    ])
    state = run(state, [{ type: 'session_claude_leave', sessionId: 'ws-1', endedAt: T0 }], T0 + SESSION_CLAUDE_GRACE_MS).state
    const e = elaine(state)
    expect(e.id).toBe(staffAgentId('elaine'))
    expect(isIdleStaff(e)).toBe(true)
    expect(e.state).not.toBe('completed')
    expect(e.mainState).toBeUndefined()
    expect(e.needsYou).toBeUndefined()
    expect(e.mains).toBeUndefined()
    expect(e.sessionId).toBeUndefined()
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
  })

  it('two claude-workspace sessions are one Elaine, back on her routine only once the last has left', () => {
    let { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'session_started', ...WS2 }])
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
    expect(claudeSessions(elaine(state)).sort()).toEqual(['ws-1', 'ws-2'])
    expect(claudeSprites(state)).toHaveLength(0)
    state = run(state, [{ type: 'session_ended', sessionId: 'ws-1' }, { type: 'session_claude_leave', sessionId: 'ws-1', endedAt: T0 }]).state
    expect(isMainAgent(elaine(state))).toBe(true)
    expect(claudeSessions(elaine(state))).toEqual(['ws-2'])
    state = run(state, [{ type: 'session_ended', sessionId: 'ws-2' }, { type: 'session_claude_leave', sessionId: 'ws-2', endedAt: T0 }]).state
    expect(isIdleStaff(elaine(state))).toBe(true)
  })

  it('a reload (snapshot) with a live claude-workspace session seats Elaine, not a Claude', () => {
    const { state } = run(office(), [{ type: 'snapshot', activeAgents: [], sessions: [{ id: 'ws-1', project: 'claude-workspace', state: 'active', main: { state: 'working', since: T0 } }] } as never])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(elaine(state).id).toBe(mainId('ws-1'))
    expect(elaine(state).mainState).toBe('working')
  })

  it('the session leaving while an Elaine subagent run still works: the run keeps her at work', () => {
    let { state } = run(office(), [
      { type: 'session_started', ...WS },
      { type: 'agent_spawned', agent: { id: 'agent-e', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'other-s' } },
      { type: 'session_ended', sessionId: 'ws-1' },
      { type: 'session_claude_leave', sessionId: 'ws-1', endedAt: T0 },
    ])
    const e = elaine(state)
    expect(e.id).toBe('agent-e')
    expect(isMainAgent(e)).toBe(false)
    expect(isIdleStaff(e)).toBe(false)
    expect(e.mainState).toBeUndefined()
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
    const working = run(state, [{ type: 'agent_working', agentId: 'agent-e', status: 'cek tools' }])
    state = working.state
    // Still walking to her desk: the status waits for her there (C13), and the line is hers
    expect(state.pendingStatus['agent-e']?.status ?? elaine(state).statusText).toBe('cek tools')
    expect(working.effects.find(x => x.kind === 'msg')).toMatchObject({ sender: 'Elaine' })
    state = run(state, [{ type: 'agent_completed', agentId: 'agent-e' }], T0 + 60_000).state
    expect(isIdleStaff(elaine(state))).toBe(true)
  })

  it('an Elaine subagent run while she holds the session does not steal it', () => {
    const { state } = run(office(), [
      { type: 'session_started', ...WS },
      { type: 'agent_spawned', agent: { id: 'agent-e', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'other-s' } },
    ])
    expect(elaine(state)).toMatchObject({ id: mainId('ws-1'), sessionId: 'ws-1', project: 'claude-workspace' })
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
  })
})

describe('everything else as before', () => {
  it('another project still gets its own Claude', () => {
    const { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'session_started', ...OTHER }])
    expect(claudeSprites(state).map(a => a.project)).toEqual(['ain-management'])
    expect(claudeSprites(state)[0].name).toBe('Claude')
  })

  it('with the staff switched off a claude-workspace session gets a normal Claude', () => {
    setStaffRoster([])
    const spot = MAIN_ROOM.agentSpots.find(s => s.id === 'spot-1')!
    const boss: Agent = { ...createAgent({ id: BOSS_ID, name: 'Irvin', role: 'boss', spot, hiredAt: T0 }), state: 'working', position: { x: spot.x, y: spot.y }, pathQueue: [] }
    const { state } = run(initialOfficeState([boss], T0), [{ type: 'session_started', ...WS }])
    expect(claudeSprites(state)).toHaveLength(1)
  })

  it('an unhooked (registry-only) claude-workspace session seats nobody', () => {
    const s0 = office()
    const { state } = run(s0, [
      { type: 'session_started', ...WS, hooked: false },
      { type: 'session_registry', sessionId: 'ws-1' } as never,
      { type: 'snapshot', activeAgents: [], sessions: [{ id: 'ws-1', project: 'claude-workspace', state: 'active', hooked: false }] } as never,
    ])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(isIdleStaff(elaine(state))).toBe(true)
    expect(state.agents).toHaveLength(s0.agents.length)
  })
})

describe('session pill', () => {
  it('a mapped project\'s pill is labelled with the staff member, hooked or not', () => {
    expect(pillLabel({ id: 'ws-1', project: 'claude-workspace' } as never)).toBe('Elaine')
    expect(pillLabel({ id: 'ws-1', hooked: false, cwd: '/home/user/claude-workspace' } as never)).toBe('Elaine')
    expect(pillLabel({ id: 'ain-1', project: 'ain-management' } as never)).toBe('ain-management')
  })

  it('several sessions played by Elaine (PC + cloud) get a number each; one alone stays "Elaine"', () => {
    const pc = { id: 'ws-1', project: 'claude-workspace' } as never
    const cloud = { id: 'ws-2', cwd: '/home/user/claude-workspace', hooked: false } as never
    const other = { id: 'ain-1', project: 'ain-management' } as never
    const all = [pc, other, cloud]
    expect(pillLabel(pc, all)).toBe('Elaine · 1')
    expect(pillLabel(cloud, all)).toBe('Elaine · 2')
    expect(pillLabel(other, all)).toBe('ain-management')
    expect(pillLabel(pc, [pc, other])).toBe('Elaine')
  })
})
