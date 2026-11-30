/** approvals.test.ts - approval cards: the store, then the routes (single use, expiry, hash, who may click). */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApprovalStore, actionHash, CARD_TTL_MS, MAX_PENDING } from '../server/approvals.js'
import { loadOffice, removeOffice, type Office } from './helpers'

const CARD = { kind: 'deploy', action: 'Deploy Claude-Office ke VPS', summary: 'Deploy kantor', impact: 'Kantor restart 5 detik' }

describe('approvals.js store', () => {
  it('a card has a random id, the action hash and a 24 h expiry', () => {
    const t = 1_000_000
    const s = createApprovalStore({ now: () => t })
    const a = s.create(CARD), b = s.create(CARD)
    if (!a.ok || !b.ok) throw new Error('create')
    expect(a.card.id).toMatch(/^[0-9a-f]{32}$/)
    expect(a.card.id).not.toBe(b.card.id)
    expect(a.card.actionHash).toBe(actionHash(CARD.action))
    expect(a.card.expiresAt - a.card.createdAt).toBe(CARD_TTL_MS)
  })

  it('refuses a bad kind, a missing or over-long field, and too many pending cards', () => {
    const s = createApprovalStore()
    expect(s.create({ ...CARD, kind: 'rm-rf' })).toMatchObject({ ok: false, reason: 'bad-kind' })
    expect(s.create({ ...CARD, action: '' })).toMatchObject({ ok: false, reason: 'bad-action' })
    expect(s.create({ ...CARD, action: 'x'.repeat(1001) })).toMatchObject({ ok: false, reason: 'bad-action' })
    expect(s.create({ ...CARD, summary: 5 as unknown as string })).toMatchObject({ ok: false, reason: 'bad-summary' })
    expect(s.create({ ...CARD, impact: '' })).toMatchObject({ ok: false, reason: 'bad-impact' })
    for (let i = 0; i < MAX_PENDING; i++) expect(s.create(CARD).ok).toBe(true)
    expect(s.create(CARD)).toMatchObject({ ok: false, reason: 'full' })
  })

  it('decides once: a second click, any decision, is refused', () => {
    const s = createApprovalStore()
    const c = s.create(CARD); if (!c.ok) throw new Error()
    expect(s.decide(c.card.id, 'approve', c.card.actionHash)).toMatchObject({ ok: true })
    expect(s.decide(c.card.id, 'approve', c.card.actionHash)).toMatchObject({ ok: false, reason: 'used' })
    expect(s.decide(c.card.id, 'deny', c.card.actionHash)).toMatchObject({ ok: false, reason: 'used' })
  })

  it('only the card\'s own hash works; an unknown id, a bad decision and an expired card are refused', () => {
    let t = 1_000_000
    const s = createApprovalStore({ now: () => t })
    const c = s.create(CARD); if (!c.ok) throw new Error()
    expect(s.decide(c.card.id, 'approve', actionHash('Deploy something else'))).toMatchObject({ ok: false, reason: 'bad-hash' })
    expect(s.decide(c.card.id, 'approve', undefined)).toMatchObject({ ok: false, reason: 'bad-hash' })
    expect(s.decide('nope', 'approve', c.card.actionHash)).toMatchObject({ ok: false, reason: 'unknown' })
    expect(s.decide(c.card.id, 'maybe', c.card.actionHash)).toMatchObject({ ok: false, reason: 'bad-decision' })
    t += CARD_TTL_MS
    expect(s.decide(c.card.id, 'approve', c.card.actionHash)).toMatchObject({ ok: false, reason: 'expired' })
  })

  it('reopen puts an approved card back once, never an expired or denied one', () => {
    const s = createApprovalStore()
    const c = s.create(CARD); if (!c.ok) throw new Error()
    s.decide(c.card.id, 'approve', c.card.actionHash)
    expect(s.reopen(c.card.id)).toBe(true)
    s.decide(c.card.id, 'deny', c.card.actionHash)
    expect(s.reopen(c.card.id)).toBe(false)
  })

  it('survives a restart through its 0600 file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'appr-'))
    try {
      const file = join(dir, 'approvals.json')
      const c = createApprovalStore({ file }).create(CARD); if (!c.ok) throw new Error()
      expect(createApprovalStore({ file }).get(c.card.id)?.status).toBe('pending')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('approval routes', () => {
  let office: Office | undefined
  let dir: string | undefined
  afterEach(() => { removeOffice(office); office = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; vi.unstubAllGlobals() })

  async function boot(env: Record<string, string> = {}, fetchImpl?: ReturnType<typeof vi.fn>) {
    dir = mkdtempSync(join(tmpdir(), 'appr-route-'))
    const file = join(dir, 'tok')
    writeFileSync(file, 'trigger-token-value\n'); chmodSync(file, 0o600)
    const f = fetchImpl ?? vi.fn(async () => new Response(JSON.stringify({ claude_code_session_url: 'https://claude.ai/code/s' }), { status: 200 }))
    vi.stubGlobal('fetch', f)
    office = await loadOffice({ env: { AGENT_OFFICE_ELAINE: '1', AGENT_OFFICE_ELAINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', AGENT_OFFICE_ELAINE_TOKEN_FILE: file, ...env } })
    return f
  }
  const office_ = () => office!.server
  const make = (body: object = CARD) => request(office_().app).post('/approval').set('Authorization', `Bearer ${office_().AUTH_TOKEN}`).send(body)
  const click = (id: string, body: object) => request(office_().app).post(`/approval/${id}`).set('Authorization', `Bearer ${office_().UI_TOKEN}`).send(body)

  it('making a card needs the office token; the UI token or nothing is refused', async () => {
    await boot()
    expect((await request(office_().app).post('/approval').send(CARD)).status).toBe(401)
    expect((await request(office_().app).post('/approval').set('Authorization', `Bearer ${office_().UI_TOKEN}`).send(CARD)).status).toBe(401)
    expect((await make()).status).toBe(200)
  })

  it('approve starts one follow-up with the card\'s own text; the same click again is 409 and starts nothing', async () => {
    const f = await boot()
    const { body } = await make()
    const list = await request(office_().app).get('/approvals').set('Authorization', `Bearer ${office_().UI_TOKEN}`)
    const card = list.body.cards[0]
    const ok = await click(body.id, { decision: 'approve', actionHash: card.actionHash })
    expect(ok.status).toBe(200)
    expect(f).toHaveBeenCalledTimes(1)
    const sent = JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body).text as string
    expect(sent).toContain('disetujui: kerjakan persis')
    expect(sent).toContain(CARD.action)
    const again = await click(body.id, { decision: 'approve', actionHash: card.actionHash })
    expect(again.status).toBe(409)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('the office token cannot approve, even on this machine', async () => {
    const f = await boot()
    const { body } = await make()
    const r = await request(office_().app).post(`/approval/${body.id}`).set('Authorization', `Bearer ${office_().AUTH_TOKEN}`).send({ decision: 'approve', actionHash: actionHash(CARD.action) })
    expect(r.status).toBe(401)
    expect(f).not.toHaveBeenCalled()
  })

  it('a wrong hash, a missing hash and an unknown id start nothing', async () => {
    const f = await boot()
    const { body } = await make()
    expect((await click(body.id, { decision: 'approve', actionHash: actionHash('Deploy yang lain') })).status).toBe(400)
    expect((await click(body.id, { decision: 'approve' })).status).toBe(400)
    expect((await click('0'.repeat(32), { decision: 'approve', actionHash: actionHash(CARD.action) })).status).toBe(404)
    expect(f).not.toHaveBeenCalled()
  })

  it('deny starts nothing and uses the card up', async () => {
    const f = await boot()
    const { body } = await make()
    expect((await click(body.id, { decision: 'deny', actionHash: actionHash(CARD.action) })).status).toBe(200)
    expect((await click(body.id, { decision: 'approve', actionHash: actionHash(CARD.action) })).status).toBe(409)
    expect(f).not.toHaveBeenCalled()
  })

  it('a click without the UI token, or with only the office token through the proxy, is refused', async () => {
    const HOST = 'office.test.example'
    const f = await boot({ AGENT_OFFICE_ALLOWED_HOSTS: HOST, AGENT_OFFICE_LOGIN_HEADER: '1' })
    const { body } = await make()
    const h = actionHash(CARD.action)
    expect((await request(office_().app).post(`/approval/${body.id}`).send({ decision: 'approve', actionHash: h })).status).toBe(401)
    const proxied = () => request(office_().app).post(`/approval/${body.id}`).set('Host', HOST).set('X-Forwarded-For', '203.0.113.7').set('X-Forwarded-Proto', 'https')
    // the office token (hooks, scripts, Elaine herself) can never approve
    expect((await proxied().set('Authorization', `Bearer ${office_().AUTH_TOKEN}`).set('X-Office-Login', 'ok').send({ decision: 'approve', actionHash: h })).status).toBe(401)
    // the UI token without nginx's login header: refused
    expect((await proxied().set('Authorization', `Bearer ${office_().UI_TOKEN}`).send({ decision: 'approve', actionHash: h })).status).toBe(401)
    expect(f).not.toHaveBeenCalled()
    // the UI token with the login header from a loopback peer: allowed
    expect((await proxied().set('Authorization', `Bearer ${office_().UI_TOKEN}`).set('X-Office-Login', 'ok').send({ decision: 'approve', actionHash: h })).status).toBe(200)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('when the follow-up cannot start the card goes back to pending and says so', async () => {
    await boot({}, vi.fn(async () => new Response('x', { status: 500 })))
    const { body } = await make()
    const r = await click(body.id, { decision: 'approve', actionHash: actionHash(CARD.action) })
    expect(r.status).toBe(503)
    const list = await request(office_().app).get('/approvals').set('Authorization', `Bearer ${office_().UI_TOKEN}`)
    expect(list.body.cards[0].status).toBe('pending')
  })

  it('attach-repo: only a repo that needs a card, and the action is built by the server', async () => {
    await boot()
    expect((await make({ kind: 'attach-repo', repo: 'claude-workspace', summary: 's', impact: 'i' })).status).toBe(400)
    expect((await make({ kind: 'attach-repo', repo: 'someone/Taxation', summary: 's', impact: 'i' })).status).toBe(400)
    const ok = await make({ kind: 'attach-repo', repo: 'ItsMiracless/Private-Vault', action: 'something else', summary: 'Tempel Private-Vault', impact: 'Sesi bisa membaca vault' })
    expect(ok.status).toBe(200)
    const list = await request(office_().app).get('/approvals').set('Authorization', `Bearer ${office_().UI_TOKEN}`)
    expect(list.body.cards[0].action).toBe('add_repo Private-Vault')
  })

  it('a card is not readable without a token', async () => {
    await boot()
    await make()
    expect((await request(office_().app).get('/approvals')).status).toBe(401)
  })
})

describe('the Elaine-only credential', () => {
  let office: Office | undefined
  let dir: string | undefined
  afterEach(() => { removeOffice(office); office = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; vi.unstubAllGlobals() })
  const SCOPED = 'e'.repeat(48)

  async function boot(env: Record<string, string> = {}) {
    dir = mkdtempSync(join(tmpdir(), 'appr-scope-'))
    const tok = join(dir, 'reply'); writeFileSync(tok, SCOPED); chmodSync(tok, 0o600)
    const trig = join(dir, 'trig'); writeFileSync(trig, 'trigger-token-value'); chmodSync(trig, 0o600)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    office = await loadOffice({ env: { AGENT_OFFICE_ELAINE_REPLY_TOKEN_FILE: tok, AGENT_OFFICE_ELAINE: '1', AGENT_OFFICE_ELAINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/t/fire', AGENT_OFFICE_ELAINE_TOKEN_FILE: trig, ...env } })
    return office.server
  }
  const bearer = { Authorization: `Bearer ${SCOPED}` }

  it('works on POST /chat/reply and POST /approval, and on nothing else', async () => {
    const s = await boot()
    expect((await request(s.app).post('/approval').set(bearer).send(CARD)).status).toBe(200)
    expect((await request(s.app).post('/chat/reply').set(bearer).send({ sender: 'Elaine', text: 'halo' })).status).toBe(200)
    for (const [method, path] of [['post', '/event'], ['post', '/hook/claude'], ['post', '/chat/video-mode'], ['post', '/chat/inbox/read'], ['post', '/permission/x'], ['post', '/settings'], ['get', '/approvals']] as const) {
      const r = await (request(s.app) as unknown as Record<string, (p: string) => request.Test>)[method](path).set(bearer).send({})
      expect(r.status, `${method} ${path}`).toBe(401)
    }
  })

  it('through the proxy name too, and a wrong value of the same length is refused', async () => {
    const HOST = 'office.test.example'
    const s = await boot({ AGENT_OFFICE_ALLOWED_HOSTS: HOST })
    const prox = (auth: string) => request(s.app).post('/approval').set('Host', HOST).set('X-Forwarded-For', '203.0.113.7').set('X-Forwarded-Proto', 'https').set('Authorization', auth).send(CARD)
    expect((await prox(`Bearer ${SCOPED}`)).status).toBe(200)
    expect((await prox(`Bearer ${'f'.repeat(48)}`)).status).toBe(401)
    const proxEvent = request(s.app).post('/event').set('Host', HOST).set('X-Forwarded-For', '203.0.113.7').set('Authorization', `Bearer ${SCOPED}`).send({})
    expect((await proxEvent).status).toBe(401)
  })

  it('speaks as Elaine to the general chat whatever it sends', async () => {
    const s = await boot()
    const r = await request(s.app).post('/chat/reply').set(bearer).send({ sender: 'Debugger', recipient: 'Someone', text: 'penyamaran' })
    expect(r.status).toBe(200)
    expect(r.body.recipient).toBeNull()
    const rows = await request(s.app).get('/chat').set('Authorization', `Bearer ${s.AUTH_TOKEN}`)
    const row = ((rows.body.messages ?? rows.body) as Array<{ text: string; sender: string }>).find(m => m.text === 'penyamaran')
    expect(row?.sender).toBe('Elaine')
  })

  it('a reply file readable by others is ignored', async () => {
    dir = mkdtempSync(join(tmpdir(), 'appr-scope-'))
    const tok = join(dir, 'reply'); writeFileSync(tok, SCOPED); chmodSync(tok, 0o644)
    office = await loadOffice({ env: { AGENT_OFFICE_ELAINE_REPLY_TOKEN_FILE: tok } })
    expect((await request(office.server.app).post('/approval').set(bearer).send(CARD)).status).toBe(401)
  })
})

describe('card text', () => {
  it('control, zero-width and bidi characters are refused in the action, summary and impact', () => {
    const s = createApprovalStore()
    for (const bad of ['a\u202eb', 'a\u200bb', 'a\u0007b', 'a\u0085b', 'a\ufeffb', 'a\u00adb', 'a\u2028b', 'a\u2029b', 'a\u2060b', 'a\u2064b', 'a\u3164b', 'a\u180eb', 'a\u061cb', 'a\u{115f}b', 'a\u{1160}b', 'a\u{ffa0}b', 'a\u{34f}b', 'a\u{17b4}b', 'a\u{17b5}b', 'a\u{e0041}b', 'a\u{2065}b', 'a\u{206a}b']) {
      for (const field of ['action', 'summary', 'impact']) expect(s.create({ ...CARD, [field]: bad }).ok, `${field} ${JSON.stringify(bad)}`).toBe(false)
    }
    expect(s.create({ ...CARD, action: 'baris satu\nbaris dua\tTab' }).ok).toBe(true)
  })
})
