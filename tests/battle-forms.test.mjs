import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with {type:'json'}
import forms from '../data/battle-forms.json' with {type:'json'}
import {aiMove, applyReplacement, applyTurn, changeForm, startBattle, toBattleView} from '../src/engine/battle/combat.ts'
import {beginChallenge, dismissBattle, playBattleAction} from '../src/engine/battle/challenge.ts'
import {formSpecies} from '../src/engine/battle/forms.ts'
import {syncBattleLevel} from '../src/engine/battle/experience.ts'
import {statsFor, attackCategory} from '../src/engine/stats.ts'
import {createGame, transitionWithEvents, validateGame} from '../src/engine/index.ts'
import {diagnoseGame} from '../src/engine/validate.ts'
import {addPokemon, nextLevelExp} from '../src/engine/progression.ts'
import {leagueOpponents} from '../src/engine/battle/opponents.ts'

const attack = moveType => ({type:'attack',moveType})
const guard = {type:'guard'}, ultimate = {type:'ultimate'}, swap = slot => ({type:'switch',slot})
function match(ids, foes=[324], weather, level=50, mode='trainer') {
  const roster = ids => ids.map(speciesId=>({speciesId,level,ivs:[11,12,13,14,15,16]}))
  return startBattle({id:'form-test', ally:roster(ids), opponent:{...leagueOpponents()[0],mode,party:roster(foes)},
    seed:10, weather}, dex)
}
const turn = (b,ally,foe) => applyTurn(b,{ally,foe})
const lead = b => b.ally.members[b.ally.active]
function check(f,id) {
  assert.equal(f.battleForm,id)
  const species=formSpecies(dex[f.speciesId-1],id)
  assert.deepEqual(f.types,species.types)
  assert.deepEqual(f.stats,statsFor(species,f.level,f.ivs))
  assert.equal(f.category,attackCategory(species))
}

test('stance changes precede regular attacks, ultimates and guards',()=>{
  for (const move of [attack('steel'),ultimate]) {
    const b=match([681])
    check(lead(b),undefined)
    b.ally.gauge=100
    const attackTurn=turn(b,move,guard)
    const change=attackTurn.events.findIndex(e=>e.kind==='form')
    assert.ok(change>=0 && change<attackTurn.events.findIndex(e=>e.kind===move.type && e.side==='ally'))
    check(lead(attackTurn.state),10026)
    const guarded=turn(attackTurn.state,guard,attack('fire'))
    check(lead(guarded.state),undefined)
    assert.equal(guarded.events[0].kind,'form')
    assert.equal(guarded.events[1].kind,'guard')
  }
})

for (const [id,form,divisor] of [[774,10136,2],[555,10017,2],[746,10127,4]]) {
  test(dex[id-1].en+' crosses its exact HP threshold in both directions and recalculates stats',()=>{
    const b=match([id]), f=lead(b)
    f.maxHp=120
    const low=id===746?undefined:form, high=id===746?form:undefined
    f.hp=120/divisor+1
    changeForm(b,'ally','hp')
    check(f,high)
    f.hp--
    const events=[]
    changeForm(b,'ally','hp',events)
    check(f,low)
    assert.equal(events.length,1)
    changeForm(b,'ally','hp',events)
    assert.equal(events.length,1)
    const recovered=turn(b,guard,attack('fire'))
    check(lead(recovered.state),high)
    assert.equal(recovered.events.filter(e=>e.kind==='form').length,1)
    if (id===555) {
      assert.equal(f.ability,'zen-mode')
      const v=toBattleView(b,dex)
      assert.deepEqual(v.ally.types,['fire','psychic'])
      assert.ok('psychic' in v.moveHints)
    }
  })
}
test('Schooling begins at level 20 including a mid-battle level gain',()=>{
  const b=match([746],[324],undefined,19), f=lead(b)
  check(f,undefined)
  syncBattleLevel(f,{level:20},dex[745])
  changeForm(b,'ally','hp')
  check(f,10127)
})
test('Disguise and Ice Face only break on a damaging eligible hit, once across field stays',()=>{
  for (const [id,broken] of [[778,10143],[875,10185]]) {
    for(const move of [attack('fire'),ultimate]) {
      let b=match([id,52]), f=lead(b)
      const reply=attack(f.types[0])
      if (id===875) {
        const special=match([id],[54])
        const hit=turn(special,attack('ice'),attack('water'))
        assert.ok(lead(hit.state).hp<lead(special).hp)
        check(lead(hit.state),undefined)
      } else {
        const immune=turn(match([id],[52]),reply,attack('normal'))
        check(lead(immune.state),undefined)
      }
      b=turn(b,guard,attack('fire')).state
      check(lead(b),undefined)
      b.foe.gauge=100
      const result=turn(b,reply,move)
      const damage=id===778?Math.floor(f.maxHp/8):0
      assert.equal(result.events.find(e=>e.side==='foe' && e.kind===move.type).damage,damage)
      assert.equal(lead(result.state).hp,f.maxHp-damage)
      check(lead(result.state),broken)
      assert.equal(result.events.filter(e=>e.kind==='form').length,1)
      b=turn(result.state,swap(1),guard).state
      b=turn(b,swap(0),attack('fire')).state
      check(lead(b),broken)
      assert.ok(lead(b).hp<f.maxHp-damage)
    }
  }
})
test('Zero to Hero only activates on re-entry and persists',()=>{
  let b=match([52,964])
  b=turn(b,swap(1),guard).state
  check(lead(b),undefined)
  b=turn(b,swap(0),guard).state
  b=turn(b,swap(1),attack('fire')).state
  check(lead(b),10256)
  b=turn(b,swap(0),attack('fire')).state
  const again=turn(b,swap(1),attack('fire'))
  check(lead(again.state),10256)
  assert.equal(again.events.filter(e=>e.kind==='form').length,0)
})
test('Forecast uses the opening field for both teams and reserves; friends have no local weather',()=>{
  for(const [weather,id] of [['clear',10013],['rain',10014],['snow',10015],['cloudy'],['fog'],['windy'],['partlyCloudy'],[undefined]]) {
    const b=match([351,52],[52,351],weather)
    check(lead(b),id)
    const sent=turn(b,guard,swap(1))
    check(sent.state.foe.members[1],id)
    assert.equal(toBattleView(b,dex).ultimateHint.moveType,forms[id]?.types[0] ?? 'normal')
    const friend=match([351],[351],weather,50,'friend')
    check(lead(friend),undefined)
    check(friend.foe.members[0],undefined)
  }
})
test('Tera Shift preserves the HP deficit when recalculating its larger HP pool on entry and level up',()=>{
  const b=match([52,1024]), f=b.ally.members[1]
  f.hp-=17
  const result=turn(b,swap(1),guard)
  const transformed=lead(result.state)
  check(transformed,10276)
  assert.ok(transformed.maxHp>f.maxHp)
  assert.equal(transformed.maxHp-transformed.hp,17)
  syncBattleLevel(transformed,{level:51},dex[1023])
  check(transformed,10276)
  assert.equal(transformed.maxHp-transformed.hp,17)
})
test('a challenge snapshots the actual field weather for its whole battle',()=>{
  const at=Date.now(), game=createGame(at)
  game.starterId=1
  for (const id of [351,1,7]) addPokemon(game,id,50,at)
  game.settings={weather:{mode:'real'}}
  game.realWeather={kind:'snow',at}
  const started=beginChallenge(game,leagueOpponents()[0].id,dex,at,4)
  check(lead(started.battle),10015)
  assert.equal(started.battle.weather,'snow')
  const later=transitionWithEvents(started,{type:'weather',kind:'rain',at:at+3000},dex,at+3000,()=>.5).state
  assert.equal(later.battle.weather,'snow')
  check(lead(later.battle),10015)
  assert.ok(validateGame(later))
})
test('AI saves its ultimate against an intact disguise or physical shield without consuming it',()=>{
  for(const [id,form] of [[778,10143],[875,10185]]) {
    const b=match([324],[id])
    b.ally.gauge=100
    const before=structuredClone(b)
    assert.notEqual(aiMove(b,'ally',.5).type,'ultimate')
    assert.deepEqual(b,before)
    changeForm(b,'foe','broken')
    assert.equal(b.foe.members[0].battleForm,form)
    assert.equal(aiMove(b,'ally',.5).type,'ultimate')
  }
})
test('the AI sees a finishing hit from Shield using Blade stats before it commits',()=>{
  const b=match([681])
  lead(b).hp=6
  b.foe.members[0].hp=14
  const move=aiMove(b,'ally',.5)
  assert.deepEqual(move,attack('ghost'))
  check(lead(b),undefined)
  const hit=turn(b,move,attack('fire'))
  assert.equal(hit.state.foe.members[0].hp,0)
  // With the identical current stats but no stance change the AI needs to guard.
  lead(b).ability='none'
  assert.equal(aiMove(b,'ally',.5).type,'guard')
})
test('a deferred replacement can transform directly from a legacy pre-stat battle',()=>{
  const b=match([52,1024,7]), old=b.ally.members[1]
  b.phase='turn'
  lead(b).hp=0
  delete old.stats
  delete old.category
  delete old.ability
  delete old.ivs
  old.hp=old.maxHp=169
  old.uid='p-2'
  const ivs=[31,30,29,28,27,26]
  const result=applyReplacement(b,'ally',1,{'p-2':{ivs}})
  const fighter=lead(result.state)
  check(fighter,10276)
  assert.deepEqual(fighter.ivs,ivs)
  assert.equal(fighter.maxHp,169+fighter.stats[0]-statsFor(dex[1023],50,ivs)[0])
  assert.deepEqual(result.events.map(e=>e.kind),['switch','form'])
})
test('between-turn candy growth updates Schooling, publishes one caption and validates immediately',()=>{
  const at=Date.now(), g=createGame(at)
  g.starterId=1
  const f=addPokemon(g,746,19,at)
  for(const id of [1,7]) addPokemon(g,id,19,at)
  f.exp=nextLevelExp(19,746)-1
  g.candies={746:1}
  const game=beginChallenge(g,leagueOpponents()[0].id,dex,at,10)
  const result=transitionWithEvents(game,{type:'candy',uid:f.uid,expectedCount:1},dex,at,()=>.5)
  assert.equal(lead(result.state.battle).level,20)
  check(lead(result.state.battle),10127)
  assert.equal(result.state.battle.seq,game.battle.seq+1)
  assert.equal(result.events.filter(e=>e.kind==='form').length,1)
  assert.ok(validateGame(result.state))
})
test('an in-progress save validates and dismissal preserves the original caught Minior form',()=>{
  const at=Date.now(), g=createGame(at)
  g.starterId=1
  for (const id of [774,1024,351]) addPokemon(g,id,50,at,id===774?'코어의 모습':undefined,false,()=>.5)
  addPokemon(g,1,5,at)
  let game=beginChallenge(g,leagueOpponents()[0].id,dex,at,4)
  const member=lead(game.battle)
  game.battle.phase='turn'
  member.hp=Math.floor(member.maxHp/2)
  changeForm(game.battle,'ally','hp')
  check(member,10136)
  assert.equal(diagnoseGame(JSON.parse(JSON.stringify(game))),null)
  for(let i=0; i<160 && ['turn','intro'].includes(game.battle.phase); i++) {
    game=playBattleAction(game,game.battle.id,game.battle.seq,{type:'auto'},dex,at).state
  }
  assert.ok(['won','lost'].includes(game.battle.phase))
  assert.ok(validateGame(game))
  game=dismissBattle(game,game.battle.id)
  assert.equal(game.battle,undefined)
  assert.equal(game.box[member.uid].form,'코어의 모습')
  assert.ok(Object.values(game.box).every(p=>!('battleForm' in p)))
  game.box[member.uid].battleForm=10136
  assert.equal(validateGame(game),false)
})
