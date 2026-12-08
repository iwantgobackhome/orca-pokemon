import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createGame, diagnoseGame, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { playBattleAction } from '../src/engine/battle/challenge.ts'
import { aiTier, opponentMega } from '../src/engine/battle/ai.ts'
import { applyTurn, startBattle } from '../src/engine/battle/combat.ts'
import { acknowledgeHall, hallDay, hallRankScore, hallStrength, HALL_PRIZE, startHall, validHallParty } from '../src/engine/battle/hall.ts'
import { allyIvs, battleDex } from '../src/engine/battle/stats.ts'
import { statsFor } from '../src/engine/stats.ts'

const now = new Date(2026,11,8,12).getTime()
test('discovery scores use each member’s level and only the largest eligible Mega gain, and reset at midnight in Korea',()=>{
  const team=[6,448,149].map((speciesId,i)=>({speciesId,level:50+i}))
  const scoreAt=level=>hallStrength(team.map(p=>({...p,level})),false)
  assert.ok(scoreAt(100)>scoreAt(50))
  const stones=[{...team[0],megaStones:['x','y']},{...team[1],megaStones:['z']},{...team[2],megaStones:['mega']}]
  const base=hallStrength(team,false)
  const gain=Math.max(...stones.map((p,i)=>hallStrength([p],true)-hallStrength([team[i]],false)))
  assert.ok(gain>0)
  assert.equal(hallStrength(stones,false),base)
  assert.equal(hallStrength(stones,true),base+gain)
  const six=[...stones,...team.map(p=>({...p,level:100}))]
  for (const key of [false,true]) {
    const trios=six.flatMap((a,i)=>six.slice(i+1).flatMap((b,j)=>six.slice(i+j+2).map(c=>[a,b,c])))
    assert.equal(hallStrength(six,key),Math.max(...trios.map(trio=>hallStrength(trio,key))))
    assert.equal(hallStrength([...six].reverse(),key),hallStrength(six,key))
  }
  assert.equal(hallRankScore(4,0),-1)
  assert.ok(hallRankScore(8,2)>hallRankScore(4,1))
  assert.equal(hallDay(Date.UTC(2026,11,8,14,59,59)),'2026-12-08')
  assert.equal(hallDay(Date.UTC(2026,11,8,15)),'2026-12-09')
})
const party = [6,9,3].map((speciesId,i) => ({speciesId,level:80+i,ivs:[30,31,22,0,12,3],friendship:80,
  ...(i===0 && {shiny:true,megaStones:['x','y']}), ...(i===1 && {megaStones:['mega']})}))
const entry = { uid:'defender',party,version:1,clears:3,keyStone:true,look:{job:'ios',variant:1},
  name:'단풍',lines:{greeting:'안녕!',victory:'이겼다!',defeat:'다시 만나!'},wins:0,losses:0,registeredAt:now }
const attempt = { account:'challenger',owner:entry.uid,version:entry.version,attempt:randomUUID() }
function player() {
  const game=transition(createGame(now),{type:'starter',speciesId:7},battleDex,now,()=>.5)
  for (const id of [150,384]) addPokemon(game,id,98,now,undefined,false,()=>.9)
  return game
}

test('Hall accepts three eligible party UIDs in the chosen order and defaults only when omitted',()=>{
  const game=player()
  const reserve=addPokemon(game,25,47,now)
  const run=uids=>startHall(game,entry,attempt,battleDex,now,7,uids).battle.ally.members.map(p=>p.uid)
  const [a,b,c]=game.party
  assert.deepEqual(run(),[a,b,c])
  assert.deepEqual(run([reserve.uid,b,a]),[reserve.uid,b,a])
  game.party=game.party.filter(uid=>uid!==reserve.uid)
  for (const invalid of [[a,b,reserve.uid],[a,b,'missing'],[a,b,b],[a,b],[],null,[a,b,c,a]]) {
    assert.throws(()=>run(invalid),/출전 가능한 파티원 3마리/)
  }
  game.box[c].encrypted={takenAt:now}
  assert.throws(()=>run([a,b,c]),/출전 가능한 파티원 3마리/)
  delete game.box[c].encrypted
  game.isekai={runs:[{uid:c}]}
  assert.throws(()=>run([a,b,c]),/출전 가능한 파티원 3마리/)
})

test('six-member defenses pick three independent of the selected challengers and retain their own stones and levels',()=>{
  const g=player()
  for (const id of [58,147,25]) addPokemon(g,id,40,now)
  const roster=[...party,...[448,149,25].map((speciesId,i)=>({...party[2],speciesId,level:84+i,...(i===0 && {megaStones:['z']})}))]
  const play=(uids,seed)=>startHall(g,{...entry,party:roster},attempt,battleDex,now,seed,uids).battle
  for (const seed of [0,1,7,12345678]) {
    const battle=play(g.party.slice(0,3),seed)
    assert.deepEqual(battle.foe,play(g.party.slice(3).reverse(),seed).foe)
    assert.deepEqual(battle.foe,play(g.party.slice(0,3),seed).foe)
    const selected=battle.foe.members.map(p=>roster.find(r=>r.speciesId===p.speciesId))
    assert.equal(new Set(selected).size,3)
    assert.deepEqual(battle.hall.registeredLevels,selected.map(p=>p.level))
    assert.deepEqual(battle.hall.stones,selected.map(p=>p.megaStones ?? []))
  }
  const peers=Array.from({length:6},(_,i)=>({...party[0],level:50+i}))
  const orders=Array.from({length:12},(_,seed)=>startHall(g,{...entry,party:peers},attempt,battleDex,now,seed)
    .battle.hall.registeredLevels.join(','))
  assert.ok(new Set(orders).size>1)
})

function matchup(ally, defenders, stones, signatureMega) {
  const member = speciesId => ({speciesId, level:50, ivs:Array(6).fill(31), friendship:255})
  const state = startBattle({id:'timing', seed:17, ally:ally.map(member),
    opponent:{id:'timing', mode:signatureMega ? 'legend' : 'hall', signatureMega, lines:entry.lines, party:defenders.map(member)}},battleDex)
  if (!signatureMega) state.hall = {...attempt,stones}
  return state
}

test('a signature keeps its Ground immunity, then spends the Mega when the matchup changes or its HP runs low',()=>{
  const battle = matchup([51,150,384],[130,382,25],undefined,130)
  assert.equal(opponentMega(battle),undefined)
  assert.equal(opponentMega(battle,battleDex,'standard'),'mega')
  const guard = {type:'guard'}, change = applyTurn(battle,{ally:{type:'switch',slot:1},foe:guard})
  assert.ok(!change.events.some(e=>e.kind==='mega'))
  const withdrawal = applyTurn(battle,{ally:guard,foe:{type:'switch',slot:1}})
  assert.equal(withdrawal.state.foe.members[0].mega,'mega')
  assert.equal(withdrawal.state.foe.active,1)
  const evolved = applyTurn(change.state,{ally:guard,foe:guard})
  assert.deepEqual(evolved.state.foe.members[0].types,['water','dark'])
  assert.equal(evolved.state.foe.members[0].ability,'mold-breaker')
  assert.equal(evolved.events.filter(e=>e.kind==='mega').length,1)
  const hurt = structuredClone(battle)
  hurt.foe.members[0].hp = 1
  assert.equal(opponentMega(hurt),'mega')
  const last = structuredClone(battle)
  last.ally.members[0].hp = 1
  last.ally.members.slice(1).forEach(p=>p.hp=0)
  last.foe.seen = [0,1,2]
  assert.equal(opponentMega(last),'mega')
})

test('Hall can save its one Mega for another holder and selects X, Y or Z by matchup regardless of stone order',()=>{
  const battle = matchup([383,150,384],[6,9,3],[['x','y'],['mega'],['mega']])
  assert.equal(opponentMega(battle),undefined)
  const switched = applyTurn(battle,{ally:{type:'guard'},foe:{type:'switch',slot:1}})
  assert.deepEqual(switched.events.filter(e=>e.kind==='mega').map(e=>e.incoming.speciesId),[9])
  assert.equal(opponentMega(switched.state),undefined)
  for (const [id,stones,rival,choice] of [[6,['x','y'],25,'x'],[6,['x','y'],383,'y'],[448,['mega','z'],150,'z']]) {
    for (const order of [stones,[...stones].reverse()]) {
      const state = matchup([rival,150,384],[id,9,3],[order,[],[]])
      assert.equal(opponentMega(state),choice)
    }
  }
})

test('Hall uses revealed reserves, while private stats, gauge and unseen party slots cannot affect its choice',()=>{
  const battle = matchup([25,383,150],[6,9,3],[['x','y'],[],[]])
  const revealed = structuredClone(battle)
  revealed.foe.seen = [0,1]
  assert.equal(opponentMega(revealed),'y')
  const deny = {get() { throw Error('Read private battle information') }}
  Object.defineProperty(battle.ally.members,1,deny)
  Object.defineProperty(battle.ally.members[0],'ivs',deny)
  Object.defineProperty(battle.ally.members[0],'stats',deny)
  Object.defineProperty(battle.ally,'gauge',deny)
  const cursor = battle.rng
  assert.equal(opponentMega(battle),'x')
  assert.equal(opponentMega(battle),'x')
  assert.equal(battle.rng,cursor)
  const judgment = matchup([493,383,150],[6,9,3],[['x','y'],[],[]])
  delete judgment.ally.members[0].typePool
  Object.defineProperty(judgment.ally.members,1,deny)
  assert.doesNotThrow(()=>opponentMega(judgment))
})
test('Hall snapshot accepts family-bound stones and rejects fabricated stats, species, forms and extra fields',()=>{
  assert.equal(validHallParty(party),true)
  for (const change of [{megaStones:['x','x']},{megaStones:['foreign']},{speciesId:10000},{level:101},
    {ivs:[0,0,0,0,0,32]},{form:'가짜'},{moves:['fake']},{friendship:256},{uid:'p-1'}])
    assert.equal(validHallParty([{...party[0],...change},...party.slice(1)]),false)
  assert.equal(validHallParty(party.slice(1)),false)
})
test('Hall defenders use the registered Z stone or individual Mega appearance in combat, artwork and resumed saves',()=>{
  for (const [speciesId,stone,form,art] of [
    [448,'z',undefined,10310], [670,'mega','영원의꽃',10296],
    [678,'mega','암컷',10326], [978,'mega','뻗은모습',10324],
  ]) {
    const lead = {...party[0],speciesId,megaStones:[stone],...(form && {form})}
    const game = startHall(player(),{...entry,party:[lead,lead,lead]},attempt,battleDex,now,3)
    const {state,events} = playBattleAction(game,game.battle.id,0,{type:'guard'},battleDex,now)
    const incoming = events.find(e=>e.kind==='mega' && e.side==='foe')?.incoming
    assert.equal(incoming?.megaArtId,art)
    assert.equal(incoming.mega,stone)
    assert.equal(diagnoseGame(structuredClone(state)),null)
    const invalidForm = structuredClone(state)
    invalidForm.battle.foe.members[0].form = '가짜'
    assert.equal(diagnoseGame(invalidForm),'game.battle.hall')
    if (speciesId===678) {
      assert.ok(events.some(e=>e.side==='foe' && e.ability==='trace'))
      assert.equal(state.battle.foe.members[0].traced,true)
    }
    const unbound = structuredClone(state)
    unbound.battle.hall.stones[0] = []
    assert.match(diagnoseGame(unbound),/\.mega$/)
    if (speciesId===670) {
      for (const ordinary of [undefined,'빨간 꽃']) {
        const floette = {...lead}
        if (ordinary) floette.form = ordinary
        else delete floette.form
        assert.equal(validHallParty([floette,...party.slice(1)]),false)
      }
    }
  }
})
test('Hall expert turns preserve Protean typing and inflicted status when play resumes',()=>{
  const challenger=player()
  for (const uid of challenger.party) challenger.box[uid].level=50
  for (const [speciesId, action, field] of [
    [658,{type:'guard'},'proteanType'], [952,{type:'attack',moveType:'water'},'status'],
  ]) {
    const defenders = party.map(p=>({...p,speciesId,level:50,megaStones:['mega']}))
    const game = startHall(challenger,{...entry,party:defenders},attempt,battleDex,now,14)
    const {state} = playBattleAction(game,game.battle.id,0,action,battleDex,now)
    const fighter = field==='status' ? state.battle.ally.members[0] : state.battle.foe.members[0]
    if (field==='status') assert.equal(fighter.status,'burn')
    else assert.ok(['water','dark'].includes(fighter.proteanType))
    assert.equal(diagnoseGame(state),null)
    const resumed = playBattleAction(structuredClone(state),state.battle.id,state.battle.seq,{type:'auto'},battleDex,now)
    assert.equal(resumed.state.battle.seq,state.battle.seq+1)
    assert.equal(diagnoseGame(resumed.state),null)
  }
})
test('Hall uses the challenger’s current levels and the champion’s registered levels and IVs, allows one defending Mega, and preserves solo progress',()=>{
  const before=player()
  before.battleGauge=77
  const game=startHall(before,entry,attempt,battleDex,now,3)
  assert.equal(aiTier(game.battle.opponent,'foe'),'expert')
  assert.equal(game.battle.ally.gauge,0)
  const turn=transition(game,{type:'battle.act',id:game.battle.id,seq:0,action:{type:'guard'}},battleDex,now,()=>.5)
  assert.equal(turn.battle.seq,1)
  assert.equal(validateGame(turn),true,diagnoseGame(turn))
  const defenders=game.battle.foe.members.map(p=>entry.party.find(m=>m.speciesId===p.speciesId))
  assert.deepEqual(new Set(defenders),new Set(entry.party))
  for (const [side,expected] of [['ally',before.party.map(uid=>before.box[uid])],['foe',defenders]]) {
    assert.deepEqual(game.battle[side].members.map(p=>p.level),expected.map(p=>p.level))
    for (const [i,p] of game.battle[side].members.entries()) {
      const ivs=allyIvs(expected[i])
      assert.deepEqual(p.ivs,ivs)
      assert.deepEqual(p.stats,statsFor(battleDex[p.speciesId-1],expected[i].level,ivs))
    }
  }
  let state=game, megas=0
  while (['intro','turn'].includes(state.battle.phase)) {
    const step=playBattleAction(state,state.battle.id,state.battle.seq,{type:'auto'},battleDex,now)
    assert.notEqual(step.state,state)
    state=step.state
    megas+=step.events.filter(e=>e.kind==='mega' && e.side==='foe').length
    assert.equal(validateGame(state),true,diagnoseGame(state))
    assert.ok(state.battle.seq<300)
  }
  assert.equal(megas,1)
  assert.deepEqual(state.box,before.box)
  assert.deepEqual(state.wallet,before.wallet)
  assert.deepEqual(state.league,before.league)
  assert.equal(state.battleGauge,77)
  assert.deepEqual(state.hall.pending,[{...attempt,won:state.battle.phase==='won'}])
})
test('signed Hall saves check each registered level and resume older Lv.50 matches',()=>{
  const before=player()
  const game=startHall(before,entry,attempt,battleDex,now,3)
  for (const levels of [[80,81,83], [80,81], [0,81,82], null]) {
    const changed=structuredClone(game)
    changed.battle.hall.registeredLevels=levels
    assert.equal(diagnoseGame(changed),'game.battle.hall')
  }
  const {id,opponent,startedDay,hall}=game.battle
  delete game.battle.hall.registeredLevels
  assert.equal(diagnoseGame(game),'game.battle.hall')
  const ally=before.party.map(uid=>before.box[uid])
  const legacy=startBattle({id,ally,opponent:{...opponent,party},seed:3,levelRule:'fifty'},battleDex)
  game.battle={...legacy,startedDay,hall:{...hall,stones:party.map(p=>p.megaStones ?? [])}}
  assert.equal(diagnoseGame(game),null)
  const resumed=playBattleAction(game,id,0,{type:'guard'},battleDex,now).state
  assert.equal(diagnoseGame(resumed),null)
  assert.ok([...resumed.battle.ally.members,...resumed.battle.foe.members].every(p=>p.level===50))
})
test('a retry after a lost acknowledgement credits the signed wallet once and a rematch or defeat pays zero',()=>{
  const base=player(), won={...attempt,won:true}
  const queued={...base,hall:{pending:[won]}}
  const paid=acknowledgeHall(queued,won,won.attempt,now)
  assert.equal(paid.wallet.balance-(base.wallet?.balance ?? 0),HALL_PRIZE)
  assert.deepEqual(paid.hall.pending,[])
  assert.equal(acknowledgeHall(paid,won,won.attempt,now),paid)
  for (const result of [{...won,attempt:randomUUID()},{...won,won:false}]) {
    const next=acknowledgeHall({...paid,hall:{pending:[result]}},result,won.attempt,now)
    assert.equal(next.wallet.balance,paid.wallet.balance)
  }
  assert.equal(validateGame(paid),true,diagnoseGame(paid))
})
