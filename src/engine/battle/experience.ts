import dex from '../../../data/pokedex.json' with { type: 'json' }
import { addExp, MAX_LEVEL, nextLevelExp } from '../progression.ts'
import { finalConsonant } from '../journal.ts'
import type { GameState, Pokemon, Species } from '../types.ts'
import { statsFor } from '../stats.ts'
import { formSpecies } from './forms.ts'
import { allyIvs, resumeStats } from './stats.ts'
import type { Battler, ExpEvent } from './types.ts'
import { battleSpecies } from './mega.ts'

const FULL_KOS = 18
export const DAILY_KO_COUNT_CAP = 2 * FULL_KOS

export function dailyKoDivisor(game: GameState, day: string): number {
  if (game.trainerDay && game.trainerDay.date > day) return 5
  if (game.trainerDay?.date !== day) game.trainerDay = { date: day, results: {} }
  const count = game.trainerDay.kos ?? 0
  game.trainerDay.kos = Math.min(DAILY_KO_COUNT_CAP, count + 1)
  return count < FULL_KOS ? 1 : count < DAILY_KO_COUNT_CAP ? 2 : 5
}

export function koExp(baseExp: number, foeLevel: number, ownLevel: number, finisher: boolean, divisor = 1): number {
  const scale = ((2 * foeLevel + 10) / (foeLevel + ownLevel + 10)) ** 2.5
  const scaled = Math.floor(baseExp * foeLevel / 5 * scale) + 1
  return Math.floor(scaled * 1.5 / divisor / (finisher ? 1 : 2))
}

export const MAX_KO_EXP = koExp(Math.max(...dex.map(row => row.baseExp)), MAX_LEVEL, 1, true)

export function syncBattleStats(fighter: Battler, species: Species, level: number) {
  const stats = statsFor(formSpecies(battleSpecies(species, fighter.mega, fighter.form), fighter.battleForm), level, fighter.ivs!)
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
    for (let level = from; level < MAX_LEVEL; level++) amount += nextLevelExp(level, member.speciesId)
  }
  const { uid, level, exp } = member, { name } = fighter
  syncBattleLevel(fighter, member, species)
  fighter.earnedExp = (fighter.earnedExp ?? 0) + amount
  fighter.levelsGained = (fighter.levelsGained ?? 0) + level - from
  const particle = finalConsonant(name) ? '은' : '는'
  return { kind: 'exp', side: 'ally', uid, name, amount, leveledUp: level > from, level, exp,
    nextLevelExp: level === MAX_LEVEL ? null : nextLevelExp(level, member.speciesId), hp: fighter.hp, maxHp: fighter.maxHp,
    line: name + particle + ' 경험치 ' + amount + ([0,1,3,6,7,8].includes(amount % 10) ? '을' : '를') + ' 얻었다!',
    ...(level > from && { levelLine: name + '의 레벨이 ' + level + ([0,3,6].includes(level % 10) ? '으로' : '로') + ' 올랐다!' }) }
}
