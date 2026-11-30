import { speciesIndex } from '../evolution.ts'
import { attackCategory, statsFor } from '../stats.ts'
import type { Species, StatSpread } from '../types.ts'
import { attackMatchup, attackOptions, bestAttack, combatTypes, resolveAttack, type CombatTypes } from './matchup.ts'
import { damageFor } from './rules.ts'
import { battleDex, opponentIvs } from './stats.ts'
import { GUARDS_PER_BATTLE, type BattleState, type Move, type Opponent, type Side, type Team } from './types.ts'

type Tier = 'basic' | 'standard' | 'expert' | 'master'
const neutralIvs: StatSpread = [15,15,15,15,15,15]

export function aiTier(opponent: Pick<Opponent, 'mode' | 'difficulty'>, side: Side): Tier {
  if (side === 'ally') return 'standard'
  if (opponent.mode === 'legend') return 'master'
  if (opponent.mode === 'elite' || opponent.mode === 'champion') return 'expert'
  return opponent.mode === 'trainer' && opponent.difficulty === 'easy' ? 'basic' : 'standard'
}

// A pre-strategy save has no exact turn counter. seq also includes gauge updates and auto toggles.
export function completedTurns(battle: BattleState) {
  return battle.turns ?? (battle.phase === 'intro' ? 0 : battle.seq)
}

export function seenSlots(observer: Team, opposing: Team) {
  return observer.seen ?? opposing.members.flatMap((fighter, i) => i === opposing.active || fighter.hp < fighter.maxHp ? [i] : [])
}

type Fighter = CombatTypes & { level: number; hp: number; stats: StatSpread; physical: boolean }

// Only public species information, type pool, level and HP cross this boundary.
function visibleFighter(team: Team, slot: number, catalog: Species[]): Fighter {
  const { speciesId, level, hp } = team.members[slot]
  const species = speciesIndex(catalog).byId.get(speciesId)!
  return { ...combatTypes(team, slot), level, hp, stats: statsFor(species, level, neutralIvs),
    physical: attackCategory(species) === 'physical' }
}

function ownFighter(battle: BattleState, side: Side, slot: number, catalog: Species[]): Fighter {
  const team = battle[side], member = team.members[slot]
  const species = speciesIndex(catalog).byId.get(member.speciesId)!
  return { ...combatTypes(team, slot), level: member.level, hp: member.hp,
    stats: member.stats ?? statsFor(species, member.level, member.ivs ?? (side === 'foe' ? opponentIvs(battle.opponent, slot) : neutralIvs)),
    physical: (member.category ?? attackCategory(species)) === 'physical' }
}

function forecast(actor: Fighter, target: Fighter, matchup: ReturnType<typeof attackMatchup>, ultimate = false) {
  const damage = damageFor(actor.level, actor.stats[actor.physical ? 1 : 3], target.stats[actor.physical ? 2 : 4],
    matchup.effectiveness, 0.925, false, false, ultimate)
  return { ...matchup, damage }
}

function strongestHit(actor: Fighter, target: Fighter) {
  const types = actor.typePool ?? actor.types
  const options = types.map(type => attackMatchup(type, target, false))
  if (actor.typePool) return forecast(actor, target, bestAttack(options))
  const hits = options.map(option => forecast(actor, target, option))
  return hits.reduce((best, hit) => hit.damage > best.damage ? hit : best)
}

function turnsToKO(hp: number, damage: number) {
  return damage === 0 ? Infinity : Math.ceil(hp / damage)
}

function exchange(actor: Fighter, target: Fighter, entryDamage = 0) {
  const hit = strongestHit(actor, target), reply = strongestHit(target, actor)
  const toKO = turnsToKO(target.hp, hit.damage), toFall = turnsToKO(actor.hp - entryDamage, reply.damage)
  const speed = Math.sign(actor.stats[5] - target.stats[5])
  // One unit is one full attack. Speed settles equal KO clocks; mutual immunity is an even exchange.
  const margin = toFall === toKO ? (toKO === Infinity ? 0 : speed / 2) :
    Math.max(-20, Math.min(20, toFall - toKO)) + speed / 2
  return { hit, reply, margin, speed, toKO, toFall }
}

function basicMove(team: Team, opposing: Team, roll: number): Move {
  if (team.gauge === 100) return { type: 'ultimate' }
  const actor = team.members[team.active]
  if ((team.guardsLeft ?? GUARDS_PER_BATTLE) > 0 && actor.hp < 0.3 * actor.maxHp) {
    if (roll < 0.3) return { type: 'guard' }
    roll = (roll - 0.3) / 0.7
  }
  const options = attackOptions(team, opposing)
  const choice = roll < 0.2 ? options[Math.floor(roll / 0.2 * options.length)] : bestAttack(options)
  return { type: 'attack', moveType: choice.moveType }
}

function bestBench(battle: BattleState, side: Side, tier: Tier, target: Fighter, catalog: Species[],
    incomingType?: string) {
  const team = battle[side], opposing = side === 'ally' ? battle.foe : battle.ally
  const nextTurn = completedTurns(battle) + 1
  const counters = tier === 'master' ? seenSlots(team, opposing)
    .filter(slot => slot !== opposing.active && opposing.members[slot].hp > 0)
    .map(slot => visibleFighter(opposing, slot, catalog)) : []
  let best: {slot: number; margin: number} | undefined
  for (const [slot, member] of team.members.entries()) {
    if (slot === team.active || !member.hp) continue
    const left = team.switchedOutOn?.[slot]
    if (incomingType !== undefined && left && nextTurn - left <= 2) continue
    const candidate = ownFighter(battle, side, slot, catalog)
    // Predict the move chosen against the outgoing fighter. Judgment can change type on entry.
    const entry = incomingType === undefined ? 0 :
      forecast(target, candidate, resolveAttack(target, candidate, incomingType, false)).damage
    if (entry >= candidate.hp) continue
    candidate.hp -= entry
    const matchup = exchange(candidate, target)
    let margin = matchup.margin
    for (const counter of counters) {
      // A revealed counter must spend a turn switching in and take our predicted attack.
      const damage = forecast(candidate, counter, resolveAttack(candidate, counter, matchup.hit.moveType, false)).damage
      if (damage < counter.hp) margin = Math.min(margin, -exchange(counter, candidate, damage).margin)
    }
    if (!best || margin > best.margin) best = {slot, margin}
  }
  return best
}

export function replacementSlot(battle: BattleState, side: Side, auto: boolean, catalog: Species[]) {
  const team = battle[side], tier = aiTier(battle.opponent, side)
  if ((side === 'ally' && !auto) || tier === 'basic') return team.members.findIndex(member => member.hp > 0)
  const opposing = side === 'ally' ? battle.foe : battle.ally
  return bestBench(battle, side, tier, visibleFighter(opposing, opposing.active, catalog), catalog)?.slot ?? -1
}

// The caller supplies one decision roll. Neither previews nor matchup estimates advance the cursor.
export function aiMove(battle: BattleState, side: Side, roll: number, catalog = battleDex): Move {
  const team = battle[side], opposing = side === 'ally' ? battle.foe : battle.ally
  const tier = aiTier(battle.opponent, side)
  if (tier === 'basic') return basicMove(team, opposing, roll)
  const actor = ownFighter(battle, side, team.active, catalog), target = visibleFighter(opposing, opposing.active, catalog)
  const current = exchange(actor, target)
  let chargeGuard = false
  if (team.gauge >= 85) {
    const type = (side === 'ally' && battle.toolType) || actor.types[0]
    const ultimate = forecast(actor, target, resolveAttack(actor, target, type, true), true)
    const useful = ultimate.damage >= target.hp || ultimate.effectiveness > 1 || current.hit.damage === 0
    if (team.gauge === 100 && (tier === 'standard' || useful || (team.heldTurns ?? 0) >= 2)) return { type: 'ultimate' }
    chargeGuard = tier !== 'standard' && team.gauge < 100 && useful && current.reply.damage > 0
  }
  const finishesFirst = current.toKO === 1 && current.speed > 0
  const threatened = current.toFall === 1 && !finishesFirst
  const turns = completedTurns(battle)
  if (!finishesFirst && turns < 50 && (turns < 30 || threatened) &&
      !(turns > 0 && team.switchedOutOn?.includes(turns)) && (tier !== 'standard' || current.margin < 0)) {
    const bench = bestBench(battle, side, tier, target, catalog, current.reply.moveType)
    if (bench && (tier === 'standard' ? bench.margin > 0 : bench.margin >= current.margin + 2)) {
      return { type: 'switch', slot: bench.slot }
    }
  }
  if ((team.guardsLeft ?? GUARDS_PER_BATTLE) > 0 && !finishesFirst &&
      (chargeGuard || (threatened && (tier !== 'standard' || current.speed < 0)))) return { type: 'guard' }
  return { type: 'attack', moveType: current.hit.moveType }
}
