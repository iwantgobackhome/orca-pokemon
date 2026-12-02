import { effectivenessFor, speciesAbility } from './abilities.ts'
import { RESONANCE_MULTIPLIER } from './rules.ts'
import type { AttackHint, BattleState, Battler, Side, Team } from './types.ts'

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
    member.typePool = arceusTypePool(team.members, slot)
    if (!member.activeType || !member.typePool.includes(member.activeType)) member.activeType = 'normal'
  }
}

export type CombatTypes = Pick<Battler, 'types' | 'typePool' | 'ability'>
type Matchup = AttackHint & { defenseType?: string; resonant?: boolean }

export function combatTypes(team: Team, slot = team.active): CombatTypes {
  const fighter = team.members[slot]
  return { types: fighter.types, typePool: typePoolFor(team, slot), ability: fighter.ability ?? speciesAbility(fighter.speciesId, fighter.mega) }
}

export function attackMatchup(moveType: string, target: CombatTypes, ultimate: boolean, ability?: string): Matchup {
  const pool = target.typePool
  if (!pool) return { moveType, effectiveness: effectivenessFor(moveType, target.types, ultimate, ability, target.ability) }
  let effectiveness = Infinity, defenseType = pool[0]
  for (const type of pool) {
    const factor = effectivenessFor(moveType, [type], ultimate, ability, target.ability)
    if (factor < effectiveness) {
      effectiveness = factor
      defenseType = type
    }
  }
  return { moveType, effectiveness, defenseType }
}

export function attackOptions(team: Team, target: Team, ultimate = false) {
  const types = typePoolFor(team) ?? team.members[team.active].types
  const defender = combatTypes(target)
  const actor = team.members[team.active]
  return types.map(moveType => attackMatchup(moveType, defender, ultimate, actor.ability ?? speciesAbility(actor.speciesId, actor.mega)))
}

// Judgment chooses again at execution, including after a priority switch.
export function resolveAttack(actor: CombatTypes, target: CombatTypes, requestedType: string) {
  return actor.typePool ? bestAttack(actor.typePool.map(type => attackMatchup(type, target, false, actor.ability))) :
    attackMatchup(requestedType, target, false, actor.ability)
}

export function resonanceType(battle: BattleState, side: Side) {
  return side === 'ally' && battle.opponent.mode !== 'friend' ? battle.toolType : null
}

export function resolveUltimate(actor: CombatTypes, target: CombatTypes, toolType: string | null = null) {
  const options = (actor.typePool ?? actor.types).map(type => attackMatchup(type, target, true, actor.ability))
  const score = (option: Matchup) => option.effectiveness * (option.moveType === toolType ? RESONANCE_MULTIPLIER : 1)
  // Judgment keeps its existing type selection and only checks resonance after shifting.
  const chosen = actor.typePool ? bestAttack(options) : options.reduce((best, option) => score(option) > score(best) ? option : best)
  return { ...chosen, resonant: chosen.moveType === toolType }
}

// Pools start with normal. Strict comparisons preserve that priority and teammate order on ties.
export function bestAttack(options: Matchup[]): Matchup {
  return options.reduce((best, option) => option.effectiveness > best.effectiveness ? option : best)
}
