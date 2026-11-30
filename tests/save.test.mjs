import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { candyFor, transition, walletView } from '../src/engine/index.ts'
import { researchSnapshot } from '../src/engine/research.ts'
import { beginChallenge, playBattleAction } from '../src/engine/battle/index.ts'
import { gameSession } from '../src/host/game.ts'
import { snapshot } from '../src/host/catalog.ts'
import { connect, config, device, fakeGoogle, game, gate, legacyDevice, memory } from './save-fixtures.mjs'
import { assertCaught } from './capture-assertions.mjs'

const primary = 'pokemon.save.v1'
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

test('pre-candy v1 local signature and Drive revision restore on a fresh PC without retroactive candy', async () => {
  const g = fakeGoogle(), a = legacyDevice(g)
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
  // Pin the pre-feature Drive revision as well as the installation HMAC in the fixture.
  const files = g.drive('A').files
  assert.equal(files.length, 1)
  assert.equal(files[0].name, 'orca-pokemon-v1-0184dbaf9df668f0967da2121bf2f41061f0eb9af679e10c4c317543e9887ab3')
  assert.deepEqual(files[0].content.game, expected)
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
    assert.deepEqual(member, expected.box[uid])
  }
  assert.deepEqual(Object.keys(attempt.box), Object.keys(expected.box))
  assert.equal(candyFor(attempt, restored.buddy, catalog).count, 0)
  assert.equal(await restarted.save.syncNow(), null)
  assert.equal((await restarted.save.status()).status, 'synced')
  assert.equal(files.length, 1)
})

test('active legend battles signed with zero or max friendship resume from the saved odds', async () => {
  const at = new Date(2026,0,5,9).getTime()
  const advance = state => playBattleAction(state,state.battle.id,state.battle.seq,{type:'auto'},catalog,at)
  for (const friendship of [0,255]) {
    const env = fakeGoogle(), pc = legacyDevice(env), old = await pc.save.load()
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
  const g = fakeGoogle(), pc = device(g)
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
  assert.equal(view.state.box[uid].nextLevelExp, 5228)
  assert.equal(candyFor(loaded, uid, catalog).expGain, 2614)
  const first = await session.action({ type: 'candy', uid, expectedCount: 2 })
  assert.deepEqual([first.box[uid].speciesId, first.box[uid].level, first.box[uid].exp], [3, 50, 2614])
  const second = await session.action({ type: 'candy', uid, expectedCount: 1 })
  assert.deepEqual([second.box[uid].level, second.box[uid].exp], [51, 0])
  assert.deepEqual(await device(g, pc.host).save.load(), second)
})

test('signed v1 encounters retain old items and progress, infer the first toss, and survive restart after use', async t => {
  for (const [kind, hasThrown] of [['encounter', false], ['missed', true], ['buddy', true]]) await t.test(kind, async () => {
    const g = fakeGoogle(), a = legacyDevice(g)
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
    assert.deepEqual(g.drive('A').files[0].content.game, legacy)
    const b = await connect(device(g), g)
    assert.deepEqual(await b.save.syncNow(), legacy)
    const stored = b.host.data.get(primary)
    const session = gameSession(b.save, catalog, () => {}, () => now, () => .99)
    const read = await session.get()
    const view = snapshot(read, catalog, await b.save.status())
    assert.deepEqual(read, legacy)
    assert.deepEqual(view.state.shinyDex, {seen:0, caught:0})
    assert.equal(view.state.encounter.shiny, false)
    assert.equal(Object.hasOwn(view.state.encounter, 'weather'), false)
    assert.equal(Object.hasOwn(view.state.encounter, 'timeOfDay'), false)
    assert.deepEqual(view.state.settings.weather, { mode: 'game' })
    assert.equal(view.state.encounter.hasThrown, hasThrown)
    assert.deepEqual(view.state.items, { ...legacy.items, quickBall: 1, ultraBall: 0, masterBall: 0 })
    assert.equal(b.host.data.get(primary), stored)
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

test('a signed pre-shop save starts at zero, earns a Master in 100 capped days and restores purchase and throw on fresh PCs', async () => {
  const g = fakeGoogle(), a = legacyDevice(g)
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
  for (let i = 0; i < 100; i++) {
    day = new Date(2026, 0, i + 1, 12).getTime()
    total += 4_100_000
    if (i > 0) {
      const { tasks } = researchSnapshot(state.research, state.research.date)
      for (const task of tasks) if (task.done && !task.claimed) researchCoins += task.reward.coins ?? 0
    }
    state = poll(state, total, day)
    assert.deepEqual(walletView(state, day), { balance: 500 * (i + 1) + researchCoins, purchaseSeq: 0, earnedToday: 500 })
  }
  assert.ok(researchCoins > 0) // The legacy party's new evolutions also completed research.
  const buy = { type: 'buy', ball: 'masterBall', expectedPurchaseSeq: 0 }
  const purchased = next(state, buy, day)
  assert.equal(purchased.items.masterBall, 1)
  assert.deepEqual(walletView(purchased, day), { balance: researchCoins, purchaseSeq: 1, earnedToday: 500 })
  const rollback = poll(purchased, 250, day)
  await a.save.write(rollback, legacy)
  assert.deepEqual(await device(g, a.host).save.load(), rollback)
  await connect(a, g)
  await a.save.syncNow()

  const b = await connect(device(g), g)
  const restored = await b.save.syncNow()
  assert.deepEqual(restored, rollback)
  day = new Date(2026, 0, 101, 12).getTime()
  const rebound = poll(restored, total, day)
  assert.deepEqual(walletView(rebound, day), { balance: researchCoins, purchaseSeq: 1, earnedToday: 0 })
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
  const g = fakeGoogle(), a = legacyDevice(g)
  const envelope = JSON.parse(a.host.data.get(primary))
  Object.assign(envelope.data.game.items, { quickBall: 1, ultraBall: 0 })
  const tampered = JSON.stringify(envelope)
  a.host.data.set(primary, tampered)
  await assert.rejects(a.save.load(), /로컬 저장의 서명/)
  await assert.rejects(a.save.write(envelope.data.game), /로컬 저장의 서명/)
  assert.equal(a.host.data.get(primary), tampered)
})

test('removing the used Quick Ball or changing its signed attempt flag cannot restore a first toss', async () => {
  const g = fakeGoogle(), a = legacyDevice(g)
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

test('shiny catches, family candy and the evolved individual survive local restarts and fresh Drive restores', async () => {
  const g = fakeGoogle(), a = legacyDevice(g)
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
  assert.deepEqual(spent.box[uid], { ...restored.box[uid], speciesId: 2, level: 16, exp: 220 })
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
  const g = fakeGoogle(), a = await connect(legacyDevice(g), g)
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
  assert.deepEqual(g.drive('A').files[0].content.game, earned)
})

test('offline local saves survive restart, have installation keys, and use a checked basis', async () => {
  const g = fakeGoogle(), a = device(g), b = device(g)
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
    const g = fakeGoogle(), a = device(g)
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
  const g = fakeGoogle(), a = device(g)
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

test('large games survive the host value limit and interrupted publication; damaged chunks stop both local and cloud writes', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g)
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
  const original = new Map(values)
  const requests = g.calls.length
  await assert.rejects(a.save.load())
  await assert.rejects(a.save.write(game(4)))
  await a.save.syncNow()
  assert.deepEqual(values, original)
  assert.equal(g.calls.length, requests)
})

test('desktop loopback rejects invalid state, consent denial discards a pending grant, disconnect closes the listener', async () => {
  const g = fakeGoogle(), a = device(g)
  const url = new URL((await a.save.connect(config)).url)
  const cb = new URL(url.searchParams.get('redirect_uri'))
  cb.search = '?state=wrong&code=unit-code-A'
  assert.equal((await fetch(cb)).status, 400)
  assert.equal((await a.save.status()).status, 'connecting')
  assert.equal(g.grants.length, 0)
  cb.search = new URLSearchParams({state:url.searchParams.get('state'), error:'access_denied'})
  assert.equal((await fetch(cb)).status, 400)
  assert.equal((await a.save.status()).status, 'error')
  assert.equal(a.host.secret.size, 0)
  const next = new URL((await a.save.connect(config)).url)
  await a.save.disconnect()
  await assert.rejects(fetch(next.searchParams.get('redirect_uri')))
  assert.equal((await a.save.status()).status, 'local')
})

test('fresh seeds produce no empty cloud file, and a second device restores, validates and signs with its own key', async () => {
  const g = fakeGoogle()
  const a = await connect(device(g), g), b = await connect(device(g), g)
  await Promise.all([a.save.seed(game(0)), b.save.seed(game(0))])
  await Promise.all([a.save.syncNow(), b.save.syncNow()])
  assert.equal(g.drive('A').files.length, 0)
  await a.save.write(game(6), game(0))
  assert.equal(await a.save.syncNow(), null)
  assert.deepEqual(await b.save.syncNow(), game(6))
  assert.equal((await b.save.status()).status, 'synced')
  const remote = JSON.stringify(g.drive('A').files)
  for (const d of [a,b]) {
    const key = d.host.secret.get(signing)
    assert.ok(key.length === 64)
    const locallyVisible = JSON.stringify([...d.host.data]) + JSON.stringify(await d.save.status())
    for (const hidden of [config.clientSecret,'unit-access-A','unit-refresh-A',key]) {
      assert.ok(!locallyVisible.includes(hidden))
      assert.ok(!remote.includes(hidden))
    }
    for (const call of g.calls) assert.ok(!String(call.init.body).includes(key))
    assert.equal(await d.save.syncNow(), null)
  }
  assert.notEqual(a.host.secret.get(signing), b.host.secret.get(signing))
  assert.equal(g.drive('A').files.length, 1)
  await b.save.disconnect()
  assert.deepEqual(await b.save.load(), game(6))
  assert.ok(!b.host.secret.has(credentials))
  assert.ok(b.host.secret.has(signing))
  const restored = device(g, a.host)
  assert.equal((await restored.save.status()).status, 'pending')
  await restored.save.syncNow()
  assert.equal(g.grants.at(-1).grant_type, 'refresh_token')
})

test('offline sync and token-store errors preserve the local game and provider error text stays private', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g)
  await a.save.write(game(1))
  const offline = device(g, a.host, async () => { throw Error('private provider details') })
  await offline.save.syncNow()
  const status = await offline.save.status()
  assert.equal(status.status, 'error')
  assert.ok(!status.message.includes('private'))
  await offline.save.write(game(2), game(1))
  const damaged = '{'
  a.host.secret.set(credentials, damaged)
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'error')
  assert.deepEqual(await a.save.load(), game(2))
  assert.equal(a.host.secret.get(credentials), damaged)
  assert.equal(g.drive('A').files.length, 0)
})

test('Drive error reasons map to specific guidance without echoing provider text', async t => {
  const body = (reason, extra = {}) => ({ error: { code: 403, message: 'private provider details', errors: [{ reason, message: 'private provider details' }], ...extra } })
  for (const [name, status, payload, expected] of [
    ['disabled Drive API', 403, body('accessNotConfigured', { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] }), 'Drive API가 사용 설정되지 않았습니다'],
    ['full storage', 403, body('storageQuotaExceeded'), '저장 공간이 가득 찼습니다'],
    ['missing scope', 403, body('insufficientPermissions'), '앱 데이터 권한이 없습니다'],
    ['rate limit', 429, body('rateLimitExceeded'), '요청 한도'],
    ['server error', 503, {}, 'HTTP 503'],
    ['unknown forbidden', 403, body('somethingElse'), 'HTTP 403'],
  ]) await t.test(name, async () => {
    const g = fakeGoogle(), a = await connect(device(g), g)
    await a.save.write(game(1))
    const failing = device(g, a.host, async (url, init) => url.includes('/drive/v3/about')
      ? Response.json(payload, { status }) : g.fetch(url, init))
    await failing.save.syncNow()
    const result = await failing.save.status()
    assert.equal(result.status, 'error')
    assert.ok(result.message.includes(expected), result.message)
    assert.ok(!result.message.includes('private'))
    assert.deepEqual(await failing.save.load(), game(1))
  })
})

test('idle sync reads only the Drive change feed after revision verification; changed media is checked again', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g)
  await a.save.write(game(12))
  await a.save.syncNow()
  await a.save.syncNow()
  const before = g.calls.length
  await a.save.syncNow()
  assert.equal(g.calls.length, before + 1)
  assert.ok(g.calls.at(-1).raw.includes('/changes?'))
  const file = g.drive('A').files[0]
  g.mutate('A', file, f => { f.content.game.counters.tools = 999 })
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'error')
  await a.save.write(game(13), game(12))
  await a.save.syncNow()
  assert.equal(g.drive('A').files.length, 1)
  const b = await connect(device(g), g)
  await b.save.seed(game(0))
  await b.save.syncNow()
  assert.deepEqual(await b.save.load(), game(0))
  assert.equal((await b.save.status()).status, 'error')
})

test('Drive refuses altered inventory or a malformed game with matching revision hashes', async t => {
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
    const g = fakeGoogle(), a = await connect(legacyDevice(g), g)
    await a.save.syncNow()
    const file = g.drive('A').files[0]
    g.mutate('A', file, f => {
      corrupt(f.content.game)
      if (rehash) {
        f.content.header.gameHash = digest(f.content.game)
        f.description = JSON.stringify(f.content.header)
        f.name = 'orca-pokemon-v1-' + digest(f.content.header)
      }
    })
    const b = await connect(device(g), g)
    await b.save.syncNow()
    assert.equal((await b.save.status()).status, 'error')
    assert.equal(await b.save.load(), null)
    assert.ok(!b.host.secret.has(signing))
    assert.equal(g.drive('A').files.length, 1)
  })
})

test('account switching requires an explicit choice even for empty Drive; restoring archives the displaced local save', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g)
  await a.save.write(game(1))
  await a.save.syncNow()
  await a.save.disconnect()
  await connect(a, g, 'B')
  await a.save.syncNow()
  let status = await a.save.status()
  assert.equal(status.status, 'conflict')
  assert.equal(status.conflict.heads.length, 0)
  assert.equal(g.drive('B').files.length, 0)
  await a.save.resolveConflict({choice:'local',token:status.conflict.token})
  assert.equal(g.drive('B').files.length, 1)
  await a.save.write(game(8))
  await a.save.syncNow()
  await connect(a, g, 'A')
  await a.save.syncNow()
  status = await a.save.status()
  const {token,heads} = status.conflict
  assert.deepEqual(await a.save.resolveConflict({token,choice:'cloud',head:heads[0].id}), game(1))
  assert.deepEqual(await a.save.load(), game(1))
  assert.ok([...a.host.data].filter(([k]) => k.startsWith('pokemon.archive.')).some(([, v]) => JSON.parse(v).data.game.counters.tools === 8))
  assert.equal(g.drive('A').files.length, 1)
})

test('disconnecting before the first upload still protects the original account; an untouched seed can change accounts', async () => {
  const g = fakeGoogle(), a = device(g)
  await a.save.write(game(4))
  await connect(a,g)
  await a.save.disconnect()
  await connect(a,g,'B')
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'conflict')
  assert.equal(g.drive('B').files.length, 0)
  const b = device(g)
  await b.save.seed(game(0))
  await connect(b,g)
  await b.save.disconnect()
  await connect(b,g,'B')
  await b.save.syncNow()
  assert.equal((await b.save.status()).status, 'pending')
  assert.equal(g.drive('B').files.length, 0)
})

test('an uncertain upload acknowledgement is reconciled on retry without another cloud create', async () => {
  const g = fakeGoogle()
  let interrupt = true
  const a = await connect(device(g, memory(), async (url, init) => {
    const response = await g.fetch(url, init)
    if (interrupt && url.includes('/upload/')) { interrupt = false; throw Error('ambiguous reply') }
    return response
  }), g)
  await a.save.write(game(21))
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'error')
  assert.equal(g.drive('A').files.length, 1)
  await a.save.syncNow()
  assert.equal((await a.save.status()).status, 'synced')
  assert.equal(g.drive('A').files.length, 1)
})

test('expired change token rebuilds a complete paginated metadata index before cross-device restore', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g)
  await a.save.write(game(2))
  await a.save.syncNow()
  await a.save.write(game(3))
  await a.save.syncNow()
  let invalidate = false, secondPage = 0
  const b = await connect(device(g, memory(), async (url, init) => {
    const parsed = new URL(url)
    if (invalidate && parsed.pathname.endsWith('/changes')) {
      invalidate = false
      return Response.json({}, { status: 410 })
    }
    const response = await g.fetch(url, init)
    if (!parsed.pathname.endsWith('/files')) return response
    const page = await response.json()
    if (parsed.searchParams.get('pageToken') === 'unit-second') {
      secondPage++
      return Response.json({files:page.files.slice(1)})
    }
    return Response.json({files:page.files.slice(0,1),nextPageToken:'unit-second'})
  }), g)
  assert.deepEqual(await b.save.syncNow(), game(3))
  await a.save.write(game(4))
  await a.save.syncNow()
  invalidate = true
  assert.deepEqual(await b.save.syncNow(), game(4))
  assert.equal(secondPage, 2)
})

test('divergent offline histories require confirmation; stale resolution is rejected and cloud restore archives the signed local progress', async () => {
  const g = fakeGoogle(), a = await connect(device(g), g), b = await connect(device(g), g)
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
  assert.equal(g.drive('A').files.length, 2)
  assert.deepEqual(await a.save.load(), game(3))
})

test('racing clean devices retain two independent roots, explicit merge preserves both parents and restores other PCs', async () => {
  const g = fakeGoogle(), gateA = gate(), gateB = gate()
  const paused = barrier => async (u,i) => { if (u.includes('/upload/')) await barrier.hold(); return g.fetch(u,i) }
  const a = await connect(device(g, memory(), paused(gateA)), g), b = await connect(device(g, memory(), paused(gateB)), g)
  await a.save.write(game(10))
  await b.save.write(game(20))
  const race = Promise.all([a.save.syncNow(), b.save.syncNow()])
  await Promise.all([gateA.wait,gateB.wait])
  gateA.release(); gateB.release()
  await race
  assert.equal(g.drive('A').files.length, 2)
  await a.save.syncNow()
  const conflict = (await a.save.status()).conflict
  assert.equal(conflict.heads.length, 2)
  const chosen = conflict.heads.find(h => h.label.includes('20회'))
  assert.deepEqual(await a.save.resolveConflict({choice:'cloud',head:chosen.id,token:conflict.token}), game(20))
  assert.equal(g.drive('A').files.length, 3)
  assert.deepEqual(g.drive('A').files.at(-1).content.header.parents, conflict.heads.map(h => h.id).sort())
  assert.equal(await b.save.syncNow(), null)
  assert.equal((await b.save.status()).status, 'synced')
})

test('play can write during an upload; the next sync uses the uploaded revision as parent without losing the newer play', async () => {
  const g = fakeGoogle(), pause = gate()
  const a = await connect(device(g, memory(), async (u,i) => {
    if (u.includes('/upload/')) await pause.hold()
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
  assert.deepEqual(g.drive('A').files.map(f => f.content.game.counters.tools), [1,2])
  assert.equal(g.drive('A').files.at(-1).content.header.parents.length, 1)
})

test('play can write while a remote restore is downloading; it is retained and divergence is surfaced', async () => {
  const g = fakeGoogle(), pause = gate(), a = await connect(device(g), g)
  await a.save.write(game(5))
  await a.save.syncNow()
  const b = await connect(device(g, memory(), async (u,i) => {
    if (u.includes('alt=media')) await pause.hold()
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
  assert.equal(g.drive('A').files.length, 1)
})

test('dispose cancels in-flight Drive traffic without stopping local persistence', async () => {
  const g = fakeGoogle(), pause = gate()
  const a = await connect(device(g, memory(), async (u,i) => {
    if (u.includes('startPageToken')) {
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
  assert.equal(g.drive('A').files.length, 0)
  assert.deepEqual(await a.save.load(), game(3))
})
