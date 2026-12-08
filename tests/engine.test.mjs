import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { assertCaught } from './capture-assertions.mjs'
import { encounterRolls } from './encounter-rolls.mjs'
import { encounterDrawOdds } from '../src/engine/odds.ts'
import { MAX_LEVEL } from '../src/engine/progression.ts'
import { candyFor, captureChance, COIN_RULES, createGame, EGG_TOKENS, eligibleEncounterOdds, encounterOdds, evolutionOptions,
  markShinyEncounter, nextLevelExp, SHINY_ODDS, SHOP_PRICES, speciesCaptureChance, transition, validateGame, walletView } from '../src/engine/index.ts'

const catalog = JSON.parse(await readFile(new URL('../data/pokedex.json', import.meta.url), 'utf8'))
const now = new Date(2026, 0, 5, 12).getTime()
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, actual + ' ≠ ' + expected)
const sum = values => values.reduce((a, b) => a + b, 0)
const ivRolls = [0, .2, .4, .6, .8, .99]
function sequence(...rolls) {
  return () => {
    assert.ok(rolls.length > 0, 'unexpected RNG call')
    return rolls.shift()
  }
}
function seeded(seed) {
  let state = seed
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const step = (s, e, at = now, rng = sequence()) => transition(s, e, catalog, at, rng)
function start(level = 5) {
  const state = step(createGame(now), { type: 'starter', speciesId: 1 }, now, () => 0)
  state.box[state.buddy].level = level
  return state
}
const odds = state => encounterOdds(state, catalog, now)
const toss = (s, ball = 'ball', timing = 1) => ({ type: 'throw', encounterId: s.encounter.id, ball, timing })
function meet(s, id, form = 0, at = now, shinyRoll = .99) {
  return step(s, { type: 'tool', name: 'Read' }, at, sequence(...encounterRolls(s, catalog, id, at, { form, shiny: shinyRoll })))
}
function catchWild(s, id, form = 0) {
  const at = Math.max(now, s.cooldownUntil)
  const wild = meet(s, id, form, at)
  return step(wild, toss(wild), at, sequence(0, ...ivRolls))
}
// Token polls may roll for an encounter. These tests concern growth, so every roll misses.
const quiet = () => 0.99
const tokens = (state, total, at = now, id = 'session') => step(state, { type: 'tokens', sessions: [{ id, total }] }, at, quiet)
const expSinceOne = member => member.exp + sum(Array.from({ length: member.level - 1 }, (_, i) => nextLevelExp(i + 1, member.speciesId)))

test('starter choice is mandatory, single-use and awards a buddy, dex mark and an egg', () => {
  const original = createGame(now)
  assert.ok(validateGame(original))
  assert.equal(sum(Object.values(odds(original))), 0)
  const rejected = step(original, { type: 'starter', speciesId: 25 })
  assert.equal(rejected.starterId, null)
  for (const speciesId of [1, 4, 7]) {
    const s = step(original, { type: 'starter', speciesId }, now, () => 0)
    assert.equal(s.box[s.buddy].speciesId, speciesId)
    assert.equal(s.box[s.buddy].level, 5)
    assert.deepEqual(s.party, [s.buddy])
    assert.deepEqual(s.items, { ball: 5, greatBall: 0, ultraBall: 0, quickBall: 1, masterBall: 0 })
    assert.equal(s.eggs.length, 1)
    assert.equal(s.dex[speciesId], 'caught')
    assert.ok(validateGame(s))
    assert.equal(Object.keys(step(s, { type: 'starter', speciesId: 4 }).box).length, 1)
  }
  assert.deepEqual(original, createGame(now))
})

test('probability mass, 500th call boundary, recent history and failure boost', () => {
  let s = start()
  const base = odds(s)
  near(sum(Object.values(base)), .04)
  assert.ok(catalog.every(row => row.special ? base[row.id] === 0 : base[row.id] >= 0))
  assert.ok(base[4] > 0 && base[6] === 0 && base[984] === 0)
  for (let i = 0; i < 20; i++) s = step(s, { type: 'tool', name: 'functions.exec_command' }, now, sequence(.04))
  const heated = odds(s)
  assert.ok(heated[4] > heated[7] && heated[4] > base[4])
  assert.ok(heated[6] === 0 && heated[984] === 0)
  for (let i = 0; i < 20; i++) s = step(s, { type: 'tool', name: 'unknown tool' }, now, sequence(.04))
  const other = odds(s)
  assert.ok(other[19] > base[19]) // Rattata is Normal.
  assert.deepEqual(s.recentTools, Array(20).fill('other'))
  const failed = step(s, { type: 'done', id: 'fail', outcome: 'failure' })
  assert.ok(odds(failed)[10] > other[10])
  assert.deepEqual(encounterOdds(failed, catalog, now + 600_000), other)
  s.counters.tools = 498
  assert.equal(odds(s)[150], 0)
  s = step(s, { type: 'tool', name: 'Read' }, now, sequence(.9))
  const unlocked = odds(s)
  near(sum(Object.values(unlocked)), .04)
  near(sum(catalog.filter(row => row.special).map(row => unlocked[row.id])), .0004)
  assert.equal(meet(s, 150).encounter.speciesId, 150)
})

test('each sampled source interval produces that species at level 100 before the new tool changes history', () => {
  const s = start(100)
  s.counters.tools = 600
  s.recentTools = ['shell', 'shell', 'read', 'agent', 'other']
  const table = encounterDrawOdds(s, catalog, now, 100)
  const total = sum(Object.values(table))
  let preceding = 0
  for (const row of catalog) {
    const draw = (preceding + table[row.id] / 2) / total
    const actual = step(s, { type: 'tool', name: 'Write' }, now, sequence(.039999, .999, draw, .75, .99))
    assert.equal(actual.encounter.speciesId, row.id)
    assert.ok(validateGame(actual), row.id)
    preceding += table[row.id]
  }
  assert.equal(s.encounter, null)
  assert.equal(s.recentTools.length, 5)
  assert.equal(step(s, { type: 'tool', name: 'Write' }, now, sequence(.04)).encounter, null)
})

test('special-herd species flee less often after a failed throw', () => {
  const s = start()
  s.counters.tools = 500
  const legend = meet(s, 150)
  assert.equal(legend.encounter.speciesId, 150)
  const stayed = step(legend, toss(legend), now, sequence(.99, .1))
  assert.equal(stayed.lastResult.kind, 'missed')
  assert.equal(stayed.encounter.id, legend.encounter.id)
  const fled = step(stayed, toss(stayed), now, sequence(.99, .09999))
  assert.equal(fled.lastResult.kind, 'fled')
  assert.equal(fled.encounter, null)
  const ordinary = meet(start(), 4)
  assert.equal(step(ordinary, toss(ordinary), now, sequence(.99, .29999)).lastResult.kind, 'fled')
  assert.equal(step(ordinary, toss(ordinary), now, sequence(.99, .3)).lastResult.kind, 'missed')
})

test('seeded encounters match expected 4% frequency and reproduce exactly', () => {
  const pool = [catalog[0], catalog[3], catalog[6], catalog[149]]
  const s = start()
  s.counters.tools = 500
  function run() {
    const rng = seeded(0xBADF00D)
    const counts = { total: 0, special: 0 }
    for (let i = 0; i < 24_000; i++) {
      const wild = transition(s, { type: 'tool', name: 'Read' }, pool, now, rng).encounter
      if (wild) counts.total++
      if (wild?.speciesId === 150) counts.special++
    }
    return counts
  }
  const result = run()
  assert.deepEqual(run(), result)
  assert.ok(result.total > 840 && result.total < 1080)
  assert.ok(result.special > 1 && result.special < 25)
})

test('each encounter rolls shiny once at 1/512; retries, capture and evolution keep its color', () => {
  assert.equal(SHINY_ODDS, 1 / 512)
  const starter = start()
  starter.items.greatBall = 1
  const ordinary = meet(starter, 4, 0, now, SHINY_ODDS)
  assert.ok(!ordinary.encounter.shiny && !ordinary.lastResult.shiny)
  assert.equal(ordinary.shinyDex, undefined)
  const shiny = meet(starter, 4, 0, now, SHINY_ODDS - Number.EPSILON)
  assert.equal(shiny.encounter.shiny, true)
  assert.equal(shiny.lastResult.shiny, true)
  assert.deepEqual(shiny.shinyDex, {4:'seen'})
  assert.deepEqual(shiny.dex, {1:'caught', 4:'seen'})
  const missed = step(shiny, toss(shiny), now, sequence(.99, .99))
  assert.equal(missed.encounter.shiny, true)
  const fled = step(missed, toss(missed), now, sequence(.99, 0))
  assert.deepEqual(fled.shinyDex, {4:'seen'})
  const normalCatch = catchWild(fled, 4)
  assert.equal(normalCatch.dex[4], 'caught')
  assert.deepEqual(normalCatch.shinyDex, {4:'seen'})
  assert.ok(!normalCatch.box[normalCatch.party.at(-1)].shiny)
  const caught = step(missed, toss(missed, 'greatBall'), now, sequence(0, ...ivRolls))
  const uid = caught.party.at(-1)
  assert.equal(caught.box[uid].shiny, true)
  assert.equal(caught.lastResult.shiny, true)
  assert.deepEqual(caught.shinyDex, {4:'caught'})
  const later = meet(caught, 4, 0, caught.cooldownUntil, 0)
  assert.deepEqual(later.shinyDex, {4:'caught'})
  assert.ok(validateGame(later))

  Object.assign(caught.box[uid], { level: 36, exp: 0 })
  const chosen = step(caught, {type:'evolve', uid, to:5})
  assert.equal(chosen.box[uid].ball, 'greatBall')
  assert.equal(chosen.box[uid].shiny, true)
  const buddy = step(chosen, {type:'buddy', uid})
  const evolved = step(buddy, {type:'done', id:'grow', outcome:'success'})
  assert.deepEqual([evolved.box[uid].speciesId, evolved.box[uid].shiny], [6, true])
  assert.equal(evolved.box[uid].ball, 'greatBall')
  assert.deepEqual(evolved.shinyDex, {4:'caught', 5:'caught', 6:'caught'})
  assert.ok(validateGame(evolved))
})

test('the hatch threshold rolls each egg separately with the same shiny odds', () => {
  const started = start()
  const two = step(started, {type:'workspace', id:'second-egg'}, now, sequence(0))
  assert.ok(two.eggs.every(egg => !Object.hasOwn(egg, 'shiny')))
  const baseline = tokens(two, 0)
  for (const egg of baseline.eggs) egg.tokens = EGG_TOKENS - 2
  const poll = total => ({type:'tokens', sessions:[{id:'session', total}]})
  const almost = step(baseline, poll(1)) // No RNG until an egg actually hatches.
  assert.equal(almost.eggs.length, 2)
  const hatch = () => step(almost, poll(2), now, sequence(SHINY_ODDS, ...ivRolls, SHINY_ODDS - Number.EPSILON, ...ivRolls))
  const hatched = hatch()
  assert.deepEqual(hatched, hatch())
  assert.equal(hatched.eggs.length, 0)
  const [first, second] = hatched.party.slice(1).map(uid => hatched.box[uid])
  assert.ok(!first.shiny)
  assert.equal(second.shiny, true)
  assert.deepEqual(first.ivs, [0, 6, 12, 19, 25, 31])
  assert.deepEqual(second.ivs, first.ivs)
  assert.deepEqual(hatched.shinyDex, {[second.speciesId]:'caught'})
  assert.equal(hatched.lastResult.kind, 'hatch')
  assert.ok(validateGame(hatched))
  assert.strictEqual(step(hatched, poll(2)), hatched)
})

test('optional shiny fields validate strictly and a preview can mark its existing encounter', () => {
  const ordinary = meet(start(20), 25)
  const bytes = JSON.stringify(ordinary)
  assert.ok(validateGame(ordinary))
  assert.equal(JSON.stringify(ordinary), bytes)
  const forced = structuredClone(ordinary)
  forced.encounter.shiny = true
  assert.ok(validateGame(forced))
  markShinyEncounter(forced)
  assert.deepEqual(forced.shinyDex, {25:'seen'})
  assert.equal(forced.lastResult.shiny, true)
  const withFlag = (object, shiny) => ({...object, shiny})
  for (const shiny of [true, false, 0, 1, '', 'false', null, undefined, {}]) {
    const valid = typeof shiny === 'boolean'
    assert.equal(validateGame({...ordinary, encounter:withFlag(ordinary.encounter, shiny)}), valid)
    assert.equal(validateGame({...ordinary, box:{...ordinary.box, [ordinary.buddy]:withFlag(ordinary.box[ordinary.buddy], shiny)}}), valid)
    assert.equal(validateGame({...ordinary, lastResult:withFlag(ordinary.lastResult, shiny)}), valid)
  }
  for (const shinyDex of [null, undefined, [], 'seen', {0:'seen'}, {'01':'caught'}, {1026:'caught'}, {1:true}, {1:'unknown'}]) {
    assert.equal(validateGame({...ordinary, shinyDex}), false)
  }
  assert.equal(JSON.stringify(ordinary), bytes)
})

test('timers, spent inventory, form-specific roll, seen/caught and repeated throws', () => {
  for (const [form, name, rate] of [[0, '유성의 모습', 30], [.5, '코어의 모습', 255]]) {
    const s = meet(start(), 774, form)
    assert.deepEqual([s.encounter.form, s.encounter.captureRate, s.dex[774]], [name, rate, 'seen'])
    assert.equal(sum(Object.values(odds(s))), 0)
    near(sum(Object.values(eligibleEncounterOdds(s, catalog, now))), .04)
    assert.equal(step(s, { type: 'tool', name: 'Read' }, now + 180_000).encounter.id, s.encounter.id)
    assert.equal(step(s, toss(s, 'greatBall')).items.greatBall, 0)
    const empty = step(s, { ...toss(s), encounterId: 'stale' })
    assert.equal(empty.items.ball, 5)
    const chance = captureChance(rate, 'ball', 1.2)
    const missed = step(s, toss(s, 'ball', 1.2), now, sequence(chance, .3))
    assert.deepEqual([missed.lastResult.kind, missed.lastResult.chance, missed.lastResult.timing],
      ['missed', chance, 1.2])
    assert.equal(missed.items.ball, 4)
    assert.equal(missed.encounter.id, s.encounter.id)
    const caught = step(missed, toss(s), now, sequence(0, ...ivRolls))
    assert.equal(caught.items.ball, 3)
    assert.equal(caught.dex[774], 'caught')
    assert.equal(caught.box[caught.party[1]].form, name)
    assert.equal(caught.encounter, null)
    assert.ok(validateGame(caught))
    assert.equal(step(caught, toss(s)).items.ball, 3)
    assert.equal(sum(Object.values(encounterOdds(caught, catalog, now + 179_999))), 0)
    near(sum(Object.values(encounterOdds(caught, catalog, now + 180_000))), .04)
    const fled = step(s, toss(s), now, sequence(.99, .29999))
    assert.equal(fled.lastResult.kind, 'fled')
    assert.equal(fled.dex[774], 'seen')
    assert.equal(fled.encounter, null)
    assert.equal(fled.items.ball, 4)
    assert.equal(fled.lastResult.chance, captureChance(rate, 'ball', 1))
  }
  const s = meet(start(), 1)
  assert.equal(s.dex[1], 'caught')
  assert.equal(step(s, { type: 'tick' }, now + 599_999).encounter.id, s.encounter.id)
  const expired = step(s, toss(s), now + 600_000)
  assert.equal(expired.lastResult.kind, 'expired')
  assert.equal(expired.encounter, null)
  assert.equal(expired.items.ball, 5)
  near(sum(Object.values(encounterOdds(s, catalog, now + 600_000))), .04)
})

test('success rewards are idempotent, every fifth gives a usable Great Ball, friendship caps', () => {
  let s = start()
  for (let i = 0; i < 5; i++) {
    const done = { type: 'done', id: 'success-' + i, outcome: 'success' }
    s = step(s, done)
    assert.strictEqual(step(s, done), s)
  }
  assert.equal(s.items.ball, 10)
  assert.equal(s.items.greatBall, 1)
  assert.equal(s.box[s.buddy].friendship, 80)
  assert.equal(s.box[s.buddy].exp, 25)
  const wild = meet(s, 129)
  const caught = step(wild, toss(wild, 'greatBall', 1.5), now, sequence(.94999, ...ivRolls))
  assert.equal(caught.items.greatBall, 0)
  assert.equal(caught.lastResult.chance, .95)
  assert.equal(caught.lastResult.timing, 1.5)
  assertCaught(wild, caught)
  assert.equal(step(s, { type: 'tick' }, now + 1_800_000).box[s.buddy].friendship, 81)
  assert.equal(step(s, { type: 'tick' }, now + 500 * 1_800_000, quiet).box[s.buddy].friendship, 255)
  assert.ok(validateGame(caught))
})

test('four ball rewards stack only on unique successful tasks at their exact milestones', () => {
  let state = start()
  for (let success = 1; success <= 40; success++) {
    const failure = { type: 'done', id: 'failure-' + success, outcome: 'failure' }
    const failed = step(state, failure)
    assert.deepEqual(failed.items, state.items)
    assert.strictEqual(step(failed, { ...failure, outcome: 'success' }), failed)
    const done = { type: 'done', id: 'success-' + success, outcome: 'success' }
    state = step(failed, done)
    assert.strictEqual(step(state, done), state)
    assert.deepEqual(state.items, { ball: 5 + success, greatBall: Math.floor(success / 5),
      quickBall: 1 + Math.floor(success / 10), ultraBall: Math.floor(success / 20), masterBall: 0 })
  }
  assert.equal(state.counters.successes, 40)
  assert.equal(state.counters.failures, 40)
})

test('only a valid throw spends the first-toss bonus, regardless of which ball misses', () => {
  let fresh = meet(start(), 774)
  for (const [event, kind] of [
    [toss(fresh, 'ultraBall'), 'empty'], [toss(fresh, 'greatBall'), 'empty'],
    [{ ...toss(fresh, 'quickBall'), encounterId: 'old-encounter' }, 'unavailable'],
    [toss(fresh, '__proto__'), 'invalid'], [toss(fresh, 'masterBall'), 'empty'],
    ...[0.99, 1.501, Infinity, NaN].map(timing => [toss(fresh, 'quickBall', timing), 'invalid']),
  ]) {
    const rejected = step(fresh, event)
    assert.equal(rejected.lastResult.kind, kind)
    assert.equal(rejected.encounter.hasThrown, false)
    assert.deepEqual(rejected.items, fresh.items)
    fresh = rejected
  }
  const expired = step(fresh, toss(fresh, 'quickBall'), fresh.encounter.expiresAt)
  assert.equal(expired.lastResult.kind, 'expired')
  assert.deepEqual(expired.items, fresh.items)
  Object.assign(fresh.items, { greatBall: 1, ultraBall: 1, quickBall: 2 })
  const multipliers = { ball: 1, greatBall: 1.5, ultraBall: 2, quickBall: 3 }
  for (const [ball, multiplier] of Object.entries(multipliers)) {
    const missed = step(fresh, toss(fresh, ball), now, sequence(.99, .99))
    near(missed.lastResult.chance, .14 * multiplier)
    assert.equal(missed.lastResult.kind, 'missed')
    assert.equal(missed.encounter.hasThrown, true)
    assert.deepEqual(missed.items, { ...fresh.items, [ball]: fresh.items[ball] - 1 })
    assert.ok(validateGame(missed))
    const reopened = step(JSON.parse(JSON.stringify(missed)), { type: 'buddy', uid: missed.buddy })
    const retry = step(reopened, toss(reopened, 'quickBall'), now, sequence(.15, 0))
    near(retry.lastResult.chance, .14)
    assert.equal(retry.lastResult.kind, 'fled')
    assert.equal(retry.items.quickBall, missed.items.quickBall - 1)
    assert.ok(validateGame(retry))
    const next = meet(retry, 774, 0, retry.cooldownUntil)
    assert.notEqual(next.encounter.id, missed.encounter.id)
    assert.equal(next.encounter.hasThrown, false)
  }
})

test('per-session baselines, counter resets, duplicate rows, remainder, daily tiers and party EXP', () => {
  const wild = meet(start(), 4)
  let s = step(wild, toss(wild), now, sequence(0, ...ivRolls))
  const [buddy, ally] = s.party
  const startExp = expSinceOne(s.box[buddy])
  s = tokens(s, 10_000_000)
  assert.equal(s.box[buddy].exp, 0)
  assert.strictEqual(tokens(s, 10_000_000), s)
  s = tokens(s, 4)
  s = tokens(s, 1003)
  assert.equal(s.tokenRemainder, 999)
  s = step(s, { type: 'tokens', sessions: [{ id: 'session', total: 1004 }, { id: 'session', total: 1003 },
    { id: 'new', total: 1_000_000 }, { id: '__proto__', total: 500 }] })
  assert.equal(s.box[buddy].exp, 1)
  assert.equal(s.tokenRemainder, 0)
  s = tokens(s, 650_004)
  assert.equal(s.daily.rawExp, 650)
  assert.equal(expSinceOne(s.box[buddy]) - startExp, 460)
  assert.equal(expSinceOne(s.box[ally]), 138)
  s = tokens(s, 651_004, now + 86_400_000)
  assert.equal(s.daily.rawExp, 1)
  assert.equal(expSinceOne(s.box[buddy]) - startExp, 461)
  assert.ok(validateGame(s))
})

test('eggs use acquisition weights, hatch once at 200k with max three and workspace replay protection', () => {
  let s = start()
  for (let i = 0; i < 4; i++) {
    const event = { type: 'workspace', id: 'work-' + i }
    s = step(s, event, now, sequence(.99, .9))
    assert.strictEqual(step(s, event), s)
  }
  assert.equal(s.eggs.length, 3)
  const speciesIds = s.eggs.map(egg => egg.speciesId)
  assert.ok(speciesIds.every(id => catalog[id - 1].baseStage && !catalog[id - 1].special))
  s = tokens(s, 900)
  s = tokens(s, 200_899)
  assert.ok(s.eggs.every(egg => egg.tokens === 199_999))
  s = tokens(s, 200_900)
  assert.equal(s.eggs.length, 0)
  assert.deepEqual(Object.values(s.box).slice(1).map(m => m.speciesId), speciesIds)
  assert.ok(speciesIds.every(id => s.dex[id] === 'caught'))
  assert.equal(step(s, { type: 'workspace', id: 'work-3' }).eggs.length, 0)
  assert.strictEqual(tokens(s, 200_900), s)
  assert.ok(validateGame(s))
})

test('wallet uses its own daily token remainder, both exact tier boundaries and a hard cap', () => {
  assert.deepEqual(COIN_RULES, { firstTokensPerCoin: 1000, firstCoins: 100, laterTokensPerCoin: 2500, dailyCap: 1500 })
  const midnight = new Date(2026, 0, 6).getTime()
  const at = midnight - 1
  const base = 9_000_000
  let state = tokens(start(), base, at)
  const baseline = state
  for (const [delta, earned] of [[0, 0], [999, 0], [1000, 1], [99_999, 99], [100_000, 100], [102_499, 100],
    [102_500, 101], [1_000_000, 460], [1_099_999, 499], [1_100_000, 500], [3_599_999, 1499], [3_600_000, 1500], [9_000_000, 1500]]) {
    state = tokens(state, base + delta, at)
    assert.deepEqual(walletView(state, at), { balance: earned, earnedToday: earned, purchaseSeq: 0 })
    assert.ok(validateGame(state))
  }
  assert.deepEqual(walletView(state, midnight), { balance: 1500, earnedToday: 0, purchaseSeq: 0 })
  state = tokens(state, base + 9_000_999, midnight)
  assert.equal(walletView(state, midnight).balance, 1500)
  state = tokens(state, base + 9_001_000, midnight)
  assert.deepEqual(walletView(state, midnight), { balance: 1501, earnedToday: 1, purchaseSeq: 0 })
  // A clock rollback cannot create an extra day of income or replay observed usage.
  state = tokens(state, base + 10_001_000, at)
  state = tokens(state, base + 10_001_000, midnight)
  assert.deepEqual(walletView(state, midnight), { balance: 1501, earnedToday: 1, purchaseSeq: 0 })
  for (const prior of [999, 102_499]) {
    const partial = tokens(baseline, base + prior, at)
    const next = tokens(partial, base + prior + 1, midnight)
    assert.equal(walletView(next, midnight).earnedToday, 0)
    assert.equal(walletView(tokens(next, base + prior + 1000, midnight), midnight).earnedToday, 1)
  }
})

test('unmarked wallets retain deposits, spending and partial progress across the rate change', () => {
  for (const [oldTokens, earned, delta, increase] of [[109_999, 100, 1, 1], [2_100_000, 300, 2_500, 1], [4_100_000, 500, 2_500, 1]]) {
    const state = tokens(start(), 0)
    state.wallet = {balance:12, date:state.wallet.date, purchaseSeq:3, dayTokens:oldTokens}
    assert.ok(validateGame(state))
    assert.deepEqual(walletView(state, now), {balance:12, purchaseSeq:3, earnedToday:earned})
    const next = tokens(state, delta)
    assert.deepEqual(walletView(next, now), {balance:12 + increase, purchaseSeq:3, earnedToday:earned + increase})
    assert.ok(validateGame(next))
    assert.deepEqual(tokens(next, delta).wallet, next.wallet)
  }
})

test('wallets saved at the old cap earn only above the saved session peak on the same day', () => {
  const peak = 6_000_000
  for (const fields of [{ dayTokens: 1_100_000, laterTokensPerCoin: 2500 }, { dayTokens: 4_100_000 }]) {
    let state = tokens(start(), peak)
    state.wallet = { balance: 70, date: state.wallet.date, purchaseSeq: 3, ...fields }
    assert.ok(validateGame(state))
    for (const [total, added] of [[peak, 0], [1000, 0], [peak, 0], [peak + 2499, 0], [peak + 2500, 1],
      [peak + 2_500_000, 1000], [peak + 2_510_000, 1000], [peak + 2_510_000, 1000]]) {
      state = tokens(state, total)
      assert.deepEqual(walletView(state, now), { balance: 70 + added, earnedToday: 500 + added, purchaseSeq: 3 })
      assert.ok(validateGame(state))
    }
  }
})

test('each legacy session sets its own first wallet baseline and retains its peak through stale reads', () => {
  const legacy = start()
  legacy.tokenBaseline = { early: 8_000, delayed: 2_000, unchanged: 7_000 }
  legacy.tokenRemainder = 999
  legacy.daily.rawExp = 500_000
  assert.deepEqual(walletView(legacy, now), { balance: 0, purchaseSeq: 0, earnedToday: 0 })
  assert.strictEqual(step(legacy, { type: 'tokens', sessions: [] }), legacy)
  let state = tokens(legacy, 7_000, now, 'unchanged')
  const survey = sessions => { state = step(state, { type: 'tokens', sessions }, now, quiet) }
  survey([{ id: 'early', total: 1_000 }, { id: 'early', total: 500 }, { id: 'new', total: 4_000 }])
  survey([{ id: 'delayed', total: 4_000_000 }])
  assert.equal(walletView(state, now).balance, 0)
  for (const total of [2_000, 1_000, 7_999, 8_000]) {
    state = tokens(state, total, now, 'early')
    assert.equal(walletView(state, now).balance, 0)
    assert.ok(validateGame(state))
  }
  assert.strictEqual(tokens(state, 8_000, now, 'early'), state)
  survey([{ id: 'early', total: 8_500 }, { id: 'early', total: 8_200 }, { id: 'new', total: 4_500 }])
  assert.equal(walletView(state, now).balance, 1)
  state = tokens(state, 500, now, 'early')
  const before = state.daily.rawExp
  state = tokens(state, 8_500, now, 'early')
  assert.equal(state.daily.rawExp - before, 8)
  assert.equal(walletView(state, now).balance, 1)
  state = tokens(state, 4_001_000, now, 'delayed')
  assert.equal(walletView(state, now).balance, 2)
  // A stable, increasing session retains the original compact numeric record.
  assert.deepEqual(state.tokenBaseline, { early: 8500, delayed: 4_001_000, unchanged: 7000, new: 4500 })
})

test('the encounter gauge rolls once per 100k tokens only while tool hooks are silent', () => {
  const poll = (state, total, rng = sequence(), at = now) => step(state, { type: 'tokens', sessions: [{ id: 'chat', total }] }, at, rng)
  let s = poll(start(), 0)
  assert.deepEqual(s.gauge, { tokens: 0, toolMark: 0, rolls: 0 })
  s = poll(s, 99_999)
  assert.equal(s.gauge.tokens, 99_999)
  s = poll(s, 250_000, sequence(0.99, ...ivRolls, 0.99, 0.99)) // One hatch and two encounter rolls.
  assert.deepEqual([s.gauge.tokens, s.gauge.rolls, s.counters.tools, s.encounter], [50_000, 2, 0, null])
  assert.ok(validateGame(s))
  // A hooked tool call in the same period already rolled for this work.
  s = step(s, { type: 'tool', name: 'Read' }, now, sequence(0.99))
  s = poll(s, 900_000)
  assert.deepEqual(s.gauge, { tokens: 0, toolMark: 1, rolls: 2 })
  // A long absence is capped at ten rolls; a hit draws a species like a tool call.
  s = poll(s, 5_000_000, sequence(...Array(9).fill(0.99), ...encounterRolls(s, catalog, 172, now)))
  assert.deepEqual([s.gauge.tokens, s.gauge.rolls, s.encounter.speciesId], [0, 12, 172])
  assert.ok(validateGame(s))
})

test('token rolls count toward the special herd threshold', () => {
  const s = start()
  s.counters.tools = 300
  s.gauge = { tokens: 0, toolMark: 300, rolls: 199 }
  const special = catalog.filter(sp => sp.special).map(sp => sp.id)
  assert.ok(special.some(id => eligibleEncounterOdds(s, catalog, now)[id] > 0))
  s.gauge.rolls = 198
  assert.ok(special.every(id => eligibleEncounterOdds(s, catalog, now)[id] === 0))
})

test('purchases spend the host price for one ball, with a durable sequence and safe integer bounds', () => {
  assert.deepEqual(SHOP_PRICES, { ball: 20, greatBall: 35, ultraBall: 50, quickBall: 60, masterBall: 50_000 })
  const funded = tokens(tokens(start(), 0), 1_100_000)
  const buy = (state, ball, expectedPurchaseSeq) => step(state, { type: 'buy', ball, expectedPurchaseSeq })
  let state = funded
  for (const ball of ['ball', 'greatBall', 'ultraBall', 'quickBall']) {
    const { balance, purchaseSeq } = walletView(state, now)
    const next = buy(state, ball, purchaseSeq)
    assert.deepEqual(next.items, { ...state.items, [ball]: state.items[ball] + 1 })
    assert.deepEqual(walletView(next, now), { balance: balance - SHOP_PRICES[ball], purchaseSeq: purchaseSeq + 1, earnedToday: 500 })
    const duplicate = buy(next, ball, purchaseSeq)
    assert.equal(duplicate.lastResult.kind, 'invalid')
    assert.deepEqual(duplicate.wallet, next.wallet)
    assert.deepEqual(duplicate.items, next.items)
    state = next
  }
  const max = Number.MAX_SAFE_INTEGER
  for (const [source, ball, seq] of [
    [state, 'masterBall', 4], [state, '__proto__', 4], [start(), 'ball', 0],
    [{ ...createGame(now), wallet: funded.wallet }, 'ball', 0],
    [{ ...funded, items: { ...funded.items, ball: max } }, 'ball', 0],
    [{ ...funded, items: { ...funded.items, masterBall: .5 }, wallet: { ...funded.wallet, balance: 50_000 } }, 'masterBall', 0],
    [{ ...funded, wallet: { ...funded.wallet, balance: max + 1 } }, 'ball', 0],
    [{ ...funded, wallet: { ...funded.wallet, purchaseSeq: max } }, 'ball', max],
    ...[0, 5, -1, 4.5, '4', undefined, NaN, max + 1].map(seq => [state, 'ball', seq]),
  ]) {
    const rejected = buy(source, ball, seq)
    assert.equal(rejected.lastResult.kind, 'invalid')
    assert.deepEqual({ ...rejected, lastResult: source.lastResult }, source)
  }
  const full = { ...funded, items: Object.fromEntries(Object.keys(SHOP_PRICES).map(k => [k, max])),
    counters: { ...funded.counters, successes: 19 }, wallet: { ...funded.wallet, balance: max - 1 } }
  const credit = tokens(full, 6_000_000, now + 86_400_000)
  assert.equal(credit.wallet.balance, max)
  assert.equal(walletView(credit, now + 86_400_000).earnedToday, 1)
  const reward = step(credit, { type: 'done', id: 'completed', outcome: 'success' })
  assert.deepEqual(reward.items, full.items)
  assert.ok(validateGame(reward))
})

test('Master Ball catches every species and form on any valid first or repeat throw', () => {
  for (const species of catalog) {
    for (const target of [species, ...(species.forms ?? [])]) {
      assert.equal(speciesCaptureChance(target, 'masterBall', 1), 1)
      assert.equal(speciesCaptureChance(target, 'masterBall', 1.5, true), 1)
    }
  }
  for (const timing of [1, 1.27, 1.5]) {
    for (const retry of [false, true]) {
      let wild = meet(start(), 774, retry ? .9 : 0)
      wild.items.masterBall = 1
      if (retry) wild = step(wild, toss(wild, 'ball'), now, sequence(.99, .99))
      for (const event of [toss(wild, 'masterBall', 1.51), { ...toss(wild, 'masterBall'), encounterId: 'stale' }]) {
        const rejected = step(wild, event)
        assert.deepEqual(rejected.items, wild.items)
        assert.deepEqual(rejected.encounter, wild.encounter)
      }
      const expired = step(wild, toss(wild, 'masterBall'), wild.encounter.expiresAt)
      assert.equal(expired.items.masterBall, 1)
      const caught = step(wild, toss(wild, 'masterBall', timing), now, sequence(...ivRolls))
      assertCaught(wild, caught)
      assert.equal(caught.lastResult.chance, 1)
      assert.equal(caught.lastResult.timing, timing)
      assert.equal(caught.lastResult.ball, 'masterBall')
      assert.equal(caught.box[caught.party[1]].ball, 'masterBall')
      assert.equal(caught.items.masterBall, 0)
      assert.equal(caught.box[caught.party[1]].form, wild.encounter.form)
      assert.ok(validateGame(caught))
      for (const fields of [{ kind: 'missed' }, { kind: 'fled' }, { chance: .95 }, { ball: 'ball' }]) {
        assert.equal(validateGame({ ...caught, lastResult: { ...caught.lastResult, ...fields } }), false)
      }
      assert.equal(step(caught, toss(wild, 'masterBall')).items.masterBall, 0)
    }
  }
})

test('signed wallet fields and compact session checkpoints require canonical ranges', () => {
  const state = tokens(start(), 0)
  for (const wallet of [null, undefined, [], {}, { ...state.wallet, date: '2026-02-30' },
    { ...state.wallet, date: '2026-1-05' }, { ...state.wallet, dayTokens: 3_600_001 },
    { balance:0, purchaseSeq:0, date:state.wallet.date, dayTokens:14_100_001 },
    { ...state.wallet, laterTokensPerCoin:0 },
    ...['purchaseSeq', 'balance', 'dayTokens'].flatMap(key =>
      [-1, .5, '0', undefined, Number.MAX_SAFE_INTEGER + 1].map(value => ({ ...state.wallet, [key]: value })))]) {
    assert.equal(validateGame({ ...state, wallet }), false)
  }
  for (const checkpoint of [[], [null], [0, 0], [1, 0], [0, .5], [0, 1, 2], [2 ** 53], '0', null]) {
    assert.equal(validateGame({ ...state, tokenBaseline: { id: checkpoint } }), false)
  }
  const missingWallet = { ...state, tokenBaseline: { id: [10, 1000] } }
  delete missingWallet.wallet
  assert.equal(validateGame(missingWallet), false)
})

test('party membership, buddy switch and confirmation-only branched evolution retain identity and old dex', () => {
  const wild = meet(start(), 133)
  let s = step(wild, toss(wild), now, sequence(0, ...ivRolls))
  const [old, uid] = s.party
  assert.deepEqual(step(s, { type: 'party', uids: [uid, uid] }).party, [old, uid])
  s = step(s, { type: 'party', uids: [uid] })
  assert.equal(s.buddy, uid)
  s = step(s, { type: 'buddy', uid: old })
  assert.deepEqual(s.party, [uid, old])
  s = step(s, { type: 'buddy', uid })
  assert.deepEqual(evolutionOptions(s, uid, catalog), [])
  assert.equal(step(s, { type: 'evolve', uid, to: 134 }).box[uid].speciesId, 133)
  s = tokens(tokens(s, 0), 5_000_000_000)
  s = step(s, { type: 'tick' }, now + 100 * 1_800_000, quiet)
  assert.equal(s.box[uid].level, MAX_LEVEL)
  assert.equal(s.box[uid].exp, 0)
  assert.equal(s.box[uid].speciesId, 133)
  assert.deepEqual(evolutionOptions(s, uid, catalog), [134, 135, 136, 196, 197, 470, 471, 700])
  s = step(s, { type: 'evolve', uid, to: 700 })
  assert.equal(s.box[uid].speciesId, 700)
  assert.equal(s.box[uid].level, MAX_LEVEL)
  assert.equal(s.buddy, uid)
  assert.equal(s.dex[133], 'caught')
  assert.equal(s.dex[700], 'caught')
  assert.ok(validateGame(JSON.parse(JSON.stringify(s))))
})

test('saves accept levels 1 through 100 with EXP below the threshold and zero EXP at the cap', () => {
  const s = start(), member = s.box[s.buddy]
  for (let level = 1; level <= 100; level++) {
    member.level = level
    member.exp = level === 100 ? 0 : nextLevelExp(level, member.speciesId) - 1
    assert.ok(validateGame(s), 'level ' + level)
    member.exp++
    assert.equal(validateGame(s), false)
  }
  for (const level of [0, 100.5, 101]) {
    Object.assign(member, { level, exp: 0 })
    assert.equal(validateGame(s), false)
  }
})

test('invalid and inconsistent save structures fail validation without throwing', () => {
  const good = meet(start(), 774, .7)
  for (const value of [null, [], 1, {}, { ...good, version: 2 }, { ...good, party: ['__proto__'] },
    { ...good, items: { ball: -1, greatBall: 0 } }, { ...good, nextId: 1 }, { ...good, dex: {} },
    { ...good, encounter: { ...good.encounter, captureRate: 30 } }, { ...good, eggs: [null] },
    { ...good, visitedWorkspaces: ['a', 'a'] }, { ...good, recentTools: ['__proto__'] }]) {
    assert.equal(validateGame(value), false)
  }
})

test('new v1 ball fields are optional on disk and strictly validated whenever present', () => {
  const legacy = meet(start(), 774)
  delete legacy.items.quickBall
  delete legacy.items.ultraBall
  delete legacy.items.masterBall
  delete legacy.encounter.hasThrown
  const bytes = JSON.stringify(legacy)
  assert.ok(validateGame(legacy))
  assert.equal(JSON.stringify(legacy), bytes)
  for (const key of ['quickBall', 'ultraBall', 'masterBall']) {
    for (const count of [0, 1, Number.MAX_SAFE_INTEGER]) assert.ok(validateGame({ ...legacy, items: { ...legacy.items, [key]: count } }))
    for (const count of [-1, 1.5, 2 ** 53, '1', true, undefined, null]) {
      assert.equal(validateGame({ ...legacy, items: { ...legacy.items, [key]: count } }), false)
    }
  }
  for (const hasThrown of [true, false]) assert.ok(validateGame({ ...legacy, encounter: { ...legacy.encounter, hasThrown } }))
  for (const hasThrown of [0, 1, 'false', null, undefined]) {
    assert.equal(validateGame({ ...legacy, encounter: { ...legacy.encounter, hasThrown } }), false)
  }
  const missed = step(legacy, toss(legacy, 'quickBall'), now, sequence(.98, .9))
  assert.ok(validateGame(missed))
  assert.equal(validateGame({ ...missed, lastResult: { ...missed.lastResult, ball: 'constructor' } }), false)
})

test('only a successful repeat catch of the same species awards family candy, including other forms', () => {
  const started = start(16)
  const first = catchWild(started, 2) // Ivysaur is new even though the starter belongs to its family.
  assert.equal(Object.hasOwn(first, 'candies'), false)
  const wild = meet(first, 1, 0, first.cooldownUntil)
  const missed = step(wild, toss(wild), first.cooldownUntil, sequence(.99, .99))
  assert.equal(Object.hasOwn(missed, 'candies'), false)
  const duplicate = step(missed, toss(wild), first.cooldownUntil, sequence(0, ...ivRolls))
  assert.deepEqual(duplicate.candies, { 1: 1 })
  assert.deepEqual(Object.values(duplicate.box).map(m => m.speciesId), [1, 2, 1])
  assert.equal(duplicate.lastResult.kind, 'caught')
  assert.match(duplicate.lastResult.message, /이상해씨.*사탕 1개/)
  assert.deepEqual(step(duplicate, toss(wild), first.cooldownUntil).candies, { 1: 1 })

  const meteor = catchWild(duplicate, 774, 0)
  const core = catchWild(meteor, 774, .9)
  assert.deepEqual(core.candies, { 1: 1, 774: 1 })
  assert.deepEqual(Object.values(core.box).slice(-2).map(m => m.form), ['유성의 모습', '코어의 모습'])
  assert.ok(validateGame(core))
})

test('session EXP evolves each growing party member through eligible stages, alongside a hatch', () => {
  const legacy = catchWild(start(), 10)
  const [buddy, ally] = legacy.party
  Object.assign(legacy.box[buddy], { level: 31, exp: nextLevelExp(31, 1) - 1 })
  Object.assign(legacy.box[ally], { level: 9, exp: nextLevelExp(9, 10) - 1 })
  Object.assign(legacy.eggs[0], { speciesId: 4, tokens: EGG_TOKENS - 4000 })
  const bytes = JSON.stringify(legacy)
  assert.ok(validateGame(legacy))
  assert.deepEqual(candyFor(legacy, ally, catalog), { familyId: 10, count: 0, expGain: 136 })
  assert.strictEqual(step(legacy, { type: 'tick' }), legacy)
  assert.equal(JSON.stringify(legacy), bytes)

  const baseline = tokens(legacy, 0)
  assert.equal(baseline.box[buddy].speciesId, 1)
  assert.equal(tokens(baseline, 1000).box[ally].speciesId, 10) // 0 whole party EXP
  const grown = tokens(baseline, 4000)
  assert.deepEqual(grown.box[buddy], { ...legacy.box[buddy], speciesId: 3, level: 32, exp: 3 })
  assert.deepEqual(grown.box[ally], { ...legacy.box[ally], speciesId: 12, level: 10, exp: 0, partyExpRemainder: 2 })
  assert.deepEqual(grown.party.slice(0, 2), [buddy, ally])
  assert.equal(grown.buddy, buddy)
  assert.equal(grown.lastResult.kind, 'hatch')
  assert.match(grown.lastResult.message, /파이리/)
  assert.ok(grown.lastResult.message.includes('이상해씨 → 이상해풀 → 이상해꽃 (' + buddy + ')'))
  assert.ok(grown.lastResult.message.includes('캐터피 → 단데기 → 버터플 (' + ally + ')'))
  assert.equal(grown.eggs.length, 0)
  assert.equal(grown.box[grown.party[2]].speciesId, 4)
  for (const id of [1, 2, 3, 10, 11, 12, 4]) assert.equal(grown.dex[id], 'caught')
  assert.equal(Object.hasOwn(grown, 'candies'), false)
  const captures = catchWild(catchWild(grown, 2), 4)
  assert.deepEqual(captures.candies, { 1: 1, 4: 1 }) // Both earlier dex marks count without a prior wild catch.
  assert.equal(JSON.stringify(legacy), bytes)
  assert.ok(validateGame(captures))
})

test('friendship from a completed task or elapsed time evolves the buddy and retains a concurrent catch roll', () => {
  const owned = catchWild(start(), 172)
  const uid = owned.party[1]
  const buddy = step(owned, { type: 'buddy', uid })
  buddy.box[uid].friendship = 218
  const done = step(buddy, { type: 'done', id: 'success', outcome: 'success' }, now, sequence(.1))
  assert.deepEqual(done.box[uid], { ...buddy.box[uid], speciesId: 25, friendship: 220, exp: 5 })
  assert.equal(done.lastResult.kind, 'friendship')
  assert.match(done.lastResult.message, /최고의 파트너/)
  assert.match(done.lastResult.message, /피츄 → 피카츄/)
  assert.equal(Object.hasOwn(done, 'candies'), false)
  assert.strictEqual(step(done, { type: 'done', id: 'success', outcome: 'success' }), done)

  buddy.box[uid].friendship = 219
  const at = owned.cooldownUntil
  buddy.buddySince = at - 1_800_000 + 1
  const wild = meet(buddy, 1, 0, at)
  assert.equal(wild.box[uid].speciesId, 172)
  const caught = step(wild, toss(wild, 'ball', 1.2), at + 1, sequence(0, ...ivRolls))
  assert.deepEqual(caught.box[uid], { ...buddy.box[uid], speciesId: 25, friendship: 220 })
  const { message, ...roll } = caught.lastResult
  assert.deepEqual(roll, { kind: 'friendship', chance: captureChance(45, 'ball', 1.2), timing: 1.2, ball: 'ball', at: at + 1 })
  assert.match(message, /최고의 파트너/)
  assert.match(message, /이상해씨.*사탕 1개.*피츄 → 피카츄/)
  assert.deepEqual(caught.candies, { 1: 1 })
  assert.ok(validateGame(caught))
})

test('boxed candy uses the whole-level threshold, carries EXP, triggers evolution and rejects stale retries', () => {
  let s = catchWild(catchWild(catchWild(start(20), 25), 25), 25)
  const [starter, uid, other] = s.party
  s = step(s, { type: 'party', uids: [starter] })
  Object.assign(s.box[uid], { level: 19, friendship: 80, exp: nextLevelExp(19, 25) - 2 })
  assert.equal(s.dex[172], undefined)
  assert.doesNotMatch(s.lastResult.message, /피츄/)
  assert.deepEqual(candyFor(s, uid, catalog), { familyId: 172, count: 2, expGain: 571 })
  assert.deepEqual(candyFor(s, starter, catalog), { familyId: 1, count: 0, expGain: Math.ceil(nextLevelExp(20, 1) / 2) })
  assert.equal(candyFor(s, '__proto__', catalog), null)
  const action = { type: 'candy', uid, expectedCount: 2 }
  const fed = step(s, action)
  assert.equal(fed.box[uid].speciesId, 25)
  assert.match(fed.lastResult.message, /사탕 1개.*571/)
  const grown = step(fed, { type: 'evolve', uid, to: 26 })
  assert.deepEqual(grown.box[uid], { ...s.box[uid], speciesId: 26, level: 20, exp: 569 })
  assert.deepEqual(grown.candies, { 172: 1 })
  assert.equal(candyFor(grown, other, catalog).count, 1)
  assert.deepEqual(grown.party, [starter])
  assert.equal(grown.lastResult.kind, 'evolved')
  assert.match(grown.lastResult.message, /라이츄/)
  assert.doesNotMatch(grown.lastResult.message, /피츄/)
  assert.equal(grown.dex[26], 'caught')
  assert.equal(grown.dex[172], undefined)
  for (const event of [action, { ...action, uid: other }, { ...action, uid: starter, expectedCount: 1 },
    { ...action, uid: 'unknown', expectedCount: 1 }, ...[0, -1, 1.5, '1', undefined, NaN].map(expectedCount => ({ ...action, expectedCount }))]) {
    const rejected = step(grown, event)
    assert.equal(rejected.lastResult.kind, 'invalid')
    assert.deepEqual({ ...rejected, lastResult: grown.lastResult }, grown)
  }
  Object.assign(grown.box[uid], { level: MAX_LEVEL - 1, exp: nextLevelExp(MAX_LEVEL - 1, 26) - 1 })
  const capped = step(grown, { ...action, expectedCount: 1 })
  assert.deepEqual([capped.box[uid].level, capped.box[uid].exp], [MAX_LEVEL, 0])
  assert.deepEqual(candyFor(capped, uid, catalog), { familyId: 172, count: 0, expGain: 0 })
  capped.candies[172] = 2
  const refused = step(capped, action)
  assert.equal(refused.lastResult.kind, 'invalid')
  assert.deepEqual({ ...refused, lastResult: capped.lastResult }, capped)
  assert.ok(validateGame(refused))
})

test('Zweilous evolves when it grows to its original minimum level of 64', () => {
  const owned = catchWild(start(50), 634)
  const uid = owned.party[1]
  Object.assign(owned.box[uid], { level: 63, exp: 0 })
  owned.candies = { 633: 2 }
  const first = step(owned, { type: 'candy', uid, expectedCount: 2 })
  assert.deepEqual([first.box[uid].level, first.box[uid].speciesId], [63, 634])
  const second = step(first, { type: 'candy', uid, expectedCount: 1 })
  assert.deepEqual([second.box[uid].level, second.box[uid].speciesId], [64, 635])
})

test('catalog forks always require a choice, including Eevee with partial eligibility and Nincada with one eligible path', () => {
  for (const [id, friendship, eligible, unavailable] of [
    [133, 80, [134, 135, 136, 470, 471], 700],
    [290, 70, [291], 292],
  ]) {
    const owned = catchWild(start(60), id)
    const uid = owned.party[1]
    Object.assign(owned.box[uid], { level: 19, friendship, exp: nextLevelExp(19, id) - 1 })
    owned.candies = { [id]: 1 }
    const ready = step(owned, { type: 'candy', uid, expectedCount: 1 })
    assert.equal(ready.box[uid].speciesId, id)
    assert.deepEqual(evolutionOptions(ready, uid, catalog), eligible)
    assert.equal(step(ready, { type: 'evolve', uid, to: unavailable }).box[uid].speciesId, id)
    const chosen = step(ready, { type: 'evolve', uid, to: eligible[0] })
    assert.deepEqual(chosen.box[uid], { ...ready.box[uid], speciesId: eligible[0] })
    assert.equal(candyFor(chosen, uid, catalog).familyId, id)
    assert.deepEqual(chosen.candies, { [id]: 0 })
    if (id === 133) {
      const sibling = catchWild(chosen, 135)
      const refill = catchWild(sibling, 135)
      assert.deepEqual(refill.candies, { 133: 1 })
      assert.equal(step(refill, { type: 'candy', uid, expectedCount: 1 }).box[uid].speciesId, 134)
    }
  }
})

test('a chain stops at a catalog fork and duplicate rules for one destination still permit automatic evolution', () => {
  const oddish = catchWild(start(), 43)
  const uid = oddish.party[1]
  Object.assign(oddish.box[uid], { level: 21, friendship: 80 })
  oddish.candies = { 43: 1 }
  const gloom = step(oddish, { type: 'candy', uid, expectedCount: 1 })
  assert.equal(gloom.box[uid].speciesId, 44)
  assert.deepEqual(evolutionOptions(gloom, uid, catalog), [45, 182])
  const duplicateRules = [
    { ...catalog[0], evolvesTo: [{ to: 2, level: 5, friendship: 100 }, { to: 2, level: 5, friendship: 70 }] },
    catalog[1],
  ]
  const started = start()
  const done = transition(started, { type: 'done', id: 'test', outcome: 'success' }, duplicateRules, now, sequence())
  assert.equal(done.box[done.buddy].speciesId, 2)
  assert.equal(step(started, { type: 'done', id: 'test', outcome: 'success' }).box[started.buddy].speciesId, 1)
})

test('optional v1 candy balances require canonical root IDs and nonnegative safe integers', () => {
  const s = start()
  assert.ok(validateGame(s))
  for (const candies of [{}, { 1: 0, 172: 12 }, { 774: Number.MAX_SAFE_INTEGER }]) {
    assert.ok(validateGame({ ...s, candies }))
  }
  for (const candies of [null, undefined, [], '1', new Map(), { 172: '1' }, { 172: NaN }, { 172: Infinity },
    { 172: -1 }, { 172: .5 }, { 172: Number.MAX_SAFE_INTEGER + 1 }, { '01': 1 }, { '1.0': 1 }, { '': 1 },
    { 0: 1 }, { 1026: 1 }, { 25: 1 }, { 135: 1 }, { constructor: 1 }, JSON.parse('{"__proto__":1}')]) {
    assert.equal(validateGame({ ...s, candies }), false)
  }
})
