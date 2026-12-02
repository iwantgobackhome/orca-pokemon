import pokedex from '../../data/pokedex.json' with { type: 'json' }
import { randomStream, seedFor } from './battle/random.ts'
import type { GameState, Pokemon, Species, StatSpread } from './types.ts'

export function validIvs(value: unknown): value is StatSpread {
  return Array.isArray(value) && value.length === 6 && [...value].every(iv => Number.isInteger(iv) && iv >= 0 && iv <= 31)
}

export function statsFor(species: Pick<Species, 'stats'>, level: number, ivs: StatSpread): StatSpread {
  return species.stats.map((base, index) =>
    Math.floor((2 * base + ivs[index]) * level / 100) + (index === 0 ? level + 10 : 5)) as StatSpread
}

export function attackCategory(species: Pick<Species, 'stats'>): 'physical' | 'special' {
  return species.stats[1] >= species.stats[3] ? 'physical' : 'special'
}

export function ivRating(ivs: StatSpread): { stars: 0 | 1 | 2 | 3; percent: number } {
  const total = ivs.reduce((sum, value) => sum + value, 0)
  const stars = total >= 155 ? 3 : total >= 124 ? 2 : total >= 93 ? 1 : 0
  return { stars, percent: Math.round(total / 186 * 100) }
}

export function rollIvs(speciesId: number, rng: () => number): StatSpread {
  const min = pokedex[speciesId - 1].special ? 10 : 0
  const roll = () => min + Math.floor(rng() * (32 - min))
  return [roll(), roll(), roll(), roll(), roll(), roll()]
}

export function legacyIvs(member: Pick<Pokemon, 'uid' | 'speciesId' | 'caughtAt'>): StatSpread {
  const seed = seedFor(JSON.stringify([member.uid, member.speciesId, member.caughtAt]))
  return rollIvs(member.speciesId, randomStream(seed).next)
}

// Keep the signed input untouched. Only a legacy box needs a new save revision.
export function migrateIvs(state: GameState): GameState {
  let box = state.box
  for (const member of Object.values(state.box)) {
    if (member.ivs) continue
    if (box === state.box) box = { ...box }
    box[member.uid] = { ...member, ivs: legacyIvs(member) }
  }
  return box === state.box ? state : { ...state, box }
}
