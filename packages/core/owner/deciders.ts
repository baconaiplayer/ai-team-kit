/**
 * 決定人（誰能按同意／駁回）由專案設定：defineProject({ deciders })。純函式。
 *
 * 會議裡的規則：
 *   在場的決定人都投了而且一樣 → 執行；有人不一樣 → 分歧（不執行、回到繼續討論）；還有在場的沒投 → 等他。
 *   只有一人在場 → 他一人就生效。按的人一定算在場。
 * 會議外（待確認清單）：任何一位決定人按了就生效。
 */
import type { Locale } from '../i18n'

export const PRESENT_MS = 15_000

export type VoteAction = 'approve' | 'reject' | 'revise'
export interface Vote { action: VoteAction; at: string; note?: string }
export type VoteOutcome =
  | { kind: 'execute'; action: VoteAction; note: string }
  | { kind: 'wait'; waitingFor: string[] }
  | { kind: 'split' }

export function isDecider(deciders: readonly string[], username: string | null | undefined): boolean {
  return !!username && deciders.includes(username)
}

export function voteOutcome(votes: Record<string, Vote>, present: string[], deciders: readonly string[], locale: Locale = 'zh-TW'): VoteOutcome {
  const voters = Object.keys(votes).filter((v) => isDecider(deciders, v))
  const inRoom = [...new Set([...present.filter((p) => isDecider(deciders, p)), ...voters])]
  const acts = [...new Set(voters.map((v) => votes[v].action))]
  if (acts.length > 1) return { kind: 'split' }
  const waiting = inRoom.filter((d) => !votes[d])
  if (waiting.length) return { kind: 'wait', waitingFor: waiting }
  if (!acts.length) return { kind: 'wait', waitingFor: inRoom }
  const note = voters.map((v) => votes[v].note?.trim()).filter(Boolean).join(locale === 'en' ? '; ' : '；')
  return { kind: 'execute', action: acts[0], note }
}

/** 誰在會議室：seen_at 在 presentMs 內的決定人 */
export function presentDeciders(
  ps: { name: string; seen_at?: string | null }[],
  now: number,
  deciders: readonly string[],
  presentMs = PRESENT_MS,
): string[] {
  return ps.filter((p) => isDecider(deciders, p.name) && p.seen_at && now - +new Date(p.seen_at) <= presentMs).map((p) => p.name)
}
