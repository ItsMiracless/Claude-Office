/**
 * agent-card-words.test.ts - clicking a character shows people's words:
 * name and job, a status, what it is on, the project. Everything technical
 * (role id, session, tools, transcript) waits in the closed "detail teknis".
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import AgentCard from '../src/components/AgentCard'
import { pillTooltip } from '../src/components/SessionStrip'
import { mainId } from '../src/mainState'
import { applyLanguage } from '../src/i18n'
import { TECH_TEXT } from '../shared/activity.js'
import { cardStatus, recentLines } from '../src/humanize'
import type { Agent } from '../src/types'

beforeAll(() => applyLanguage('id'))
afterAll(() => applyLanguage('en'))

const dion: Agent = {
  id: 'agent-toolu_01D', name: 'Dion', type: 'subagent', role: 'devops-engineer', state: 'working',
  position: { x: 60, y: 50 }, targetPosition: { x: 60, y: 50 }, deskPosition: { x: 60, y: 50 }, room: 'main-office', assignedRoom: 'main-office',
  task: 'Dion: cek SSL ainmanagement.id', statusText: 'sedang mengirim pembaruan ke server', color: '#fff', emoji: '', hiredAt: Date.now() - 120_000,
  sessionId: 'ab030d27-0000-4000-8000-000000000001', project: 'TMProperty', staffType: 'website-maintainer',
}

/** The card's text a person sees before opening "detail teknis" */
function visible(agent: Agent): string {
  const html = renderToStaticMarkup(React.createElement(AgentCard, { agentId: agent.id, agent, onClose: () => {} }))
  const shown = html.split('<details')[0] + (html.split('</details>')[1] ?? '')
  return shown.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

describe('the inspector card in words', () => {
  it('name and job, status and since when, the task as a sentence, the project', () => {
    const text = visible(dion)
    expect(text).toContain('Dion — Website & Deploy')
    expect(text).toContain('Sedang bekerja')
    expect(text).toContain('sejak 2 menit')
    expect(text).toContain('mengecek SSL ainmanagement.id')
    expect(text).toContain('sedang mengirim pembaruan ke server')
    expect(text).toContain('TMProperty')
  })

  it('nothing technical before "detail teknis", which starts closed', () => {
    const html = renderToStaticMarkup(React.createElement(AgentCard, { agentId: dion.id, agent: dion, onClose: () => {} }))
    expect(html).toMatch(/<details class="ac-tech"><summary>detail teknis<\/summary>/)
    const text = visible(dion)
    expect(TECH_TEXT.test(text), text).toBe(false)
    for (const word of ['devops-engineer', 'TOOLS', 'LINEAGE', 'TRANSCRIPT', 'ab030d27', 'Picking up']) expect(text).not.toContain(word)
  })

  it('statuses people say', () => {
    expect(cardStatus('main', 'needs-you')).toBe('needsYou')
    expect(cardStatus('main', 'idle')).toBe('resting')
    expect(cardStatus('worker', 'completed')).toBe('done')
    expect(cardStatus('worker', 'working', true)).toBe('trouble')
  })

  it('a short history in words, newest first, repeats folded', () => {
    const rows = [
      { at: 1, kind: 'tool' as const, tool: 'Bash', text: 'running: cd /home/user/TM && git status' },
      { at: 2, kind: 'tool' as const, tool: 'Bash', text: 'running: git push -u origin HEAD:deploy/x' },
      { at: 3, kind: 'tool' as const, tool: 'Read', text: 'reading a.ts' },
      { at: 4, kind: 'tool' as const, tool: 'Read', text: 'reading b.ts' },
    ]
    expect(recentLines(rows)).toEqual(['sedang membaca file', 'sedang mengirim perubahan ke GitHub', 'sedang memeriksa riwayat perubahan'])
  })

  it("a report kept as the session's last prompt is not what it is on", () => {
    const elaine = { ...dion, id: mainId('s1'), sessionId: 's1', name: 'Elaine', staffType: 'elaine', mainState: 'working', statusText: 'sedang membaca file' } as Agent
    const session = { id: 's1', project: 'claude-workspace', state: 'active', main: { state: 'working', lastPrompt: '<child-session-event session="session_01BxMFE8">failed</child-session-event>' } }
    const html = renderToStaticMarkup(React.createElement(AgentCard, { agentId: elaine.id, agent: elaine, sessions: [session as never], onClose: () => {} }))
    const shown = html.split('<details')[0]
    expect(shown).not.toContain('child-session-event')
    expect(shown).toContain('sedang membaca file')
  })
})

describe('a resident at rest', () => {
  it('has no task: its job title is not what it is on', () => {
    const resting = { ...dion, id: 'staff-website-maintainer', task: 'Website & Deploy', state: 'idle', statusText: 'duduk santai di meja kosong', sessionId: undefined } as Agent
    const text = visible(resting)
    expect(text).not.toContain('mengerjakan Website')
    expect(text).toContain('duduk santai di meja kosong')
  })
})

describe('the session pill hover text in words', () => {
  it('project, status and workers; no folder, model, process or session id', () => {
    const session = {
      id: '11111111-2222-3333-4444-555555555555', project: 'claude-workspace', cwd: '/home/user/claude-workspace', model: 'claude-test-1',
      source: 'startup', state: 'active', registry: { pid: 4242, status: 'busy' },
    }
    const claude = { ...dion, mainState: 'needs-you', statusText: '✋ minta izin menjalankan perintah: rm -rf /home/user/data' } as Agent
    const tip = pillTooltip(session as never, claude, 2, 1)
    expect(tip).toContain('claude-workspace')
    expect(tip).toContain('Butuh izin')
    for (const word of ['/home/user/claude-workspace', 'test-1', '11111111', 'pid', 'startup', 'needs-you']) expect(tip).not.toContain(word)
  })
})
