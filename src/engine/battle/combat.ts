import { formOf, regionalForm } from '../regional.ts'
import { speciesIndex } from '../evolution.ts'
import { AMBUSH_TIERS, ANONYMOUS, subject } from './anonymous.ts'
import { typeNames } from '../environment.ts'
import { typeWeights } from '../tools.ts'
import type { GameState, MegaStone, Species, StatSpread, ToolBaseline, ToolGroup, Weather } from '../types.ts'
import { formLine, nextForm, setForm, type FormTrigger } from './forms.ts'
import { attackCategory, statsFor, validIvs } from '../stats.ts'
import { allyIvs, battleDex, opponentIvs, resumeStats } from './stats.ts'
import { aiMove, completedTurns, opponentMega, replacementSlot, seenSlots, type Tier } from './ai.ts'
import { randomStream } from './random.ts'
import { abilityHeal, abilityHit, abilityName, afterIntimidate, arenaOf, attackType, canTrace, changeStage, effectiveSpeed, extraMoveTypes,
  highestStat, resolveAbility, scrappyApplies, speciesAbility, stageDelta, stageKeys, stageNames, statusImmune, statusName } from './abilities.ts'
import { BATTLE_LOG_LIMIT, GUARDS_PER_BATTLE } from './types.ts'
import { criticalChance, endureChance, guardHeal } from './rules.ts'
import { attackMatchup, attackOptions, bestAttack, combatTypes, initializeTypePools, resolveAttack, resolveUltimate, resonanceType, typePoolFor } from './matchup.ts'
import { availableMegas, battleSpecies, megaArtId, megaStats } from './mega.ts'
import type { BattleAction, BattleEvent, BattleState, BattleView, Battler, Fighter, Move, Opponent, Side, Stages, Status, Team, TeamMember, TurnAction } from './types.ts'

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
    const base = speciesIndex(catalog).byId.get(speciesId)
    if (!base || !Number.isInteger(member.level) || member.level < 1 || member.level > 100 ||
        !Number.isInteger(friendship) || friendship < 0 || friendship > 255 ||
        (ivs !== undefined && !validIvs(ivs))) throw new RangeError('배틀 팀 정보를 확인해 주세요.')
    const species = formOf(base, form)
    const level = levelRule === 'fifty' ? 50 : member.level
    const spread = [...getIvs(member, slot)] as StatSpread
    const stats = statsFor(species, level, spread)
    const ability = species.ability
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
  const friend = opponent.mode === 'friend' || opponent.mode === 'hall'
  const gauge = friend ? 0 : setup.gauge ?? 0
  if (!Number.isInteger(gauge) || gauge < 0 || gauge > 100) throw new RangeError('필살기 게이지를 확인해 주세요.')
  const state: BattleState = { id: setup.id, opponent: structuredClone(opponent), ally: makeTeam(setup.ally, catalog, gauge, setup.levelRule, allyIvs),
    foe: makeTeam(party, catalog, 0, setup.levelRule, friend ? allyIvs : (member, slot) => member.ivs ?? opponentIvs(opponent, slot)),
    toolType: friend ? null : dominantToolType(setup.recentTools ?? [], setup.toolBaseline), ...(!friend && setup.weather && {weather:setup.weather}),
    rng: setup.seed >>> 0, seq: 0, turns: 0, phase: 'intro', auto: false, lastLine: opponent.lines.greeting }
  for (const side of ['ally','foe'] as const) {
    changeForm(state, side, 'entry')
    entryAbility(state, side, [], true)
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
  const ability = team.members[slot].ability ?? speciesAbility(speciesId, mega, form)
  const species = catalog ? speciesIndex(catalog).byId.get(speciesId) : battleDex[speciesId - 1]
  const artId = species && regionalForm(species, form)?.artId
  const displayName = mega || !species ? name : formOf(species, form).name
  return { speciesId, name: displayName, level, hp, maxHp, ...(artId && { artId }),
    types: pool ? [activeType] : team.members[slot].proteanType ? [team.members[slot].proteanType!] : [...types], ...(pool && { typePool: [...pool], activeType }), ...(shiny !== undefined && { shiny }),
    ...(form && { form }), ...(mega && { mega, megaArtId: megaArtId(speciesId, mega, form) }),
    ...(team.members[slot].battleForm && {battleForm:team.members[slot].battleForm}),
    ...(hostage && { hostage: true }), ...(ability && { ability, abilityName: abilityName(ability) }) }
}

export function toBattleView(battle: BattleState, catalog: Species[], owner?: Pick<GameState, 'box' | 'keyStone'>): BattleView {
  const { id, phase, auto, seq, lastLine, opponent, ally, foe } = battle
  const options = attackOptions(ally, foe)
  const target = combatTypes(foe), tool = resonanceType(battle, 'ally')
  const actorTypes = {...combatTypes(ally), category:current(ally).category}
  const { moveType, effectiveness, resonant } = resolveUltimate(actorTypes, target, tool,arenaOf(battle))
  const megaOptions = availableMegas(battle, owner?.box, owner?.keyStone).map(({ stone, name, types, ability, stats }) => {
    const actor = { types, ability: ability ?? undefined, category:attackCategory({stats}) }
    const hit = resolveUltimate({...actor,hp:current(ally).hp,maxHp:current(ally).maxHp}, target, tool,arenaOf(battle))
    return { stone, name, types: [...types], ...(actor.ability && {ability:actor.ability}), moveHints: Object.fromEntries(extraMoveTypes(types,actor.ability).map(type =>
      [type, attackMatchup(type, target, false, actor.ability,actor.category).effectiveness])),
      ultimateHint: { moveType: attackType(hit.moveType,actor.ability), effectiveness: hit.effectiveness, resonant: hit.resonant } }
  })
  function fighter(team: Team, target: Team, moves?: ReturnType<typeof attackOptions>): BattleView['ally'] {
    const view = displayFighter(team, team === foe && opponent.mode === 'anonymous' && !!current(team).uid, catalog)
    if (!view.typePool) return view
    const { moveType, effectiveness } = bestAttack(moves ?? attackOptions(team, target))
    return { ...view, bestAttack: { moveType, effectiveness } }
  }
  return { id, mode: opponent.mode, title: opponent.title, opponentName: opponent.name, opponentClass: opponent.className,
    ...(arenaOf(battle).weather && {weather:arenaOf(battle).weather}),
    ...(phase === 'intro' && (current(ally).battleForm || current(foe).battleForm) && {openingForms:{
      ...(current(ally).battleForm && {ally:formLine(current(ally))}), ...(current(foe).battleForm && {foe:formLine(current(foe))})}}),
    ...(opponent.mode === 'anonymous' && { tier: opponent.tier ?? 'high', tierLabel: AMBUSH_TIERS[opponent.tier ?? 'high'].label }),
    ...(awaitingPlayerReplacement(battle) && { replacementChoices: ally.members.flatMap((member, slot) =>
      member.hp > 0 ? [{ slot, ...displayFighter(ally, false, catalog, slot) }] : []) }),
    ally: fighter(ally, foe, options), foe: fighter(foe, ally), allyRemaining: remaining(ally), foeRemaining: remaining(foe),
    moveHints: Object.fromEntries(options.map(({ moveType, effectiveness }) => [moveType, effectiveness])),
    ultimateHint: { moveType:attackType(moveType,current(ally).ability), effectiveness, resonant }, ...(megaOptions.length && { megaOptions }),
    ...(opponent.mode === 'friend' && ally.members.some(member => member.mega) && { megaUsed: true }),
    gauge: ally.gauge, guardsLeft: ally.guardsLeft ?? GUARDS_PER_BATTLE, foeGuardsLeft: foe.guardsLeft ?? GUARDS_PER_BATTLE,
    lastLine, phase, auto, seq }
}

function other(side: Side): Side {
  return side === 'ally' ? 'foe' : 'ally'
}

export function changeForm(battle: BattleState, side: Side, trigger: FormTrigger, events?: BattleEvent[]) {
  const team = battle[side], fighter = current(team)
  const id = nextForm(fighter, trigger, arenaOf(battle).weather, !!team.switchedOutOn?.[team.active])
  if (id === fighter.battleForm) return
  setForm(fighter, formOf(battleDex[fighter.speciesId - 1], fighter.form), id)
  initializeTypePools(team)
  events?.push({kind:'form', side, incoming:displayFighter(team, side === 'foe' && !!fighter.uid && battle.opponent.mode === 'anonymous'),
    line:formLine(fighter, trigger === 'broken')})
}

export { aiMove } from './ai.ts'

function allowed(team: Team, move: Move, attackTypes?: string[], ability = current(team).ability): boolean {
  switch (move.type) {
    case 'attack': return extraMoveTypes(attackTypes ?? typePoolFor(team) ?? current(team).types,ability).includes(move.moveType)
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

function boost(fighter: Battler, side: Side, stat: Stages, amount: number, events: BattleEvent[], opening = false) {
  const before = opening ? 0 : fighter[stat] ?? 0
  const next = changeStage(before,stageDelta(fighter.ability,amount))
  if (next === before) return
  fighter[stat] = next
  events.push(activate(fighter,side,stageNames[stat] + (next > before ? ' 상승!' : ' 하락!')))
}

function entryAbility(battle: BattleState, side: Side, events: BattleEvent[], opening = false) {
  const actor = current(battle[side]), target = current(battle[other(side)])
  if ((actor.ability === 'trace' || (opening && actor.traced)) && canTrace(target.ability)) {
    events.push(activate({...actor,ability:'trace'},side,abilityName(target.ability) + ' 특성을 복사했어요.'))
    actor.traced = true
    actor.ability = target.ability
  }
  if (actor.ability === 'snow-warning') {
    battle.snowTurns = 5
    events.push(activate(actor,side,'5턴 동안 눈이 내려요.'))
    if (target.ability === 'forecast') changeForm(battle,other(side),'entry',events)
  }
  if (actor.ability === 'electric-surge') {
    battle.electricTurns = 5
    events.push(activate(actor,side,'5턴 동안 일렉트릭필드가 펼쳐져요.'))
  }
  if (actor.ability === 'special-order') boost(actor,side,'spAttackStage',1,events,opening)
  if (actor.ability !== 'intimidate' || !target.hp) return
  const changes = afterIntimidate(opening ? {ability:target.ability} : target)
  if (!Object.keys(changes).length) {
    if ((target.attackStage ?? 0) !== -6) events.push(activate(target,other(side),'위협을 막았어요.'))
    return
  }
  Object.assign(target,changes)
  events.push(activate(actor, side, target.name + '에게 위협을 가했어요.'))
  if (['contrary','defiant','competitive','rattled','simple'].includes(target.ability ?? '')) {
    events.push(activate(target,other(side),Object.entries(changes).map(([key,n])=>stageNames[key as Stages]+' '+(n > 0 ? '+' : '')+n).join(' · ')))
  }
}

function onArrival(battle: BattleState, side: Side, events: BattleEvent[]) {
  entryAbility(battle,side,events)
  const waiting = current(battle[other(side)])
  if (waiting.hp && waiting.ability === 'trace' && canTrace(current(battle[side]).ability)) {
    entryAbility(battle,other(side),events)
  }
}

function sendOut(battle: BattleState, slot: number, side: Side, suffix: string, events: BattleEvent[], catalog: Species[], tier?: Tier,
    turn = completedTurns(battle) + 1) {
  const team = battle[side], observer = battle[other(side)]
  const outgoing = current(team)
  if (outgoing.hp && outgoing.ability === 'regenerator') {
    const heal = abilityHeal(outgoing, 3)
    outgoing.hp += heal
    if (heal) events.push(activate(outgoing, side, 'HP +' + heal, heal))
  }
  if (outgoing.ability === 'natural-cure' && outgoing.status) {
    delete outgoing.status
    events.push(activate(outgoing,side,'상태 이상이 나았어요.'))
  }
  for (const stage of stageKeys) delete outgoing[stage]
  delete outgoing.proteanType
  if (outgoing.traced) { outgoing.ability = 'trace'; delete outgoing.traced }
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
  onArrival(battle, side, events)
  if (side === 'foe') evolveOpponent(battle, events, catalog, tier)
}

function shift(fighter: Battler, side: Side, type: string, events: BattleEvent[]) {
  if (fighter.activeType === type) return
  fighter.activeType = type
  events.push({ kind: 'shift', side, type, line: fighter.name + ', ' + typeNames[type] + ' 타입으로 변했어요!' })
}

function performMove(battle: BattleState, side: Side, move: Move, guarded: boolean, roll: () => number, events: BattleEvent[], catalog: Species[], tier?: Tier) {
  const team = battle[side], targetTeam = battle[other(side)]
  const actor = current(team), target = current(targetTeam)
  if (move.type === 'switch') {
    if (side === 'foe' && battle.opponent.signatureMega === actor.speciesId) evolveOpponent(battle, events, catalog, tier, true)
    sendOut(battle, move.slot, side, ' 교대!', events, catalog, tier)
    return
  }
  if (actor.status === 'paralysis' && roll() < .25) {
    events.push({kind:'status',side,line:actor.name + ', 몸이 마비되어 움직일 수 없어요.'})
    return
  }
  if (move.type === 'guard') {
    team.guardsLeft = (team.guardsLeft ?? GUARDS_PER_BATTLE) - 1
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
  const matchup = ultimate ? resolveUltimate(actor, target, resonanceType(battle, side),arenaOf(battle)) : resolveAttack(actor, target,
    actor.typePool || extraMoveTypes(actor.types,actor.ability).includes(move.moveType) ? move.moveType : actor.types[0])
  const { effectiveness, defenseType } = matchup
  const moveType = attackType(matchup.moveType,actor.ability)
  if (actor.ability === 'protean' && !actor.proteanType && (actor.types.length !== 1 || actor.types[0] !== moveType)) {
    actor.proteanType = moveType
    events.push(activate(actor,side,typeNames[moveType] + ' 타입으로 변했어요.'))
  }
  if (actor.typePool) shift(actor, side, moveType, events)
  if (defenseType) shift(target, other(side), defenseType, events)
  if (ultimate) team.gauge = team.publicCharge = 0
  const critRoll = roll() < criticalChance(actor.friendship) * (actor.ability === 'super-luck' ? 2 : 1) && effectiveness > 0
  const physical = actor.category === 'physical'
  const attack = actor.stats![physical ? 1 : 3], defense = target.stats![physical ? 2 : 4]
  const hit = abilityHit(actor, target, physical, attack, defense, moveType, effectiveness,
    (85 + Math.floor(roll() * 16)) / 100, critRoll, guarded, ultimate, matchup.resonant, arenaOf(battle),matchup.moveType)
  const critical = hit.critical
  const damage = hit.damage
  const endure = !hit.broken && damage > 0 && damage >= target.hp && !targetTeam.endured && roll() < endureChance(target.friendship)
  const hp = Math.max(endure ? 1 : 0, target.hp - damage)
  const dealt = target.hp - hp
  target.hp = hp
  const offense = hit.offense || (critical && actor.ability === 'super-luck') ||
    (!ultimate && dealt && scrappyApplies(actor.ability,moveType,defenseType ? [defenseType] : target.types))
  // Keep the finishing strike and faint adjacent during playback.
  const line = actor.name + (ultimate ? '의 필살기! ' : '의 공격! ') + (!hp && offense ? abilityName(actor.ability) + '! ' : '') + (effectiveness === 0 ? target.name + '에게는 효과가 없어요.' :
    guarded ? (ultimate || hit.pierces ? '방어를 뚫었다! HP −' + dealt : target.name + ', 방어로 막아냈어요!') :
    target.name + ' HP −' + dealt + (critical && !hit.broken ? ' · 급소!' : ''))
  events.push({ kind: move.type, side, moveType, damage: dealt, critical:critical && !hit.broken, effectiveness, line })
  if (hit.broken || target.hp > 0) changeForm(battle, other(side), hit.broken ? 'broken' : 'hp', events)
  if (hit.immune && (hit.absorbs || ['levitate','eelevate','bulletproof'].includes(target.ability!) || (target.ability === 'flash-fire' && !target.flashFire))) {
    if (hit.absorbs) target.absorbUsed = true
    target.hp += hit.heal
    if (target.ability === 'flash-fire') target.flashFire = true
    const caption = hit.heal ? 'HP +' + hit.heal : target.ability === 'flash-fire' ? '불꽃 기술이 강해졌어요.' : '공격을 흘려냈어요.'
    events.push(activate(target, other(side), caption, hit.heal))
  }
  if (hp && offense) {
    events.push(activate(actor, side, hit.bypass ? '상대의 특성을 무시했어요.' : '공격에 힘을 실었어요.'))
  }
  if (hit.opposingAura) events.push(activate(target,other(side),'페어리 기술이 강해졌어요.'))
  if (hit.defense) events.push(activate(target, other(side), hit.critBlocked ? '급소를 막았어요.' :
    moveType === 'fire' && ['dry-skin','fluffy'].includes(target.ability!) ? '불꽃 피해가 커졌어요.' : '피해를 줄였어요.'))
  if (hit.sturdy) events.push(activate(target, other(side), 'HP 1로 버텼어요!'))
  if (endure) {
    targetTeam.endured = true
    events.push({ kind: 'endure', side: other(side), line: target.name + ', 트레이너를 위해 HP 1로 버텼어요!' })
  }
  const faint: BattleEvent = {kind:'faint', side:other(side), line:target.name + ', 쓰러졌어요.'}
  // Innards Out activates after its holder faints. Contact recoil resolves before that faint.
  if (!hp && target.ability === 'innards-out') events.push(faint)
  if (dealt && !hit.broken) {
    onDamaged(battle,side,moveType,physical,hit.contact,dealt,roll,events)
  }
  if (dealt > 0 && !hp) {
    if (target.ability !== 'innards-out') events.push(faint)
    if (actor.hp && actor.ability === 'moxie') boost(actor,side,'attackStage',1,events)
    if (actor.hp && (actor.ability === 'eelevate' || actor.ability === 'beast-boost')) boost(actor,side,highestStat(actor.stats!),1,events)
  }
}

function loseHp(battle: BattleState, side: Side, amount: number, cause: string, events: BattleEvent[]) {
  const fighter = current(battle[side]), damage = Math.min(fighter.hp,Math.max(1,Math.floor(amount)))
  fighter.hp -= damage
  events.push({kind:'status',side,hp:fighter.hp,line:fighter.name + ' · ' + cause + ' HP −' + damage})
  if (fighter.hp) changeForm(battle,side,'hp',events)
  else events.push({kind:'faint',side,line:fighter.name + ', 쓰러졌어요.'})
}

function giveStatus(battle: BattleState, source: Side, status: Status, events: BattleEvent[], reflected = false) {
  const side = other(source), actor = current(battle[source]), target = current(battle[side])
  if (!target.hp || target.status) return
  if (statusImmune(target,status,arenaOf(battle))) {
    if (!statusImmune({...target,ability:undefined},status,arenaOf(battle))) events.push(activate(target,side,statusName[status] + '을 막았어요.'))
    return
  }
  target.status = status
  events.push(activate(actor,source,target.name + '에게 ' + statusName[status] + ' 상태를 남겼어요.'))
  if (target.ability === 'synchronize' && !reflected) giveStatus(battle,side,status,events,true)
}

function onDamaged(battle: BattleState, side: Side, type: string, physical: boolean, contact: boolean, dealt: number,
    roll: () => number, events: BattleEvent[]) {
  const defending = other(side), target = current(battle[defending]), actor = current(battle[side])
  const key = target.ability
  if (target.hp) {
    if (key === 'berserk' && target.hp * 2 <= target.maxHp && (target.hp + dealt) * 2 > target.maxHp) boost(target,defending,'spAttackStage',1,events)
    if (key === 'water-compaction' && type === 'water') boost(target,defending,'defenseStage',2,events)
    if (key === 'thermal-exchange' && type === 'fire' || key === 'justified' && type === 'dark') boost(target,defending,'attackStage',1,events)
    if (key === 'rattled' && ['bug','dark','ghost'].includes(type)) boost(target,defending,'speedStage',1,events)
    if (key === 'weak-armor' && physical) {
      boost(target,defending,'defenseStage',-1,events)
      boost(target,defending,'speedStage',2,events)
    }
  }
  if (key === 'spicy-spray') giveStatus(battle,defending,'burn',events)
  const status = key === 'flame-body' ? 'burn' : key === 'static' ? 'paralysis' : key === 'poison-point' ? 'poison' : undefined
  if (contact && status && !actor.status && roll() < .3) giveStatus(battle,defending,status,events)
  const recoil = !target.hp && key === 'innards-out' ? dealt :
    contact && (key === 'rough-skin' || key === 'iron-barbs') ? actor.maxHp / 8 : 0
  if (recoil && actor.ability !== 'magic-guard') {
    events.push(activate(target,defending,'상대에게 피해를 되돌렸어요.'))
    loseHp(battle,side,recoil,abilityName(key)!,events)
  }
}

function endCondition(battle: BattleState, side: Side, roll: () => number, events: BattleEvent[]) {
  const actor = current(battle[side]), weather = arenaOf(battle).weather
  if (!actor.hp) return
  if (actor.status && (actor.ability === 'hydration' && weather === 'rain' || actor.ability === 'shed-skin' && roll() < 1/3)) {
    delete actor.status
    events.push(activate(actor,side,'상태 이상이 나았어요.'))
  }
  const poisonHeal = actor.ability === 'poison-heal' && actor.status === 'poison'
  if (poisonHeal || (actor.ability === 'rain-dish' && weather === 'rain') || (actor.ability === 'ice-body' && weather === 'snow')) {
    const heal = abilityHeal(actor,poisonHeal ? 8 : 16)
    if (heal) { actor.hp += heal; events.push(activate(actor,side,'HP +' + heal,heal)); changeForm(battle,side,'hp',events) }
  }
  if (actor.ability !== 'magic-guard' && !poisonHeal && (actor.status === 'burn' || actor.status === 'poison')) {
    loseHp(battle,side,actor.maxHp / (actor.status === 'burn' ? 16 : 8),statusName[actor.status],events)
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
  Object.assign(fighter, megaStats(fighter,species), {name:species.name})
  if (mega) fighter.mega = mega
  else delete fighter.mega
  resolveAbility(fighter)
  delete fighter.flashFire
  delete fighter.absorbUsed
}

function evolveMega(battle: BattleState, side: Side, stone: MegaStone, events: BattleEvent[], catalog: Species[]) {
  const actor = current(battle[side]), base = speciesIndex(catalog).byId.get(actor.speciesId)!
  setMega(actor, base, stone)
  initializeTypePools(battle[side])
  events.push({ kind:'mega', side, incoming:displayFighter(battle[side],false), line:'메가진화! ' + base.name + ' → ' + actor.name })
  onArrival(battle, side, events)
}

function evolveOpponent(battle: BattleState, events: BattleEvent[], catalog: Species[], tier?: Tier, withdrawing = false) {
  const stone = opponentMega(battle,catalog,tier,withdrawing)
  if (stone) evolveMega(battle,'foe',stone,events,catalog)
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
  if (action.type !== 'auto' && !allowed(previous.ally, action, form?.types, form ? form.ability ?? '' : current(previous.ally).ability)) return { state: previous, events: [] }
  const turn = prepareTurn(previous, catalog, box, tiers?.foe)
  const moves = { ally: action.type === 'auto' ? aiMove(turn.state, 'ally', turn.rng.next(), catalog, tiers?.ally) : action,
    foe: aiMove(turn.state, 'foe', turn.rng.next(), catalog, tiers?.foe) }
  if (form) evolveMega(turn.state,'ally',form.stone,turn.events,catalog)
  return resolveTurn(turn, moves, catalog, tiers, action.type === 'auto' || previous.auto ? 'ai' : 'manual')
}

export function legalTurnAction(battle: BattleState, side: Side, move: TurnAction) {
  if (!('mega' in move)) return allowed(battle[side], move)
  const form = availableMegas(battle, undefined, undefined, side).find(f => f.stone === move.mega)
  return !!form && ['attack','guard','ultimate'].includes(move.type) && allowed(battle[side], move, form.types, form.ability ?? '')
}

/** With external replacements, a fainted active with multiple reserves waits for applyReplacement. */
export function applyTurn(previous: BattleState, moves: Record<Side, TurnAction>, catalog = battleDex, tiers?: Record<Side, Tier>,
    options: { externalReplacements?: boolean } = {}): BattleTurnResult {
  if (!readyForTurn(previous) || !legalTurnAction(previous, 'ally', moves.ally) || !legalTurnAction(previous, 'foe', moves.foe)) {
    return { state: previous, events: [] }
  }
  const turn = prepareTurn(previous, catalog, undefined, tiers?.foe)
  for (const side of ['ally','foe'] as const) {
    const action = moves[side]
    if ('mega' in action && action.mega) evolveMega(turn.state, side, action.mega, turn.events, catalog)
  }
  return resolveTurn(turn, moves, catalog, tiers, options.externalReplacements ? 'external' : previous.auto ? 'ai' : 'manual')
}

function restoreFighterStats(state: BattleState, side: Side, slot: number, catalog: Species[], box?: GameState['box']) {
  const fighter = state[side].members[slot]
  if (fighter.stats) return
  const ivs = state.opponent.mode === 'friend' ? allyIvs(fighter) :
    side === 'foe' ? opponentIvs(state.opponent, slot) : allyIvs(box?.[fighter.uid!])
  resumeStats(fighter, speciesIndex(catalog).byId.get(fighter.speciesId)!, ivs)
}

function prepareTurn(previous: BattleState, catalog: Species[], box?: GameState['box'], foeTier?: Tier) {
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
  if (state.phase === 'intro') for (const side of ['ally','foe'] as const) entryAbility(state, side, events, true)
  evolveOpponent(state, events, catalog, foeTier)
  return { previous, state, events, rng: randomStream(state.rng) }
}

function resolveTurn({ previous, state, events, rng }: ReturnType<typeof prepareTurn>, moves: TurnMoves,
    catalog: Species[], tiers: Record<Side, Tier> | undefined, replacements: ReplacementPolicy): BattleTurnResult {
  // Switches resolve before guards, and guards before attacks; speed only breaks ties.
  const allyPriority = PRIORITY[moves.ally.type] ?? 0, foePriority = PRIORITY[moves.foe.type] ?? 0
  const speed = (team: Team) => effectiveSpeed(current(team).stats![5], current(team),arenaOf(state))
  const allySpeed = speed(state.ally), foeSpeed = speed(state.foe)
  const first: Side = allyPriority !== foePriority ? (allyPriority > foePriority ? 'ally' : 'foe') :
    (allySpeed === foeSpeed ? rng.next() < 0.5 : allySpeed > foeSpeed) ? 'ally' : 'foe'
  const second = other(first)
  // A fainted battler's replacement never gets its queued move.
  const blocked = (side: Side) => moves[side].type === 'guard' && events.some(e=>e.kind === 'guard' && e.side === side)
  performMove(state, first, moves[first], blocked(second), rng.next, events, catalog, tiers?.[first])
  if (current(state[second]).hp > 0 && current(state[first]).hp > 0) performMove(state, second, moves[second], blocked(first), rng.next, events, catalog, tiers?.[second])
  for (const side of [first,second]) if (remaining(state.ally) && remaining(state.foe)) endCondition(state,side,rng.next,events)
  if (state.snowTurns && !--state.snowTurns) {
    delete state.snowTurns
    for (const side of ['ally','foe'] as const) if (current(state[side]).ability === 'forecast') changeForm(state,side,'entry',events)
  }
  if (state.electricTurns && !--state.electricTurns) delete state.electricTurns
  for (const side of ['ally', 'foe'] as const) {
    const team = state[side]
    if (team.gauge === 100) team.heldTurns = Math.min(2, (team.heldTurns ?? 0) + 1)
    else delete team.heldTurns
    const charge = blocked(side) ? 15 : 5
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
    if (defer && remaining(team) > 1 && remaining(state[other(side)])) continue
    const next = replacementSlot(state, side, replacements === 'ai', catalog, tiers?.[side])
    if (next !== -1) {
      sendOut(state, next, side, ', 출전!', events, catalog, tiers?.[side])
    }
  }
  state.turns = completedTurns(previous) + 1
  const allies = remaining(state.ally), foes = remaining(state.foe)
  if (!allies && !foes) state.phase = events.find(e=>e.kind === 'faint')?.side === 'foe' ? 'won' : 'lost'
  else state.phase = !foes ? 'won' : !allies ? 'lost' : 'turn'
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
  sendOut(state, slot, side, ', 출전!', events, battleDex, undefined, completedTurns(state))
  logBattleTurn(previous, state, events)
  state.seq++
  return { state, events }
}

export function logBattleTurn(previous: BattleState, state: BattleState, events: BattleEvent[]) {
  const lines = events.flatMap(e => e.kind === 'exp' && e.levelLine ? [e.line, e.levelLine] : [e.line])
  state.lastLine = lines[lines.length - 1]
  state.log = [...(previous.log ?? [previous.lastLine]), ...lines].slice(-BATTLE_LOG_LIMIT)
}
