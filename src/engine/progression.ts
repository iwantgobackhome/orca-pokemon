import { formOf } from './regional.ts'
import type { GameState, Pokemon, Species } from './types.ts'
import { replayBirth, stream } from './receipts.ts'
import type { Source } from './receipt-types.ts'
import { eggSpecies, pickForm, SHINY_ODDS } from './odds.ts'
import { toolBaseline } from './tools.ts'
import { MAX_LEVEL, nextLevelExp } from './growth.ts'
import { speciesIndex } from './evolution.ts'
import { registerCaught } from './dex.ts'
import { rollIvs } from './stats.ts'
import { creditBattleGauge } from './battle/gauge.ts'
import { recordJournal } from './journal.ts'
import { isTraining } from './isekai/lock.ts'
import { ballInventory, creditTokens, ensureWallet, localDay, MAX_DAY_TOKENS } from './shop.ts'
export { evolutionOptions } from './evolution.ts'

export const EGG_TOKENS = 200_000
export const FRIENDSHIP_MS = 30 * 60_000
export { MAX_LEVEL, nextLevelExp } from './growth.ts'
export const STARTERS = [1, 4, 7]

export function createGame(now: number): GameState {
  return {
    version: 1, expVersion: 2, starterId: null, box: {}, party: [], buddy: null, items: ballInventory({ ball: 5, greatBall: 0 }),
    dex: {}, encounter: null, counters: { tools: 0, successes: 0, failures: 0 }, eggs: [],
    recentTools: [], toolBaseline: toolBaseline({}), cooldownUntil: 0, bugBoostUntil: 0, buddySince: now,
    tokenBaseline: {}, tokenRemainder: 0, daily: { date: localDay(now), rawExp: 0 },
    rewardedDone: [], visitedWorkspaces: [], nextId: 1, lastResult: null,
  }
}

export function addExp(pokemon: Pokemon, amount: number) {
  if (pokemon.encrypted) return
  pokemon.exp += amount
  while (pokemon.level < MAX_LEVEL) {
    const needed = nextLevelExp(pokemon.level, pokemon.speciesId)
    if (pokemon.exp < needed) break
    pokemon.exp -= needed
    pokemon.level++
  }
  if (pokemon.level === MAX_LEVEL) pokemon.exp = 0
}

export function candyFor(state: GameState, uid: string, catalog: Species[]) {
  if (!Object.hasOwn(state.box, uid)) return null
  const member = state.box[uid]
  if (member.encrypted || isTraining(state, uid)) return null
  const familyId = speciesIndex(catalog).familyById.get(member.speciesId)
  if (familyId === undefined) return null
  return { familyId, count: state.candies?.[familyId] ?? 0,
    expGain: Math.ceil(nextLevelExp(member.level, member.speciesId) / 2) }
}

export function useCandy(state: GameState, uid: string, expectedCount: number, catalog: Species[]) {
  if (isTraining(state, uid)) {
    state.lastResult = { kind: 'invalid', message: '수련에서 돌아오면 사탕을 사용할 수 있어요.' }
    return
  }
  if (state.box[uid]?.encrypted) {
    state.lastResult = { kind: 'invalid', message: '복호화 후 사탕을 사용할 수 있어요.' }
    return
  }
  const candy = candyFor(state, uid, catalog)
  if (!candy || !state.candies || !Number.isSafeInteger(expectedCount) || expectedCount <= 0 ||
      candy.count !== expectedCount) {
    state.lastResult = { kind: 'invalid', message: '사탕 수량을 확인하고 다시 선택해 주세요.' }
    return
  }
  if (!candy.expGain) {
    state.lastResult = { kind: 'invalid', message: '최고 레벨에 도달해 사탕을 사용할 수 없어요.' }
    return
  }
  const member = state.box[uid]
  state.candies[candy.familyId]--
  addExp(member, candy.expGain)
  const name = formOf(speciesIndex(catalog).byId.get(member.speciesId)!, member.form).name
  state.lastResult = { kind: 'candy', message: name + '에게 사탕 1개를 주었어요. 경험치 +' + candy.expGain }
}

// Excludes object prototype keys from all external ID dictionaries.
export function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
    !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

export function addPokemon(state: GameState, speciesId: number, level: number, now: number, form?: string, shiny?: boolean,
    rng: () => number = Math.random) {
  const uid = 'p-' + state.nextId++
  state.box[uid] = { uid, speciesId, level, exp: 0, friendship: 70, caughtAt: now, partyExpRemainder: 0,
    ivs: rollIvs(speciesId, rng), ...(form ? { form } : {}), ...(shiny !== undefined && { shiny }) }
  registerCaught(state, state.box[uid])
  if (!state.league?.roster && state.party.length < 6) state.party.push(uid)
  if (!state.buddy) {
    state.buddy = uid
    state.buddySince = now
  }
  return state.box[uid]
}

export function addEgg(state: GameState, catalog: Species[], now: number, rng: () => number, source?: Source) {
  if (state.eggs.length >= 3) return false
  const birth = source && replayBirth(source,catalog)
  const species = birth ? speciesIndex(catalog).byId.get(birth.speciesId) : eggSpecies(state, catalog, now, rng)
  if (!species) return false
  const form = birth ? birth.form : pickForm(species, rng)?.name
  state.eggs.push({ id: 'egg-' + state.nextId++, speciesId: species.id, tokens: 0,
    ...(source && {source}), ...(form ? { form } : {}) })
  return true
}

export function dailyExp(rawExp: number) {
  const full = Math.min(300, rawExp)
  const half = Math.min(300, Math.max(0, rawExp - 300)) / 2
  const fifth = Math.max(0, rawExp - 600) / 5
  return Math.floor(full + half + fifth)
}

function sessionTotals(sessions: { id: string; total: number }[]) {
  // A repeated or reordered row in the same response represents one session.
  const totals = new Map<string, number>()
  for (const row of sessions) {
    if (!row || !validId(row.id) || !Number.isSafeInteger(row.total) || row.total < 0) continue
    totals.set(row.id, Math.max(totals.get(row.id) ?? 0, row.total))
  }
  return totals
}

// The first reading after reclaim is a baseline, including any still-running sessions.
export function rebaseTokens(state: GameState, sessions: { id: string; total: number }[]): GameState {
  const tokenBaseline: GameState['tokenBaseline'] = {}
  for (const [id, total] of sessionTotals(sessions)) {
    const old = state.tokenBaseline[id]
    const peak = Array.isArray(old) ? old[1] ?? old[0] : old
    tokenBaseline[id] = state.wallet && peak > total ? [total, peak] : total
  }
  return { ...state, tokenBaseline }
}

export function collectTokens(state: GameState, sessions: { id: string; total: number }[], catalog: Species[], now: number, rng: () => number, owner?:string): number {
  let earned = 0
  const totals = sessionTotals(sessions)
  if (!totals.size) return 0
  const today = localDay(now)
  if (state.buddy) ensureWallet(state, today)
  let newPeakTokens = 0
  for (const [id, total] of totals) {
    const baseline = state.tokenBaseline[id]
    const before = Array.isArray(baseline) ? baseline[0] : baseline
    if (before !== undefined && total > before) {
      earned = Math.min(Number.MAX_SAFE_INTEGER - 1000, earned + (total - before))
    }
    if (state.wallet && state.buddy) {
      // EXP and eggs still accept a reset. Money is paid only above the last
      // known peak, with no second dictionary of session IDs or poll history.
      const peak = Array.isArray(baseline) ? baseline[1] : baseline
      if (peak !== undefined && total > peak) {
        newPeakTokens = Math.min(Number.MAX_SAFE_INTEGER, newPeakTokens + (total - peak))
      }
      const floor = peak ?? before ?? total
      state.tokenBaseline[id] = total < floor ? [total, floor] : total
    } else {
      state.tokenBaseline[id] = total
    }
  }
  if (state.wallet && state.buddy) {
    creditTokens(state.wallet, Math.min(MAX_DAY_TOKENS, newPeakTokens), today)
    if (newPeakTokens) Object.assign(state, creditBattleGauge(state, { type: 'tokens', amount: newPeakTokens }, now))
  }
  if (!state.buddy || earned === 0) return earned
  if (state.daily.date !== today) state.daily = { date: today, rawExp: 0 }
  const tokens = state.tokenRemainder + earned
  const raw = Math.floor(tokens / 1000)
  state.tokenRemainder = tokens % 1000
  const before = dailyExp(state.daily.rawExp)
  state.daily.rawExp = Math.min(Number.MAX_SAFE_INTEGER, state.daily.rawExp + raw)
  const delta = dailyExp(state.daily.rawExp) - before
  for (const uid of state.party) {
    const member = state.box[uid]
    if (member.encrypted) continue
    if (uid === state.buddy) addExp(member, delta)
    else {
      const tenths = member.partyExpRemainder + 3 * delta
      addExp(member, Math.floor(tenths / 10))
      member.partyExpRemainder = tenths % 10
    }
  }
  const hatched: string[] = []
  for (const egg of state.eggs) {
    egg.tokens = Math.min(EGG_TOKENS, egg.tokens + earned)
    if (egg.tokens < EGG_TOKENS) continue
    const source = egg.source?.owner===owner ? egg.source : undefined
    const shiny = (source ? stream(source.seed,source.kind,'shiny')() : rng()) < SHINY_ODDS
    const hatchedMember = addPokemon(state, egg.speciesId, 1, now, egg.form, shiny, source ? stream(source.seed,source.kind,'ivs') : rng)
    if (source) hatchedMember.pendingBirth = {source,caughtAt:now,birth:{speciesId:egg.speciesId,level:1,shiny,ivs:hatchedMember.ivs!,...(egg.form && {form:egg.form})}}
    recordJournal(state, now, 'hatch', { speciesId: egg.speciesId, shiny })
    const row = speciesIndex(catalog).byId.get(egg.speciesId)
    const name = row ? formOf(row, egg.form).name : '포켓몬'
    hatched.push(shiny ? '✦ ' + name : name)
  }
  if (hatched.length) {
    state.eggs = state.eggs.filter(egg => egg.tokens < EGG_TOKENS)
    state.lastResult = { kind: 'hatch', message: '알에서 태어났어요! ' + hatched.join(', ') }
  }
  return earned
}
