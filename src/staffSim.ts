/**
 * staffSim.ts - `?sim=staff`: a preview with nobody made up.
 *
 * The plain `?sim` fills the office with stand-in workers (Debugger,
 * Security, Frontend, ...) and stand-in MCP servers. This one shows only the
 * resident staff (src/residentStaff.ts) at their desks, and every so often
 * calls one or two of them in the way Claude Code really does: an
 * agent_spawned carrying their agentType, a while at work, then
 * agent_completed, after which they go back to their desk, dimmed.
 *
 * Demo content, like src/roomsDemo.ts: its task lines are not translated.
 */

import type { OfficeAction } from './officeReducer'
import { getStaffRoster } from './residentStaff'
import { zoneOfAgentType } from './floorPlan'

/** How many of them work at once, at most */
const MAX_AT_WORK = 2
/** How long one stays at work, [min, max] ms */
const WORK_MS: [number, number] = [22_000, 40_000]
/** How long between two call-ins, [min, max] ms */
const GAP_MS: [number, number] = [6_000, 14_000]

/** What a division is asked for, by floor plan zone (src/floorPlan.ts) */
const TASKS: Record<string, string[]> = {
  pajak: ['Rekonsiliasi PPN Klien A', 'Riset status PMK terbaru', 'Draf tanggapan SP2DK Klien A'],
  airbnb: ['Cek harga pasar unit Pontianak', 'Balas inquiry tamu'],
  website: ['Cek SSL irvinhub.com', 'Polish header ainmanagement.id', 'Review PR kantor'],
  tools: ['Cek tools & plugin untuk tugas baru', 'Pasang skill dari GitHub'],
  'tm-property': ['Desain listing properti', 'Tulis konten properti'],
  manager: ['Bagi tugas ke tim'],
}

const between = ([lo, hi]: [number, number], random: () => number) => lo + Math.floor(random() * (hi - lo))

/**
 * Start calling the staff in and out.
 * @param dispatch the office's event handler (App.tsx handleEvent)
 * @param random the random source (tests pass their own)
 * @returns a function that stops it
 */
export function startStaffSim(dispatch: (action: OfficeAction) => void, random: () => number = Math.random): () => void {
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const atWork = new Set<string>()
  let n = 0
  let stopped = false

  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => { timers.delete(t); if (!stopped) fn() }, ms)
    timers.add(t)
  }

  const callIn = () => {
    const free = getStaffRoster().filter(m => !atWork.has(m.agentType))
    if (atWork.size < MAX_AT_WORK && free.length > 0) {
      const member = free[Math.floor(random() * free.length) % free.length]
      const tasks = TASKS[zoneOfAgentType(member.agentType) ?? ''] ?? ['Mengerjakan tugas']
      const id = `sim-${member.agentType}-${++n}`
      atWork.add(member.agentType)
      dispatch({
        type: 'agent_spawned',
        agent: { id, name: member.name, role: member.role, task: tasks[Math.floor(random() * tasks.length) % tasks.length], agentType: member.agentType },
      } as OfficeAction)
      later(between(WORK_MS, random), () => {
        dispatch({ type: 'agent_completed', agentId: id, result: 'selesai' } as OfficeAction)
        atWork.delete(member.agentType)
      })
    }
    later(between(GAP_MS, random), callIn)
  }
  later(2_000, callIn)

  return () => {
    stopped = true
    for (const t of timers) clearTimeout(t)
    timers.clear()
  }
}
