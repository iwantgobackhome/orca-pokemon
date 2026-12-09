import { formOf, regionalForm } from './regional.ts'
import { registerForm } from './dex.ts'
import type { GameEvent, GameResult, GameState, Species } from './types.ts'
import { canEncounter, captureChance, COOLDOWN_MS, drawWildPokemon, partyReferenceLevel, ENCOUNTER_CHANCE,
  encounterHasThrown, ENCOUNTER_MS, FEATURED_CAPTURE_RATE, MAX_TOKEN_ROLLS, pickForm, SHINY_ODDS, TOKENS_PER_ROLL, validThrowTiming } from './odds.ts'
import { recordTool, toolBaseline, toolGroup } from './tools.ts'
import { migrateExp } from './growth.ts'
import { isGuideId } from './guides.ts'
import { isTraining } from './isekai/lock.ts'
import { needsTrainingTick, trainingEvent, trainingSignal } from './isekai/training.ts'
import { activeEvent } from './season.ts'
import { addEgg, addExp, addPokemon, collectTokens, FRIENDSHIP_MS, STARTERS, useCandy, validId } from './progression.ts'
import { autoEvolve, evolve, speciesIndex } from './evolution.ts'
import { ballInventory, buyBall, buyProduct, creditedDayTokens, isBall, localDay } from './shop.ts'
import { useItem } from './items.ts'
import { claimResearch, generateResearch, rolloverResearch, trackResearch } from './research.ts'
import { tierUp, tryPickup } from './friendship.ts'
import { encounterEnvironment, recordCompletion, setWeather, SHINY_STREAK, toolsSinceCompletion } from './environment.ts'
import { isoWeek, trackWeekly } from './weekly.ts'
import { recordWork } from './work-activity.ts'
import type { BattleEvent } from './battle/types.ts'
import { creditBattleGauge } from './battle/gauge.ts'
import { beginChallenge, dismissBattle, playBattleAction } from './battle/challenge.ts'
import { isLeagueRun, leaguePartyLock } from './battle/opponents.ts'
import { ambushChance, AMBUSH_TIERS, AMBUSH_TOLL_RATE, ransomHostage, tollLine } from './battle/anonymous.ts'
import { coordinatesApply, fleeChance } from './odds.ts'
import { createAmbush, replaceRansomedMember } from './battle/opponents.ts'
import { randomStream } from './battle/random.ts'
import { syncBattleLevel } from './battle/experience.ts'
import { changeForm, logBattleTurn } from './battle/combat.ts'
import { rememberBuddyReaction } from './reactions.ts'
import { recordJournal } from './journal.ts'
import { awardAchievements, claimAchievementRewards } from './achievements.ts'
import { migrateIvs } from './stats.ts'
import { autoCatchPlan, throwCount, validAutoCatch } from './auto-catch.ts'

export type { Ball, Egg, Encounter, GameEvent, GameResult, GameState, Pokemon, ResearchTask, Species, StatSpread, TradeSnapshot } from './types.ts'
export { attackCategory, ivRating, statsFor } from './stats.ts'
export { researchTitle } from './research.ts'
export { captureChance, eligibleEncounterOdds, encounterHasThrown, encounterOdds, SHINY_ODDS, speciesCaptureChance, validThrowTiming } from './odds.ts'
export { candyFor, createGame, EGG_TOKENS, evolutionOptions, nextLevelExp, STARTERS } from './progression.ts'
export { tradeEvolution } from './evolution.ts'
export { receiveTradedPokemon, sendTradedPokemon } from './trade.ts'
export { ballInventory, COIN_RULES, isBall, SHOP_PRICES, walletView } from './shop.ts'
export { diagnoseGame, validateGame } from './validate.ts'
export { weeklyReport } from './weekly.ts'
export { journalText } from './journal.ts'
export { advance, frames, floorView, replay } from './isekai/sim.ts'
export { maps, risk, floorPath, nextDestination } from './isekai/maps.ts'

import { gate, makeSource, replayBirth, stream } from './receipts.ts'
import type { SeedBook } from './receipt-types.ts'

export function markShinyEncounter(state: GameState) {
  if (!state.encounter) return
  state.encounter.shiny = true
  const dex = state.shinyDex ??= {}
  dex[state.encounter.speciesId] ??= 'seen'
  if (state.lastResult?.kind === 'encounter') state.lastResult.shiny = true
}

function rollEncounter(state: GameState, catalog: Species[], now: number, rng: () => number, book?: SeedBook) {
  // Callers record the roll (a tool call or a token roll) only after it.
  if (!canEncounter(state, now)) return
  const source = makeSource(state, now, book, 'wild')
  const rolls = source && gate(source)
  if (rolls ? rolls.encounter : rng() < ENCOUNTER_CHANCE) {
    const chance = ambushChance(state)
    if (chance && (rolls ? rolls.ambush : rng() < chance)) {
      const invitationRoll = randomStream(Math.floor((rolls ? rolls.invitation : rng()) * 0x100000000)).next
      if (createAmbush(state, catalog, now, invitationRoll)) return
    }
    const active = activeEvent(now)
    const birth = source && replayBirth(source,catalog)
    const wild = source ? birth && {species:speciesIndex(catalog).byId.get(birth.speciesId)!,level:birth.level,form:birth.form} : drawWildPokemon(state, catalog, now, rng, active)
    if (wild) {
      const progress = state.anonymous
      if (progress?.coordinates && coordinatesApply(state, catalog, active)) progress.coordinates--
      const { species, level } = wild
      const form = regionalForm(species, wild.form) ?? (birth ? species.forms?.find(f=>f.name===birth.form) : pickForm(species, rng))
      const captureRate = species.special && active?.featured.includes(species.id) ? FEATURED_CAPTURE_RATE : form?.captureRate ?? species.captureRate
      const { weather, timeOfDay } = encounterEnvironment(state, now)
      state.encounter = { id: 'wild-' + state.nextId++, speciesId: species.id, level, expiresAt: now + ENCOUNTER_MS,
        captureRate, hasThrown: false, weather, timeOfDay, ...(source && { source }), ...(form ? { form: form.name } : {}) }
      state.dex[species.id] ??= 'seen'
      registerForm(state, species.id, form?.name, 'seen')
      state.cooldownUntil = now + COOLDOWN_MS
      state.lastResult = { kind: 'encounter', message: '야생 포켓몬을 만났어요! ' + formOf(species, form?.name).name }
      const streakReady = (state.successStreak ?? 0) >= SHINY_STREAK
      if (birth ? birth.shiny : rng() < SHINY_ODDS * (streakReady ? 2 : 1)) markShinyEncounter(state)
      recordJournal(state, now, 'encounter', state.encounter)
      if (streakReady) state.successStreak = 0
    }
  }
}

function onTool(state: GameState, catalog: Species[], now: number, rng: () => number, name: string, book?: SeedBook) {
  rollEncounter(state, catalog, now, rng, book)
  state.toolsSinceCompletion = toolsSinceCompletion(state) + 1
  state.counters.tools++
  recordTool(state, toolGroup(name))
  Object.assign(state, creditBattleGauge(state, { type: 'tool' }, now))
  recordWork(state, now, 'tool')
  trainingSignal(state, 'tool', now)
}

function onTokens(state: GameState, sessions: { id: string; total: number }[], catalog: Species[], now: number, rng: () => number, book?: SeedBook, owner?:string) {
  const today = localDay(now)
  const before = creditedDayTokens(state.wallet, today)
  const earned = collectTokens(state, sessions, catalog, now, rng,owner)
  if (state.starterId === null) return
  const after = creditedDayTokens(state.wallet, today)
  recordWork(state, now, earned, [TOKENS_PER_ROLL, 10 * TOKENS_PER_ROLL].some(mark => before < mark && after >= mark))
  const gauge = state.gauge
  const tokenOnly = gauge?.toolMark === state.counters.tools
  trainingSignal(state, 'tokens', now, earned, tokenOnly)
  if (!tokenOnly) {
    // First poll, or tool hooks reported this period's work: count nothing twice.
    state.gauge = { tokens: 0, toolMark: state.counters.tools, rolls: gauge?.rolls ?? 0 }
    return
  }
  const total = gauge.tokens + earned
  const rolls = Math.floor(total / TOKENS_PER_ROLL)
  // A long absence cannot bank more than a few minutes of rolls.
  gauge.tokens = rolls > MAX_TOKEN_ROLLS ? 0 : total % TOKENS_PER_ROLL
  for (let i = 0; i < Math.min(rolls, MAX_TOKEN_ROLLS); i++) {
    rollEncounter(state, catalog, now, rng, book)
    gauge.rolls = Math.min(Number.MAX_SAFE_INTEGER, gauge.rolls + 1)
  }
}

function onThrow(state: GameState, event: Extract<GameEvent, { type: 'throw' }>, catalog: Species[], now: number, rng: () => number, owner?:string) {
  const wild = state.encounter
  // A queued timer (including a rebased save write) must still own this exact attempt.
  if (event.source === 'auto') {
    const plan = autoCatchPlan(state, catalog, now)
    if (plan.status !== 'ready' || plan.ball !== event.ball || event.timing !== 1 ||
        event.encounterId !== wild?.id || event.expectedThrows !== throwCount(state)) return
  }
  if (!wild || wild.id !== event.encounterId) {
    state.lastResult = { kind: 'unavailable', message: '이 포켓몬과의 만남은 끝났어요.' }
    return
  }
  if (!isBall(event.ball) || !validThrowTiming(event.timing)) {
    state.lastResult = { kind: 'invalid', message: '볼과 던지는 타이밍을 다시 선택해 주세요.' }
    return
  }
  if (event.expectedThrows !== undefined && event.expectedThrows !== throwCount(state)) {
    if (state.settings?.autoCatch?.enabled) wild.manual = true
    state.lastResult = { kind: 'unavailable', message: '이미 볼을 던졌어요. 현재 조우를 확인해 주세요.' }
    return
  }
  const inventory = ballInventory(state.items)
  if (inventory[event.ball] <= 0) {
    state.lastResult = { kind: 'empty', message: '선택한 볼을 모두 사용했어요.' }
    return
  }
  const timing = event.timing
  const chance = captureChance(wild.captureRate, event.ball, timing, wild.hasThrown, wild.level, partyReferenceLevel(state))
  const roll = { chance, timing, ball: event.ball }
  const { byId, familyById } = speciesIndex(catalog)
  const row = byId.get(wild.speciesId)
  const name = row ? formOf(row, wild.form).name : '포켓몬'
  inventory[event.ball]--
  Object.assign(state.items, inventory)
  wild.throws = throwCount(state) + 1
  if (event.source !== 'auto') wild.manual = true
  wild.hasThrown = true
  const source=wild.source?.owner===owner ? wild.source : undefined
  const throwRng = source ? stream(source.seed,'throw',wild.throws) : rng
  if (chance === 1 || throwRng() < chance) {
    const family = familyById.get(wild.speciesId)
    let message = '잡았어요! ' + name
    if (state.dex[wild.speciesId] === 'caught' && family !== undefined) {
      const inventory = state.candies ??= {}
      const count = inventory[family] ?? 0
      if (count < Number.MAX_SAFE_INTEGER) {
        inventory[family] = count + 1
        message += ' 같은 계열의 사탕 1개를 얻었어요.'
      }
    }
    const caught = addPokemon(state, wild.speciesId, wild.level ?? 1, now, wild.form, wild.shiny, source ? stream(source.seed,'wild','ivs') : rng)
    if (source) caught.pendingBirth = {source,caughtAt:now,birth:{speciesId:caught.speciesId,level:caught.level,shiny:!!caught.shiny,ivs:caught.ivs!,...(caught.form && {form:caught.form})}}
    caught.ball = event.ball
    recordJournal(state, now, 'caught', wild)
    state.encounter = null
    state.lastResult = { kind: 'caught', message, ...roll, ...(wild.shiny !== undefined && { shiny: wild.shiny }) }
  } else if (throwRng() < fleeChance(byId.get(wild.speciesId))) {
    recordJournal(state, now, 'fled', wild)
    state.encounter = null
    state.lastResult = { kind: 'fled', message: '볼에서 빠져나와 도망갔어요.', ...roll }
  } else {
    state.lastResult = { kind: 'missed', message: '볼에서 빠져나왔어요. 다시 던질 수 있어요.', ...roll }
  }
}

function onDone(state: GameState, id: string, outcome: string, now: number, today: string, rng: () => number) {
  if (!validId(id) || state.rewardedDone.includes(id)) return
  if (outcome !== 'success' && outcome !== 'failure' && outcome !== 'cancellation' && outcome !== 'cancel') return
  recordCompletion(state, outcome, now)
  state.rewardedDone.push(id)
  trainingSignal(state, outcome === 'success' ? 'success' : 'failure', now)
  if (outcome === 'cancel' || outcome === 'cancellation') return
  if (outcome === 'failure') {
    state.counters.failures++
    state.bugBoostUntil = now + ENCOUNTER_MS
    if (state.buddy) state.lastResult = { kind: 'failure', message: '작업이 잘 풀리지 않았어요. 동행이 곁에 있어요.' }
    return
  }
  state.counters.successes++
  const items = Object.assign(state.items, ballInventory(state.items))
  items.ball = Math.min(Number.MAX_SAFE_INTEGER, items.ball + 1)
  if (state.counters.successes % 5 === 0) items.greatBall = Math.min(Number.MAX_SAFE_INTEGER, items.greatBall + 1)
  if (state.counters.successes % 10 === 0) items.quickBall = Math.min(Number.MAX_SAFE_INTEGER, items.quickBall + 1)
  if (state.counters.successes % 20 === 0) items.ultraBall = Math.min(Number.MAX_SAFE_INTEGER, items.ultraBall + 1)
  if (state.buddy) {
    const member = state.box[state.buddy]
    if (member.encrypted) return
    const pickup = tryPickup(state, member.friendship, today, rng)
    member.friendship = Math.min(255, member.friendship + 2)
    addExp(member, 5)
    return pickup
  }
}

function setBuddy(state: GameState, uid: string, now: number) {
  if (state.league?.roster && !state.party.includes(uid)) {
    state.lastResult = { kind: 'invalid', message: leaguePartyLock }
    return
  }
  if (!Object.hasOwn(state.box, uid) || state.box[uid].encrypted || isTraining(state, uid)) {
    state.lastResult = { kind: 'invalid', message: '동행할 포켓몬을 보관함에서 골라 주세요.' }
    return
  }
  if (!state.party.includes(uid)) {
    if (state.party.length < 6) state.party.push(uid)
    else state.party[state.party.indexOf(state.buddy!)] = uid
  }
  if (state.buddy !== uid) state.buddySince = now
  state.buddy = uid
  state.lastResult = { kind: 'buddy', message: '동행 포켓몬을 선택했어요.' }
}

function setParty(state: GameState, uids: string[], now: number) {
  if (state.league?.roster) {
    state.lastResult = { kind: 'invalid', message: leaguePartyLock }
    return
  }
  if (!Array.isArray(uids) || !uids.length || uids.length > 6 || new Set(uids).size !== uids.length ||
      !uids.every(uid => typeof uid === 'string' && Object.hasOwn(state.box, uid) && !isTraining(state, uid))) {
    state.lastResult = { kind: 'invalid', message: '보관함의 포켓몬을 1~6마리 골라 주세요.' }
    return
  }
  if (!state.buddy || !uids.includes(state.buddy)) {
    const nextBuddy = uids.find(uid => !state.box[uid].encrypted)
    if (!nextBuddy) {
      state.lastResult = { kind: 'invalid', message: '새 동행이 될 포켓몬의 복호화를 먼저 마쳐 주세요.' }
      return
    }
    state.buddy = nextBuddy
    state.buddySince = now
  }
  state.party = [...uids]
  state.lastResult = { kind: 'party', message: '파티를 편성했어요.' }
}

export function transition(previous: GameState, event: GameEvent, catalog: Species[], now: number, rng: () => number): GameState {
  return transitionWithEvents(previous, event, catalog, now, rng).state
}

export function transitionWithEvents(previous: GameState, event: GameEvent, catalog: Species[], now: number, rng: () => number, book?: SeedBook, owner=book?.owner) {
  previous = migrateExp(previous)
  let events: BattleEvent[] = []
  if (event.type === 'guide.seen') {
    if (!isGuideId(event.id)) return { state: { ...previous, lastResult: { kind: 'invalid', message: '가이드를 확인해 주세요.' } }, events }
    const seen = previous.guides?.seen ?? []
    return { state: !previous.starterId || seen.includes(event.id) ? previous :
      { ...previous, guides: { seen: [...seen, event.id] } }, events }
  }
  if (event.type === 'title.select') {
    const owned = previous.achievements
    if (event.id !== null && !Object.hasOwn(owned?.unlocked ?? {}, event.id))
      return { state: { ...previous, lastResult: { kind: 'invalid', message: '달성한 업적의 칭호를 골라 주세요.' } }, events }
    return { state: !owned || event.id === owned.selected ? previous :
      { ...previous, achievements: { ...owned, selected: event.id } }, events }
  }
  if (event.type === 'achievement.claim' || event.type === 'achievement.claimAll')
    return { state: claimAchievementRewards(previous, event, now), events }
  previous = migrateIvs(previous)
  const today = localDay(now)
  const week = isoWeek(today)
  const newWeek = previous.weekly && previous.weekly.week < week
  // A fresh PC remains eligible for cloud restore until its trainer chooses a starter.
  const newResearchDay = previous.starterId !== null && (!previous.research || previous.research.date < today)
  const resetPickups = previous.pickups && previous.pickups.date < today
  const resetStats = previous.dailyStats && previous.dailyStats.date !== today
  const expired = !!previous.encounter && now >= previous.encounter.expiresAt
  const expiredAmbush = !!previous.anonymous?.ambush && now >= previous.anonymous.ambush.expiresAt
  const friendshipDue = !!previous.buddy && !previous.box[previous.buddy].encrypted && now - previous.buddySince >= FRIENDSHIP_MS &&
    previous.box[previous.buddy].friendship < 255
  if (!expired && !expiredAmbush && !friendshipDue && !newResearchDay && !resetPickups && !newWeek && !resetStats) {
    if (event.type === 'tick' && !needsTrainingTick(previous, now)) return { state: previous, events }
    if (event.type === 'done' && previous.rewardedDone.includes(event.id)) return { state: previous, events }
    if (event.type === 'workspace' && previous.visitedWorkspaces.includes(event.id)) return { state: previous, events }
    // A zero-delta poll can close a tool interval or establish an active trainee's first mark.
    const needsToolMark = previous.gauge ? previous.gauge.toolMark !== previous.counters.tools : !!previous.isekai?.runs.length
    if (event.type === 'tokens' && !needsToolMark && !needsTrainingTick(previous, now) && event.sessions.every(row => {
      if (!row || !validId(row.id) || !Number.isSafeInteger(row.total) || row.total < 0) return true
      const baseline = previous.tokenBaseline[row.id]
      if (Array.isArray(baseline)) return baseline.length === 2 && baseline[0] === row.total
      return baseline === row.total && (!!previous.wallet || !previous.buddy)
    })) {
      const work = previous.workActivity
      if (!work || now < work.lastAt || (work.notice?.kind !== 'thinking' && work.notice?.kind !== 'tokenMilestone')) return { state: previous, events }
      const activity = { ...work }
      delete activity.notice
      return { state: { ...previous, workActivity: activity }, events }
    }
  }
  let state = structuredClone(previous)
  state.toolBaseline ??= toolBaseline(state)
  const priorNotice = state.workActivity?.notice
  if (resetStats) state.dailyStats = { date: today, catches: 0, encounters: 0 }
  if (resetPickups) state.pickups = { date: today, count: 0 }
  // A weather update can itself be the day's first event. Use its effective source for today's tasks.
  if (event.type === 'weather.set') setWeather(state, event)
  if (event.type === 'weather' && state.settings?.weather?.mode === 'real' && event.at <= now &&
      (!state.realWeather || state.realWeather.at > now || event.at >= state.realWeather.at)) {
    state.realWeather = { kind: event.kind, at: event.at }
  }
  const rollover = newResearchDay ? rolloverResearch(state, catalog, today, now, rng) : null
  let pickup: GameResult | undefined
  const oldResult = state.lastResult
  if (state.encounter && state.encounter.hasThrown === undefined) {
    state.encounter.hasThrown = encounterHasThrown(state.encounter, oldResult)
  }
  if (expired) {
    recordJournal(state, previous.encounter!.expiresAt, 'expired', previous.encounter!)
    state.encounter = null
    state.lastResult = { kind: 'expired', message: '10분이 지나 야생 포켓몬이 떠났어요.' }
  }
  let toll: GameResult | undefined
  if (expiredAmbush) {
    const { tollCap } = AMBUSH_TIERS[state.anonymous!.ambush!.tier ?? 'high']
    const amount = Math.min(tollCap, Math.floor((state.wallet?.balance ?? 0) * AMBUSH_TOLL_RATE))
    if (state.wallet) state.wallet.balance -= amount
    recordJournal(state, state.anonymous!.ambush!.expiresAt, 'ambush.expired', undefined, amount)
    delete state.anonymous!.ambush
    toll = { kind: 'ambush.expired', message: tollLine(amount), ambushToll: amount }
  }
  if (rollover?.kind === 'research.auto') recordJournal(state, now, 'research.auto')
  if (friendshipDue && state.buddy) {
    const periods = Math.floor((now - state.buddySince) / FRIENDSHIP_MS)
    state.box[state.buddy].friendship = Math.min(255, state.box[state.buddy].friendship + periods)
    state.buddySince += periods * FRIENDSHIP_MS
  }
  switch (event.type) {
    case 'isekai.send':
    case 'isekai.recall':
    case 'isekai.choose':
    case 'isekai.guideSeen': trainingEvent(state, event, now, rng); break
    case 'anonymous.ransom':
      if (ransomHostage(state, event.uid, event.expectedPurchaseSeq, catalog, now) && state.anonymous?.ambush)
        replaceRansomedMember(state.anonymous.ambush, event.uid, catalog)
      break
    case 'battle.start': state = beginChallenge(state, event.opponentId, catalog, now, event.seed, event.uids); break
    case 'league.forfeit':
      if (state.league?.roster || state.league?.eliteWins) {
        state.league.eliteWins = 0
        delete state.league.roster
        if (state.battle && isLeagueRun(state.battle.opponent.mode)) delete state.battle
        state.lastResult = { kind: 'league.forfeit', message: '리그 도전을 마쳤어요. 파티를 다시 편성할 수 있어요.' }
      }
      break
    case 'battle.act': {
      const result = playBattleAction(state, event.id, event.seq, event.action, catalog, now, event.championAccount)
      state = result.state
      events = result.events
      if (result.reward) {
        const { coins, coinsLost, totalExp, friendshipPerMember } = result.reward
        state.lastResult = { kind: 'battle', message: state.battle!.lastLine + ' 팀 경험치 +' + totalExp +
          ' · 친밀도 각 +' + friendshipPerMember + (coins ? ' · 상금 +' + coins + 'P' : coinsLost ? ' · 잃은 돈 ' + coinsLost + 'P' : '') }
      }
      break
    }
    case 'battle.dismiss': state = dismissBattle(state, event.id); break
    case 'starter': {
      const species = speciesIndex(catalog).byId.get(event.speciesId)
      if (state.starterId !== null || !species || !STARTERS.includes(species.id)) {
        state.lastResult = { kind: 'invalid', message: '처음 함께할 포켓몬은 한 번 선택할 수 있어요.' }
        break
      }
      state.starterId = species.id
      const source = makeSource(state,now,book,'starter',species.id)
      const starter = addPokemon(state, species.id, 5, now, undefined, undefined, source ? stream(source.seed,'starter','ivs') : rng)
      if (source) starter.pendingBirth = {source,caughtAt:now,birth:{speciesId:species.id,level:5,shiny:false,ivs:starter.ivs!}}
      addEgg(state, catalog, now, rng, makeSource(state,now,book,'firstEgg'))
      state.research = generateResearch(state, catalog, today, now, rng)
      state.lastResult = { kind: 'starter', message: '함께 모험을 시작해요! ' + species.name }
      break
    }
    case 'tool': onTool(state, catalog, now, rng, event.name, book); break
    case 'buy':
      if ('product' in event) buyProduct(state, event.product, event.expectedPurchaseSeq, now)
      else buyBall(state, event.ball, event.expectedPurchaseSeq)
      break
    case 'research.claim': claimResearch(state, event.id, today); break
    case 'catch.settings':
      if (state.buddy && validAutoCatch(event.settings))
        state.settings = { ...state.settings, autoCatch: { ...event.settings } }
      break
    case 'catch.manual':
      if (state.settings?.autoCatch?.enabled && state.encounter?.id === event.encounterId)
        state.encounter.manual = true
      break
    case 'throw':
      if (!expired) onThrow(state, event, catalog, now, rng,owner)
      break
    case 'done': pickup = onDone(state, event.id, event.outcome, now, today, rng); break
    case 'tokens': onTokens(state, event.sessions, catalog, now, rng, book,owner); break
    case 'workspace':
      if (validId(event.id) && !state.visitedWorkspaces.includes(event.id)) {
        state.visitedWorkspaces.push(event.id)
        if (state.starterId !== null && state.eggs.length < 3 && addEgg(state, catalog, now, rng, makeSource(state,now,book,'egg'))) {
          state.lastResult = { kind: 'egg', message: '새 작업 공간에서 알을 발견했어요!' }
        }
      }
      break
    case 'buddy': setBuddy(state, event.uid, now); break
    case 'party': setParty(state, event.uids, now); break
    case 'candy': useCandy(state, event.uid, event.expectedCount, catalog); break
    case 'item.use': useItem(state, event, catalog); break
    case 'evolve':
      if (state.battle && ['intro', 'turn'].includes(state.battle.phase) && state.battle.ally.members.some(p => p.uid === event.uid)) {
        state.lastResult = { kind: 'invalid', message: '출전 멤버의 진화 경로는 배틀이 끝나면 선택할 수 있어요.' }
      } else evolve(state, event.uid, event.to, catalog, now, event.toForm)
      break
    case 'tick': trainingSignal(state, 'tick', now); break
  }
  const actionResult = state.lastResult === oldResult ? null : state.lastResult
  // A trainee may have crossed an evolution level on an earlier KO. Its
  // departure stats let us defer that evolution until the lock is released.
  const candidates = new Set(previous.party)
  const returned = new Set<string>()
  for (const run of previous.isekai?.runs ?? []) {
    if (!isTraining(state, run.uid)) {
      candidates.add(run.uid)
      if (run.launch && state.box[run.uid].level > run.launch.level) returned.add(run.uid)
    }
  }
  if ((event.type === 'candy' || event.type === 'item.use' && event.item === 'rareCandy') && Object.hasOwn(state.box, event.uid)) candidates.add(event.uid)
  const evolutions: string[] = []
  if (state.battle && ['intro', 'turn'].includes(state.battle.phase)) {
    const battle = state.battle
    const lead = battle.ally.members[battle.ally.active], previousLevel = lead.level
    for (const fighter of battle.ally.members) {
      candidates.delete(fighter.uid!)
      if (battle.opponent.mode !== 'hall')
        syncBattleLevel(fighter, state.box[fighter.uid!], speciesIndex(catalog).byId.get(fighter.speciesId)!)
    }
    const cappedLead = event.type === 'item.use' && event.item !== 'rareCandy' && event.uid === lead.uid && actionResult?.kind === 'item.use'
    if ((lead.level !== previousLevel || cappedLead) && previous.battle) {
      const forms: BattleEvent[] = []
      changeForm(battle, 'ally', 'hp', forms)
      if (forms.length) {
        events.push(...forms)
        logBattleTurn(previous.battle, battle, events)
        if (battle.seq === previous.battle.seq) battle.seq++
      }
    }
  }
  for (const uid of candidates) {
    const before = previous.box[uid]
    const after = state.box[uid]
    if (!after || before.encrypted) continue
    if (returned.has(uid) || after.level > before.level || after.exp > before.exp || after.friendship > before.friendship) {
      const path = autoEvolve(state, after, catalog, now)
      if (path.length) evolutions.push(path.join(' → ') + ' (' + uid + ')')
    }
  }
  const evolution = evolutions.length ? { kind: 'evolved', message: '진화했어요! ' + evolutions.join(', ') } : null
  const battleEvolution = event.type === 'battle.act' && state.battle?.ally.members.some(({ uid }) =>
    state.box[uid!].speciesId !== previous.box[uid!].speciesId)
  const research = state.research?.date === today
    ? trackResearch(previous, state, event, catalog, actionResult, !!battleEvolution || !!evolution || actionResult?.kind === 'evolved', now) : null
  const archivedWeek = trackWeekly(previous, state, event, catalog, today, week, actionResult)
  const weekly = archivedWeek ? { kind: 'weekly', message: archivedWeek + ' 주간 리포트가 도착했어요.' } : null
  const success = state.buddy && state.counters.successes > previous.counters.successes
    ? { kind: 'success', message: '작업을 마쳤어요!' } : null

  // Set the headline once. Keep the roll and every same-transition message even when a milestone wins.
  const friendship = tierUp(previous, state, catalog)
  if (friendship) recordJournal(state, now, 'friendship', state.box[previous.buddy!])
  if (pickup) recordJournal(state, now, 'pickup', previous.box[previous.buddy!])
  if (weekly) recordJournal(state, now, 'weekly')
  const milestones = [toll, weekly, rollover, friendship, pickup].filter((r): r is GameResult => !!r)
  const headline = milestones[0] ?? research ?? actionResult ?? evolution ?? success
  if (headline) {
    const details = [...milestones, actionResult, evolution, research].filter((r): r is GameResult => !!r)
    state.lastResult = { ...actionResult, ...rollover, ...headline,
      message: details.map(r => r.message).join(' ') || headline.message, ...(headline.kind !== 'invalid' && { at: now }) }
  }
  const newNotice = !!state.workActivity?.notice && state.workActivity.notice !== priorNotice
  if (headline || newNotice) {
    rememberBuddyReaction(previous, state, catalog, now, { headline: !!headline, newNotice, evolved: !!evolution })
  }
  const collectionChanged = state.nextId !== previous.nextId || !!evolution || !!battleEvolution || actionResult?.kind === 'evolved'
  return { state: awardAchievements(state, now, collectionChanged ? 'all' : 'activity'), events }
}
