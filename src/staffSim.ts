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
 * Demo content, like src/roomsDemo.ts: its task lines are not translated,
 * and each ends in "(simulasi)" so a screenshot of the chat cannot pass for
 * real work. It runs only under `?sim=staff` (App.tsx), never in the live office.
 */

import type { OfficeAction } from './officeReducer'
import { getStaffRoster } from './residentStaff'

/** How many of them work at once, at most */
const MAX_AT_WORK = 2
/** How long one stays at work, [min, max] ms */
const WORK_MS: [number, number] = [22_000, 40_000]
/** How long between two call-ins, [min, max] ms */
const GAP_MS: [number, number] = [6_000, 14_000]

/**
 * What each member is asked for, by agentType (shared/resident-staff.json):
 * their own job, never the division's (Christia translates; she does not
 * reconcile VAT because her desk is in the tax room).
 */
const TASKS: Record<string, string[]> = {
  elaine: ['Bagi tugas ke tim', 'Periksa hasil kerja tim', 'Susun laporan untuk Irvin'],
  'pajak-analis-data': ['Ekualisasi omzet SPT vs PPN Klien A', 'Rekonsiliasi PPN Masukan Klien A'],
  'pajak-riset-regulasi': ['Riset status PMK terbaru', 'Cari putusan Pengadilan Pajak'],
  'pajak-sp2dk-pemeriksaan': ['Draf tanggapan SP2DK Klien A', 'Analisis SPHP pemeriksaan Klien A'],
  'airbnb-analis': ['Cek harga pasar unit Pontianak', 'Hitung profitabilitas unit AirBNB'],
  'penerjemah-pajak': ['Terjemahkan surat pajak ID → EN', 'Terjemahkan kontrak bisnis EN → ID'],
  'penerjemah-airbnb': ['Balas chat calon tamu', 'Balas inquiry tamu (Mandarin)'],
  'website-maintainer': ['Cek SSL irvinhub.com', 'Cek kesehatan laundry.irvinhub.com'],
  'ui-ux-designer': ['Polish header ainmanagement.id', 'Rapikan tampilan mobile irvinhub.com'],
  'backend-senior-engineer': ['Audit kode mati Claude-Office', 'Refactor duplikasi di server'],
  researcher: ['Cek tools & plugin untuk tugas baru', 'Cari skill di GitHub'],
  'qa-security-reviewer': ['Review PR kantor', 'Uji keamanan PR website'],
  'tools-officer': ['Pasang skill dari GitHub', 'Rapikan setup tools sesi cloud'],
  'properti-designer': ['Desain listing properti', 'Desain brosur properti'],
  'properti-engineer': ['Perbaiki halaman listing properti', 'Siapkan form kontak properti'],
  'properti-konten': ['Tulis konten properti', 'Optimasi SEO listing properti'],
  'properti-riset-pasar': ['Riset pasar properti Pontianak', 'Kirim laporan pasar ke Telegram'],
}

/**
 * The tasks ?sim=staff hands a member.
 * @param agentType the member's agentType
 * @returns its own tasks (a generic one for a member this list does not know)
 */
export function simTasks(agentType: string): string[] {
  return TASKS[agentType] ?? ['Mengerjakan tugas']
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
      const tasks = simTasks(member.agentType)
      const id = `sim-${member.agentType}-${++n}`
      atWork.add(member.agentType)
      dispatch({
        type: 'agent_spawned',
        agent: { id, name: member.name, role: member.role, task: `${tasks[Math.floor(random() * tasks.length) % tasks.length]} (simulasi)`, agentType: member.agentType },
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
