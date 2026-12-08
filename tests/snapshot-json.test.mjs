import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame, EGG_TOKENS, transition } from '../src/engine/index.ts'
import { addPokemon, nextLevelExp } from '../src/engine/progression.ts'
import { beginChallenge, listChallenges } from '../src/engine/battle/index.ts'
import { gameSession } from '../src/host/game.ts'
import { snapshot } from '../src/host/catalog.ts'
import { deskBattleFeed, deskSnapshot } from '../src/host/desk.ts'
import { projection } from '../desk/bridge/view.mjs'

// Orca refuses a worker reply that holds undefined-valued properties or non-finite numbers,
// even though JSON.stringify would silently drop or null them.
function strictJsonProblems(value, path = '') {
  if (value === undefined) return [path + ' is undefined']
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [path + ' is ' + value]
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') return [path + ' is ' + typeof value]
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => strictJsonProblems(item, path + '.' + key))
  return []
}

const at = new Date(2026, 10, 28, 12).getTime()
const sync = { status: 'local', message: '', lastSyncedAt: null }

function player() {
  const game = createGame(at)
  game.starterId = 4
  game.dex[4] = 'caught'
  for (const [id, level] of [[6, 40], [871, 25], [1021, 25], [937, 20]]) addPokemon(game, id, level, at)
  game.party = Object.keys(game.box)
  game.buddy = game.party[0]
  return game
}

test('panel snapshots with the battle board are strict JSON for Orca', () => {
  const game = player()
  addPokemon(game, 871, 10, at)
  game.party = [game.buddy]
  const view = snapshot(game, dex, sync, 1, at)
  assert.deepEqual(strictJsonProblems(view), [])
  assert.deepEqual(Object.keys(view.boxSpecies).sort(), ['1021', '871', '937'])
  const { name, types, generation, stats } = dex[870]
  assert.deepEqual(view.boxSpecies[871], { name, types, generation, baseTotal: stats.reduce((a,b) => a+b, 0) })
})

test('new and legacy wild levels serialize as strict JSON in panel and desk snapshots', () => {
  const game = transition(player(), { type:'tool', name:'read' }, dex, at, () => 0)
  for (const level of [38, undefined]) {
    if (level === undefined) delete game.encounter.level
    else game.encounter.level = level
    const panel = snapshot(game, dex, sync, 1, at), desk = deskSnapshot(game, dex, [], at)
    assert.deepEqual(strictJsonProblems({ panel, desk }), [])
    assert.equal(panel.state.encounter.level, level ?? 1)
    assert.equal(desk.wild.level, level ?? 1)
  }
})

test('the panel resolves the ball for each catch, starter and hatchling without changing the save', () => {
  const play = (state, event, rng = () => 0) => transition(state, event, dex, at, rng)
  let game = play(createGame(at), {type:'starter', speciesId:4})
  game = play(game, {type:'tool', name:'read'})
  game = play(game, {type:'throw', source:'desk', encounterId:game.encounter.id, ball:'quickBall', timing:1})
  const poll = total => ({type:'tokens', sessions:[{id:'session', total}]})
  game = play(game, poll(0))
  game = play(game, poll(EGG_TOKENS), () => .99)

  const [starter, caught, hatched] = game.party
  assert.equal(game.eggs.length, 0)
  const panel = snapshot(game, dex, sync, 1, at)
  assert.deepEqual([starter, caught, hatched].map(uid => panel.state.box[uid].ball), ['ball', 'quickBall', 'ball'])
  assert.equal(game.box[caught].ball, 'quickBall')
  assert.ok([starter, hatched].every(uid => !Object.hasOwn(game.box[uid], 'ball')))
})

test('automatic throw playback, policy and paused inventory cross both IPC boundaries as strict JSON', async () => {
  const game=transition(player(),{type:'tool',name:'read'},dex,at,()=>0)
  game.settings={autoCatch:{enabled:true,preferRare:true,maxThrows:5}}
  game.items={ball:1,greatBall:0,quickBall:0,masterBall:1}
  const session=gameSession({load:async()=>game,write:async()=>{}},dex,()=>{},()=>at,()=>.999)
  const state=await session.autoThrow({type:'throw',source:'auto',encounterId:game.encounter.id,
    expectedThrows:0,ball:'ball',timing:1},()=>true)
  const panel={...snapshot(state,dex,sync,1,at),lastThrow:session.lastThrow}
  const desk={...deskSnapshot(state,dex,[],at),lastThrow:session.lastThrow}
  assert.deepEqual(strictJsonProblems([panel,desk,projection()(desk,at)]),[])
  assert.equal(panel.state.autoCatchStatus,'empty')
  assert.equal(panel.lastThrow.result,'missed')
  assert.equal(projection()(desk,at).lastThrow.id,panel.lastThrow.id)
})

test('weekly legend boards conceal species and an active legend reaches the desk with all three flash frames', () => {
  const game = player()
  game.party = Object.keys(game.box).slice(0,3)
  const rows = () => snapshot(game,dex,sync,1,at).battleBoard.opponents.filter(row => row.mode === 'legend' && !row.finalBoss)
  const locked = rows()
  assert.equal(locked.length,2)
  assert.ok(locked.every(row => !row.available && row.silhouette && row.level === null && !row.levels.length))
  game.league = {badges:8,eliteWins:0,clears:1,lastClearWeek:'2026-W46'}
  const unlocked = rows()
  assert.ok(unlocked.every(row => row.available && !row.silhouette && row.prize === 300 && row.level === 100))
  for (const row of [...locked,...unlocked]) {
    assert.ok(!['ace','party','pool','speciesId'].some(key=>Object.hasOwn(row,key)))
  }
  const started = beginChallenge(game,unlocked[0].id,dex,at,5)
  const desk = deskSnapshot(started,dex,[],at)
  assert.equal(desk.battle.trainer.id,unlocked[0].id)
  const wire = projection()(desk,at).battle
  assert.equal(wire.mode,'legend')
  assert.ok(wire.trainer.idle >= 255 && wire.trainer.throw === wire.trainer.idle+1)
  assert.deepEqual(strictJsonProblems([locked,unlocked,wire]),[])
})

test('panel snapshots during a gym battle are strict JSON for Orca', () => {
  const game = player()
  const gym = listChallenges(game, dex, at).find(row => row.mode === 'gym' && row.available)
  assert.ok(gym)
  const started = beginChallenge(game, gym.id, dex, at, 7)
  assert.ok(started.battle)
  const view = snapshot(started, dex, sync, 1, at)
  assert.equal(view.battle.ally.maxHp,view.state.box[game.buddy].stats[0])
  assert.equal(view.battle.moveHints.fire,1.6)
  assert.deepEqual(view.battle.members.map(p=>p.level), started.battle.ally.members.map(p=>p.level))
  started.battle.phase = 'turn'
  started.battle.ally.members[0].hp = 0
  const pending = snapshot(started, dex, sync, 2, at).battle
  assert.deepEqual(pending.replacementChoices.map(p=>p.level), pending.members.slice(1).map(p=>p.level))
  assert.deepEqual(strictJsonProblems(view), [])
})

test('only the committed action reply carries ordered, JSON-safe presentation events', async () => {
  const game = transition(createGame(at), { type:'starter', speciesId:4 }, dex, at, () => 0.1)
  for (const speciesId of [25, 7]) addPokemon(game, speciesId, 15, at)
  game.party = Object.keys(game.box)
  const gym = listChallenges(game, dex, at).find(row => row.mode === 'gym' && row.available)
  const started = beginChallenge(game, gym.id, dex, at, 7)
  const session = gameSession({ load: async () => started, write: async () => {} }, dex, () => {}, () => at)
  const action = { type: 'battle.act', id: started.battle.id, seq: 0, action: { type: 'switch', slot: 1 } }
  const { state, events } = await session.battleTurn(action)
  const view = snapshot(state, dex, sync, 1, at)
  assert.deepEqual(strictJsonProblems({ ...view, battleEvents: events }), [])
  assert.deepEqual(view.battle.log.slice(-events.length), events.map(e => e.line))
  assert.equal(events.find(e => e.kind === 'switch').incoming.speciesId, view.battle.ally.speciesId)
  assert.deepEqual((await session.battleTurn(action)).events, [])
  assert.ok(!('battleEvents' in view))
})

test('desk plays the final allowed guard and an exhausted guard produces no new turn', async () => {
  const started=beginChallenge(player(),'gym-spout',dex,at,7)
  started.battle.ally.guardsLeft=1
  started.battle.phase='turn'
  const actor=started.battle.ally.members[started.battle.ally.active]
  actor.hp=1
  const heal=Math.floor(actor.maxHp/4)
  const desk=deskBattleFeed(dex)
  const session=gameSession({load:async()=>started,write:async()=>{}},dex,
    (state,event,previous,_evolution,events)=>desk.publish(state,previous,!event,events),()=>at)
  const guard={type:'battle.act',id:started.battle.id,seq:0,action:{type:'guard'}}
  const {state}=await session.battleTurn(guard)
  const view=desk.snapshot(state,[])
  assert.equal(view.battle.guardsLeft,0)
  const wire=projection()(view).battle, turn=wire.turn
  assert.equal(wire.ally.hp,1+heal)
  assert.deepEqual(turn.events.filter(e=>e.kind==='guard' && e.side==='ally'),
    [{kind:'guard',side:'ally',hp:wire.ally.hp,line:actor.name+'의 방어! HP +'+heal}])
  const rejected=await session.battleTurn({...guard,seq:turn.seq})
  assert.deepEqual(rejected.events,[])
  assert.deepEqual(projection()(desk.snapshot(rejected.state,[])).battle.turn,turn)
})

test('a committed KO, max-level overflow, prize and loss all survive strict JSON without duplicate payouts', async () => {
  for (const won of [true, false]) {
    const game = player(), uid = game.party[0]
    // The win checks max-level overflow. The losing lead is kept weak so its
    // attack cannot KO the foe before the finishing hit (guards now block fully).
    game.box[uid].level = won ? 99 : 5
    game.box[uid].exp = won ? nextLevelExp(99, game.box[uid].speciesId) - 1 : 0
    game.wallet = {balance:800,purchaseSeq:0,date:game.daily.date,dayTokens:0}
    const started = beginChallenge(game,'gym-spout',dex,at,7)
    const b = started.battle, team = won ? b.foe : b.ally
    b.phase = 'turn'
    for (const member of team.members) member.hp = 0
    b[won ? 'ally' : 'foe'].seen = [0,1,2]
    team.members[0].hp = 1
    team.endured = true
    b.foe.guardsLeft = 0 // Guards now block fully; keep the finishing hit deterministic.
    const desk = deskBattleFeed(dex)
    const session = gameSession({load: async () => started, write: async () => {}},dex,
      (state,event,previous,_evolution,events)=>desk.publish(state,previous,!event,events),()=>at)
    const action = {type:'battle.act',id:b.id,seq:0,action:{type:'attack',moveType:'fire'}}
    const {state,events} = await session.battleTurn(action)
    const view = snapshot(state,dex,sync,1,at)
    assert.deepEqual(strictJsonProblems({...view,battleEvents:events}),[])
    assert.equal(view.battle.phase, won ? 'won' : 'lost')
    const raw = desk.snapshot(state,[])
    assert.deepEqual(strictJsonProblems(raw),[])
    const shown = projection()(raw).battle.turn
    const captions = events.flatMap(e=>e.kind==='exp' && e.levelLine?[e.line,e.levelLine]:[e.line])
    assert.deepEqual(shown.events.map(e=>e.line),captions)
    for(const e of shown.events.filter(e=>e.kind==='exp' || e.kind==='coinsLost'))
      assert.deepEqual(Object.keys(e).sort(),['kind','line'])
    if (won) {
      assert.equal(events.find(e => e.kind === 'attack').effectiveness,1.6)
      const gain = events.find(e => e.kind === 'exp' && e.uid === uid)
      assert.deepEqual([gain.amount,gain.level,gain.exp,gain.nextLevelExp,gain.leveledUp],[1,100,0,null,true])
      assert.equal(view.battle.reward.coins,80)
      assert.equal(view.battle.members[0].nextLevelExp,null)
    } else {
      assert.equal(events.find(e => e.kind === 'coinsLost').amount,40)
      assert.equal(view.battle.reward.coinsLost,40)
    }
    const repeat = await session.battleTurn(action)
    assert.deepEqual(repeat.events,[])
    assert.deepEqual(repeat.state,state)
  }
})
