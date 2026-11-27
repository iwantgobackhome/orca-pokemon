import { HOUR_MS } from './environment.ts'
import { TOKENS_PER_ROLL } from './odds.ts'
import { localDay } from './shop.ts'
import type { GameState, WorkNotice } from './types.ts'

export const WORK_GAP = 15 * 60_000
export const NOTICE_LIFETIME = 2 * 60_000

// A baseline poll, a reset and a timer tick are all silent. Keep only aggregate
// times and a short-lived cue; tool groups already live in the game's 20-entry list.
export function recordWork(state: GameState, now: number, signal: 'tool' | number, milestone = false) {
  if (!state.buddy) return
  const prior = state.workActivity
  if (prior && now < prior.lastAt) return
  if (signal === 0) {
    if (prior?.notice?.kind === 'thinking' || prior?.notice?.kind === 'tokenMilestone') delete prior.notice
    return
  }
  const gap = prior ? now - prior.lastAt : 0
  const activity = state.workActivity ??= { startedAt: now, lastAt: now }
  if (gap >= WORK_GAP) activity.startedAt = now
  activity.lastAt = now
  let notice: WorkNotice | undefined
  if (milestone) notice = 'tokenMilestone'
  else if (signal === 'tool' && (activity.lastToolAt === undefined || localDay(activity.lastToolAt) < localDay(now))) notice = 'firstToolOfDay'
  else if (gap >= HOUR_MS / 2) notice = 'idleReturn'
  else if (typeof signal === 'number' && signal >= TOKENS_PER_ROLL) notice = 'thinking'
  if (signal === 'tool') activity.lastToolAt = now
  if (notice) activity.notice = { kind: notice, at: now }
  else if (signal !== 'tool' || activity.notice?.kind !== 'thinking' || now - activity.notice.at >= NOTICE_LIFETIME) delete activity.notice
}
