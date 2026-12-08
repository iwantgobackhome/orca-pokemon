import { localDay } from '../shop.ts'
import type { GameState } from '../types.ts'
import { dominantToolType } from './combat.ts'
import { toolBaseline } from '../tools.ts'

export const DAILY_GAUGE_CAP = 100
export const TOKENS_PER_GAUGE = 10_000
export type GaugeWork = { type: 'tool' } | { type: 'tokens'; amount: number }

export function creditBattleGauge(game: GameState, work: GaugeWork, now: number): GameState {
  if (!game.buddy || (work.type === 'tokens' && (!Number.isSafeInteger(work.amount) || work.amount <= 0))) return game
  const date = localDay(now), previous = game.battleGaugeCredit
  if (previous && date < previous.date) return game
  const earned = previous?.date === date ? previous.earned : 0
  const remainder = previous?.tokens ?? 0
  const tokens = work.type === 'tokens' ? work.amount : 0
  const partial = remainder + tokens % TOKENS_PER_GAUGE
  const points = work.type === 'tool' ? 2 : Math.floor(tokens / TOKENS_PER_GAUGE) + Math.floor(partial / TOKENS_PER_GAUGE)
  const value = game.battleGauge ?? 0
  const added = Math.min(points, DAILY_GAUGE_CAP - earned, 100 - value)
  const battleGauge = value + added
  const battleGaugeCredit = { date, earned: earned + added, tokens: partial % TOKENS_PER_GAUGE }
  const battle = game.battle
  if (battle && !['friend','hall'].includes(battle.opponent.mode) && (battle.phase === 'intro' || battle.phase === 'turn')) {
    const toolType = work.type === 'tool' ? dominantToolType(game.recentTools, toolBaseline(game)) : battle.toolType
    if (battle.ally.gauge !== battleGauge || toolType !== battle.toolType) {
      return { ...game, battleGauge, battleGaugeCredit, battle: { ...battle, toolType, seq: battle.seq + 1,
        ally: { ...battle.ally, gauge: battleGauge } } }
    }
  }
  return { ...game, battleGauge, battleGaugeCredit }
}
