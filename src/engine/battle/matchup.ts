import { attackType, effectivenessFor, extraMoveTypes, speciesAbility, ultimateWeight, type Arena } from './abilities.ts'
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

export type CombatTypes = Pick<Battler, 'types' | 'typePool' | 'ability' | 'category' | 'proteanType' | 'status' | 'flashFire'> & Partial<Pick<Battler,'hp'|'maxHp'>>
type Matchup = AttackHint & { defenseType?: string; resonant?: boolean }

export function combatTypes(team: Team, slot = team.active, typePool = typePoolFor(team, slot)): CombatTypes {
  const fighter = team.members[slot]
  return { types: fighter.types, hp:fighter.hp, maxHp:fighter.maxHp, status:fighter.status, flashFire:fighter.flashFire,
    proteanType:fighter.proteanType, typePool, ability: fighter.ability ?? speciesAbility(fighter.speciesId, fighter.mega, fighter.form) }
}

export function attackMatchup(moveType: string, target: CombatTypes, ultimate: boolean, ability?: string, category?: Battler['category']): Matchup {
  const pool = target.typePool
  const actual = attackType(moveType,ability)
  const factorFor = (types: string[]) => effectivenessFor(actual, types, ultimate, ability, target.ability, category && category === 'physical')
  if (!pool) return { moveType, effectiveness: factorFor(target.proteanType ? [target.proteanType] : target.types) }
  let effectiveness = Infinity, defenseType = pool[0]
  for (const type of pool) {
    const factor = factorFor([type])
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
  const ability = actor.ability ?? speciesAbility(actor.speciesId, actor.mega, actor.form)
  return extraMoveTypes(types,ability).map(moveType => attackMatchup(moveType, defender, ultimate, ability, actor.category))
}

// Judgment chooses again at execution, including after a priority switch.
export function resolveAttack(actor: CombatTypes, target: CombatTypes, requestedType: string) {
  return actor.typePool ? bestAttack(actor.typePool.map(type => attackMatchup(type, target, false, actor.ability,actor.category))) :
    attackMatchup(requestedType, target, false, actor.ability,actor.category)
}

export function resonanceType(battle: BattleState, side: Side) {
  return side === 'ally' && battle.opponent.mode !== 'friend' ? battle.toolType : null
}

export function resolveUltimate(actor: CombatTypes, target: CombatTypes, toolType: string | null = null, arena: Arena = {}) {
  const options = extraMoveTypes(actor.typePool ?? actor.types,actor.ability).map(type => attackMatchup(type, target, true, actor.ability,actor.category))
  const score = (option: Matchup) => ultimateWeight(actor,target,option.moveType,actor.category === 'physical',option.effectiveness,arena) *
    (attackType(option.moveType,actor.ability) === toolType ? RESONANCE_MULTIPLIER : 1)
  // Judgment keeps its existing type selection and only checks resonance after shifting.
  const chosen = actor.typePool ? bestAttack(options) : options.reduce((best, option) => score(option) > score(best) ? option : best)
  return { ...chosen, resonant: attackType(chosen.moveType,actor.ability) === toolType }
}

// Pools start with normal. Strict comparisons preserve that priority and teammate order on ties.
export function bestAttack(options: Matchup[]): Matchup {
  return options.reduce((best, option) => option.effectiveness > best.effectiveness ? option : best)
}
