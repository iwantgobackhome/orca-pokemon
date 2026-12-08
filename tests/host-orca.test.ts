import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { mockHost, mountWorker } from 'orca/testing'
import * as main from '../src/worker.ts'
import { advance, captureChance, COIN_RULES, createGame, floorPath, nextLevelExp, replay, SHOP_PRICES, transition } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { consumableCatalog } from '../src/engine/shop.ts'
import { readCatalog } from '../src/host/catalog.ts'
import { playerAction } from '../src/host/requests.ts'
import { fakeFirestore } from './firestore-fixture.mjs'
import { connect, device, fakeGoogle, legacyDevice } from './save-fixtures.mjs'
import { assertCaught } from './capture-assertions.mjs'
import { projection, spriteKey } from '../desk/bridge/view.mjs'
import { defaultAutoCatch } from '../src/engine/auto-catch.ts'
import { incidentTime, replayGame } from './session-fixture.mjs'

test('mounted training bridge validates inputs and streams real live and archived frames in bounded pages', async t => {
  const now=Date.now(), catalog=await readCatalog(), pc=device(fakeGoogle())
  t.after(()=>pc.save.dispose())
  let state=transition(createGame(now),{type:'starter',speciesId:7},catalog,now,()=>.4)
  const uid=addPokemon(state,6,45,now).uid, pending=addPokemon(state,150,50,now).uid
  state=transition(state,{type:'isekai.send',uid},catalog,now,()=>0)
  state=transition(state,{type:'done',id:'first-floor-find',outcome:'success'},catalog,now,()=>.4)
  advance(state,uid,54,now)
  state.box[pending].pendingMegaClears=1
  state.isekai!.pendingChoice={uid:pending,options:['x','y']}
  await pc.save.seed(state)
  const host=mockHost({storage:Object.fromEntries(pc.host.data),secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[],truncated:false}}})
  const worker=await mountWorker(main,{host})
  t.after(()=>worker.deactivate())
  const read=(method:string,input?:unknown)=>worker.request(method,input)
  const action=(event:unknown)=>read('game.action',event)
  const snapshot=await read('game.get')
  const [{id}]=snapshot.state.training.runs
  assert.equal(snapshot.state.box[pending].trainingRestriction,'메가스톤 선택 대기')
  assert.equal(snapshot.state.box[uid].trainingStoneReward,'choice')
  assert.equal(snapshot.state.box[state.buddy!].trainingStoneReward,'mega')
  assert.equal(snapshot.state.box[uid].trainingRestriction,'수련 중')
  assert.equal(snapshot.state.box[state.buddy!].trainingRestriction,'현재 동행')
  assert.equal(snapshot.state.training.runs[0].inputs,undefined)
  for (const [method,input] of [
    ['isekai.live',{uid,id,from:-1}],['isekai.replay',{uid,id,from:0,floors:[]}],
    ['isekai.footprints',{uid:'__proto__'}],['isekai.destination',{uid,seed:5}],['isekai.image',{kind:'guide',id:5}],
    ['isekai.image',{kind:'atlas',id:25,part:0}],['isekai.image',{kind:'atlas',id:6,part:22}],
    ['game.action',{type:'isekai.send',uid,mapId:'constructor'}],['game.action',{type:'isekai.choose',uid,stone:'w'}],
    ['game.action',{type:'isekai.send',uid,trainingStoneReward:'mega'}],
    ['game.action',{type:'isekai.guideSeen',id:'unknown'}],['game.action',{type:'isekai.recall',uid,expectedRun:'bad'}],
  ] as const) await assert.rejects(read(method,input),/요청 값/)
  assert.deepEqual(playerAction({type:'isekai.send',uid,mapId:'volcano'}),{type:'isekai.send',uid})
  assert.equal((await action({type:'isekai.choose',uid:pending,stone:'mega'})).state.lastResult.kind,'invalid')
  assert.equal((await action({type:'isekai.send',uid:pending})).state.lastResult.kind,'invalid')
  const wrong=await action({type:'isekai.recall',uid,expectedRun:'f'.repeat(24)})
  assert.equal(wrong.state.lastResult.kind,'invalid')
  assert.equal(wrong.state.training.runs.length,1)
  const first=await read('isekai.live',{uid,id,from:0}), deep=await read('isekai.live',{uid,id,from:54})
  assert.equal(first.frames.length,16)
  const opened=await read('isekai.live',{uid,id})
  assert.deepEqual(opened.frames,deep.frames)
  assert.ok(opened.recentMoments.some(m=>m.kind==='enter' && m.turn===0))
  assert.ok(opened.recentMoments.some(m=>m.kind==='treasure' && m.turn===0))
  assert.ok(opened.recentMoments.some(m=>m.kind==='battle'))
  assert.ok(opened.recentMoments.length<=30)
  assert.ok(Buffer.byteLength(JSON.stringify(opened))<64*1024)
  assert.equal(deep.recentMoments,undefined)
  const mapId=state.isekai!.runs[0].mapId
  assert.equal(first.floors[0].path,'~/'+mapId)
  const floor=deep.frames[0].floor
  assert.ok(floor>1)
  assert.equal(deep.floors[0].path,floorPath(mapId,state.isekai!.runs[0].seed,floor))
  assert.equal(deep.floors[0].path.split('/').length,floor+1)
  assert.equal((await read('isekai.destination',{uid,id})).id,mapId)
  const atlas=await read('isekai.image',{kind:'atlas',id:6,part:0})
  assert.ok(atlas.data.length<=49152)
  assert.ok(Buffer.from(atlas.data,'base64').toString('ascii',8,12)==='WEBP')
  const recalled=await action({type:'isekai.recall',uid,expectedRun:id})
  assert.equal(recalled.state.training.runs.length,0)
  assert.equal(await read('isekai.live',{uid,id,from:54}),null)
  const [footprint]=await read('isekai.footprints',{uid})
  assert.equal(footprint.outcome,'recall')
  assert.equal(footprint.inputs,undefined)
  const expected=transition(state,{type:'isekai.recall',uid},catalog,now,()=>0)
  const restored=[]
  for (let from=0;from<=54;from+=16) {
    const page=await read('isekai.replay',{uid,id:footprint.id,from})
    assert.ok(Buffer.byteLength(JSON.stringify(page))<64*1024)
    if (!from) assert.ok(page.summary.battles>0)
    restored.push(...page.frames)
  }
  assert.deepEqual(restored,replay(expected.box[uid].footprints![0]))
  assert.equal((await action({type:'isekai.choose',uid:pending,stone:'y'})).state.training.keyStone,true)
  assert.deepEqual((await action({type:'isekai.guideSeen',id:'first-stone'})).state.training.guideSeen,['first-stone'])
  const guided = (await action({type:'guide.seen',id:'party'})).state
  assert.deepEqual(guided.guides.seen,['party'])
  assert.deepEqual(guided.training.guideSeen,['first-stone'])
  assert.deepEqual((await read('game.get')).state.guides,guided.guides)
  const page = await read('isekai.image',{kind:'feature-guide',id:'party',page:3})
  assert.equal(Buffer.from(page.data,'base64').toString('ascii',8,12),'WEBP')
  await assert.rejects(action({type:'guide.seen',id:'unknown'}),/요청 값/)
})

test('worker replays incident-time auto and USB throws alongside battle, weather, and usage polls', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'], now:incidentTime})
  let roll = 0
  t.mock.method(Math, 'random', () => roll)
  t.mock.method(globalThis, 'fetch', async () => Response.json({current:{weather_code:61, wind_speed_10m:5}}))
  const pc = device(fakeGoogle()), catalog = await readCatalog(), initial = await replayGame(catalog)
  if (process.env.POKEMON_REPLAY_BACKUP) t.diagnostic('Replayed backup with ' + Object.keys(initial.box).length + ' boxed Pokémon')
  t.after(() => pc.save.dispose())
  await pc.save.seed(initial)
  const usage = {agent:'codex', hostId:'test', sessionId:'replay', totalTokens:0, title:'', workspaceId:null,
    branch:null, createdAt:null, updatedAt:incidentTime, messageCount:1, running:true}
  const host = mockHost({storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[usage], truncated:false}, 'workspace.list':{workspaces:[], truncated:false}}})
  let usb: (method: string, input?: unknown) => Promise<any>
  const worker = await mountWorker({deactivate:main.deactivate, default:orca => main.activateWorker(orca, async () => ({
    startLink(options) {
      usb = options.request
      return {stop:async () => {}, status:async () => ({connected:true, protocol:3, firmwareVersion:'0.6.0'})}
    },
  }))}, {host})
  t.after(() => worker.deactivate())
  const read = () => worker.request('game.get')
  const action = (event: unknown) => worker.request('game.action', event)
  const start = await action({type:'battle.start', opponentId:'gym-spout'})
  assert.equal(start.battle.phase, 'intro')
  await worker.hooks.fire('agent.tool.after', {agent:'codex', tool:'read', workspaceId:null, input:{}})
  const wild = (await usb!('desk.snapshot')).wild
  assert.ok(wild)
  roll = .999
  t.mock.timers.tick(2750)
  await t.waitFor(async () => assert.equal((await read()).lastThrow?.source, 'auto'))
  const before = await read()
  assert.equal(before.lastThrow.result, 'missed')
  roll = 0
  const [caught, turn, weather] = await Promise.all([
    usb!('game.action', {type:'throw', encounterId:wild.id, expectedThrows:1, ball:'ball', timing:1}),
    action({type:'battle.act', id:before.battle.id, seq:before.battle.seq, action:{type:'guard'}}),
    worker.request('weather.set', {mode:'real', city:{name:'서울', lat:37.57, lon:126.98}}),
  ])
  assert.equal(caught.lastThrow.source, 'desk')
  assert.equal(caught.lastThrow.result, 'caught')
  assert.ok(turn.battleEvents.length)
  assert.equal(weather.state.environment.weather, 'rain')
  assert.equal((await usb!('desk.snapshot')).battle.turn.seq, turn.battle.seq)
  host.respond('agent.listSessions', {sessions:[{...usage, totalTokens:100000}], truncated:false})
  t.mock.timers.tick(60000)
  await t.waitFor(async () => assert.ok((await read()).state.daily.rawExp > before.state.daily.rawExp))
  assert.deepEqual(worker.logs, [])
})

test('worker logs the failing field and preserves a signed save after a repeated invalid timer throw', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'], now:incidentTime})
  t.mock.method(Math, 'random', () => 0)
  const pc = device(fakeGoogle()), catalog = await readCatalog()
  t.after(() => pc.save.dispose())
  const player = transition(createGame(incidentTime), {type:'starter', speciesId:4}, catalog, incidentTime, () => .5)
  const wild = transition(player, {type:'tool', name:'read'}, catalog, incidentTime, () => 0)
  wild.settings = {autoCatch:{...defaultAutoCatch, enabled:true}}
  wild.nextId = Number.MAX_SAFE_INTEGER // A catch would issue an unrepresentable successor.
  await pc.save.seed(wild)
  const host = mockHost({storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[], truncated:false}}})
  const worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const signed = host.data().storage['pokemon.save.v1']
  t.mock.timers.tick(2750)
  await t.waitFor(() => assert.ok(worker.logs.some(line => line.includes('자동 포획') && line.includes('(game.nextId)'))))
  t.mock.timers.tick(10_000)
  await worker.request('game.get')
  assert.equal(worker.logs.filter(line => line.includes('(game.nextId)')).length, 1)
  assert.equal(host.data().storage['pokemon.save.v1'], signed)
})

test('worker holds a special encounter through its timers and accepts manual throws', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'], now:incidentTime})
  t.mock.method(Math,'random',()=>.999)
  const pc=device(fakeGoogle()), catalog=await readCatalog()
  t.after(()=>pc.save.dispose())
  const player=transition(createGame(incidentTime),{type:'starter',speciesId:4},catalog,incidentTime,()=>.5)
  const game=transition(player,{type:'tool',name:'read'},catalog,incidentTime,()=>0)
  const wild=game.encounter!
  Object.assign(wild,{speciesId:150,captureRate:3,level:70})
  game.dex[150]='seen'
  game.settings={autoCatch:{...defaultAutoCatch,enabled:true}}
  game.items={ball:2,greatBall:1,ultraBall:1,quickBall:1,masterBall:1}
  await pc.save.seed(game)
  const host=mockHost({storage:Object.fromEntries(pc.host.data),secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[],truncated:false}}})
  const worker=await mountWorker(main,{host})
  t.after(()=>worker.deactivate())
  const read=()=>worker.request('game.get')
  t.mock.timers.tick(10000)
  const held=await read()
  assert.equal(held.state.autoCatchStatus,'held')
  assert.equal(held.state.encounter.throws,0)
  assert.deepEqual(held.state.items,game.items)
  assert.equal(held.lastThrow,null)
  const hand=(ball:string, expectedThrows:number)=>worker.request('game.action',
    {type:'throw',encounterId:wild.id,ball,expectedThrows,timing:1.5})
  const missed=await hand('ball',0)
  assert.equal(missed.state.autoCatchStatus,'manual')
  assert.equal(missed.lastThrow.timing,1.5)
  assert.equal(missed.state.items.ball,1)
  t.mock.timers.tick(10000)
  assert.deepEqual((await read()).state.items,missed.state.items)
  const caught=await hand('masterBall',1)
  assert.equal(caught.lastThrow.source,'panel')
  assert.equal(caught.lastThrow.result,'caught')
  assert.equal(caught.state.items.masterBall,0)
  assert.equal(caught.state.autoCatchStatus,'waiting')
})

test('worker throws without panel reads, pauses at empty stock, resumes after purchase and restores its limit on restart', async t => {
  const now = new Date(2026, 10, 28, 12).getTime(), catalog = await readCatalog()
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'], now})
  const pc = device(fakeGoogle()), initial = createGame(now)
  t.after(() => pc.save.dispose())
  const game = transition(initial, {type:'starter',speciesId:4}, catalog, now, () => .2)
  game.settings = {autoCatch:{...defaultAutoCatch,enabled:true,maxThrows:2}}
  game.items = {ball:1,greatBall:0,quickBall:0,masterBall:2}
  game.wallet = {date:'2026-11-28',balance:1000,dayTokens:0,purchaseSeq:0}
  await pc.save.seed(initial)
  await pc.save.write(game,initial)
  let random = 0
  t.mock.method(Math,'random',()=>random)
  const host = mockHost({storage:Object.fromEntries(pc.host.data),secrets:Object.fromEntries(pc.host.secret),
    results:{'workspace.list':{workspaces:[],truncated:false},'agent.listSessions':{sessions:[],truncated:false}}})
  let worker = await mountWorker(main,{host})
  t.after(() => worker.deactivate())
  const durable = () => JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game
  await worker.hooks.fire('agent.tool.after',{agent:'codex',tool:'read',workspaceId:null,input:{}})
  const wild = durable().encounter
  assert.ok(wild)
  random=.999
  t.mock.timers.tick(2749)
  assert.equal(durable().items.ball,1)
  t.mock.timers.tick(1)
  await t.waitFor(()=>assert.equal(durable().items.ball,0))
  assert.equal(durable().lastResult.timing,1)
  const read=()=>worker.request('game.get')
  assert.equal((await read()).state.autoCatchStatus,'empty')
  const desk = projection()(await worker.request('desk.snapshot'))
  assert.deepEqual({wild:desk.lastThrow.wild,result:desk.lastThrow.result,ball:desk.lastThrow.ball},
    {wild:wild.id,result:'missed',ball:0})
  t.mock.timers.tick(10000)
  assert.equal(durable().encounter.throws,1)
  assert.equal(durable().settings.autoCatch.enabled,true)
  await worker.request('game.action',{type:'buy',ball:'greatBall',expectedPurchaseSeq:0})
  await worker.request('game.action',{type:'buy',ball:'greatBall',expectedPurchaseSeq:1})
  assert.equal((await read()).state.autoCatchStatus,'ready')
  await worker.deactivate()
  t.mock.timers.tick(4000)
  assert.equal(durable().encounter.throws,1)
  worker=await mountWorker(main,{host})
  t.mock.timers.tick(4000)
  await t.waitFor(()=>assert.equal(durable().encounter.throws,2))
  assert.equal(durable().items.masterBall,2)
  assert.equal((await read()).state.autoCatchStatus,'limit')
  t.mock.timers.tick(8000)
  assert.equal(durable().encounter.throws,2)
})

test('solo auto-battle hands turns between live panels and the worker, expires abandoned panels and finishes once', async t => {
  const now = incidentTime, catalog = await readCatalog()
  t.mock.timers.enable({ apis:['Date','setTimeout','setInterval'], now })
  t.mock.method(Math, 'random', () => .9)
  const pc = device(fakeGoogle())
  t.after(() => pc.save.dispose())
  const party = transition(createGame(now), {type:'starter',speciesId:4}, catalog, now, () => .9)
  party.box[party.buddy!].level = 60
  for (const id of [6,38]) addPokemon(party, id, 60, now)
  await pc.save.seed(party)
  const host = mockHost({storage:Object.fromEntries(pc.host.data),secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[],truncated:false}}})
  let worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const read = async () => (await worker.request('game.get')).battle
  const tick = async (ms: number) => { t.mock.timers.tick(ms); return read() }
  const act = (input: unknown) => worker.request('game.action', input)
  const presence = (panel: string, visible: boolean) => worker.request('battle.panelPresence', {panel,visible})
  let b = (await act({type:'battle.start',opponentId:'gym-spout'})).battle
  const move = (action: unknown) => ({type:'battle.act',id:b.id,seq:b.seq,action})
  assert.equal(b.phase,'intro')
  assert.equal((await tick(6000)).seq,b.seq)
  for (const bad of [null,{panel:'A'},{panel:'A',visible:1},{panel:'A',visible:true,seq:0}])
    await assert.rejects(worker.request('battle.panelPresence',bad), /요청 값/)

  await presence('A',true)
  b = (await act(move({type:'setAuto',enabled:true}))).battle
  for (let i=0; i<4; i++) {
    assert.equal((await tick(2000)).seq,b.seq)
    await presence('A',true)
  }
  const panelTurn = await act(move({type:'auto'}))
  assert.ok(panelTurn.battleEvents.length)
  b = panelTurn.battle
  await presence('B',true)
  await presence('A',false)
  assert.equal((await tick(2000)).seq,b.seq)
  await presence('B',false)
  assert.equal((await tick(899)).seq,b.seq)
  const stale = move({type:'auto'})
  const background = await tick(1)
  assert.equal(background.seq,b.seq+1)
  const replay = await act(stale)
  assert.deepEqual(replay.battle,background)
  assert.deepEqual(replay.battleEvents,[])
  b = background

  // A timer that has already entered the session queue still yields to a returning panel.
  t.mock.timers.tick(900)
  await presence('B',true)
  assert.equal((await read()).seq,b.seq)
  // This time the frame vanishes without releasing its lease.
  assert.equal((await tick(4999)).seq,b.seq)
  await tick(1)
  const afterUnmount = await tick(900)
  assert.equal(afterUnmount.seq,b.seq+1)
  b = afterUnmount
  b = (await act(move({type:'setAuto',enabled:false}))).battle
  assert.equal((await tick(9000)).seq,b.seq)
  b = (await act(move({type:'setAuto',enabled:true}))).battle
  await worker.deactivate()
  const saved = () => JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game
  t.mock.timers.tick(9000)
  assert.equal(saved().battle.seq,b.seq)
  worker = await mountWorker(main, {host})
  for (let i=0; i<80 && b.phase==='turn'; i++) {
    const next = await tick(900)
    assert.equal(next.seq,b.seq+1)
    b = next
  }
  assert.equal(b.phase,'won')
  assert.ok(b.reward.coins>0)
  const settled = saved()
  await presence('new-panel',true)
  assert.deepEqual(await read(),b)
  await presence('new-panel',false)
  assert.deepEqual(await tick(9000),b)
  assert.deepEqual(saved().wallet,settled.wallet)
})

test('a saved auto-battle advances from intro to defeat without a single panel request', async t => {
  const now = incidentTime, catalog = await readCatalog()
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now})
  const pc = device(fakeGoogle())
  t.after(() => pc.save.dispose())
  const party = transition(createGame(now), {type:'starter',speciesId:4}, catalog, now, () => .5)
  party.box[party.buddy!].level = 1
  for (const id of [13,265]) addPokemon(party,id,1,now)
  const started = transition(party,{type:'battle.start',opponentId:'gym-spout',seed:23},catalog,now,()=>.5)
  const battle = started.battle!
  const game = transition(started,{type:'battle.act',id:battle.id,seq:battle.seq,action:{type:'setAuto',enabled:true}},catalog,now,()=>.5)
  await pc.save.seed(game)
  const host = mockHost({storage:Object.fromEntries(pc.host.data),secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[],truncated:false}}})
  const worker = await mountWorker(main,{host})
  t.after(() => worker.deactivate())
  const durable = () => JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game.battle
  assert.equal(durable().phase,'intro')
  for (let i=0; i<30 && ['intro','turn'].includes(durable().phase); i++) {
    const seq = durable().seq
    t.mock.timers.tick(900)
    await t.waitFor(() => assert.equal(durable().seq,seq+1))
  }
  const result = durable()
  assert.equal(result.phase,'lost')
  const writes = host.callsOf('storage.set').length
  t.mock.timers.tick(9000)
  assert.equal((await worker.request('game.get')).battle.seq,result.seq)
  assert.equal(host.callsOf('storage.set').length,writes)
})

test('mounted battle actions serialize against coding updates and deliver both results through the live desk projection', async t => {
  const now = new Date(2026, 11, 24, 12).getTime(), catalog = await readCatalog()
  t.mock.timers.enable({apis:['Date','setInterval'], now})
  t.mock.method(Math, 'random', () => .9)
  const pc = device(fakeGoogle()), initial = createGame(now)
  t.after(() => pc.save.dispose())
  const party = transition(initial, {type:'starter',speciesId:4}, catalog, now, () => .9)
  party.box[party.buddy!].level = 60
  addPokemon(party, 6, 60, now)
  addPokemon(party, 38, 60, now)
  for (const id of [10,13,265]) addPokemon(party,id,1,now)
  await pc.save.seed(initial)
  await pc.save.write(party, initial)
  const usage = {agent:'codex', hostId:'pc', sessionId:'battle-session', totalTokens:40000, title:'배틀 테스트',
    workspaceId:null, branch:null, createdAt:null, updatedAt:now, messageCount:2, running:true}
  const host = mockHost({storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[usage], truncated:false}, 'workspace.list':{workspaces:[], truncated:false}}})
  const worker = await mountWorker(main, { host })
  t.after(() => worker.deactivate())
  const action = (input: unknown) => worker.request('game.action', input)
  const project = projection(), read = async () => project(await worker.request('desk.snapshot'))
  await t.waitFor(() => assert.ok(Object.values(JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game.tokenBaseline).includes(40000)))
  assert.deepEqual((await read()).season, {season:'winter',eventId:'christmas'})
  assert.equal((await read()).battle, null)
  const start = {type:'battle.start',opponentId:'gym-spout'}
  for (const bad of [{...start,seed:1},{...start,uids:[]},{...start,uids:[...party.party.slice(0,2),party.buddy]},
    {type:'battle.act',id:'battle-1',seq:-1,action:{type:'guard'}},{type:'battle.act',id:'battle-1',seq:'0',action:{type:'auto'}},
    {type:'battle.act',id:'battle-1',seq:0,action:{type:'setAuto',enabled:1}},
    {type:'battle.act',id:'battle-1',seq:0,action:{type:'switch',slot:3}},
    {type:'battle.act',id:'battle-1',seq:0,action:{type:'guard',damage:999}},{type:'battle.dismiss',id:'battle-1',seq:0}])
    await assert.rejects(action(bad), /요청 값/)
  for (const opponentId of ['missing','gym-port']) assert.equal((await action({...start,opponentId})).battle,null)
  assert.equal((await action({...start,uids:[...party.party.slice(0,2),'absent']})).battle,null)
  let b = (await action(start)).battle
  assert.equal(b.phase,'intro')
  assert.equal(b.gauge,0)
  assert.equal((await read()).battle.ally.art,spriteKey(b.ally,7))
  const move = (type: string) => ({type:'battle.act',id:b.id,seq:b.seq,action:{type}})
  const stale = move('guard')
  await worker.hooks.fire('agent.tool.after', {agent:'codex',tool:'Read',workspaceId:null,input:{}})
  host.respond('agent.listSessions',{sessions:[{...usage,totalTokens:50000}],truncated:false})
  t.mock.timers.tick(60000)
  await t.waitFor(async () => assert.equal((await read()).battle.gauge,3))
  b = (await action(stale)).battle
  assert.equal(b.gauge,3)
  assert.equal(b.phase,'intro')
  assert.equal((await action({...move('guard'),id:'another'})).battle.seq,b.seq)
  assert.equal((await action({...move('guard'),action:{type:'attack',moveType:'water'}})).battle.seq,b.seq)
  assert.equal((await action({type:'battle.dismiss',id:b.id})).battle.seq,b.seq)
  const [first,replay] = await Promise.all([action(move('guard')),action(move('guard'))])
  assert.equal(first.battle.seq,b.seq+1)
  assert.equal(first.battle.guardsLeft,b.guardsLeft-1)
  assert.deepEqual(first.battle,replay.battle)
  b = first.battle
  const shown = (await read()).battle
  assert.equal(shown.phase,'turn')
  assert.equal(shown.turn.seq,b.seq)
  assert.ok(shown.turn.events.some(e=>e.kind==='guard' && e.side==='ally'))
  assert.deepEqual(shown.turn.events.map(e=>e.line),first.battleEvents.map(e=>e.line))
  assert.deepEqual((await read()).battle.turn,shown.turn)
  assert.deepEqual(replay.battleEvents,[])
  assert.ok(!('turn' in JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game.battle))
  for (let i=0; i<80 && b.phase==='turn'; i++) b=(await action(move('auto'))).battle
  assert.equal(b.phase,'won')
  assert.ok(b.reward.totalExp>0 && b.log.length>3)
  const paid = (await action({...move('auto'),seq:b.seq-1})).battle
  assert.deepEqual(paid,b)
  assert.equal((await action({type:'battle.dismiss',id:b.id})).battle,null)
  // Start a second match before the bridge has polled the first result.
  const next=(await action({...start,opponentId:'gym-port',uids:party.party.slice(3)})).battle
  const won=(await read()).battle
  assert.deepEqual([won.id,won.phase,won.foeRemaining],[b.id,'won',0])
  assert.equal(won.turn.seq,b.seq)
  assert.ok(won.turn.events.some(e=>e.kind==='won'))
  assert.equal((await read()).battle.id,next.id)
  b=next
  for (let i=0; i<100 && ['intro','turn'].includes(b.phase); i++) b=(await action(move(b.guardsLeft ? 'guard' : 'auto'))).battle
  assert.equal(b.phase,'lost')
  const lost=(await read()).battle
  assert.equal(lost.allyRemaining,0)
  assert.ok(lost.turn.events.some(e=>e.kind==='lost'))
  await action({type:'battle.dismiss',id:b.id})
  assert.equal((await worker.request('desk.snapshot',{latest:true})).battle,null)
  assert.equal((await read()).battle,null)
})

test('mounted weather handlers persist opt-in settings, keep offline readings, and discard a reply after opting out', async t => {
  const start = Date.now()
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: start })
  const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  const city = { name: '서울', lat: 37.5, lon: 127 }
  const pending = Promise.withResolvers<Response>(), reached = Promise.withResolvers<void>()
  let forecasts = 0, offline = false
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.hostname === 'geocoding-api.open-meteo.com') {
      if (offline) throw Error('private provider details')
      return Response.json({ results: [{ name: city.name, latitude: city.lat, longitude: city.lon, country: '대한민국' }] })
    }
    assert.equal(url.hostname, 'api.open-meteo.com')
    forecasts++
    if (offline) throw Error('private provider details')
    if (forecasts === 3) { reached.resolve(); return pending.promise }
    return Response.json({ current: { weather_code: 75, wind_speed_10m: 10 } })
  })
  let worker = await mountWorker(main, { host })
  t.after(async () => { pending.resolve(Response.json({})); await worker.deactivate() })
  const set = (input: unknown) => worker.request('weather.set', input)
  await worker.request('game.action', { type: 'starter', speciesId: 1 })
  assert.deepEqual((await worker.request('game.get')).state.settings.weather, { mode: 'game' })
  await assert.rejects(worker.request('weather.search', { query: '서울', host: 'private' }), /요청 값/)
  await assert.rejects(set({ mode: 'real', city: { ...city, lat: '37.5' } }), /요청 값/)
  assert.deepEqual(await worker.request('weather.search', { query: '서울' }), { results: [{ ...city, country: '대한민국' }] })
  assert.equal(forecasts, 0)
  const enabled = await set({ mode: 'real', city })
  assert.equal(enabled.state.environment.weatherSource, 'real')
  assert.equal(enabled.state.environment.weather, 'snow')
  await worker.deactivate()
  worker = await mountWorker(main, { host })
  assert.deepEqual((await worker.request('game.get')).state.settings.weather, { mode: 'real', city })
  offline = true
  assert.deepEqual(await worker.request('weather.search', { query: '서울' }), { results: [] })
  t.mock.timers.tick(3_600_000)
  await t.waitFor(() => assert.equal(forecasts, 2))
  const retained = await worker.request('game.get')
  assert.equal(retained.state.environment.weatherSource, 'real')
  assert.equal(retained.state.environment.weather, 'snow')
  assert.equal(forecasts, 2)
  t.mock.timers.setTime(start + 3 * 3_600_000 + 1)
  assert.equal((await worker.request('game.get')).state.environment.weatherSource, 'game')
  offline = false
  const updating = set({ mode: 'real' })
  await reached.promise
  const disabled = await set({ mode: 'game' })
  assert.equal(disabled.state.environment.weatherSource, 'game')
  pending.resolve(Response.json({ current: { weather_code: 63, wind_speed_10m: 5 } }))
  assert.equal((await updating).state.settings.weather.mode, 'game')
  assert.equal((await set({ mode: 'real' })).state.environment.weatherSource, 'game')
  assert.equal(forecasts, 3)
})

test('dex.page keeps numeric lookups and odds available while name searches follow discovery', async t => {
  t.mock.method(Math, 'random', () => 0)
  const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  const worker = await mountWorker(main, { host })
  t.after(() => worker.deactivate())
  const page = (query: string) => worker.request('dex.page', { query })
  const queries = ['이상해씨', '이상해', 'Bulbasaur', ' BULBA ']
  for (const query of queries) assert.equal((await page(query)).total, 0)
  assert.equal((await page('')).total, 1025)
  for (const query of ['1', '#0001']) {
    const {total, rows} = await page(query)
    assert.equal(total, 1)
    assert.deepEqual([rows[0].id, rows[0].name, rows[0].en, rows[0].seen], [1, '이상해씨', 'Bulbasaur', null])
  }
  const catalog = await readCatalog()
  const grass = catalog.filter(row => row.types.includes('grass') && row.generation === 1)
  const filtered = await worker.request('dex.page', { type: 'grass', generation: 1, offset: 1, limit: 3 })
  assert.equal(filtered.total, grass.length)
  assert.deepEqual(filtered.rows.map(row => row.id), grass.slice(1, 4).map(row => row.id))
  assert.ok(filtered.rows.every(row => row.seen === null && row.shiny === null))
  assert.ok(filtered.rows.every(row => !('evolution' in row)))
  const detail = await worker.request('dex.detail', {id:2})
  assert.deepEqual(detail.row, (await page('2')).rows[0])
  assert.equal(detail.evolution.speciesId, 1)
  assert.equal(detail.evolution.branches[0].target.name, null)
  await assert.rejects(worker.request('dex.detail', {id:0}), /요청 값/)

  const started = await worker.request('game.action', {type:'starter', speciesId:7})
  assert.deepEqual(started.state.shinyDex, {seen:0, caught:0})
  assert.equal(started.state.box[started.state.buddy].shiny, false)
  assert.deepEqual(await worker.request('dex.sprite', {id:7, shiny:true}), {url:null})
  for (const input of [{id:1, shiny:'true'}, {id:1, shiny:null}, {id:1, shiny:1}, {id:1, speciesId:1}, {id:1, path:'x'}]) {
    await assert.rejects(worker.request('dex.sprite', input), /요청 값/)
  }
  assert.equal((await page('Squirtle')).rows[0].seen, 'caught')
  const wildForms = (await page('#0774')).rows[0]
  assert.equal(wildForms.seen, null)
  assert.ok(wildForms.encounterChance > 0)
  assert.equal(wildForms.encounterChance, wildForms.eligibleEncounterChance)
  assert.equal(wildForms.masterBallChance, 1)
  for (const form of wildForms.forms) {
    assert.equal(form.ballChance, captureChance(form.captureRate, 'ball', 1))
    assert.equal(form.greatBallChance, captureChance(form.captureRate, 'greatBall', 1))
    assert.equal(form.masterBallChance, 1)
  }
  await worker.hooks.fire('agent.tool.after', {agent:'claude', workspaceId:null, tool:'Read', input:{}})
  const encounter = await worker.request('game.get')
  assert.equal(encounter.encounterSpecies.name, '이상해씨')
  assert.deepEqual(encounter.state.shinyDex, {seen:1, caught:0})
  assert.equal(encounter.state.encounter.shiny, true)
  assert.equal(encounter.state.lastResult.shiny, true)
  for (const query of queries) {
    const {rows} = await page(query)
    assert.deepEqual(rows.map(row => [row.id, row.seen, row.shiny, row.encounterChance]), [[1, 'seen', 'seen', 0]])
  }
  const caught = await worker.request('game.action', {type:'throw', encounterId:encounter.state.encounter.id, ball:'ball', timing:1})
  assert.equal(caught.state.encounter, null)
  assert.equal(caught.state.lastResult.shiny, true)
  assert.deepEqual(caught.state.shinyDex, {seen:1, caught:1})
  const uid = caught.state.party.at(-1)
  assert.equal(caught.state.box[uid].shiny, true)
  const boxed = await worker.request('game.action', {type:'party', uids:[caught.state.buddy]})
  assert.equal(boxed.state.box[uid].shiny, true)
  const registered = (await page('Bulba')).rows[0]
  assert.deepEqual([registered.seen, registered.shiny], ['caught', 'caught'])
  assert.equal((await page('이상해풀')).total, 0)
  assert.equal((await page('Ivysaur')).total, 0)
})

const emptyConsumables = Object.entries(consumableCatalog).map(([id, item]) =>
  ({id, ...item, count:0, ...(id === 'silverCap' && {remainingToday:1})}))

test('Orca 1.4.274 worker API accepts Claude and Codex tool reports and answers the real panel contract', async t => {
  const host = mockHost({results:{'agent.listSessions': {sessions:[], truncated:false}}})
  const worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const first = await worker.request('game.get')
  assert.equal(first.state.buddy, null)
  assert.deepEqual(await worker.request('buddy.sprite', {speciesId:1}), {url:null})
  assert.deepEqual(await worker.request('buddy.battle', {speciesId:1}), {url:null})
  assert.deepEqual(first.candyByMember, {})
  assert.deepEqual(first.shop, { balance:0, purchaseSeq:0, earnedToday:0, prices:SHOP_PRICES, rules:COIN_RULES, consumables:emptyConsumables })
  assert.equal(first.state.items.masterBall, 0)
  assert.equal(first.sync.status, 'local')
  const starter = await worker.request('game.action', {type:'starter',speciesId:1})
  assert.equal(starter.buddySpecies.name, '이상해씨')
  assert.match((await worker.request('buddy.sprite', {speciesId:1})).url, /^data:image\/webp;base64,UklGR/)
  assert.deepEqual(await worker.request('buddy.sprite', {speciesId:7}), {url:null})
  await assert.rejects(worker.request('buddy.sprite', {speciesId:'1'}))
  const battle = await worker.request('buddy.battle', {speciesId:1})
  const offline = await readFile(new URL('../sprites/battle/1.webp', import.meta.url))
  assert.ok(battle.url === 'data:image/webp;base64,' + offline.toString('base64'))
  assert.deepEqual(await worker.request('buddy.battle', {speciesId:7}), {url:null})
  for (const input of [{speciesId:'1'}, {speciesId:0}, {speciesId:1026}, {speciesId:1, path:'custom'}])
    await assert.rejects(worker.request('buddy.battle', input))
  assert.deepEqual(starter.candyByMember[starter.state.buddy], {familyId:1, count:0, expGain:22})
  await worker.hooks.fire('agent.tool.after',{agent:'claude',workspaceId:null,tool:'Read',input:{file_path:'개인-파일'}})
  await worker.hooks.fire('agent.tool.after',{agent:'codex',workspaceId:null,tool:'exec_command',input:{cmd:'개인-명령'},callId:'call-test'})
  const done = {workspaceId:null,paneKey:'pane-test',state:'done',receivedAt:10,mainAgent:{state:'done',outcome:'success',stateStartedAt:9}} as const
  await Promise.all([worker.emit('agent.status.changed',done),worker.emit('agent.status.changed',done)])
  await worker.emit('workspace.created',{workspaceId:'개인-경로',kind:'worktree',path:'test',branch:'test'})
  const result = await worker.request('game.get')
  assert.equal(result.state.counters.tools, 2)
  assert.equal(result.state.counters.successes, 1)
  assert.equal(result.state.eggs.length, 2)
  assert.equal(result.state.items.ball, 6)
  assert.doesNotMatch(JSON.stringify(result), /개인-|pane-test|tokenBaseline|rewardedDone|visitedWorkspaces|signing|refreshToken/)
  for (const input of [{type:'tool',name:'Bash'}, {type:'done',id:'x',outcome:'success'}, {type:'tick'}]) {
    await assert.rejects(worker.request('game.action',input), /요청 값/)
  }
  const exact = await worker.request('dex.page',{query:'774',limit:1})
  assert.equal(exact.total,1)
  const minior = exact.rows[0]
  assert.equal(minior.id,774)
  assert.equal(minior.forms[1].ballChance,captureChance(255,'ball',1))
  assert.equal(minior.ballChance,(captureChance(30,'ball',1)+captureChance(255,'ball',1))/2)
  assert.ok(minior.eligibleEncounterChance > 0)
  const png = await worker.request('dex.sprite',{speciesId:774})
  assert.match(png.url,/^data:image\/png;base64,iVBOR/)
  assert.deepEqual(await worker.request('dex.sprite', {id:774, shiny:false}), png)
  await assert.rejects(worker.request('dex.sprite',{speciesId:'../774'}))
  await delay(125)
  assert.ok(worker.posts.some(post => post.event === 'game.changed'))
  assert.deepEqual(worker.refusals,[])
})

for (const outcome of ['caught', 'fled', 'expired'] as const) {
  test(`mounted worker restores the buddy status bar after an encounter ends (${outcome})`, async t => {
    const random = t.mock.method(Math, 'random', () => 0)
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2025, 0, 1) })
    const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
    const worker = await mountWorker(main, { host })
    t.after(() => worker.deactivate())
    const latestBar = () => host.callsOf('statusBar.update').at(-1)
    const buddyBar = { id: 'buddy', icon: 'star', tone: 'neutral', text: '꼬부기 레벨 5' }
    const encounterBar = { id: 'buddy', icon: 'zap', tone: 'warning', text: '야생 발견! · 이상해씨' }

    await worker.request('game.action', { type: 'starter', speciesId: 7 })
    assert.partialDeepStrictEqual(latestBar(), buddyBar)
    await worker.hooks.fire('agent.tool.after', { agent: 'claude', tool: 'Read', workspaceId: null, input: {} })
    assert.partialDeepStrictEqual(latestBar(), encounterBar)
    const { state: before } = await worker.request('game.get')
    const { encounter } = before

    if (outcome === 'expired') {
      t.mock.timers.tick(encounter.expiresAt - Date.now())
      // Observe the timer's update before a panel read can itself expire the encounter.
      await t.waitFor(() => assert.partialDeepStrictEqual(latestBar(), buddyBar))
    } else {
      if (outcome === 'fled') random.mock.mockImplementationOnce(() => 0.99)
      await worker.request('game.action', { type: 'throw', encounterId: encounter.id, ball: 'ball', timing: 1 })
      assert.partialDeepStrictEqual(latestBar(), buddyBar)
    }
    const { state } = await worker.request('game.get')
    if (outcome === 'caught') assertCaught(before, state)
    else assert.equal(state.lastResult.kind, outcome)
    assert.equal(state.encounter, null)
    assert.deepEqual(worker.refusals, [])
  })
}

test('restart on corrupt storage refuses gameplay without replacing the user save', async t => {
  const host = mockHost({storage:{'pokemon.save.v1':'corrupt'}})
  const worker = await mountWorker(main,{host})
  t.after(() => worker.deactivate())
  await assert.rejects(worker.request('game.get'))
  await assert.rejects(worker.request('game.action',{type:'starter',speciesId:7}))
  assert.equal((await worker.request('sync.status')).status,'error')
  assert.equal(host.callsOf('storage.set').length,0)
  assert.deepEqual(host.data().storage,{'pokemon.save.v1':'corrupt'})
})

test('mounted worker grants stacked milestone rewards and quotes the current Quick Ball multiplier after a miss', async t => {
  let roll = 0
  t.mock.method(Math, 'random', () => roll)
  const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  const worker = await mountWorker(main, { host })
  t.after(() => worker.deactivate())
  const action = (event: unknown) => worker.request('game.action', event)
  const starter = await action({ type: 'starter', speciesId: 4 })
  assert.deepEqual(starter.state.items, { ball: 5, greatBall: 0, ultraBall: 0, quickBall: 1, masterBall: 0 })
  for (let i = 1; i <= 20; i++) {
    const done = { workspaceId: null, paneKey: 'ball-task', state: 'done', receivedAt: i,
      mainAgent: { state: 'done', outcome: 'success', stateStartedAt: i } } as const
    await worker.emit('agent.status.changed', done)
    await worker.emit('agent.status.changed', done)
  }
  await worker.hooks.fire('agent.tool.after', { agent: 'codex', tool: 'exec_command', workspaceId: null, input: {} })
  const fresh = await worker.request('game.get')
  assert.deepEqual(fresh.state.items, { ball: 25, greatBall: 4, ultraBall: 1, quickBall: 3, masterBall: 0 })
  assert.equal(fresh.state.counters.successes, 20)
  assert.equal(fresh.state.encounter.hasThrown, false)
  const toss = { type: 'throw', encounterId: fresh.state.encounter.id, ball: 'ultraBall', timing: 1.3 }
  await assert.rejects(action({ ...toss, hasThrown: false }), /요청 값/)
  await assert.rejects(action({ ...toss, timing: 1.51 }), /요청 값/)
  assert.equal((await worker.request('game.get')).state.encounter.hasThrown, false)
  roll = .99
  const missed = await action(toss)
  assert.equal(missed.state.lastResult.kind, 'missed')
  assert.equal(missed.state.lastResult.chance, fresh.captureByTiming.ultraBall[30])
  assert.equal(missed.state.encounter.hasThrown, true)
  assert.equal(missed.state.items.ultraBall, 0)
  const retry = await worker.request('game.get', { timing: 1.3 })
  assert.equal(retry.capture.masterBall, 1)
  assert.deepEqual(retry.captureByTiming.masterBall, Array(51).fill(1))
  assert.equal(retry.capture.quickBall, retry.captureByTiming.ball[30])
  assert.ok(retry.capture.quickBall < fresh.captureByTiming.quickBall[30])
  roll = 0
  const caught = await action({ ...toss, ball: 'quickBall' })
  assertCaught(retry.state, caught.state)
  assert.equal(caught.state.lastResult.chance, retry.capture.quickBall)
  assert.equal(caught.state.items.quickBall, 2)
})

test('mounted game.action claims completed research once, and reloads it with the wallet and daily token allowance', async t => {
  t.mock.method(Math, 'random', () => 0)
  const host = mockHost({results:{'agent.listSessions':{sessions:[], truncated:false}}})
  let worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const action = (event: unknown) => worker.request('game.action', event)
  const before = await action({type:'starter', speciesId:4})
  const task = before.state.research.tasks.find((t: {kind: string}) => t.kind === 'success')
  assert.equal(task.target, 2)
  const intent = {type:'research.claim', id:task.id}
  await assert.rejects(action({...intent, coins:100}), /요청 값/)
  assert.match((await action(intent)).state.lastResult.message, /아직 완료/)
  for (const i of [1,2]) {
    await worker.emit('agent.status.changed', {workspaceId:null, paneKey:'research', state:'done', receivedAt:i,
      mainAgent:{state:'done', outcome:'success', stateStartedAt:i}})
  }
  const completed = await worker.request('game.get')
  assert.equal(completed.state.lastResult.kind, 'research')
  const [paid, replay] = await Promise.all([action(intent), action(intent)])
  assert.deepEqual(paid.shop, {...before.shop, balance:45})
  assert.equal(replay.shop.balance, 45)
  assert.match(replay.state.lastResult.message, /이미 받은/)
  await worker.deactivate()
  worker = await mountWorker(main, {host})
  const saved = await worker.request('game.get')
  assert.deepEqual(saved.state.research, paid.state.research)
  assert.deepEqual(saved.shop, paid.shop)
})

test('mounted worker earns only new observed tokens on a signed legacy save and serializes shop requests', async t => {
  const pc = legacyDevice(fakeGoogle())
  t.after(() => pc.save.dispose())
  t.mock.timers.enable({apis:['Date','setInterval'], now:1700049600000})
  const usage = {agent:'codex', hostId:'test', sessionId:'wallet-test', totalTokens:500000, title:'테스트',
    workspaceId:null, branch:null, createdAt:null, updatedAt:Date.now(), messageCount:2, running:true}
  const host = mockHost({storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[usage], truncated:false}}})
  const worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const get = () => worker.request('game.get')
  const action = (event: unknown) => worker.request('game.action', event)
  // Daily research can write the legacy upgrade before the first token poll finishes.
  await t.waitFor(() => {
    const saved = JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game
    assert.ok(Object.values(saved.tokenBaseline).includes(usage.totalTokens))
  })
  const legacy = await get()
  assert.deepEqual(legacy.shop, {balance:0, purchaseSeq:0, earnedToday:0, prices:SHOP_PRICES, rules:COIN_RULES, consumables:emptyConsumables})
  assert.ok(legacy.state.daily.rawExp > 10000)
  assert.equal(legacy.state.items.masterBall, 0)
  assert.equal(Object.hasOwn(legacy.state, 'wallet'), false)
  assert.deepEqual(legacy.shop.prices, {ball:20, greatBall:35, ultraBall:50, quickBall:60, masterBall:50000})

  host.respond('agent.listSessions', {sessions:[{...usage, totalTokens:600000}], truncated:false})
  t.mock.timers.tick(60000)
  await t.waitFor(async () => assert.equal((await get()).shop.balance, 100))
  const intent = {type:'buy', ball:'greatBall', expectedPurchaseSeq:legacy.shop.purchaseSeq}
  const writes = host.callsOf('storage.set').length
  for (const forbidden of [{...intent, price:1}, {...intent, quantity:5}, {...intent, wallet:{balance:50000}},
    {type:'wallet', balance:50000}, {type:'tokens', sessions:[{id:'x', total:100000}]}]) {
    await assert.rejects(action(forbidden), /요청 값/)
  }
  const expensive = await action({...intent, ball:'masterBall'})
  assert.equal(expensive.state.lastResult.kind, 'invalid')
  assert.equal(host.callsOf('storage.set').length, writes)
  const [bought, repeated] = await Promise.all([action(intent), action(intent)])
  assert.notEqual(bought.state.lastResult.kind, 'invalid')
  assert.equal(repeated.state.lastResult.kind, 'invalid')
  for (const result of [bought, repeated, await get()]) {
    assert.deepEqual(result.shop, {...legacy.shop, balance:65, earnedToday:100, purchaseSeq:1})
    assert.equal(result.state.items.greatBall, 1)
  }
  assert.equal(host.callsOf('storage.set').length, writes + 1)
})

test('mounted worker spends a purchased Master Ball on the matching encounter and reloads the signed catch', async t => {
  const pc = device(fakeGoogle()), catalog = await readCatalog(), now = Date.now()
  t.after(() => pc.save.dispose())
  const initial = createGame(now)
  const started = transition(initial, {type:'starter', speciesId:4}, catalog, now, () => 0)
  const funded = transition(started, {type:'tokens', sessions:[{id:'activity', total:0}]}, catalog, now, () => 0)
  funded.wallet!.balance = SHOP_PRICES.masterBall
  await pc.save.seed(initial)
  await pc.save.write(funded, initial)
  const host = mockHost({storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{'agent.listSessions':{sessions:[], truncated:false}}})
  const roll = t.mock.method(Math, 'random', () => 0)
  let worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const action = (input: unknown) => worker.request('game.action', input)
  const bought = await action({type:'buy', ball:'masterBall', expectedPurchaseSeq:0})
  assert.equal(bought.state.lastResult.kind, 'buy')
  assert.equal(bought.shop.balance, 0)
  assert.equal(bought.state.items.masterBall, 1)
  await worker.hooks.fire('agent.tool.after', {agent:'claude', tool:'Read', workspaceId:null, input:{}})
  const wild = await worker.request('game.get')
  const toss = {type:'throw', encounterId:wild.state.encounter.id, ball:'masterBall', timing:1}
  await assert.rejects(action({...toss, timing:0}), /요청 값/)
  assert.equal((await action({...toss, encounterId:'expired'})).state.items.masterBall, 1)
  roll.mock.mockImplementation(() => .999999)
  const caught = await action(toss)
  assertCaught(wild.state, caught.state)
  assert.equal(caught.state.lastResult.chance, 1)
  assert.equal(caught.state.items.masterBall, 0)
  assert.equal(caught.shop.purchaseSeq, 1)
  await worker.deactivate()
  worker = await mountWorker(main, {host})
  const reloaded = await worker.request('game.get')
  assert.deepEqual(reloaded.state, caught.state)
  assert.deepEqual(reloaded.shop, caught.shop)
})

test('mounted worker serializes duplicate candy requests, reports actual EXP and preserves boxed branch choice', async t => {
  const source = device(fakeGoogle()), catalog = await readCatalog(), now = Date.now()
  t.after(() => source.save.dispose())
  const initial = createGame(now)
  const started = transition(initial, {type:'starter', speciesId:1}, catalog, now, () => 0)
  const uid = started.buddy!
  Object.assign(started.box[uid], {level:15, exp:nextLevelExp(15,1)-1})
  addPokemon(started, 290, 19, now)
  const boxed = started.party.pop()!
  started.box[boxed].exp = nextLevelExp(19,290)-1
  started.candies = {1:1, 290:1}
  await source.save.seed(initial)
  await source.save.write(started, initial)

  t.mock.method(Math, 'random', () => 0)
  const host = mockHost({storage:Object.fromEntries(source.host.data), secrets:Object.fromEntries(source.host.secret),
    results:{'agent.listSessions':{sessions:[], truncated:false}}})
  const worker = await mountWorker(main, {host})
  t.after(() => worker.deactivate())
  const action = (event: unknown) => worker.request('game.action', event)
  await worker.hooks.fire('agent.tool.after', {agent:'codex', tool:'exec_command', workspaceId:null, input:{}})
  const wild = await worker.request('game.get')
  assert.equal(wild.encounterSpecies.id, 1)
  const caught = await action({type:'throw', encounterId:wild.state.encounter.id, ball:'ball', timing:1.25})
  assertCaught(wild.state, caught.state)
  assert.match(caught.state.lastResult.message, /사탕/)
  assert.equal(caught.state.lastResult.chance, captureChance(catalog[0].captureRate, 'ball', 1.25))
  assert.equal(Object.keys(caught.state.box).length, 3)
  assert.deepEqual(caught.candyByMember[uid], {familyId:1, count:2, expGain:250})
  assert.deepEqual(caught.candyByMember[boxed], {familyId:290, count:1, expGain:845})
  const spend = {type:'candy', uid, expectedCount:caught.candyByMember[uid].count}
  await assert.rejects(action({...spend, expGain:999}), /요청 값/)
  await assert.rejects(action({...spend, familyId:290}), /요청 값/)

  const writes = host.callsOf('storage.set').length
  const [used, stale] = await Promise.all([action(spend), action(spend)])
  assert.equal(used.state.lastResult.kind, 'candy')
  assert.match(used.state.lastResult.message, /250/)
  assert.match(used.state.lastResult.message, /이상해씨.*이상해풀/)
  assert.equal(stale.state.lastResult.kind, 'invalid')
  assert.match(stale.state.lastResult.message, /사탕/)
  assert.equal(host.callsOf('storage.set').length, writes+1)
  for (const result of [used, stale, await worker.request('game.get')]) {
    assert.equal(result.state.box[uid].speciesId, 2)
    assert.equal(result.state.box[uid].level, 16)
    assert.equal(result.state.box[uid].exp, 249)
    assert.equal(result.candyByMember[uid].count, 1)
  }
  const branched = await action({type:'candy', uid:boxed, expectedCount:1})
  assert.equal(branched.state.party.includes(boxed), false)
  assert.equal(branched.state.box[boxed].speciesId, 290)
  assert.equal(branched.state.box[boxed].level, 20)
  assert.equal(branched.state.box[boxed].exp, 844)
  assert.deepEqual(branched.evolutionOptions[boxed], [291])
  assert.equal((await action({type:'evolve', uid:boxed, to:292})).state.lastResult.kind, 'invalid')
  const chosen = await action({type:'evolve', uid:boxed, to:291})
  assert.equal(chosen.state.box[boxed].speciesId, 291)
  assert.match(chosen.state.lastResult.message, /아이스크/)
  assert.equal(chosen.candyByMember[boxed].familyId, 290)
  assert.equal(chosen.candyByMember[boxed].count, 0)
})

test('a fresh PC restores, stays responsive during backup, and flushes changed progress on trade and shutdown', async t => {
  const env = fakeFirestore()
  const source = device(env), fresh = device(env)
  t.after(() => {source.save.dispose(); fresh.save.dispose()})
  const now = Date.now(), catalog = await readCatalog()
  const initial = createGame(now)
  const started = transition(initial,{type:'starter',speciesId:7},catalog,now,() => 0.9)
  Object.assign(started.box[started.buddy!], {level:15, exp:nextLevelExp(15,7)-5})
  await source.save.seed(initial)
  await source.save.write(started,initial)
  await connect(source,env)
  await source.save.syncNow()
  await fresh.save.seed(initial)
  await connect(fresh,env)
  const hold = Promise.withResolvers<void>(), reached = Promise.withResolvers<void>()
  let pause = false
  const fetcher = async (url: string, init: RequestInit) => {
    if (pause) { reached.resolve(); await hold.promise }
    return env.fetch(url,init)
  }
  const host = mockHost({storage:Object.fromEntries(fresh.host.data),secrets:Object.fromEntries(fresh.host.secret),
    results:{'agent.listSessions':{sessions:[],truncated:false}}})
  const worker = await mountWorker({ deactivate: main.deactivate, default: orca =>
    main.activateWorker(orca, undefined, { ...fresh.connection, fetch: fetcher }) }, {host})
  t.after(async () => {hold.resolve(); await worker.deactivate()})
  let game = await worker.request('game.get')
  for (let i=0; i<100 && !game.state.buddy; i++) { await delay(10); game = await worker.request('game.get') }
  assert.equal(game.buddySpecies?.id,7)
  await worker.request('sync.now')
  pause = true
  const backingUp = worker.request('sync.now')
  await reached.promise
  try {
    await Promise.race([worker.hooks.fire('agent.tool.after',{agent:'codex',tool:'exec_command',workspaceId:null,input:{}}),
      delay(1000,undefined,{ref:false}).then(() => {throw Error('backup blocked local play')})])
    const live = await worker.request('game.get')
    assert.equal(live.state.counters.tools,1)
    assert.equal(live.sync.status,'pending')
  } finally {hold.resolve()}
  await backingUp
  assert.equal((await worker.request('game.get')).state.counters.tools,1)
  const synced = await worker.request('sync.now')
  assert.equal(synced.status,'synced')
  await worker.emit('agent.status.changed',{workspaceId:null,paneKey:'growth',state:'done',receivedAt:10,
    mainAgent:{state:'done',outcome:'success',stateStartedAt:9}})
  const evolved = await worker.request('game.get')
  assert.equal(evolved.buddySpecies.id, 8)
  assert.match(evolved.state.lastResult.message, /꼬부기.*어니부기/)
  assert.equal(env.game().box[started.buddy!].speciesId, 7)
  await main.prioritySave()
  assert.equal(env.game().box[started.buddy!].speciesId, 8)
  const writes = env.commits.length
  await main.prioritySave()
  assert.equal(env.commits.length, writes)
  await worker.hooks.fire('agent.tool.after',{agent:'codex',tool:'exec_command',workspaceId:null,input:{}})
  await worker.deactivate()
  assert.equal(env.commits.length, writes + 1)
  assert.equal(env.game().counters.tools, 2)
})

test('a displaced installation freezes host activity, timers, panel and desk actions until explicit reclaim and choice', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: incidentTime })
  t.mock.method(Math, 'random', () => 0)
  const db = fakeFirestore(), pc = device(db), other = device(db)
  other.host.testDevice = 'other'
  await connect(pc, db)
  await connect(other, db)
  const catalog = await readCatalog(), initial = createGame(incidentTime)
  const started = transition(initial, { type:'starter', speciesId:4 }, catalog, incidentTime, () => .5)
  started.settings = { autoCatch: { ...defaultAutoCatch, enabled:true } }
  for (const id of [6,38]) addPokemon(started,id,40,incidentTime)
  await pc.save.write(started)
  const usage = { agent:'codex', hostId:'local', sessionId:'activity', totalTokens:1000, title:'',
    workspaceId:null, branch:null, createdAt:null, updatedAt:incidentTime, messageCount:1, running:true }
  const host = mockHost({ storage:Object.fromEntries(pc.host.data), secrets:Object.fromEntries(pc.host.secret),
    results:{ 'agent.listSessions':{ sessions:[usage], truncated:false } } })
  let usb!: (method: string, input?: unknown) => Promise<any>
  const worker = await mountWorker({ deactivate:main.deactivate, default:orca => main.activateWorker(orca, async () => ({
    startLink(options) {
      usb = options.request
      return { stop:async () => {}, status:async () => ({ connected:true, protocol:3, firmwareVersion:'0.6.0' }) }
    },
  }), pc.connection) }, { host })
  t.after(() => worker.deactivate())
  const durable = () => JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game
  await t.waitFor(() => assert.ok(Object.values(durable().tokenBaseline).includes(1000)))
  await worker.request('sync.now')
  const tool = () => worker.hooks.fire('agent.tool.after', { agent:'codex', tool:'read', workspaceId:null, input:{} })
  await tool()
  const battle = (await worker.request('game.action', {type:'battle.start',opponentId:'gym-spout'})).battle
  await worker.request('game.action', {type:'battle.act',id:battle.id,seq:battle.seq,action:{type:'setAuto',enabled:true}})
  const frozen = durable(), wild = frozen.encounter
  assert.ok(wild)
  assert.equal(frozen.battle.auto,true)
  await other.save.startup()
  const status = await main.prioritySave()
  assert.equal(status?.message, '다른 PC에서 플레이를 이어 가고 있어요.')
  assert.ok(status?.canReclaim && status.conflict?.localAvailable)
  const throws = { type:'throw', encounterId:wild.id, ball:'ball', timing:1 }
  await assert.rejects(usb('game.action', throws), /다른 PC/)
  await assert.rejects(worker.request('game.action', throws), /다른 PC/)
  await assert.rejects(worker.request('weather.set', { mode:'game' }), /다른 PC/)
  await tool()
  await worker.emit('workspace.created', { workspaceId:'paused',kind:'worktree',path:'test',branch:'test' })
  await worker.emit('agent.status.changed', { workspaceId:null, paneKey:'paused', state:'done', receivedAt:Date.now(),
    mainAgent:{ state:'done', outcome:'success', stateStartedAt:Date.now() } })
  const calls = db.calls.length, polls = host.callsOf('agent.listSessions').length
  host.respond('agent.listSessions', { sessions:[{ ...usage, totalTokens:501000 }], truncated:false })
  t.mock.timers.tick(120000)
  await worker.request('game.get')
  assert.deepEqual(durable(), frozen)
  assert.equal(db.calls.length, calls)
  assert.equal(host.callsOf('agent.listSessions').length, polls)
  const choice = await worker.request('sync.reclaim')
  assert.equal(choice.status, 'conflict')
  await tool()
  assert.deepEqual(durable(), frozen)
  await worker.request('sync.resolve', { token:choice.conflict.token, choice:'local' })
  await t.waitFor(() => assert.ok(Object.values(durable().tokenBaseline).includes(501000)))
  const resumed = durable()
  assert.deepEqual(resumed.box, frozen.box)
  assert.deepEqual(resumed.eggs, frozen.eggs)
  assert.deepEqual(resumed.wallet, frozen.wallet)
  assert.deepEqual(resumed.gauge, frozen.gauge)
  assert.deepEqual(resumed.counters, frozen.counters)
  t.mock.timers.tick(900)
  const advanced = (await worker.request('game.get')).battle
  assert.equal(advanced.seq,resumed.battle.seq+1)
  assert.equal(advanced.phase,'turn')
  await tool()
  assert.equal(durable().counters.tools, frozen.counters.tools + 1)
  host.respond('agent.listSessions', { sessions:[{ ...usage, totalTokens:502000 }], truncated:false })
  t.mock.timers.tick(60000)
  await t.waitFor(() => assert.equal(durable().daily.rawExp, frozen.daily.rawExp + 1))
})
