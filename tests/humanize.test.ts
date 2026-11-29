/**
 * humanize.test.ts - what the owner reads in the chat, the bubbles and the
 * inspector card is plain Indonesian: no command, path, id, tool name or tag.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { bashKind, activityKind, topicOf, verdictOf, isMachinePrompt, promptAgentId, TECH_TEXT } from '../shared/activity.js'
import { applyLanguage } from '../src/i18n'
import { workLine, taskLine, historyLine, reportNote, failedRunLine, handbackLine } from '../src/humanize'

beforeAll(() => applyLanguage('id'))
afterAll(() => applyLanguage('en'))

/** Tool calls as the hook reports them (hooks/agent-tracker.py), anonymised */
const CALLS: Array<{ tool?: string; status: string; failed?: boolean }> = [
  { tool: 'Bash', status: 'running: ls /tmp/claude-0/pwa-icons/ 2>&1; cd /home/user/Claude-Offic' },
  { tool: 'Bash', status: 'running: cd /home/user/app && npx vitest run tests/pwa.test.ts' },
  { tool: 'Bash', status: 'running: sha=9cbfb4b1e2; git push -u origin HEAD:deploy/x' },
  { tool: 'Bash', status: 'running: npm run build 2>&1 | tail -5' },
  { tool: 'Bash', status: 'running: npm ci --no-audit' },
  { tool: 'Bash', status: 'running: curl -sI https://example.com' },
  { tool: 'Bash', status: 'running: ssh root@203.0.113.1 "pm2 restart app"' },
  { tool: 'Bash', status: 'running: git status --short' },
  { tool: 'Bash', status: 'running: grep -rn "foo" src/' },
  { tool: 'Bash', status: 'running: cat src/App.tsx | head' },
  { tool: 'Bash', status: 'running: python3 scripts/x.py' },
  { tool: 'Bash', status: 'failed: Bash — exit 1', failed: true },
  { tool: 'Read', status: 'reading App.tsx' },
  { tool: 'Edit', status: 'editing officeReducer.ts' },
  { tool: 'Write', status: 'writing humanize.ts' },
  { tool: 'Grep', status: "searching for 'running: '" },
  { tool: 'Glob', status: 'finding files: src/**/*.tsx' },
  { tool: 'WebFetch', status: 'using WebFetch' },
  { tool: 'WebSearch', status: 'using WebSearch' },
  { tool: 'Agent', status: 'using Agent' },
  { tool: 'Skill', status: 'using /audit-kode' },
  { tool: 'SendMessage', status: 'using SendMessage' },
  { tool: 'SubagentHandback', status: 'using SubagentHandback' },
  { tool: 'TodoWrite', status: 'using TodoWrite' },
  { tool: 'mcp__github__create_pull_request', status: 'using mcp__github__create_pull_request' },
  { tool: 'mcp__playwright__browser_take_screenshot', status: 'using mcp__playwright__browser_take_screenshot' },
  { tool: 'ToolSearch', status: 'using ToolSearch' },
  { status: 'running: npm test' },
  { status: 'using SomethingNew' },
]

describe('no programming language reaches the screen', () => {
  it('TECH_TEXT itself catches the raw lines', () => {
    for (const c of CALLS.filter(c => c.tool === 'Bash')) expect(TECH_TEXT.test(c.status), c.status).toBe(true)
    expect(TECH_TEXT.test('<agent-message from="aecff43ffb1ad6c89">')).toBe(true)
    expect(TECH_TEXT.test('Sasha selesai mereview PR #9')).toBe(false)
  })

  it.each(CALLS.map(c => [c.status, c]))('%s', (_s, c) => {
    for (const task of [undefined, 'Linglong: PWA ikon `public/icons` di agent-a2e43c27e306083dd']) {
      const line = workLine(c, task)
      expect(line).toMatch(/^sedang |^ada kendala /)
      expect(TECH_TEXT.test(line), line).toBe(false)
    }
  })

  it('history rows of every kind', () => {
    for (const c of CALLS) {
      const line = historyLine({ at: 0, kind: c.failed ? 'failed' : 'tool', tool: c.tool, text: c.status })
      expect(TECH_TEXT.test(line), line).toBe(false)
    }
    expect(historyLine({ at: 0, kind: 'completed', text: 'done' })).toBe('selesai')
    expect(historyLine({ at: 0, kind: 'tool', tool: 'Agent', text: 'spawned Sasha: review PR #9' })).toBe('memberi tugas ke Sasha')
    expect(TECH_TEXT.test(historyLine({ at: 0, kind: 'message', text: '<agent-message from="x">' }))).toBe(false)
  })
})

describe('the words for each kind of work', () => {
  it('commands by what they do', () => {
    expect(bashKind('cd /x && npx vitest run')).toBe('test')
    expect(bashKind('git push origin HEAD')).toBe('push')
    expect(bashKind('npm run build')).toBe('build')
    expect(bashKind('npm ci')).toBe('install')
    expect(bashKind('ssh root@host pm2 restart app')).toBe('deploy')
    expect(bashKind('ls -la')).toBe('list')
    expect(bashKind('cat a.txt')).toBe('read')
    expect(bashKind('grep -rn x .')).toBe('search')
    expect(bashKind('curl -s https://x')).toBe('web')
    expect(bashKind('whoami')).toBe('other')
  })

  it('tools, also from an older hook that sends only the status', () => {
    expect(activityKind(undefined, 'running: npm test')).toBe('test')
    expect(activityKind(undefined, 'reading a.ts')).toBe('read')
    expect(activityKind('mcp__github__create_pull_request', '')).toBe('github')
    expect(activityKind('Nope', 'using Nope')).toBe('work')
  })

  it('the owner\'s examples', () => {
    expect(workLine({ tool: 'Bash', status: 'running: npx vitest run' })).toBe('sedang menjalankan tes')
    expect(workLine({ tool: 'Read', status: 'reading a.ts' })).toBe('sedang membaca file')
    expect(workLine({ tool: 'Edit', status: 'editing a.ts' })).toBe('sedang mengubah kode')
    expect(workLine({ tool: 'Bash', status: 'running: git push' })).toBe('sedang mengirim perubahan ke GitHub')
    expect(workLine({ tool: 'Bash', status: 'running: ssh root@x deploy.sh' })).toBe('sedang mengirim pembaruan ke server')
  })
})

describe('context: whose work, for what, handed to whom', () => {
  it('a tool line names the task', () => {
    expect(workLine({ tool: 'Bash', status: 'running: npm test' }, 'Linglong: pekerjaan PWA', 'Linglong')).toBe('sedang menjalankan tes untuk pekerjaan PWA')
  })

  it('the task as a sentence', () => {
    expect(taskLine('Sasha: review PR #9 milik Adel (denah & cahaya kantor)', 'Sasha')).toBe('mereview PR #9 milik Adel (denah & cahaya kantor)')
    expect(taskLine('cek SSL ainmanagement.id')).toBe('mengecek SSL ainmanagement.id')
    expect(taskLine('Theo: petakan tools untuk Linglong', 'Theo')).toBe('memetakan tools untuk Linglong')
    expect(taskLine('Picking up where they left off')).toBe('')
    expect(taskLine(undefined)).toBe('')
  })

  it('the hand-back to Elaine, with the verdict and whom it goes back to', () => {
    const roster = ['Elaine', 'Adel', 'Sasha', 'Linglong']
    expect(handbackLine({ task: 'Sasha: review PR #9', result: 'Putusan: KEMBALIKAN ke Adel — 2 temuan', self: 'Sasha', to: 'Elaine', roster }))
      .toBe('menyerahkan hasil review PR #9 ke Elaine — putusan: dikembalikan ke Adel')
    expect(handbackLine({ task: 'review PR #9 milik Adel', result: 'LOLOS', self: 'Sasha', to: 'Elaine', roster }))
      .toBe('menyerahkan hasil review PR #9 milik Adel ke Elaine — putusan: lolos')
    expect(handbackLine({ result: 'done', self: 'Sasha', to: 'Elaine', roster })).toBe('selesai dan melapor ke Elaine')
  })

  it("a task with nothing left in words says the member's usual work instead", () => {
    expect(topicOf('jalankan npm test untuk PWA', 'Linglong', 'perbaikan kode')).toBe('perbaikan kode')
    expect(topicOf('', 'Linglong', 'perbaikan kode')).toBe('')
    expect(taskLine('Sasha: cek `src/` dan `tests/`', 'Sasha')).toBe('mereview PR')
    expect(taskLine('Linglong: npm test', 'Linglong')).toBe('mengerjakan perbaikan kode')
    expect(workLine({ tool: 'Read', status: 'reading .env' }, 'Adel: edit `x.css`', 'Adel')).toBe('sedang membaca file untuk desain tampilan')
    expect(taskLine('Explorer: cek `src/`', 'Explorer')).toBe('')
  })

  it('a command is a whole word: a name that starts like one stays', () => {
    expect(topicOf('push ke GitHub')).toBe('push ke GitHub')
    expect(topicOf('migrasi repo ke GitLab')).toBe('migrasi repo ke GitLab')
    expect(topicOf('rapikan Dockerfile')).toBe('rapikan Dockerfile')
    expect(topicOf('kirim email lewat Nodemailer')).toBe('kirim email lewat Nodemailer')
    expect(topicOf('rotasi token ghp_x untuk CI')).toBe('rotasi token ghp_x untuk CI')
    // sudo is a word of a sentence here, not a command with arguments
    expect(topicOf('cek apakah sudo diperlukan')).toBe('cek apakah sudo diperlukan')
    expect(topicOf('jalankan sudo apt update di VPS')).toBe('')
  })

  it('topicOf drops the name, code and ids', () => {
    expect(topicOf('Dion: deploy `deploy/x` sha 9cbfb4b1e2 ke server', 'Dion')).toBe('deploy ke server')
    // Sasha's sweep: an IP and the empty brackets it leaves, a dotfile, a command, a broken sentence
    expect(topicOf('Dion: deploy hotfix ainmanagement.id ke VPS 203.0.113.5 (`pm2 restart`)', 'Dion')).toBe('deploy hotfix ainmanagement.id ke VPS')
    expect(topicOf('cek variabel di .env.local')).toBe('cek variabel')
    // A command with what follows it, up to a little word; a verb left without its object is a broken sentence
    expect(topicOf('jalankan npm test untuk PWA')).toBe('')
    expect(topicOf('git push -u origin main ke GitHub')).toBe('')
    expect(topicOf('cek .gitignore dan .env')).toBe('')
    expect(topicOf('perbaiki src/humanize.ts di /home/user/app')).toBe('')
    expect(topicOf('Linglong: audit IP 10.0.0.12 dan 192.168.1.1:8080 ()', 'Linglong')).toBe('audit IP')
    expect(topicOf('Explore the codebase for `x` in `src/` and `y`')).toBe('')
    expect(topicOf('Polish denah kantor (agent-ac907c2a646caa08d)')).toBe('Polish denah kantor')
    expect(topicOf('Search for the bug in login')).toBe('Search for the bug in login')
    expect(verdictOf('putusan LOLOS')).toBe('pass')
    expect(verdictOf('KEMBALIKAN')).toBe('returned')
    expect(verdictOf('ok')).toBeUndefined()
  })
})

describe('prompts that are not the boss', () => {
  const report = '<agent-message from="aecff43ffb1ad6c89"> [Subagent hand-back] The text below is Sasha\'s report'
  it('are recognised', () => {
    for (const s of [
      report,
      '<system-reminder>\nx\n</system-reminder>',
      '<task-notification>\n<task-id>b1</task-id>\n</task-notification>',
      '[Subagent hand-back] x',
      '<command-name>/x</command-name>',
      '[SYSTEM NOTIFICATION] x',
      '<local-command-stdout></local-command-stdout>',
      // Sasha's sweep: a neutralised envelope, a webhook, a wake-up, a child session's event
      '<\\agent-message from="a7c3e9f1b2d4">neutralized report /home/user/a.ts</agent-message>',
      '<webhook-payload>{"event":"republished","url":"https://claude.ai/artifact/abc123"}</webhook-payload>',
      '<webhook-payload>{"event":"republished"}',
      '<wake reason="external-event"><event source="github" pr="11">x</event></wake>',
      '<child-session-event session="session_01BxMFE8">failed</child-session-event>',
      // ... with whitespace or a zero-width character in front
      '  \n<system-reminder>x</system-reminder>',
      '\u200b<wake reason="x">',
      '\ufeff<child-session-event session="s">failed</child-session-event>',
      // any lower-case tag with attributes or its own closing tag
      '<new-envelope kind="x">body',
      '<new-envelope>body</new-envelope>',
      // a neutralised envelope with no attributes, closed the same way or not at all
      '<\\agent-message>\nlaporan Sasha\n<\\/agent-message>',
      '<\\agent-message>\nlaporan Sasha\n</agent-message>',
      // every invisible character a prompt may start with
      '\u200c<system-reminder>x</system-reminder>',
      '\u200d<task-notification><task-id>b</task-id></task-notification>',
      '\u2060<webhook-payload>{"a":1}</webhook-payload>',
      '\u200b \ufeff<agent-message from="a1">x</agent-message>',
      // upper case, single-quoted and unquoted attributes
      '<System-Reminder>x</System-Reminder>',
      "<agent-message from='a1b2c3'>x</agent-message>",
      '<wake reason=timer>',
      '<child-session-event session=s1 kind="failed">',
      // an outer tag left open around another envelope
      '<system-reminder>\n<agent-message from="a1">laporan</agent-message>',
    ]) expect(isMachinePrompt(s), s).toBe(true)
    expect(promptAgentId(report)).toBe('aecff43ffb1ad6c89')
    expect(promptAgentId('<\\agent-message from="a7c3e9f1b2d4">x</agent-message>')).toBe('a7c3e9f1b2d4')
  })

  it("the boss's own words about those tags stay his", () => {
    for (const s of [
      'Sprite messagenya mohon direvisi',
      '<system-reminder> muncul di chat, kenapa?',
      '<agent-message> itu apa',
      '<wake> itu apa?',
      '<\\agent-message> itu apa',
      '<\\agent-message> muncul lagi di chat, tolong cek',
      '\u200b<system-reminder> muncul…',
      'kenapa ada <agent-message from="x"> di chat',
    ]) expect(isMachinePrompt(s), s).toBe(false)
  })

  it('become a short note with the sender\'s name', () => {
    expect(reportNote(report, ['Sasha', 'Adel'])).toBe('📬 Laporan dari Sasha diterima')
    expect(reportNote('<task-notification><task-id>b1</task-id></task-notification>', [])).toBe('📬 Laporan dari tim diterima')
  })
})

describe('a failed run', () => {
  it('names whose work, not the folder', () => {
    expect(failedRunLine('test', 'Linglong')).toBe('❌ Tes gagal di pekerjaan Linglong — sedang diperbaiki')
    expect(failedRunLine('build')).toBe('❌ Build gagal — sedang diperbaiki')
  })
})
