import test from 'node:test'
import assert from 'node:assert/strict'
import catalog from '../data/pokedex.json' with {type:'json'}
import { autoCatchPlan, defaultAutoCatch, throwCount } from '../src/engine/auto-catch.ts'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { ENCOUNTER_MS } from '../src/engine/odds.ts'
import { activeEvent } from '../src/engine/season.ts'
import { gameSession } from '../src/host/game.ts'
import { playerAction } from '../src/host/requests.ts'

const now = new Date(2026,11,24,12).getTime()
const enabled = { ...defaultAutoCatch, enabled:true }
function wild() {
  const player = transition(createGame(now), {type:'starter',speciesId:4}, catalog, now, () => .3)
  const game = transition(player, {type:'tool',name:'read'}, catalog, now, () => 0)
  game.encounter = { ...game.encounter, speciesId:4, shiny:false, level:1, captureRate:45, expiresAt:now+ENCOUNTER_MS }
  game.items = {ball:5, greatBall:2, ultraBall:2, quickBall:0, masterBall:4}
  return game
}
function autoEvent(state) {
  return { type:'throw', source:'auto', encounterId:state.encounter.id,
    expectedThrows:throwCount(state), ball:autoCatchPlan(state,catalog,now).ball, timing:1 }
}

test('auto policy reserves Master Balls, spends Quick Balls only on opening, and prioritizes every rare category', () => {
  const game = wild()
  const choose = () => autoCatchPlan(game,catalog,now).ball
  game.settings = {autoCatch:{...enabled}}
  assert.equal(choose(),'ball')
  game.items.ball=0
  assert.equal(choose(),'greatBall')
  game.items.ball=5
  for (const patch of [{level:6},{shiny:true},{speciesId:activeEvent(now).featured[0]},{speciesId:7}]) {
    const previous=game.encounter
    game.encounter={...previous,...patch}
    if (patch.speciesId) game.dex[patch.speciesId]=patch.speciesId===7?'seen':'caught'
    assert.equal(choose(),'ultraBall', JSON.stringify(patch))
    const caught=transition(game,autoEvent(game),catalog,now,()=>0)
    assert.equal(caught.items.ultraBall,game.items.ultraBall-1)
    assert.ok(caught.journal.some(entry=>entry.kind==='caught' && entry.speciesId===game.encounter.speciesId))
    game.encounter=previous
  }
  game.encounter.shiny=true
  game.settings.autoCatch.preferRare=false
  assert.equal(choose(),'ball')
  game.items.quickBall=2
  assert.equal(choose(),'quickBall')
  game.encounter.hasThrown=true
  assert.equal(choose(),'ball')
  Object.assign(game.items,{ball:0,greatBall:0,ultraBall:0})
  assert.equal(autoCatchPlan(game,catalog,now).status,'empty')
  game.encounter.hasThrown=false
  game.items.quickBall=0
  assert.equal(autoCatchPlan(game,catalog,now).status,'empty')
})

test('special encounters hold even a queued throw and expire without spending a ball', () => {
  const game=wild()
  game.settings={autoCatch:{...enabled}}
  game.encounter.shiny=true
  const queued=autoEvent(game)
  game.encounter.speciesId=150
  for (const preferRare of [true,false]) {
    game.settings.autoCatch.preferRare=preferRare
    assert.deepEqual(autoCatchPlan(game,catalog,now),{status:'held'})
    const held=transition(game,queued,catalog,now,()=>0)
    assert.equal(throwCount(held),0)
    assert.deepEqual(held.items,game.items)
  }
  const expired=transition(game,{type:'tick'},catalog,game.encounter.expiresAt,()=>0)
  assert.equal(expired.encounter,null)
  assert.equal(expired.lastResult.kind,'expired')
  assert.deepEqual(expired.items,game.items)
  game.items={ball:0,greatBall:0,ultraBall:0,quickBall:0,masterBall:1}
  assert.equal(autoCatchPlan(game,catalog,now).status,'held')
  assert.equal(autoCatchPlan(game,catalog,game.encounter.expiresAt).status,'empty')
})

test('legacy saves, bounded settings and host-only throws', () => {
  const game=wild()
  delete game.encounter.hasThrown
  assert.ok(validateGame(game))
  assert.equal(autoCatchPlan(game,catalog,now).status,'off')
  for (const value of [0,6,1.5,'5']) {
    const settings={...enabled,maxThrows:value}
    assert.equal(validateGame({...game,settings:{autoCatch:settings}}),false)
    assert.throws(()=>playerAction({type:'catch.settings',settings}))
  }
  const settings={ weather:{mode:'game'}, autoCatch:enabled }
  assert.ok(validateGame({...game,settings}))
  const legacy=wild()
  legacy.items={ball:0,greatBall:0}
  assert.equal(autoCatchPlan({...legacy,settings},catalog,now).status,'empty')
  legacy.encounter.level=6
  assert.equal(autoCatchPlan({...legacy,settings},catalog,now).ball,'quickBall')
  const roll=autoEvent({...game,settings})
  assert.throws(()=>playerAction(roll))
  for (const override of [{timing:1.5},{ball:'masterBall'},{expectedThrows:4}]) {
    const rejected=transition({...game,settings},{...roll,...override},catalog,now,()=>0)
    assert.deepEqual(rejected.items,game.items)
  }
})

test('common openings use the first stocked standard ball and keep Quick and Master Balls in reserve', () => {
  const game = wild()
  for (const preferRare of [true, false]) {
    game.settings = {autoCatch:{...enabled, preferRare}}
    game.items = {ball:1, greatBall:1, ultraBall:1, quickBall:1, masterBall:1}
    for (const ball of ['ball', 'greatBall', 'ultraBall']) {
      assert.equal(autoCatchPlan(game,catalog,now).ball, ball)
      game.items[ball] = 0
    }
    assert.equal(autoCatchPlan(game,catalog,now).status, 'empty')
    assert.equal(autoCatchPlan({...game, encounter:null},catalog,now).status, 'waiting')
  }
})

test('rare openings can use Quick Balls and prefer the cheaper equal chance when rare priority is on', () => {
  const game = wild()
  game.encounter.shiny = true
  game.items.quickBall = 1
  game.settings = {autoCatch:{...enabled}}
  const choose = () => autoCatchPlan(game,catalog,now).ball
  assert.equal(choose(), 'quickBall')
  game.encounter.captureRate = 255 // Great, Ultra and Quick all reach 95%.
  assert.equal(choose(), 'greatBall')
  game.items.greatBall = 0
  assert.equal(choose(), 'ultraBall')
  game.settings.autoCatch.preferRare = false
  assert.equal(choose(), 'quickBall')
  game.encounter.hasThrown = true
  assert.equal(choose(), 'ball')
})

test('manual and automatic throws share one attempt even when a miss keeps the encounter live', async () => {
  for (const manualFirst of [true,false]) {
    const game=wild()
    game.settings={autoCatch:enabled}
    const session=gameSession({load:async()=>game,write:async()=>{}},catalog,()=>{},()=>now,()=>.999)
    const roll=autoEvent(game)
    const manual={...roll,source:undefined,ball:'greatBall',timing:1.25}
    const auto=()=>session.autoThrow(roll,()=>true)
    const hand=()=>session.action(manual)
    await Promise.all(manualFirst?[hand(),auto()]:[auto(),hand()])
    const state=await session.get()
    assert.equal(throwCount(state),1)
    assert.equal(state.encounter.manual,true)
    assert.deepEqual([state.items.ball,state.items.greatBall],manualFirst?[5,1]:[4,2])
    assert.equal(session.lastThrow.source,manualFirst?'panel':'auto')
    assert.equal(autoCatchPlan(state,catalog,now).status,'manual')
  }
})

test('expired, capped and cancelled automatic attempts spend no stock', async () => {
  const game=wild()
  game.settings={autoCatch:enabled}
  const session=gameSession({load:async()=>game,write:async()=>{}},catalog,()=>{},()=>now,()=>.999)
  const roll=autoEvent(game)
  assert.deepEqual((await session.autoThrow(roll,()=>false)).items,game.items)
  let state=game
  for (let i=0;i<5;i++) state=await session.autoThrow(autoEvent(state),()=>true)
  assert.equal(autoCatchPlan(state,catalog,now).status,'limit')
  assert.equal(throwCount(await session.autoThrow({...roll,expectedThrows:5,ball:'greatBall'},()=>true)),5)
  const expired=transition(game,roll,catalog,game.encounter.expiresAt,()=>0)
  assert.equal(expired.encounter,null)
  assert.deepEqual(expired.items,game.items)
})

test('an automatic catch records the same collection, journal and weekly progress as the neutral manual roll', () => {
  const game=wild()
  game.encounter.level=6
  game.settings={autoCatch:enabled}
  for (const ball of ['ball','greatBall','ultraBall','quickBall']) {
    game.items={ball:0,greatBall:0,ultraBall:0,quickBall:0,masterBall:2,[ball]:1}
    const event=autoEvent(game)
    const automatic=transition(game,event,catalog,now,()=>0)
    const manual=transition(game,{type:'throw',encounterId:event.encounterId,ball,timing:1},catalog,now,()=>0)
    assert.deepEqual(automatic,manual)
    const added=Object.values(automatic.box).filter(member=>!Object.hasOwn(game.box,member.uid))
    assert.deepEqual(added.map(member=>member.ball),[ball])
    assert.ok(validateGame(automatic))
    assert.ok(automatic.journal.some(entry=>entry.kind==='caught' && entry.speciesId===game.encounter.speciesId))
    assert.equal(automatic.weekly.catches,1)
    assert.equal(autoCatchPlan(automatic,catalog,now).status,'empty')
  }
})
