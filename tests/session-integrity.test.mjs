import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autoCatchPlan, throwCount } from '../src/engine/auto-catch.ts'
import { awardAchievements } from '../src/engine/achievements.ts'
import { diagnoseGame, validateGame } from '../src/engine/index.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { deskBattleFeed } from '../src/host/desk.ts'
import { gameSession } from '../src/host/game.ts'
import { createSave } from '../src/save/index.ts'
import { memory } from './save-fixtures.mjs'
import { deepFreeze, incidentTime, replayGame } from './session-fixture.mjs'

const catalog = await readCatalog(), sync = {status:'local', message:'', lastSyncedAt:null}
const tool = {type:'tool', name:'read'}

test('frozen signed revisions survive mixed session transitions and panel and desk publication', async t => {
  const save = createSave(memory(), validateGame)
  t.after(() => save.dispose())
  const input = await replayGame(catalog)
  // Exercise the copy-on-write IV upgrade on the very first tick, too.
  delete input.box[input.buddy].ivs
  await save.seed(input)
  let now = incidentTime, roll = 0
  const desk = deskBattleFeed(catalog)
  const session = gameSession({
    load: async () => deepFreeze(await save.load()),
    write: (next, previous) => save.write(deepFreeze(next), previous),
    seed: () => assert.fail('unexpected seed'),
  }, catalog, (state, event, previous, evolved, events) => {
    deepFreeze(state)
    deepFreeze(previous)
    deepFreeze(events)
    assert.equal(diagnoseGame(state), null)
    desk.publish(state, previous, !event, events)
    desk.snapshot(state, [])
    snapshot(state, catalog, sync, 1, now)
    autoCatchPlan(state, catalog, now)
  }, () => now, () => roll)
  const start = await session.get()
  assert.ok(start.box[start.buddy].ivs)
  await session.action({type:'battle.start', opponentId:'gym-spout'})
  const wild = await session.action(tool, true)
  const plan = autoCatchPlan(wild, catalog, now)
  assert.equal(plan.status, 'ready')
  roll = .999
  now += 2750
  const missed = await session.autoThrow({type:'throw', source:'auto', encounterId:wild.encounter.id,
    expectedThrows:0, ball:plan.ball, timing:1}, () => true)
  assert.equal(session.lastThrow.result, 'missed')
  roll = 0
  const toss = {type:'throw', source:'desk', encounterId:missed.encounter.id, expectedThrows:throwCount(missed), ball:'ball', timing:1}
  const [caught, turn] = await Promise.all([session.action(toss),
    session.battleTurn({type:'battle.act', id:missed.battle.id, seq:missed.battle.seq, action:{type:'guard'}}),
    session.weather({type:'weather', kind:'rain', at:now}, start.settings.weather.city),
    session.action({type:'tokens', sessions:[{id:'replay', total:0}]}, true), session.get()])
  assert.equal(caught.encounter, null)
  assert.equal(session.lastThrow.source, 'desk')
  assert.ok(turn.events.length)
  now += 60_000
  await session.action({type:'tokens', sessions:[{id:'replay', total:100_000}]}, true)
  const final = await session.get()
  assert.equal(final.realWeather.kind, 'rain')
  assert.equal(final.tokenBaseline.replay, 100_000)
  assert.deepEqual(final, await save.load())
})

test('mutating a panel reply or a published state cannot change the cached signed revision', async t => {
  const input = await replayGame(catalog)
  input.settings.futurePreference = { enabled:true }
  const save = createSave(memory(), validateGame)
  t.after(() => save.dispose())
  await save.seed(input)
  let published
  const session = gameSession(save, catalog, state => { published = state }, () => incidentTime, () => .99)
  const reply = await session.get()
  const view = snapshot(reply, catalog, sync, 1, incidentTime)
  assert.ok(!('futurePreference' in view.state.settings))
  view.state.settings.autoCatch.maxThrows = 0
  view.state.party.length = 0
  view.state.box[reply.buddy].ivs[0] = -1
  assert.equal(diagnoseGame(reply), null)
  reply.settings.autoCatch.enabled = false
  published.items.ball = -1
  const next = await session.action(tool, true)
  assert.equal(next.settings.autoCatch.maxThrows, 5)
  assert.equal(next.settings.autoCatch.enabled, true)
  assert.deepEqual(next.party, input.party)
  assert.equal(next.items.ball, input.items.ball)
  await session.action({type:'catch.settings', settings:{...next.settings.autoCatch, enabled:false}})
  await session.action({type:'weather.set', mode:'game'})
  assert.deepEqual((await save.load()).settings.futurePreference, input.settings.futurePreference)
})

test('an invalid cached previous reads the signed record once, including before host and no-op guards', async t => {
  const backend = memory(), save = createSave(backend, validateGame)
  t.after(() => save.dispose())
  await save.seed(await replayGame(catalog))
  let reads = 0, cached
  const session = gameSession({ ...save, load:async () => { reads++; return cached = await save.load() },
    write:async (next, previous) => { await save.write(next, previous); cached = next },
  }, catalog, () => {}, () => incidentTime, () => .99)
  const valid = await session.get()
  cached.buddy = null
  const after = await session.action(tool, true)
  assert.equal(reads, 2)
  assert.equal(after.counters.tools, valid.counters.tools + 1)
  cached.settings.autoCatch.maxThrows = 0
  assert.deepEqual(await session.get(), after)
  assert.equal(reads, 3)

  // The same recovery must never substitute a seed or overwrite a bad signature.
  cached.settings.autoCatch.maxThrows = 0
  const envelope = JSON.parse(backend.data.get('pokemon.save.v1'))
  envelope.tag = '0'.repeat(64)
  const damaged = JSON.stringify(envelope)
  backend.data.set('pokemon.save.v1', damaged)
  await assert.rejects(session.get(), /game\.settings\.autoCatch\.maxThrows.*서명/)
  assert.equal(reads, 4)
  assert.equal(backend.data.get('pokemon.save.v1'), damaged)
})

test('a repeatedly invalid proposal names its field after one reload and performs no write', async () => {
  const durable = await replayGame(catalog)
  durable.counters.tools = Number.MAX_SAFE_INTEGER
  let reads = 0
  const migrated = awardAchievements(durable, incidentTime)
  const session = gameSession({load:async () => { reads++; return structuredClone(migrated) },
    write:() => assert.fail('invalid write'), seed:() => assert.fail('unexpected seed'),
  }, catalog, () => {}, () => incidentTime, () => .99)
  await assert.rejects(session.action(tool, true), /game\.counters\.tools/)
  assert.equal(reads, 2)
  assert.equal((await session.get()).counters.tools, Number.MAX_SAFE_INTEGER)
  assert.equal(reads, 2)
  assert.equal(diagnoseGame({...durable, settings:{autoCatch:{...durable.settings.autoCatch, maxThrows:0}}}),
    'game.settings.autoCatch.maxThrows')
  assert.equal(diagnoseGame({...durable, tokenBaseline:{'private-session-id':-1}}), 'game.tokenBaseline')
})
