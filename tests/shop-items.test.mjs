import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame, diagnoseGame, evolutionOptions, statsFor, transition } from '../src/engine/index.ts'
import { addPokemon, MAX_LEVEL } from '../src/engine/progression.ts'
import { beginChallenge, gymIds } from '../src/engine/battle/index.ts'
import { gameSession } from '../src/host/game.ts'
import { snapshot } from '../src/host/catalog.ts'
import { playerAction } from '../src/host/requests.ts'
import { fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const now = new Date(2026, 10, 27, 12).getTime()
const step = (state, event) => transition(state, event, dex, now, () => .5)
const prices = {rareCandy:500, silverCap:5000, goldCap:30000}
const buy = (product, expectedPurchaseSeq) => playerAction({type:'buy', product, expectedPurchaseSeq})
const use = (uid, item, stat) => ({type:'item.use', item, uid, expectedCount:1, ...(stat !== undefined && {stat})})
const view = state => snapshot(state, dex, {status:'local',message:'로컬',lastSyncedAt:null}, 1, now)
function start(balance = 35500) {
  const state = step(createGame(now), {type:'starter', speciesId:1})
  state.wallet = {balance, purchaseSeq:0, date:state.daily.date, dayTokens:0}
  return state
}

test('each shop item costs its listed price and shares the ball and seasonal purchase sequence', () => {
  let state = start()
  for (const [item, price] of Object.entries(prices)) {
    const event = buy(item, state.wallet.purchaseSeq)
    const broke = step({...state,wallet:{...state.wallet,balance:price-1}}, event)
    assert.equal(broke.lastResult.kind, 'invalid')
    assert.equal(broke.wallet.balance, price-1)
    assert.deepEqual(broke.consumables, state.consumables)
    assert.equal(broke.wallet.purchaseSeq, event.expectedPurchaseSeq)
    const full = step({...state,consumables:{[item]:Number.MAX_SAFE_INTEGER}}, event)
    assert.equal(full.lastResult.kind, 'invalid')
    assert.deepEqual(full.wallet, state.wallet)
    const purchased = step(state, event)
    assert.equal(purchased.lastResult.kind,'buy')
    assert.equal(purchased.consumables[item], 1)
    assert.deepEqual(purchased.wallet, {...state.wallet,balance:state.wallet.balance-price,purchaseSeq:event.expectedPurchaseSeq+1})
    const stale = step(purchased, event)
    assert.equal(stale.lastResult.kind, 'invalid')
    assert.deepEqual(stale.wallet, purchased.wallet)
    assert.deepEqual(stale.consumables, purchased.consumables)
    assert.deepEqual(purchased.items, state.items)
    state = purchased
  }
  assert.equal(state.wallet.balance, 0)
  assert.equal(diagnoseGame(state), null)
})

test('rare candy levels a traded boxed member once, resets EXP and follows automatic or branched evolution', () => {
  const state = start()
  const { uid } = addPokemon(state, 4, 15, now)
  state.party = [state.buddy]
  Object.assign(state.box[uid], {exp:250, origin:{trainer:'이슬',tradedAt:now}})
  state.consumables = {rareCandy:2}
  state.candies = {4:2}
  state.research.tasks[0] = {id:state.daily.date+'/useCandy',kind:'useCandy',target:1,params:{},progress:0,claimed:false}
  const intent = {...use(uid, 'rareCandy'), expectedCount:2}
  const next = step(state, intent)
  assert.deepEqual([next.box[uid].level, next.box[uid].exp, next.box[uid].speciesId], [16,0,5])
  assert.equal(next.consumables.rareCandy, 1)
  assert.deepEqual(next.candies, state.candies)
  assert.equal(next.research.tasks[0].progress, 0)
  assert.deepEqual(next.box[uid].origin, state.box[uid].origin)
  assert.ok(next.journal.some(e => e.kind==='evolved' && e.speciesId===5))
  const replay = step(next, intent)
  assert.equal(replay.lastResult.kind, 'invalid')
  assert.deepEqual(replay.box[uid], next.box[uid])
  const eevee = addPokemon(state, 133, 19, now)
  eevee.friendship = 80
  const branch = step(state, {...intent,uid:eevee.uid})
  assert.equal(branch.box[eevee.uid].speciesId,133)
  assert.ok(evolutionOptions(branch,eevee.uid,dex).length > 1)
  state.box[uid].level = MAX_LEVEL
  state.box[uid].exp = 0
  const capped = step(state, intent)
  assert.equal(capped.lastResult.kind, 'invalid')
  assert.deepEqual(capped.consumables, state.consumables)
})

test('competing purchases and queued uses only charge and apply once', async () => {
  let record=start(35000), competing=true
  const order=buy('silverCap',0)
  const save={
    load:async()=>structuredClone(record),
    write:async next=>{
      if (competing) {
        competing=false
        record=step(record,order)
        throw Error('구매 순번 변경')
      }
      record=structuredClone(next)
    },
  }
  const session=gameSession(save,dex,()=>{},()=>now,()=>.5)
  const stale=await session.action(order)
  assert.equal(stale.lastResult.kind,'invalid')
  assert.deepEqual(record.consumables,{silverCap:1})
  assert.equal(record.wallet.balance,30000)
  const intent=use(record.buddy,'silverCap',2)
  const results=await Promise.all([session.action(intent),session.action(intent)])
  assert.deepEqual(results.map(result=>result.lastResult.kind),['item.use','invalid'])
  assert.deepEqual(record.consumables,{silverCap:0})
  assert.deepEqual(record.box[record.buddy].ivs,[16,16,31,16,16,16])
})

test('caps update only selected IVs, appraisal and actual stats, and reject no-effect uses', () => {
  let state = start()
  const uid = state.buddy
  state.box[uid].level = 50
  state.box[uid].ivs = [1,2,3,4,5,6]
  state.consumables = {silverCap:2, goldCap:2}
  state = step(state, {...use(uid,'silverCap',1),expectedCount:2})
  assert.deepEqual(state.box[uid].ivs, [1,31,3,4,5,6])
  const silver = step(state, use(uid,'silverCap',1))
  assert.equal(silver.lastResult.kind, 'invalid')
  assert.equal(silver.consumables.silverCap, 1)
  const gold = step(state, {...use(uid,'goldCap'),expectedCount:2})
  assert.deepEqual(gold.box[uid].ivs, Array(6).fill(31))
  const member = view(gold).state.box[uid]
  assert.deepEqual(member.stats, statsFor(dex[0],50,Array(6).fill(31)))
  assert.deepEqual(member.ivRating, {stars:3,percent:100})
  const repeat = step(gold, use(uid,'goldCap'))
  assert.equal(repeat.lastResult.kind, 'invalid')
  assert.equal(repeat.consumables.goldCap, 1)
})

test('encrypted members, trainees, eggs and missing members cannot consume any of the three items', () => {
  const state = start()
  const uid = addPokemon(state, 7, 12, now).uid
  state.consumables = {rareCandy:1,silverCap:1,goldCap:1}
  const training = step(state, {type:'isekai.send',uid})
  assert.equal(training.isekai.runs[0].uid,uid)
  const encrypted = structuredClone(state)
  encrypted.box[uid].encrypted = {takenAt:now}
  for (const [basis,target] of [[encrypted,uid],[training,uid],[state,state.eggs[0].id],[state,'p-999'],[state,'__proto__']]) {
    for (const item of Object.keys(prices)) {
      const next = step(basis, use(target,item,item==='silverCap' ? 0 : undefined))
      assert.equal(next.lastResult.kind,'invalid')
      assert.deepEqual(next.consumables,basis.consumables)
      assert.deepEqual(next.box,basis.box)
    }
  }
})

test('malformed item uses and saved inventory are rejected at the IPC and reducer boundaries', () => {
  const state=start(), uid=state.buddy
  state.consumables={rareCandy:1,silverCap:1,goldCap:1}
  for (const event of [use(uid,'unknown'),use(uid,'goldCap',0),use(uid,'rareCandy',2),
    ...[undefined,-1,6,1.2,'0',null].map(stat=>use(uid,'silverCap',stat)),
    ...[0,-1,1.1,'1'].map(expectedCount=>({...use(uid,'rareCandy'),expectedCount}))]) {
    assert.throws(()=>playerAction(event), {code:'invalid_params'})
    const next=step(state,event)
    assert.equal(next.lastResult.kind,'invalid')
    assert.deepEqual(next.consumables,state.consumables)
    assert.deepEqual(next.box,state.box)
  }
  assert.throws(()=>playerAction({...use(uid,'goldCap'),price:0}), {code:'invalid_params'})
  assert.throws(()=>playerAction({...buy('goldCap',0),quantity:3}), {code:'invalid_params'})
  for (const consumables of [null, [], {none:0}, {goldCap:-1}, {silverCap:1.5}, {rareCandy:'1'}, {goldCap:2**53}])
    assert.equal(diagnoseGame({...state,consumables}), 'game.consumables')
})

test('an old signed save loads with zero stock and keeps purchased items across restart', async () => {
  const {save} = legacyDevice(fakeGoogle())
  const original = await save.load()
  assert.ok(!Object.hasOwn(original, 'consumables'))
  assert.deepEqual(view(original).shop.consumables.map(p=>p.count),[0,0,0])
  const date = original.daily.date
  await save.write({...original,wallet:{balance:500,purchaseSeq:0,date,dayTokens:0}},original)
  const session = () => gameSession(save,dex,()=>{},()=>now,()=>.5)
  await session().action(buy('rareCandy',0))
  assert.equal((await session().get()).consumables.rareCandy, 1)
})

test('a bottle cap recalculates an active battler while retaining damage taken', () => {
  const state=start()
  state.consumables={goldCap:1}
  for (const id of [4,7]) addPokemon(state,id,30,now)
  state.box[state.buddy].level=30
  const battle=beginChallenge(state,gymIds[0],dex,now,15)
  battle.battle.phase='turn'
  const fighter=battle.battle.ally.members[0]
  fighter.hp-=4
  assert.equal(diagnoseGame(battle),null)
  const result=step(battle,use(state.buddy,'goldCap'))
  const after=result.battle.ally.members[0]
  assert.deepEqual(after.stats,statsFor(dex[0],30,Array(6).fill(31)))
  assert.equal(after.maxHp-after.hp,4)
  assert.equal(diagnoseGame(result),null)

  // A suspended pre-stat battle used an absolute HP pool. Capping HP still
  // keeps that pool while later level-ups apply only the earned HP difference.
  delete fighter.ivs
  delete fighter.stats
  delete fighter.category
  fighter.multiplier=1
  fighter.maxHp=30+2*fighter.level
  fighter.hp=fighter.maxHp-4
  battle.consumables={silverCap:2}
  const first=step(battle,{...use(state.buddy,'silverCap',1),expectedCount:2})
  const second=step(first,use(state.buddy,'silverCap',0))
  assert.equal(second.battle.ally.members[0].hp,fighter.hp)
  assert.equal(second.battle.ally.members[0].maxHp,fighter.maxHp)
  assert.equal(diagnoseGame(second),null)
})
