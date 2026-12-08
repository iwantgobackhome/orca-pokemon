import { formOf } from './regional.ts'
import { ballNames } from './shop.ts'
import { speciesIndex } from './evolution.ts'
import type { GameResult, GameState, Species } from './types.ts'

const tiers = [
  { min: 0, name: '처음 만난 사이' }, { min: 70, name: '알아가는 중' }, { min: 100, name: '친한 사이' },
  { min: 150, name: '단짝' }, { min: 220, name: '최고의 파트너' },
] as const

export function friendshipTier(value: number) {
  let index = 0
  while (index + 1 < tiers.length && value >= tiers[index + 1].min) index++
  return { ...tiers[index], next: tiers[index + 1]?.min ?? null }
}

export const DAILY_PICKUPS = 3

export function tierUp(previous: GameState, state: GameState, catalog: Species[]): GameResult | undefined {
  if (!previous.buddy) return
  const before = previous.box[previous.buddy], after = state.box[previous.buddy]
  if (before.encrypted || after.encrypted || after.friendship <= before.friendship) return
  const tier = friendshipTier(after.friendship)
  if (before.friendship >= tier.min) return
  const row = speciesIndex(catalog).byId.get(after.speciesId)
  const name = row ? formOf(row, after.form).name : '동행 포켓몬'
  return { kind: 'friendship', message: name + ' · 친밀도가 ‘' + tier.name + '’ 단계에 올랐어요!' }
}

// Called once for a rewarded success, before its own +2 friendship is applied.
export function tryPickup(state: GameState, friendship: number, today: string, rng: () => number): GameResult | undefined {
  const day = state.pickups
  const count = day?.date === today ? day.count : 0
  if (friendship < 150 || (day && day.date > today) || count >= DAILY_PICKUPS || rng() >= 0.1) return
  const roll = rng()
  const ball = roll < 0.7 ? 'ball' : roll < 0.95 ? 'greatBall' : 'ultraBall'
  const owned = state.items[ball] ?? 0
  if (owned >= Number.MAX_SAFE_INTEGER) return
  state.items[ball] = owned + 1
  state.pickups = { date: today, count: count + 1 }
  return { kind: 'pickup', message: '동행이 ' + ballNames[ball] + ' 1개를 주워 왔어요! (오늘 ' + (count + 1) + '/' + DAILY_PICKUPS + ')' }
}
