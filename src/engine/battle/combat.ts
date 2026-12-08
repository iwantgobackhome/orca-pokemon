import { speciesIndex } from '../evolution.ts'
import { AMBUSH_TIERS, ANONYMOUS, subject } from './anonymous.ts'
import { typeNames } from '../environment.ts'
import { typeWeights } from '../tools.ts'
import type { GameState, MegaStone, Species, StatSpread, ToolBaseline, ToolGroup, Weather } from '../types.ts'
import { formLine, nextForm, setForm, type FormTrigger } from './forms.ts'
import { attackCategory, statsFor, validIvs } from '../stats.ts'
import { allyIvs, battleDex, opponentIvs, resumeStats } from './stats.ts'
import { aiMove, completedTurns, replacementSlot, seenSlots, type Tier } from './ai.ts'
import { randomStream } from './random.ts'
import { abilityHeal, abilityHit, abilityName, changeStage, effectiveSpeed, resolveAbility, scrappyApplies, speciesAbility } from './abilities.ts'
import { BATTLE_LOG_LIMIT, GUARDS_PER_BATTLE } from './types.ts'
import { criticalChance, endureChance, guardHeal } from './rules.ts'
import { attackMatchup, attackOptions, bestAttack, combatTypes, initializeTypePools, resolveAttack, resolveUltimate, resonanceType, typePoolFor } from './matchup.ts'
import { availableMegas, battleSpecies, megaArtId, megaForm } from './mega.ts'
import type { BattleAction, BattleEvent, BattleState, BattleView, Battler, Fighter, Move, Opponent, Side, Team, TeamMember } from './types.ts'

export function dominantToolType(recentTools: ToolGroup[], toolBaseline?: ToolBaseline): string | null {
  let best: string | null = null, highest = 1
  for (const [type, weight] of typeWeights({ recentTools, toolBaseline })) {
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
    const ability = speciesAbility(speciesId)
    return { speciesId, level, friendship, name: species.name, types: [...species.types], ivs: spread, ...(ability && { ability }),
      stats, category: attackCategory(species), hp: stats[0], maxHp: stats[0],
      ...(uid !== undefined && { uid }), ...(shiny !== undefined && { shiny }), ...(form && { form }) }
  })
  const team = { members, active: 0, gauge, endured: false, guardsLeft: GUARDS_PER_BATTLE, seen: [0] }
  initializeTypePools(team)
  return team
}

export type BattleSetup = { id: string; ally: TeamMember[]; opponent: Opponent; seed: number; gauge?: number; recentTools?: ToolGroup[]; toolBaseline?: ToolBaseline
  levelRule?: 'free' | 'fifty'; weather?: Weather }

export function startBattle(setup: BattleSetup, catalog: Species[]): BattleState {
  const { party, ...opponent } = setup.opponent
  const friend = opponent.mode === 'friend'
  const gauge = friend ? 0 : setup.gauge ?? 0
  if (!Number.isInteger(gauge) || gauge < 0 || gauge > 100) throw new RangeError('필살기 게이지를 확인해 주세요.')
  const state: BattleState = { id: setup.id, opponent: structuredClone(opponent), ally: makeTeam(setup.ally, catalog, gauge, setup.levelRule, allyIvs),
    foe: makeTeam(party, catalog, 0, setup.levelRule, friend ? allyIvs : (member, slot) => member.ivs ?? opponentIvs(opponent, slot)),
    toolType: friend ? null : dominantToolType(setup.recentTools ?? [], setup.toolBaseline), ...(!friend && setup.weather && {weather:setup.weather}),
    rng: setup.seed >>> 0, seq: 0, turns: 0, phase: 'intro', auto: false, lastLine: opponent.lines.greeting }
  for (const side of ['ally','foe'] as const) {
    changeForm(state, side, 'entry')
    if (current(state[side]).ability === 'intimidate') current(state[other(side)]).attackStage = -1
  }
  return state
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
  const { speciesId, name, level, hp, maxHp, types, shiny, form, mega, activeType = 'normal' } = team.members[slot]
  const pool = typePoolFor(team, slot)
  const ability = team.members[slot].ability ?? speciesAbility(speciesId, mega)
  const displayName = mega || !catalog ? name : speciesIndex(catalog).byId.get(speciesId)?.name ?? name
  return { speciesId, name: displayName, level, hp, maxHp,
    types: pool ? [activeType] : [...types], ...(pool && { typePool: [...pool], activeType }), ...(shiny !== undefined && { shiny }),
    ...(form && { form }), ...(mega && { mega, megaArtId: megaArtId(speciesId, mega, form) }),
    ...(team.members[slot].battleForm && {battleForm:team.members[slot].battleForm}),
    ...(hostage && { hostage: true }), ...(ability && { ability, abilityName: abilityName(ability) }) }
}

export function toBattleView(battle: BattleState, catalog: Species[], owner?: Pick<GameState, 'box' | 'keyStone'>): BattleView {
  const { id, phase, auto, seq, lastLine, opponent, ally, foe } = battle
  const options = attackOptions(ally, foe)
  const target = combatTypes(foe), tool = resonanceType(battle, 'ally')
  const { moveType, effectiveness, resonant } = resolveUltimate(combatTypes(ally), target, tool)
  const megaOptions = availableMegas(battle, owner?.box, owner?.keyStone).map(({ stone, name, types, ability }) => {
    const actor = { types, ability: ability ?? undefined }
    const hit = resolveUltimate(actor, target, tool)
    return { stone, name, types: [...types], moveHints: Object.fromEntries(types.map(type =>
      [type, attackMatchup(type, target, false, actor.ability).effectiveness])),
      ultimateHint: { moveType: hit.moveType, effectiveness: hit.effectiveness, resonant: hit.resonant } }
  })
  function fighter(team: Team, target: Team, moves?: ReturnType<typeof attackOptions>): BattleView['ally'] {
    const view = displayFighter(team, team === foe && opponent.mode === 'anonymous' && !!current(team).uid, catalog)
    if (!view.typePool) return view
    const { moveType, effectiveness } = bestAttack(moves ?? attackOptions(team, target))
    return { ...view, bestAttack: { moveType, effectiveness } }
  }
  return { id, mode: opponent.mode, title: opponent.title, opponentName: opponent.name, opponentClass: opponent.className,
    ...(battle.weather && {weather:battle.weather}),
    ...(phase === 'intro' && (current(ally).battleForm || current(foe).battleForm) && {openingForms:{
      ...(current(ally).battleForm && {ally:formLine(current(ally))}), ...(current(foe).battleForm && {foe:formLine(current(foe))})}}),
    ...(opponent.mode === 'anonymous' && { tier: opponent.tier ?? 'high', tierLabel: AMBUSH_TIERS[opponent.tier ?? 'high'].label }),
    ...(awaitingPlayerReplacement(battle) && { replacementChoices: ally.members.flatMap((member, slot) =>
      member.hp > 0 ? [{ slot, ...displayFighter(ally, false, catalog, slot) }] : []) }),
    ally: fighter(ally, foe, options), foe: fighter(foe, ally), allyRemaining: remaining(ally), foeRemaining: remaining(foe),
    moveHints: Object.fromEntries(options.map(({ moveType, effectiveness }) => [moveType, effectiveness])),
    ultimateHint: { moveType, effectiveness, resonant }, ...(megaOptions.length && { megaOptions }),
    gauge: ally.gauge, guardsLeft: ally.guardsLeft ?? GUARDS_PER_BATTLE, foeGuardsLeft: foe.guardsLeft ?? GUARDS_PER_BATTLE,
    lastLine, phase, auto, seq }
}

function other(side: Side): Side {
  return side === 'ally' ? 'foe' : 'ally'
}

export function changeForm(battle: BattleState, side: Side, trigger: FormTrigger, events?: BattleEvent[]) {
  const team = battle[side], fighter = current(team)
  const id = nextForm(fighter, trigger, battle.weather, !!team.switchedOutOn?.[team.active])
  if (id === fighter.battleForm) return
  setForm(fighter, battleDex[fighter.speciesId - 1], id)
  initializeTypePools(team)
  events?.push({kind:'form', side, incoming:displayFighter(team, side === 'foe' && !!fighter.uid && battle.opponent.mode === 'anonymous'),
    line:formLine(fighter, trigger === 'broken')})
}

export { aiMove } from './ai.ts'

function allowed(team: Team, move: Move, attackTypes?: string[]): boolean {
  switch (move.type) {
    case 'attack': return (attackTypes ?? typePoolFor(team) ?? current(team).types).includes(move.moveType)
    case 'ultimate': return team.gauge === 100
    case 'switch': return Number.isInteger(move.slot) && move.slot !== team.active && (team.members[move.slot]?.hp ?? 0) > 0
    case 'guard': return (team.guardsLeft ?? GUARDS_PER_BATTLE) > 0
    default: return false
  }
}

const PRIORITY: Partial<Record<Move['type'], number>> = { switch: 2, guard: 1 }

function activate(fighter: Battler, side: Side, caption: string, heal?: number): BattleEvent {
  return { kind: 'ability', side, ability: fighter.ability!, line: fighter.name + '의 ' + abilityName(fighter.ability) + '! ' + caption,
    ...(heal && { heal, hp: fighter.hp }) }
}

function intimidate(battle: BattleState, side: Side, events: BattleEvent[], opening = false) {
  const actor = current(battle[side]), target = current(battle[other(side)])
  if (actor.ability !== 'intimidate' || !target.hp || target.attackStage === -6) return
  // The opening stage is visible as soon as teams are sent out, including to relay autoMove.
  target.attackStage = opening ? -1 : changeStage(target.attackStage, -1)
  events.push(activate(actor, side, target.name + '의 공격이 떨어졌어요.'))
}

function sendOut(battle: BattleState, slot: number, side: Side, suffix: string, events: BattleEvent[], turn = completedTurns(battle) + 1) {
  const team = battle[side], observer = battle[other(side)]
  const outgoing = current(team)
  if (outgoing.hp && outgoing.ability === 'regenerator') {
    const heal = abilityHeal(outgoing, 3)
    outgoing.hp += heal
    if (heal) events.push(activate(outgoing, side, 'HP +' + heal, heal))
  }
  delete outgoing.attackStage
  delete outgoing.speedStage
  delete outgoing.flashFire
  delete outgoing.absorbUsed
  const seen = observer.seen ??= seenSlots(observer, team)
  if (!seen.includes(slot)) seen.push(slot)
  team.switchedOutOn ??= team.members.map(() => 0)
  team.switchedOutOn[team.active] = turn
  team.active = slot
  const entrant = current(team)
  if (!entrant.ability) resolveAbility(entrant)
  const incoming = displayFighter(team, side === 'foe' && battle.opponent.mode === 'anonymous' && !!current(team).uid)
  events.push({ kind: 'switch', side, line: incoming.name + suffix, incoming })
  changeForm(battle, side, 'entry', events)
  intimidate(battle, side, events)
  if (side === 'foe') evolveLegend(battle, events)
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
    sendOut(battle, move.slot, side, ' 교대!', events)
    return
  }
  if (move.type === 'guard') {
    changeForm(battle, side, 'guard', events)
    const heal = guardHeal(actor.hp, actor.maxHp)
    actor.hp += heal
    events.push({ kind: 'guard', side, heal, hp: actor.hp, line: actor.name + '의 방어!' + (heal ? ' HP +' + heal : '') })
    changeForm(battle, side, 'hp', events)
    return
  }
  const ultimate = move.type === 'ultimate'
  if (side === 'foe' && battle.opponent.mode === 'anonymous' && actor.uid && roll() < ANONYMOUS.hesitate * actor.friendship / 255) {
    events.push({ kind: 'hesitate', side, line: actor.name + subject(actor.name, '은', '는') + ' 망설이고 있다…' })
    return
  }
  changeForm(battle, side, 'attack', events)
  const matchup = ultimate ? resolveUltimate(actor, target, resonanceType(battle, side)) : resolveAttack(actor, target,
    actor.typePool || actor.types.includes(move.moveType) ? move.moveType : actor.types[0])
  const { moveType, effectiveness, defenseType } = matchup
  if (actor.typePool) shift(actor, side, moveType, events)
  if (defenseType) shift(target, other(side), defenseType, events)
  if (ultimate) team.gauge = team.publicCharge = 0
  const critical = roll() < criticalChance(actor.friendship) && effectiveness > 0
  const physical = actor.category === 'physical'
  const attack = actor.stats![physical ? 1 : 3], defense = target.stats![physical ? 2 : 4]
  const hit = abilityHit(actor, target, physical, attack, defense, moveType, effectiveness,
    (85 + Math.floor(roll() * 16)) / 100, critical, guarded, ultimate, matchup.resonant)
  const damage = hit.damage
  const endure = !hit.broken && damage > 0 && damage >= target.hp && !targetTeam.endured && roll() < endureChance(target.friendship)
  const hp = Math.max(endure ? 1 : 0, target.hp - damage)
  const dealt = target.hp - hp
  target.hp = hp
  const line = actor.name + (ultimate ? '의 필살기! ' : '의 공격! ') + (effectiveness === 0 ? target.name + '에게는 효과가 없어요.' :
    guarded ? (ultimate ? '방어를 뚫었다! HP −' + dealt : target.name + ', 방어로 막아냈어요!') :
    target.name + ' HP −' + dealt + (critical && !hit.broken ? ' · 급소!' : ''))
  events.push({ kind: move.type, side, moveType, damage: dealt, critical:critical && !hit.broken, effectiveness, line })
  if (hit.broken || target.hp > 0) changeForm(battle, other(side), hit.broken ? 'broken' : 'hp', events)
  if (hit.immune && (hit.absorbs || target.ability === 'levitate' || (target.ability === 'flash-fire' && !target.flashFire))) {
    if (hit.absorbs) target.absorbUsed = true
    target.hp += hit.heal
    if (target.ability === 'flash-fire') target.flashFire = true
    const caption = hit.heal ? 'HP +' + hit.heal : target.ability === 'flash-fire' ? '불꽃 기술이 강해졌어요.' : '공격을 흘려냈어요.'
    events.push(activate(target, other(side), caption, hit.heal))
  }
  if (hit.offense || (!ultimate && dealt && scrappyApplies(actor.ability, moveType, defenseType ? [defenseType] : target.types))) {
    events.push(activate(actor, side, '공격에 힘을 실었어요.'))
  }
  if (hit.defense) events.push(activate(target, other(side), target.ability === 'dry-skin' ? '불꽃 피해가 커졌어요.' : '피해를 줄였어요.'))
  if (hit.sturdy) events.push(activate(target, other(side), 'HP 1로 버텼어요!'))
  if (endure) {
    targetTeam.endured = true
    events.push({ kind: 'endure', side: other(side), line: target.name + ', 트레이너를 위해 HP 1로 버텼어요!' })
  }
  if (dealt > 0 && !hp) {
    events.push({ kind: 'faint', side: other(side), line: target.name + ', 쓰러졌어요.' })
    if (actor.ability === 'moxie' && actor.attackStage !== 6) {
      actor.attackStage = changeStage(actor.attackStage, 1)
      events.push(activate(actor, side, '공격이 올랐어요.'))
    }
  }
}

export type BattleTurnResult = { state: BattleState; events: BattleEvent[] }
type TurnMoves = Record<Side, Move>
type ReplacementPolicy = 'manual' | 'ai' | 'external'

function readyForTurn(state: BattleState) {
  return (state.phase === 'intro' || state.phase === 'turn') && current(state.ally).hp > 0 && current(state.foe).hp > 0
}

function setMega(fighter: Battler, base: Species, mega?: MegaStone) {
  const species = battleSpecies(base, mega, fighter.form)
  const stats = statsFor(species, fighter.level, fighter.ivs!)
  // Preserve legacy HP offsets and the HP fraction when the form changes base HP.
  const maxHp = fighter.maxHp + stats[0] - fighter.stats![0]
  if (fighter.hp) fighter.hp = Math.max(1, Math.round(fighter.hp * maxHp / fighter.maxHp))
  Object.assign(fighter, { name: species.name, types: [...species.types], stats, category: attackCategory(species), maxHp })
  if (mega) fighter.mega = mega
  else delete fighter.mega
  if (mega) {
    const ability = megaForm(base.id, mega, fighter.form)?.ability
    if (ability) fighter.ability = ability
    else delete fighter.ability
  } else resolveAbility(fighter)
  delete fighter.flashFire
  delete fighter.absorbUsed
}

function evolveMega(battle: BattleState, side: Side, stone: MegaStone, events: BattleEvent[], catalog: Species[]) {
  const actor = current(battle[side]), base = speciesIndex(catalog).byId.get(actor.speciesId)!
  setMega(actor, base, stone)
  initializeTypePools(battle[side])
  events.push({ kind:'mega', side, incoming:displayFighter(battle[side],false), line:'메가진화! ' + base.name + ' → ' + actor.name })
  intimidate(battle, side, events)
}

function evolveLegend(battle: BattleState, events: BattleEvent[]) {
  if (battle.opponent.mode === 'legend' && battle.opponent.signatureMega === current(battle.foe).speciesId &&
      !battle.foe.members.some(member => member.mega)) evolveMega(battle,'foe','mega',events,battleDex)
}

export function applyAction(previous: BattleState, action: BattleAction, catalog = battleDex, box?: GameState['box'],
    tiers?: Record<Side, Tier>, keyStone?: GameState['keyStone']): BattleTurnResult {
  const form = 'mega' in action ? availableMegas(previous, box, keyStone).find(form => form.stone === action.mega) : undefined
  if ('mega' in action && (!form || !['attack','guard','ultimate'].includes(action.type))) return { state: previous, events: [] }
  if (awaitingPlayerReplacement(previous)) {
    if (action.type === 'replace') return applyReplacement(previous, 'ally', action.slot, box)
    if (action.type === 'setAuto' && action.enabled === true) {
      const slot = replacementSlot(previous, 'ally', true, catalog, tiers?.ally)
      const result = applyReplacement(previous, 'ally', slot, box)
      if (result.state !== previous) result.state.auto = true
      return result
    }
    return { state: previous, events: [] }
  }
  if (action.type === 'replace' || !readyForTurn(previous)) return { state: previous, events: [] }
  if (action.type === 'setAuto') return { state: typeof action.enabled !== 'boolean' || previous.auto === action.enabled ? previous :
    { ...previous, auto: action.enabled, seq: previous.seq + 1 }, events: [] }
  if (action.type !== 'auto' && !allowed(previous.ally, action, form?.types)) return { state: previous, events: [] }
  const turn = prepareTurn(previous, catalog, box)
  const moves = { ally: action.type === 'auto' ? aiMove(turn.state, 'ally', turn.rng.next(), catalog, tiers?.ally) : action,
    foe: aiMove(turn.state, 'foe', turn.rng.next(), catalog, tiers?.foe) }
  if (form) evolveMega(turn.state,'ally',form.stone,turn.events,catalog)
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

function restoreFighterStats(state: BattleState, side: Side, slot: number, catalog: Species[], box?: GameState['box']) {
  const fighter = state[side].members[slot]
  if (fighter.stats) return
  const ivs = state.opponent.mode === 'friend' ? allyIvs(fighter) :
    side === 'foe' ? opponentIvs(state.opponent, slot) : allyIvs(box?.[fighter.uid!])
  resumeStats(fighter, speciesIndex(catalog).byId.get(fighter.speciesId)!, ivs)
}

function prepareTurn(previous: BattleState, catalog: Species[], box?: GameState['box']) {
  const state = structuredClone(previous)
  const events: BattleEvent[] = []
  for (const side of ['ally','foe'] as const) {
    state[side].seen ??= seenSlots(state[side], state[other(side)])
    initializeTypePools(state[side])
    for (const [slot, fighter] of state[side].members.entries()) {
      const legacy = !fighter.ability
      if (legacy) resolveAbility(fighter)
      restoreFighterStats(state, side, slot, catalog, box)
      if (slot === state[side].active && fighter.ability) changeForm(state, side, legacy ? 'entry' : 'hp', events)
    }
  }
  if (state.phase === 'intro') for (const side of ['ally','foe'] as const) intimidate(state, side, events, true)
  evolveLegend(state, events)
  return { previous, state, events, rng: randomStream(state.rng) }
}

function resolveTurn({ previous, state, events, rng }: ReturnType<typeof prepareTurn>, moves: TurnMoves,
    catalog: Species[], tiers: Record<Side, Tier> | undefined, replacements: ReplacementPolicy): BattleTurnResult {
  // Switches resolve before guards, and guards before attacks; speed only breaks ties.
  const allyPriority = PRIORITY[moves.ally.type] ?? 0, foePriority = PRIORITY[moves.foe.type] ?? 0
  const speed = (team: Team) => effectiveSpeed(current(team).stats![5], current(team))
  const allySpeed = speed(state.ally), foeSpeed = speed(state.foe)
  const first: Side = allyPriority !== foePriority ? (allyPriority > foePriority ? 'ally' : 'foe') :
    (allySpeed === foeSpeed ? rng.next() < 0.5 : allySpeed > foeSpeed) ? 'ally' : 'foe'
  const second = other(first)
  for (const side of ['ally', 'foe'] as const) {
    if (moves[side].type === 'guard') state[side].guardsLeft = (state[side].guardsLeft ?? GUARDS_PER_BATTLE) - 1
  }
  // A fainted battler's replacement never gets its queued move.
  performMove(state, first, moves[first], moves[second].type === 'guard', rng.next, events)
  if (current(state[second]).hp > 0) performMove(state, second, moves[second], moves[first].type === 'guard', rng.next, events)
  for (const side of ['ally', 'foe'] as const) {
    const team = state[side]
    if (team.gauge === 100) team.heldTurns = Math.min(2, (team.heldTurns ?? 0) + 1)
    else delete team.heldTurns
    const charge = moves[side].type === 'guard' ? 15 : 5
    team.gauge = Math.min(100, team.gauge + charge)
    // Only charge earned in sight of the opponent counts toward its guard forecast.
    team.publicCharge = Math.min(100, (team.publicCharge ?? 0) + charge)
    const active = current(team)
    if (active.hp > 0) {
      if (moves[side].type !== 'switch' && active.ability === 'speed-boost' && active.speedStage !== 6) {
        active.speedStage = changeStage(active.speedStage, 1)
        events.push(activate(active, side, '스피드가 올랐어요.'))
      }
      continue
    }
    const defer = replacements === 'external' || (replacements === 'manual' && side === 'ally' && state.opponent.mode !== 'friend')
    if (defer && remaining(team) > 1) continue
    const next = replacementSlot(state, side, replacements === 'ai', catalog, tiers?.[side])
    if (next !== -1) {
      sendOut(state, next, side, ', 출전!', events)
    }
  }
  state.turns = completedTurns(previous) + 1
  state.phase = !remaining(state.foe) ? 'won' : !remaining(state.ally) ? 'lost' : 'turn'
  if (state.phase !== 'turn') {
    for (const team of [state.ally,state.foe]) {
      const transformed = team.members.find(fighter => fighter.mega)
      if (transformed) {
        setMega(transformed, speciesIndex(catalog).byId.get(transformed.speciesId)!)
        initializeTypePools(team)
      }
    }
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
export function applyReplacement(previous: BattleState, side: Side, slot: number, box?: GameState['box']): BattleTurnResult {
  const team = previous[side]
  if (previous.phase !== 'turn' || current(team).hp > 0 || !allowed(team, { type: 'switch', slot })) {
    return { state: previous, events: [] }
  }
  const state = structuredClone(previous)
  const events: BattleEvent[] = []
  restoreFighterStats(state, side, slot, battleDex, box)
  sendOut(state, slot, side, ', 출전!', events, completedTurns(state))
  logBattleTurn(previous, state, events)
  state.seq++
  return { state, events }
}

export function logBattleTurn(previous: BattleState, state: BattleState, events: BattleEvent[]) {
  const lines = events.flatMap(e => e.kind === 'exp' && e.levelLine ? [e.line, e.levelLine] : [e.line])
  state.lastLine = lines[lines.length - 1]
  state.log = [...(previous.log ?? [previous.lastLine]), ...lines].slice(-BATTLE_LOG_LIMIT)
}
