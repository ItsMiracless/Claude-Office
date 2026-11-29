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
import SessionStrip, { pillLabel, pillTooltip, sessionLabel } from '../src/components/SessionStrip'
import { permissionWhere } from '../src/components/PermissionCard'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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
const strip = (sessions: unknown[], agents: Agent[]) => renderToStaticMarkup(React.createElement(SessionStrip, { sessions, agents } as never))
const elaine = (s: OfficeState) => s.agents.find(a => a.staffType === 'elaine')!

afterEach(() => { setStaffRoster(undefined) })

describe('mapping (shared/staff.js mainSessionProjects)', () => {
  it('the default roster maps every main session to Elaine ("*"), with or without a project', () => {
    for (const p of ['claude-workspace', 'ain-management', 'scratchpad', 'user', '.claude', undefined]) {
      expect(staffForProject(p)).toMatchObject({ agentType: 'elaine', name: 'Elaine' })
    }
  })

  it('is cleaned like the rest of an entry, and can be set from office.config.json', () => {
    expect(staffRoster([{ agentType: 'a', name: 'A', mainSessionProjects: [' repo ', '', 7, 'other'] }]))
      .toEqual([{ agentType: 'a', name: 'A', role: 'general-purpose', mainSessionProjects: ['repo', 'other'] }])
    expect(staffRoster([{ agentType: 'a', name: 'A', mainSessionProjects: 'repo' }])).toEqual([{ agentType: 'a', name: 'A', role: 'general-purpose' }])
    setStaffRoster([{ agentType: 'elaine', name: 'Elaine', role: 'ai-engineer', manager: true, mainSessionProjects: ['ain-management'] }])
    expect(staffForProject('ain-management')?.name).toBe('Elaine')
    expect(staffForProject('claude-workspace')).toBeUndefined()
    expect(staffForProject(undefined)).toBeUndefined()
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
    let { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'agent_working', ...WS, tool: 'Read', status: 'reading CLAUDE.md' }])
    expect(elaine(state).statusText).toBe('is reading a file')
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

describe('never a second Elaine', () => {
  it('through sessions of any project, Elaine subagent runs, ends and resumes: one Elaine, no Claude, at every step', () => {
    const steps: OfficeAction[] = [
      { type: 'agent_spawned', agent: { id: 'e-1', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'ws-1' } },
      { type: 'session_started', ...WS },
      { type: 'session_started', ...OTHER },
      { type: 'agent_spawned', agent: { id: 'e-2', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'ain-1' } },
      { type: 'session_cwd', sessionId: 'ws-1', cwd: '/home/user' } as never,
      { type: 'session_ended', sessionId: 'ws-1' },
      { type: 'session_claude_leave', sessionId: 'ws-1', endedAt: T0 + 60_000 },
      { type: 'agent_completed', agentId: 'e-1' },
      { type: 'session_started', sessionId: 'tmp-1', cwd: '/tmp/x/scratchpad' },
      { type: 'session_ended', sessionId: 'ain-1' },
      { type: 'session_claude_leave', sessionId: 'ain-1', endedAt: T0 + 60_000 },
      { type: 'agent_spawned', agent: { id: 'e-3', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'tmp-1' } },
      { type: 'agent_completed', agentId: 'e-2' },
      { type: 'session_ended', sessionId: 'tmp-1' },
      { type: 'session_claude_leave', sessionId: 'tmp-1', endedAt: T0 + 60_000 },
      { type: 'agent_completed', agentId: 'e-3' },
    ]
    let s = office()
    const ended: Record<string, number> = {}
    steps.forEach((step, i) => {
      const now = T0 + (i + 1) * 60_000
      if (step.type === 'session_ended') ended[step.sessionId!] = now
      const a = step.type === 'session_claude_leave' ? { ...step, endedAt: ended[step.sessionId] } : step
      s = reduceOffice(s, a, env({ now })).state
      expect(s.agents.filter(x => x.staffType === 'elaine' || x.name === 'Elaine'), a.type).toHaveLength(1)
      expect(claudeSprites(s), a.type).toHaveLength(0)
    })
    expect(isIdleStaff(elaine(s))).toBe(true)
  })
})

describe('every main session is Elaine ("*")', () => {
  const sessions = [
    WS, OTHER,
    { sessionId: 'tmp-1', cwd: '/tmp/claude-0/-home-user-claude-workspace/abc/scratchpad' },
    { sessionId: 'home-1', cwd: '/home/user' },
    { sessionId: 'bare-1' },
  ]

  it('repos, a scratchpad, /home/user and a session with no cwd: one Elaine, no Claude', () => {
    const s0 = office()
    const { state } = run(s0, sessions.map(x => ({ type: 'session_started' as const, ...x })))
    expect(claudeSprites(state)).toHaveLength(0)
    expect(state.agents).toHaveLength(s0.agents.length)
    expect(claudeSessions(elaine(state)).sort()).toEqual(sessions.map(x => x.sessionId).sort())
  })

  it('cd in the middle of a session (to a scratchpad, to /home/user) seats no Claude either', () => {
    const { state } = run(office(), [
      { type: 'session_started', ...WS },
      { type: 'session_started', ...OTHER },
      { type: 'session_cwd', sessionId: 'ws-1', cwd: '/tmp/claude-0/x/scratchpad' } as never,
      { type: 'session_cwd', sessionId: 'ain-1', cwd: '/home/user' } as never,
      { type: 'session_cwd', sessionId: 'new-1', cwd: '/home/user/elements' } as never,
      { type: 'agent_working', sessionId: 'new-2', cwd: '/home/user', status: 'Bash ls' },
    ])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
    expect(claudeSessions(elaine(state)).sort()).toEqual(['ain-1', 'new-1', 'new-2', 'ws-1'])
  })

  it('she leaves the sessions one by one and is back on her routine after the last', () => {
    let { state } = run(office(), [{ type: 'session_started', ...WS }, { type: 'session_started', ...OTHER }])
    state = run(state, [{ type: 'session_ended', sessionId: 'ain-1' }, { type: 'session_claude_leave', sessionId: 'ain-1', endedAt: T0 }]).state
    expect(claudeSessions(elaine(state))).toEqual(['ws-1'])
    state = run(state, [{ type: 'session_ended', sessionId: 'ws-1' }, { type: 'session_claude_leave', sessionId: 'ws-1', endedAt: T0 }]).state
    expect(isIdleStaff(elaine(state))).toBe(true)
    expect(claudeSprites(state)).toHaveLength(0)
  })

  it('a session that starts while Elaine works as a subagent joins her there: still no Claude', () => {
    let { state } = run(office(), [
      { type: 'agent_spawned', agent: { id: 'agent-e', name: 'x', role: 'general-purpose', task: 't', agentType: 'elaine', sessionId: 'ws-1' } },
      { type: 'session_started', ...OTHER },
    ])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
    expect(isMainAgent(elaine(state))).toBe(true)
    // The run ends: she keeps the session
    state = run(state, [{ type: 'agent_completed', agentId: 'agent-e' }], T0 + 60_000).state
    expect(elaine(state).id).toBe(mainId('ain-1'))
    // The session ends: back to her routine
    state = run(state, [{ type: 'session_ended', sessionId: 'ain-1' }, { type: 'session_claude_leave', sessionId: 'ain-1', endedAt: T0 + 60_000 }], T0 + 60_000).state
    expect(isIdleStaff(elaine(state))).toBe(true)
  })

  it('unhooked (registry-only) sessions of any project seat nobody', () => {
    const s0 = office()
    const { state } = run(s0, [
      { type: 'session_started', ...OTHER, hooked: false },
      { type: 'session_started', sessionId: 'home-1', cwd: '/home/user', hooked: false },
      { type: 'snapshot', activeAgents: [], sessions: [{ id: 'ain-1', project: 'ain-management', state: 'active', hooked: false }, { id: 'home-1', cwd: '/home/user', state: 'active', hooked: false }] } as never,
    ])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(isIdleStaff(elaine(state))).toBe(true)
    expect(state.agents).toHaveLength(s0.agents.length)
  })
})

describe('everything else as before', () => {
  it('with Elaine mapped to one project only, another project gets no Claude sprite live (only the team), but one under ?sim', () => {
    setStaffRoster([{ agentType: 'elaine', name: 'Elaine', role: 'ai-engineer', manager: true, mainSessionProjects: ['claude-workspace'] }])
    const actions: OfficeAction[] = [{ type: 'session_started', ...WS }, { type: 'session_started', ...OTHER }]
    const { state } = run(office(), actions)
    expect(claudeSprites(state)).toEqual([])
    expect(elaine(state).project).toBe('claude-workspace')
    let sim = office()
    for (const a of actions) sim = reduceOffice(sim, a, env({ live: false })).state
    expect(claudeSprites(sim).map(a => a.project)).toEqual(['ain-management'])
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
    expect(pillLabel({ id: 'ain-1', project: 'ain-management' } as never)).toBe('Elaine')
  })

  it('however many sessions Elaine plays, the strip shows one "Elaine" pill with the most urgent state', () => {
    const sessions = [
      { id: 'ws-1', project: 'claude-workspace', state: 'active', startedAt: 1, main: { state: 'working', since: T0 } },
      { id: 'ain-1', project: 'ain-management', state: 'active', startedAt: 2, main: { state: 'needs-you', since: T0, needsYou: { kind: 'permission', toolName: 'Bash' } } },
      { id: 'h-1', cwd: '/home/user', hooked: false, state: 'active', startedAt: 3, main: { state: 'idle', since: T0 } },
      { id: 'old-1', project: 'x', state: 'ended', startedAt: 0 },
    ]
    const html = strip(sessions, [])
    expect(html.match(/class="session-pill /g)).toHaveLength(1)
    expect(html).toContain('>Elaine<')
    expect(html).not.toMatch(/Elaine · \d/)
    expect(html).toContain('data-main-state="needs-you"')
    expect(html).toContain('data-session-id="ain-1"')
    // The tooltip names every session it stands for
    for (const p of ['claude-workspace', 'ain-management', 'user']) expect(html).toContain(p)
    // Priority: error over working over waiting over idle
    const st = (state: string) => ({ id: `s-${state}`, project: state, state: 'active', main: { state, since: T0 } })
    expect(strip([st('idle'), st('waiting'), st('working'), st('error')], [])).toContain('data-main-state="error"')
    expect(strip([st('idle'), st('waiting'), st('working')], [])).toContain('data-main-state="working"')
    expect(strip([st('idle'), st('waiting')], [])).toContain('data-main-state="waiting"')
  })

  it('the pill follows Elaine in the office (her state is already the most urgent of her sessions)', () => {
    const { state } = run(office(), [
      { type: 'session_started', ...WS },
      { type: 'session_started', ...OTHER },
      { type: 'session_needs_you', ...OTHER, kind: 'permission', toolName: 'Bash', summary: 'git push' },
    ])
    const html = strip([{ id: 'ws-1', project: 'claude-workspace', state: 'active' }, { id: 'ain-1', project: 'ain-management', state: 'active' }], state.agents)
    expect(html.match(/class="session-pill /g)).toHaveLength(1)
    expect(html).toContain('data-main-state="needs-you"')
  })

  it('sessions nobody plays keep a pill each', () => {
    setStaffRoster([{ agentType: 'elaine', name: 'Elaine', role: 'ai-engineer', mainSessionProjects: ['claude-workspace'] }])
    const html = strip([
      { id: 'ws-1', project: 'claude-workspace', state: 'active' }, { id: 'ws-2', project: 'claude-workspace', state: 'active' },
      { id: 'a-1', project: 'a', state: 'active' }, { id: 'b-1', project: 'b', state: 'active' },
    ], [])
    expect(html.match(/class="session-pill /g)).toHaveLength(3)
  })

  it('the pill\'s tooltip still names the project, so the owner knows which session it is', () => {
    expect(pillTooltip({ id: 'ain-1', project: 'ain-management' } as never, undefined, 0, 0, [])).toContain('ain-management')
    expect(pillTooltip({ id: 'h-1', cwd: '/home/user', hooked: false } as never, undefined, 0, 0, [])).toContain('user')
  })
})

describe('an exact project wins over "*"', () => {
  const roster = [
    { agentType: 'elaine', name: 'Elaine', role: 'ai-engineer', manager: true, mainSessionProjects: ['*'] },
    { agentType: 'airbnb-analis', name: 'Valen', role: 'general-purpose', mainSessionProjects: ['ain-management'] },
  ]

  it('in the lookup, whichever comes first in the roster', () => {
    setStaffRoster(roster)
    expect(staffForProject('ain-management')?.name).toBe('Valen')
    expect(staffForProject('scratchpad')?.name).toBe('Elaine')
    setStaffRoster([...roster].reverse())
    expect(staffForProject('ain-management')?.name).toBe('Valen')
  })

  it('in the office: the named project is that member\'s, every other session Elaine\'s, no Claude', () => {
    setStaffRoster(roster)
    const { state } = run(office(), [
      { type: 'session_started', ...OTHER },
      { type: 'session_started', sessionId: 'tmp-1', cwd: '/tmp/claude-0/x/scratchpad' },
    ])
    expect(state.agents.find(a => a.staffType === 'airbnb-analis')!.id).toBe(mainId('ain-1'))
    expect(claudeSessions(elaine(state))).toEqual(['tmp-1'])
    expect(claudeSprites(state)).toHaveLength(0)
  })
})

describe('one Elaine for many projects: her project tag follows the session she shows', () => {
  it('needs-you on the first of two sessions tags her with that session\'s project, not the last one to start', () => {
    const { state } = run(office(), [
      { type: 'session_started', ...OTHER },
      { type: 'session_started', ...WS },
      { type: 'session_needs_you', ...OTHER, kind: 'permission', toolName: 'Bash', summary: 'ls' },
    ], T0 + 1000)
    expect(elaine(state)).toMatchObject({ sessionId: 'ain-1', project: 'ain-management' })
  })

  it('a resume, a reload or a cd of a session she does not show leaves her tag alone, and comes back with that session', () => {
    let { state } = run(office(), [
      { type: 'session_started', ...OTHER },
      { type: 'session_started', ...WS },
      { type: 'agent_working', ...OTHER, status: 'Bash' },
    ])
    expect(elaine(state)).toMatchObject({ sessionId: 'ain-1', project: 'ain-management' })
    state = run(state, [
      { type: 'session_started', ...WS },
      { type: 'snapshot', activeAgents: [], sessions: [{ id: 'ain-1', project: 'ain-management', state: 'active' }, { id: 'ws-1', project: 'claude-workspace', state: 'active' }] } as never,
      { type: 'session_cwd', sessionId: 'ws-1', cwd: '/tmp/claude-0/x/scratchpad' },
    ]).state
    expect(elaine(state)).toMatchObject({ sessionId: 'ain-1', project: 'ain-management' })
    state = run(state, [
      { type: 'session_turn_end', ...OTHER, text: '', backgroundTasks: [] },
      { type: 'agent_working', sessionId: 'ws-1', status: 'Read x' },
    ], T0 + 2000).state
    expect(elaine(state)).toMatchObject({ sessionId: 'ws-1', project: 'scratchpad' })
  })

  it('the pill tooltip lists each session with its own state in the office', () => {
    const { state } = run(office(), [
      { type: 'session_started', ...OTHER },
      { type: 'session_started', ...WS },
      { type: 'session_needs_you', ...OTHER, kind: 'permission', toolName: 'Bash', summary: 'ls' },
    ])
    const html = strip([{ id: 'ain-1', project: 'ain-management', state: 'active' }, { id: 'ws-1', project: 'claude-workspace', state: 'active' }], state.agents)
    // In words: "Needs Boss's go-ahead", not the state's code
    expect(html).toContain('ain-management — Needs ')
    expect(html).not.toContain('— needs-you')
  })
})

describe('sessions the office first hears of mid-flight', () => {
  it('a reload (snapshot) with live sessions in several folders seats one Elaine for all of them', () => {
    const { state } = run(office(), [{
      type: 'snapshot', activeAgents: [],
      sessions: [
        { id: 'ain-1', project: 'ain-management', state: 'active', main: { state: 'idle', since: T0 } },
        { id: 'tmp-1', cwd: '/tmp/claude-0/x/scratchpad', state: 'active', main: { state: 'working', since: T0 } },
        { id: 'home-1', cwd: '/home/user', state: 'active' },
      ],
    } as never])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(state.agents.filter(a => a.staffType === 'elaine')).toHaveLength(1)
    expect(claudeSessions(elaine(state)).sort()).toEqual(['ain-1', 'home-1', 'tmp-1'])
    expect(elaine(state).mainState).toBe('working')
  })

  it('an implicit session (a main-thread tool call, no session_started, no cwd) is Elaine too', () => {
    const { state } = run(office(), [{ type: 'agent_working', sessionId: 'impl-1', status: 'Read x' }])
    expect(claudeSprites(state)).toHaveLength(0)
    expect(claudeSessions(elaine(state))).toEqual(['impl-1'])
  })
})

describe('permission cards and needs-you lines name the session behind Elaine', () => {
  it('a card says "Elaine · <project>" (it is still answered for its own session)', () => {
    expect(permissionWhere({ sessionId: 'ain-1', project: 'ain-management' })).toBe('Elaine · ain-management')
    expect(permissionWhere({ sessionId: 'tmp-1', cwd: '/tmp/claude-0/x/scratchpad', sessionTitle: 'fix' })).toBe('Elaine · scratchpad · fix')
  })

  it('with the staff switched off a card keeps the plain project, or the short session id', () => {
    setStaffRoster([])
    expect(permissionWhere({ sessionId: 'ain-1', project: 'ain-management' })).toBe('ain-management')
    expect(permissionWhere({ sessionId: 'abcdef123456' })).toBe('abcdef12')
  })

  it('a /rename\'d session Elaine plays is folded into her one pill; its title shows in the tooltip', () => {
    const sessions = [
      { id: 'ain-1', project: 'ain-management', state: 'active' },
      { id: 'tmp-1', project: 'scratchpad', title: 'audit kode', state: 'active' },
    ]
    const html = strip(sessions, [])
    expect(html.match(/class="session-pill /g)).toHaveLength(1)
    expect(html).toMatch(/class="session-pill-project">Elaine</)
    expect(html).toContain('audit kode — scratchpad')
    expect(pillLabel(sessions[1] as never)).toBe('Elaine')
    expect(sessionLabel(sessions[1] as never)).toBe('Elaine · scratchpad · audit kode')
  })

  it('with the staff switched off a /rename\'d session keeps its title as its pill', () => {
    setStaffRoster([])
    const html = strip([{ id: 'ain-1', project: 'ain-management', state: 'active' }, { id: 'tmp-1', project: 'scratchpad', title: 'audit kode', state: 'active' }], [])
    expect(html.match(/class="session-pill /g)).toHaveLength(2)
    expect(html).toMatch(/class="session-pill-project">audit kode</)
    expect(sessionLabel({ id: 'tmp-1', project: 'scratchpad', title: 'audit kode', state: 'active' } as never)).toBe('audit kode')
  })

  it('the status strip\'s lists name each session as "Elaine · <project>"', () => {
    expect(sessionLabel({ id: 'ain-1', project: 'ain-management', state: 'active' } as never)).toBe('Elaine · ain-management')
    expect(sessionLabel({ id: 'h-1', cwd: '/home/user', hooked: false, state: 'active' } as never)).toBe('Elaine · user')
    setStaffRoster([])
    expect(sessionLabel({ id: 'ain-1', project: 'ain-management', state: 'active' } as never)).toBe('ain-management')
  })
})
