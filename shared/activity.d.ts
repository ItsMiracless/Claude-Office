/** activity.d.ts - types for shared/activity.js (what a tool call, task or prompt is about). */

export type BashKind = 'deploy' | 'push' | 'pr' | 'test' | 'build' | 'install' | 'lint' | 'commit' | 'git' | 'web' | 'search' | 'read' | 'list' | 'files' | 'script' | 'other'
export type ActivityKind = BashKind | 'write' | 'edit' | 'searchCode' | 'findFiles' | 'webFetch' | 'webSearch' | 'delegate' | 'tasks' | 'skill' | 'message' | 'handback' | 'ask' | 'plan' | 'github' | 'browser' | 'mcp' | 'work'

export function bashKind(command: string): BashKind
export function toolFromStatus(status: unknown): string | undefined
export function activityKind(tool: string | undefined, status: string | undefined): ActivityKind
export const TECH_TEXT: RegExp
export function topicOf(task: string | undefined, name?: string, fallback?: string): string
export function verdictOf(text: string | undefined): 'pass' | 'returned' | undefined
export function nameIn(text: string | undefined, names: readonly string[], exclude?: readonly string[]): string | undefined
export function isMachinePrompt(text: unknown): boolean
export function promptAgentId(text: unknown): string | undefined
export function handbackFacts(h: { task?: string; result?: string; self?: string; to?: string; roster?: readonly string[]; work?: string }): { topic: string; verdict?: 'pass' | 'returned'; owner?: string }
