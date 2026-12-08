import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createGame, diagnoseGame, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { playBattleAction } from '../src/engine/battle/challenge.ts'
import { aiTier } from '../src/engine/battle/ai.ts'
import { acknowledgeHall, HALL_PRIZE, startHall, validHallParty } from '../src/engine/battle/hall.ts'
import { battleDex } from '../src/engine/battle/stats.ts'
import { statsFor } from '../src/engine/stats.ts'

const now = new Date(2026,11,8,12).getTime()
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
test('Hall snapshot accepts trade-family stones and rejects fabricated stats, species, forms and extra fields',()=>{
  assert.equal(validHallParty(party),true)
  for (const change of [{megaStones:['x','x']},{megaStones:['foreign']},{speciesId:10000},{level:101},
    {ivs:[0,0,0,0,0,32]},{form:'가짜'},{moves:['fake']},{friendship:256},{uid:'p-1'}])
    assert.equal(validHallParty([{...party[0],...change},...party.slice(1)]),false)
  assert.equal(validHallParty(party.slice(1)),false)
})
test('Hall normalizes both teams using their own IVs, allows one defending Mega, and preserves the signed battle and solo progress',()=>{
  const before=player()
  before.battleGauge=77
  const game=startHall(before,entry,attempt,battleDex,now,3)
  assert.equal(aiTier(game.battle.opponent,'foe'),'expert')
  assert.equal(game.battle.ally.gauge,0)
  const turn=transition(game,{type:'battle.act',id:game.battle.id,seq:0,action:{type:'guard'}},battleDex,now,()=>.5)
  assert.equal(turn.battle.seq,1)
  assert.equal(validateGame(turn),true,diagnoseGame(turn))
  assert.ok(turn.battle.ally.members.every(p=>p.level===50))
  for (const p of [...game.battle.foe.members,...game.battle.ally.members]) {
    assert.equal(p.level,50)
    assert.deepEqual(p.stats,statsFor(battleDex[p.speciesId-1],50,p.ivs))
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
