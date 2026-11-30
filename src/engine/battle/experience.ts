import { addExp, MAX_LEVEL, nextLevelExp } from '../progression.ts'
import { finalConsonant } from '../journal.ts'
import type { GameState, Pokemon, Species } from '../types.ts'
import { statsFor } from '../stats.ts'
import { allyIvs, resumeStats } from './stats.ts'
import type { Battler, ExpEvent } from './types.ts'

export const KO_EXP_SHARE = 0.22
const FULL_KOS = 9
export const DAILY_KO_COUNT_CAP = 2 * FULL_KOS
export const MAX_KO_EXP = 2 * Math.floor(nextLevelExp(MAX_LEVEL) * KO_EXP_SHARE)

export function winBonusExp(ace: number): number {
  return Math.floor(nextLevelExp(ace) * 0.10)
}

export function koBase(game: GameState, foeLevel: number, day: string): number {
  if (game.trainerDay && game.trainerDay.date > day) return 2
  if (game.trainerDay?.date !== day) game.trainerDay = { date: day, results: {} }
  const count = game.trainerDay.kos ?? 0
  game.trainerDay.kos = Math.min(DAILY_KO_COUNT_CAP, count + 1)
  const divisor = count < FULL_KOS ? 1 : count < DAILY_KO_COUNT_CAP ? 2 : 5
  return Math.max(2, Math.floor(nextLevelExp(foeLevel) * KO_EXP_SHARE / divisor))
}

export function koExp(base: number, foeLevel: number, ownLevel: number, finisher: boolean): number {
  const factor = Math.max(0.5, Math.min(2, 1.05 ** (foeLevel - ownLevel)))
  const full = Math.max(2, Math.floor(base * factor))
  return finisher ? full : Math.floor(full / 2)
}

export function syncBattleStats(fighter: Battler, species: Species, level: number) {
  const stats = statsFor(species, level, fighter.ivs!)
  const gained = stats[0] - fighter.stats![0]
  if (fighter.hp > 0) fighter.hp = Math.max(1, fighter.hp + gained)
  fighter.maxHp += gained
  fighter.stats = stats
  fighter.level = level
}

export function syncBattleLevel(fighter: Battler, member: Pokemon, species: Species) {
  if (fighter.level === member.level) return
  if (!fighter.stats) resumeStats(fighter, species, allyIvs(member))
  syncBattleStats(fighter, species, member.level)
}

export function grantBattleExp(fighter: Battler, member: Pokemon, amount: number, species: Species): ExpEvent | null {
  if (fighter.hp === 0 || !amount || member.encrypted || member.level === MAX_LEVEL) return null
  const from = member.level, before = member.exp
  addExp(member, amount)
  // At level 100 addExp discards overflow. Report exactly what was credited.
  if (member.level === MAX_LEVEL) {
    amount = -before
    for (let level = from; level < MAX_LEVEL; level++) amount += nextLevelExp(level)
  }
  const { uid, level, exp } = member, { name } = fighter
  syncBattleLevel(fighter, member, species)
  fighter.earnedExp = (fighter.earnedExp ?? 0) + amount
  fighter.levelsGained = (fighter.levelsGained ?? 0) + level - from
  const particle = finalConsonant(name) ? '은' : '는'
  return { kind: 'exp', side: 'ally', uid, name, amount, leveledUp: level > from, level, exp,
    nextLevelExp: level === MAX_LEVEL ? null : nextLevelExp(level), hp: fighter.hp, maxHp: fighter.maxHp,
    line: name + particle + ' 경험치 ' + amount + ([0,1,3,6,7,8].includes(amount % 10) ? '을' : '를') + ' 얻었다!',
    ...(level > from && { levelLine: name + '의 레벨이 ' + level + ([0,3,6].includes(level % 10) ? '으로' : '로') + ' 올랐다!' }) }
}
