import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { candyFor, transition, validateGame, walletView } from '../src/engine/index.ts'
import { migrateExp } from '../src/engine/growth.ts'
import { researchSnapshot } from '../src/engine/research.ts'
import { beginChallenge, playBattleAction } from '../src/engine/battle/index.ts'
import { gameSession } from '../src/host/game.ts'
import { snapshot } from '../src/host/catalog.ts'
import { connect, config, device, fakeGoogle, game, gate, legacyDevice, localWorker, memory } from './save-fixtures.mjs'
import { fakeFirestore, testToken } from './firestore-fixture.mjs'
import { digest } from '../src/save/format.ts'
import { createLocal } from '../src/save/local.ts'
import { uploadInterval, uploadPolicy } from '../src/save/policy.ts'
import { assertCaught } from './capture-assertions.mjs'

const primary = 'pokemon.save.v1'
const previous = primary + '.prev'
const signing = 'pokemon.signing.v1'
const credentials = 'pokemon.google.v1'
const catalog = JSON.parse(await readFile(new URL('../data/pokedex.json', import.meta.url), 'utf8'))

function catchDuplicate(state) {
  const at = state.cooldownUntil
  const wild = transition(state, { type: 'tool', name: 'Read' }, catalog, at, () => 0)
  assert.equal(wild.encounter.speciesId, 1)
  const caught = transition(wild, { type: 'throw', encounterId: wild.encounter.id, ball: 'ball', timing: 1 }, catalog, at, () => 0)
  assertCaught(wild, caught)
  return caught
}

test('pre-candy v1 local signature and Firestore restore on a fresh PC without retroactive candy', async () => {
  const g = fakeFirestore(), a = legacyDevice(g)
  const signed = a.host.data.get(primary)
  const expected = JSON.parse(signed).data.game
  assert.equal(Object.hasOwn(expected, 'candies'), false)
  assert.equal(Object.hasOwn(expected, 'shinyDex'), false)
  assert.ok(Object.values(expected.box).every(member => !Object.hasOwn(member, 'shiny')))
  const loaded = await a.save.load()
  assert.deepEqual(loaded, expected)
  assert.ok(Object.values(loaded.box).every(member => !Object.hasOwn(member, 'ball')))
  const panel = snapshot(loaded, catalog, await a.save.status(), 1, loaded.buddySince)
  assert.ok(Object.values(panel.state.box).every(member => member.ball === 'ball'))
  for (const uid of Object.keys(loaded.box)) assert.equal(candyFor(loaded, uid, catalog).count, 0)
  await a.save.write(loaded, expected)
  assert.equal(a.host.data.get(primary), signed)

  await connect(a, g)
  await a.save.syncNow()
  assert.equal(g.commits.length, 1)
  assert.deepEqual(g.game(), expected)
  const b = await connect(device(g), g)
  assert.equal(await b.save.load(), null)
  assert.deepEqual(await b.save.syncNow(), expected)
  assert.equal((await b.save.status()).status, 'synced')
  assert.notEqual(b.host.secret.get(signing), a.host.secret.get(signing))
  const restarted = device(g, b.host)
  const restored = await restarted.save.load()
  assert.deepEqual(restored, expected)
  const attempt = transition(restored, { type: 'candy', uid: restored.buddy, expectedCount: 1 }, catalog, restored.buddySince, () => 0)
  for (const [uid, { ivs, ...member }] of Object.entries(attempt.box)) {
    assert.equal(ivs.length, 6)
    assert.deepEqual(member, migrateExp(expected).box[uid])
  }
  assert.deepEqual(Object.keys(attempt.box), Object.keys(expected.box))
  assert.equal(candyFor(attempt, restored.buddy, catalog).count, 0)
  assert.equal(await restarted.save.syncNow(), null)
  assert.equal((await restarted.save.status()).status, 'synced')
  assert.equal(g.commits.length, 1)
})

test('active legend battles signed with zero or max friendship resume from the saved odds', async () => {
  const at = new Date(2026,0,5,9).getTime()
  const advance = state => playBattleAction(state,state.battle.id,state.battle.seq,{type:'auto'},catalog,at)
  for (const friendship of [0,255]) {
    const env = fakeFirestore(), pc = legacyDevice(env), old = await pc.save.load()
    const game = {...old, league:{badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}}
    const started = beginChallenge(game,'legend-turing',catalog,at,123)
    if (friendship === 0) {
      for (const member of started.battle.foe.members) member.friendship = 0
    }
    const turn = advance(started).state
    assert.equal(turn.battle.phase,'turn')
    await pc.save.write(turn,old)
    const restored = await device(env,pc.host).save.load()
    assert.deepEqual(restored.battle.foe.members.map(member => member.friendship),[friendship,friendship,friendship])
    assert.deepEqual(restored,turn)
    assert.deepEqual(advance(restored),advance(turn))
  }
})

test('a signed level 50 save round-trips unchanged and resumes growth on the next action', async () => {
  const g = fakeFirestore(), pc = device(g)
  const at = 1700049600000
  const legacy = transition(game(0), { type: 'starter', speciesId: 1 }, catalog, at, () => 0)
  const uid = legacy.buddy
  legacy.box[uid].level = 50
  legacy.candies = { 1: 2 }
  await pc.save.write(legacy)
  const signed = pc.host.data.get(primary)
  const restarted = device(g, pc.host)
  const session = gameSession(restarted.save, catalog, () => {}, () => at, () => 0)
  const loaded = await session.get()
  assert.deepEqual(loaded, legacy)
  assert.deepEqual([loaded.box[uid].speciesId, loaded.box[uid].level, loaded.box[uid].exp], [1, 50, 0])
  assert.equal(session.evolution, null)
  await restarted.save.write(loaded, legacy)
  assert.equal(pc.host.data.get(primary), signed)

  const view = snapshot(loaded, catalog, await restarted.save.status(), 1, at)
  assert.equal(view.state.box[uid].nextLevelExp, 7766)
  assert.equal(candyFor(loaded, uid, catalog).expGain, 3883)
  const first = await session.action({ type: 'candy', uid, expectedCount: 2 })
  assert.deepEqual([first.box[uid].speciesId, first.box[uid].level, first.box[uid].exp], [3, 50, 3883])
  const second = await session.action({ type: 'candy', uid, expectedCount: 1 })
  assert.deepEqual([second.box[uid].level, second.box[uid].exp], [51, 0])
  assert.deepEqual(await device(g, pc.host).save.load(), second)
})

test('signed v1 encounters retain old items and progress, infer the first toss, and survive restart after use', async t => {
  for (const [kind, hasThrown] of [['encounter', false], ['missed', true], ['buddy', true]]) await t.test(kind, async () => {
    const g = fakeFirestore(), a = legacyDevice(g)
    const original = await a.save.load(), now = original.cooldownUntil
    let legacy = transition(original, { type: 'tool', name: 'Read' }, catalog, now, () => 0)
    if (kind !== 'encounter') {
      const event = { type: 'throw', encounterId: legacy.encounter.id, ball: 'ball', timing: 1 }
      legacy = transition(legacy, event, catalog, now, () => .99)
      if (kind === 'buddy') legacy = transition(legacy, { type: 'buddy', uid: legacy.buddy }, catalog, now, () => 0)
    }
    assert.equal(legacy.lastResult.kind, kind)
    delete legacy.shinyDex
    delete legacy.encounter.shiny
    delete legacy.encounter.weather
    delete legacy.encounter.timeOfDay
    delete legacy.toolsSinceCompletion
    delete legacy.lastResult.shiny
    delete legacy.encounter.hasThrown
    delete legacy.items.quickBall
    delete legacy.items.ultraBall
    delete legacy.items.masterBall
    legacy.candies = { 1: 7 }
    legacy.rewardedDone = Array.from({ length: 20 }, (_, i) => 'prior-' + i)
    legacy.counters.successes = 20
    legacy.items.ball += 20
    legacy.items.greatBall += 4
    await a.save.write(legacy, original)

    const signed = a.host.data.get(primary)
    await connect(a, g)
    await a.save.syncNow()
    assert.deepEqual(g.game(), legacy)
    const b = await connect(device(g), g)
    assert.deepEqual(await b.save.syncNow(), legacy)
    const stored = b.host.data.get(primary)
    const session = gameSession(b.save, catalog, () => {}, () => now, () => .99)
    const read = await session.get()
    const view = snapshot(read, catalog, await b.save.status())
    const unlocked = { achievementId: 'successes-10', kind: 'achievement', at: now }
    assert.deepEqual(read, { ...legacy, achievements: { selected: null, unlocked: { 'successes-10': now } },
      journal: [...legacy.journal, unlocked] })
    assert.deepEqual(view.state.shinyDex, {seen:0, caught:0})
    assert.equal(view.state.encounter.shiny, false)
    assert.equal(Object.hasOwn(view.state.encounter, 'weather'), false)
    assert.equal(Object.hasOwn(view.state.encounter, 'timeOfDay'), false)
    assert.deepEqual(view.state.settings.weather, { mode: 'game' })
    assert.equal(view.state.encounter.hasThrown, hasThrown)
    assert.deepEqual(view.state.items, { ...legacy.items, quickBall: 1, ultraBall: 0, masterBall: 0 })
    assert.notEqual(b.host.data.get(primary), stored)
    assert.deepEqual(await b.save.load(), read)
    assert.deepEqual(JSON.parse(signed).data.game, legacy)
    const done = await session.action({ type: 'done', id: 'next-success', outcome: 'success' }, true)
    assert.deepEqual(done.items, { ...legacy.items, ball: legacy.items.ball + 1, quickBall: 1, ultraBall: 0, masterBall: 0 })
    assert.deepEqual(done.candies, legacy.candies)
    assert.deepEqual(done.party, legacy.party)
    assert.equal(done.encounter.hasThrown, hasThrown)
    const missed = await session.action({ type: 'throw', encounterId: done.encounter.id, ball: 'quickBall', timing: 1 })
    assert.equal(missed.lastResult.chance, (.05 + .003 * done.encounter.captureRate) * (hasThrown ? 1 : 3))
    assert.equal(missed.encounter.hasThrown, true)
    assert.equal(missed.items.quickBall, 0)
    assert.deepEqual(await device(g, b.host).save.load(), missed)
    await b.save.syncNow()
    const c = await connect(device(g), g)
    assert.deepEqual(await c.save.syncNow(), missed)
  })
})

test('a signed pre-shop save starts at zero, earns a Master on the 34th capped day and restores purchase and throw on fresh PCs', async () => {
  const g = fakeFirestore(), a = legacyDevice(g)
  const originalBytes = a.host.data.get(primary)
  const legacy = await a.save.load()
  const at = new Date(2026, 0, 1, 12).getTime()
  const session = 'session-1'
  const next = (state, event, time, roll = .99) => transition(state, event, catalog, time, () => roll)
  const poll = (state, total, time) => next(state, { type: 'tokens', sessions: [{ id: session, total }] }, time)
  assert.deepEqual(walletView(legacy, at), { balance: 0, purchaseSeq: 0, earnedToday: 0 })
  assert.equal(legacy.daily.rawExp, 20470)
  assert.equal(Object.hasOwn(legacy, 'wallet'), false)
  assert.equal(Object.hasOwn(legacy.items, 'masterBall'), false)
  assert.equal(a.host.data.get(primary), originalBytes)

  let total = legacy.tokenBaseline[session] + 10_000_000
  let state = poll(legacy, total, at)
  assert.equal(walletView(state, at).balance, 0)
  let day = at
  let researchCoins = 0
  for (let i = 0; i < 34; i++) {
    day = new Date(2026, 0, i + 1, 12).getTime()
    total += 3_600_000
    if (i > 0) {
      const { tasks } = researchSnapshot(state.research, state.research.date)
      for (const task of tasks) if (task.done && !task.claimed) researchCoins += task.reward.coins ?? 0
    }
    state = poll(state, total, day)
    assert.deepEqual(walletView(state, day), { balance: 1500 * (i + 1) + researchCoins, purchaseSeq: 0, earnedToday: 1500 })
  }
  assert.ok(researchCoins > 0) // The legacy party's new evolutions also completed research.
  const buy = { type: 'buy', ball: 'masterBall', expectedPurchaseSeq: 0 }
  const purchased = next(state, buy, day)
  assert.equal(purchased.items.masterBall, 1)
  assert.deepEqual(walletView(purchased, day), { balance: 1000 + researchCoins, purchaseSeq: 1, earnedToday: 1500 })
  const rollback = poll(purchased, 250, day)
  await a.save.write(rollback, legacy)
  assert.deepEqual(await device(g, a.host).save.load(), rollback)
  await connect(a, g)
  await a.save.syncNow()

  const b = await connect(device(g), g)
  const restored = await b.save.syncNow()
  assert.deepEqual(restored, rollback)
  day = new Date(2026, 0, 35, 12).getTime()
  const rebound = poll(restored, total, day)
  assert.deepEqual(walletView(rebound, day), { balance: 1000 + researchCoins, purchaseSeq: 1, earnedToday: 0 })
  assert.equal(next(rebound, buy, day).lastResult.kind, 'invalid')
  const wild = next(rebound, { type: 'tool', name: 'Read' }, day, 0)
  const aim = { type: 'throw', encounterId: wild.encounter.id, timing: 1 }
  const missed = next(wild, { ...aim, ball: 'ball' }, day)
  assert.equal(missed.lastResult.kind, 'missed')
  await b.save.write(missed, restored)
  let failWrite = true
  const throwing = gameSession({ ...b.save, async write(after, before) {
    if (failWrite) { failWrite = false; throw Error('interrupted Master Ball save') }
    return b.save.write(after, before)
  } }, catalog, () => {}, () => day, () => .99)
  const masterThrow = { ...aim, ball: 'masterBall' }
  await assert.rejects(throwing.action(masterThrow), /interrupted Master Ball save/)
  assert.deepEqual(await b.save.load(), missed)
  const caught = await throwing.action(masterThrow)
  assert.equal(caught.lastResult.chance, 1)
  assertCaught(missed, caught)
  assert.equal(caught.items.masterBall, 0)
  assert.equal((await throwing.action(masterThrow)).lastResult.kind, 'unavailable')
  assert.deepEqual(await b.save.load(), caught)
  await b.save.syncNow()
  const c = await connect(device(g), g)
  assert.deepEqual(await c.save.syncNow(), caught)
  assert.deepEqual(await device(g, c.host).save.load(), caught)
})

test('adding even default ball counts to a signed legacy envelope fails authentication before migration', async () => {
  const g = fakeFirestore(), a = legacyDevice(g)
  const envelope = JSON.parse(a.host.data.get(primary))
  Object.assign(envelope.data.game.items, { quickBall: 1, ultraBall: 0 })
  const tampered = JSON.stringify(envelope)
  a.host.data.set(primary, tampered)
  await assert.rejects(a.save.load(), /로컬 저장의 서명/)
  await assert.rejects(a.save.write(envelope.data.game), /로컬 저장의 서명/)
  assert.equal(a.host.data.get(primary), tampered)
})

test('removing the used Quick Ball or changing its signed attempt flag cannot restore a first toss', async () => {
  const g = fakeFirestore(), a = legacyDevice(g)
  const original = await a.save.load(), now = original.cooldownUntil
  const wild = transition(original, { type: 'tool', name: 'Read' }, catalog, now, () => 0)
  const missed = transition(wild, { type: 'throw', encounterId: wild.encounter.id, ball: 'quickBall', timing: 1 }, catalog, now, () => .99)
  await a.save.write(missed, original)
  const signed = a.host.data.get(primary)
  for (const tamper of [
    state => { delete state.items.quickBall },
    state => { state.items.ultraBall++ },
    state => { state.items.masterBall++ },
    state => { state.wallet = { balance: 50000, purchaseSeq: 0, date: '2026-01-05', dayTokens: 0 } },
    state => { state.encounter.hasThrown = false },
    state => { delete state.encounter.hasThrown },
  ]) {
    const envelope = JSON.parse(signed)
    tamper(envelope.data.game)
    const tampered = JSON.stringify(envelope)
    a.host.data.set(primary, tampered)
    const restart = device(g, a.host)
    await assert.rejects(restart.save.load(), /로컬 저장의 서명/)
    await assert.rejects(restart.save.write(missed), /로컬 저장의 서명/)
    assert.equal(a.host.data.get(primary), tampered)
  }
})

test('shiny catches, family candy and the evolved individual survive local restarts and fresh Firestore restores', async () => {
  const g = fakeFirestore(), a = legacyDevice(g)
  const original = await a.save.load()
  const earned = catchDuplicate(catchDuplicate(original))
  assert.equal(Object.keys(earned.box).length, Object.keys(original.box).length + 2)
  assert.deepEqual(earned.candies, { 1: 2 })
  await a.save.write(earned, original)
  const restarted = device(g, a.host)
  assert.deepEqual(await restarted.save.load(), earned)
  await connect(restarted, g)
  await restarted.save.syncNow()

  const b = await connect(device(g), g)
  const restored = await b.save.syncNow()
  assert.deepEqual(restored, earned)
  const uid = original.buddy
  const spent = transition(restored, { type: 'candy', uid, expectedCount: 2 }, catalog, restored.cooldownUntil, () => 0)
  assert.deepEqual(spent.candies, { 1: 1 })
  assert.deepEqual(spent.box[uid], { ...restored.box[uid], speciesId: 2, level: 16, exp: 144 })
  assert.equal(spent.dex[2], 'caught')
  await b.save.write(spent, restored)
  const afterSpend = device(g, b.host)
  assert.deepEqual(await afterSpend.save.load(), spent)
  await afterSpend.save.syncNow()
  const c = await connect(device(g), g)
  assert.deepEqual(await c.save.syncNow(), spent)
  const latest = await device(g, c.host).save.load()
  assert.deepEqual(latest, spent)
  assert.deepEqual(latest.shinyDex, {1:'caught'})
  assert.deepEqual(Object.values(latest.box).filter(member => member.shiny).map(member => member.speciesId), [1, 1])
  const candy = candyFor(latest, uid, catalog)
  assert.equal(candy.familyId, 1)
  assert.equal(candy.count, 1)
})

test('changing a signed local candy balance to another valid count blocks load, write and upload', async () => {
  const g = fakeFirestore(), a = await connect(legacyDevice(g), g)
  const original = await a.save.load()
  const earned = catchDuplicate(original)
  assert.deepEqual(earned.candies, { 1: 1 })
  await a.save.write(earned, original)
  await a.save.syncNow()
  const envelope = JSON.parse(a.host.data.get(primary))
  envelope.data.game.candies[1] = 8
  const tampered = JSON.stringify(envelope)
  a.host.data.set(primary, tampered)
  const calls = g.calls.length
  const restarted = device(g, a.host)
  await assert.rejects(restarted.save.load(), /로컬 저장의 서명/)
  await assert.rejects(restarted.save.write(earned), /로컬 저장의 서명/)
  await restarted.save.syncNow()
  assert.equal((await restarted.save.status()).status, 'error')
  assert.equal(g.calls.length, calls)
  assert.equal(a.host.data.get(primary), tampered)
  assert.deepEqual(g.game(), earned)
})

test('offline local saves survive restart, have installation keys, and use a checked basis', async () => {
  const g = fakeFirestore(), a = device(g), b = device(g)
  assert.equal(await a.save.load(), null)
  await Promise.all([a.save.seed(game(0)), b.save.seed(game(0))])
  assert.notEqual(a.host.secret.get(signing), b.host.secret.get(signing))
  await a.save.write(game(2), game(0))
  await assert.rejects(a.save.write(game(3), game(0)), /바뀌었습니다/)
  const restarted = device(g, a.host)
  assert.deepEqual(await restarted.save.load(), game(2))
  assert.equal((await restarted.save.status()).status, 'local')
  assert.equal(await restarted.save.syncNow(), null)
  assert.equal(g.calls.length, 0)
})

test('modified game, altered cloud binding, invalid envelope, missing value and keyring failures stop writes and upload', async t => {
  for (const [name, corrupt] of [
    ['game', h => h.data.set(primary, h.data.get(primary).replace('"tools":1','"tools":9'))],
    ['owner', h => h.data.set(primary, h.data.get(primary).replace('"owner":null','"owner":"A"'))],
    ['empty', h => h.data.set(primary, null)],
    ['deleted', h => h.data.delete(primary)],
    ['truncated', h => h.data.set(primary, '{')],
    ['lost key', h => h.secret.delete(signing)],
    ['locked key', h => { h.secrets.get = async () => { throw Error('private keyring detail') } }],
  ]) await t.test(name, async () => {
    const g = fakeFirestore(), a = device(g)
    await a.save.write(game(1))
    corrupt(a.host)
    const original = [...a.host.data], keys = [...a.host.secret]
    await assert.rejects(a.save.load(), /로컬/)
    await assert.rejects(a.save.write(game(2)), /로컬/)
    await assert.rejects(a.save.seed(game(0)), /로컬/)
    assert.equal(await a.save.syncNow(), null)
    const status = await a.save.status()
    assert.equal(status.status, 'error')
    assert.ok(!status.message.includes('private'))
    assert.deepEqual([...a.host.data], original)
    assert.deepEqual([...a.host.secret], keys)
    assert.equal(g.calls.length, 0)
  })
})

test('a failed first local write can retry with its original pending installation key', async () => {
  const g = fakeFirestore(), a = device(g)
  const set = a.host.storage.set
  a.host.storage.set = async () => { throw Error() }
  await assert.rejects(a.save.seed(game(0)))
  const pending = a.host.secret.get(signing)
  assert.ok(pending.startsWith('new:'))
  a.host.storage.set = set
  await a.save.seed(game(0))
  assert.equal(a.host.secret.get(signing), pending.slice(4))
  assert.deepEqual(await a.save.load(), game(0))
})

test('large games survive interrupted publication; with both copies damaged, local and cloud writes stop', async () => {
  const g = fakeFirestore(), a = await connect(device(g), g)
  const maxValue = 256 * 1024, maxTotal = 5 * 1024 * 1024
  const values = a.host.data
  let interrupt = false
  a.host.storage.set = async (key, value) => {
    const bytes = v => Buffer.byteLength(JSON.stringify(v))
    assert.ok(bytes(value) <= maxValue)
    const total = [...values].reduce((n, [k, v]) => n + (k === key ? 0 : bytes(v)), bytes(value))
    assert.ok(total <= maxTotal)
    if (key === primary && interrupt) throw Error('unit interrupted')
    values.set(key, value)
  }
  const big = game(3)
  big.rewardedDone = Array.from({length:10000}, (_,i) => createHash('sha256').update('unit' + i).digest('hex'))
  assert.ok(Buffer.byteLength(JSON.stringify(big)) > 600000)
  await a.save.write(big)
  const primaryOne = values.get(primary)
  assert.ok(JSON.parse(primaryOne).hashes.length >= 2)
  const next = structuredClone(big)
  next.rewardedDone.reverse()
  interrupt = true
  await assert.rejects(a.save.write(next, big))
  assert.equal(values.get(primary), primaryOne)
  assert.deepEqual(await device(g, a.host).save.load(), big)
  interrupt = false
  await a.save.write(next, big)
  assert.deepEqual(await device(g, a.host).save.load(), next)
  const chunkKey = 'pokemon.blob.' + JSON.parse(values.get(primary)).hashes[0]
  values.set(chunkKey, 'changed')
  values.delete('pokemon.blob.' + JSON.parse(values.get(previous)).hashes[0])
  const original = new Map(values)
  const requests = g.calls.length
  await assert.rejects(a.save.load())
  await assert.rejects(a.save.write(game(4)))
  await a.save.syncNow()
  assert.deepEqual(values, original)
  assert.equal(g.calls.length, requests)
})

function largeRecord(id) {
  const state = game(id)
  state.rewardedDone = Array.from({ length: 4200 }, (_, i) => createHash('sha256').update(id + '/' + i).digest('hex'))
  assert.ok(Buffer.byteLength(JSON.stringify(state)) > 250 * 1024)
  return { version: 1, seed: false, game: state, owner: null, base: null, baseGame: null, lastSyncedAt: null }
}

function blobs(raw) {
  const manifest = JSON.parse(raw)
  assert.equal(manifest.layout, 'chunks-v1')
  return manifest.hashes.map(hash => 'pokemon.blob.' + hash)
}

test('a worker with a stale root cannot sweep chunks just published by another worker', async t => {
  const host = memory(), winner = createLocal(host, validateGame)
  const staleRead = gate()
  let pause = true
  const loser = localWorker(t, { ...host, secrets: { ...host.secrets, get: async key => {
    if (pause) { pause = false; await staleRead.hold() }
    return host.secrets.get(key)
  } } })
  await winner.commit(null, largeRecord(1))
  const base = await winner.read()
  const losing = loser.commit(base, largeRecord(3))
  await staleRead.wait
  const data = largeRecord(2)
  try { await winner.commit(base, data) } finally { staleRead.release() }
  await assert.rejects(losing)
  assert.deepEqual((await winner.read()).data, data)
  assert.ok(blobs(host.data.get(primary)).every(key => host.data.has(key)))
})

test('one worker serializes competing commits and readers, including after a rejected commit', async () => {
  const host = memory(), local = createLocal(host, validateGame)
  await local.commit(null, largeRecord(1))
  const base = await local.read(), hold = gate()
  const get = host.storage.get, set = host.storage.set
  let rootReads = 0
  host.storage.get = key => { if (key === primary) rootReads++; return get(key) }
  host.storage.set = async (key, value) => {
    if (key === primary) await hold.hold()
    return set(key, value)
  }
  const winning = local.commit(base, largeRecord(2))
  await hold.wait
  const readsBefore = rootReads
  const losing = local.commit(base, largeRecord(3))
  const reading = local.read()
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(rootReads, readsBefore)
  } finally { hold.release() }
  await winning
  await assert.rejects(losing, /다른 작업/)
  assert.equal((await reading).data.game.counters.tools, 2)
})

test('collection retains current, previous and archived chunks and sweeps unreferenced chunks', async () => {
  const host = memory(), local = createLocal(host, validateGame)
  await local.commit(null, largeRecord(1))
  const archive = await local.read()
  await local.commit(archive, largeRecord(2), true)
  const retired = await local.read()
  await local.commit(retired, largeRecord(3))
  const backup = await local.read()
  const orphan = 'pokemon.blob.' + 'f'.repeat(64)
  host.data.set(orphan, 'interrupted chunk')
  await local.commit(backup, largeRecord(4))
  assert.equal(host.data.has(orphan), false)
  assert.ok(blobs(retired.raw).every(key => !host.data.has(key)))
  assert.equal(host.data.get(previous), backup.raw)
  assert.equal(host.data.get('pokemon.archive.' + archive.tag), archive.raw)
  for (const raw of [archive.raw, backup.raw, host.data.get(primary)]) {
    assert.ok(blobs(raw).every(key => host.data.has(key)))
  }
  const remove = host.storage.delete
  host.storage.delete = async key => {
    if (key.startsWith('pokemon.blob.')) throw Error('injected GC failure')
    return remove(key)
  }
  await local.commit(await local.read(), largeRecord(5))
  assert.equal((await local.read()).data.game.counters.tools, 5)
})

test('a writer can reuse retired progress while another worker is deleting its old chunks', async t => {
  const host = memory(), local = createLocal(host, validateGame), other = localWorker(t, host)
  const first = largeRecord(1)
  await local.commit(null, first)
  const retired = await local.read()
  await local.commit(retired, largeRecord(2))
  const hold = gate(), remove = host.storage.delete
  let pending = true
  host.storage.delete = async key => {
    if (pending && key === blobs(retired.raw)[0]) {
      pending = false
      await hold.hold()
    }
    await remove(key)
  }
  const sweep = local.commit(await local.read(), largeRecord(3))
  await hold.wait
  try {
    await other.commit(await other.read(), first)
    assert.deepEqual((await other.read()).data, first)
  } finally { hold.release() }
  await sweep
  assert.deepEqual((await local.read()).data, first)
  assert.ok(blobs(host.data.get(primary)).every(key => host.data.has(key)))
})

test('collection keeps another worker\'s staged chunks before its root is published', async t => {
  const host = memory(), local = createLocal(host, validateGame)
  const beforeSweep = gate(), beforePublish = gate()
  const keys = host.storage.keys, set = host.storage.set
  const other = localWorker(t, { ...host, storage: { ...host.storage, set: async (key, value) => {
    if (key === primary) await beforePublish.hold()
    return set(key, value)
  } } })
  await local.commit(null, largeRecord(1))
  const first = await local.read()
  host.storage.keys = async () => {
    if (host.data.get(primary) !== first.raw) await beforeSweep.hold()
    return keys()
  }
  const sweeping = local.commit(first, largeRecord(2))
  await beforeSweep.wait
  const writing = other.commit(await other.read(), largeRecord(3))
  try {
    await beforePublish.wait
    beforeSweep.release()
    await sweeping
  } finally { beforeSweep.release(); beforePublish.release() }
  await writing
  assert.equal((await local.read()).data.game.counters.tools, 3)
  assert.ok(blobs(host.data.get(primary)).every(key => host.data.has(key)))
})

test('a missing or damaged primary chunk recovers a verified previous root and repairs storage', async t => {
  for (const damage of ['missing', 'damaged']) await t.test(damage, async () => {
    const pc = device(fakeFirestore()), first = largeRecord(1).game, second = largeRecord(2).game
    await pc.save.write(first)
    const old = pc.host.data.get(primary)
    await pc.save.write(second, first)
    assert.equal(pc.host.data.get(previous), old)
    const [key] = blobs(pc.host.data.get(primary))
    if (damage === 'missing') pc.host.data.delete(key)
    else pc.host.data.set(key, 'changed')
    const set = pc.host.storage.set
    pc.host.storage.set = async (name, value) => {
      if (name === primary) throw Error('repair write temporarily unavailable')
      return set(name, value)
    }
    assert.deepEqual(await pc.save.load(), first)
    pc.host.storage.set = set
    assert.deepEqual(await device(fakeFirestore(), pc.host).save.load(), first)
    assert.equal(pc.host.data.get(primary), old)
    pc.host.data.delete(previous)
    assert.deepEqual(await pc.save.load(), first)
  })
})

test('a chunked save can recover an inline predecessor only after checking its tag and game', async () => {
  const host = memory()
  let allowPrevious = true
  const local = createLocal(host, value => validateGame(value) && (allowPrevious || value.counters.tools !== 1))
  const first = { ...largeRecord(1), game: game(1) }
  await local.commit(null, first)
  const inline = await local.read()
  await local.commit(inline, largeRecord(2))
  const raw = host.data.get(primary)
  host.data.delete(blobs(raw)[0])
  host.data.set(previous, inline.raw.replace('"tools":1', '"tools":9'))
  await assert.rejects(local.read(), /로컬 저장의 서명/)
  host.data.set(previous, inline.raw)
  allowPrevious = false
  await assert.rejects(local.read(), /로컬 저장의 서명/)
  assert.equal(host.data.get(primary), raw)
  allowPrevious = true
  assert.deepEqual(await local.read(), inline)
})

test('a tampered previous root or a forged primary manifest cannot trigger recovery', async () => {
  const pc = device(fakeFirestore())
  await pc.save.write(largeRecord(1).game)
  await pc.save.write(largeRecord(2).game)
  const goodPrevious = pc.host.data.get(previous)
  const raw = pc.host.data.get(primary)
  pc.host.data.delete(blobs(raw)[0])
  const forge = value => JSON.stringify({ ...JSON.parse(value), proof: '0'.repeat(64) })
  pc.host.data.set(previous, forge(goodPrevious))
  await assert.rejects(pc.save.load(), /로컬 저장의 서명/)
  assert.equal(pc.host.data.get(primary), raw)
  pc.host.data.set(previous, goodPrevious)
  pc.host.data.set(primary, forge(raw))
  await assert.rejects(pc.save.load(), /로컬 저장의 서명/)
  assert.equal(pc.host.data.get(primary), forge(raw))
})

test('fresh seeds produce no empty cloud file, and a second device restores, validates and signs with its own key', async () => {
  const g = fakeFirestore()
  const a = await connect(device(g), g), b = await connect(device(g), g)
  await Promise.all([a.save.seed(game(0)), b.save.seed(game(0))])
  await Promise.all([a.save.syncNow(), b.save.syncNow()])
  assert.equal(g.commits.length, 0)
  await a.save.write(game(6), game(0))
  assert.equal(await a.save.syncNow(), null)
  assert.deepEqual(await b.save.syncNow(), game(6))
  assert.equal((await b.save.status()).status, 'synced')
  const remote = JSON.stringify(g.doc())
  for (const d of [a,b]) {
    const key = d.host.secret.get(signing)
    assert.ok(key.length === 64)
    const locallyVisible = JSON.stringify([...d.host.data]) + JSON.stringify(await d.save.status())
    for (const hidden of [config.clientSecret,testToken('A'),'unit-refresh-A',key]) {
      assert.ok(!locallyVisible.includes(hidden))
      assert.ok(!remote.includes(hidden))
    }
    for (const call of g.calls) assert.ok(!String(call.init.body).includes(key))
    assert.equal(await d.save.syncNow(), null)
  }
  assert.notEqual(a.host.secret.get(signing), b.host.secret.get(signing))
  assert.equal(g.commits.length, 1)
  b.host.testAccount = null
  await b.save.startup()
  assert.deepEqual(await b.save.load(), game(6))
  assert.ok(!b.host.secret.has(credentials))
  assert.ok(b.host.secret.has(signing))
  const restored = device(g, a.host)
  assert.equal((await restored.save.status()).status, 'pending')
  await restored.save.syncNow()
  assert.equal((await restored.save.status()).status, 'synced')
})

test('offline sync and token-store errors preserve the local game and provider error text stays private', async () => {
  const g = fakeFirestore(), a = await connect(device(g), g)
  await a.save.write(game(1))
  const offline = device(g, a.host, async () => { throw Error('private provider details') })
  await offline.save.syncNow()
  const status = await offline.save.status()
  assert.equal(status.status, 'offline')
  assert.ok(status.offline)
  assert.ok(!status.message.includes('private'))
  await offline.save.write(game(2), game(1))
  const damaged = '{'
  a.host.secret.set(credentials, damaged)
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'error')
  assert.deepEqual(await a.save.load(), game(2))
  assert.equal(a.host.secret.get(credentials), damaged)
  assert.equal(g.commits.length, 0)
})

test('Firestore refuses altered inventory or a malformed game with matching revision hashes', async t => {
  const {digest} = await import('../src/save/format.ts')
  for (const [name, corrupt, rehash] of [
    ['valid count with stale digest', state => { state.candies = { 1: 8 } }, false],
    ['inserted Quick Ball default with stale digest', state => { state.items.quickBall = 1 }, false],
    ['fractional Ultra Ball count', state => { state.items.ultraBall = .5 }, true],
    ['negative Quick Ball count', state => { state.items.quickBall = -1 }, true],
    ['negative Master Ball count', state => { state.items.masterBall = -1 }, true],
    ['unknown ball on a caught Pokémon', state => { state.box[state.buddy].ball = 'unknownBall' }, true],
    ['unsafe purchase sequence', state => { state.wallet = { balance: 0, purchaseSeq: 2 ** 53, date: '2026-01-05', dayTokens: 0 } }, true],
    ['unknown game version', state => { state.version = 90 }, true],
    ['negative candy balance', state => { state.candies = { 1: -1 } }, true],
    ['fractional candy balance', state => { state.candies = { 1: 0.5 } }, true],
    ['evolved species as a family key', state => { state.candies = { 2: 1 } }, true],
  ]) await t.test(name, async () => {
    const g = fakeFirestore(), a = await connect(legacyDevice(g), g)
    await a.save.syncNow()
    g.corrupt(corrupt, rehash)
    const b = await connect(device(g), g)
    await b.save.syncNow()
    assert.equal((await b.save.status()).status, 'error')
    assert.equal(await b.save.load(), null)
    assert.ok(!b.host.secret.has(signing))
    assert.equal(g.commits.length, 1)
  })
})

test('account switching requires an explicit choice even for empty Firestore; restoring archives the displaced local save', async () => {
  const g = fakeFirestore(), a = await connect(device(g), g)
  await a.save.write(game(1))
  await a.save.syncNow()
  a.host.testAccount = null
  await a.save.startup()
  await connect(a, g, 'B')
  await a.save.syncNow()
  let status = await a.save.status()
  assert.equal(status.status, 'conflict')
  assert.equal(status.conflict.heads.length, 0)
  assert.equal(Number(!!g.doc('B')), 0)
  await a.save.resolveConflict({choice:'local',token:status.conflict.token})
  assert.equal(Number(!!g.doc('B')), 1)
  await a.save.write(game(8))
  await a.save.syncNow()
  await connect(a, g, 'A')
  await a.save.syncNow()
  status = await a.save.status()
  const {token,heads} = status.conflict
  assert.deepEqual(await a.save.resolveConflict({token,choice:'cloud',head:heads[0].id}), game(1))
  assert.deepEqual(await a.save.load(), game(1))
  assert.ok([...a.host.data].filter(([k]) => k.startsWith('pokemon.archive.')).some(([, v]) => JSON.parse(v).data.game.counters.tools === 8))
  assert.deepEqual(g.game('A'), game(1))
})

test('disconnecting before the first upload still protects the original account; an untouched seed can change accounts', async () => {
  const g = fakeFirestore(), a = device(g)
  await a.save.write(game(4))
  await connect(a,g)
  await a.save.startup()
  a.host.testAccount = null
  await a.save.startup()
  await connect(a,g,'B')
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'conflict')
  assert.equal(Number(!!g.doc('B')), 0)
  const b = device(g)
  await b.save.seed(game(0))
  await connect(b,g)
  b.host.testAccount = null
  await b.save.startup()
  await connect(b,g,'B')
  await b.save.syncNow()
  assert.equal((await b.save.status()).status, 'pending')
  assert.equal(Number(!!g.doc('B')), 0)
})

test('an uncertain upload acknowledgement is reconciled on retry without another cloud create', async () => {
  const g = fakeFirestore()
  let interrupt = true
  const a = await connect(device(g, memory(), async (url, init) => {
    const response = await g.fetch(url, init)
    if (interrupt && url.endsWith(':commit')) { interrupt = false; throw Error('ambiguous reply') }
    return response
  }), g)
  await a.save.write(game(21))
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'offline')
  assert.equal(g.commits.length, 1)
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'synced')
  assert.equal(g.commits.length, 1)
})

test('divergent offline histories require confirmation; stale resolution is rejected and cloud restore archives the signed local progress', async () => {
  const g = fakeFirestore(), a = await connect(device(g), g), b = await connect(device(g), g)
  await a.save.write(game(1))
  await a.save.syncNow()
  await b.save.syncNow()
  await a.save.write(game(2))
  await b.save.write(game(3))
  await b.save.syncNow()
  await a.save.syncNow()
  const old = (await a.save.status()).conflict
  assert.ok(old)
  await a.save.write(game(4))
  await assert.rejects(a.save.resolveConflict({choice:'local',token:old.token}), /다시 선택/)
  const fresh = (await a.save.status()).conflict
  assert.notEqual(fresh.token, old.token)
  assert.deepEqual(await a.save.resolveConflict({choice:'cloud',token:fresh.token,head:fresh.heads[0].id}), game(3))
  assert.equal(g.commits.length, 2)
  assert.deepEqual(await a.save.load(), game(3))
})

test('concurrent creates preserve the winner and offer the loser an explicit choice', async () => {
  const g = fakeFirestore(), gateA = gate(), gateB = gate()
  const paused = barrier => async (u,i) => { if (u.endsWith(':commit')) await barrier.hold(); return g.fetch(u,i) }
  const a = await connect(device(g, memory(), paused(gateA)), g), b = await connect(device(g, memory(), paused(gateB)), g)
  await a.save.write(game(10))
  await b.save.write(game(20))
  const race = Promise.all([a.save.syncNow(), b.save.syncNow()])
  await Promise.all([gateA.wait,gateB.wait])
  gateA.release()
  await a.save.syncNow()
  gateB.release()
  await race
  assert.equal(g.commits.length, 1)
  assert.deepEqual(g.game(), game(10))
  const conflict = (await b.save.status()).conflict
  assert.equal(conflict.heads.length, 1)
  assert.deepEqual(await b.save.load(), game(20))
  await b.save.resolveConflict({ choice: 'local', token: conflict.token })
  assert.equal(g.commits.length, 2)
  assert.deepEqual(g.game(), game(20))
  assert.deepEqual(await a.save.startup(), game(20))
})

test('play can write during an upload; the next sync uses the uploaded revision as parent without losing the newer play', async () => {
  const g = fakeFirestore(), pause = gate()
  const a = await connect(device(g, memory(), async (u,i) => {
    if (u.endsWith(':commit')) await pause.hold()
    return g.fetch(u,i)
  }), g)
  await a.save.write(game(1))
  const syncing = a.save.syncNow()
  await pause.wait
  await a.save.write(game(2), game(1))
  assert.deepEqual(await a.save.load(), game(2))
  pause.release()
  assert.equal(await syncing, null)
  assert.equal((await a.save.status()).status, 'pending')
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'synced')
  assert.equal(g.commits.length, 2)
  assert.equal(g.game().counters.tools, 2)
})

test('play can write while a remote restore is downloading; it is retained and divergence is surfaced', async () => {
  const g = fakeFirestore(), pause = gate(), a = await connect(device(g), g)
  await a.save.write(game(5))
  await a.save.syncNow()
  const b = await connect(device(g, memory(), async (u,i) => {
    if (u.endsWith(':batchGet')) await pause.hold()
    return g.fetch(u,i)
  }), g)
  await b.save.seed(game(0))
  const syncing = b.save.syncNow()
  await pause.wait
  await b.save.write(game(1), game(0))
  pause.release()
  assert.equal(await syncing, null)
  assert.deepEqual(await b.save.load(), game(1))
  await b.save.syncNow()
  assert.equal((await b.save.status()).status, 'conflict')
  assert.equal(g.commits.length, 1)
})

test('dispose cancels in-flight Firestore traffic without stopping local persistence', async () => {
  const g = fakeFirestore(), pause = gate()
  const a = await connect(device(g, memory(), async (u,i) => {
    if (u.endsWith(':batchGet')) {
      const abort = new Promise((_,reject) => i.signal.addEventListener('abort', () => reject(Error()), {once:true}))
      await Promise.race([abort, pause.hold()])
    }
    return g.fetch(u,i)
  }), g)
  await a.save.write(game(3))
  const sync = a.save.syncNow()
  await pause.wait
  a.save.dispose()
  await sync
  pause.release()
  assert.equal(g.commits.length, 0)
  assert.deepEqual(await a.save.load(), game(3))
})

test('startup claims once and reads the cloud save, changed uploads use updateTime, and unchanged triggers issue no writes', async () => {
  const g = fakeFirestore(), a = await connect(device(g), g)
  await a.save.write(game(10))
  await a.save.startup()
  assert.equal(g.calls.length, 3)
  assert.equal(g.sessionWrites.length, 1)
  assert.equal(g.commits.length, 0)
  await a.save.uploadChanged()
  const first = g.doc()
  assert.deepEqual(g.commits[0][0].currentDocument, { exists: false })
  assert.equal(first.fields.layout.stringValue, 'inline')
  assert.equal(first.fields.digest.stringValue, digest(game(10)))
  assert.equal(first.fields.deviceId.stringValue, 'test-device')
  assert.equal(first.fields.format.stringValue, 'orca-pokemon/save/v1')
  assert.ok(Number.isSafeInteger(Number(first.fields.savedAt.integerValue)))
  const calls = g.calls.length
  await a.save.uploadChanged()
  assert.equal(g.calls.length, calls)
  await a.save.syncNow()
  assert.equal(g.commits.length, 1)
  await a.save.write(game(11))
  await a.save.syncNow()
  assert.deepEqual(g.commits[1][0].currentDocument, { updateTime: first.updateTime })
  const b = await connect(device(g), g)
  await b.save.seed(game(0))
  const reads = g.calls.length
  assert.deepEqual(await b.save.startup(), game(11))
  assert.equal(g.calls.length, reads + 3)
  assert.equal(g.commits.length, 2)
  await a.save.write(game(12))
  await a.save.syncNow()
  assert.deepEqual(await device(g, b.host).save.startup(), game(12))
})

test('a losing numbered-chunk update leaves the winner intact, restores at one readTime, and cleans up on shrink', async () => {
  const g = fakeFirestore(), barrier = gate()
  let pause = false
  const a = await connect(device(g, memory(), async (url, init) => {
    if (pause && url.endsWith(':commit')) await barrier.hold()
    return g.fetch(url, init)
  }), g)
  const b = await connect(device(g), g)
  await a.save.write(game(1))
  await a.save.syncNow()
  await b.save.startup()
  const large = game(2)
  large.rewardedDone = Array.from({ length: 24000 }, (_, i) => createHash('sha256').update('chunk-' + i).digest('hex'))
  const loser = { ...large, rewardedDone: [...large.rewardedDone].reverse() }
  await a.save.write(loser)
  await b.save.write(large)
  pause = true
  const racing = a.save.syncNow()
  await barrier.wait
  try { await b.save.syncNow() } finally { barrier.release() }
  await racing
  const f = g.doc().fields
  assert.equal(f.layout.stringValue, 'chunks')
  assert.ok(Number(f.size.integerValue) > 675000)
  assert.equal(f.payload, undefined)
  const chunkCount = f.chunks.arrayValue.values.length
  assert.ok(chunkCount >= 2)
  const paths = g.commits.at(-1).map(w => w.update.name.split('/documents/')[1])
  assert.deepEqual(paths, [...Array.from({ length: chunkCount }, (_, i) => 'saves/A/chunks/' + i), 'saves/A', 'sessions/A'])
  assert.equal(g.doc('A/chunks/0').fields.data.stringValue.length, 900000)
  const choice = (await a.save.status()).conflict
  assert.equal(choice.heads.length, 1)
  assert.deepEqual(await a.save.load(), loser)
  assert.deepEqual(g.game(), large)
  assert.equal(g.commits.length, 2)
  assert.deepEqual(await a.save.resolveConflict({ choice: 'cloud', head: choice.heads[0].id, token: choice.token }), large)
  assert.ok(JSON.parse(g.calls.findLast(c => c.url.endsWith(':batchGet')).init.body).readTime)
  const chunk = g.doc('A/chunks/0')
  const original = chunk.fields.data.stringValue
  chunk.fields.data.stringValue = 'bad'
  const fresh = await connect(device(g), g)
  await fresh.save.startup()
  assert.equal((await fresh.save.status()).status, 'error')
  assert.equal(await fresh.save.load(), null)
  chunk.fields.data.stringValue = original
  await a.save.write(game(3))
  await a.save.uploadChanged()
  assert.equal(g.doc('A/chunks/0'), undefined)
  assert.equal(g.doc('A/chunks/1'), undefined)
  assert.deepEqual(g.game(), game(3))
})

test('30-minute timer runs only while dirty, keeps the original deadline and resets after a priority/manual upload', t => {
  const start = 1_700_000_000_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  const runs = []
  const policy = uploadPolicy(() => runs.push(Date.now()))
  policy.refresh(false, null)
  t.mock.timers.tick(uploadInterval)
  assert.deepEqual(runs, [])
  policy.refresh(true, null)
  t.mock.timers.tick(2500)
  policy.refresh(true, null)
  t.mock.timers.tick(uploadInterval - 2501)
  assert.deepEqual(runs, [])
  t.mock.timers.tick(1)
  assert.deepEqual(runs, [start + uploadInterval * 2])
  policy.refresh(false, Date.now())
  const previousUpload = Date.now()
  t.mock.timers.tick(60_000)
  policy.refresh(true, previousUpload)
  t.mock.timers.tick(uploadInterval - 60_001)
  assert.equal(runs.length, 1)
  const manual = Date.now()
  policy.refresh(false, manual)
  t.mock.timers.tick(2)
  assert.equal(runs.length, 1)
  policy.refresh(true, manual)
  t.mock.timers.tick(uploadInterval - 2)
  assert.deepEqual(runs, [start + uploadInterval * 2, manual + uploadInterval])
  policy.clear()
})

function migrationDevice(g, drive, backend = memory()) {
  backend.secret.set(credentials, JSON.stringify({ ...config, owner: digest([config.clientId, 'unit-owner-A']), refreshToken: 'unit-refresh-A' }))
  return device(g, backend, (url, init) => url.startsWith('https://firestore.googleapis.com/') ? g.fetch(url, init) : drive.fetch(url, init))
}

test('Drive import is offered only on sign-in, imports a verified legacy revision once and disconnects', async () => {
  const g = fakeFirestore(), drive = fakeGoogle()
  const state = await legacyDevice(drive).save.load()
  assert.equal(drive.backup(state), '0184dbaf9df668f0967da2121bf2f41061f0eb9af679e10c4c317543e9887ab3')
  const a = migrationDevice(g, drive)
  await a.save.startup()
  assert.equal((await a.save.status()).driveImport, undefined)
  await connect(a, g)
  await a.save.startup()
  const offer = (await a.save.status()).driveImport
  assert.ok(offer)
  assert.equal(drive.calls.length, 0)
  assert.equal(g.commits.length, 0)
  assert.deepEqual(await a.save.importDrive(offer), state)
  assert.deepEqual(g.game(), state)
  assert.equal(a.host.secret.has(credentials), false)
  assert.equal((await a.save.status()).driveImport, undefined)
  const restart = device(g, a.host)
  await restart.save.startup()
  assert.equal((await restart.save.status()).driveImport, undefined)
  await assert.rejects(restart.save.importDrive(offer), /다시 선택/)
  assert.equal(g.commits.length, 1)
})

test('declining Drive import is durable and a failed or conflicting import retains the source credentials', async () => {
  const g = fakeFirestore(), drive = fakeGoogle()
  drive.backup(game(1))
  const b = await connect(migrationDevice(g, drive), g)
  await b.save.startup()
  await b.save.skipDrive((await b.save.status()).driveImport)
  await device(g, b.host).save.startup()
  assert.equal(b.host.secret.has(credentials), false)
  assert.equal(drive.calls.length, 0)
  assert.equal(g.commits.length, 0)
  await b.save.write(game(2))
  await b.save.syncNow()
  const a = await connect(migrationDevice(g, drive), g)
  await a.save.startup()
  const offer = (await a.save.status()).driveImport
  await a.save.importDrive(offer)
  const c = (await a.save.status()).conflict
  assert.equal(c.heads.length, 2)
  assert.equal(g.commits.length, 1)
  assert.equal(a.host.secret.has(credentials), true)
  const selected = c.heads.find(h => h.label.startsWith('Drive'))
  const file = drive.drive('A').files[0]
  file.content.game = game(100)
  await assert.rejects(a.save.resolveConflict({ token: c.token, choice: 'cloud', head: selected.id }), /해시/)
  assert.equal(a.host.secret.has(credentials), true)
  assert.deepEqual(g.game(), game(2))
  file.content.game = game(1)
  await a.save.importDrive(offer)
  await a.save.resolveConflict({ token: (await a.save.status()).conflict.token, choice: 'cloud', head: selected.id })
  assert.deepEqual(g.game(), game(1))
  assert.equal(a.host.secret.has(credentials), false)
})

test('signed play waits for the startup claim and cloud read before recording the first starter', async () => {
  const g = fakeFirestore(), pause = gate()
  const a = await connect(device(g, memory(), async (url, init) => {
    if (url.endsWith(':batchGet')) await pause.hold()
    return g.fetch(url, init)
  }), g)
  await a.save.seed(game(0))
  const checking = a.save.startup()
  await pause.wait
  await assert.rejects(a.save.write(game(1), game(0)), /활성 PC/)
  pause.release()
  await checking
  await a.save.write(game(1), game(0))
  assert.equal(g.commits.length, 0)
  assert.equal(a.save.needsUpload(), true)
  await a.save.uploadChanged()
  assert.deepEqual(g.game(), game(1))
})

test('a failed Drive disconnect still publishes the restored session and can retry without duplicating its Firestore write', async () => {
  const g = fakeFirestore(), drive = fakeGoogle()
  drive.backup(game(7))
  const a = await connect(migrationDevice(g, drive), g)
  await a.save.startup()
  const offer = (await a.save.status()).driveImport
  const erase = a.host.secrets.delete
  a.host.secrets.delete = async () => { throw Error('keyring busy') }
  assert.deepEqual(await a.save.importDrive(offer), game(7))
  assert.deepEqual(await a.save.load(), game(7))
  assert.equal((await a.save.status()).status, 'error')
  assert.equal(a.host.secret.has(credentials), true)
  a.host.secrets.delete = erase
  await a.save.importDrive(offer)
  assert.equal((await a.save.status()).status, 'synced')
  assert.equal(a.host.secret.has(credentials), false)
  assert.equal(g.commits.length, 1)
})

test('Drive import errors show provider-specific guidance and preserve the backup and original credentials', async t => {
  for (const [reason, code, expected] of [
    ['accessNotConfigured', 403, 'Drive API가 사용 설정되지 않았습니다'],
    ['storageQuotaExceeded', 403, '저장 공간이 가득 찼습니다'],
    ['insufficientPermissions', 403, '앱 데이터 권한이 없습니다'],
    ['rateLimitExceeded', 429, '요청 한도'],
    ['internalError', 503, 'HTTP 503']
  ]) await t.test(reason, async () => {
    const g = fakeFirestore(), drive = fakeGoogle(), original = drive.fetch
    drive.fetch = (url, init) => url.includes('/drive/v3/about') ? Response.json({
      error: { message: 'private provider text', errors: [{ reason }] }
    }, { status: code }) : original(url, init)
    const a = await connect(migrationDevice(g, drive), g)
    await a.save.startup()
    await assert.rejects(a.save.importDrive((await a.save.status()).driveImport))
    const status = await a.save.status()
    assert.ok(status.message.includes(expected))
    assert.ok(!status.message.includes('private'))
    assert.ok(status.driveImport)
    assert.equal(a.host.secret.has(credentials), true)
    assert.equal(g.commits.length, 0)
  })
})

function accountPC(db, id, fetcher) {
  const host = memory()
  host.testAccount = 'A'
  host.testDevice = id
  return device(db, host, fetcher)
}

test('session costs are one read and write per claim, one read and write per backup, and zero on idle flushes', async () => {
  const db = fakeFirestore(), a = accountPC(db, 'desktop'), b = accountPC(db, 'laptop')
  const reads = () => db.calls.filter(({init}) => JSON.parse(init.body).documents?.some(n => n.endsWith('/sessions/A'))).length
  const cost = () => [reads(), db.sessionWrites.length]
  await a.save.startup()
  assert.deepEqual(cost(), [1, 1])
  await a.save.write(game(1))
  assert.deepEqual(cost(), [1, 1])
  await a.save.uploadChanged()
  await a.save.uploadChanged()
  assert.deepEqual(cost(), [2, 2])
  assert.deepEqual(await b.save.startup(), game(1))
  await b.save.write(game(2))
  await b.save.uploadChanged()
  assert.deepEqual(cost(), [4, 4])
  await a.save.syncNow()
  assert.equal(a.save.currentStatus.message, '다른 PC에서 플레이를 이어 가고 있어요.')
  assert.equal(a.save.currentStatus.conflict, undefined)
  assert.equal(a.save.progressPaused, true)
  await a.save.syncNow()
  await a.save.uploadChanged()
  assert.deepEqual(cost(), [5, 4])
  assert.deepEqual(await a.save.startup(), game(2))
  assert.deepEqual(cost(), [6, 5])
  assert.equal(a.save.progressPaused, false)
  const epochs = db.sessionWrites.map(w => Number(w.update.fields.epoch.integerValue))
  assert.deepEqual(epochs, [1, 1, 2, 2, 3])
  await a.save.startup()
  assert.equal(Number(db.sessionWrites.at(-1).update.fields.epoch.integerValue), 3)
})

test('production-compatible upload uses plain reads and retries a concurrent same-device session touch', async () => {
  const db = fakeFirestore(), sameDevice = accountPC(db, 'desktop')
  let touch = false
  const pc = accountPC(db, 'desktop', async (url, init) => {
    const body = JSON.parse(init.body)
    if (touch && body.writes?.some(w => w.update?.name.endsWith('/saves/A'))) {
      touch = false
      await sameDevice.save.startup()
    }
    return db.fetch(url, init)
  })
  await pc.save.startup()
  await pc.save.write(game(12))
  touch = true
  await pc.save.syncNow()
  assert.deepEqual(db.game(), game(12))
  assert.equal(pc.save.currentStatus.status, 'synced')
  assert.equal(db.commits.length, 1)
  const bodies = db.calls.map(c => JSON.parse(c.init.body))
  assert.ok(bodies.every(b => !b.newTransaction?.readWrite && !b.transaction))
  const attempts = bodies.filter(b => b.writes?.some(w => w.update?.name.endsWith('/saves/A')))
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0].writes[0], attempts[1].writes[0])
  assert.notDeepEqual(attempts[0].writes.at(-1).currentDocument, attempts[1].writes.at(-1).currentDocument)
})

test('takeover during an upload preserves dirty local progress and keeps it frozen through restart and conflict choice', async () => {
  const db = fakeFirestore(), barrier = gate()
  let delay = false
  const a = accountPC(db, 'desktop', async (url, init) => {
    if (delay && url.endsWith(':commit') && JSON.parse(init.body).writes.some(w => w.update?.name.endsWith('/saves/A'))) await barrier.hold()
    return db.fetch(url, init)
  }), b = accountPC(db, 'laptop')
  await a.save.startup()
  await a.save.write(game(1))
  await a.save.syncNow()
  await a.save.write(game(7))
  delay = true
  const uploading = a.save.uploadChanged()
  await barrier.wait
  assert.deepEqual(await b.save.startup(), game(1))
  barrier.release()
  await uploading
  const status = a.save.currentStatus
  assert.equal(status.status, 'displaced')
  assert.equal(status.conflict.heads.length, 1)
  assert.equal(status.conflict.localAvailable, true)
  assert.equal(a.save.needsUpload(), false)
  assert.deepEqual(db.game(), game(1))
  assert.deepEqual(await a.save.load(), game(7))
  await assert.rejects(a.save.write(game(8)))
  await a.save.resolveConflict({ token: status.conflict.token, choice: 'local' })
  assert.equal(db.commits.length, 1)
  const resumed = device(db, a.host)
  await resumed.save.startup()
  assert.equal(resumed.save.currentStatus.status, 'conflict')
  assert.equal(resumed.save.progressPaused, true)
  // Repeat startup after the new claim already succeeded: the signed marker still wins.
  const restarted = device(db, a.host)
  await restarted.save.startup()
  assert.equal(restarted.save.currentStatus.status, 'conflict')
  const choice = restarted.save.currentStatus.conflict
  await restarted.save.resolveConflict({ token: choice.token, choice: 'cloud', head: choice.heads[0].id })
  assert.equal(restarted.save.progressPaused, false)
  assert.deepEqual(await restarted.save.load(), game(1))
  assert.deepEqual(db.game(), game(1))
  assert.equal(db.commits.length, 1)
  assert.ok([...a.host.data.keys()].some(k => k.includes('archive')))
})

test('choosing local after takeover uploads only after reclaim; sign-out releases a paused game to local play', async () => {
  const db = fakeFirestore(), a = accountPC(db, 'desktop'), b = accountPC(db, 'laptop')
  await a.save.startup()
  await a.save.write(game(4))
  await b.save.startup()
  await a.save.uploadChanged()
  assert.equal(a.save.currentStatus.conflict.heads.length, 0)
  await a.save.startup()
  const { token } = a.save.currentStatus.conflict
  await a.save.resolveConflict({ token, choice: 'local' })
  assert.deepEqual(db.game(), game(4))
  assert.equal(a.save.progressPaused, false)
  await b.save.syncNow()
  assert.equal(b.save.progressPaused, true)
  b.host.testAccount = null
  const calls = db.calls.length
  await b.save.startup()
  await b.save.write(game(9))
  await b.save.uploadChanged()
  assert.equal(b.save.progressPaused, false)
  assert.equal(b.save.currentStatus.status, 'local')
  assert.equal(db.calls.length, calls)
  assert.deepEqual(db.game(), game(4))
})

test('offline startup records locally and contacts Firestore only at upload points, then claims an empty session', async () => {
  const db = fakeFirestore()
  let connected = false, attempts = 0
  const a = accountPC(db, 'desktop', async (url, init) => {
    attempts++
    if (!connected) throw new TypeError('network disconnected')
    return db.fetch(url, init)
  })
  await a.save.startup()
  assert.equal(a.save.currentStatus.offline, true)
  assert.equal(a.save.currentStatus.message, '오프라인으로 진행 중')
  assert.equal(a.save.progressPaused, false)
  assert.equal(a.save.claimed, false)
  await a.save.uploadChanged()
  assert.equal(attempts, 1, 'a clean close makes no request')
  for (let i = 1; i <= 10; i++) {
    await a.save.write(game(i))
    assert.deepEqual(await a.save.load(), game(i))
    assert.equal(a.save.needsUpload(), true)
    await a.save.status()
  }
  assert.equal(attempts, 1)
  await a.save.uploadChanged()
  await a.save.syncNow()
  assert.equal(attempts, 3)
  const restarted = device(db, a.host, a.connection.fetch)
  await restarted.save.startup()
  assert.equal(attempts, 3, 'persisted offline work awaits an upload point')
  assert.equal(restarted.save.needsUpload(), true)
  connected = true
  await restarted.save.uploadChanged()
  assert.equal(restarted.save.claimed, true)
  assert.equal(restarted.save.currentStatus.offline, undefined)
  assert.deepEqual(db.game(), game(10))
  assert.equal(db.sessionWrites.length, 2)
  assert.equal(db.commits.length, 1)
})

test('a failed startup cloud read retains the session epoch and cloud head; reconnect renews our claim and uploads', async () => {
  const db = fakeFirestore()
  let failRead = false
  const a = accountPC(db, 'desktop', async (url, init) => {
    if (failRead && JSON.parse(init.body).documents?.[0].endsWith('/saves/A')) return new Response('', { status: 503 })
    return db.fetch(url, init)
  })
  await a.save.startup()
  await a.save.write(game(1))
  await a.save.syncNow()
  const prior = JSON.parse(a.host.data.get(primary)).data
  failRead = true
  const restarted = device(db, a.host, a.connection.fetch)
  await restarted.save.startup()
  assert.ok(restarted.save.currentStatus.offline)
  await restarted.save.write(game(2))
  const offline = JSON.parse(a.host.data.get(primary)).data
  assert.equal(offline.base, prior.base)
  assert.equal(offline.baseGame, prior.baseGame)
  assert.deepEqual(JSON.parse(a.host.data.get('pokemon.save-session.v1.test-project')), { uid:'A', epoch:1, offline:true })
  failRead = false
  await restarted.save.uploadChanged()
  assert.deepEqual(db.game(), game(2))
  assert.equal(restarted.save.currentStatus.status, 'synced')
  assert.equal(db.sessionWrites.at(-1).update.fields.epoch.integerValue, '1')
})

test('reconnection preserves offline work in the signed picker when another installation took ownership', async () => {
  const db = fakeFirestore(), b = accountPC(db, 'other')
  let network = true
  const a = accountPC(db, 'desktop', (url, init) => network ? db.fetch(url, init) : Promise.reject(new TypeError('offline')))
  await a.save.startup()
  await a.save.write(game(1))
  await a.save.syncNow()
  network = false
  await a.save.startup()
  await a.save.write(game(5))
  await b.save.startup()
  await b.save.write(game(7))
  await b.save.uploadChanged()
  const writes = db.commits.length, claims = db.sessionWrites.length
  network = true
  await a.save.uploadChanged()
  assert.equal(a.save.currentStatus.status, 'displaced')
  assert.equal(a.save.currentStatus.offline, undefined)
  assert.ok(a.save.currentStatus.conflict.localAvailable)
  assert.equal(a.save.currentStatus.conflict.heads.length, 1)
  assert.ok(a.save.progressPaused)
  assert.equal(db.sessionWrites.length, claims)
  assert.equal(db.commits.length, writes)
  assert.equal(JSON.parse(a.host.data.get(primary)).data.sessionConflict, 'A')
  assert.deepEqual(await a.save.load(), game(5))
  assert.deepEqual(db.game(), game(7))
  await a.save.startup()
  await a.save.resolveConflict({ token: a.save.currentStatus.conflict.token, choice: 'local' })
  assert.deepEqual(db.game(), game(5))
})

test('reconnection to our device presents both histories when another process advanced the head', async () => {
  const db = fakeFirestore(), other = accountPC(db, 'desktop')
  let network = true
  const a = accountPC(db, 'desktop', (url, init) => network ? db.fetch(url, init) : Promise.reject(new TypeError('offline')))
  await a.save.startup()
  await a.save.write(game(1))
  await a.save.syncNow()
  network = false
  await a.save.startup()
  await a.save.write(game(2))
  await other.save.startup()
  await other.save.write(game(3))
  await other.save.uploadChanged()
  network = true
  await a.save.syncNow()
  assert.equal(a.save.currentStatus.status, 'conflict')
  assert.equal(a.save.currentStatus.offline, undefined)
  assert.ok(a.save.currentStatus.conflict.localAvailable)
  assert.deepEqual(await a.save.load(), game(2))
  assert.deepEqual(db.game(), game(3))
  const pick = a.save.currentStatus.conflict
  await a.save.resolveConflict({ token: pick.token, choice: 'cloud', head: pick.heads[0].id })
  assert.deepEqual(await a.save.load(), game(3))
})

test('authentication and permission failures at claim keep the retry hold and never mark the game offline', async () => {
  for (const code of [401, 403]) {
    const a = accountPC(fakeFirestore(), 'desktop', async () => new Response('{}', { status: code }))
    await a.save.startup()
    assert.equal(a.save.currentStatus.status, 'error')
    assert.equal(a.save.currentStatus.offline, undefined)
    assert.equal(a.save.currentStatus.canReclaim, true)
    assert.equal(a.save.progressPaused, true)
    await assert.rejects(a.save.write(game(1)))
  }
})

test('a competing claim between recovery read and write cannot take the session back from its new owner', async () => {
  const db = fakeFirestore(), newPC = accountPC(db, 'other'), barrier = gate()
  let offline = true, waitAtClaim = true
  const pc = accountPC(db, 'desktop', async (url, init) => {
    if (offline) throw new TypeError('offline')
    if (waitAtClaim && JSON.parse(init.body).writes?.[0].update.name.endsWith('/sessions/A')) {
      waitAtClaim = false
      await barrier.hold()
    }
    return db.fetch(url, init)
  })
  await pc.save.startup()
  await pc.save.write(game(12))
  offline = false
  const recovery = pc.save.syncNow()
  await barrier.wait
  try { await newPC.save.startup() } finally { barrier.release() }
  await recovery
  assert.equal(pc.save.currentStatus.status, 'displaced')
  assert.ok(pc.save.currentStatus.conflict.localAvailable)
  assert.equal(db.sessionWrites.length, 1)
  assert.equal(db.commits.length, 0)
  assert.deepEqual(await pc.save.load(), game(12))
})
