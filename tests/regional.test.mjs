import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import abilities from '../data/abilities.json' with {type:'json'}
import dex from '../data/pokedex.json' with {type:'json'}
import { createGame, diagnoseGame, receiveTradedPokemon, transition, validateGame } from '../src/engine/index.ts'
import { autoCatchPlan, defaultAutoCatch } from '../src/engine/auto-catch.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { autoEvolve, evolutionChoices, speciesIndex, wildNodeAt } from '../src/engine/evolution.ts'
import { formOf, regionalOdds } from '../src/engine/regional.ts'
import { changeForm, startBattle, toBattleView } from '../src/engine/battle/combat.ts'
import { megaForm } from '../src/engine/battle/mega.ts'
import { leagueOpponents } from '../src/engine/battle/opponents.ts'
import { validHallParty } from '../src/engine/battle/hall.ts'
import { validParty } from '../src/multiplayer/profile.ts'
import { statsFor } from '../src/engine/stats.ts'
import { playerAction } from '../src/host/requests.ts'
import { dexDetail, sprite } from '../src/host/catalog.ts'
import { dexEvolution } from '../src/host/dex-evolution.ts'
import { encounterRolls } from './encounter-rolls.mjs'

const alola = '알로라의 모습', galar = '가라르의 모습', hisui = '히스이의 모습', paldea = '팔데아의 모습'
const now = new Date(2026, 3, 8, 12).getTime()
const at = id => dex[id-1]
const player = () => transition(createGame(now), {type:'starter',speciesId:1}, dex, now, () => .9)
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-12)

test('independent roots have private lineage labels, while shared ancestors retain both branches', () => {
  const state=player()
  state.dex={52:'caught',53:'seen',863:'seen'}
  state.dexForms={52:{[galar]:'caught'}}
  const {regionalLineages,branches}=dexEvolution(state,dex,52)
  assert.deepEqual(regionalLineages.map(line=>line.label),[null,'가라르'])
  const hidden=regionalLineages[0].root
  assert.equal(hidden.name,null)
  assert.equal(hidden.branches[0].target.name,null)
  assert.ok(!JSON.stringify(hidden).includes('알로라'))
  assert.equal(branches[0].target.name,'페르시온')
  assert.equal(regionalLineages[1].root.branches[0].target.name,'나이킹')
  state.dexForms[53]={[alola]:'seen'}
  const alolan=dexEvolution(state,dex,53).regionalLineages[0]
  assert.equal(alolan.label,'알로라')
  assert.equal(alolan.root.name,null)
  assert.equal(alolan.root.branches[0].target.name,'알로라 페르시온')
  for (const id of [25,104,102,109,156,704,705]) assert.equal(dexEvolution(state,dex,id).regionalLineages,undefined)
})

test('all obtainable regional art IDs join the source type, stat, and EXP tables', async () => {
  const csv = async file => (await readFile(new URL('../data/source/'+file+'.csv',import.meta.url),'utf8'))
    .trim().split(/\r?\n/).slice(1).map(line=>line.split(','))
  const [pokemon, types, stats, names] = await Promise.all(['pokemon','pokemon_types','pokemon_stats','types'].map(csv))
  const [slots, keys] = await Promise.all(['pokemon_abilities','abilities'].map(csv))
  const ids = pokemon.filter(([,name]) => /-(alola|galar|hisui|paldea)(-|$)/.test(name) && !/totem|cap|zen/.test(name))
  const forms = dex.flatMap(s => (s.regionalForms ?? []).map(f=>({ ...f, speciesId:s.id })))
  assert.equal(forms.length,57)
  assert.deepEqual(forms.map(f=>f.artId).sort(), ids.map(p=>Number(p[0])).sort())
  for (const f of forms) {
    const [,,id,,,baseExp] = ids.find(p=>Number(p[0])===f.artId)
    const expectedAbilities = slots.filter(row=>Number(row[0])===f.artId).sort((a,b)=>a[2]-b[2] || a[3]-b[3])
      .map(row=>keys.find(key=>key[0]===row[1])[1]).filter(key=>Object.hasOwn(abilities.names,key))
    assert.deepEqual(f.abilities,expectedAbilities)
    assert.equal(f.speciesId,Number(id))
    assert.equal(f.baseExp,Number(baseExp))
    assert.deepEqual(f.stats, stats.filter(s=>Number(s[0])===f.artId).sort((a,b)=>a[1]-b[1]).map(s=>Number(s[2])))
    assert.deepEqual(f.types, types.filter(t=>Number(t[0])===f.artId).sort((a,b)=>a[2]-b[2]).map(t=>names.find(n=>n[0]===t[1])[1]))
  }
})

test('conditional odds use matching weather, matching time, and uniform breeds', () => {
  near(regionalOdds(at(37),'clear','dusk')[0].chance,.4)
  near(regionalOdds(at(37),'partlyCloudy','day')[0].chance,.6)
  near(regionalOdds(at(37),'snow','night')[0].chance,.1)
  near(regionalOdds(at(37),'snow','day')[0].chance,.15)
  const split = regionalOdds(at(52),'fog','day')
  near(split.find(f=>f.form.name===alola).chance,.075)
  near(split.find(f=>f.form.name===galar).chance,.05)
  assert.deepEqual(regionalOdds(at(52),'rain','dusk').map(f=>f.form.name),[galar])
  for (const f of regionalOdds(at(128),'windy','day')) near(f.chance,.2)
  for (const time of ['night','dawn']) near(regionalOdds(at(58),'fog',time)[0].chance,.6)
})

test('a real-weather draw records the form across the encounter, capture and dex', () => {
  let state = player()
  state.settings={weather:{mode:'real',city:{name:'서울',lat:37.57,lon:126.98}}}
  state.realWeather={kind:'clear',at:now}
  const rolls=encounterRolls(state,dex,37,now,{regional:.59})
  state=transition(state,{type:'tool',name:'read'},dex,now,()=>rolls.shift() ?? .9)
  assert.equal(state.encounter.form,alola)
  assert.equal(state.dexForms[37][alola],'seen')
  state=transition(state,{type:'throw',ball:'ball',timing:1,encounterId:state.encounter.id},dex,now,()=>0)
  assert.equal(state.dexForms[37][alola],'caught')
  assert.ok(validateGame(state))
  assert.deepEqual(dexDetail(state,dex,now,52).row.appearances,[{status:null},{status:null}])
})

test('Galarian legendary birds keep the special unlock, level floor, and auto-catch hold', () => {
  const state=player()
  state.settings={autoCatch:{...defaultAutoCatch,enabled:true},weather:{mode:'real',city:{name:'서울',lat:37.57,lon:126.98}}}
  state.realWeather={kind:'rain',at:now}
  assert.throws(()=>encounterRolls(state,dex,144,now))
  state.counters.tools=499
  const rolls=encounterRolls(state,dex,144,now,{regional:.2})
  const drawn=transition(state,{type:'tool',name:'read'},dex,now,()=>rolls.shift() ?? .9)
  assert.equal(drawn.encounter.form,galar)
  assert.ok(drawn.encounter.level>=40)
  assert.deepEqual(autoCatchPlan(drawn,dex,now),{status:'held'})
})

test('wild ancestry and owned evolutions resolve regional ancestors and exclusive descendants', () => {
  const index=speciesIndex(dex), state=player()
  for (const [parent,form,child] of [[52,galar,863],[83,galar,865],[122,galar,866],[222,galar,864],
    [562,galar,867],[264,galar,862],[211,hisui,904],[215,hisui,903],[194,paldea,980]]) {
    const member=addPokemon(state,parent,100,now)
    member.friendship=255
    assert.ok(!evolutionChoices(state,member.uid,dex).some(r=>r.to===child))
    member.form=form
    assert.ok(evolutionChoices(state,member.uid,dex).some(r=>r.to===child))
    assert.equal(index.stagesFor(child).at(-2).form,form)
    autoEvolve(state,member,dex,now)
    assert.equal(member.speciesId,child)
    assert.equal(member.form,undefined)
  }
  assert.equal(wildNodeAt(index.stagesFor(862),25).form,galar)
  assert.equal(wildNodeAt(index.stagesFor(862),35).species.id,862)
  assert.equal(index.stagesFor(53).at(-2).form,undefined)
  const pika=addPokemon(state,25,30,now)
  pika.friendship=100
  assert.deepEqual(autoEvolve(state,pika,dex,now),[])
  assert.deepEqual(evolutionChoices(state,pika.uid,dex).map(r=>r.toForm),[undefined,alola])
  const next=transition(state,playerAction({type:'evolve',uid:pika.uid,to:26,toForm:alola}),dex,now,()=>.9)
  assert.equal(next.box[pika.uid].form,alola)
})

test('regional battle stats, type pool and reversible Galar Zen use their own rows', () => {
  const ivs=[15,15,15,15,15,15]
  const ally=[{speciesId:555,form:galar},{speciesId:52,form:alola},{speciesId:493}].map(p=>({...p,level:50,ivs}))
  const battle=startBattle({id:'battle-1',ally,seed:17,opponent:{...leagueOpponents()[0],party:ally}},dex)
  const [f,cat,god]=battle.ally.members
  assert.deepEqual(f.types,['ice'])
  assert.deepEqual(cat.stats,statsFor(formOf(at(52),alola),50,ivs))
  assert.deepEqual(god.typePool,['normal','ice','dark'])
  assert.equal(f.ability,'zen-mode')
  assert.equal(megaForm(80,'mega',galar),undefined)
  f.hp=Math.floor(f.maxHp/2)
  changeForm(battle,'ally','hp')
  assert.equal(f.battleForm,10178)
  assert.deepEqual(f.types,['ice','fire'])
  f.hp=f.maxHp
  changeForm(battle,'ally','hp')
  assert.equal(f.battleForm,undefined)
  assert.deepEqual(f.types,['ice'])
  assert.equal(toBattleView(battle,dex).ally.artId,10177)
})

test('saves, profiles, hall and trade snapshots validate form identity and regional trade evolution', async () => {
  const game=player()
  assert.ok(!game.dexForms && validateGame(game))
  const member=addPokemon(game,75,50,now,alola)
  const invalid={speciesId:75,level:50,form:galar}, valid={...invalid,form:alola}
  assert.ok(validParty([valid]))
  assert.ok(!validParty([invalid]))
  const hall=[valid,valid,valid].map(p=>({...p,friendship:70,ivs:member.ivs}))
  assert.ok(validHallParty(hall))
  assert.ok(!validHallParty([{...hall[0],form:galar},...hall.slice(1)]))
  const received=receiveTradedPokemon(game,{...valid,ivs:member.ivs,caughtAt:now,exp:0},{trainer:'친구',speciesId:1},'test-trade',now,dex)
  const golem=received.box['p-'+game.nextId]
  assert.deepEqual([golem.speciesId,golem.form],[76,alola])
  assert.ok(validateGame(received))
  game.box[member.uid].form=galar
  assert.match(diagnoseGame(game),/form/)
  game.box[member.uid].form=alola
  game.dexForms[75][galar]='caught'
  assert.equal(diagnoseGame(game),'game.dexForms')
  assert.deepEqual(await sprite(37,false,undefined,10107),{url:null})
  const artwork=await readFile(new URL('../sprites/dex/forms/10103.png',import.meta.url))
  assert.equal((await sprite(37,false,undefined,10103)).url,'data:image/png;base64,'+artwork.toString('base64'))
})
