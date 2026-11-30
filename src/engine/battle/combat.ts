import { speciesIndex } from '../evolution.ts'
import { ANONYMOUS, subject } from './anonymous.ts'
import { typeNames } from '../environment.ts'
import { typeWeights } from '../odds.ts'
import type { GameState, Species, StatSpread } from '../types.ts'
import { attackCategory, statsFor, validIvs } from '../stats.ts'
import { allyIvs, battleDex, opponentIvs, resumeStats } from './stats.ts'
import { aiMove, completedTurns, replacementSlot, seenSlots, type Tier } from './ai.ts'
import { randomStream } from './random.ts'
import { BATTLE_LOG_LIMIT, GUARDS_PER_BATTLE } from './types.ts'
import { criticalChance, damageFor, endureChance, guardHeal } from './rules.ts'
import { attackOptions, bestAttack, initializeTypePools, resolveAttack, typePoolFor } from './matchup.ts'
import type { BattleAction, BattleEvent, BattleState, BattleView, Battler, Fighter, Move, Opponent, Side, Team, TeamMember } from './types.ts'

export function dominantToolType(recentTools: string[]): string | null {
  let best: string | null = null, highest = 0
  for (const [type, weight] of typeWeights({ recentTools })) {
    if (weight > highest) {
      highest = weight
      best = type
    }
  }
  return best
}

function makeTeam(party: TeamMember[], catalog: Species[], gauge: number, levelRule: BattleSetup['levelRule'],
    getIvs: (member: TeamMember, slot: number) => StatSpread): Team {
  if (party.length < 1 || party.length > 3) throw new RangeError('배틀 팀은 1~3마리로 구성해 주세요.')
  const members = party.map((member, slot) => {
    const { speciesId, friendship = 0, shiny, form, uid, ivs } = member
    const species = speciesIndex(catalog).byId.get(speciesId)
    if (!species || !Number.isInteger(member.level) || member.level < 1 || member.level > 100 ||
        !Number.isInteger(friendship) || friendship < 0 || friendship > 255 ||
        (ivs !== undefined && !validIvs(ivs))) throw new RangeError('배틀 팀 정보를 확인해 주세요.')
    const level = levelRule === 'fifty' ? 50 : member.level
    const spread = [...getIvs(member, slot)] as StatSpread
    const stats = statsFor(species, level, spread)
    return { speciesId, level, friendship, name: species.name, types: [...species.types], ivs: spread,
      stats, category: attackCategory(species), hp: stats[0], maxHp: stats[0],
      ...(uid !== undefined && { uid }), ...(shiny !== undefined && { shiny }), ...(form && { form }) }
  })
  const team = { members, active: 0, gauge, endured: false, guardsLeft: GUARDS_PER_BATTLE, seen: [0] }
  initializeTypePools(team)
  return team
}

export type BattleSetup = { id: string; ally: TeamMember[]; opponent: Opponent; seed: number; gauge?: number; recentTools?: string[]
  levelRule?: 'free' | 'fifty' }

export function startBattle(setup: BattleSetup, catalog: Species[]): BattleState {
  const { party, ...opponent } = setup.opponent
  const friend = opponent.mode === 'friend'
  const gauge = friend ? 0 : setup.gauge ?? 0
  if (!Number.isInteger(gauge) || gauge < 0 || gauge > 100) throw new RangeError('필살기 게이지를 확인해 주세요.')
  return { id: setup.id, opponent: structuredClone(opponent), ally: makeTeam(setup.ally, catalog, gauge, setup.levelRule, allyIvs),
    foe: makeTeam(party, catalog, 0, setup.levelRule, friend ? allyIvs : (member, slot) => member.ivs ?? opponentIvs(opponent, slot)),
    toolType: friend ? null : dominantToolType(setup.recentTools ?? []),
    rng: setup.seed >>> 0, seq: 0, turns: 0, phase: 'intro', auto: false, lastLine: opponent.lines.greeting }
}

function current(team: Team): Battler {
  return team.members[team.active]
}

function remaining(team: Team): number {
  return team.members.filter(member => member.hp > 0).length
}

function awaitingPlayerReplacement(state: BattleState) {
  return state.opponent.mode !== 'friend' && state.phase === 'turn' && !state.auto &&
    current(state.ally).hp === 0 && remaining(state.ally) > 1
}

export function displayFighter(team: Team, hostage: boolean, catalog?: Species[], slot = team.active): Fighter {
  const { speciesId, name, level, hp, maxHp, types, shiny, form, activeType = 'normal' } = team.members[slot]
  const pool = typePoolFor(team, slot)
  return { speciesId, name: (catalog && speciesIndex(catalog).byId.get(speciesId)?.name) ?? name, level, hp, maxHp,
    types: pool ? [activeType] : [...types], ...(pool && { typePool: [...pool], activeType }), ...(shiny !== undefined && { shiny }),
    ...(form && { form }), ...(hostage && { hostage: true }) }
}

export function toBattleView(battle: BattleState, catalog: Species[]): BattleView {
  const { id, phase, auto, seq, lastLine, opponent, ally, foe } = battle
  const options = attackOptions(ally, foe)
  function fighter(team: Team, target: Team, moves?: ReturnType<typeof attackOptions>): BattleView['ally'] {
    const view = displayFighter(team, team === foe && opponent.mode === 'anonymous' && !!current(team).uid, catalog)
    if (!view.typePool) return view
    const { moveType, effectiveness } = bestAttack(moves ?? attackOptions(team, target))
    return { ...view, bestAttack: { moveType, effectiveness } }
  }
  return { id, mode: opponent.mode, title: opponent.title, opponentName: opponent.name, opponentClass: opponent.className,
    ...(awaitingPlayerReplacement(battle) && { replacementChoices: ally.members.flatMap((member, slot) =>
      member.hp > 0 ? [{ slot, ...displayFighter(ally, false, catalog, slot) }] : []) }),
    ally: fighter(ally, foe, options), foe: fighter(foe, ally), allyRemaining: remaining(ally), foeRemaining: remaining(foe),
    moveHints: Object.fromEntries(options.map(({ moveType, effectiveness }) => [moveType, effectiveness])),
    gauge: ally.gauge, guardsLeft: ally.guardsLeft ?? GUARDS_PER_BATTLE, foeGuardsLeft: foe.guardsLeft ?? GUARDS_PER_BATTLE,
    lastLine, phase, auto, seq }
}

function other(side: Side): Side {
  return side === 'ally' ? 'foe' : 'ally'
}

export { aiMove } from './ai.ts'

function allowed(team: Team, move: Move): boolean {
  switch (move.type) {
    case 'attack': return (typePoolFor(team) ?? current(team).types).includes(move.moveType)
    case 'ultimate': return team.gauge === 100
    case 'switch': return Number.isInteger(move.slot) && move.slot !== team.active && (team.members[move.slot]?.hp ?? 0) > 0
    case 'guard': return (team.guardsLeft ?? GUARDS_PER_BATTLE) > 0
    default: return false
  }
}

const PRIORITY: Partial<Record<Move['type'], number>> = { switch: 2, guard: 1 }

function sendOut(battle: BattleState, slot: number, side: Side, suffix: string, turn = completedTurns(battle) + 1): BattleEvent {
  const team = battle[side], observer = battle[other(side)]
  const seen = observer.seen ??= seenSlots(observer, team)
  if (!seen.includes(slot)) seen.push(slot)
  team.switchedOutOn ??= team.members.map(() => 0)
  team.switchedOutOn[team.active] = turn
  team.active = slot
  const incoming = displayFighter(team, side === 'foe' && battle.opponent.mode === 'anonymous' && !!current(team).uid)
  return { kind: 'switch', side, line: incoming.name + suffix, incoming }
}

function shift(fighter: Battler, side: Side, type: string, events: BattleEvent[]) {
  if (fighter.activeType === type) return
  fighter.activeType = type
  events.push({ kind: 'shift', side, type, line: fighter.name + ', ' + typeNames[type] + ' 타입으로 변했어요!' })
}

function performMove(battle: BattleState, side: Side, move: Move, guarded: boolean, roll: () => number, events: BattleEvent[]) {
  const team = battle[side], targetTeam = battle[other(side)]
  const actor = current(team), target = current(targetTeam)
  if (move.type === 'switch') {
    events.push(sendOut(battle, move.slot, side, ' 교대!'))
    return
  }
  if (move.type === 'guard') {
    const heal = guardHeal(actor.hp, actor.maxHp)
    actor.hp += heal
    events.push({ kind: 'guard', side, heal, hp: actor.hp, line: actor.name + '의 방어!' + (heal ? ' HP +' + heal : '') })
    return
  }
  const ultimate = move.type === 'ultimate'
  if (side === 'foe' && battle.opponent.mode === 'anonymous' && actor.uid && roll() < ANONYMOUS.hesitate * actor.friendship / 255) {
    events.push({ kind: 'hesitate', side, line: actor.name + subject(actor.name, '은', '는') + ' 망설이고 있다…' })
    return
  }
  const requestedType = move.type === 'attack' ? move.moveType : (side === 'ally' && battle.toolType) || actor.types[0]
  const { moveType, effectiveness, defenseType } = resolveAttack(actor, target, requestedType, ultimate)
  if (actor.typePool) shift(actor, side, moveType, events)
  if (defenseType) shift(target, other(side), defenseType, events)
  if (ultimate) team.gauge = 0
  const critical = roll() < criticalChance(actor.friendship) && effectiveness > 0
  const physical = actor.category === 'physical'
  const attack = actor.stats![physical ? 1 : 3], defense = target.stats![physical ? 2 : 4]
  const damage = damageFor(actor.level, attack, defense, effectiveness, (85 + Math.floor(roll() * 16)) / 100, critical, guarded, ultimate)
  const endure = damage > 0 && damage >= target.hp && !targetTeam.endured && roll() < endureChance(target.friendship)
  const hp = Math.max(endure ? 1 : 0, target.hp - damage)
  const dealt = target.hp - hp
  target.hp = hp
  const line = actor.name + (ultimate ? '의 필살기! ' : '의 공격! ') + (effectiveness === 0 ? target.name + '에게는 효과가 없어요.' :
    guarded ? target.name + ', 방어로 막아냈어요!' :
    target.name + ' HP −' + dealt + (critical ? ' · 급소!' : ''))
  events.push({ kind: move.type, side, moveType, damage: dealt, critical, effectiveness, line })
  if (endure) {
    targetTeam.endured = true
    events.push({ kind: 'endure', side: other(side), line: target.name + ', 트레이너를 위해 HP 1로 버텼어요!' })
  }
  if (dealt > 0 && !hp) events.push({ kind: 'faint', side: other(side), line: target.name + ', 쓰러졌어요.' })
}

export type BattleTurnResult = { state: BattleState; events: BattleEvent[] }
type TurnMoves = Record<Side, Move>
type ReplacementPolicy = 'manual' | 'ai' | 'external'

function readyForTurn(state: BattleState) {
  return (state.phase === 'intro' || state.phase === 'turn') && current(state.ally).hp > 0 && current(state.foe).hp > 0
}

export function applyAction(previous: BattleState, action: BattleAction, catalog = battleDex, box?: GameState['box'],
    tiers?: Record<Side, Tier>): BattleTurnResult {
  if (awaitingPlayerReplacement(previous)) {
    if (action.type === 'replace') return applyReplacement(previous, 'ally', action.slot)
    if (action.type === 'setAuto' && action.enabled === true) {
      const slot = replacementSlot(previous, 'ally', true, catalog, tiers?.ally)
      const result = applyReplacement(previous, 'ally', slot)
      if (result.state !== previous) result.state.auto = true
      return result
    }
    return { state: previous, events: [] }
  }
  if (action.type === 'replace' || !readyForTurn(previous)) return { state: previous, events: [] }
  if (action.type === 'setAuto') return { state: typeof action.enabled !== 'boolean' || previous.auto === action.enabled ? previous :
    { ...previous, auto: action.enabled, seq: previous.seq + 1 }, events: [] }
  if (action.type !== 'auto' && !allowed(previous.ally, action)) return { state: previous, events: [] }
  const turn = prepareTurn(previous, catalog, box)
  const moves = { ally: action.type === 'auto' ? aiMove(turn.state, 'ally', turn.rng.next(), catalog, tiers?.ally) : action,
    foe: aiMove(turn.state, 'foe', turn.rng.next(), catalog, tiers?.foe) }
  return resolveTurn(turn, moves, catalog, tiers, action.type === 'auto' || previous.auto ? 'ai' : 'manual')
}

/** With external replacements, a fainted active with multiple reserves waits for applyReplacement. */
export function applyTurn(previous: BattleState, moves: TurnMoves, catalog = battleDex, tiers?: Record<Side, Tier>,
    options: { externalReplacements?: boolean } = {}): BattleTurnResult {
  if (!readyForTurn(previous) || !allowed(previous.ally, moves.ally) || !allowed(previous.foe, moves.foe)) {
    return { state: previous, events: [] }
  }
  return resolveTurn(prepareTurn(previous, catalog), moves, catalog, tiers, options.externalReplacements ? 'external' : previous.auto ? 'ai' : 'manual')
}

function prepareTurn(previous: BattleState, catalog: Species[], box?: GameState['box']) {
  const state = structuredClone(previous)
  for (const side of ['ally','foe'] as const) {
    state[side].seen ??= seenSlots(state[side], state[other(side)])
    initializeTypePools(state[side])
    for (const [slot, fighter] of state[side].members.entries()) {
      if (fighter.stats) continue
      const ivs = state.opponent.mode === 'friend' ? allyIvs(fighter) :
        side === 'foe' ? opponentIvs(state.opponent, slot) : allyIvs(box?.[fighter.uid!])
      resumeStats(fighter, speciesIndex(catalog).byId.get(fighter.speciesId)!, ivs)
    }
  }
  return { previous, state, rng: randomStream(state.rng) }
}

function resolveTurn({ previous, state, rng }: ReturnType<typeof prepareTurn>, moves: TurnMoves,
    catalog: Species[], tiers: Record<Side, Tier> | undefined, replacements: ReplacementPolicy): BattleTurnResult {
  const events: BattleEvent[] = []
  // Switches resolve before guards, and guards before attacks; speed only breaks ties.
  const allyPriority = PRIORITY[moves.ally.type] ?? 0, foePriority = PRIORITY[moves.foe.type] ?? 0
  const allySpeed = current(state.ally).stats![5], foeSpeed = current(state.foe).stats![5]
  const first: Side = allyPriority !== foePriority ? (allyPriority > foePriority ? 'ally' : 'foe') :
    (allySpeed === foeSpeed ? rng.next() < 0.5 : allySpeed > foeSpeed) ? 'ally' : 'foe'
  const second = other(first)
  for (const side of ['ally', 'foe'] as const) {
    if (moves[side].type === 'guard') state[side].guardsLeft = (state[side].guardsLeft ?? GUARDS_PER_BATTLE) - 1
  }
  // Guard blocks every hit for the entire turn, and a fainted battler's
  // replacement never gets its queued move.
  performMove(state, first, moves[first], moves[second].type === 'guard', rng.next, events)
  if (current(state[second]).hp > 0) performMove(state, second, moves[second], moves[first].type === 'guard', rng.next, events)
  for (const side of ['ally', 'foe'] as const) {
    const team = state[side]
    if (team.gauge === 100) team.heldTurns = Math.min(2, (team.heldTurns ?? 0) + 1)
    else delete team.heldTurns
    team.gauge = Math.min(100, team.gauge + 5 + (moves[side].type === 'guard' ? 10 : 0))
    if (current(team).hp > 0) continue
    const defer = replacements === 'external' || (replacements === 'manual' && side === 'ally' && state.opponent.mode !== 'friend')
    if (defer && remaining(team) > 1) continue
    const next = replacementSlot(state, side, replacements === 'ai', catalog, tiers?.[side])
    if (next !== -1) {
      events.push(sendOut(state, next, side, ', 출전!'))
    }
  }
  state.turns = completedTurns(previous) + 1
  state.phase = !remaining(state.foe) ? 'won' : !remaining(state.ally) ? 'lost' : 'turn'
  if (state.phase !== 'turn') {
    const won = state.phase === 'won'
    events.push({ kind: state.phase, side: won ? 'ally' : 'foe', line: (won ? '승리! ' : '패배. ') +
      state.opponent.name + ' “' + (won ? state.opponent.lines.defeat : state.opponent.lines.victory) + '”' })
  }
  logBattleTurn(previous, state, events)
  state.rng = rng.cursor()
  state.seq++
  return { state, events }
}

/** Completes a deferred switch at the end of the last turn, without spending another turn or roll. */
export function applyReplacement(previous: BattleState, side: Side, slot: number): BattleTurnResult {
  const team = previous[side]
  if (previous.phase !== 'turn' || current(team).hp > 0 || !allowed(team, { type: 'switch', slot })) {
    return { state: previous, events: [] }
  }
  const state = structuredClone(previous)
  const events = [sendOut(state, slot, side, ', 출전!', completedTurns(state))]
  logBattleTurn(previous, state, events)
  state.seq++
  return { state, events }
}

export function logBattleTurn(previous: BattleState, state: BattleState, events: BattleEvent[]) {
  const lines = events.flatMap(e => e.kind === 'exp' && e.levelLine ? [e.line, e.levelLine] : [e.line])
  state.lastLine = lines[lines.length - 1]
  state.log = [...(previous.log ?? [previous.lastLine]), ...lines].slice(-BATTLE_LOG_LIMIT)
}
