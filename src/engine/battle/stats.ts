import rawDex from '../../../data/pokedex.json' with { type: 'json' }
import { AMBUSH_TIERS } from './anonymous.ts'
import { attackCategory, legacyIvs, statsFor } from '../stats.ts'
import type { Species, StatSpread } from '../types.ts'
import { randomStream, seedFor } from './random.ts'
import type { Battler, Opponent, TeamMember } from './types.ts'

export const battleDex = rawDex as Species[]
const trainerRanges = { easy: [0, 15], normal: [8, 23], hard: [16, 31] } as const

export function opponentIvs(opponent: Omit<Opponent, 'party'>, slot: number): StatSpread {
  if (opponent.mode === 'legend' || opponent.mode === 'champion') return [31,31,31,31,31,31]
  const [min, max] = opponent.mode === 'trainer' ? trainerRanges[opponent.difficulty ?? 'normal']
    : opponent.mode === 'anonymous' ? AMBUSH_TIERS[opponent.tier ?? 'high'].ivRange : opponent.mode === 'gym' ? [20,31] : [25,31]
  const rng = randomStream(seedFor(opponent.id + '/ivs/' + slot)).next
  const roll = () => min + Math.floor(rng() * (max - min + 1))
  return [roll(), roll(), roll(), roll(), roll(), roll()]
}

export function allyIvs(member?: TeamMember): StatSpread {
  if (member?.ivs) return member.ivs
  if (member?.uid && member.caughtAt !== undefined) {
    return legacyIvs({ uid: member.uid, speciesId: member.speciesId, caughtAt: member.caughtAt })
  }
  // Standalone simulations can supply an anonymous, unowned team.
  return [15,15,15,15,15,15]
}

// A pre-stat battle keeps its original health pool. Subsequent levels add
// only the HP gained between the old and new levels using this fighter's IVs.
export function resumeStats(fighter: Battler, species: Species, ivs: StatSpread) {
  fighter.legacyHpLevel = fighter.level
  fighter.ivs = [...ivs]
  fighter.stats = statsFor(species, fighter.level, ivs)
  fighter.category = attackCategory(species)
  delete fighter.multiplier
}

// Used exclusively to verify signed saves that began under the old HP rule.
export function oldHpMultiplier(species: Species) {
  if (species.legendary || species.mythical) return 1.3
  if (species.sublegendary) return 1.25
  if (!species.evolvesTo?.length) return 1.2
  return species.baseStage === false ? 1.1 : 1
}
