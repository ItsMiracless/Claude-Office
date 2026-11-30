/** repo-access.test.ts - which repositories Elaine attaches by herself and which need a card. */
import { describe, expect, it } from 'vitest'
import { repoAccess, AUTO_REPOS, CARD_REPOS, HOME_REPO } from '../shared/repo-access.js'
import { splitReply } from '../server/elaine-gateway.js'
import request from 'supertest'
import { loadOffice, removeOffice } from './helpers'

describe('repoAccess', () => {
  it('the twelve repositories are all accounted for, none twice', () => {
    const all = [...AUTO_REPOS, ...CARD_REPOS].map(r => r.toLowerCase())
    expect(all).toHaveLength(12)
    expect(new Set(all).size).toBe(12)
    expect(HOME_REPO.endsWith('/claude-workspace')).toBe(true)
  })

  it('Private-Vault and Taxation always need a card, whatever the spelling', () => {
    for (const r of ['Private-Vault', 'private-vault', 'ItsMiracless/Private-Vault', 'itsmiracless/PRIVATE-VAULT', ' Taxation ', 'ItsMiracless/Taxation']) {
      expect(repoAccess(r), r).toBe('card')
    }
  })

  it('the other ten attach by themselves', () => {
    for (const r of AUTO_REPOS) {
      expect(repoAccess(r)).toBe('auto')
      expect(repoAccess(`ItsMiracless/${r}`)).toBe('auto')
    }
  })

  it('another owner, an unknown name or a malformed value is denied', () => {
    for (const r of ['someone/Taxation', 'someone/claude-workspace', 'Taxation2', 'Private-Vault/x', 'a/b/c', '', '../Taxation', 5, null, undefined]) {
      expect(repoAccess(r as string), String(r)).toBe('deny')
    }
  })
})

describe('splitReply', () => {
  it('a short text is untouched', () => {
    expect(splitReply('halo')).toEqual(['halo'])
  })

  it('a long text becomes numbered parts that each fit and together keep every word', () => {
    const text = Array.from({ length: 900 }, (_, i) => `kata${i}`).join(' ')
    const parts = splitReply(text)
    expect(parts.length).toBeGreaterThan(1)
    for (const [i, p] of parts.entries()) {
      expect(p.length).toBeLessThanOrEqual(2000)
      expect(p.startsWith(`(${i + 1}/${parts.length}) `)).toBe(true)
    }
    const joined = parts.map(p => p.replace(/^\(\d+\/\d+\) /, '')).join(' ')
    expect(joined.split(/\s+/)).toEqual(text.split(/\s+/))
  })

  it('a text with no spaces still splits, and never inside a surrogate pair', () => {
    const parts = splitReply('😀'.repeat(3000))
    for (const p of parts) expect(p).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(parts.map(p => p.replace(/^\(\d+\/\d+\) /, '')).join('')).toBe('😀'.repeat(3000))
  })
})

describe('POST /chat/reply with a long answer from Elaine', () => {
  it('arrives in numbered parts in the general chat, none cut; too many parts is refused', async () => {
    const office = await loadOffice()
    try {
      const auth = { Authorization: `Bearer ${office.server.AUTH_TOKEN}` }
      const long = Array.from({ length: 900 }, (_, i) => `kata${i}`).join(' ')
      const r = await request(office.server.app).post('/chat/reply').set(auth).send({ sender: 'Elaine', text: long })
      expect(r.status).toBe(200)
      const got = await request(office.server.app).get('/chat').set(auth)
      const rows = (got.body.messages ?? got.body) as Array<{ text: string; recipient?: string | null }>
      const parts = rows.filter(m => /^\(\d+\/\d+\) /.test(m.text))
      expect(parts.length).toBeGreaterThan(1)
      expect(parts.every(m => (m.recipient ?? null) === null)).toBe(true)
      const huge = await request(office.server.app).post('/chat/reply').set(auth).send({ sender: 'Elaine', text: 'x '.repeat(15000) })
      expect(huge.status).toBe(413)
    } finally { removeOffice(office) }
  })
})
