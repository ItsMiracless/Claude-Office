/**
 * arrival-language.test.ts - the boss's clock-in line is posted when the page
 * opens, before the server has said its language: it follows the language
 * shown, not the one the page started in. The demo's own lines come from the
 * locale files too.
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect, afterAll } from 'vitest'
import { applyLanguage, t } from '../src/i18n'
import { chatText, type ChatMessage } from '../src/components/SlackChat'

afterAll(() => applyLanguage('en'))

const arrival: ChatMessage = { id: -1, sender: 'Boss', senderSprite: 'boss', senderColor: '#fff', text: '👑 clocked in', textKey: 'bossClockedIn', channel: 'office-general', timestamp: '09:00' }

describe("the boss's clock-in follows the language", () => {
  it('is said again in the language the server applied after it was posted', () => {
    applyLanguage('en')
    expect(chatText(arrival)).toBe('👑 clocked in')
    applyLanguage('id')
    expect(chatText(arrival)).toBe('👑 masuk kantor')
  })

  it('a line without a key is shown as it was written', () => {
    applyLanguage('id')
    expect(chatText({ ...arrival, textKey: undefined, text: 'halo' })).toBe('halo')
  })

  it("the demo's clock-in lines come from the locale files", () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
    expect(app).not.toMatch(/['"]👑[^'"]*clocked in/)
    applyLanguage('id')
    expect(t('ui.office.demoBossClockedIn')).toBe('👑 masuk kantor, ayo mulai kerja')
    expect(t('ui.office.demoBossClockedInOffice')).toBe('👑 Bos Terbaik Sedunia masuk kantor, ayo jual kertas')
  })
})
