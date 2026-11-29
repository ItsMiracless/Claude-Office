/** staff.d.ts - types for shared/staff.js (the resident staff roster). */

export interface StaffMember {
  /** The subagent_type Claude Code reports for this subagent */
  agentType: string
  /** The name shown in the office */
  name: string
  /** The desk / sprite role it borrows (src/config.ts ROLE_TO_CHAR) */
  role: string
  /** A short job title for its tooltip ("AirBNB") */
  title?: string
  /** Its usual work in a few words ("perbaikan kode"): what its line says when a task has nothing left in words */
  work?: string
  /** A team lead: does rounds of the desks and works by the meeting-room whiteboard */
  manager?: boolean
  /** Projects whose main session this member plays instead of a Claude sprite ("claude-workspace") */
  mainSessionProjects?: string[]
  /** A character base it wears instead of its role's ("employee-2"), one of STAFF_SPRITES */
  sprite?: string
}

export const STAFF_SPRITES: string[]

export function normalizeStaffMember(raw: unknown): StaffMember | null
export function staffRoster(setting: unknown, fallback?: unknown[]): StaffMember[]
