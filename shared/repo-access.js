/**
 * repo-access.js - Which of Irvin's repositories Elaine may attach to a cloud
 * session by herself, and which need an approval card first
 * (docs/rencana-gerbang-elaine.md, section 4). Data only: the one place to
 * change the list.
 */

/** The repository every Elaine session starts from (her brain: CLAUDE.md, agents, skills). */
export const HOME_REPO = 'ItsMiracless/claude-workspace'

/** Repositories Elaine may attach with add_repo without asking. */
export const AUTO_REPOS = Object.freeze([
  'Irvin-Project-Management',
  'claude-workspace',
  'Claude-Office',
  'TMProperty',
  'irvins-laundry-management',
  'AIN-Management',
  'properti-listing',
  'Vinvian-Duolingo',
  'lucktopia-panel',
  'Selfbot-Growvia',
])

/**
 * Repositories that need an approval card every time they are attached.
 * Private-Vault: never its contents, Recovery Key or .vault backups in a repo or chat.
 * Taxation: held back until Irvin says himself it may be attached automatically.
 */
export const CARD_REPOS = Object.freeze(['Private-Vault', 'Taxation'])

const OWNER = 'ItsMiracless'

/**
 * How a repository may be attached: 'auto', 'card' (needs an approval card) or
 * 'deny' (not one of Irvin's repositories). Accepts `name` or `ItsMiracless/name`,
 * any letter case; any other owner is denied.
 * @param {unknown} repo
 * @returns {'auto' | 'card' | 'deny'}
 */
export function repoAccess(repo) {
  if (typeof repo !== 'string') return 'deny'
  const m = /^(?:([A-Za-z0-9-]{1,39})\/)?([A-Za-z0-9._-]{1,100})$/.exec(repo.trim())
  if (!m) return 'deny'
  if (m[1] && m[1].toLowerCase() !== OWNER.toLowerCase()) return 'deny'
  const name = m[2].toLowerCase()
  if (CARD_REPOS.some(r => r.toLowerCase() === name)) return 'card'
  if (AUTO_REPOS.some(r => r.toLowerCase() === name)) return 'auto'
  return 'deny'
}
