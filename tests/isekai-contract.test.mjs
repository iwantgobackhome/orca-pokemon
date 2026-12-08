import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { candyFor, createGame, diagnoseGame, evolutionOptions, sendTradedPokemon, transition, validateGame } from '../src/engine/index.ts'
import { autoEvolve } from '../src/engine/evolution.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { listChallenges } from '../src/engine/battle/opponents.ts'
import { isTraining } from '../src/engine/isekai/lock.ts'
import { applyCommittedTrade, teamMember, tradeOffer } from '../src/multiplayer/trades.ts'
import { device, legacyDevice } from './save-fixtures.mjs'

const now = Date.UTC(2026, 11, 2, 3)
const act = (game, event) => transition(game, event, dex, now, () => 0.5)
const gym = 'gym-spout'

function roster() {
  const game = act(createGame(now), { type: 'starter', speciesId: 1 })
  for (const id of [4, 7, 25, 150]) addPokemon(game, id, 16, now, undefined, false, () => 0.5)
  return game
}

function run(uid, mapId = 'forest') {
  return { uid, mapId, seed: 0, startedAt: now, attempt: 0, turns: 2, budget: 1, focus: 100,
    inputs: [{ turn: 1, kind: 'focus' }], resting: false }
}

function archive() {
  return { mapId: 'coast', seed: 123, startedAt: now - 1000, endedAt: now, outcome: 'clear', floor: 6, turns: 40,
    inputs: [{ turn: 1, kind: 'success' }, { turn: 2, kind: 'failure' }],
    moments: [{ turn: 40, floor: 6, kind: 'boss', speciesId: 9, text: '거북왕을 만났다.' }], stone: 'x' }
}

function trainingGame() {
  const game = roster(), [, fire, water] = game.party
  game.party = game.party.filter(uid => uid !== fire && uid !== water)
  game.isekai = { runs: [run(fire), run(water, 'snowfield')], attempts: { [fire + ':forest']: 0 }, guideSeen: ['intro'] }
  game.keyStone = { unlockedAt: now }
  game.box[fire].megaStones = ['x']
  game.box[fire].footprints = [archive()]
  game.candies = { 4: 2 }
  return { game, fire, water }
}

test('signed saves retain two runs, ten footprints, thirty moments and a pending stone choice', async () => {
  const { game, fire } = trainingGame()
  const history = game.box[fire].footprints
  history[0].moments = Array.from({ length: 30 }, (_, i) => ({ turn: i, floor: 1, kind: 'battle', text: '배틀' }))
  game.box[fire].footprints = Array.from({ length: 10 }, () => structuredClone(history[0]))
  game.box[game.buddy].megaStones = ['mega']
  game.box[fire].megaStones = ['x', 'y']
  game.isekai.pendingChoice = { uid: game.party.at(-1), options: ['x', 'y'] }
  assert.equal(diagnoseGame(game), null)
  const pc = device({})
  await pc.save.write(game)
  assert.deepEqual(await device({}, pc.host).save.load(), game)
  const malformed = structuredClone(game)
  malformed.box[fire].footprints.push(archive())
  await assert.rejects(pc.save.write(malformed, game), /footprints/)
  assert.deepEqual(await pc.save.load(), game)
  for (const mapId of ['forest', 'coast', 'cavern', 'snowfield', 'volcano']) {
    game.isekai.runs[0].mapId = mapId
    assert.equal(validateGame(game), true, mapId)
  }
})

test('a previously signed v1 save loads and rewrites byte-for-byte without adding the optional fields', async () => {
  const pc = legacyDevice({}), key = 'pokemon.save.v1'
  const signed = pc.host.data.get(key), original = JSON.parse(signed).data.game
  const loaded = await pc.save.load()
  assert.deepEqual(loaded, original)
  assert.equal(isTraining(loaded, loaded.buddy), false)
  await pc.save.write(loaded, original)
  assert.equal(pc.host.data.get(key), signed)
})

test('invalid training fields report the affected save path', () => {
  const { game, fire } = trainingGame()
  // Each mutation starts from a valid save so a failure identifies one field.
  function rejects(path, values) {
    for (const value of values) {
      const copy = structuredClone(game), keys = path.split('.')
      const parent = keys.slice(0, -1).reduce((v, key) => v[key], copy)
      parent[keys.at(-1)] = value
      assert.equal(validateGame(copy), false, path + ' ' + JSON.stringify(value))
      assert.ok(diagnoseGame(copy)?.startsWith('game.' + keys[0]), path)
    }
  }
  const p = 'box.' + fire
  rejects('keyStone', [undefined, null, {}, { unlockedAt: -1 }, { unlockedAt: now, extra: true }])
  rejects(p + '.megaStones', [undefined, 'x', ['X'], ['x', 'x'], [null]])
  rejects(p + '.footprints', [null, [null], Array(11).fill(archive())])
  const f = p + '.footprints.0.'
  rejects(f + 'mapId', ['mountain'])
  rejects(f + 'startedAt', [now + 1])
  rejects(f + 'endedAt', [null, -1])
  rejects(f + 'outcome', ['lost'])
  rejects(f + 'floor', [0])
  rejects(f + 'turns', [-1])
  rejects(f + 'stone', [undefined, 'Z', 'w'])
  rejects(f + 'inputs', [[{ turn: 0, kind: 'clear' }], [null]])
  rejects(f + 'moments', [undefined, Array(31).fill(archive().moments[0])])
  rejects(f + 'moments.0.kind', ['success'])
  rejects(f + 'moments.0.floor', [0])
  rejects(f + 'moments.0.turn', [-1])
  rejects(f + 'moments.0.text', [null])
  rejects(f + 'moments.0.speciesId', [0, 1026])
  rejects('isekai', [undefined, null, {}, { runs: [] }])
  rejects('isekai.runs', [null, [null], Array(3).fill(run(fire)), [run(fire), run(fire, 'coast')]])
  rejects('isekai.runs.0.uid', ['missing', game.buddy, game.party[1]])
  rejects('isekai.runs.0.mapId', ['unknown'])
  rejects('isekai.runs.0.seed', ['17', NaN])
  rejects('isekai.runs.0.startedAt', [-1])
  rejects('isekai.runs.0.attempt', [-1])
  rejects('isekai.runs.0.turns', [1.5])
  rejects('isekai.runs.0.budget', [-1])
  rejects('isekai.runs.0.tokenRemainder', [-1, .5, 20_000, null])
  rejects('isekai.runs.0.focus', [-1, 101, NaN])
  rejects('isekai.runs.0.resting', [0])
  rejects('isekai.runs.0.inputs', [null, [{}], [{ turn: -1, kind: 'focus' }], [{ turn: 0, kind: 'camp' }]])
  rejects('isekai.attempts', [[], { [fire]: 1 }, { [fire + ':ruins']: 1 }, { [fire + ':forest:coast']: 1 },
    { 'missing:coast': 1 }, { [fire + ':forest']: -1 }])
  rejects('isekai.guideSeen', [undefined, 'intro', ['intro', 'intro'], [12]])
  rejects('isekai.pendingChoice', [null, { uid: 'missing', options: ['x'] }, { uid: fire, options: [] },
    { uid: fire, options: ['x', 'x'] }, { uid: fire, options: ['z'] }, { uid: fire, options: ['mega'] }])
})

test('saves reject encrypted trainees and active battlers removed from the party', () => {
  const { game, fire } = trainingGame()
  game.anonymous = { wins: 0, losses: 1 }
  game.box[fire].encrypted = { takenAt: now }
  assert.equal(diagnoseGame(game), 'game.isekai.runs[0].uid')
  const started = act(roster(), { type: 'battle.start', opponentId: gym, seed: 0 })
  const uid = started.battle.ally.members[1].uid
  started.party = started.party.filter(id => id !== uid)
  assert.equal(validateGame(started), true)
  started.isekai = { runs: [run(uid)], attempts: {} }
  assert.equal(diagnoseGame(started), 'game.isekai.runs[0].uid')
})

test('party, buddy, candy and both evolution paths lock only the training individuals', () => {
  const { game, fire, water } = trainingGame()
  assert.ok(isTraining(game, fire) && isTraining(game, water) && !isTraining(game, game.buddy))
  for (const event of [{ type: 'party', uids: [game.buddy, fire] }, { type: 'party', uids: [water] },
    { type: 'buddy', uid: fire }, { type: 'candy', uid: fire, expectedCount: 2 }, { type: 'evolve', uid: fire, to: 5 }]) {
    const result = act(game, event)
    assert.equal(result.lastResult.kind, 'invalid', event.type)
    assert.deepEqual(result.party, game.party)
    assert.equal(result.buddy, game.buddy)
    assert.deepEqual(result.candies, game.candies)
    assert.deepEqual(result.box, game.box)
  }
  assert.equal(candyFor(game, fire, dex), null)
  assert.deepEqual(evolutionOptions(game, fire, dex), [])
  assert.deepEqual(autoEvolve(game, game.box[fire], dex, now), [])
  game.isekai.runs = [run(water)]
  assert.ok(!isTraining(game, fire) && isTraining(game, water))
  assert.equal(act(game, { type: 'party', uids: [fire] }).buddy, fire)
  assert.equal(act(game, { type: 'buddy', uid: fire }).buddy, fire)
  assert.equal(act(game, { type: 'candy', uid: fire, expectedCount: 2 }).candies[4], 1)
  assert.equal(act(game, { type: 'evolve', uid: fire, to: 5 }).box[fire].speciesId, 5)
  assert.deepEqual(autoEvolve(game, game.box[fire], dex, now), ['파이리', '리자드'])
})

test('explicit and automatic battle teams exclude trainees even if the party selection is stale', () => {
  const { game, fire, water } = trainingGame(), eligible = [...game.party]
  game.party.splice(1, 0, fire, water)
  const start = { type: 'battle.start', opponentId: gym, seed: 7 }
  const uids = game.party.slice(0, 3)
  assert.equal(listChallenges(game, dex, now, uids).find(row => row.id === gym).available, false)
  assert.equal(act(game, { ...start, uids }).battle, undefined)
  assert.equal(listChallenges(game, dex, now).find(row => row.id === gym).available, true)
  assert.deepEqual(act(game, start).battle.ally.members.map(p => p.uid), eligible)
  assert.deepEqual(act(game, { ...start, uids: eligible }).battle.ally.members.map(p => p.uid), eligible)
  game.party.pop()
  assert.equal(listChallenges(game, dex, now).find(row => row.id === gym).available, false)
  assert.equal(act(game, start).battle, undefined)
})

test('a trade skips a training member and cleans up only the returned member’s records on transfer', () => {
  const { game, fire, water } = trainingGame()
  const returned = { ...game, isekai: { ...game.isekai, runs: [run(water)] } }
  const offer = tradeOffer(returned, fire)
  const trade = { status: 'committed', tradeId: 'trade-1', offers: { ally: offer },
    received: { ...teamMember(game, game.buddy), exp: 0, caughtAt: now, origin: { trainer: '봄', tradedAt: now } } }
  const unavailable = { code: 'POKEMON_UNAVAILABLE' }
  assert.equal(sendTradedPokemon(game, fire), null)
  assert.throws(() => teamMember(game, fire), unavailable)
  assert.throws(() => tradeOffer(game, fire), unavailable)
  assert.throws(() => applyCommittedTrade(game, trade, dex), unavailable)
  assert.ok(game.box[fire] && !game.multiplayer?.appliedTrades.length)
  returned.isekai.attempts = { [fire + ':forest']: 2, [water + ':coast']: 1 }
  returned.isekai.pendingChoice = { uid: fire, options: ['y'] }
  const done = applyCommittedTrade(returned, trade, dex)
  assert.ok(validateGame(done) && !done.box[fire])
  assert.deepEqual(done.isekai, { runs: [run(water)], guideSeen: ['intro'], attempts: { [water + ':coast']: 1 } })
  assert.equal(returned.isekai.pendingChoice.uid, fire)
})
