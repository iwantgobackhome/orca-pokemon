import { speciesIndex } from '../evolution.ts'
import { attackCategory, statsFor } from '../stats.ts'
import type { Species, StatSpread, Weather } from '../types.ts'
import { formSpecies, nextForm, setForm, type FormTrigger } from './forms.ts'
import { attackMatchup, attackOptions, bestAttack, combatTypes, resolveAttack, resolveUltimate, resonanceType, type CombatTypes } from './matchup.ts'
import { abilityHit, afterIntimidate, arenaOf, attackType, canTrace, effectiveSpeed, extraMoveTypes, type Arena } from './abilities.ts'
import { guardHeal } from './rules.ts'
import { AMBUSH_TIERS } from './anonymous.ts'
import { battleDex, opponentIvs } from './stats.ts'
import { battleSpecies } from './mega.ts'
import { finalLegendId } from './legends.ts'
import { GUARDS_PER_BATTLE, type BattleState, type Battler, type Move, type Opponent, type Side, type Team } from './types.ts'

export type Tier = 'basic' | 'standard' | 'expert' | 'master'
const neutralIvs: StatSpread = [15,15,15,15,15,15]

export function aiTier(opponent: Pick<Opponent, 'mode' | 'difficulty' | 'tier'> & { id?: string }, side: Side): Tier {
  if (side === 'ally') return 'standard'
  if (opponent.mode === 'anonymous') return AMBUSH_TIERS[opponent.tier ?? 'high'].ai
  if (opponent.mode === 'legend') return opponent.id === finalLegendId ? 'expert' : 'master'
  if (opponent.mode === 'elite' || opponent.mode === 'champion' || opponent.mode === 'hall') return 'expert'
  return opponent.mode === 'trainer' && opponent.difficulty === 'easy' ? 'basic' : 'standard'
}

// A pre-strategy save has no exact turn counter. seq also includes gauge updates and auto toggles.
export function completedTurns(battle: BattleState) {
  return battle.turns ?? (battle.phase === 'intro' ? 0 : battle.seq)
}

export function seenSlots(observer: Team, opposing: Team) {
  return observer.seen ?? opposing.members.flatMap((fighter, i) => i === opposing.active || fighter.hp < fighter.maxHp ? [i] : [])
}

type Fighter = CombatTypes & ReturnType<typeof publicEffects> & { arena:Arena; species: Species; ivs: StatSpread; battleForm?: number
  level: number; hp: number; maxHp: number; stats: StatSpread; category: 'physical' | 'special' }

// The opposing stats are estimated from the species. Stages and on-field activations are public.
function publicEffects(member: Battler) {
  const {attackStage, defenseStage, spAttackStage, spDefenseStage, speedStage, status, flashFire, absorbUsed} = member
  return {attackStage, defenseStage, spAttackStage, spDefenseStage, speedStage, status, flashFire, absorbUsed}
}
function visibleFighter(team: Team, slot: number, catalog: Species[], arena: Arena): Fighter {
  const { speciesId, mega, form, battleForm, level, hp, maxHp } = team.members[slot]
  const species = battleSpecies(speciesIndex(catalog).byId.get(speciesId)!, mega, form)
  const current = formSpecies(species, battleForm)
  const category = attackCategory(current)
  return { ...combatTypes(team, slot), ...publicEffects(team.members[slot]), arena, species, battleForm, ivs:neutralIvs, level, hp, maxHp,
    stats:statsFor(current, level, neutralIvs), category }
}

function ownFighter(battle: BattleState, side: Side, slot: number, catalog: Species[]): Fighter {
  const team = battle[side], member = team.members[slot]
  const species = battleSpecies(speciesIndex(catalog).byId.get(member.speciesId)!, member.mega, member.form)
  const ivs = member.ivs ?? (side === 'foe' && battle.opponent.mode !== 'friend' ? opponentIvs(battle.opponent, slot) : neutralIvs)
  const current = formSpecies(species, member.battleForm)
  return { ...combatTypes(team, slot), species, ivs, battleForm:member.battleForm, level: member.level, hp: member.hp, maxHp: member.maxHp,
    ...publicEffects(member), arena:arenaOf(battle),
    stats: member.stats ?? statsFor(current, member.level, ivs), category:member.category ?? attackCategory(current) }
}

function projected(fighter: Fighter, trigger: FormTrigger, weather?: Weather, returning = false) {
  const id = nextForm(fighter, trigger, weather, returning)
  if (id === fighter.battleForm) return fighter
  const copy = {...fighter}
  setForm(copy, fighter.species, id)
  return copy
}

function forecast(actor: Fighter, target: Fighter, matchup: ReturnType<typeof attackMatchup>, ultimate = false, guarded = false) {
  actor = projected(actor, 'attack')
  const physical = actor.category === 'physical'
  const hit = (critical: boolean) => abilityHit(actor, target, physical, actor.stats[physical ? 1 : 3],
    target.stats[physical ? 2 : 4], attackType(matchup.moveType,actor.ability), matchup.effectiveness, 0.925, critical, guarded, ultimate, matchup.resonant,actor.arena,matchup.moveType)
  const normal = hit(false)
  // Price Sniper's occasional critical without reading the opposing friendship or rolling the PRNG.
  const chance = actor.ability === 'sniper' ? .1 : actor.ability === 'super-luck' ? .2 : 0
  const damage = chance ? normal.damage + chance * (hit(true).damage - normal.damage) : normal.damage
  return { ...matchup, damage: damage * (actor.status === 'paralysis' ? .75 : 1), heal: normal.heal, broken:normal.broken }
}

function strongestHit(actor: Fighter, target: Fighter) {
  const types = extraMoveTypes(actor.typePool ?? actor.types,actor.ability)
  const options = types.map(type => attackMatchup(type, target, false, actor.ability,actor.category))
  if (actor.typePool) return forecast(actor, target, bestAttack(options))
  const hits = options.map(option => forecast(actor, target, option))
  return hits.reduce((best, hit) => hit.damage - hit.heal > best.damage - best.heal ? hit : best)
}

function turnsToKO(hp: number, damage: number) {
  return damage === 0 ? Infinity : Math.ceil(hp / damage)
}

function exchange(actor: Fighter, target: Fighter) {
  const speed = Math.sign(effectiveSpeed(actor.stats[5], actor, actor.arena) - effectiveSpeed(target.stats[5], target,target.arena))
  const hit = strongestHit(actor, speed < 0 ? projected(target, 'attack') : target)
  const reply = strongestHit(target, speed >= 0 ? projected(actor, 'attack') : actor)
  const clock = (attacker: Fighter, defender: Fighter, first: typeof hit) => first.broken && defender.hp > first.damage
    ? 1 + turnsToKO(defender.hp - first.damage, strongestHit(attacker, projected(defender, 'broken')).damage)
    : turnsToKO(defender.hp, first.damage)
  const toKO = clock(actor, target, hit), toFall = clock(target, actor, reply)
  // One unit is one full attack. Speed settles equal KO clocks; mutual immunity is an even exchange.
  const margin = toFall === toKO ? (toKO === Infinity ? 0 : speed / 2) :
    Math.max(-20, Math.min(20, toFall - toKO)) + speed / 2
  return { hit, reply, margin, speed, toKO, toFall }
}

function basicMove(team: Team, opposing: Team, roll: number, healExtendsSurvival: boolean, canGuard: boolean): Move {
  const actor = team.members[team.active]
  if (canGuard && (actor.hp < 0.3 * actor.maxHp || healExtendsSurvival)) {
    if (roll < 0.3) return { type: 'guard' }
    roll = (roll - 0.3) / 0.7
  }
  const all = attackOptions(team, opposing)
  const usable = all.filter(option => option.effectiveness > 0)
  const options = usable.length ? usable : all
  const choice = roll < 0.2 ? options[Math.floor(roll / 0.2 * options.length)] : bestAttack(options)
  return { type: 'attack', moveType: choice.moveType }
}

function revealedCounters(battle: BattleState, side: Side, tier: Tier, catalog: Species[]) {
  if (tier !== 'master') return undefined
  const team = battle[side], opposing = side === 'ally' ? battle.foe : battle.ally
  return seenSlots(team, opposing)
    .filter(slot => slot !== opposing.active && opposing.members[slot].hp > 0)
    .map(slot => projected(visibleFighter(opposing, slot, catalog,arenaOf(battle)), 'entry', arenaOf(battle).weather, true))
}

// Net fraction of each fighter's full HP traded until the first KO. A slower fighter
// does not land its last hit, and an immunity cannot earn more than a whole KO.
function trade(actor: Fighter, target: Fighter, matchup: ReturnType<typeof exchange>, entryDamage = 0) {
  const {hit, reply, speed, toFall, toKO} = matchup
  if (!hit.damage && !reply.damage) return -entryDamage / actor.maxHp
  function netDamage(first: boolean) {
    const attacks = Math.min(toKO, first ? toFall : toFall - 1)
    const replies = Math.min(toFall, first ? toKO - 1 : toKO)
    const dealt = Math.min(target.hp, attacks * hit.damage)
    const lost = Math.min(actor.hp, entryDamage + replies * reply.damage)
    return dealt / target.maxHp - lost / actor.maxHp
  }
  return speed === 0 ? (netDamage(true) + netDamage(false)) / 2 : netDamage(speed > 0)
}

function masterScore(actor: Fighter, target: Fighter, matchup: ReturnType<typeof exchange>, counters: Fighter[], entryDamage?: number) {
  const stay = trade(actor, target, matchup, entryDamage)
  let worst = stay
  for (const counter of counters) {
    // If both sides switch, neither takes an entry hit. A staying fighter (or free
    // replacement already on the field) lands its intended attack on the counter.
    const enteringActor = onEntry(counter, actor)
    const incoming = forecast(enteringActor, counter, resolveAttack(enteringActor, counter, matchup.hit.moveType))
    const damage = entryDamage !== undefined ? 0 : incoming.damage - incoming.heal
    if (damage >= counter.hp) continue
    const after = projected({...counter, hp:counter.hp - damage}, entryDamage === undefined && incoming.broken ? 'broken' : 'hp')
    const response = damage / counter.maxHp + trade(enteringActor, after, exchange(enteringActor, after))
    worst = Math.min(worst, response)
  }
  return (3 * stay + worst) / 4
}

function onEntry(entrant: Fighter, opponent: Fighter): Fighter {
  return entrant.ability === 'intimidate' ? {...opponent,...afterIntimidate(opponent)} : opponent
}

function bestBench(battle: BattleState, side: Side, target: Fighter, catalog: Species[], counters: Fighter[] | undefined,
    incomingType?: string) {
  const team = battle[side], nextTurn = completedTurns(battle) + 1
  let best: {slot: number; score: number} | undefined
  for (const [slot, member] of team.members.entries()) {
    if (slot === team.active || !member.hp) continue
    const left = team.switchedOutOn?.[slot]
    if (incomingType !== undefined && left && nextTurn - left <= 2) continue
    const candidate = projected(ownFighter(battle, side, slot, catalog), 'entry', arenaOf(battle).weather, !!left)
    if (candidate.ability === 'trace' && canTrace(target.ability)) candidate.ability = target.ability
    if (candidate.ability === 'special-order') candidate.spAttackStage = 1
    if (candidate.ability === 'snow-warning') candidate.arena = {...candidate.arena,weather:'snow'}
    if (candidate.ability === 'electric-surge') candidate.arena = {...candidate.arena,electric:true}
    // Predict the move chosen against the outgoing fighter. Judgment can change type on entry.
    const opponent = onEntry(candidate, {...target,arena:candidate.arena})
    const incoming = incomingType === undefined ? undefined :
      forecast(opponent, candidate, resolveAttack(opponent, candidate, incomingType))
    const entry = incoming && incoming.damage - incoming.heal
    if (entry !== undefined && entry >= candidate.hp) continue
    const arrived = incoming ? projected({...candidate, hp:candidate.hp - (entry ?? 0)}, incoming.broken ? 'broken' : 'hp') : candidate
    const matchup = exchange(arrived, opponent)
    const score = counters ? masterScore(candidate, opponent, matchup, counters, entry) : matchup.margin
    if (!best || score > best.score) best = {slot, score}
  }
  return best
}

export function replacementSlot(battle: BattleState, side: Side, auto: boolean, catalog: Species[], tier = aiTier(battle.opponent, side)) {
  const team = battle[side]
  if ((side === 'ally' && !auto) || tier === 'basic') return team.members.findIndex(member => member.hp > 0)
  const opposing = side === 'ally' ? battle.foe : battle.ally
  return bestBench(battle, side, visibleFighter(opposing, opposing.active, catalog,arenaOf(battle)), catalog,
    revealedCounters(battle, side, tier, catalog))?.slot ?? -1
}

// The caller supplies one decision roll. Neither previews nor matchup estimates advance the cursor.
export function aiMove(battle: BattleState, side: Side, roll: number, catalog = battleDex, tier = aiTier(battle.opponent, side)): Move {
  const team = battle[side], opposing = side === 'ally' ? battle.foe : battle.ally
  const actor = ownFighter(battle, side, team.active, catalog), target = visibleFighter(opposing, opposing.active, catalog,arenaOf(battle))
  const current = exchange(actor, target)
  const healed = projected(projected({...actor, hp:actor.hp + guardHeal(actor.hp, actor.maxHp)}, 'guard'), 'hp')
  // Only count gauge earned through public actions. Coding charge and the opponent's move are private.
  const pierced = opposing.publicCharge === 100 ? forecast(target, healed, resolveUltimate(target, healed,null,target.arena), true, true).damage :
    target.ability === 'unseen-fist' || target.ability === 'piercing-drill' ? forecast(target,healed,resolveAttack(target,healed,current.reply.moveType),false,true).damage : 0
  const guardedHp = healed.hp - pierced
  const canGuard = (team.guardsLeft ?? GUARDS_PER_BATTLE) > 0 && guardedHp > 0
  const guardReply = healed.battleForm !== actor.battleForm || actor.ability === 'stance-change'
    ? strongestHit(target, healed).damage : current.reply.damage
  // Spend a guard if the heal lets the active fighter catch up in the damage race.
  const healExtendsSurvival = actor.hp <= actor.maxHp / 2 && current.toFall < current.toKO &&
    turnsToKO(guardedHp, guardReply) >= current.toKO
  let chargeGuard = false
  if (team.gauge >= 85) {
    const ultimate = forecast(actor, target, resolveUltimate(actor, target, resonanceType(battle, side),actor.arena), true)
    const useful = ultimate.damage > 0 && (ultimate.damage >= target.hp || ultimate.effectiveness > 1 || current.hit.damage === 0)
    if (team.gauge === 100 && ultimate.damage > 0 && !ultimate.broken && (tier === 'basic' || tier === 'standard' || useful || (team.heldTurns ?? 0) >= 2)) return { type: 'ultimate' }
    chargeGuard = tier !== 'standard' && team.gauge < 100 && useful && current.reply.damage > 0
  }
  if (tier === 'basic') return basicMove(team, opposing, roll, healExtendsSurvival, canGuard)
  const finishesFirst = current.toKO === 1 && current.speed > 0
  const threatened = current.toFall === 1 && !finishesFirst
  const turns = completedTurns(battle)
  // A mutual immunity can last several full gauge cycles (e.g. two Fluffy leads).
  // A healthy reserve with a winning matchup can enter without taking a normal hit.
  const mutualImmunity = current.hit.effectiveness === 0 && current.reply.effectiveness === 0
  if (!finishesFirst && turns < 50 && (turns < 30 || threatened) &&
      !(turns > 0 && team.switchedOutOn?.includes(turns)) && (tier !== 'standard' || current.margin < 0 || mutualImmunity)) {
    const counters = revealedCounters(battle, side, tier, catalog)
    const bench = bestBench(battle, side, target, catalog, counters, current.reply.moveType)
    const threshold = counters ? masterScore(actor, target, current, counters) + 0.2 : current.margin + 2
    if (bench && (tier === 'standard' ? bench.score > 0 : bench.score >= threshold)) {
      return { type: 'switch', slot: bench.slot }
    }
  }
  if (canGuard && !finishesFirst &&
      (healExtendsSurvival || chargeGuard || (threatened && (tier !== 'standard' || current.speed < 0)))) return { type: 'guard' }
  return { type: 'attack', moveType: current.hit.moveType }
}
