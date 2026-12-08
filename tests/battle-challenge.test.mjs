import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import trainers from '../data/trainers.json' with { type: 'json' }
import legends from '../data/legends.json' with { type: 'json' }
import megas from '../data/megas.json' with { type: 'json' }
import { createGame, diagnoseGame, transition, transitionWithEvents, validateGame } from '../src/engine/index.ts'
import { addPokemon, nextLevelExp } from '../src/engine/progression.ts'
import { candidates, legendOpponents, lossCapFor, prizeFor } from '../src/engine/battle/opponents.ts'
import { coveringReserves, finalLegendId } from '../src/engine/battle/legends.ts'
import { aiTier } from '../src/engine/battle/ai.ts'
import { typeEffectiveness } from '../src/engine/battle/rules.ts'
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { typeNames } from '../src/engine/environment.ts'
import { dailyKoDivisor, koExp, MAX_KO_EXP } from '../src/engine/battle/experience.ts'
import { attackCategory, statsFor } from '../src/engine/stats.ts'
import { opponentIvs } from '../src/engine/battle/stats.ts'
import gates from '../data/trainer-species.json' with { type: 'json' }
import { localDay, MAX_DAY_TOKENS } from '../src/engine/shop.ts'
import { isoWeek } from '../src/engine/weekly.ts'
import { applyAction, applyTurn, beginChallenge, creditBattleGauge, DAILY_GAUGE_CAP, dismissBattle, generateTrainers, gymIds,
  leagueOpponents, leagueRunIds, listChallenges, playBattleAction, startBattle } from '../src/engine/battle/index.ts'
import { device, fakeGoogle, legacyDevice } from './save-fixtures.mjs'
import { deskBattleFeed } from '../src/host/desk.ts'
import { projection, spriteKey } from '../desk/bridge/view.mjs'
import { playerAction } from '../src/host/requests.ts'
import { tradeOffer, teamMember } from '../src/multiplayer/trades.ts'
import { upgradeGame } from '../src/save/format.ts'

const at = new Date(2026, 10, 28, 12).getTime(), day = localDay(at)
const nextDay = new Date(2026, 10, 29, 12).getTime(), nextWeek = new Date(2026, 10, 30, 0).getTime()
const trainer = (difficulty, date = day) => 'trainer/' + date + '/' + difficulty
function player(level = 30) {
  const game = createGame(at)
  game.starterId = 1
  for (const id of [1, 52, 7, 4]) addPokemon(game, id, level, at, undefined, undefined, () => .5)
  return game
}
function act(game, move, now = at) {
  return playBattleAction(game, game.battle.id, game.battle.seq, move, dex, now)
}
// Play out the last weak opponent with the real turn reducer. A faster
// opponent can still knock out the lead and force a replacement first.
function lastTurn(game, win, now = at, play = act) {
  const b = structuredClone(game.battle)
  const side = win ? b.foe : b.ally
  for (const member of side.members) member.hp = 0
  side.active = 2
  b[win ? 'ally' : 'foe'].seen = [0,1,2]
  side.members[2].hp = 1
  side.guardsLeft = 0 // Exercise settlement with a finishing hit.
  side.endured = true
  b.phase = 'turn'
  let result = { state: { ...game, battle: b } }
  while (result.state.battle.phase === 'turn') {
    const team = result.state.battle.ally
    // A guard would block the finishing hit, so the losing side attacks from 1 HP too.
    result = play(result.state, team.members[team.active].hp ? { type: 'attack', moveType: team.members[team.active].types[0] } :
      { type: 'replace', slot: team.members.findIndex(member => member.hp > 0) }, now)
    assert.ok(result.state.battle.seq < b.seq + 20)
  }
  assert.equal(result.state.battle.phase, win ? 'won' : 'lost')
  assert.equal(validateGame(result.state), true)
  return result
}
function finish(game, id, win, now = at) {
  const started = beginChallenge(game, id, dex, now, 42)
  assert.notEqual(started, game)
  return lastTurn(started, win, now).state
}

test('league registration locks party changes, acquisitions, trades and training until forfeit', () => {
  const g=player(50)
  g.league={badges:8,eliteWins:0,clears:0}
  const run=beginChallenge(g,leagueRunIds[0],dex,at,15,g.party.slice(1))
  assert.deepEqual(run.league.roster,g.party)
  assert.notStrictEqual(run.league.roster,g.party)
  const boxed=addPokemon(run,133,8,at).uid
  assert.deepEqual(run.party,g.party)
  const uid=g.party[3]
  for (const event of [{type:'party',uids:[...g.party].reverse()},{type:'party',uids:g.party.slice(0,3)},
    {type:'buddy',uid:boxed},{type:'isekai.send',uid}]) {
    const locked=transition(run,playerAction(event),dex,at,()=>.5)
    assert.match(locked.lastResult.message,/리그/)
    assert.deepEqual(locked.party,g.party)
  }
  assert.throws(()=>tradeOffer(run,uid))
  assert.equal(teamMember(run,uid).speciesId,run.box[uid].speciesId)
  const ended=transition(run,playerAction({type:'league.forfeit'}),dex,at,()=>.5)
  assert.equal(ended.battle,undefined)
  assert.deepEqual(ended.league,g.league)
  assert.equal(validateGame(ended),true)
  assert.ok(tradeOffer(ended,uid))
})

test('league selection respects registered UIDs and encryption while other opponents use the party', () => {
  const g=player(50)
  g.league={badges:8,eliteWins:2,clears:0}
  assert.equal(validateGame(g),true)
  assert.deepEqual(beginChallenge(g,leagueRunIds[2],dex,at,1).league.roster,g.party)
  g.league.roster=g.party.slice(1)
  assert.equal(validateGame(g),true)
  assert.equal(beginChallenge(g,leagueRunIds[2],dex,at,1,g.party.slice(0,3)),g)
  assert.deepEqual(beginChallenge(g,leagueRunIds[2],dex,at,1).battle.ally.members.map(p=>p.uid),g.league.roster)
  assert.ok(beginChallenge(g,gymIds[0],dex,at,1,g.party.slice(0,3)).battle)
  g.box[g.party[3]].encrypted={takenAt:at}
  assert.match(listChallenges(g,dex,at).find(r=>r.id===leagueRunIds[2]).reason,/리그를 포기/)
  assert.equal(beginChallenge(g,leagueRunIds[2],dex,at,1),g)
  const unrelated=beginChallenge(g,gymIds[0],dex,at,1)
  assert.equal(transition(unrelated,{type:'league.forfeit'},dex,at,()=>.5).battle.id,unrelated.battle.id)
  delete g.box[g.party[3]].encrypted
  g.league.roster[2]='p-9999'
  assert.equal(validateGame(g),false)
  assert.deepEqual(upgradeGame(g,at).league,{badges:8,eliteWins:0,clears:0})
})

test('starting a challenge and updating its gauge both compare recent tools with this trainer’s baseline', () => {
  const game = player()
  game.recentTools = [...Array(14).fill('shell'), ...Array(6).fill('read')]
  game.toolBaseline = { shell: .7, read: .3, web: 0, agent: 0, write: 0, other: 0 }
  const started = beginChallenge(game, trainer('easy'), dex, at, 42)
  assert.equal(started.battle.toolType, null)
  const updated = transition(started, { type: 'tool', name: 'web.run' }, dex, at, () => .99)
  assert.equal(updated.battle.toolType, 'water')
})

test('legend rotation uses ISO weeks and repeats five fixed pairs, including across New Year', () => {
  const pairs = [['torvalds','hopper'], ['turing','carmack'], ['hinton','lovelace'], ['zuckerberg','satoshi'], ['gates','ritchie']]
  const g = player()
  for (let i = 0; i < 70; i++) {
    const date = new Date(2025, 11, 29 + i, 12).getTime()
    const rows = listChallenges(g, dex, date).filter(r => r.mode === 'legend' && r.id !== finalLegendId)
    assert.deepEqual(rows.map(r => r.id), pairs[Math.floor(i / 7) % 5].map(id => 'legend-' + id))
    for (const row of rows) {
      assert.deepEqual([row.available,row.silhouette,row.reason,row.party], [false,true,'리그를 클리어하면 도전할 수 있어요.',[]])
      assert.equal(beginChallenge(g, row.id, dex, date, 1), g)
    }
  }
})

test('each legend keeps its ace and signature Mega in a stable daily trio at level 100 with perfect IVs', () => {
  const g = player(100)
  g.league = {badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}
  const variety = new Map()
  for (let i = 0; i < 35; i++) {
    const morning = new Date(2025,11,29+i,0).getTime(), night = new Date(2025,11,29+i,23,59).getTime()
    for (const row of listChallenges(g,dex,morning).filter(r => r.mode === 'legend' && r.id !== finalLegendId)) {
      const {ace, pool, mega} = legends.find(l => l.id === row.id)
      assert.ok(row.available && !row.silhouette)
      const ids = row.party.map(p => p.speciesId)
      assert.equal(ids.length,3)
      assert.equal(ids[0],ace)
      assert.equal(new Set(ids).size,3)
      assert.equal(ids[ace===mega ? 0 : 1],mega)
      assert.equal(row.signatureMega,mega)
      assert.ok(ids.slice(1).every(id => id===mega || pool.includes(id)))
      if (!variety.has(row.id)) variety.set(row.id,new Set())
      variety.get(row.id).add(ids.join(','))
      const started = beginChallenge(g,row.id,dex,night,123)
      assert.equal(validateGame(started),true)
      const members = started.battle.foe.members
      assert.deepEqual(members.map(p => p.speciesId),ids)
      for (const p of members) {
        assert.equal(p.level,100)
        assert.deepEqual(p.ivs,[31,31,31,31,31,31])
      }
      if (ace === 493) {
        assert.deepEqual(members[0].typePool,[...new Set(['normal',...members.slice(1).flatMap(p=>p.types)])])
        assert.equal(members[0].activeType,'normal')
      }
    }
  }
  assert.equal(variety.size,10)
  assert.ok([...variety.values()].every(teams=>teams.size>1))
})

test('legend losses permit retries and both weekly wins settle independently of the league streak', () => {
  const g = player(100), sunday = new Date(2026,0,4,23,59).getTime(), monday = new Date(2026,0,5,0,1).getTime()
  g.league = {badges:8,eliteWins:2,clears:1,lastClearWeek:'2025-W52'}
  g.wallet = {balance:5000,purchaseSeq:0,date:localDay(sunday),dayTokens:0}
  const [one,two] = listChallenges(g,dex,sunday).filter(o=>o.mode==='legend')
  const loss = finish(g,one.id,false,sunday)
  assert.deepEqual([loss.battle.reward.coinsLost,loss.wallet.balance,loss.legend],[300,4700,undefined])
  const started = beginChallenge(loss,one.id,dex,sunday,42)
  const win = lastTurn(started,true,monday).state
  assert.deepEqual([win.battle.reward.coins,win.battle.reward.expPerMember,win.battle.reward.friendshipPerMember],[300,undefined,2])
  assert.equal(win.battle.reward.totalExp,0) // The whole team is already level 100.
  assert.equal(win.wallet.balance,5000)
  const known = listChallenges(win,dex,sunday).find(r=>r.id===one.id)
  assert.deepEqual([known.available,known.defeated,known.reason],[false,true,'이번 주에 이미 이겼어요.'])
  const both = finish(win,two.id,true,sunday)
  assert.deepEqual(both.legend,{week:isoWeek(localDay(sunday)),beaten:[one.id,two.id],defeated:[one.id,two.id]})
  assert.deepEqual(both.league,g.league)
  assert.equal(beginChallenge(both,one.id,dex,monday,1),both)
  const next = listChallenges(both,dex,monday).filter(r=>r.mode==='legend' && r.id!==finalLegendId)
  assert.ok(next.every(r=>r.available && !r.defeated))
  const later = finish(both,next[0].id,true,monday)
  assert.deepEqual(later.legend.beaten,[next[0].id])
  const returns = listChallenges(later,dex,new Date(2026,1,2,12).getTime()).filter(r=>r.mode==='legend' && r.id!==finalLegendId)
  assert.ok(returns.every(r=>r.available && r.defeated && !r.silhouette))
})

test('rosters cover shared weaknesses and the league has no universal type weakness', () => {
  for (const row of legends.filter(r=>r.pool)) {
    for (const partner of row.partners ?? [row.mega]) {
      const types = id => id === row.mega ? megas.find(m=>m.speciesId===id && m.stone==='mega').types : dex[id-1].types
      const shared = Object.keys(typeNames).filter(t=>[row.ace,partner].every(id=>typeEffectiveness(t,types(id))>1))
      const picks = coveringReserves(row.ace,partner,row.mega,row.pool.filter(id=>id!==partner))
      assert.ok(picks.length>0)
      for (const id of picks) assert.ok(!shared.length || shared.some(t=>typeEffectiveness(t,types(id))<1),row.id)
    }
  }
  for (const row of leagueOpponents().filter(r=>r.mode!=='gym')) {
    for (const type of Object.keys(typeNames)) {
      const factors=row.party.map(p=>typeEffectiveness(type,dex[p.speciesId-1].types))
      assert.ok(factors.filter(x=>x>1).length<2 || factors.some(x=>x<1),row.id+'/'+type)
    }
  }
})

test('the final trainer requires ten distinct wins, pays once each ISO week and awards the first-win title', () => {
  const game=player(100), ids=legends.filter(row=>row.pair!==undefined).map(row=>row.id)
  const sunday=new Date(2026,0,4,23,59).getTime(), monday=new Date(2026,0,5,0,1).getTime()
  game.league={badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}
  game.legend={week:'2026-W01',beaten:[],defeated:ids.slice(1)}
  game.wallet={balance:5000,purchaseSeq:0,date:localDay(sunday),dayTokens:0}
  assert.equal(beginChallenge(game,finalLegendId,dex,sunday,1),game)
  assert.equal(validateGame({...game,legend:{...game.legend,defeated:[...game.legend.defeated,finalLegendId]}}),false)
  game.legend.defeated=ids
  game.legend.beaten=ids.slice(0,2)
  const start=beginChallenge(game,finalLegendId,dex,sunday,1)
  assert.equal(validateGame(start),true)
  assert.deepEqual(start.battle.foe.members.map(m=>[m.speciesId,m.level,m.friendship,...m.ivs]),
    [493,483,717].map(id=>[id,100,255,31,31,31,31,31,31]))
  assert.equal(aiTier(start.battle.opponent,'foe'),'expert')
  const loss=lastTurn(start,false,sunday).state
  assert.equal(loss.battle.reward.coinsLost,300)
  const play=(state,action,now)=>transitionWithEvents(state,{type:'battle.act',id:state.battle.id,seq:state.battle.seq,action},dex,now,()=>.9)
  const win=lastTurn(beginChallenge(loss,finalLegendId,dex,sunday,42),true,sunday,play).state
  assert.equal(win.battle.reward.coins,1000)
  assert.deepEqual(win.legend.beaten,[...ids.slice(0,2),finalLegendId])
  assert.equal(win.achievements.unlocked['minimax-1'],sunday)
  assert.equal(beginChallenge(win,finalLegendId,dex,sunday,9),win)
  const again=lastTurn(beginChallenge(win,finalLegendId,dex,monday,42),true,monday,play).state
  assert.equal(again.battle.reward.coins,1000)
  assert.deepEqual(again.legend.beaten,[finalLegendId])
  assert.deepEqual(again.legend.defeated,ids)
  assert.equal(again.legend.finalDefeated,true)
  assert.equal(again.achievements.unlocked['minimax-1'],sunday)
})

test('legacy signed saves load and active legend battles resume with strictly bounded progress', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env), old = await pc.save.load()
  assert.ok(!Object.hasOwn(old,'legend'))
  const date = new Date(2026,0,5,9).getTime()
  const g = {...old,league:{badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}}
  const id = 'legend-turing', other = 'legend-carmack'
  const started = beginChallenge(g,id,dex,date,123)
  const legacyOpponent = legendOpponents(localDay(date),false).find(r=>r.id===id)
  const legacyBattle = startBattle({id:started.battle.id,ally:started.battle.ally.members,opponent:legacyOpponent,seed:123},dex)
  const oldBattle = {...started,battle:{...legacyBattle,startedDay:localDay(date)}}
  assert.equal(validateGame(oldBattle),true)
  assert.equal(validateGame(act(oldBattle,{type:'auto'},date).state),true)
  const turn = act(started,{type:'auto'},date).state
  await pc.save.write(turn,old)
  const restored = await device(env,pc.host).save.load()
  assert.deepEqual(restored,turn)
  assert.deepEqual(act(restored,{type:'auto'},date),act(turn,{type:'auto'},date))
  const progress = {week:'2026-W02',beaten:[other],defeated:[other]}
  assert.equal(validateGame({...turn,legend:progress}),true)
  for (const invalid of [{week:'2025-W53'},{week:'2026-W00'},{week:7},{surprise:true},
    {beaten:[other,other]}, {beaten:[other,id,'unknown']}, {beaten:['legend-hopper'],defeated:['legend-hopper']},
    {defeated:[]},{defeated:[other,other]},{defeated:[other,'unknown']},{defeated:'unknown'},
    {beaten:[id],defeated:[id]}]) {
    assert.equal(validateGame({...turn,legend:{...progress,...invalid}}),false,JSON.stringify(invalid))
  }
  const invalidBattle = structuredClone(turn)
  invalidBattle.battle.opponent.id = 'legend-hopper'
  assert.equal(validateGame(invalidBattle),false)
})

test('a signed Hopper encounter with the former signature and daily reserve resumes and settles', async () => {
  const env=fakeGoogle(), pc=legacyDevice(env), old=await pc.save.load()
  const date=new Date(2025,11,29,12).getTime(), day=localDay(date), id='legend-hopper'
  const game={...old,league:{badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}}
  const begun=beginChallenge(game,id,dex,date,25)
  const pool=[795,794,637,145,988,994,596], roll=randomStream(seedFor(day+'/'+id)).next
  const party=[649,212,pool[Math.floor(roll()*pool.length)]].map(speciesId=>({speciesId,level:100,friendship:255}))
  const opponent={...begun.battle.opponent,signatureMega:212,party}
  const battle=startBattle({id:begun.battle.id,ally:game.party.slice(0,3).map(uid=>game.box[uid]),opponent,seed:25},dex)
  const saved={...begun,battle:{...battle,startedDay:day}}
  await pc.save.write(saved,old)
  const resumed=await device(env,pc.host).save.load()
  assert.deepEqual(resumed,saved)
  assert.equal(diagnoseGame(act(resumed,{type:'auto'},date).state),null)
  assert.equal(lastTurn(resumed,false,date).state.battle.phase,'lost')
  const wrong=structuredClone(resumed)
  wrong.battle.opponent.signatureMega=718
  assert.equal(validateGame(wrong),false)
})

test('Lovelace uses her signature before a finishing ultimate even when both fighters can survive normal attacks', () => {
  const member = speciesId => ({speciesId,level:100,friendship:255,ivs:Array(6).fill(31)})
  const opponent = legendOpponents('2026-01-15').find(o=>o.id==='legend-lovelace')
  const battle = startBattle({id:'last-ultimate',seed:55,ally:[member(888)],opponent:{...opponent,party:[member(719)]}},dex)
  battle.ally.members[0].hp = 110
  const normal = applyAction(battle,{type:'auto'},dex)
  assert.equal(normal.state.phase,'turn')
  assert.ok(!normal.events.some(e=>e.kind==='mega'))
  battle.foe.gauge = 100
  const finish = applyAction(battle,{type:'auto'},dex)
  assert.equal(finish.state.phase,'lost')
  assert.deepEqual(finish.events.filter(e=>e.side==='foe').map(e=>e.kind),['mega','ultimate','lost'])
})

test('all ten signatures spend their Mega at low HP, keep its stats across switches and revert at battle end', () => {
  for (let week=0; week<5; week++) {
    const date = new Date(2025,11,29+week*7,12).getTime()
    const game = {...player(100),league:{badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}}
    for (const opponent of legendOpponents(localDay(date))) {
      const start = beginChallenge(game,opponent.id,dex,date,14)
      const slot = opponent.party.findIndex(p=>p.speciesId===opponent.signatureMega)
      start.battle.foe.members[slot].hp = Math.floor(start.battle.foe.members[slot].maxHp / 3)
      const first = applyTurn(start.battle,{ally:{type:'guard'},foe:slot ? {type:'switch',slot} : {type:'guard'}},dex)
      const form = megas.find(f=>f.speciesId===opponent.signatureMega && f.stone==='mega')
      const fighter = first.state.foe.members[slot]
      const events = first.events.filter(e=>e.kind==='mega')
      assert.equal(events.length,1)
      assert.deepEqual([events[0].side,events[0].incoming.name],['foe',form.name])
      assert.deepEqual(fighter.stats,statsFor(form,100,fighter.ivs))
      assert.deepEqual(fighter.types,form.types)
      assert.equal(events[0].incoming.ability,form.ability ?? undefined)
      if (form.ability === 'trace') {
        assert.equal(fighter.traced,true)
        assert.equal(fighter.ability,first.state.ally.members[first.state.ally.active].ability)
      } else assert.equal(fighter.ability,form.ability ?? undefined)
      const evolved = {...start,battle:first.state,battleGauge:first.state.ally.gauge}
      assert.equal(diagnoseGame(evolved),null,opponent.id)
      const desk = deskBattleFeed(dex)
      desk.publish(evolved,start,false,first.events)
      const view = projection()(desk.snapshot(evolved,[]),date).battle
      for (const p of [view.foe,view.turn.events.find(e=>e.kind==='form').incoming]) {
        assert.deepEqual([p.name,p.art,p.baseArt],[form.name,spriteKey({speciesId:form.pokemonId-8500},2),spriteKey({speciesId:form.speciesId},2)])
      }
      const turn = (state,slot) => applyTurn(state,{ally:{type:'switch',slot:(state.ally.active+1)%3},foe:{type:'switch',slot}},dex)
      const away = turn(first.state,(slot+1)%3)
      const back = turn(away.state,slot)
      assert.equal(back.state.foe.members[slot].mega,'mega')
      assert.ok(!back.events.some(e=>e.kind==='mega'))
      const reverted = lastTurn(evolved,false,date).state.battle.foe.members[slot]
      assert.equal(reverted.mega,undefined)
      assert.equal(reverted.traced,undefined)
      const invalid = structuredClone(evolved)
      invalid.battle.opponent.signatureMega=25
      assert.equal(validateGame(invalid),false)
    }
  }
})

test('daily generator uses distinct jobs and names, preferred types and reachable evolution stages', () => {
  assert.ok(new Set(trainers.names).size >= 40)
  assert.ok(new Set(trainers.jobs.map(j => j.name)).size >= 24)
  for (const job of trainers.jobs) {
    assert.ok(job.types.length >= 1 && job.types.length <= 3)
    assert.ok(['greeting', 'victory', 'defeat'].every(k => job.lines[k]?.length))
  }
  const generated = generateTrainers(day, [12, 15, 18], dex)
  assert.deepEqual(generated, generateTrainers(day, [12, 15, 18], dex))
  assert.deepEqual(generated.map(row => row.party.map(p => p.level)), [[9,12,15], [12,15,18], [14,17,20]])
  assert.deepEqual(generateTrainers(day, [1, 1, 1], dex).map(row => row.party[0].level), [1, 1, 3])
  assert.deepEqual(generateTrainers(day, [100, 100, 100], dex).map(row => row.party[0].level), [97, 100, 100])
  const variety = new Set(), jobs = new Set()
  const incoming = new Map()
  for (const species of dex) for (const rule of species.evolvesTo) {
    const edges = incoming.get(rule.to) ?? []
    edges.push(rule)
    incoming.set(rule.to, edges)
  }
  for (let n = 1; n <= 31; n++) {
    const date = '2026-12-' + String(n).padStart(2, '0')
    const lineup = generateTrainers(date, [n, n + 1, n + 2], dex)
    assert.equal(new Set(lineup.map(row => row.name)).size, 3)
    assert.equal(new Set(lineup.map(row => row.className)).size, 3)
    for (const row of lineup) {
      variety.add(row.name + row.className)
      jobs.add(row.className)
      assert.ok(trainers.jobs.find(j => j.name === row.className).types.includes(row.theme))
      assert.equal(row.party.length, 3)
      for (const { speciesId, level } of row.party) {
        const species = dex[speciesId - 1], eligible = rule => rule.level <= level && rule.friendship <= 70 + 3 * level
        assert.ok(species.types.includes(row.theme))
        assert.equal(species.special, false)
        assert.ok(species.baseStage || incoming.get(speciesId).some(eligible))
        assert.ok(!species.evolvesTo.some(rule => eligible(rule) && !gates.minLevel.some(g => g.speciesIds.includes(rule.to) && g.level > level)))
      }
    }
  }
  assert.ok(variety.size > 75 && jobs.size >= 22)
})

test('all 36 jobs draw three eligible teammates at levels 10, 20, 30 and 50', () => {
  assert.equal(new Set(trainers.jobs.map(job => job.id)).size, 36)
  const levels = [10, 20, 30, 50]
  const remaining = new Set(trainers.jobs.flatMap(job => job.types.map(type => job.name + '/' + type)))
  const floor = new Map(gates.minLevel.flatMap(group => group.speciesIds.map(id => [id, group.level])))
  for (let d = 0; d < 1500 && remaining.size; d++) {
    const seed = new Date(Date.UTC(2026, 0, d + 1)).toISOString().slice(0, 10)
    const row = generateTrainers(seed, [10, 10, 10], dex)[1]
    if (!remaining.delete(row.className + '/' + row.theme)) continue
    for (const level of levels) {
      const eligible = candidates(dex, level)
      const normal = generateTrainers(seed, [level, level, level], dex)[1]
      assert.equal(normal.className, row.className)
      assert.equal(normal.theme, row.theme)
      assert.equal(new Set(normal.party.map(p => p.speciesId)).size, 3)
      for (const slot of normal.party) {
        assert.equal(slot.level, level)
        assert.ok(level >= (floor.get(slot.speciesId) ?? 1))
        assert.ok(eligible.some(s => s.id === slot.speciesId && s.types.includes(normal.theme)))
      }
    }
  }
  assert.deepEqual([...remaining], [], 'preferred job/type pairs missing from actual generated parties')
})

test('work gauge uses tool hooks and independent token high-water deltas without changing rolls', () => {
  let g = player()
  const snapshot = structuredClone(g)
  const event = (type, props) => { g = transition(g, { type, ...props }, dex, at, () => 0.99) }
  const tokens = total => event('tokens', { sessions: [{ id: 's', total }] })
  tokens(100)
  assert.equal(g.battleGauge ?? 0, 0)
  tokens(6099)
  tokens(10100)
  assert.equal(g.battleGauge, 1)
  tokens(10100)
  tokens(500)
  tokens(10100)
  assert.equal(g.battleGauge, 1)
  event('tool', { name: 'Read' })
  assert.equal(g.battleGauge, 3)
  g.wallet.dayTokens = MAX_DAY_TOKENS
  tokens(20100)
  assert.equal(g.battleGauge, 4)
  g = beginChallenge(g, trainer('normal'), dex, at, 0)
  const before = g.battle
  event('tool', { name: 'Read' })
  assert.equal(g.battle.ally.gauge, 6)
  assert.equal(g.battle.toolType, 'grass')
  assert.equal(g.battle.seq, before.seq + 1)
  assert.equal(before.ally.gauge, 4)
  g = act(g, { type: 'guard' }).state
  assert.equal(g.battleGauge, 21)
  assert.equal(g.battleGaugeCredit.earned, 6)
  assert.equal(validateGame(g), true)
  assert.ok(!Object.hasOwn(snapshot, 'battleGauge'))
})

test('trainer preview follows the first three; selected team determines the actual ordered levels', () => {
  const game = player()
  for (const [i, level] of [43,27,27,8].entries()) game.box[game.party[i]].level = level
  const row = listChallenges(game, dex, at).find(r => r.id === trainer('normal'))
  assert.deepEqual(row.party.map(p => p.level), [27,27,43])
  assert.deepEqual(beginChallenge(game, row.id, dex, at, 9).battle.foe.members.map(p => p.speciesId), row.party.map(p => p.speciesId))
  const chosen = [game.party[1],game.party[0],game.party[3]]
  const battle = beginChallenge(game, row.id, dex, at, 9, chosen).battle
  assert.deepEqual(battle.foe.members.map(p => p.level), [8,27,43])
  assert.deepEqual(battle.ally.members.map(p => p.uid), chosen)
  for (const field of ['id','name','className','theme']) assert.equal(battle.opponent[field],row[field])
})

test('curated floors apply to every eligible slot and leave pre-evolutions available', () => {
  for (const level of [1,10,19,20,30,34,35,49,50,100]) {
    const pool = new Set(candidates(dex, level).map(p => p.id))
    for (const gate of gates.minLevel.filter(g => g.level > level)) {
      for (const id of gate.speciesIds) assert.ok(!pool.has(id), dex[id-1].name + ' at ' + level)
    }
    if (level >= 50) for (const id of [987,992,1006]) assert.ok(pool.has(id))
    for (const id of [793,799,804]) assert.ok(!pool.has(id))
  }
  assert.ok(candidates(dex, 49).some(p => p.id === 444))
  assert.ok(candidates(dex, 50).some(p => p.id === 445))
})

test('a KO level-up evolves the finisher on the same saved turn and the evolved fighter takes the next turn', () => {
  const game = player(15), [lead, reserve, down, outside] = game.party
  game.research = {date:day,bonusClaimed:false,tasks:['evolve','newDex','success'].map(kind =>
    ({kind,id:day+'/'+kind,params:{},progress:0,target:kind==='success'?2:1,claimed:false}))}
  game.box[lead].exp = nextLevelExp(15, 1) - 1
  game.box[down].exp = nextLevelExp(15, game.box[down].speciesId) - 1
  const started = beginChallenge(game, trainer('normal'), dex, at, 7, [reserve,lead,down])
  const b = started.battle
  b.phase = 'turn'
  b.ally.active = 1
  b.foe.seen = [0,1,2]
  b.ally.members[2].hp = 0
  b.foe.members[0].hp = 1
  b.foe.guardsLeft = 0 // A low-HP AI guard would now block the finishing hit.
  b.turns = b.seq = 50 // Keep the finisher in this controlled KO fixture.
  const original = structuredClone(started)
  const action = {type:'battle.act', id:b.id, seq:b.seq, action:{type:'attack', moveType:'grass'}}
  const result = transitionWithEvents(started, action, dex, at, () => 0.9)
  const {state, events} = result
  const gains = events.filter(e => e.kind === 'exp')
  assert.deepEqual(gains.map(e => [e.uid,e.amount,e.leveledUp]), [[lead,496,true],[reserve,248,false]])
  const evolution = events[events.indexOf(gains[0]) + 1]
  const sentOut = events.findIndex(e => e.kind === 'switch')
  assert.deepEqual(events.slice(events.findIndex(e => e.kind === 'faint') + 1, sentOut), [gains[0],evolution,gains[1]])
  assert.deepEqual([evolution.kind,evolution.side,evolution.uid,evolution.from,evolution.line],
    ['evolve','ally',lead,'이상해씨','오잉!? 이상해씨가 이상해풀로 진화했다!'])
  assert.equal(events[sentOut+1].ability,'intimidate')
  const desk = deskBattleFeed(dex)
  desk.publish(state,started,false,events)
  const wire = projection()(desk.snapshot(state,[]),at).battle.turn.events
  assert.deepEqual(wire.at(-1),{kind:'ability',line:events[sentOut+1].line})
  assert.equal(gains[0].level,16)
  assert.equal(gains[0].exp,495)
  assert.equal(gains[0].nextLevelExp,nextLevelExp(16, 2))
  assert.ok(state.battle.log.includes(gains[0].levelLine))
  assert.equal(state.battle.ally.members[1].level,16)
  const fighter = state.battle.ally.members[1]
  assert.deepEqual(fighter.stats, statsFor(dex[1], 16, game.box[lead].ivs))
  assert.deepEqual([fighter.speciesId,fighter.name,fighter.types,fighter.category], [2,'이상해풀',dex[1].types,attackCategory(dex[1])])
  assert.deepEqual(evolution.incoming,{speciesId:2,name:'이상해풀',types:dex[1].types,level:16,hp:fighter.hp,maxHp:fighter.maxHp,
    ability:'overgrow',abilityName:'심록',exp:495,nextLevelExp:585})
  assert.equal(fighter.maxHp, fighter.stats[0])
  const damage = events.filter(e => e.side === 'foe').reduce((sum,e) => sum + (e.damage ?? 0), 0)
  assert.equal(fighter.hp, b.ally.members[1].hp - damage + fighter.maxHp - b.ally.members[1].maxHp)
  assert.equal(state.box[lead].speciesId,2)
  assert.equal(state.dex[2],'caught')
  assert.deepEqual(state.research.tasks.map(t=>t.progress),[1,1,0])
  assert.deepEqual(state.battle.log.slice(-6),[gains[0].line,gains[0].levelLine,evolution.line,gains[1].line,events[sentOut].line,events[sentOut+1].line])
  assert.ok(act(state,{type:'attack',moveType:'grass'}).events.some(e => e.kind === 'attack' && e.line.startsWith('이상해풀의 공격!')))
  assert.deepEqual(state.box[down],game.box[down])
  assert.deepEqual(state.box[outside],game.box[outside])
  assert.deepEqual(started,original)
  assert.ok(validateGame(JSON.parse(JSON.stringify(state))))
  assert.deepEqual(transitionWithEvents(state,action,dex,at,()=>0),{state,events:[]})
  const lost = lastTurn(state,false)
  assert.equal(lost.reward.totalExp,744)
  assert.equal(lost.reward.levelsGained,1)
  assert.equal(lost.state.box[lead].speciesId,2)
  assert.equal(lost.state.box[lead].exp,495)
  assert.equal(lost.state.journal.filter(e=>e.kind==='evolved' && e.speciesId===2).length,1)
})

test('only surviving members earn the final KO, with no victory EXP and friendship for every participant', () => {
  const g = player(20), [lead, down, reserve] = g.party
  g.box[reserve].exp = nextLevelExp(20, 7) - 1
  const started = beginChallenge(g, trainer('normal'), dex, at, 42)
  started.battle.ally.members[1].hp = 0
  started.battle.foe.seen = [0,1,2]
  const {state, reward, events} = lastTurn(started, true)
  const gains = events.filter(e => e.kind === 'exp')
  assert.deepEqual(gains.map(e => [e.uid,e.amount]), [[lead,349],[reserve,174]])
  assert.deepEqual([reward.expPerMember,reward.totalExp,reward.levelsGained], [undefined,523,1])
  assert.deepEqual([state.box[reserve].level,state.box[reserve].exp], [21,173])
  const evolved = events[events.indexOf(gains.at(-1)) + 1]
  assert.deepEqual([evolved.kind,evolved.uid,evolved.from,evolved.incoming.speciesId],['evolve',reserve,'꼬부기',8])
  assert.equal(events.at(-1).kind,'won')
  assert.equal(state.battle.ally.members[2].speciesId,8)
  assert.equal(state.box[down].exp,g.box[down].exp)
  for (const uid of [lead,down,reserve]) assert.equal(state.box[uid].friendship, g.box[uid].friendship + 2)
})

test('chained evolutions update the Arceus pool and each desk sprite, while eligible Eevee keeps its branches', () => {
  const game = player(35), fire = game.box[game.party[3]], arceus = addPokemon(game,493,35,at), eevee = addPokemon(game,133,35,at)
  eevee.friendship = 255
  for (const p of [fire,eevee]) p.exp = nextLevelExp(35, p.speciesId) - 1
  const started = beginChallenge(game,gymIds[0],dex,at,7,[fire.uid,eevee.uid,arceus.uid])
  const b = started.battle
  b.turns = b.seq = 50
  b.foe.guardsLeft = 0
  b.foe.endured = true
  b.foe.members[0].hp = 1
  const {state,events} = act(started,{type:'attack',moveType:'fire'})
  const stages = events.filter(e=>e.kind==='evolve')
  assert.deepEqual(stages.map(e=>[e.from,e.incoming.name,e.incoming.types]),
    [['파이리','리자드',['fire']],['리자드','리자몽',['fire','flying']]])
  assert.equal(stages[0].line,'오잉!? 파이리가 리자드로 진화했다!')
  assert.deepEqual(events.slice(events.findIndex(e=>e.kind==='exp')+1,events.indexOf(stages[1])+1),stages)
  assert.deepEqual(state.battle.ally.members[2].typePool,['normal','fire','flying'])
  assert.equal(state.box[eevee.uid].level,36)
  assert.equal(state.box[eevee.uid].speciesId,133)
  assert.ok(validateGame(state))
  const desk = deskBattleFeed(dex)
  desk.publish(state,started,false,events)
  const wire = projection()(desk.snapshot(state,[]),at).battle.turn
  for (const stage of stages) {
    const {line,incoming:p} = stage
    assert.deepEqual(wire.events.find(e=>e.line===line),{kind:'switch',line,side:'ally',
      incoming:{art:spriteKey(p,7),name:p.name,lv:p.level,hp:p.hp,maxHp:p.maxHp}})
  }
})

test('a regional reserve evolves during battle and Arceus retains its ghost type', () => {
  const game = player(37), coral = addPokemon(game,222,37,at,'가라르의 모습',true), arceus = addPokemon(game,493,37,at)
  coral.exp = nextLevelExp(37, coral.speciesId)-1
  const started = beginChallenge(game,gymIds[0],dex,at,7,[game.party[3],coral.uid,arceus.uid])
  const b = started.battle
  b.turns = b.seq = 50
  b.foe.guardsLeft = 0
  b.foe.endured = true
  b.foe.members[0].hp = b.ally.members[1].hp = 1
  b.foe.seen = [0,1,2]
  b.ally.members[2].activeType = 'ghost'
  const {state,events} = act(started,{type:'attack',moveType:'fire'})
  const stage = events.find(e=>e.kind==='evolve')
  assert.deepEqual([stage.uid,stage.incoming.speciesId,stage.incoming.shiny],[coral.uid,864,true])
  assert.equal(stage.incoming.hp,1 + stage.incoming.maxHp - b.ally.members[1].maxHp)
  assert.deepEqual(state.battle.ally.members[2].typePool,['normal','fire','ghost'])
  assert.equal(state.battle.ally.members[2].activeType,'ghost')
  assert.ok(validateGame(state))
  const desk = deskBattleFeed(dex)
  desk.publish(state,started,false,events)
  const wire = projection()(desk.snapshot(state,[]),at).battle
  assert.deepEqual(wire.turn.events.find(e=>e.line===stage.line),{kind:'evolve',line:stage.line})
  assert.equal(wire.ally.name,'파이리')
})

test('six evolution stages on the final KO fit the desk turn buffer in order', () => {
  const game = player(35), team = [game.party[3],game.party[0],game.party[2]]
  for (const uid of team) game.box[uid].exp = nextLevelExp(35, game.box[uid].speciesId)-1
  const started = beginChallenge(game,gymIds[0],dex,at,7,team)
  const {state,events} = lastTurn(started,true)
  const stages = events.filter(e=>e.kind==='evolve')
  assert.equal(stages.length,6)
  assert.equal(events.filter(e=>e.kind==='exp' && e.levelLine).length,3)
  const desk = deskBattleFeed(dex)
  desk.publish(state,started,false,events)
  const wire = projection()(desk.snapshot(state,[]),at).battle.turn.events
  assert.ok(wire.length<=16)
  assert.deepEqual(wire.filter(e=>stages.some(s=>s.line===e.line)).map(e=>[e.kind,e.line]),
    stages.map(s=>[s.uid===team[0]?'switch':'evolve',s.line]))
  assert.equal(wire.at(-1).kind,'won')
})

test('post-battle friendship can still evolve a fainted participant and the result roster shows it at zero HP', () => {
  const game = player(20), vulpix = addPokemon(game,37,20,at)
  vulpix.friendship = 78
  const started = beginChallenge(game,trainer('normal'),dex,at,42,[game.buddy,vulpix.uid,game.party[2]])
  started.battle.ally.members[1].hp = 0
  started.battle.foe.seen = [0,1]
  const {state,events} = lastTurn(started,true)
  assert.equal(events.some(e=>(e.kind==='exp' || e.kind==='evolve') && e.uid===vulpix.uid),false)
  assert.equal(state.box[vulpix.uid].speciesId,38)
  assert.deepEqual([state.battle.ally.members[1].speciesId,state.battle.ally.members[1].hp],[38,0])
})

test('a KO on a voluntary switch awards experience for the incoming battler level', () => {
  const g = beginChallenge(player(30),gymIds[0],dex,at,4)
  const ally = [g.party[2],g.party[0],g.party[1]].map(uid => ({...g.box[uid],ivs:Array(6).fill(15)}))
  const party = [[4,20],[3,35],[4,20]].map(([speciesId,level])=>({speciesId,level,ivs:Array(6).fill(15)}))
  const b = startBattle({id:g.battle.id,seed:4,gauge:100,ally,opponent:{...g.battle.opponent,party}},dex)
  Object.assign(b,{phase:'turn',startedDay:day,toolType:'water'})
  b.foe.members[1].hp = 13
  b.ally.seen = [0,1]
  g.battle = b
  g.battleGauge = 100
  const {state,events} = act(g,{type:'ultimate'})
  assert.deepEqual(events.slice(0,3).map(e=>e.kind), ['switch','ultimate','faint'])
  assert.equal(events[0].incoming.level,35)
  const expected = koExp(dex[3-1].baseExp,35,30,true)
  assert.equal(events.find(e=>e.kind==='exp').amount,expected)
  assert.ok(validateGame(state))
})

test('three full-share level 100 KOs fit the saved member total', () => {
  let g = player(80)
  const uids = [g.party[2],g.party[0],g.party[1]]
  g = beginChallenge(g,gymIds[0],dex,at,4,uids)
  const party = Array.from({length:3},()=>({speciesId:213,level:100}))
  const b = startBattle({id:g.battle.id, seed:4, ally:uids.map(uid=>g.box[uid]), opponent:{...g.battle.opponent,party}},dex)
  Object.assign(b,{phase:'turn',startedDay:day})
  b.ally.seen = [0,1,2]
  b.foe.guardsLeft = 0
  b.foe.endured = true
  for (const foe of b.foe.members) foe.hp = 1
  g.battle = b
  const amounts = []
  for (let i = 0; i < 3; i++) {
    const {state,events} = act(g,{type:'attack',moveType:'water'})
    g = state
    assert.ok(validateGame(g))
    amounts.push(...events.filter(e=>e.kind==='exp' && e.uid===uids[0]).map(e=>e.amount))
  }
  assert.equal(g.battle.phase,'won')
  assert.deepEqual(amounts,[6820,6820,6820])
  assert.equal(g.battle.ally.members[0].earnedExp,20460)
  const invalid = structuredClone(g)
  invalid.battle.ally.members[0].earnedExp = 3 * MAX_KO_EXP + 1
  invalid.battle.reward.totalExp = invalid.battle.ally.members.reduce((sum,p)=>sum+(p.earnedExp ?? 0),0)
  assert.equal(validateGame(invalid),false)
})

test('daily KO shares diminish on KOs 19 and 37 independently of coding EXP', () => {
  for (const rawExp of [0,600,20_000]) {
    const g = player()
    g.daily.rawExp = rawExp
    assert.deepEqual(Array.from({length:38},()=>koExp(100,20,20,true,dailyKoDivisor(g,day))),
      [...Array(18).fill(601), ...Array(18).fill(300), 120, 120])
    assert.equal(g.trainerDay.kos,36)
    assert.equal(dailyKoDivisor(g,day),5)
    assert.equal(dailyKoDivisor(g,localDay(nextDay)),1)
    assert.equal(dailyKoDivisor(g,day),5)
    assert.deepEqual(g.trainerDay,{date:localDay(nextDay),results:{},kos:1})
  }
  assert.equal(koExp(100,20,20,true),601)
  assert.equal(koExp(200,20,20,true),1201)
  assert.equal(koExp(100,20,20,false),300)
})

test('each trainer and league opponent awards the new prize and retains its own loss cap', () => {
  const rewards = opponent => [prizeFor(opponent), lossCapFor(opponent)]
  assert.deepEqual(generateTrainers(day,[30,30,30],dex).map(rewards), [[50,30],[100,60],[160,100]])
  assert.deepEqual(leagueOpponents().map(rewards), [
    [80,40], [100,50], [120,60], [140,70], [160,80], [180,90], [200,100], [220,110],
    [200,140], [200,140], [200,140], [200,140], [300,200],
  ])
})

test('money loss rounds down and is capped by opponent, first badges pay once, and terminal retries never charge again', () => {
  for (const [id, balance, amount] of [[trainer('easy'),0,0], [trainer('normal'),9,0], [trainer('hard'),101,10],
    [trainer('easy'),10_000,30], [gymIds[7],10_000,110], [leagueRunIds[0],10_000,140], [leagueRunIds[4],10_000,200]]) {
    const game = player(70)
    game.league = {badges:8,eliteWins:id === leagueRunIds[4] ? 4 : 0,clears:0}
    game.wallet = {date:day,balance,purchaseSeq:0,dayTokens:0}
    const started = beginChallenge(game,id,dex,at,42)
    const {state,reward,events} = lastTurn(started,false)
    assert.deepEqual([reward.coins,reward.coinsLost,state.wallet.balance], [0,amount,balance - amount])
    assert.equal(events.filter(e => e.kind === 'coinsLost').length,Number(amount > 0))
    assert.strictEqual(act(state,{type:'auto'}).state,state)
    assert.equal(game.wallet.balance,balance)
  }
  const first = finish(player(75),gymIds[0],true)
  assert.equal(first.battle.reward.coins,80)
  const repeat = finish(first,gymIds[0],true)
  assert.equal(repeat.wallet.balance,80)
  assert.equal(repeat.battle.reward.expPerMember,undefined)
  assert.ok(repeat.battle.reward.totalExp > 0)
})

test('previous signed battle shapes stay valid and new guard, payout and training fields are bounded', () => {
  const g = beginChallenge(player(),trainer('easy'),dex,at,42)
  delete g.battle.ally.guardsLeft
  delete g.battle.foe.guardsLeft
  assert.ok(validateGame(g))
  assert.equal(act(g,{type:'guard'}).state.battle.ally.guardsLeft,1)
  const end = lastTurn(g,true).state
  const legacy = structuredClone(end)
  legacy.battle.reward = {coins:30,expPerMember:64,friendshipPerMember:2}
  for (const p of legacy.battle.ally.members) { delete p.earnedExp; delete p.levelsGained }
  delete legacy.trainerDay.kos
  assert.ok(validateGame(legacy))
  for (const mutate of [
    x => x.battle.ally.guardsLeft = -1, x => x.battle.foe.guardsLeft = 3, x => x.trainerDay.kos = 37,
    x => x.battle.reward.expPerMember++,
    x => x.battle.reward.totalExp++, x => x.battle.reward.levelsGained++, x => x.battle.reward.coins = 51,
    x => x.battle.reward.coinsLost = 1, x => x.battle.ally.members[0].earnedExp = 999999,
  ]) {
    const invalid = structuredClone(end)
    mutate(invalid)
    assert.equal(validateGame(invalid),false)
  }
})

test('opponent IVs are per slot and invitation, repeatable across battle seeds, within every difficulty range', () => {
  const game = player(70)
  for (const [id, min, max] of [[trainer('easy'),0,15], [trainer('normal'),8,23], [trainer('hard'),16,31],
    [gymIds[0],20,31], [leagueRunIds[0],25,31], [leagueRunIds[4],31,31]]) {
    game.league = {badges:8, eliteWins:id === leagueRunIds[4] ? 4 : 0, clears:0}
    const first = beginChallenge(game,id,dex,at,7).battle
    const repeat = beginChallenge(game,id,dex,at,999).battle
    assert.deepEqual(first.foe, repeat.foe)
    first.foe.members.forEach((p,i) => {
      assert.deepEqual(p.ivs, opponentIvs(first.opponent,i))
      assert.ok(p.ivs.every(n => Number.isInteger(n) && n >= min && n <= max))
      assert.deepEqual(p.stats, statsFor(dex[p.speciesId-1],p.level,p.ivs))
      assert.equal(p.maxHp,p.stats[0])
    })
    if (min !== max) assert.notDeepEqual(first.foe.members[0].ivs,first.foe.members[1].ivs)
    if (first.opponent.mode === 'trainer') {
      const tomorrow = beginChallenge(game,trainer(first.opponent.difficulty,localDay(nextDay)),dex,nextDay,7).battle
      assert.notDeepEqual(first.foe.members[0].ivs,tomorrow.foe.members[0].ivs)
    }
  }
})

test('a signed pre-stat battle keeps its HP, applies new damage and speed, and gains only earned HP on level-up', async t => {
  const game = player(15), uid = game.buddy
  game.box[uid].exp = nextLevelExp(15, 1)-1
  const old = beginChallenge(game,gymIds[0],dex,at,4)
  old.battle.phase = 'turn'
  delete old.battle.turns
  delete old.battle.ally.seen
  delete old.battle.foe.seen
  old.battle.seq = 50
  old.battle.foe.guardsLeft = 0
  for (const side of ['ally','foe']) for (const p of old.battle[side].members) {
    delete p.ivs
    delete p.stats
    delete p.category
    p.multiplier = 1 // All six participants are unevolved.
    p.maxHp = 30 + 2*p.level
    p.hp = p.maxHp - 8
  }
  old.battle.foe.members[0].hp = 1
  old.battle.ally.members[2].hp = 0
  assert.ok(validateGame(old))
  const pc = device(fakeGoogle())
  t.after(()=>pc.save.dispose())
  await pc.save.write(old)
  const loaded = await pc.save.load()
  const expected = act(old,{type:'attack',moveType:'grass'})
  assert.deepEqual(act(loaded,{type:'attack',moveType:'grass'}), expected)
  const battle = expected.state.battle, fighter = battle.ally.members[0]
  assert.deepEqual(battle.ally.seen, [0,1,2])
  assert.deepEqual(battle.foe.seen, [0,1,2])
  assert.equal(battle.turns, 51)
  const beforeStats = statsFor(dex[0],15,game.box[uid].ivs)
  const grownStats = statsFor(dex[1],16,game.box[uid].ivs)
  assert.deepEqual(fighter.stats,grownStats)
  assert.deepEqual(fighter.ivs,game.box[uid].ivs)
  assert.equal(fighter.legacyHpLevel,15)
  assert.equal(fighter.legacyHpSpeciesId,1)
  const invalid = structuredClone(expected.state)
  invalid.battle.ally.members[0].legacyHpSpeciesId = 4
  assert.equal(validateGame(invalid),false)
  assert.equal(fighter.maxHp,60 + grownStats[0] - beforeStats[0])
  const incoming = expected.events.filter(e=>e.side==='foe').reduce((sum,e)=>sum+(e.damage??0),0)
  assert.equal(fighter.hp,52 - incoming + grownStats[0] - beforeStats[0])
  assert.equal(battle.ally.members[2].hp,0)
  assert.equal(battle.foe.members[1].maxHp,old.battle.foe.members[1].maxHp)
  assert.deepEqual(battle.foe.members[1].ivs,opponentIvs(battle.opponent,1))
  assert.ok(validateGame(expected.state))
  await pc.save.write(expected.state,loaded)
  assert.deepEqual(await pc.save.load(),expected.state)
})

test('signed Arceus battles resume legacy pools and reject invalid, reordered or unrelated types', async t => {
  const game = player(), arceus = addPokemon(game,493,30,at)
  const uids = [arceus.uid,game.party[0],game.party[2]]
  const started = beginChallenge(game,gymIds[0],dex,at,4,uids)
  const fighter = started.battle.ally.members[0]
  assert.deepEqual(fighter.typePool,['normal','grass','poison','water'])
  assert.ok(validateGame(started))
  for (const invalid of [
    {typePool:null}, {typePool:[]}, {typePool:['water']}, {typePool:['normal','???']},
    {typePool:['normal','grass','grass','water']}, {typePool:['normal','grass','poison','water','fire','ghost']},
    {typePool:['normal','grass','poison','fire']}, {typePool:['grass','normal','poison','water']},
    {activeType:'fire'}, {activeType:undefined}, {typePool:undefined},
  ]) {
    const bad = structuredClone(started)
    Object.assign(bad.battle.ally.members[0],invalid)
    assert.equal(validateGame(bad),false,JSON.stringify(invalid))
  }
  const wrongSpecies = structuredClone(started)
  Object.assign(wrongSpecies.battle.foe.members[0],{typePool:['normal'],activeType:'normal'})
  assert.equal(validateGame(wrongSpecies),false)
  const legacy = structuredClone(started)
  delete legacy.battle.ally.members[0].typePool
  delete legacy.battle.ally.members[0].activeType
  assert.ok(validateGame(legacy))
  const pc = device(fakeGoogle())
  t.after(()=>pc.save.dispose())
  await pc.save.write(legacy)
  const loaded = await pc.save.load()
  const move = {type:'attack',moveType:'water'}
  const result = act(loaded,move)
  assert.deepEqual(result,act(started,move))
  assert.equal(result.state.battle.seq,1)
  assert.ok(validateGame(result.state))
  await pc.save.write(result.state,loaded)
  assert.deepEqual(await pc.save.load(),result.state)
})

test('daily work cap, overflow, cross-midnight token fractions and clock rollback', () => {
  let g = player()
  g = creditBattleGauge(g, { type: 'tokens', amount: 9999 }, at)
  let tomorrow = creditBattleGauge(g, { type: 'tokens', amount: 1 }, nextDay)
  assert.deepEqual(tomorrow.battleGaugeCredit, { date: localDay(nextDay), earned: 1, tokens: 0 })
  assert.equal(creditBattleGauge(tomorrow, { type: 'tool' }, at), tomorrow)
  g = creditBattleGauge(g, { type: 'tokens', amount: Number.MAX_SAFE_INTEGER }, at)
  assert.equal(g.battleGauge, 100)
  assert.equal(g.battleGaugeCredit.earned, DAILY_GAUGE_CAP)
  g = beginChallenge(g, trainer('easy'), dex, at, 4)
  g = act(g, { type: 'ultimate' }).state
  assert.equal(g.battleGauge, 5)
  assert.equal(creditBattleGauge(g, { type: 'tool' }, at).battleGauge, 5)
  tomorrow = creditBattleGauge(g, { type: 'tool' }, nextDay)
  assert.equal(tomorrow.battleGauge, 7)
  assert.equal(tomorrow.battleGaugeCredit.earned, 2)
})

test('three daily invitations, one rematch per loss, independent wallet and party rewards', () => {
  let g = player()
  const nonparticipant = g.box[g.party[3]]
  g.wallet = { date: day, balance: 17, purchaseSeq: 1, dayTokens: MAX_DAY_TOKENS }
  const easy = trainer('easy'), normal = trainer('normal'), hard = trainer('hard')
  assert.equal(beginChallenge(g, easy, dex, at, 1, g.party.slice(0, 2)), g)
  assert.equal(beginChallenge(g, easy, dex, at, 1, [g.buddy, g.buddy, g.buddy]), g)
  const started = beginChallenge(g, easy, dex, at, 1)
  assert.equal(beginChallenge(started, normal, dex, at, 2), started)
  const lost = lastTurn(started, false)
  assert.deepEqual(lost.state.items, g.items)
  assert.deepEqual(lost.state.wallet, {...g.wallet, balance:16})
  assert.equal(lost.reward.coinsLost, 1)
  assert.equal(lost.reward.coins, 0)
  for (const uid of g.party.slice(0, 3)) {
    assert.equal(lost.state.box[uid].friendship, g.box[uid].friendship + 1)
    assert.equal(lost.state.box[uid].exp, g.box[uid].exp)
  }
  g = finish(lost.state, easy, true)
  assert.equal(g.trainerDay.results.easy, 'won')
  assert.equal(g.wallet.balance, 66)
  assert.equal(beginChallenge(g, easy, dex, at, 1), g)
  g = finish(g, normal, true)
  g = finish(g, hard, true)
  assert.equal(g.wallet.balance, 326)
  assert.equal(g.wallet.dayTokens, MAX_DAY_TOKENS)
  assert.deepEqual(g.box[g.party[3]], nonparticipant)
  assert.equal(listChallenges(g, dex, at).filter(o => o.mode === 'trainer' && o.available).length, 0)
  assert.equal(listChallenges(g, dex, nextDay).filter(o => o.mode === 'trainer' && o.available).length, 3)
  const before = g
  assert.equal(act(g, { type: 'auto' }).state, before)
  assert.equal(playBattleAction(g, started.battle.id, 0, { type: 'auto' }, dex, at).state, before)
  g = dismissBattle(g, g.battle.id)
  assert.ok(!Object.hasOwn(g, 'battle'))
  assert.equal(g.battleGauge, before.battleGauge)
})

test('second loss exhausts only that invitation, and a midnight finish belongs to its starting day', () => {
  let g = finish(player(), trainer('easy'), false)
  // Meowth is the last survivor so a pinch-boosted attack cannot earn a KO the next day.
  const retry = beginChallenge(g, trainer('easy'), dex, at, 1, [g.party[0],g.party[2],g.party[1]])
  g = lastTurn(retry, false, nextDay).state
  assert.deepEqual(g.trainerDay, { date: day, results: { easy: 'exhausted' } })
  assert.equal(beginChallenge(g, trainer('easy'), dex, at, 2), g)
  assert.notEqual(beginChallenge(g, trainer('normal'), dex, at, 2), g)
  g = finish(g, trainer('easy', localDay(nextDay)), true, nextDay)
  assert.equal(beginChallenge(g, trainer('hard'), dex, at, 2), g)
})

test('KOs past midnight use the new local day while finishing the previous trainer invitation', () => {
  const g = player(20)
  g.trainerDay = {date:day,kos:18,results:{easy:'won'}}
  const started = beginChallenge(g,trainer('normal'),dex,at,7)
  const b = started.battle
  b.phase = 'turn'
  b.turns = b.seq = 50
  b.foe.members[0].hp = 1
  b.foe.guardsLeft = 0
  b.foe.endured = true
  const first = act(started,{type:'attack',moveType:'grass'},nextDay)
  assert.equal(first.events.find(e=>e.kind==='exp').amount,2371)
  const resumed = JSON.parse(JSON.stringify(first.state))
  assert.ok(validateGame(resumed))
  const tomorrow = localDay(nextDay)
  assert.deepEqual(resumed.trainerDay,{date:tomorrow,kos:1,results:{}})
  const win = lastTurn(resumed,true,nextDay).state
  assert.deepEqual(win.trainerDay,{date:tomorrow,kos:2,results:{}})
  assert.ok(listChallenges(win,dex,nextDay).find(row=>row.id===trainer('normal',tomorrow)).available)
})

test('winning the championship snapshots all six registered members after battle settlement', () => {
  const g=player(90)
  addPokemon(g,150,75,at)
  addPokemon(g,25,45,at)
  const lead=g.box[g.party[1]]
  lead.exp=nextLevelExp(lead.level,lead.speciesId)-1
  g.league={badges:8,eliteWins:4,clears:0,roster:[...g.party]}
  const started=beginChallenge(g,leagueRunIds[4],dex,at,7,g.party.slice(1,4))
  const win=lastTurn(started,true,at,(s,move,t)=>playBattleAction(s,s.battle.id,s.battle.seq,move,dex,t,'champ')).state
  const actual=win.hall.candidate.party
  assert.ok(win.box[lead.uid].level>lead.level)
  assert.deepEqual(actual.map(p=>[p.speciesId,p.level,p.friendship]),g.party.map(uid=>{
    const p=win.box[uid]
    return [p.speciesId,p.level,p.friendship]
  }))
  const level=actual[0].level
  win.box[g.buddy].level=100
  assert.equal(actual[0].level,level)
  assert.equal(win.league.roster,undefined)
})

test('gym order and repeats, five-fight progression saved between opponents, champion loss resets the run', () => {
  const roster = leagueOpponents()
  assert.deepEqual(roster.map(o => Math.max(...o.party.map(m => m.level))), [15,22,29,36,43,50,57,64,70,72,74,76,80])
  for (const o of roster) {
    assert.equal(o.party.length, 3)
    assert.ok(o.badge && o.className && Object.values(o.lines).every(Boolean))
    assert.ok(o.party.filter(member => dex[member.speciesId - 1].types.includes(o.theme)).length >= (o.mode==='gym' ? 3 : 2))
  }
  let g = player(75)
  assert.equal(beginChallenge(g, gymIds[1], dex, at, 1), g)
  assert.equal(beginChallenge(g, leagueRunIds[0], dex, at, 1), g)
  for (const id of gymIds) g = finish(g, id, true)
  g = finish(g, gymIds[0], true)
  assert.equal(g.league.badges, 8)
  assert.equal(beginChallenge(g, leagueRunIds[2], dex, at, 1), g)
  for (const [i, id] of leagueRunIds.slice(0, 4).entries()) {
    g = finish(g, id, true)
    assert.equal(g.league.eliteWins, i + 1)
    g = JSON.parse(JSON.stringify(g))
    assert.equal(validateGame(g), true)
  }
  g = finish(g, leagueRunIds[4], false)
  assert.deepEqual(g.league, { badges: 8, eliteWins: 0, clears: 0 })
  assert.equal(beginChallenge(g, leagueRunIds[4], dex, at, 1), g)
  for (const id of leagueRunIds) g = finish(g, id, true)
  assert.deepEqual(g.league, { badges: 8, eliteWins: 0, clears: 1, lastClearWeek: '2026-W48' })
  assert.equal(beginChallenge(g, leagueRunIds[0], dex, nextDay, 1), g)
  assert.ok(listChallenges(g, dex, nextDay).find(o => o.id === gymIds[0]).available)
  const weekly = beginChallenge(g, leagueRunIds[0], dex, nextWeek, 1)
  assert.equal(weekly.battle.foe.members[2].level, 75)
  for (const id of leagueRunIds) g = finish(g, id, true, nextWeek)
  assert.equal(g.league.clears, 2)
  assert.ok(leagueOpponents(2).every((o, i) => o.party[2].level === roster[i].party[2].level + 10))
  assert.ok(leagueOpponents(50).every(o => o.party.every(member => member.level === 100)))
})

test('a manual replacement survives signed save and restart, and reaches the desk once without another turn', async t => {
  const game = beginChallenge(player(5),gymIds[0],dex,at,7)
  const attack = {type:'attack',moveType:'grass'}, replace = {type:'replace',slot:2}
  game.battle.ally.members[0].hp = 1
  game.battle.foe.gauge = 100
  assert.equal(act(game,replace).state,game)
  const {state:pending,events} = act(game,attack)
  assert.equal(events.at(-1).kind,'faint')
  assert.ok(validateGame(pending))
  assert.equal(pending.battle.ally.members[pending.battle.ally.active].hp,0)
  assert.equal(validateGame({...pending,battle:{...pending.battle,auto:true}}),false)
  const soleReserve = structuredClone(pending)
  soleReserve.battle.ally.members[1].hp = 0
  soleReserve.battle.foe.seen.push(1)
  assert.equal(validateGame(soleReserve),false)
  const env = fakeGoogle(), pc = device(env), restarted = device(env,pc.host)
  t.after(() => { pc.save.dispose(); restarted.save.dispose() })
  await pc.save.write(pending)
  const loaded = await restarted.save.load()
  assert.deepEqual(loaded,pending)
  const before = loaded.battle
  for (const action of [attack,{type:'switch',slot:2},{type:'guard'},{type:'ultimate'},{type:'auto'},
    {type:'setAuto',enabled:false},{type:'replace',slot:0},{type:'replace',slot:3}]) {
    const ignored = act(loaded,action)
    assert.equal(ignored.state,loaded)
    assert.deepEqual(ignored.events,[])
  }
  assert.equal(playBattleAction(loaded,before.id,before.seq-1,replace,dex,at).state,loaded)
  const {state,events:entry} = act(loaded,replace), next = state.battle
  assert.deepEqual([next.seq,next.turns,next.rng,next.ally.gauge,next.ally.guardsLeft,next.foe],
    [before.seq+1,before.turns,before.rng,before.ally.gauge,before.ally.guardsLeft,{...before.foe,seen:[0,2]}])
  assert.deepEqual(next.ally.members,before.ally.members)
  assert.equal(next.ally.active,2)
  assert.equal(next.ally.switchedOutOn[0],before.turns)
  assert.deepEqual(next.log,[...before.log,entry[0].line])
  assert.equal(playBattleAction(state,before.id,before.seq,replace,dex,at).state,state)
  assert.equal(act(state,replace).state,state)
  await restarted.save.write(state,loaded)
  assert.deepEqual(await restarted.save.load(),state)

  const desk = deskBattleFeed(dex)
  desk.publish(state,loaded,false,entry)
  const wire = projection()(desk.snapshot(state,[]),at).battle
  const p = next.ally.members[2]
  assert.deepEqual(wire.turn,{seq:next.seq,events:[{kind:'switch',side:'ally',line:p.name+', 출전!',
    incoming:{art:spriteKey(p,7),name:p.name,lv:p.level,hp:p.hp,maxHp:p.maxHp}}]})
})

test('legacy signed saves recover only active or damaged slots; invalid strategy memory is rejected', async t => {
  const game = beginChallenge(player(),trainer('easy'),dex,at,6)
  const {battle} = game
  delete battle.turns
  delete battle.ally.seen
  delete battle.foe.seen
  battle.phase = 'turn'
  battle.seq = 9
  battle.ally.active = 1
  battle.ally.members[0].hp--
  battle.foe.members[2].hp--
  assert.ok(validateGame(game))
  const pc = device(fakeGoogle())
  t.after(() => pc.save.dispose())
  await pc.save.write(game)
  const loaded = await pc.save.load()
  const resumed = act(loaded,{type:'guard'}).state
  assert.deepEqual(resumed.battle.ally.seen, [0,2])
  assert.deepEqual(resumed.battle.foe.seen, [0,1])
  assert.equal(resumed.battle.turns,10)
  assert.ok(validateGame(resumed))
  await pc.save.write(resumed,loaded)
  assert.deepEqual(await pc.save.load(),resumed)
  for (const seen of [null, '0', [], [0], [2], [0,0,2], [0,1,2,3], [0,2,3], [0,2,-1], [0,2,0.5], [0,2,'1']]) {
    const invalid = structuredClone(resumed)
    invalid.battle.ally.seen = seen
    assert.equal(validateGame(invalid),false,JSON.stringify(seen))
  }
  for (const update of [{switchedOutOn:[11,0,0]},{switchedOutOn:[0,0]},{heldTurns:3}]) {
    const invalid = structuredClone(resumed)
    Object.assign(invalid.battle.ally,update)
    assert.equal(validateGame(invalid),false)
  }
  resumed.battle.turns = resumed.battle.seq + 1
  assert.equal(validateGame(resumed),false)
})

test('signed ongoing battles retain their former selected ability and public status across reloads', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env)
  const original = await pc.save.load()
  const game = structuredClone(original)
  const lead = addPokemon(game,25,30,at,undefined,false,()=>.5)
  const allies = [lead.uid,...Object.keys(game.box).filter(uid=>uid!==lead.uid).slice(0,2)]
  const started = beginChallenge(game,trainer('easy'),dex,at,343,allies)
  const fighter = started.battle.ally.members[0]
  assert.equal(fighter.ability,'static')
  fighter.ability='lightning-rod'
  fighter.status='burn'
  fighter.spAttackStage=2
  await pc.save.write(started,original)
  const restored=await device(env,pc.host).save.load()
  assert.deepEqual(restored,started)
  assert.deepEqual(act(restored,{type:'auto'}),act(started,{type:'auto'}))
})

test('old and active signed saves round-trip, resume exact outcomes and reject inconsistent battle payloads', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env)
  const original = await pc.save.load()
  assert.ok(!Object.hasOwn(original, 'battleGauge'))
  let g = finish(original, gymIds[0], true)
  g = finish(g, trainer('normal'), false)
  g = creditBattleGauge(g, { type: 'tokens', amount: 12345 }, at)
  g = beginChallenge(g, trainer('easy'), dex, at, 0)
  g = act(g, { type: 'setAuto', enabled: true }).state
  g = act(g, { type: 'auto' }).state
  await pc.save.write(g, original)
  const restored = await device(env, pc.host).save.load()
  assert.deepEqual(restored, g)
  assert.deepEqual(act(restored, { type: 'auto' }), act(g, { type: 'auto' }))
  const oldBattle = structuredClone(g)
  for (const team of [oldBattle.battle.ally,oldBattle.battle.foe]) {
    for (const member of team.members) delete member.ability
  }
  await pc.save.write(oldBattle, g)
  const legacy = await device(env, pc.host).save.load()
  assert.deepEqual(legacy,oldBattle)
  assert.deepEqual(act(legacy,{type:'auto'}),act(restored,{type:'auto'}))
  const beforePanel = structuredClone(g)
  delete beforePanel.battle.log
  assert.ok(validateGame(beforePanel))
  assert.equal(act(beforePanel, {type:'guard'}).state.battle.log[0], beforePanel.battle.lastLine)
  for (const mutate of [
    x => { x.battle.ally.members[0].ability = 'fake' }, x => { x.battle.ally.members[0].speedStage = 7 },
    x => { x.battle.ally.members[0].attackStage = -7 }, x => { x.battle.foe.members[0].absorbUsed = 1 },
    x => { x.battle.ally.active = 3 }, x => { x.battle.foe.members[1].hp = -1 },
    x => { x.battle.ally.members[0].multiplier = 0 }, x => { x.battle.ally.members[0].types.push('rock') },
    x => { x.battle.ally.members[0].stats[5]++ }, x => { x.battle.foe.members[0].ivs[3] = 32 },
    x => { x.battle.ally.members[0].category = 'other' }, x => { x.battle.ally.members[1].maxHp++ },
    x => { x.battleGauge = 101 }, x => { x.battleGauge = 42 }, x => { x.battle.rng = 2 ** 32 },
    x => { x.battle.phase = 'won' }, x => { x.battle.ally.members[1].uid = x.battle.ally.members[0].uid },
    x => { x.battle.log = Array(256).fill('기록') }, x => { x.battle.log = [null] },
    x => { x.battle.reward = {coins:30, expPerMember:20, friendshipPerMember:2} },
    x => { x.battle.opponent.id = trainer('hard') }, x => { x.battleGaugeCredit = { date: day, earned: 101, tokens: 0 } },
    x => { x.league = { badges: 3, eliteWins: 1, clears: 0 } }, x => { x.league = { badges: 8, eliteWins: 5, clears: 1 } },
    x => { x.trainerDay = { date: day, results: { easy: 'unknown' } } },
  ]) {
    const bad = structuredClone(g)
    mutate(bad)
    assert.equal(validateGame(bad), false)
  }
})

test('the existing game reducer starts, advances, rewards and dismisses an entire 3v3 battle', () => {
  const send = (state, event) => transition(state, event, dex, at, () => 0.99)
  const g = player(70), frozen = structuredClone(g)
  const uids = [g.party[2], g.party[1], g.party[0]]
  let game = send(g, { type: 'battle.start', opponentId: gymIds[0], seed: 0, uids })
  assert.deepEqual(game.battle.ally.members.map(member => member.uid), uids)
  const id = game.battle.id
  while (game.battle.phase !== 'won') {
    const event = { type: 'battle.act', id, seq: game.battle.seq, action: { type: 'auto' } }
    game = send(game, event)
    assert.deepEqual(send(game, event), game)
    assert.ok(validateGame(game) && game.battle.seq < 30)
  }
  assert.match(game.lastResult.message, /경험치/)
  assert.equal(game.league.badges, 1)
  assert.equal(game.battle.foe.members.filter(member => member.hp > 0).length, 0)
  const next = send(game, { type: 'battle.dismiss', id })
  assert.ok(!next.battle && validateGame(next))
  assert.deepEqual(g, frozen)
})
