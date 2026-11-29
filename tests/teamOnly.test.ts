/**
 * teamOnly.test.ts - a live office with resident staff shows only its team
 * (Irvin): the boss and the roster's members, nobody else. No MCP worker in
 * the server room, no stranger for a spawn without an agentType (live or
 * from a reconnect snapshot), no Claude sprite for a session. And nobody
 * speaks for the boss: his praise after a finished task is ?sim colour only.
 * ?sim, and an office without staff, keep the old behaviour.
 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  reduceOffice, stepOffice, initialOfficeState, MAIN_ROOM, BOSS_ID,
  type OfficeState, type OfficeEnv, type OfficeAction,
} from '../src/officeReducer'
import { initialStaff, setStaffRoster, getStaffRoster, teamOnly } from '../src/residentStaff'
import { createAgent } from '../src/agentManager'
import { BOSS_ROLE } from '../src/config'
import type { RoomId } from '../src/rooms'
import type { Agent } from '../src/types'

const T0 = 1_000_000
const ALL_ROOMS: ReadonlySet<RoomId> = new Set(['main-office', 'corridor', 'meeting-room', 'server-room', 'lunch-room'])

afterEach(() => { setStaffRoster(undefined) })

/** A seeded random, so a failing sequence can be replayed */
function seeded(seed: number): () => number {
  let s = seed
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280)
}

function env(now: number, live: boolean, random: () => number, openRooms: ReadonlySet<RoomId> | undefined = ALL_ROOMS): OfficeEnv {
  return { now, live, computePath: () => [], random, openRooms }
}

function boss(): Agent {
  const spot = MAIN_ROOM.agentSpots.find(s => s.id === 'spot-1')!
  return { ...createAgent({ id: BOSS_ID, name: 'Irvin', role: BOSS_ROLE, spot, hiredAt: T0 }), state: 'working', position: { x: spot.x, y: spot.y }, pathQueue: [] }
}

/** The office as App.tsx opens it live: the boss and the whole roster */
function office(): OfficeState {
  const permanent = [boss()]
  return initialOfficeState([...permanent, ...initialStaff(permanent, ALL_ROOMS, () => 0.3, T0)], T0)
}

/** One random event of the kinds the server sends, team and non-team alike */
function randomAction(r: () => number, i: number): OfficeAction {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length) % xs.length]
  const roster = getStaffRoster().map(m => m.agentType)
  const sid = pick(['s1', 's2', 'codex:abc', 'gemini:x', 'opencode:y'])
  const project = pick(['claude-workspace', 'ain-management', undefined])
  const agentType = pick([...roster, 'general-purpose', 'Explore', 'Plan', 'web-fetch', undefined, undefined])
  const id = `run-${i}`
  switch (Math.floor(r() * 9)) {
    case 0: return { type: 'agent_spawned', sessionId: sid, agent: { id, name: pick(['Agent', 'Explorer', 'Bebong']), role: pick(['general-purpose', 'debugger', 'Explore']), task: 'x', agentType } } as OfficeAction
    case 1: return { type: 'agent_spawned', sessionId: sid, agent: { id, name: 'NoType', role: 'general-purpose', task: 'y' } } as OfficeAction
    case 2: return { type: 'mcp_call', server: pick(['github', 'playwright', 'Gmail']), tool: 'list', sessionId: sid, agentId: `mcp-github-${i}` } as OfficeAction
    case 3: return { type: 'mcp_done', server: pick(['github', 'playwright']), sessionId: sid } as OfficeAction
    case 4: return { type: 'session_started', sessionId: sid, project } as OfficeAction
    case 5: return { type: 'agent_working', sessionId: sid, status: 'Bash: ls', project } as OfficeAction
    case 6: return { type: 'agent_completed', agentId: `run-${Math.max(0, i - 3)}`, result: 'ok' } as OfficeAction
    case 7: return {
      type: 'snapshot',
      activeAgents: [
        { id: `snap-${i}`, name: 'Old', role: 'general-purpose', task: 'old record', state: 'working' },
        { id: `snap-t-${i}`, name: 'Typed', role: 'Explore', task: 'typed', state: 'working', agentType: 'Explore' },
        { id: `mcp-playwright-${i}`, name: 'playwright', role: 'playwright', state: 'working', server: 'playwright', tool: 'click' },
      ],
      sessions: [{ id: sid, project, state: 'active' }],
    } as OfficeAction
    default: return { type: 'session_ended', sessionId: sid } as OfficeAction
  }
}

/** Characters on the floor that are neither the boss nor a roster member */
const strangers = (s: OfficeState) => s.agents.filter(a => a.state !== 'completed' && a.id !== BOSS_ID && !a.staffType)

describe('live office with staff: only the team', () => {
  for (const seed of [1, 7, 42, 1234, 99_999]) {
    it(`no stranger under 400 random events (seed ${seed})`, () => {
      const r = seeded(seed)
      let s = office()
      let now = T0
      for (let i = 0; i < 400; i++) {
        now += 1500
        s = reduceOffice(s, randomAction(r, i), env(now, true, r)).state
        s = stepOffice(s, 200, env(now, true, r)).state
        expect(strangers(s).map(a => `${a.name} (${a.role})`)).toEqual([])
      }
    })
  }

  it('an MCP call brings no worker into the server room', () => {
    const s = reduceOffice(office(), { type: 'mcp_call', server: 'github', tool: 'search', sessionId: 's1' } as OfficeAction, env(T0, true, () => 0.5)).state
    expect(strangers(s)).toEqual([])
  })

  it('a spawn without an agentType brings nobody in, a team member still comes', () => {
    let s = reduceOffice(office(), { type: 'agent_spawned', agent: { id: 'a1', name: 'Agent', role: 'general-purpose', task: 'x' } } as OfficeAction, env(T0, true, () => 0.5)).state
    expect(strangers(s)).toEqual([])
    s = reduceOffice(s, { type: 'agent_spawned', agent: { id: 'a2', name: 'Christia', role: 'x', task: 'Terjemahkan', agentType: 'penerjemah-pajak' } } as OfficeAction, env(T0, true, () => 0.5)).state
    expect(s.agents.find(a => a.staffType === 'penerjemah-pajak')!.id).toBe('a2')
  })

  it('the boss is not made to praise anybody when a task finishes', () => {
    let s = reduceOffice(office(), { type: 'agent_spawned', agent: { id: 'a2', name: 'Christia', role: 'x', task: 't', agentType: 'penerjemah-pajak' } } as OfficeAction, env(T0, true, () => 0.5, undefined)).state
    const fx = reduceOffice(s, { type: 'agent_completed', agentId: 'a2', result: 'ok' } as OfficeAction, env(T0 + 60_000, true, () => 0.5, undefined)).effects
    expect(fx.some(e => e.kind === 'sfx')).toBe(true)
    expect(fx.filter(e => e.kind === 'msg' && e.role === BOSS_ROLE)).toEqual([])
  })

  it('no break chatter in the chat (coffee, water, Red Bull)', () => {
    const r = seeded(5)
    let s = reduceOffice(office(), { type: 'agent_spawned', agent: { id: 'a2', name: 'Christia', role: 'x', task: 't', agentType: 'penerjemah-pajak' } } as OfficeAction, env(T0, true, r)).state
    const msgs: string[] = []
    for (let i = 1; i < 3000; i++) {
      const out = stepOffice(s, 200, env(T0 + i * 1000, true, r))
      s = out.state
      for (const e of out.effects) if (e.kind === 'msg') msgs.push(`${e.sender}: ${e.text}`)
    }
    expect(msgs.filter(m => /☕|💧|🥫/.test(m))).toEqual([])
  })
})

describe('teamOnly', () => {
  it('is live with staff on the floor only', () => {
    expect(teamOnly([{ staffType: 'elaine' }], true)).toBe(true)
    expect(teamOnly([{ staffType: 'elaine' }], false)).toBe(false)
    expect(teamOnly([{}], true)).toBe(false)
  })
})

describe('old behaviour kept', () => {
  it('?sim: a spawn without an agentType still gets a stand-in, the boss still praises', () => {
    let s = reduceOffice(office(), { type: 'agent_spawned', agent: { id: 'a1', name: 'Agent', role: 'debugger', task: 'x' } } as OfficeAction, env(T0, false, () => 0.5, undefined)).state
    expect(strangers(s).map(a => a.id)).toEqual(['a1'])
    const fx = reduceOffice(s, { type: 'agent_completed', agentId: 'a1', result: 'ok' } as OfficeAction, env(T0 + 60_000, false, () => 0.5, undefined)).effects
    expect(fx.some(e => e.kind === 'msg' && e.role === BOSS_ROLE)).toBe(true)
  })

  it('no staff (office.config without staff): MCP workers and stand-ins come in as before', () => {
    setStaffRoster([])
    let s = initialOfficeState([boss()], T0)
    s = reduceOffice(s, { type: 'mcp_call', server: 'github', tool: 'search', sessionId: 's1' } as OfficeAction, env(T0, true, () => 0.5)).state
    s = reduceOffice(s, { type: 'agent_spawned', agent: { id: 'a1', name: 'Agent', role: 'debugger', task: 'x' } } as OfficeAction, env(T0, true, () => 0.5)).state
    expect(strangers(s).length).toBe(2)
  })
})
