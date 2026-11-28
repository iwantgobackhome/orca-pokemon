import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import groups from '../data/egg-groups.json' with { type: 'json' }
import { createGame, EGG_TOKENS, transition, validateGame } from '../src/engine/index.ts'
import { captureChance, drawWildPokemon, eggPool, eggSpecies, eligibleEncounterOdds, encounterDrawOdds,
  partyReferenceLevel, speciesCaptureChance } from '../src/engine/odds.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { dexPage, snapshot } from '../src/host/catalog.ts'
import { deskSnapshot } from '../src/host/desk.ts'
import { pageQuery } from '../src/host/requests.ts'
import { encounterRolls } from './encounter-rolls.mjs'

const now = new Date(2026, 10, 12, 12).getTime()
const sync = { status: 'local', message: '', lastSyncedAt: null }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' != ' + b)
function player(level = 5, at = now) {
  const state = transition(createGame(at), { type: 'starter', speciesId: 7 }, dex, at, () => 0)
  state.box[state.buddy].level = level
  return state
}
function meet(state, source, level, at = now) {
  const rolls = encounterRolls(state, dex, source, at, { level, shiny: 0 })
  return transition(state, { type: 'tool', name: 'Read' }, dex, at, () => rolls.shift())
}
const catchWild = (state, at = now) => transition(state, {
  type: 'throw', ball: 'ball', timing: 1, encounterId: state.encounter.id,
}, dex, at, () => 0)

test('new eggs draw fertile family roots, including babies, with no low-capture-rate bonus', () => {
  const pool = eggPool(dex), ids = pool.map(s => s.id)
  const before = dex.filter(s => !s.special && s.baseStage)
  assert.equal(Object.keys(groups).length, 1025)
  assert.equal(before.length, 443)
  assert.equal(pool.length, 416)
  assert.deepEqual(before.filter(s => !ids.includes(s.id)).map(s => s.id),
    [132,201,880,881,882,883,984,985,986,987,988,989,990,991,992,993,994,995,999,1005,1006,1009,1010,1020,1021,1022,1023])
  assert.ok([172,173,175,236,447].every(id => groups[id].includes('no-eggs') && ids.includes(id)))
  assert.ok(pool.every(s => s.baseStage && !s.special))
  // With no tool history or bug boost, each midpoint hits exactly one eligible species.
  const state = player()
  pool.forEach((species, i) => assert.equal(eggSpecies(state, dex, now, () => (i + .5) / pool.length).id, species.id))
})

test('previously issued eggs and level-less encounters survive restore and keep their original rewards', () => {
  const state = player()
  state.eggs[0].speciesId = 984
  state.eggs[0].tokens = EGG_TOKENS - 1
  state.tokenBaseline = { session: 0 }
  const restored = JSON.parse(JSON.stringify(state))
  assert.ok(validateGame(restored))
  const hatched = transition(restored, { type: 'tokens', sessions: [{ id: 'session', total: 1 }] }, dex, now, () => .8)
  assert.equal(hatched.box[hatched.party[1]].speciesId, 984)
  assert.equal(hatched.box[hatched.party[1]].level, 1)
  const old = meet(state, 4, 5)
  delete old.encounter.level
  assert.ok(validateGame(old))
  assert.equal(snapshot(old, dex, sync, 1, now).state.encounter.level, 1)
  assert.equal(deskSnapshot(old, dex, [], now).wild.level, 1)
  const caught = catchWild(old)
  assert.equal(caught.box[caught.party.at(-1)].level, 1)
  for (const level of [0, 101, 1.5, '5', null, undefined, NaN]) {
    assert.equal(validateGame({ ...old, encounter: { ...old.encounter, level } }), false)
  }
})

test('the top three active party members set the level distribution at every boundary', () => {
  const state = player(5)
  assert.equal(partyReferenceLevel(createGame(now)), 1)
  for (const level of [7, 70, 30, 99, 10]) addPokemon(state, 7, level, now)
  state.party.reverse()
  addPokemon(state, 7, 100, now) // boxed
  assert.equal(partyReferenceLevel(state), (99 + 70 + 30) / 3)
  for (const reference of [5,20,40,70,99,100]) {
    const state = player(reference), max = Math.min(100, reference + 5), pool = [dex[3]]
    const sample = quantile => drawWildPokemon(state, pool, now, () => quantile).level
    let mean = 0
    for (let level = 1; level <= max; level++) {
      const low = ((level - 1) / max) ** (2 / 3), high = (level / max) ** (2 / 3)
      assert.equal(sample(low + 1e-9), level)
      assert.equal(sample(high - 1e-9), level)
      mean += (high - low) * level
    }
    assert.ok(mean < (max + 1) / 2)
  }
})

test('final wild species and level agree in both displays, journal, dex and the caught individual', () => {
  const state = player(70)
  for (const [source, level, id] of [[6,10,4],[6,15,4],[6,16,5],[6,35,5],[6,36,6],[4,70,4],
    [26,19,172],[26,20,25],[26,29,25],[26,30,26],[65,29,64],[65,30,65],[31,10,29]]) {
    const met = meet(state, source, level)
    assert.deepEqual([met.encounter.speciesId, met.encounter.level], [id, level])
    assert.deepEqual(met.dex, { 7: 'caught', [id]: 'seen' })
    assert.deepEqual(met.shinyDex, { [id]: 'seen' })
    assert.equal(met.journal.at(-1).speciesId, id)
    assert.match(met.lastResult.message, new RegExp(dex[id - 1].name))
    const panel = snapshot(met, dex, sync, 1, now), desk = deskSnapshot(met, dex, [], now)
    assert.equal(panel.encounterSpecies.id, id)
    assert.equal(panel.state.encounter.level, level)
    assert.deepEqual([desk.wild.speciesId, desk.wild.level, desk.wild.name], [id, level, dex[id - 1].name])
    assert.equal(panel.state.journal[0].text, desk.today.news[0])
    assert.ok(panel.state.journal[0].text.includes(dex[id - 1].name))
    const caught = catchWild(met), member = caught.box[caught.party.at(-1)]
    assert.deepEqual([member.speciesId, member.level, member.exp, member.shiny], [id, level, 0, true])
    assert.equal(caught.lastResult.chance, panel.capture.ball)
    assert.ok(validateGame(caught))
  }
})

test('Pokédex odds include stage downgrades and low-level Paradox rerolls without changing total odds', () => {
  const state = player(70), pool = [dex[3], dex[4], dex[5], dex[983]]
  const low = encounterDrawOdds(state, pool, now, 49), high = encounterDrawOdds(state, pool, now, 50)
  const shown = eligibleEncounterOdds(state, pool, now)
  const cdf = level => (level / 75) ** (2 / 3)
  near(shown[6], (cdf(49) - cdf(35)) * low[6] + (1 - cdf(49)) * high[6])
  near(shown[984], (1 - cdf(49)) * high[984])
  near(Object.values(shown).reduce((a, b) => a + b), .04)
  assert.equal(eligibleEncounterOdds(player(44), dex, now)[984], 0)
  assert.equal(eligibleEncounterOdds(player(5), dex, now)[6], 0)
  const onlyParadox = [dex[983]]
  assert.equal(drawWildPokemon(player(44), onlyParadox, now, () => .999), undefined)
  assert.equal(drawWildPokemon(player(45), onlyParadox, now, () => .999).level, 50)
  for (const reference of [5,40,95]) {
    const unlocked = player(reference)
    unlocked.counters.tools = 499
    const wild = meet(unlocked, 150, 1).encounter
    assert.equal(wild.level, Math.min(100, Math.max(40, reference + 10)))
    assert.ok(meet(unlocked, 1007, 1).encounter.level >= 50)
  }
  const fractional = player(40)
  addPokemon(fractional, 7, 41, now)
  fractional.counters.tools = 499
  assert.equal(meet(fractional, 150, 1).encounter.level, 51)
})

test('evolved seasonal guests keep their spotlight even with a low-level party', () => {
  const blossom = new Date(2026, 3, 4, 12).getTime(), state = player(5, blossom)
  const seen = meet(state, 421, 1, blossom)
  assert.deepEqual([seen.encounter.speciesId, seen.encounter.level], [421,25])
  near(eligibleEncounterOdds(state, dex, blossom)[421], encounterDrawOdds(state, dex, blossom, 1)[421])
  const during = new Date(2026, 8, 25, 12).getTime()
  const chuseok = player(5, during)
  near(eligibleEncounterOdds(chuseok, dex, during)[488], .04 * .02)
  const met = meet(chuseok, 488, 1, during)
  assert.deepEqual([met.encounter.level, met.encounter.captureRate], [40,45])
  const detail = dexPage(chuseok, dex, during, pageQuery({ query:'488' })).rows[0]
  assert.equal(detail.captureLevel, 40)
  assert.equal(detail.ballChance, catchWild(met, during).lastResult.chance)
})

test('level penalties decrease each ball’s odds, preserve order, and apply at an exact ten-level gap', () => {
  for (const rate of [3,45,255]) {
    let previous = 1
    for (let level = 1; level <= 100; level++) {
      const chances = ['ball','greatBall','ultraBall','quickBall','masterBall']
        .map(ball => captureChance(rate, ball, 1, false, level, 20))
      assert.deepEqual(chances, [...chances].sort((a, b) => a - b))
      assert.equal(chances[4], 1)
      assert.ok(chances[0] <= previous)
      previous = chances[0]
    }
  }
  near(captureChance(45, 'ball', 1, false, 30, 20), .185 * .825 * .85)
  near(captureChance(45, 'ball', 1, false, 30, 20.1), .185 * .825)
  near(captureChance(255, 'greatBall', 1.5, false, 50, 50), .95 * .685)
  near(speciesCaptureChance(dex[773], 'greatBall', 1, false, 50, 50), (.21 + .95) / 2 * .685)
})
