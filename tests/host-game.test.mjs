import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as defer } from 'node:timers/promises'
import { createGame, nextLevelExp, SHOP_PRICES, transition, walletView } from '../src/engine/index.ts'
import { addPokemon, MAX_LEVEL } from '../src/engine/progression.ts'
import { gameSession } from '../src/host/game.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { playerAction, spriteQuery } from '../src/host/requests.ts'
import { device, fakeGoogle } from './save-fixtures.mjs'

const catalog = await readCatalog(), now = Date.now(), random = () => 0.99
const initial = createGame(now)
const started = transition(initial, {type:'starter', speciesId:4}, catalog, now, random)
const tool = {type:'tool', name:'Read'}

test('public state omits unknown nested metadata and private session bookkeeping', () => {
  const game = structuredClone(started)
  const marker = '진행 화면에 포함되지 않는 자료'
  for (const object of [game, game.box[game.buddy], game.counters, game.items, game.daily, game.eggs[0], game.lastResult]) {
    object.accountMetadata = marker
  }
  game.tokenBaseline[marker] = 10
  const view = snapshot(game,catalog,{status:'local',message:'로컬',lastSyncedAt:null})
  assert.ok(!JSON.stringify(view).includes(marker))
})

test('opening the shop after local midnight shows a fresh daily allowance and keeps the balance', () => {
  const today = new Date(2026, 3, 7, 23, 59).getTime(), tomorrow = new Date(2026, 3, 8).getTime()
  const spendable = {...started, wallet:{balance:35, purchaseSeq:4, dayTokens:105000, date:'2026-04-07'}}
  const sync = {status:'local', message:'로컬', lastSyncedAt:null}
  const before = snapshot(spendable, catalog, sync, 1, today).shop
  assert.equal(before.earnedToday, 100)
  assert.deepEqual(snapshot(spendable, catalog, sync, 1, tomorrow).shop,
    {...before, balance:35, purchaseSeq:4, earnedToday:0})
})

test('party and boxed members expose the engine EXP threshold, including the level cap', () => {
  const game = structuredClone(started)
  for (const level of [MAX_LEVEL - 1, MAX_LEVEL]) addPokemon(game, 25, level, now)
  game.party = [game.buddy]
  const model = snapshot(game, catalog, {status:'local', message:'로컬', lastSyncedAt:null})
  for (const member of Object.values(model.state.box)) {
    assert.equal(member.nextLevelExp, member.level < MAX_LEVEL ? nextLevelExp(member.level, member.speciesId) : null)
    assert.equal(member.exp, game.box[member.uid].exp)
  }
})

test('the 51 ring positions for each ball advertise the exact probability of the subsequent throw', () => {
  const encountered = transition(started,tool,catalog,now,() => 0)
  for (const ball of Object.keys(SHOP_PRICES)) encountered.items[ball] = 1
  const model = snapshot(encountered,catalog,{status:'local',message:'로컬',lastSyncedAt:null})
  assert.equal(model.capture.masterBall, 1)
  assert.deepEqual(model.captureByTiming.masterBall, Array(51).fill(1))
  for (const ball of Object.keys(SHOP_PRICES)) for (let i=0; i<=50; i++) {
    const timing = 1 + i/100
    const outcome = transition(encountered,{type:'throw',encounterId:encountered.encounter.id,ball,timing},catalog,now,random)
    assert.equal(model.captureByTiming[ball][i], outcome.lastResult.chance)
  }
})

test('only player commands and bounded numeric sprite IDs cross the frame bridge', () => {
  const candy = {type:'candy', uid:'p-1', expectedCount:2}
  assert.deepEqual(playerAction(candy), candy)
  const buy = {type:'buy', ball:'masterBall', expectedPurchaseSeq:0}
  assert.deepEqual(playerAction(buy), buy)
  const replace = {type:'battle.act',id:'battle-1',seq:2,action:{type:'replace',slot:2}}
  assert.deepEqual(playerAction(replace),replace)
  for (const action of [{type:'replace'}, {...replace.action,enabled:true},
    ...[-1,3,1.5,'1'].map(slot => ({type:'replace',slot}))]) {
    assert.throws(() => playerAction({...replace,action}),{code:'invalid_params'})
  }
  for (const payload of [null, {type:'tool', name:'Edit'}, {type:'workspace', id:'x'}, {type:'tokens',sessions:[]},
    {type:'tick'}, {type:'done',outcome:'success'}, {type:'throw',encounterId:'x',ball:'ball',timing:Infinity},
    {type:'party',uids:['x','x']}, {type:'starter',speciesId:4,items:{}}, {type:'buddy',uid:'__proto__'},
    {type:'candy', uid:'p-1'}, {...candy, uid:'constructor'}, {...candy, expGain:500}, {...candy, familyId:4},
    {...candy, value:1}, ...[-1, 1.5, '2', Infinity, 2**53].map(expectedCount => ({...candy, expectedCount})),
    {type:'buy', ball:'ball'}, {...buy, ball:'constructor'}, {...buy, price:0}, {...buy, quantity:2},
    {...buy, balance:50000}, {...buy, items:{}}, {type:'wallet', balance:50000},
    ...[-1, 0.5, '0', Infinity, 2**53].map(expectedPurchaseSeq => ({...buy, expectedPurchaseSeq}))]) {
    assert.throws(() => playerAction(payload), {code:'invalid_params'})
  }
  for (const speciesId of ['1', '../1', 0, 1026, 1.5]) assert.throws(() => spriteQuery({speciesId}))
  assert.equal(spriteQuery({speciesId:1}), 1)
})

for (const conflict of ['identical purchase', 'different purchase', 'lost response after rebase']) {
  test('a signed purchase conflict charges exactly once: ' + conflict, async t => {
    const { save } = device(fakeGoogle())
    t.after(() => save.dispose())
    await save.seed(initial)
    const tokens = total => ({type:'tokens', sessions:[{id:'activity', total}]})
    const baseline = transition(started, tokens(0), catalog, now, random)
    const funded = transition(baseline, tokens(100000), catalog, now, random)
    await save.write(funded, initial)
    assert.deepEqual(walletView(funded, now), {balance:100, purchaseSeq:0, earnedToday:100})

    const intent = {type:'buy', ball:'ball', expectedPurchaseSeq:0}
    const purchasedBall = conflict === 'different purchase' ? 'greatBall' : 'ball'
    let attempts = 0
    const session = gameSession({
      load: save.load, seed: save.seed,
      async write(next, previous) {
        attempts++
        if (attempts === 1) {
          const competing = conflict === 'lost response after rebase' ? tool : {...intent, ball:purchasedBall}
          await save.write(transition(previous, competing, catalog, now, random), previous)
        }
        await save.write(next, previous) // The signed save compares against the actual durable game.
        throw Error('응답 유실')
      },
    }, catalog, () => {}, () => now, random)
    const response = await session.action(intent)
    const persisted = await save.load()
    assert.equal(response.lastResult.kind, 'invalid')
    assert.deepEqual({...response, lastResult:persisted.lastResult}, persisted)
    assert.deepEqual(walletView(persisted, now), {balance:100 - SHOP_PRICES[purchasedBall], purchaseSeq:1, earnedToday:100})
    assert.deepEqual(persisted.items, {...funded.items, [purchasedBall]:funded.items[purchasedBall] + 1})
    assert.equal(persisted.counters.tools, conflict === 'lost response after rebase' ? 1 : 0)

    const retry = await session.action(intent)
    assert.equal(retry.lastResult.kind, 'invalid')
    assert.equal(attempts, conflict === 'lost response after rebase' ? 2 : 1)
    assert.deepEqual(await session.get(), persisted)
    assert.deepEqual(await save.load(), persisted)
  })
}

test('a candy request racing an identical cloud spend reports the stale balance and grants no extra EXP', async () => {
  let record = structuredClone(started)
  record.candies = {4:2}
  const uid = record.buddy, event = {type:'candy', uid, expectedCount:2}
  let attempts = 0
  const save = {
    load: async () => structuredClone(record),
    seed: async () => assert.fail(),
    write: async () => {
      assert.equal(++attempts, 1)
      record = transition(record, event, catalog, now, random)
      throw Error('기준 변경')
    },
  }
  const session = gameSession(save,catalog,() => {},() => now,random)
  const stale = await session.action(event)
  assert.equal(stale.lastResult.kind, 'invalid')
  assert.equal(stale.candies[4], 1)
  assert.equal(stale.box[uid].exp, 22)
  assert.deepEqual(await session.get(), record)
  assert.equal(record.lastResult.kind, 'candy')
})

test('only a committed local evolution gets a presentation, and restore clears it even for the same member', async () => {
  let record = structuredClone(started)
  const uid = record.buddy
  Object.assign(record.box[uid], {level:15, exp:nextLevelExp(15, record.box[uid].speciesId)-1})
  record.candies = {4:1}
  const save = { load:async () => record, write:async next => { record = next } }
  const session = gameSession(save,catalog,() => {},() => now,random)
  await session.get()
  assert.equal(session.evolution,null)
  const candy = {type:'candy',uid,expectedCount:1}
  await session.action(candy)
  const cue = session.evolution
  assert.ok(cue.id)
  assert.deepEqual(cue.changes,[{uid,from:4,to:5}])
  await session.action(candy)
  await session.get()
  assert.deepEqual(session.evolution,cue)
  assert.equal(Object.hasOwn(record,'evolution'),false)

  const remote = structuredClone(record)
  remote.box[uid].level = 36
  record = transition(remote,{type:'evolve',uid,to:6},catalog,now,random)
  assert.equal(record.lastResult.kind,'evolved')
  await session.reload()
  assert.equal((await session.get()).box[uid].speciesId,6)
  assert.equal(session.evolution,null)
  const cold = gameSession(save,catalog,() => {},() => now,random)
  await cold.get()
  assert.equal(cold.evolution,null)
})

test('host events, starter and local writes run in order, and stale actions do not turn a seed into a backup', async () => {
  let record = null, writes = 0, inFlight = 0
  const commit = async (next, previous) => {
    assert.equal(++inFlight, 1)
    await defer()
    assert.deepEqual(record, previous)
    record = structuredClone(next)
    writes++; inFlight--
  }
  const save = { load: async () => record, seed: s => commit(s,null), write: commit }
  const session = gameSession(save, catalog, s => assert.deepEqual(s, record), () => now, random)
  await Promise.all([session.get(), session.action(tool, true), session.action({type:'starter',speciesId:25}), session.get()])
  assert.equal(writes, 1)
  await session.action({type:'starter',speciesId:4})
  await Promise.all(Array.from({length:20}, () => session.action(tool, true)))
  await session.action({type:'starter',speciesId:4})
  await session.get()
  assert.equal(writes, 22)
  assert.equal(record.counters.tools, 20)
})

test('write failure publishes no new state and an unreadable save is never overwritten', async () => {
  let record = structuredClone(started), failRead = false, writes = 0
  const save = {
    load: async () => { if (failRead) throw Error('서명 오류'); return record },
    seed: async () => assert.fail('unexpected seed'),
    write: async () => { writes++; throw Error('저장 실패') },
  }
  const published = []
  const session = gameSession(save, catalog, s => published.push(s), () => now, random)
  await assert.rejects(session.action(tool), /저장 실패/)
  assert.equal(writes, 1)
  assert.deepEqual(published, [record])
  assert.equal((await session.get()).counters.tools, 0)
  failRead = true
  const restart = gameSession(save, catalog, () => assert.fail('unexpected publish'))
  await assert.rejects(restart.get(), /서명 오류/)
  assert.equal(writes, 1)
})

test('a restore racing a player event rebases the event and never reinstalls an older returned snapshot', async () => {
  let record = structuredClone(started), remoteCommitted = false
  const restored = transition(started,{type:'done', id:'job',outcome:'success'},catalog,now,random)
  const save = {
    load: async () => structuredClone(record),
    seed: async () => assert.fail(),
    write: async (next, previous) => {
      if (!remoteCommitted) { record = restored; remoteCommitted = true }
      if (JSON.stringify(record) !== JSON.stringify(previous)) throw Error('기준 변경')
      record = structuredClone(next)
    },
  }
  const session = gameSession(save,catalog,() => {},() => now,random)
  await session.get()
  await Promise.all([session.action(tool,true), session.reload()])
  const final = await session.get()
  assert.deepEqual(final, record)
  assert.equal(final.counters.tools, 1)
  assert.equal(final.counters.successes, 1)
})
