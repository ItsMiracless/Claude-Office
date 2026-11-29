/**
 * SessionStrip — one pill per Claude Code session (terminal) in the title bar.
 *
 * Each pill shows the session's title (after /rename) or project (basename
 * of its cwd), a model badge, how many workers (subagents) it has in the
 * office as "👥 n" (nothing at none, so "Elaine 1" never reads as a numbered
 * Elaine), and a
 * dot for what its Claude is doing: green/pulsing while a turn is running,
 * blue while the turn is over but background workers are still out (with
 * the count), amber "needs you" while it waits on a permission or input,
 * red on an API error, purple during a memory wipe, dim when idle, struck
 * through once the session ends. The main state comes from the session's
 * Claude in the office (src/officeReducer.ts), falling back to the server's
 * `main` record. Two terminals = two pills. Nothing renders while no
 * session is known. The sessions a resident staff member plays
 * (`mainSessionProjects`, Elaine: all of them) are one pill named after it,
 * showing the most urgent of their states; its tooltip lists them.
 *
 * A session only Claude Code's session registry knows (`hooked: false`: the
 * hooks are not installed, or not in that terminal) is a grey, dashed pill
 * labelled with its registry name; its dot follows the registry status (busy,
 * shell, idle, waiting — the word is the dot's tooltip) and the pill's tooltip
 * says how to hook it. It has no Claude in the office.
 */

import React, { useEffect, useState } from 'react'
import { Agent, SessionInfo } from '../types'
import { claudeSessions, isMainAgent, mainTone, mainPillText, shortModel, projectFromCwd, type PillTone } from '../mainState'
import { clientLabel } from '../tools'
import { t, useT } from '../i18n'
import { staffForProject } from '../residentStaff'
import { workLine } from '../humanize'

// Main-thread activity counts as "busy" for this long after the last tool call
// (only used while no main record has arrived — an old server)
const BUSY_WINDOW_MS = 10_000

/** The first line of an unhooked pill's tooltip: how to see what the session is doing */
export function notHookedHint(): string {
  return t('ui.sessions.notHookedHint')
}

interface SessionStripProps {
  sessions: SessionInfo[]
  agents: Agent[]
}

/** What the pill is labelled: the staff member who plays it (Elaine, even after /rename), the title, the registry name for an unhooked session, else the project */
export function pillLabel(session: SessionInfo): string {
  // A session a resident staff member plays carries that member's name: one pill, whatever its title
  const lead = leadOf(session)
  if (lead) return lead.name
  if (session.title) return session.title
  if (session.hooked === false) return session.registry?.name ?? session.project ?? projectFromCwd(session.cwd) ?? session.id.slice(0, 8)
  return session.project ?? session.id.slice(0, 8)
}

function sessionProject(s: SessionInfo): string | undefined {
  return s.project ?? projectFromCwd(s.cwd)
}

function leadOf(s: SessionInfo) {
  return staffForProject(sessionProject(s))
}

/**
 * One session named where it comes from, as its permission card names it (PermissionCard permissionWhere):
 * "Elaine · ain-management", "Elaine · scratchpad · <title>" for one a staff member plays, else its pill label
 */
export function sessionLabel(session: SessionInfo): string {
  const lead = leadOf(session)
  return lead ? [lead.name, sessionProject(session) ?? session.id.slice(0, 8), session.title].filter(Boolean).join(' · ') : pillLabel(session)
}

/** A session's line in its staff member's pill tooltip: "<title> — <project>", or the project */
function sessionLine(s: SessionInfo): string {
  const project = sessionProject(s) ?? s.id.slice(0, 8)
  return s.title ? `${s.title} — ${project}` : project
}

/** Most urgent first: needs-you > error > working > compacting > waiting > idle; an ended session last */
const PILL_RANK: Record<string, number> = { 'needs-you': 6, error: 5, working: 4, compacting: 3, waiting: 2, idle: 1 }

/**
 * The pills to draw, in order: one per session, except that every session a
 * resident staff member plays is folded into one pill (its first entry, the
 * most urgent, stands for the rest).
 * @param stateOf a session's main state as the pill shows it
 */
export function pillGroups(sessions: readonly SessionInfo[], stateOf: (s: SessionInfo) => string | undefined): SessionInfo[][] {
  const groups: SessionInfo[][] = []
  const byLead = new Map<string, SessionInfo[]>()
  for (const s of sessions) {
    const lead = leadOf(s)
    const held = lead && byLead.get(lead.agentType)
    if (held) { held.push(s); continue }
    const group = [s]
    if (lead) byLead.set(lead.agentType, group)
    groups.push(group)
  }
  const rank = (s: SessionInfo) => (s.state === 'ended' ? -1 : PILL_RANK[stateOf(s) ?? ''] ?? 0)
  return groups.map(g => (g.length > 1 ? [...g].sort((a, b) => rank(b) - rank(a)) : g))
}

/** @param stateOf each session's own main state (the office's per-session view, else the server's) */
export function pillTooltip(session: SessionInfo, claude: Agent | undefined, workerCount: number, workingCount: number, group: readonly SessionInfo[] = [], stateOf: (s: SessionInfo) => string | undefined = s => s.main?.state): string {
  const mainState = claude?.mainState ?? session.main?.state
  const unhooked = session.hooked === false
  const lines = [
    unhooked ? notHookedHint() : null,
    pillLabel(session),
    // A pill named after the staff member playing it still says which project(s) it stands for
    ...(leadOf(session) ? (group.length > 1 ? group : [session]).map(s => t('ui.sessions.tip.project', { project: sessionLine(s) }) + (group.length > 1 && stateOf(s) ? ` — ${stateOf(s)}` : '')) : []),
    clientLabel(session.id, session.client) ? t('ui.sessions.tip.tool', { tool: clientLabel(session.id, session.client) ?? '' }) : null,
    session.title && session.project && !leadOf(session) ? t('ui.sessions.tip.project', { project: session.project }) : null,
    unhooked && session.registry?.name && session.project && session.registry.name !== session.project ? t('ui.sessions.tip.project', { project: session.project }) : null,
    session.cwd ? t('ui.sessions.tip.cwd', { cwd: session.cwd }) : null,
    session.model || claude?.model ? t('ui.sessions.tip.model', { model: session.model ?? claude?.model ?? '' }) : null,
    session.source ? t('ui.sessions.tip.started', { source: session.source }) : null,
    unhooked
      ? (session.registry?.status ? t('ui.sessions.tip.registry', { status: session.registry.status }) : null)
      : mainState ? t('ui.sessions.tip.claude', { state: mainState }) + (claude?.statusText ? ` — ${claude.statusText}` : '') : session.lastStatus ? t('ui.sessions.tip.claude', { state: workLine({ status: session.lastStatus }) }) : null,
    session.registry ? t('ui.sessions.tip.pid', { pid: session.registry.pid }) + (session.registry.version ? ` · Claude Code ${session.registry.version}` : '') : null,
    unhooked ? null : t('ui.sessions.tip.workers', { count: workerCount, working: workingCount }),
    session.state === 'ended' ? (session.reason ? t('ui.sessions.tip.endedReason', { reason: session.reason }) : t('ui.sessions.tip.ended')) : null,
    t('ui.sessions.tip.session', { id: session.id }),
  ]
  return lines.filter(Boolean).join('\n')
}

const SessionStrip: React.FC<SessionStripProps> = ({ sessions, agents }) => {
  const tr = useT()
  // Re-render once a second so the legacy busy dot goes idle after BUSY_WINDOW_MS
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (sessions.length === 0) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [sessions.length])

  if (sessions.length === 0) return null

  const ordered = [...sessions].sort((a, b) =>
    (a.state === 'ended' ? 1 : 0) - (b.state === 'ended' ? 1 : 0) || (a.startedAt ?? 0) - (b.startedAt ?? 0))

  const claudeOf = (s: SessionInfo) => agents.find(a => a.state !== 'completed' && claudeSessions(a).includes(s.id))
  const stateOf = (s: SessionInfo) => { const c = claudeOf(s); return (c?.mains?.[s.id] ?? c)?.mainState ?? s.main?.state }
  const groups = pillGroups(ordered, stateOf)

  return (
    <div className="session-strip" aria-label={tr('ui.sessions.ariaLabel')}>
      {groups.map(group => {
        const session = group[0]
        const unhooked = session.hooked === false
        const claude = claudeOf(session)
        // A Claude shared by the repo's sessions keeps each one's own state for its pill; one pill for
        // several sessions shows the character itself (already the most urgent of them)
        const own = group.length > 1 ? claude : claude?.mains?.[session.id] ?? claude
        const ids = new Set(group.map(s => s.id))
        const mine = agents.filter(a => !!a.sessionId && ids.has(a.sessionId) && a.state !== 'completed' && !isMainAgent(a))
        const working = mine.filter(a => a.state === 'working')
        const ended = group.every(s => s.state === 'ended')
        const mainState = own?.mainState ?? session.main?.state
        const needsYou = own?.needsYou ?? session.main?.needsYou
        const waitingOn = own?.waitingOn ?? session.main?.waitingOn
        let tone: PillTone = ended ? 'ended' : mainTone(mainState, needsYou)
        // No main record yet (old server): busy while a worker types or Claude just used a tool
        if (!ended && mainState === undefined) {
          const mainThreadBusy = !!session.lastStatusAt && now - session.lastStatusAt < BUSY_WINDOW_MS
          if (working.length > 0 || mainThreadBusy) tone = 'busy'
        }
        const stateText = ended ? null : mainPillText(mainState, needsYou, waitingOn)
        const model = shortModel(session.model ?? claude?.model)
        const registryStatus = session.registry?.status

        return (
          <div
            key={session.id}
            className={`session-pill ${tone}${unhooked ? ' unhooked' : ''}`}
            title={pillTooltip(session, claude && { ...claude, ...own }, mine.length, working.length, group, stateOf)}
            data-session-id={session.id}
            data-main-state={mainState ?? ''}
            data-hooked={unhooked ? 'false' : 'true'}
          >
            <span className={`session-dot ${tone}`} title={unhooked && registryStatus ? registryStatus : undefined} />
            <span className="session-pill-project">{pillLabel(session)}</span>
            {clientLabel(session.id, session.client) && <span className="session-pill-client">{clientLabel(session.id, session.client)}</span>}
            {model && <span className="session-pill-model" title={tr('ui.sessions.tip.model', { model: session.model ?? claude?.model ?? '' })}>{model}</span>}
            {unhooked
              ? <span className="session-pill-unhooked" title={notHookedHint()}>{tr('ui.sessions.notHooked')}</span>
              : mine.length > 0 && <span className="session-pill-count" title={tr('ui.sessions.workers', { count: mine.length })}>👥 {mine.length}</span>}
            {stateText && <span className={`session-pill-state ${tone}`}>{stateText}</span>}
          </div>
        )
      })}
    </div>
  )
}

export default SessionStrip
