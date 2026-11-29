/**
 * humanize.ts - every line the owner reads about the team's work (chat, bubble,
 * inspector card) in plain words: who is doing what, for which task, and
 * whom it goes to. What a call is about comes from shared/activity.js; the
 * words come from locales/ (ui.activity).
 */

import { activityKind, toolFromStatus, topicOf, nameIn, handbackFacts, TECH_TEXT, type ActivityKind } from '../shared/activity.js'
import { t, currentLanguage } from './i18n'
import { BOSS_NAME } from './config'
import { getStaffRoster } from './residentStaff'

/** A member's usual work ("perbaikan kode"), for a task with nothing left in words */
const workOf = (name?: string) => getStaffRoster().find(m => m.name === name)?.work

// Why a switch, not a table of keys: the locale check only follows literal keys
function words(kind: ActivityKind): string {
  switch (kind) {
    case 'deploy':     return t('ui.activity.kind.deploy')
    case 'push':       return t('ui.activity.kind.push')
    case 'pr':         return t('ui.activity.kind.pr')
    case 'github':     return t('ui.activity.kind.pr')
    case 'test':       return t('ui.activity.kind.test')
    case 'build':      return t('ui.activity.kind.build')
    case 'install':    return t('ui.activity.kind.install')
    case 'lint':       return t('ui.activity.kind.lint')
    case 'commit':     return t('ui.activity.kind.commit')
    case 'git':        return t('ui.activity.kind.git')
    case 'web':        return t('ui.activity.kind.web')
    case 'webFetch':   return t('ui.activity.kind.webFetch')
    case 'webSearch':  return t('ui.activity.kind.webSearch')
    case 'browser':    return t('ui.activity.kind.browser')
    case 'search':
    case 'searchCode': return t('ui.activity.kind.search')
    case 'findFiles':
    case 'list':       return t('ui.activity.kind.list')
    case 'read':       return t('ui.activity.kind.read')
    case 'write':      return t('ui.activity.kind.write')
    case 'edit':       return t('ui.activity.kind.edit')
    case 'files':      return t('ui.activity.kind.files')
    case 'script':     return t('ui.activity.kind.script')
    case 'delegate':   return t('ui.activity.kind.delegate')
    case 'tasks':      return t('ui.activity.kind.tasks')
    case 'skill':      return t('ui.activity.kind.skill')
    case 'message':    return t('ui.activity.kind.message')
    case 'handback':   return t('ui.activity.kind.handback')
    case 'ask':        return t('ui.activity.kind.ask', { boss: BOSS_NAME })
    case 'plan':       return t('ui.activity.kind.plan')
    default:           return t('ui.activity.kind.work')
  }
}

export interface ToolCall { tool?: string; status?: string; failed?: boolean; denied?: boolean }

/** "sedang menjalankan tes untuk pekerjaan PWA" — one tool call, with the worker's task when it has one */
export function workLine(call: ToolCall, task?: string, name?: string): string {
  const kind = activityKind(call.tool, call.status)
  // A line already in words (a simulated worker, another tool's own phrasing) stays as it is
  const plain = !call.tool && !toolFromStatus(call.status) && !!call.status && !TECH_TEXT.test(call.status)
  if (plain && !call.failed && !call.denied) return call.status!
  const activity = words(kind)
  if (call.failed || call.denied) return t('ui.activity.trouble', { activity })
  const topic = topicOf(task, name, workOf(name))
  return topic ? t('ui.activity.lineFor', { activity, topic }) : t('ui.activity.line', { activity })
}

/** Leading verbs a delegation starts with, as the active verb Indonesian uses */
const VERBS_ID: Record<string, string> = {
  review: 'mereview', reviu: 'mereview', audit: 'mengaudit', cek: 'mengecek', check: 'mengecek', periksa: 'memeriksa',
  uji: 'menguji', test: 'menguji', perbaiki: 'memperbaiki', fix: 'memperbaiki', buat: 'membuat', create: 'membuat',
  tulis: 'menulis', write: 'menulis', terjemahkan: 'menerjemahkan', translate: 'menerjemahkan', riset: 'meriset',
  research: 'meriset', analisis: 'menganalisis', analyze: 'menganalisis', redesign: 'mendesain ulang', polish: 'merapikan',
  rapikan: 'merapikan', balas: 'membalas', deploy: 'men-deploy', pasang: 'memasang', install: 'memasang', update: 'memperbarui',
  kirim: 'mengirim', siapkan: 'menyiapkan', setup: 'menyiapkan', jalankan: 'menjalankan', ubah: 'mengubah', tambah: 'menambah',
  susun: 'menyusun', hapus: 'menghapus', pindahkan: 'memindahkan', lacak: 'melacak', petakan: 'memetakan',
}

/** "mereview PR #9 milik Adel (denah & cahaya kantor)" — what the task is, as a sentence; '' when it says nothing */
export function taskLine(task: string | undefined, name?: string): string {
  const topic = topicOf(task, name, workOf(name))
  if (!topic) return ''
  if (currentLanguage() === 'id') {
    const [first, ...rest] = topic.split(' ')
    const verb = VERBS_ID[first.toLowerCase()]
    if (verb) return [verb, ...rest].join(' ')
    if (/^(me|mem|men|meng|meny|ber|di)\w+/i.test(first)) return topic
  }
  return t('ui.activity.workingOn', { task: topic })
}

export interface Handback { task?: string; result?: string; self?: string; to: string; roster: readonly string[] }

/** "menyerahkan hasil review PR #9 ke Elaine — putusan: dikembalikan ke Adel" */
export function handbackLine({ task, result, self, to, roster }: Handback): string {
  const { topic, verdict, owner } = handbackFacts({ task, result, self, to, roster, work: workOf(self) })
  const base = topic ? t('ui.activity.handback', { task: topic, to }) : t('ui.activity.handbackBare', { to })
  if (verdict === 'pass') return base + t('ui.activity.verdictPass')
  if (verdict !== 'returned') return base
  return base + (owner ? t('ui.activity.verdictReturnedTo', { name: owner }) : t('ui.activity.verdictReturned'))
}

export interface HistoryRow { at: number; kind: 'tool' | 'failed' | 'status' | 'completed' | 'message'; tool?: string; text: string }

/** One row of the card's short history, in words */
export function historyLine(h: HistoryRow): string {
  switch (h.kind) {
    case 'completed': return t('ui.activity.done')
    case 'message': {
      const to = /^to ([^:<]+):/.exec(h.text)?.[1]?.trim()
      return to && !TECH_TEXT.test(to) ? t('ui.activity.messageTo', { name: to }) : t('ui.activity.messageBare')
    }
    case 'status': return statusLine(h.text)
    default: {
      const spawned = h.tool === 'Agent' ? /^spawned ([^:]+):/.exec(h.text)?.[1] : undefined
      if (spawned) return t('ui.activity.delegatedTo', { name: spawned })
      return workLine({ tool: h.tool, status: h.text, failed: h.kind === 'failed' })
    }
  }
}

/** A session's state change ("idle — turn end") in words */
function statusLine(text: string): string {
  switch (text.split(/\s/, 1)[0]) {
    case 'working':    return t('ui.activity.state.working')
    case 'idle':       return t('ui.activity.state.idle')
    case 'waiting':    return t('ui.activity.state.waiting')
    case 'needs-you':  return t('ui.activity.state.needsYou', { boss: BOSS_NAME })
    case 'error':      return t('ui.activity.state.error')
    case 'compacting': return t('ui.activity.state.compacting')
    default:           return t('ui.activity.line', { activity: words('work') })
  }
}

/** "📬 Laporan dari Sasha diterima" for a prompt Claude Code wrote (a worker's report), never its raw text */
export function reportNote(text: string, team: readonly string[], sender?: string): string {
  const name = sender ?? nameIn(text, team)
  return name ? t('ui.office.reportedBack', { name }) : t('ui.office.reportedBackBare')
}

/** "Tes gagal di pekerjaan Linglong — sedang diperbaiki": whose work, never the folder it ran in */
export function failedRunLine(family: 'test' | 'build', name?: string): string {
  if (family === 'test') return name ? t('ui.office.testsFailedIn', { where: name }) : t('ui.office.testsFailed')
  return name ? t('ui.office.buildFailedIn', { where: name }) : t('ui.office.buildFailed')
}

/** "Tes lulus lagi di pekerjaan Linglong" */
export function greenRunLine(family: 'test' | 'build', name?: string): string {
  if (family === 'test') return name ? t('ui.office.testsGreenIn', { where: name }) : t('ui.office.testsGreen')
  return name ? t('ui.office.buildGreenIn', { where: name }) : t('ui.office.buildGreen')
}

/** "sejak 2 menit", "sejak baru saja" */
export function sinceWords(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000)
  if (min < 1) return t('ui.activity.sinceJustNow')
  if (min < 60) return t('ui.activity.sinceMinutes', { count: min })
  return t('ui.activity.sinceHours', { count: Math.floor(min / 60) })
}

export type CardStatus = 'working' | 'waiting' | 'needsYou' | 'resting' | 'done' | 'trouble'

/** The inspector card's one-word status, from a session's main state or a worker's state */
export function cardStatus(kind: 'main' | 'worker', state: string | undefined, failed = false): CardStatus {
  if (kind === 'main') {
    switch (state) {
      case 'working': case 'compacting': return 'working'
      case 'waiting':   return 'waiting'
      case 'needs-you': return 'needsYou'
      case 'error':     return 'trouble'
      default:          return 'resting'
    }
  }
  switch (state) {
    case 'completed':   return 'done'
    case 'coffee-break': case 'idle': return 'resting'
    case 'waiting':     return 'waiting'
    default:            return failed ? 'trouble' : 'working'
  }
}

/** "Sedang bekerja", "Butuh izin <boss>", ... */
export function cardStatusLabel(s: CardStatus): string {
  switch (s) {
    case 'working':  return t('ui.activity.card.working')
    case 'waiting':  return t('ui.activity.card.waiting')
    case 'needsYou': return t('ui.activity.card.needsYou', { boss: BOSS_NAME })
    case 'resting':  return t('ui.activity.card.resting')
    case 'done':     return t('ui.activity.card.done')
    case 'trouble':  return t('ui.activity.card.trouble')
  }
}

/** The card's short history: newest first, in words, the same line twice in a row once */
export function recentLines(history: readonly HistoryRow[] | undefined, n = 5): string[] {
  const out: string[] = []
  for (const h of [...(history ?? [])].reverse()) {
    const line = historyLine(h)
    if (line !== out[out.length - 1]) out.push(line)
    if (out.length === n) break
  }
  return out
}
