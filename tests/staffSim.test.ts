/** staffSim.test.ts - ?sim=staff calls only the real staff in, two at most, and lets them go again */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startStaffSim, simTasks } from '../src/staffSim'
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

  it('each member is asked for its own job, not its desk\'s division (Christia translates, she does not reconcile VAT)', () => {
    for (const m of getStaffRoster()) expect(simTasks(m.agentType).length, m.agentType).toBeGreaterThan(0)
    const all = (type: string) => simTasks(type).join(' | ')
    expect(all('penerjemah-pajak')).toMatch(/terjemah/i)
    expect(all('penerjemah-pajak')).not.toMatch(/rekonsiliasi|ekualisasi|SP2DK/i)
    expect(all('penerjemah-airbnb')).toMatch(/tamu/i)
    expect(all('pajak-analis-data')).toMatch(/ekualisasi|rekonsiliasi/i)
    expect(all('pajak-riset-regulasi')).toMatch(/riset|PMK|regulasi/i)
    expect(all('pajak-sp2dk-pemeriksaan')).toMatch(/SP2DK|pemeriksaan|keberatan/i)
    expect(all('airbnb-analis')).toMatch(/harga/i)
    // Every two members have different lists: nobody borrows a colleague's work
    const lists = getStaffRoster().map(m => all(m.agentType))
    expect(new Set(lists).size).toBe(lists.length)
  })

  it('a spawned task is one of that member\'s own, marked as a simulation', () => {
    const events: any[] = []
    const stop = startStaffSim(e => events.push(e), Math.random)
    vi.advanceTimersByTime(600_000)
    stop()
    const spawns = events.filter(e => e.type === 'agent_spawned')
    expect(spawns.length).toBeGreaterThan(5)
    for (const e of spawns) {
      expect(e.agent.task).toMatch(/\(simulasi\)$/)
      expect(simTasks(e.agent.agentType)).toContain(e.agent.task.replace(/ \(simulasi\)$/, ''))
    }
  })
})
