/**
 * agent-card-words.test.ts - clicking a character shows people's words:
 * name and job, a status, what it is on, the project. Everything technical
 * (role id, session, tools, transcript) waits in the closed "detail teknis".
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import AgentCard from '../src/components/AgentCard'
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
})
