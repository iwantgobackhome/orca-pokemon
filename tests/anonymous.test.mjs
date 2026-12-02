import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame, diagnoseGame, transitionWithEvents, validateGame } from '../src/engine/index.ts'
import { migrateLegacyHostages } from '../src/engine/validate.ts'
import { gameSession } from '../src/host/game.ts'
import { grantBattleExp } from '../src/engine/battle/experience.ts'
import { evolutionOptions } from '../src/engine/evolution.ts'
import roster from '../data/anonymous.json' with {type:'json'}
import { addPokemon, addExp, FRIENDSHIP_MS, nextLevelExp } from '../src/engine/progression.ts'
import { ambushChance, anonymousOpponent, ransomPrice, encryptedMembers } from '../src/engine/battle/anonymous.ts'
import { candidates, createAmbush, listChallenges } from '../src/engine/battle/opponents.ts'
import { opponentIvs } from '../src/engine/battle/stats.ts'
import { aiTier } from '../src/engine/battle/ai.ts'
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { encounterDrawOdds, ENCOUNTER_CHANCE } from '../src/engine/odds.ts'
import { localDay } from '../src/engine/shop.ts'
import { snapshot } from '../src/host/catalog.ts'
import { deskSnapshot } from '../src/host/desk.ts'
import { playerAction } from '../src/host/requests.ts'
import { projection } from '../desk/bridge/view.mjs'

const now = new Date(2026, 1, 4, 12).getTime(), day = 86400000
const tool = { type:'tool', name:'read' }
const sync = {status:'local',message:'',lastSyncedAt:null}
function valid(g) { assert.equal(diagnoseGame(g), null); assert.ok(validateGame(JSON.parse(JSON.stringify(g)))); return g }
function play(g, event, at = now, rng = () => .7) {
  const result = transitionWithEvents(g,event,dex,at,rng)
  valid(result.state)
  return result
}
function player() {
  const g = play(createGame(now), {type:'starter',speciesId:4}).state
  for (const [i,id] of [25,7,52,133,54].entries()) addPokemon(g,id,12+i,now,undefined,false,()=>.5)
  g.league = {badges:2,eliteWins:0,clears:0}
  g.wallet = {balance:2000,dayTokens:0,purchaseSeq:0,date:localDay(now)}
  return valid(g)
}
function captive(g,id=774,friendship=252) {
  const p=addPokemon(g,id,22,now,id===774?'코어의 모습':undefined,true,()=>.4)
  p.friendship=friendship
  p.encrypted={takenAt:now}
  g.anonymous??={wins:0,losses:0}
  return p
}
function meet(g,at=now) { return play(g,tool,at,()=>0).state }
function begin(g,seed=1,at=now) {
  return play(g,{type:'battle.start',seed,opponentId:anonymousOpponent(g.anonymous.ambush).id},at).state
}
function lastTurn(g,win,seed) {
  const b=g.battle, weak=win ? b.foe : b.ally, strong=win ? b.ally : b.foe
  b.phase='turn'; b.rng=seed
  weak.members.forEach((p,i)=>{p.hp=i===weak.active?1:0})
  weak.endured=true; strong.seen=[0,1,2]; weak.guardsLeft=0; strong.guardsLeft=0
  if (win) b.ally.gauge = g.battleGauge = 100
  valid(g)
  const action={type:'battle.act',id:b.id,seq:b.seq,action:win ? {type:'ultimate'} : {type:'attack',moveType:b.ally.members[b.ally.active].types[0]}}
  let result=play(g,action)
  for(let i=0;i<15 && result.state.battle.phase==='turn';i++) {
    const b=result.state.battle
    const lead = b.ally.members[b.ally.active]
    const move = !lead.hp ? {type:'replace',slot:b.ally.members.findIndex(p=>p.hp>0)} :
      win && b.ally.gauge===100 ? {type:'ultimate'} : {type:'attack',moveType:lead.types[0]}
    result=play(result.state,{...action,seq:b.seq,action:move})
  }
  assert.equal(result.state.battle.phase,win?'won':'lost')
  return result
}
test('locked invitations preserve the wild RNG stream, active fights cannot trigger an ambush',()=>{
  const a=player(), b=structuredClone(a)
  a.league.badges=1; delete b.league
  const run=g=>{let calls=0; const state=play(g,tool,now,()=>++calls===1?0:.4).state;return {calls,wild:state.encounter,raid:state.anonymous}}
  const old=run(b);assert.ok(old.wild);assert.equal(old.raid,undefined);assert.deepEqual(run(a),old)
  a.league.badges=2;a.party=a.party.slice(0,2);assert.equal(ambushChance(a),0)
  assert.equal(ambushChance(createGame(now)),0)
  const active=begin(meet(player()))
  assert.equal(ambushChance(active),0)
  assert.equal(ambushChance({...active,battle:{...active.battle,phase:'turn'}}),0)
})
test('5% or 20% of successful encounters become fixed ten-minute invitations, accepted only by the player',()=>{
  for(const [held,chance] of [[false,.05],[true,.20]]) {
    const g=player();if(held)captive(g)
    g.settings={autoCatch:{enabled:true,preferRare:true,maxThrows:5}}
    assert.equal(ambushChance(g),chance)
    for(const [roll,raid] of [[chance,false],[chance-.00001,true]]) {
      const rolls=[0,roll]
      const state=play(g,tool,now,()=>rolls.shift()??.5).state
      assert.equal(!!state.anonymous?.ambush,raid)
      if(!raid)continue
      const a=state.anonymous.ambush, row=anonymousOpponent(a)
      assert.equal(state.encounter,null);assert.equal(state.battle,undefined)
      assert.equal(state.cooldownUntil,a.expiresAt);assert.equal(a.expiresAt,now+600000)
      const pending=play(state,tool,now+1,()=>assert.fail('pending invitation consumed encounter RNG')).state
      assert.deepEqual(pending.anonymous.ambush,a)
      assert.equal(a.tier,held?'high':'mid')
      assert.equal(aiTier(row,'foe'),held?'expert':'standard')
      assert.deepEqual(a.party.map(p=>p.level),held?[22,16,17]:[14,15,16])
      for(const p of a.party.filter(p=>!p.uid)) {
        assert.ok(p.ivs.every(iv=>iv>=(held?7:0) && iv<=(held?23:14)))
        assert.ok(candidates(dex,p.level).some(s=>s.id===p.speciesId && s.types.includes(row.theme)))
      }
      const listed=listChallenges(state,dex,now,[...g.party].reverse().slice(0,3)).find(r=>r.id===row.id)
      assert.deepEqual(listed.party,a.party)
      assert.equal(listChallenges(state,dex,a.expiresAt).some(r=>r.id===row.id),false)
      const started=begin(state);assert.equal(started.anonymous.ambush,undefined);assert.equal(started.battle.auto,false)
      if(held){
        const h=encryptedMembers(g.box)[0], foe=started.battle.foe.members[0]
        for(const key of ['uid','speciesId','ivs','level','friendship','shiny','form'])assert.deepEqual(foe[key],h[key])
        assert.ok(snapshot(started,dex,sync,1,now).battle.foe.hostage)
        assert.ok(projection()(deskSnapshot(started,dex,[],now),now).battle.foe.hostage)
      }
    }
  }
})
test('fixed seeds generate each rank at its normal and rescue frequency', () => {
  for (const held of [false, true]) {
    const base = player()
    if (held) captive(base)
    const boundaries = held ? [[0,'mid'],[.699999,'mid'],[.70,'high']] :
      [[0,'low'],[.499999,'low'],[.50,'mid'],[.849999,'mid'],[.85,'high']]
    for (const [draw,tier] of boundaries) {
      const g = {...base, anonymous:{wins:0, losses:0}}
      createAmbush(g,dex,now,()=>draw)
      assert.equal(g.anonymous.ambush.tier,tier)
    }
    const counts = {low:0, mid:0, high:0}
    for (let seed = 0; seed < 5000; seed++) {
      const g = {...base, anonymous:{wins:0, losses:0}}
      assert.ok(createAmbush(g, dex, now, randomStream(seed).next))
      counts[g.anonymous.ambush.tier]++
    }
    const expected = held ? [0,.70,.30] : [.50,.35,.15]
    Object.values(counts).forEach((n,i) => {
      if (expected[i] === 0) assert.equal(n,0)
      else assert.ok(Math.abs(n/5000 - expected[i]) < .02, JSON.stringify(counts))
    })
  }
})

test('tier controls agent levels, IVs, AI, both displays, payout and expiry while all defeats cap at 150P', () => {
  for (const [seed,tier,label,offset,minIv,maxIv,ai,prize,toll] of [
    [0,'low','말단 요원',-2,5,25,'basic',60,50],
    [1,'mid','요원',0,0,14,'standard',150,100],
    [4,'high','간부',1,7,23,'expert',300,150],
  ]) {
    const original = player(), rolls = [0,0,seed / 2**32]
    const g = play(original,tool,now,() => rolls.shift() ?? 0).state
    const a = g.anonymous.ambush, opponent = anonymousOpponent(a)
    assert.equal(a.tier, tier)
    assert.deepEqual(a.party.map(p => p.level), [14,15,16].map(l => l+offset))
    const ivs = Array.from({length:160}, (_,i) => opponentIvs({...opponent,id:'anonymous/ambush-'+i}, 0)).flat()
    assert.deepEqual([Math.min(...ivs),Math.max(...ivs)], [minIv,maxIv])
    a.party.forEach((p,i) => assert.deepEqual(p.ivs,opponentIvs(opponent,i)))
    assert.deepEqual([aiTier(opponent,'ally'),aiTier(opponent,'foe')], ['standard',ai])
    const panel = snapshot(g,dex,sync,1,now)
    const listed = panel.battleBoard.opponents.find(row => row.mode === 'anonymous')
    assert.deepEqual([listed.tier,listed.levelOffset,listed.lossCap,listed.prize],[tier,offset,150,prize])
    const wire = projection()(deskSnapshot(g,dex,[],now),now)
    for (const card of [panel.state.ambush,wire.ambush]) {
      assert.deepEqual([card.tier,card.tierLabel,card.prize,card.tollCap], [tier,label,prize,toll])
    }
    assert.ok(g.lastResult.message.includes(label+' '+opponent.name))
    assert.equal(play(g,{type:'tick'},a.expiresAt).state.wallet.balance,2000-toll)
    const started = begin(g)
    assert.equal(started.battle.opponent.tier,tier)
    const live = projection()(deskSnapshot(started,dex,[],now),now).battle
    assert.deepEqual([live.tier,live.tierLabel,live.prize], [tier,label,prize])
    const won = lastTurn(structuredClone(started),true,2).state
    assert.equal(projection()(deskSnapshot(won,dex,[],now),now).battle.prize,prize)
    assert.deepEqual([won.battle.reward.coins,won.wallet.balance,won.anonymous.coordinates],[prize,2000+prize,5])
    const lost = lastTurn(started,false,2).state
    assert.deepEqual([lost.battle.reward.coinsLost,lost.wallet.balance],[150,1850])

    for (const level of [1,100]) {
      for (const member of Object.values(original.box)) member.level = level
      createAmbush(original,dex,now,randomStream(seed).next)
      assert.ok(original.anonymous.ambush.party.every(p => p.level === Math.max(1,Math.min(100,level+offset))))
    }
  }
})

test('tierless invitations and battles use high terms and old settled wins keep their original payout', () => {
  const g = player()
  createAmbush(g,dex,now,randomStream(4).next)
  delete g.anonymous.ambush.tier
  const a = valid(g).anonymous.ambush
  assert.equal(anonymousOpponent(a).tier,'high')
  assert.equal(play(g,{type:'tick'},a.expiresAt).state.wallet.balance,1850)
  const saved = begin(g)
  delete saved.battle.opponent.tier
  assert.equal(aiTier(valid(saved).battle.opponent,'foe'),'expert')
  assert.equal(snapshot(saved,dex,sync,1,now).battle.tierLabel,'간부')
  const finished = lastTurn(saved,true,2).state
  assert.equal(finished.battle.reward.coins,300)
  finished.battle.reward.coins = 0
  finished.wallet.balance = 2000
  assert.equal(projection()(deskSnapshot(finished,dex,[],now),now).battle.prize,0)
  assert.equal(play(valid(finished),{type:'tick'}).state.wallet.balance,2000)
  for (const invalid of [null, 'boss', 1]) {
    const broken = structuredClone(g)
    broken.anonymous.ambush.tier = invalid
    assert.equal(validateGame(broken),false)
    const battle = structuredClone(saved)
    battle.battle.opponent.tier = invalid
    assert.equal(validateGame(battle),false)
  }
})

test('saved raid parties and reserves keep their issued levels and IVs after balance changes', () => {
  for (const tier of ['mid','high',undefined]) {
    const g = player(), hostage = captive(g)
    createAmbush(g,dex,now,() => tier === 'mid' ? .4 : .9)
    const a = g.anonymous.ambush
    if (!tier) delete a.tier
    const offset = tier === 'mid' ? 1 : 3
    const agents = [...a.reserves, ...a.party.slice(1)]
    agents.forEach((p, i) => {
      p.level = 14 + i + offset
      p.ivs = [tier === 'mid' ? 10 : 16, 31, 25, 28, 30, 29]
    })
    const loaded = valid(JSON.parse(JSON.stringify(g)))
    const released = play(loaded,{type:'anonymous.ransom',uid:hostage.uid,expectedPurchaseSeq:0}).state
    const {opponent,foe} = begin(released).battle
    assert.equal(opponent.tier,tier ?? 'high')
    const stats = p => [p.speciesId,p.level,p.ivs]
    assert.deepEqual(foe.members.map(stats), [agents[1],agents[2],agents[0]].map(stats))
    a.reserves[0].ivs[0] = 0
    assert.equal(validateGame(g),false) // Neither the current nor the previous full spread permits 0 and 31 together.
  }
})

test('ignoring a raid pays the rounded and capped toll once, including an empty wallet, and records it',()=>{
  for(const [balance,toll] of [[0,0],[119,11],[2000,50]]){
    const g=meet(player());g.wallet.balance=balance
    const at=g.anonymous.ambush.expiresAt
    const cleared=play(g,{type:'tick'},at).state
    assert.equal(cleared.wallet.balance,balance-toll);assert.equal(cleared.anonymous.ambush,undefined)
    const message=toll?'어나니머스가 '+toll+'코인을 털어 갔다…':'어나니머스가 떠났어요.'
    assert.ok(cleared.lastResult.message.includes(message))
    const view=snapshot(cleared,dex,sync,1,at)
    assert.ok(view.state.journal.some(row=>row.text===message));assert.ok(view.state.buddyView.reaction.text.includes(message))
    assert.equal(play(cleared,{type:'tick'},at+1).state.wallet.balance,balance-toll)
  }
})
test('loss settles deterministic heads and tails, can encrypt the buddy, caps locked files and survives retries before dismissal',()=>{
  for(const held of [0,3]){
    const g=player()
    for(let i=0;i<held;i++)captive(g,52+i,0)
    const started=begin(meet(g)),seen=new Set();let buddyLocked=false
    for(let seed=0;seed<100 && (seen.size<2 || (!held && !buddyLocked));seed++){
      const result=lastTurn(structuredClone(started),false,seed), s=result.state,b=s.battle,r=b.reward
      const heads=randomStream(b.rng ^ seedFor('anonymous/coin')).next()<.5
      assert.equal(r.coin,heads?'heads':'tails');seen.add(r.coin)
      assert.equal(s.anonymous.losses,1);assert.equal(r.coinsLost,150);assert.equal(s.wallet.balance,1850)
      assert.ok(result.events.some(e=>e.kind==='coin'))
      assert.equal(!!r.stolen,heads && !held)
      if(r.stolen){
        buddyLocked ||= r.stolen===g.buddy;assert.ok(b.ally.members.some(p=>p.uid===r.stolen))
        assert.deepEqual(s.box[r.stolen].encrypted,{takenAt:now});assert.deepEqual(s.party,g.party)
        assert.equal(s.box[r.stolen].friendship,g.box[r.stolen].friendship+1)
        assert.ok(result.events.some(e=>e.kind==='stolen'))
      }
      assert.ok(snapshot(s,dex,sync,1,now).battle.members.length===3)
      assert.deepEqual(play(s,{type:'battle.act',id:b.id,seq:b.seq,action:{type:'auto'}}).state,s)
      assert.deepEqual(lastTurn(structuredClone(started),false,seed).state,s)
      if(r.stolen){
        const returned=play(s,{type:'anonymous.ransom',uid:r.stolen,expectedPurchaseSeq:0}).state
        assert.ok(returned.box[r.stolen]);assert.equal(returned.battle.phase,'lost')
      }
      valid(play(s,{type:'battle.dismiss',id:b.id}).state)
    }
    assert.equal(seen.size,2);if(!held)assert.ok(buddyLocked)
  }
})
test('victory pays the tier prize, rescues every captive and refreshes coordinates',()=>{
  const g=player(), h=captive(g), h2=captive(g,133,30); g.anonymous.coordinates=3
  g.box[g.buddy].level=80
  g.party.pop()
  const started=begin(meet(g)), down=started.battle.ally.members[1]
  down.hp=0; started.battle.foe.seen=[0,1]
  const s=lastTurn(started,true,2)
  const ace=Math.max(...started.battle.foe.members.map(p=>p.level))
  assert.equal(s.state.battle.reward.expPerMember,Math.floor(nextLevelExp(ace)*0.10))
  assert.equal(s.events.some(e=>e.kind==='exp' && e.uid===down.uid),false)
  assert.deepEqual(s.state.battle.reward.rescued,[h.uid,h2.uid]);assert.equal(s.state.battle.reward.coins,150)
  assert.equal(s.state.wallet.balance,2150); assert.equal(encryptedMembers(s.state.box).length,0)
  assert.deepEqual([s.state.box[h.uid].friendship,s.state.box[h2.uid].friendship],[255,40])
  assert.equal(s.state.box[h.uid].form,h.form);assert.deepEqual(s.state.box[h.uid].ivs,h.ivs)
  assert.deepEqual(s.state.party,g.party)
  assert.equal(s.state.anonymous.wins,1);assert.equal(s.state.anonymous.coordinates,5)
  assert.equal(s.events.filter(e=>e.kind==='rescued').length,2)
})
test('ransom uses whole days, capped markup, shiny premium, wallet sequence and fixed substitutes',()=>{
  const g=player(), h=captive(g,774,3), h2=captive(g,52,180), a=meet(g)
  const held=encryptedMembers(a.box)[0]
  assert.deepEqual([0,1,8,20].map(d=>ransomPrice(held,now+d*day)),[420,526,1260,1260])
  assert.equal(ransomPrice({...held,shiny:false},now+day),263)
  const pay={type:'anonymous.ransom',uid:h.uid,expectedPurchaseSeq:0}
  assert.deepEqual(playerAction(pay),pay)
  const locked=play(begin(a),pay).state;assert.equal(locked.wallet.balance,2000);assert.equal(locked.wallet.purchaseSeq,0)
  for(const [balance,seq] of [[419,0],[2000,1]]){
    const state=structuredClone(a);state.wallet.balance=balance
    const s=play(state,{...pay,expectedPurchaseSeq:seq}).state
    assert.equal(s.wallet.balance,balance);assert.equal(encryptedMembers(s.box).length,2)
  }
  const s=play(a,pay).state
  assert.equal(s.wallet.balance,1580);assert.equal(s.wallet.purchaseSeq,1);assert.equal(s.box[h.uid].friendship,0)
  assert.deepEqual(s.anonymous.ambush.party,[a.anonymous.ambush.party[1],a.anonymous.ambush.party[2],a.anonymous.ambush.reserves[0]])
  assert.equal(begin(s).battle.foe.members[0].uid,h2.uid);assert.equal(play(s,pay).state.wallet.balance,1580)
  const bare=structuredClone(a);delete bare.anonymous.ambush.reserves
  valid(bare)
  const replacement=play(bare,pay).state.anonymous.ambush.party
  assert.deepEqual(play(bare,pay).state.anonymous.ambush.party,replacement)
  assert.equal(replacement.length,3);assert.equal(replacement[0].uid,h2.uid)
})
test('a locked buddy keeps its slot but receives no growth, candy, evolution, pickup or affection',()=>{
  const g=player(), uid=g.buddy, p=g.box[uid], other=g.party[1]
  p.level=17; p.friendship=190; p.encrypted={takenAt:now}
  g.anonymous={wins:0,losses:1};g.candies={4:2}
  g.tokenBaseline={coding:0}
  const later=now+3*FRIENDSHIP_MS
  const unchanged=structuredClone(p)
  addExp(p,150);assert.equal(grantBattleExp({},p,150,dex[3]),null)
  let s=play(g,{type:'tick'},later).state
  s=play(s,{type:'done',id:'completed',outcome:'success'},later,()=>0).state
  assert.equal(s.pickups,undefined)
  s=play(s,{type:'tokens',sessions:[{id:'coding',total:15000}]},later).state
  assert.ok(s.box[other].exp>g.box[other].exp)
  assert.deepEqual(evolutionOptions(s,uid,dex),[])
  s=play(s,{type:'evolve',uid,to:5},later).state
  s=play(s,{type:'candy',uid,expectedCount:2},later).state
  assert.equal(s.candies[4],2);assert.deepEqual(s.box[uid],unchanged)
  const panel=snapshot(s,dex,sync,1,later), desk=deskSnapshot(s,dex,[],later)
  assert.ok(roster.noise.includes(panel.state.buddyView.reaction.text))
  assert.equal(desk.lead.name,panel.state.box[uid].encrypted.name)
  const device=projection()(desk,later)
  assert.equal(device.lead.encrypted,true);assert.equal(device.lead.lv,0)
  assert.equal(device.lead.seed,device.party[0].seed)
  const released=play(s,{type:'anonymous.ransom',uid,expectedPurchaseSeq:0},later).state
  assert.equal(released.box[uid].encrypted,undefined);assert.equal(released.buddySince,later)
  assert.equal(snapshot(released,dex,sync,1,later).state.journal[0].text,released.lastResult.message)
  assert.equal(projection()(deskSnapshot(released,dex,[],later),later).keyReceipt.line,released.lastResult.message)
  assert.equal(deskSnapshot(released,dex,[],later+10000).keyReceipt,undefined)
  assert.equal(play(released,{type:'tick'},later+1000).state.box[uid].friendship,180)
  const swapped=play(s,{type:'buddy',uid:other},later).state
  assert.equal(swapped.buddy,other);assert.deepEqual(swapped.box[uid],unchanged)
  assert.deepEqual(play(swapped,{type:'party',uids:[uid]},later).state.party,swapped.party)
  assert.equal(play(swapped,{type:'party',uids:[uid,g.party[2]]},later).state.buddy,g.party[2])
  const working=play(swapped,{type:'tokens',sessions:[{id:'coding',total:25000}]},later).state
  assert.deepEqual(working.box[uid],unchanged);assert.ok(working.box[other].exp>swapped.box[other].exp)
})
test('two eligible members cannot accept a raid and still incur the expiry toll',()=>{
  const g=player();g.party=g.party.slice(0,3);g.box[g.buddy].encrypted={takenAt:now}
  g.anonymous={wins:0,losses:1}
  const a=meet(g), invite=a.anonymous.ambush
  const row=listChallenges(a,dex,now).find(r=>r.mode==='anonymous')
  assert.equal(row.available,false);assert.match(row.reason,/3마리/)
  assert.equal(begin(a).battle,undefined)
  const attempted=play(a,{type:'battle.start',seed:1,opponentId:row.id,uids:g.party}).state
  assert.equal(attempted.battle,undefined);assert.equal(attempted.anonymous.ambush.id,invite.id)
  const expired=play(a,{type:'tick'},invite.expiresAt).state
  assert.equal(expired.wallet.balance,1900);assert.equal(expired.box[g.buddy].encrypted.takenAt,now)
})
test('old detached hostages migrate once on load, preserving the original for compare-and-write',async()=>{
  const g=player(), h=captive(g)
  delete g.box[h.uid];delete h.encrypted
  g.anonymous.hostages=[{pokemon:h,takenAt:now}]
  const original=structuredClone(g)
  assert.equal(validateGame(g),false)
  let writes=0, saved=g
  const session=gameSession({load:async()=>saved,seed:assert.fail,write:async(next,previous)=>{
    assert.deepEqual(previous,original);writes++;saved=structuredClone(next)
  }},dex,()=>{},()=>now)
  const restored=valid(await session.get())
  assert.deepEqual(g,original);assert.deepEqual(restored.box[h.uid],{...h,encrypted:{takenAt:now}})
  assert.deepEqual(restored.party,g.party);assert.ok(!('hostages' in restored.anonymous))
  await session.reload();assert.equal(writes,1)
  const duplicate=structuredClone(g);duplicate.anonymous.hostages.push(duplicate.anonymous.hostages[0])
  assert.equal(validateGame(migrateLegacyHostages(duplicate)),false)
})
test('only unlocked ordinary wild encounters spend coordinates, keeping featured guests at two percent',()=>{
  const g=player();g.anonymous={wins:1,losses:0,coordinates:5}
  const rolls=()=>{const seq=[0,.99,.5,.6,.99];return ()=>seq.shift()??.99}
  assert.equal(play(g,tool,now,rolls()).state.anonymous.coordinates,5)
  g.counters.tools=499
  const pool=[dex[0],dex[149]], mass=ENCOUNTER_CHANCE*(1-ambushChance(g))
  assert.ok(Math.abs(encounterDrawOdds(g,pool,now,40,null)[150]/mass-.05)<1e-10)
  assert.equal(meet(g).anonymous.coordinates,5)
  const s=play(g,tool,now,rolls()).state;assert.ok(s.encounter);assert.equal(s.anonymous.coordinates,4)
  let current=s
  for (const remaining of [3,2,1,0,0]) {
    const at=Math.max(current.encounter.expiresAt,current.cooldownUntil)+1
    current=play(current,{type:'tick'},at).state
    current=play(current,tool,at,rolls()).state
    assert.ok(current.encounter);assert.equal(current.anonymous.coordinates,remaining)
  }
  const guest={featured:[151],event:{boost:{types:[],factor:1}}}
  const eventOdds=encounterDrawOdds(g,[...pool,dex[150]],now,40,guest)
  assert.ok(Math.abs(eventOdds[151]/mass-.02)<1e-10);assert.ok(Math.abs(eventOdds[150]/mass-.01)<1e-10)
})
test('a bonded foe can hesitate on its attack, and tampered invitation or battle ownership is rejected',()=>{
  const g=player();captive(g,52,255)
  const a=meet(g),started=begin(a)
  const corrupt=(from,edit)=>{const v=structuredClone(from);edit(v);assert.equal(validateGame(v),false)}
  corrupt(a,v=>{v.anonymous.ambush.id='ambush-99999'})
  corrupt(a,v=>{v.anonymous.coordinates=6})
  corrupt(a,v=>{v.party.slice(0,3).forEach(uid=>v.box[uid].encrypted={takenAt:now})})
  corrupt(a,v=>{encryptedMembers(v.box)[0].encrypted.takenAt=1.3})
  corrupt(started,v=>{v.box[v.buddy].encrypted={takenAt:now}})
  corrupt(a,v=>{v.anonymous.ambush.party.length=0})
  corrupt(a,v=>{v.anonymous.ambush.party[1].friendship=256})
  corrupt(a,v=>{v.anonymous.ambush.party[1].shiny='yes'})
  corrupt(started,v=>{v.battle.opponent.lines.defeat='다른 대사'})
  corrupt(started,v=>{v.battle.foe.members[0].uid=v.buddy})
  let hesitated=false
  for(let seed=0;!hesitated && seed<100;seed++){
    const s=structuredClone(started);s.battle.rng=seed;s.battle.foe.guardsLeft=0
    const result=play(s,{type:'battle.act',id:s.battle.id,seq:s.battle.seq,action:{type:'guard'}})
    hesitated=result.events.some(e=>e.kind==='hesitate' && e.side==='foe')
    if(hesitated)assert.ok(!result.events.some(e=>e.kind==='attack' && e.side==='foe'))
  }
  assert.ok(hesitated)
})
