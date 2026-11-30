/**
 * elaine-gateway.test.ts - the chat -> Elaine forward (docs/rencana-gerbang-elaine.md).
 * The module on its own (a fake fetch and clock), then POST /chat through the real app.
 */

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElaineGateway, elaineBody, validTriggerUrl, ACTIVE_TTL_MS, IDEMPOTENCY_MS } from '../server/elaine-gateway.js'
import { loadOffice, removeOffice, type Office } from './helpers'

const URL_OK = 'https://api.anthropic.com/v1/claude_code/routines/trig_abc123/fire'
const TOKEN = 'sekret-token-value'

function okFetch() {
  return vi.fn(async () => new Response(JSON.stringify({ claude_code_session_url: 'https://claude.ai/code/session_x' }), { status: 200 }))
}

describe('elaine-gateway.js: parsing and the URL allowlist', () => {
  it('elaineBody: plain lines and @elaine go; slash commands, empty lines and a bare @elaine do not', () => {
    expect(elaineBody('cek jadwal besok')).toBe('cek jadwal besok')
    expect(elaineBody('@Elaine: cek jadwal')).toBe('cek jadwal')
    expect(elaineBody('@elaine')).toBeNull()
    expect(elaineBody('/status')).toBeNull()
    expect(elaineBody('   ')).toBeNull()
    expect(elaineBody(5 as unknown as string)).toBeNull()
  })

  it('validTriggerUrl: only the routines fire path on api.anthropic.com over https', () => {
    expect(validTriggerUrl(URL_OK)).toBe(URL_OK)
    for (const bad of [
      'http://api.anthropic.com/v1/claude_code/routines/t/fire',
      'https://evil.example/v1/claude_code/routines/t/fire',
      'https://api.anthropic.com.evil.example/v1/claude_code/routines/t/fire',
      'https://u:p@api.anthropic.com/v1/claude_code/routines/t/fire',
      'https://api.anthropic.com:8443/v1/claude_code/routines/t/fire',
      'https://api.anthropic.com/v1/claude_code/routines/t/fire?x=1',
      'https://api.anthropic.com/v1/messages',
      '', undefined, 3,
    ]) expect(validTriggerUrl(bad as string), String(bad)).toBeNull()
  })
})

describe('elaine-gateway.js: forward', () => {
  it('is off without a valid URL or token', async () => {
    expect(createElaineGateway({}).enabled).toBe(false)
    expect(createElaineGateway({ url: 'https://evil.example/x', token: TOKEN }).enabled).toBe(false)
    expect(createElaineGateway({ url: URL_OK, token: '' }).enabled).toBe(false)
    expect((await createElaineGateway({}).forward({ sender: 'Boss', text: 'hi' })).status).toBe('disabled')
  })

  it('posts once with the bearer token and no redirect, and returns the session url', async () => {
    const fetchImpl = okFetch()
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl })
    const r = await g.forward({ sender: 'Boss', text: 'halo', messageId: 7 })
    expect(r.status).toBe('forwarded')
    expect((r as { sessionUrl: string }).sessionUrl).toBe('https://claude.ai/code/session_x')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(URL_OK)
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
    expect(init.redirect).toBe('error')
    expect(JSON.parse(init.body as string).text).toContain('halo')
  })

  it('the same sender and text is sent once inside the window, again after it', async () => {
    let t = 1_000_000
    const fetchImpl = okFetch()
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl, now: () => t, maxConcurrent: 99 })
    expect((await g.forward({ sender: 'Boss', text: 'ya' })).status).toBe('forwarded')
    expect((await g.forward({ sender: 'Boss', text: 'ya' })).status).toBe('duplicate')
    expect((await g.forward({ sender: 'Other', text: 'ya' })).status).toBe('forwarded')
    t += IDEMPOTENCY_MS + 1
    expect((await g.forward({ sender: 'Boss', text: 'ya' })).status).toBe('forwarded')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('two racing identical lines make one session', async () => {
    const fetchImpl = okFetch()
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl })
    const [a, b] = await Promise.all([g.forward({ sender: 'Boss', text: 'sama' }), g.forward({ sender: 'Boss', text: 'sama' })])
    expect([a.status, b.status].sort()).toEqual(['duplicate', 'forwarded'])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('caps running sessions; an answer frees one; a stale one frees itself', async () => {
    let t = 1_000_000
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: okFetch(), now: () => t, maxConcurrent: 2, ratePerMin: 99 })
    expect((await g.forward({ sender: 'B', text: 'a' })).status).toBe('forwarded')
    expect((await g.forward({ sender: 'B', text: 'b' })).status).toBe('forwarded')
    expect((await g.forward({ sender: 'B', text: 'c' })).status).toBe('busy')
    g.noteReply()
    expect((await g.forward({ sender: 'B', text: 'c' })).status).toBe('forwarded')
    t += ACTIVE_TTL_MS + 1
    expect(g.usage().running).toBe(0)
  })

  it('caps sessions per day and per minute', async () => {
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: okFetch(), maxConcurrent: 99, maxPerDay: 3, ratePerMin: 2 })
    expect((await g.forward({ sender: 'B', text: '1' })).status).toBe('forwarded')
    expect((await g.forward({ sender: 'B', text: '2' })).status).toBe('forwarded')
    expect((await g.forward({ sender: 'B', text: '3' })).status).toBe('rate-limit')
    const d = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: okFetch(), maxConcurrent: 99, maxPerDay: 1 })
    expect((await d.forward({ sender: 'B', text: '1' })).status).toBe('forwarded')
    expect((await d.forward({ sender: 'B', text: '2' })).status).toBe('daily-limit')
  })

  it('a failed call says why without the token or the text, and frees the slot and the key', async () => {
    const fail = vi.fn(async () => new Response('nope', { status: 500 }))
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: fail })
    const r = await g.forward({ sender: 'B', text: 'rahasia pesan' })
    expect(r).toMatchObject({ status: 'failed', reason: 'HTTP 500' })
    expect(JSON.stringify(r)).not.toContain(TOKEN)
    expect(JSON.stringify(r)).not.toContain('rahasia')
    expect(g.usage().running).toBe(0)
    const boom = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: vi.fn(async () => { throw new Error(`leak ${TOKEN}`) }) })
    const r2 = await boom.forward({ sender: 'B', text: 'x' })
    expect(r2).toMatchObject({ status: 'failed', reason: 'network error' })
    expect(JSON.stringify(r2)).not.toContain(TOKEN)
    // retry of the same line works after a failure
    expect((await boom.forward({ sender: 'B', text: 'x' })).status).toBe('failed')
  })

  it('refuses a line over 2000 characters', async () => {
    const g = createElaineGateway({ url: URL_OK, token: TOKEN, fetchImpl: okFetch() })
    expect((await g.forward({ sender: 'B', text: 'x'.repeat(2001) })).status).toBe('too-long')
  })
})

describe('POST /chat forwards to Elaine', () => {
  let office: Office | undefined
  let dir: string | undefined
  afterEach(() => { removeOffice(office); office = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; vi.unstubAllGlobals() })

  async function boot(env: Record<string, string> = {}, fetchImpl = okFetch(), mode = 0o600) {
    dir = mkdtempSync(join(tmpdir(), 'elaine-test-'))
    const file = join(dir, 'trigger-token')
    writeFileSync(file, `${TOKEN}\n`)
    chmodSync(file, mode)
    vi.stubGlobal('fetch', fetchImpl)
    office = await loadOffice({ env: { AGENT_OFFICE_ELAINE: '1', AGENT_OFFICE_ELAINE_URL: URL_OK, AGENT_OFFICE_ELAINE_TOKEN_FILE: file, ...env } })
    return fetchImpl
  }
  const lines = (o: Office) => request(o.server.app).get('/chat').set('Authorization', `Bearer ${o.server.AUTH_TOKEN}`).then(r => (r.body.messages ?? r.body) as Array<{ text: string; sender: string }>)
  const flush = () => new Promise(r => setTimeout(r, 30))

  it('a signed-in plain line is stored, forwarded once, and the chat says so', async () => {
    const f = await boot()
    const o = office!
    const post = () => request(o.server.app).post('/chat').set('Authorization', `Bearer ${o.server.UI_TOKEN}`).send({ sender: 'Boss', text: 'tolong cek jadwal' })
    expect((await post()).status).toBe(200)
    await flush()
    expect(f).toHaveBeenCalledTimes(1)
    const texts = (await lines(o)).map(m => m.text)
    expect(texts).toContain('tolong cek jadwal')
    expect(texts.some(x => x.startsWith('📤'))).toBe(true)
    // the same line again: stored, not forwarded again, chat says so
    await post(); await flush()
    expect(f).toHaveBeenCalledTimes(1)
    expect((await lines(o)).some(m => m.text.startsWith('♻️'))).toBe(true)
  })

  it('a failed forward leaves the line and says so', async () => {
    await boot({}, vi.fn(async () => new Response('x', { status: 502 })) as never)
    const o = office!
    await request(o.server.app).post('/chat').set('Authorization', `Bearer ${o.server.UI_TOKEN}`).send({ sender: 'Boss', text: 'halo' })
    await flush()
    const all = await lines(o)
    expect(all.some(m => m.text === 'halo')).toBe(true)
    expect(all.some(m => m.text.startsWith('⚠️') && m.text.includes('502'))).toBe(true)
    expect(JSON.stringify(all)).not.toContain(TOKEN)
  })

  it('a caller without the office page tokens is not forwarded', async () => {
    const f = await boot()
    const o = office!
    await request(o.server.app).post('/chat').send({ sender: 'Boss', text: 'tanpa token' })
    await flush()
    expect(f).not.toHaveBeenCalled()
    expect((await lines(o)).some(m => m.text.startsWith('🔒'))).toBe(true)
  })

  it('through the proxy it needs X-Office-Login from a loopback peer and the UI token', async () => {
    const HOST = 'office.test.example'
    const f = await boot({ AGENT_OFFICE_ALLOWED_HOSTS: HOST, AGENT_OFFICE_LOGIN_HEADER: '1' })
    const o = office!
    const proxied = () => request(o.server.app).post('/chat').set('Host', HOST).set('X-Forwarded-For', '203.0.113.7').set('X-Forwarded-Proto', 'https').set('Authorization', `Bearer ${o.server.UI_TOKEN}`)
    await proxied().send({ sender: 'Boss', text: 'tanpa header' }); await flush()
    expect(f).not.toHaveBeenCalled()
    await proxied().set('X-Office-Login', 'ok').send({ sender: 'Boss', text: 'dengan header' }); await flush()
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('slash commands and @session prompts are never forwarded', async () => {
    const f = await boot()
    const o = office!
    await request(o.server.app).post('/chat').set('Authorization', `Bearer ${o.server.UI_TOKEN}`).send({ sender: 'Boss', text: '/status' })
    await flush()
    expect(f).not.toHaveBeenCalled()
  })

  it('off by default: nothing is forwarded', async () => {
    const f = await boot({ AGENT_OFFICE_ELAINE: '0' })
    const o = office!
    await request(o.server.app).post('/chat').set('Authorization', `Bearer ${o.server.UI_TOKEN}`).send({ sender: 'Boss', text: 'halo' })
    await flush()
    expect(f).not.toHaveBeenCalled()
  })

  it('a token file readable by others turns the gateway off', async () => {
    const f = await boot({}, okFetch(), 0o644)
    const o = office!
    await request(o.server.app).post('/chat').set('Authorization', `Bearer ${o.server.UI_TOKEN}`).send({ sender: 'Boss', text: 'halo' })
    await flush()
    expect(f).not.toHaveBeenCalled()
  })

  it('Elaine answering through /chat/reply with no recipient lands in the general chat and frees a slot', async () => {
    await boot()
    const o = office!
    const r = await request(o.server.app).post('/chat/reply').set('Authorization', `Bearer ${o.server.AUTH_TOKEN}`).send({ sender: 'Elaine', text: 'Sudah beres.' })
    expect(r.status).toBe(200)
    expect(r.body.recipient).toBeNull()
    const msg = (await lines(o)).find(m => m.text === 'Sudah beres.') as { recipient?: string | null } | undefined
    expect(msg).toBeTruthy()
    expect(msg!.recipient ?? null).toBeNull()
  })
})

describe('only a final answer frees a running slot', () => {
  it('a progress note leaves the count, final: true frees one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'elaine-final-'))
    const tok = join(dir, 't'); writeFileSync(tok, TOKEN); chmodSync(tok, 0o600)
    vi.stubGlobal('fetch', okFetch())
    const office = await loadOffice({ env: { AGENT_OFFICE_ELAINE: '1', AGENT_OFFICE_ELAINE_URL: URL_OK, AGENT_OFFICE_ELAINE_TOKEN_FILE: tok } })
    try {
      const auth = { Authorization: `Bearer ${office.server.AUTH_TOKEN}`, Authorization2: '' }
      const ui = { Authorization: `Bearer ${office.server.UI_TOKEN}` }
      await request(office.server.app).post('/chat').set(ui).send({ sender: 'Boss', text: 'satu' })
      await new Promise(r => setTimeout(r, 30))
      const lines = async () => ((await request(office.server.app).get('/chat').set('Authorization', auth.Authorization)).body.messages ?? []) as Array<{ text: string }>
      expect((await lines()).some(m => m.text.includes('1/2 running'))).toBe(true)
      await request(office.server.app).post('/chat/reply').set('Authorization', auth.Authorization).send({ sender: 'Elaine', text: 'sedang jalan' })
      await request(office.server.app).post('/chat').set(ui).send({ sender: 'Boss', text: 'dua' })
      await request(office.server.app).post('/chat').set(ui).send({ sender: 'Boss', text: 'tiga' })
      await new Promise(r => setTimeout(r, 30))
      expect((await lines()).some(m => m.text.includes('2 sessions are already running'))).toBe(true)
      await request(office.server.app).post('/chat/reply').set('Authorization', auth.Authorization).send({ sender: 'Elaine', text: 'beres', final: true })
      await request(office.server.app).post('/chat').set(ui).send({ sender: 'Boss', text: 'empat' })
      await new Promise(r => setTimeout(r, 30))
      expect((await lines()).filter(m => m.text.startsWith('📤')).length).toBe(3)
    } finally { removeOffice(office); rmSync(dir, { recursive: true, force: true }); vi.unstubAllGlobals() }
  })
})
