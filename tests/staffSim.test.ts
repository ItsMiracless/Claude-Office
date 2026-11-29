/** staffSim.test.ts - ?sim=staff calls only the real staff in, two at most, and lets them go again */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startStaffSim } from '../src/staffSim'
import { getStaffRoster } from '../src/residentStaff'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('?sim=staff', () => {
  it('spawns only roster members by their agentType, never more than two at work, and completes each', () => {
    const events: any[] = []
    const stop = startStaffSim(e => events.push(e), () => 0.42)
    let most = 0
    const working = new Set<string>()
    for (let t = 0; t < 300; t++) {
      vi.advanceTimersByTime(1000)
      for (const e of events.splice(0)) {
        if (e.type === 'agent_spawned') working.add(e.agent.id)
        if (e.type === 'agent_completed') working.delete(e.agentId)
        if (e.type === 'agent_spawned') expect(getStaffRoster().some(m => m.agentType === e.agent.agentType)).toBe(true)
      }
      most = Math.max(most, working.size)
    }
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(2)
    stop()
    vi.advanceTimersByTime(120_000)
    expect(events).toEqual([])
  })
})
