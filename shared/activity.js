/**
 * activity.js - what a tool call, a task or a prompt is about, in kinds the
 * page turns into plain words (src/humanize.ts). The office shows people,
 * not programs: no command, path, id, tool name or tag reaches the screen.
 *
 * Pure: the page (bundled) and the server (chat rows it writes) share it.
 */

/** A Bash command by what it does; the first match wins, so the order is the priority */
const BASH_KINDS = [
  ['push',    /\bgit\s+push\b/],
  ['deploy',  /\b(ssh|scp|rsync|pm2|systemctl|deploy\.sh)\b|\bnginx\s+-s\b|\brun\s+deploy\b/],
  ['pr',      /\bgh\s+pr\b/],
  ['test',    /\b(vitest|jest|pytest|mocha|playwright\s+test|(npm|pnpm|yarn|bun)\s+(run\s+)?test|go\s+test|cargo\s+test)\b/],
  ['build',   /\b(vite\s+build|next\s+build|tsc|(npm|pnpm|yarn|bun)\s+run\s+build|cargo\s+build|go\s+build|docker\s+build|make)\b/],
  ['install', /\b((npm|pnpm|yarn|bun)\s+(i|ci|install|add)|pip3?\s+install|apt(-get)?\s+install|brew\s+install)\b/],
  ['lint',    /\b(eslint|prettier|(npm|pnpm|yarn)\s+run\s+(lint|format))\b/],
  ['commit',  /\bgit\s+(commit|add|merge|rebase|cherry-pick)\b/],
  ['git',     /\bgit\s+(status|diff|log|show|fetch|pull|clone|checkout|switch|branch|worktree|stash)\b/],
  ['web',     /\b(curl|wget|dig|nslookup|openssl|ping)\b/],
  ['search',  /\b(grep|rg|ag)\b/],
  ['read',    /\b(cat|head|tail|less|wc|sed\s+-n|jq)\b/],
  ['list',    /(^|[;&|]\s*)(ls|find|tree|pwd|du|stat)\b/],
  ['files',   /\b(mkdir|cp|mv|rm|touch|chmod|ln)\b/],
  ['script',  /\b(node|python3?|bash|sh|npx|tsx)\b/],
]

/** @param {string} command */
export function bashKind(command) {
  const cmd = String(command ?? '')
  for (const [kind, re] of BASH_KINDS) if (re.test(cmd)) return kind
  return 'other'
}

/** Claude Code tool -> kind; MCP tools go by their server below */
const TOOL_KINDS = {
  Read: 'read', NotebookRead: 'read', Write: 'write', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit',
  Grep: 'searchCode', Glob: 'findFiles', WebFetch: 'webFetch', WebSearch: 'webSearch',
  Agent: 'delegate', Task: 'delegate', TodoWrite: 'tasks', TaskCreate: 'tasks', TaskUpdate: 'tasks', TaskList: 'tasks',
  Skill: 'skill', SendMessage: 'message', SubagentHandback: 'handback', AskUserQuestion: 'ask',
  ExitPlanMode: 'plan', EnterPlanMode: 'plan',
}

/** The hook's own status phrasings, for an older hook that sends no tool name */
const STATUS_TOOLS = [
  ['reading ', 'Read'], ['writing ', 'Write'], ['editing ', 'Edit'], ['running: ', 'Bash'],
  ['searching for ', 'Grep'], ['finding files: ', 'Glob'], ['using /', 'Skill'],
]

/** The tool a status line came from, when the hook did not say */
export function toolFromStatus(status) {
  if (typeof status !== 'string') return undefined
  for (const [prefix, tool] of STATUS_TOOLS) if (status.startsWith(prefix)) return tool
  const m = /^(?:using|failed:|denied:) (\S+)/.exec(status)
  return m ? m[1] : undefined
}

/**
 * What a tool call is doing, as a kind ('test', 'read', 'github', ...; 'work' when unknown).
 * @param {string | undefined} tool
 * @param {string | undefined} status the hook's line ("running: npm test")
 */
export function activityKind(tool, status) {
  const name = tool || toolFromStatus(status)
  if (!name) return 'work'
  if (name === 'Bash') {
    const cmd = typeof status === 'string' && status.startsWith('running: ') ? status.slice(9) : ''
    return cmd ? bashKind(cmd) : 'other'
  }
  if (TOOL_KINDS[name]) return TOOL_KINDS[name]
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(name)
  if (mcp) {
    const server = mcp[1].toLowerCase()
    if (server.includes('github')) return 'github'
    if (server.includes('playwright') || server.includes('browser') || server.includes('chrome')) return 'browser'
    return 'mcp'
  }
  return 'work'
}

/** Anything that reads as code: a path, a command, an id, a tool name, a tag */
export const TECH_TEXT = new RegExp([
  String.raw`[\w.~-]*\/[\w.*-]+\/`,                 // a path with two slashes
  String.raw`\/(home|tmp|root|usr|etc|var)\b`,       // an absolute path
  String.raw`\b[\w-]+\.(tsx?|jsx?|py|sh|json|md|css|html|ya?ml)\b`, // a file name
  String.raw`\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b`, // a sha or an agent id
  String.raw`\b(Bash|Read|Edit|Write|Grep|Glob|WebFetch|WebSearch|SubagentHandback|SendMessage|TodoWrite|ToolSearch|NotebookEdit)\b`,
  String.raw`mcp__`,
  String.raw`<\/?[a-z][\w-]*[\s>]`,                 // a tag
  String.raw`\[(Subagent hand-back|SYSTEM NOTIFICATION)`,
  String.raw`\b(running|using|done|failed):`,
  String.raw`^(running|using|reading|editing|writing) `,
  String.raw`\b(npm|npx|git|cd|ls|curl|sed|grep|vitest|sudo|ssh)\s`,
  String.raw`2>&1|&&|\|\|`,
  String.raw`\bsession [0-9a-f]{6,}`,
].join('|'))

/**
 * One word of a task that is code: a flag, a file name, a dotfile, a path, a
 * tag, an IP address, a sha or an agent id
 */
const CODE_WORD = /^--?\w|^\.\w|\.(tsx?|jsx?|py|sh|json|md|css|html|ya?ml|conf|env|lock|log)\b|[/\\<>{}=@]|^\d{1,3}(\.\d{1,3}){3}(:\d+)?$|(?=[\w-]*\d)(?=[\w-]*[a-f])\b[a-z]*-?[0-9a-f]{7,}\b/i

/** Little words a sentence cannot end on, start with, or put two of side by side, once code is cut out of it */
const GLUE = 'for|in|and|or|to|of|the|with|on|at|from|into|then|di|ke|dan|atau|untuk|dari|dengan|yang|pada|serta|lalu'
const DANGLING = new RegExp(`(\\s+(${GLUE}))+$`, 'i')
const BROKEN = new RegExp(`^(${GLUE})\\b|\\b(${GLUE})\\s+(${GLUE})\\b`, 'i')
/** A verb that needs what was cut out after it: "jalankan untuk PWA" */
const ORPHAN_VERB = new RegExp(`^(jalankan|run|cek|check|periksa|baca|read|buka|open|edit|ubah|hapus|delete|tulis|write|perbaiki|fix|pasang|install)\\s+(${GLUE})\\b`, 'i')

/**
 * A command and its arguments, up to the next little word ("git push -u origin
 * main" in "... ke GitHub"). Its name is a whole word (GitHub, Dockerfile and
 * Nodemailer stay), and sudo counts only in front of one ("cek apakah sudo
 * diperlukan" stays).
 */
const COMMANDS = 'npm|npx|pnpm|yarn|node|python3?|pip3?|git|gh|curl|wget|ssh|scp|rsync|grep|pm2|systemctl|docker|vitest|jest|pytest|apt(?:-get)?|rm'
const COMMAND = new RegExp(String.raw`(^|\s)(sudo\s+(-\S+\s+)*)?(${COMMANDS})(?=\s|$)(\s+(?!(?:${GLUE})\b)\S+)*`, 'gi')

const VAGUE_TASKS = /^(picking up where they left off|working|done|task|tugas)$/i

/**
 * The task in words: its own name in front dropped ("Sasha: ..."), and
 * anything that is code (backticks, commands, paths, dotfiles, IPs, ids,
 * flags) taken out. What is left of a sentence code was cut out of, when it
 * is broken or a word or less, is no topic: `fallback` then (the member's
 * usual work, "perbaikan kode"), or ''.
 * @param {string | undefined} task
 * @param {string} [name] the worker's own name
 * @param {string} [fallback] what to say instead when the task has nothing left in words
 */
export function topicOf(task, name, fallback = '') {
  let s = String(task ?? '').replace(/\s+/g, ' ').trim()
  if (name) s = s.replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-—]\\s*`, 'i'), '')
  const none = s ? fallback : ''
  const words = s.split(' ').length
  s = s
    .replace(/`[^`]*`/g, ' ')
    .replace(/(^|\s)(sha|id|commit|session|sesi)\s+[0-9a-f]{6,}\b/gi, ' ')
    .replace(COMMAND, ' ')
    .split(' ')
    .filter(w => !CODE_WORD.test(w.replace(/^[(\[]+|[)\],.;:]+$/g, '')))
    .join(' ')
    .replace(/[(\[]\s*[)\]]/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1').replace(/\s+/g, ' ').trim()
    .replace(/[\s,;:—-]+$/, '')
  const cut = s.split(' ').length < words
  if (cut && (BROKEN.test(s) || ORPHAN_VERB.test(s))) return none
  s = s.replace(DANGLING, '').trim()
  if (VAGUE_TASKS.test(s) || s.length < 3 || (cut && !s.includes(' '))) return none
  return s.length > 70 ? `${s.slice(0, 69).replace(/\s+\S*$/, '')}…` : s
}

/** A reviewer's verdict in a report: 'pass' (LOLOS), 'returned' (KEMBALIKAN), else undefined */
export function verdictOf(text) {
  const s = String(text ?? '')
  if (/\b(KEMBALIKAN|DIKEMBALIKAN|RETURNED|CHANGES REQUESTED)\b/i.test(s)) return 'returned'
  if (/\b(LOLOS|APPROVED|PASS(ED)?)\b/i.test(s)) return 'pass'
  return undefined
}

/** The first name on the roster the text mentions, other than those left out */
export function nameIn(text, names, exclude = []) {
  const s = String(text ?? '')
  const skip = new Set(exclude.map(n => n.toLowerCase()))
  let best
  for (const n of names) {
    if (skip.has(n.toLowerCase())) continue
    const i = s.search(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'))
    if (i >= 0 && (!best || i < best.i)) best = { n, i }
  }
  return best?.n
}

/** Whitespace and invisible characters a prompt may start with */
const LEAD = /^[\s\u200b-\u200f\u2060\ufeff]+/

/** Claude Code's bracketed notices */
const MACHINE_NOTICE = /^(\[(Subagent hand-back|SYSTEM NOTIFICATION|Request interrupted)|Caveat: The messages below were generated)/i

/**
 * A tag at the very start: a name with hyphens in any case, a backslash after
 * `<` when neutralised ("<\\agent-message"), then its attributes, quoted
 * either way or not at all
 */
const LEAD_TAG = /^<\\?([a-z][a-z0-9]*(?:-[a-z0-9]+)*)((?:\s+[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*>/i

/**
 * A prompt Claude Code wrote, not the boss: a worker's report, a reminder, a
 * task notification, a webhook, a wake-up, a slash command's echo. An
 * envelope is a tag at the start that has attributes, its own closing tag, a
 * JSON body, or another envelope inside it (an outer tag left open);
 * "<system-reminder> muncul di chat" is the boss asking about one.
 */
export function isMachinePrompt(text) {
  const s = String(text ?? '').replace(LEAD, '')
  if (MACHINE_NOTICE.test(s)) return true
  const tag = LEAD_TAG.exec(s)
  if (!tag) return false
  const [open, name, attrs] = tag
  const body = s.slice(open.length)
  return !!attrs.trim() || new RegExp(`<\\\\?/${name}>`, 'i').test(body) || /^\s*[{[]/.test(body) || (/^\s*</.test(body) && isMachinePrompt(body))
}

/** The sender id in `<agent-message from="...">`, when there is one */
export function promptAgentId(text) {
  return /<\\?agent-message\b[^>]*\bfrom="([^"]+)"/.exec(String(text ?? ''))?.[1]
}

/**
 * What a finished worker's chat line says (src/humanize.ts handbackLine and
 * the server's own): the task in words, a reviewer's verdict, and for a
 * report sent back, whose work it goes back to.
 */
export function handbackFacts({ task, result, self = '', to = '', roster = [], work = '' }) {
  const verdict = verdictOf(result)
  const owner = verdict === 'returned' ? nameIn(task, roster, [self, to]) ?? nameIn(result, roster, [self, to]) : undefined
  return { topic: topicOf(task, self, work), verdict, owner }
}
