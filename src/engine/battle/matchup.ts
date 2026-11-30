import { typeEffectiveness } from './rules.ts'
import type { AttackHint, Battler, Team } from './types.ts'

export const ARCEUS_ID = 493

export function arceusTypePool(members: Battler[], slot: number): string[] {
  return [...new Set(['normal', ...members.flatMap((member, i) => i === slot ? [] : member.types)])]
}

// Views and action validation can read a legacy save before its first resumed turn.
export function typePoolFor(team: Team, slot = team.active): string[] | undefined {
  const member = team.members[slot]
  if (member.speciesId === ARCEUS_ID) return member.typePool ?? arceusTypePool(team.members, slot)
}

export function initializeTypePools(team: Team) {
  for (const [slot, member] of team.members.entries()) {
    if (member.speciesId !== ARCEUS_ID) continue
    member.typePool ??= arceusTypePool(team.members, slot)
    member.activeType ??= 'normal'
  }
}

type Matchup = AttackHint & { defenseType?: string }

export function attackMatchup(moveType: string, target: Team, ultimate: boolean): Matchup {
  const pool = typePoolFor(target)
  if (!pool) return { moveType, effectiveness: typeEffectiveness(moveType, target.members[target.active].types, ultimate) }
  let effectiveness = Infinity, defenseType = pool[0]
  for (const type of pool) {
    const factor = typeEffectiveness(moveType, [type], ultimate)
    if (factor < effectiveness) {
      effectiveness = factor
      defenseType = type
    }
  }
  return { moveType, effectiveness, defenseType }
}

export function attackOptions(team: Team, target: Team, ultimate = false) {
  const types = typePoolFor(team) ?? team.members[team.active].types
  return types.map(moveType => attackMatchup(moveType, target, ultimate))
}

// Pools start with normal. Strict comparisons preserve that priority and teammate order on ties.
export function bestAttack(options: Matchup[]): Matchup {
  return options.reduce((best, option) => option.effectiveness > best.effectiveness ? option : best)
}
