// Local visual fixture. Run with Node 24; the printed loopback URL is test-only.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { advance, COIN_RULES, createGame, frames, markShinyEncounter, receiveTradedPokemon, SHOP_PRICES, transition, validateGame } from '../src/engine/index.ts'
import { encounterRolls } from './encounter-rolls.mjs'
import { guidePageCounts } from '../src/engine/guides.ts'
import { addPokemon, MAX_LEVEL, nextLevelExp } from '../src/engine/progression.ts'
import { BIG_TASK_TOOLS, gameWeather, SHINY_STREAK } from '../src/engine/environment.ts'
import { generateResearch } from '../src/engine/research.ts'
import { activeEvent, previewDate } from '../src/engine/season.ts'
import { autoCatchPlan, throwCount } from '../src/engine/auto-catch.ts'
import { leagueOpponents, startBattle } from '../src/engine/battle/index.ts'
import { legendOpponents } from '../src/engine/battle/opponents.ts'
import legends from '../data/legends.json' with { type: 'json' }
import { allyBack, buddyBattle, buddySprite, encryptedPetAtlas, dexDetail, dexPage, readCatalog, snapshot, sprite } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { trainingImage, trainingRead } from '../src/host/isekai.ts'
import { allyBackQuery, dexSpriteQuery, pageQuery, playerAction, spriteQuery, weatherSearchQuery, weatherSetParams } from '../src/host/requests.ts'
import { searchCities, weatherPoller } from '../src/host/weather.ts'
import { multiplayerFixture } from './panel-multiplayer-fixture.mjs'
import { battleFormArt } from '../src/host/catalog.ts'
import { formArtQuery } from '../src/host/requests.ts'

process.env.TZ='Asia/Seoul'
const root = new URL('../', import.meta.url)
const catalog = await readCatalog()
const local = {status:'local',message:'이 PC에 저장하고 있습니다.',lastSyncedAt:null}
const firstMissScenes=new Set(['miss','discovery','quick-retry','last-monster','last-only','shop-wild'])
const fields={
  'idle-rain-day':{weather:'rain',period:'day'},
  'idle-clear-night':{weather:'clear',period:'night'},
  'field-clear-day':{id:4,weather:'clear',period:'day'},
  'field-rain-night':{id:54,weather:'rain',period:'night'},
  'field-partly-cloudy-dawn':{id:133,weather:'partlyCloudy',period:'dawn'},
  'field-cloudy-day':{id:35,weather:'cloudy',period:'day'},
  'field-windy-dawn':{id:16,weather:'windy',period:'dawn'},
  'field-snow-day':{id:220,weather:'snow',period:'day'},
  'field-fog-dusk':{id:200,weather:'fog',period:'dusk'},
}
function sceneTime(scene,params,wallTime) {
  if (scene==='battle-legend') return new Date(2026,0,3,12).getTime()
  if (scene==='legend-mega') return new Date(2026,0,21,12).getTime()
  if (['battle','battle-fire','battle-replacement','anonymous'].includes(scene)) return new Date(2026,10,21,14,0).getTime()
  if (scene==='season' || scene==='season-wild') {
    const date=params.get('date') ?? process.env.ORCA_POKEMON_PREVIEW_DATE
    return date ? previewDate(new Date(wallTime).setHours(18,0,0,0),date) : wallTime
  }
  if (scene.startsWith('journal-')) return new Date(2026,10,27,10,scene==='journal-encounter' ? 21 : 31).getTime()
  if (scene==='weekly-shiny-catch') return new Date(2026,10,22,23,58).getTime()
  if (scene==='toast-weekly') return new Date(2026,10,23,0,1).getTime()
  if (scene.startsWith('research-') || ['toast-research','toast-bonus','shop','shop-items','toast-buy'].includes(scene))
    return new Date(2026,10,27,14,0).getTime()
  if (scene.startsWith('report-') || scene.startsWith('tier-') || ['buddy-caught','buddy-failure','buddy-friendship',
    'toast-friendship','toast-pickup','toast-research-auto','friendship-miss','friendship-flee'].includes(scene)) return new Date(2026,10,27,14,0).getTime()
  const field=scene==='weather-settings' ? fields['field-clear-day'] :
    ['buddy-night','buddy-night-wild'].includes(scene) ? {period:'night',weather:'clear'} : Object.hasOwn(fields,scene) ? fields[scene] : null
  const hour=field ? {dawn:6,day:11,dusk:18,night:22}[params.get('period') ?? field.period] :
    scene==='night' ? 23 : params.has('hour') ? Number(params.get('hour')) : null
  if (hour===null) return wallTime
  if (!Number.isInteger(hour) || hour<0 || hour>23) throw new Error('Invalid preview hour')
  const at=new Date(2026,5,1,hour,15)
  for (let days=0; days<366; days++,at.setDate(at.getDate()+1)) {
    if (!field || gameWeather(at.getTime())===field.weather) return at.getTime()
  }
  throw new Error('No matching game weather for '+scene)
}
function meet(state,id,now,tool='read',shiny=false,level) {
  const rolls=encounterRolls(state,catalog,id,now,{shiny:shiny ? 0 : .1,level})
  const next=transition(state,{type:'tool',name:tool},catalog,now,()=>rolls.shift() ?? .1)
  if (next.encounter?.speciesId!==id || !!next.encounter.shiny!==shiny) throw new Error('Preview encounter did not match its scene')
  return next
}
function catchWild(state,now) {
  return transition(state,{type:'throw',encounterId:state.encounter.id,ball:'ball',timing:1},catalog,now,()=>0)
}

function journalScene(scene,now) {
  const minute=60_000, start=new Date(now).setHours(9,40,0,0)
  let state=transition(createGame(start),{type:'starter',speciesId:1},catalog,start,()=>0)
  if (scene==='journal-first-day') return state
  const play=(event,at)=>{ state=transition(state,event,catalog,at,()=>.8) }
  const tokens=total=>({type:'tokens',sessions:[{id:'field',total}]})
  play(tokens(0),start)
  play(tokens(scene==='journal-capped' ? 5_123_000 : 123_000),start+minute)
  state.box[state.buddy].level=30
  for (const [i,id] of [25,133,7,35,58].entries()) {
    const at=start+(5+7*i)*minute
    state=catchWild(meet(state,id,at,'read',id===133),at+minute)
  }
  if (scene==='journal-empty-party') {
    play({type:'party',uids:[state.buddy]},now)
    return state
  }
  const metAt=new Date(now).setHours(10,21,0,0)
  state=meet(state,54,metAt)
  if (scene!=='journal-encounter') play({type:'tick'},now)
  return state
}

// Play through local weeks with one gap. Encounters, catches, claims, active days,
// titles and comparison values all come from the reducer and host.
let reportSave
function recordedWeeks() {
  if (reportSave) return structuredClone(reportSave)
  const monday=new Date(2026,8,28,10).getTime()
  let state=transition(createGame(monday),{type:'starter',speciesId:1},catalog,monday,()=>.5)
  for (const [week,count] of [3,4,2,0,5,7,4,6,8].entries()) {
    for (let i=0;i<count;i++) {
      const day=[0,1,3,4][Math.floor(4*i/count)]
      const now=monday+(7*week+day)*86400000+i*300000
      const play=(event,rng=()=>.8)=>{ state=transition(state,event,catalog,now,rng) }
      play({type:'tick'},()=>0)
      const tool=week===8 ? 'write' : 'shell'
      for (let j=0;j<1+week%3;j++) play({type:'done',id:'work-'+week+'-'+i+'-'+j,outcome:'success'})
      if (i===0) play({type:'done',id:'retry-'+week,outcome:'failure'})
      for (let j=0;j<5;j++) play({type:'tool',name:tool})
      const speciesId=week===8 && i===count-1 ? 58 : [54,172,4][i%3]
      state=meet(state,speciesId,now,tool,week===8 && i===1)
      state=catchWild(state,now)
      for (const task of state.research.tasks) {
        if (task.progress===task.target && !task.claimed) play({type:'research.claim',id:task.id})
      }
    }
  }
  reportSave=state
  return structuredClone(reportSave)
}
function prepareResearch(state,scene,now) {
  // The generator supplies today's real task definitions, IDs and reward rules.
  const research=generateResearch(state,catalog,state.daily.date,now,()=>0)
  const encounter=research.tasks.find(t=>t.kind==='encounter')
  const work=research.tasks.find(t=>t.kind==='success')
  const weather=research.tasks.find(t=>t.kind==='catchWeather')
  if (scene==='toast-research') work.progress=work.target-1
  else {
    work.progress=work.target
    if (scene!=='field-rain-night') { weather.progress=weather.target; weather.claimed=true }
    if (scene==='research-in-progress') encounter.progress=1
    else if (!Object.hasOwn(fields,scene)) {
      encounter.progress=encounter.target
      encounter.claimed=true
      work.claimed=['research-all-done','research-bonus-claimed'].includes(scene)
      if (scene==='research-ready') for (const task of research.tasks) task.claimed=false
      research.bonusClaimed=scene==='research-bonus-claimed'
    }
  }
  state.research=research
}
// Only the upstream HTTP response is simulated. The host parses and filters it.
async function weatherFetch(url) {
  if (url.hostname==='api.open-meteo.com') return new Response(null,{status:503})
  if (url.hostname!=='geocoding-api.open-meteo.com') throw new Error('Unexpected preview endpoint')
  const query=url.searchParams.get('name')
  if (query==='오프라인') throw new Error('Offline')
  return Response.json({results:query==='광주' ? [
    {name:'광주',admin1:'광주광역시',country:'대한민국',latitude:35.15,longitude:126.92},
    {name:'광주',admin1:'경기도',country:'대한민국',latitude:37.41,longitude:127.26},
  ] : []})
}
async function fixture(scene,params=new URLSearchParams()) {
  const wallTime=Date.now(), now=sceneTime(scene,params,wallTime)
  const start=scene==='training-atlas' ? now-100*86400000 : ['toast-weekly','toast-research-auto'].includes(scene) ? now-86400000 : now
  let state = createGame(start)
  if (scene.startsWith('journal-')) state=journalScene(scene,now)
  else if (!['starter','research-empty','guide-onboarding'].includes(scene)) {
    const speciesId=scene==='wartortle' ? 7 : scene==='battle-fire' ? 4 : 1
    state = transition(state,{type:'starter',speciesId},catalog,start,()=>0.1)
    state.box[state.buddy].level=15
    for (const id of [scene==='battle-fire' ? 309 : 25,133,7]) if (id!==speciesId) addPokemon(state,id,8,start)
    state.party = state.party.slice(0,2)
    state.items={ball:12,greatBall:3,ultraBall:2,quickBall:3,masterBall:0}
    state.counters.tools=527
    state.toolsSinceCompletion=0
    state.counters.successes=32
    state.recentTools=['read','shell','read','write','web']
    state.eggs[0].tokens=84500
    state.lastResult=null
  }
  if (['wild','miss','flee','quick-retry','last-monster','last-only','shop-wild','shiny-encounter','shiny-buddy-wild','night','buddy-night-wild',
    'weekly-shiny-catch','friendship-miss','friendship-flee','toast-catch','toast-escape'].includes(scene)) {
    state.encounter={id:'wild-'+state.nextId++,speciesId:774,captureRate:30,form:'유성의 모습',expiresAt:now+540000,hasThrown:false}
    state.dex[774]='seen'
    state.cooldownUntil=now+120000
  }
  if (scene.startsWith('regional-')) {
    const alola='알로라의 모습', galar='가라르의 모습'
    addPokemon(state,52,24,now,alola)
    state.dexForms[52][galar]='seen'
    addPokemon(state,26,28,now,alola)
    state.dex[172]='seen'
    if (scene==='regional-dex') {
      for (const id of [53,79,80,128,194,195,199,704,705,706,863,980]) state.dex[id]='seen'
      for (const id of [53,79,80,128,194,199,705,706]) {
        state.dexForms[id]=Object.fromEntries(catalog[id-1].regionalForms.map(f=>[f.name,'seen']))
      }
    }
    if (scene==='regional-encounter') {
      state.settings={weather:{mode:'real',city:{name:'서울',lat:37.57,lon:126.98}}}
      state.realWeather={kind:'clear',at:now}
      const rolls=encounterRolls(state,catalog,37,now,{regional:0})
      state=transition(state,{type:'tool',name:'read'},catalog,now,()=>rolls.shift() ?? .9)
    }
    if (scene==='regional-battle') {
      const ally=[addPokemon(state,38,50,now,alola),state.box[state.buddy],state.box[state.party[1]]]
      const opponent={...leagueOpponents()[0],party:[52,154,91].map(speciesId=>({speciesId,level:40,...(speciesId===52 && {form:galar})}))}
      state.battle=startBattle({id:'battle-'+state.nextId++,ally,opponent,seed:10},catalog)
      Object.assign(state.battle,{startedDay:state.daily.date,phase:'turn'})
      state.battleGauge=0
    }
  }
  if (scene==='season-wild') state=meet(state,activeEvent(now)?.featured[0] ?? 774,now,'read',false,5)
  if (scene==='special-encounter') {
    state=meet(state,150,now)
    state.items.masterBall=1
  }
  if (scene==='wild-level') {
    state.box[state.buddy].level=70
    state=meet(state,6,now,'read',false,38)
  }
  if (scene==='shiny-encounter' || scene==='weekly-shiny-catch') markShinyEncounter(state)
  const field=Object.hasOwn(fields,scene)
  if (field || (scene.startsWith('research-') && scene!=='research-empty') || ['toast-research','toast-bonus'].includes(scene))
    prepareResearch(state,scene,now)
  if (field && fields[scene].id) {
    if (scene==='field-cloudy-day') state.box[state.buddy].level=24
    state=meet(state,fields[scene].id,now)
  }
  if (scene.startsWith('idle-')) {
    state.gauge={tokens:42000,rolls:0,toolMark:state.counters.tools}
    state.box[state.buddy].friendship=186
  }
  if (scene==='party-grid') {
    for (const [id,level] of [[4,14],[35,18],[54,11],[58,12],[92,13],[131,22]]) addPokemon(state,id,level,now)
    state.box[state.buddy].friendship=186
    state.candies={1:3}
  }
  if (scene.startsWith('training-')) {
    const member=addPokemon(state,6,40,start,undefined,false,()=>.5)
    state.isekai={runs:[],attempts:{},guideSeen:scene==='training-new' ? [] : ['intro']}
    if (scene==='training-new') {
      Object.values(state.box).find(p=>p.speciesId===7).megaStones=['mega']
      state.keyStone={unlockedAt:now}
      state.isekai.guideSeen.push('first-stone')
    }
    if (scene==='training-atlas') {
      const biomes=new Set()
      for (let day=1; day<=99 && biomes.size<5; day++) {
        const at=start+day*86400000, uid=member.uid
        const trip=transition(state,{type:'isekai.send',uid},catalog,at,()=>.5)
        const mapId=trip.isekai.runs[0].mapId
        if (biomes.has(mapId)) continue
        biomes.add(mapId)
        advance(trip,uid,12,at)
        state=transition(trip,{type:'isekai.recall',uid},catalog,at+60000,()=>.5)
      }
      if (biomes.size!==5) throw new Error('No complete archive of portal destinations')
    }
    if (scene==='training-restrictions') {
      const team=state.party.slice(0,3)
      const choice=addPokemon(state,150,40,now)
      choice.pendingMegaClears=1
      state.isekai.pendingChoice={uid:choice.uid,options:['x','y']}
      Object.values(state.box).find(p=>p.speciesId===133).encrypted={takenAt:now}
      state.anonymous={wins:0,losses:1}
      state=transition(state,{type:'battle.start',opponentId:'gym-spout',uids:team,seed:17},catalog,now,()=>.5)
    }
    if (scene==='training-cluster') {
      const basis=state
      let clustered=false
      for (let seed=0;seed<100 && !clustered;seed++) {
        state=transition(basis,{type:'isekai.send',uid:member.uid},catalog,now,()=>seed/2**32)
        const run=state.isekai.runs[0]
        for (let turn=0;turn<32;turn++) {
          const frame=frames(run,turn,turn)[0]
          if (frame.enemies.some(e=>e.pos.join()===frame.pos.join())) {
            state=transition(state,{type:'done',id:'cluster-work',outcome:'failure'},catalog,now,()=>.5)
            clustered=frames(state.isekai.runs[0],turn,turn)[0].enemies.filter(e=>e.pos.join()===frame.pos.join()).length===2
            break
          }
          advance(state,member.uid,1,now)
        }
      }
      if (!clustered) throw new Error('No clustered engine frame')
    }
    if (['training-choice','training-stone','training-faint','training-live'].includes(scene)) {
      const uid=scene==='training-stone' ? Object.values(state.box).find(p=>p.speciesId===7).uid : member.uid
      const basis=state
      for (let seed=0;seed<100;seed++) {
        state=transition(basis,{type:'isekai.send',uid},catalog,start-7200000,()=>seed/0x100000000)
        if (scene==='training-live') {
          advance(state,uid,53,now)
          state=transition(state,{type:'done',id:'training-find',outcome:'success'},catalog,now,()=>.5)
          advance(state,uid,1,now)
        } else advance(state,uid,500,now)
        if (scene==='training-live' || state.box[uid].footprints.at(-1).outcome===(scene==='training-faint' ? 'faint' : 'clear')) break
      }
      if (scene==='training-live') {
        state.workActivity={startedAt:now,lastAt:now}
        state.isekai.runs[0].resting=false
      }
    }
  }
  if (scene==='box') {
    for (const id of [4,35,54,58]) addPokemon(state,id,12,now)
    for (let i=0;i<217;i++) {
      const id=i%10===0 ? 25 : 1+(47*i)%1025
      addPokemon(state,id,5+i%45,now-((73*i)%217+1)*1000,undefined,i%10===0,()=>(i%32)/32)
    }
  }
  if (scene==='stats') {
    Object.assign(state.box[state.buddy], { level:50, ivs:[31,24,18,30,29,26] })
    state.box[Object.keys(state.box).find(uid => state.box[uid].speciesId === 133)].ivs = [0,1,7,12,17,22]
  }
  if (scene==='anonymous' || scene==='battle' || scene==='battle-fire' || scene==='battle-legend') {
    state.party=Object.keys(state.box)
    for (const uid of state.party) state.box[uid].ivs=[16,16,16,16,16,16]
    state.league={badges:2,eliteWins:0,clears:0}
    if (params.has('league')) {
      for (const id of [58,147]) addPokemon(state,id,50,now)
      state.league={badges:8,eliteWins:2,clears:0,roster:[...state.party]}
    }
    if (scene==='battle-legend' && params.get('cleared')==='1') {
      state.league={badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}
      state.legend={week:'2026-W01',beaten:['legend-hopper'],defeated:['legend-torvalds','legend-hopper']}
      if (params.has('allLegends')) state.legend.defeated=legends.filter(row=>row.pair!==undefined).map(row=>row.id)
      if (params.has('allLegends') && params.has('bossWon')) {
        state.legend.finalDefeated=true
        state.legend.beaten.push('legend-von-neumann')
      }
      const team=(params.has('allLegends') ? [150,382,483] : [493,644,716]).map(id=>addPokemon(state,id,100,now,undefined,false,()=>.99))
      state.party=team.map(p=>p.uid)
      state.buddy=state.party[0]
    }
    state.trainerDay={date:state.daily.date,results:{normal:'won'}}
    state.battleGauge=85
    state.box[state.buddy].friendship=186
    state.wallet={balance:190,purchaseSeq:0,date:state.daily.date,dayTokens:0}
    if(scene==='anonymous'){
      const pokemon=addPokemon(state,774,12,now,'코어의 모습',true,()=>.5)
      state.buddy=pokemon.uid
      if(!state.party.includes(pokemon.uid))state.party[state.party.length-1]=pokemon.uid
      pokemon.encrypted={takenAt:now}
      state.anonymous={wins:0,losses:1}
      state.wallet.balance=params.has('poor')?0:600
      state=transition(state,{type:'tool',name:'read'},catalog,now,()=>0)
    }
    // The fire preview covers both the opening matchup and the gym leader's defeat portrait.
    if (scene==='battle-fire') {
      state.box[state.buddy].exp=nextLevelExp(15,state.box[state.buddy].speciesId)-10
      for (const uid of state.party.slice(1)) state.box[uid].level=50
      Object.assign(state.box[state.party[1]],{exp:nextLevelExp(50,state.box[state.party[1]].speciesId)-1,friendship:80})
    }
  }
  if (scene==='battle-replacement') {
    const reserves=[154,91].map(id=>addPokemon(state,id,100,now,undefined,id===154,()=>.5))
    state.party=[state.buddy,...reserves.map(p=>p.uid)]
    state=transition(state,{type:'battle.start',opponentId:leagueOpponents()[0].id,seed:7},catalog,now,()=>.5)
    state.battle.ally.members[0].hp=1
    state.battle.foe.gauge=100
    state.battle.phase='turn'
  }
  if (scene==='battle-arceus') {
    const ally=[493,802,6].map(id=>addPokemon(state,id,42,now,undefined,false,()=>.9))
    const opponent={...leagueOpponents()[0],party:[493,593,462].map(speciesId=>({speciesId,level:40}))}
    state.battleGauge=0
    state.battle=startBattle({id:'battle-'+state.nextId++,ally,opponent,seed:4},catalog)
    state.battle.startedDay=state.daily.date
  }
  if (scene==='battle-mega' || scene==='legend-mega') {
    state.isekai={runs:[],attempts:{},guideSeen:['first-stone']}
    const legend=scene==='legend-mega'
    const lead=scene==='battle-mega' && ['149','359'].includes(params.get('id')) ? Number(params.get('id')) : 6
    const allies=[lead,3,9].map(id=>addPokemon(state,id,legend ? 100 : 50,now,undefined,params.has('shiny'),()=>.5))
    state.keyStone={unlockedAt:now}
    state.battleGauge=0
    allies[0].megaStones=lead===359 ? ['mega','z'] : lead===149 ? ['mega'] : ['x','y']
    const opponent=legend ? legendOpponents(state.daily.date)[0] :
      {...leagueOpponents()[0],party:[143,52,91].map(speciesId=>({speciesId,level:50}))}
    if (legend) {
      state.league={badges:8,eliteWins:0,clears:1,lastClearWeek:'2025-W52'}
      if (params.has('shiny')) opponent.party[0].shiny=true
    }
    state.battle=startBattle({id:'battle-'+state.nextId++,ally:allies,opponent,seed:4},catalog)
    Object.assign(state.battle,{startedDay:state.daily.date,phase:'turn'})
  }
  if (scene==='battle-ability') {
    const ally=[params.has('expanded') ? 52 : 38,154,91].map(id=>addPokemon(state,id,50,now,undefined,false,()=>.5))
    const opponent={...leagueOpponents()[0],party:[37,154,91].map(speciesId=>({speciesId,level:50}))}
    state.battleGauge=0
    state.battle=startBattle({id:'battle-'+state.nextId++,ally,opponent,seed:4},catalog)
    Object.assign(state.battle,{startedDay:state.daily.date,phase:'turn',turns:50,seq:50})
  }
  if (scene==='battle-form') {
    const id=Number(params.get('id'))
    const ids=id===351 ? [681,351,91] : [id,154,91]
    const ally=ids.map(n=>addPokemon(state,n,50,now,undefined,params.has('shiny'),()=>.5))
    const opponent={...leagueOpponents()[0],party:[id===746?8:324,154,91].map(speciesId=>({speciesId,level:28}))}
    state.battleGauge=0
    state.battle=startBattle({id:'battle-'+state.nextId++,ally,opponent,seed:10,weather:'rain'},catalog)
    Object.assign(state.battle,{startedDay:state.daily.date,phase:'turn',turns:50,seq:50})
    const lead=state.battle.ally.members[0]
    if (id===746) lead.hp=Math.floor(lead.maxHp/4)+1
  }
  if (scene==='battle-ultimate') {
    const ally=[6,154,91].map((id,i)=>addPokemon(state,id,[50,100,48][i],now,undefined,params.has('shiny') && i===0,()=>.5))
    const opponent={...leagueOpponents()[0],party:[182,52,91].map(speciesId=>({speciesId,level:50}))}
    state.battleGauge=100
    const recentTools=[params.has('resonance') ? 'shell' : 'web']
    state.battle=startBattle({id:'battle-'+state.nextId++,ally,opponent,seed:73,gauge:100,recentTools},catalog)
    state.battle.foe.gauge=100
    Object.assign(state.battle,{startedDay:state.daily.date,phase:'turn'})
  }
  if (scene==='toast-bigTask') state.toolsSinceCompletion=BIG_TASK_TOOLS
  if (scene==='toast-streak') state.successStreak=SHINY_STREAK-1
  if (scene==='weather-settings') {
    state=transition(state,{type:'weather.set',mode:'real',city:{name:'서울',lat:37.57,lon:126.98}},catalog,now,()=>0.1)
    state=transition(state,{type:'weather',kind:'snow',at:now},catalog,now,()=>0.1)
  }
  if (scene==='shiny-buddy-802') {
    addPokemon(state,802,12,now,undefined,true)
    state.buddy=state.party.at(-1)
  }
  if (scene==='dex-evolution') {
    for (const id of [2,3,134,135,136,196,197,470,471,700]) state.dex[id]='seen'
  }
  if (['shiny-party','shiny-buddy','shiny-buddy-wild','dex-grid','trainer'].includes(scene)) {
    state.box[state.buddy].shiny=true
    addPokemon(state,4,12,now)
    for (const id of [2,5,10,12,15,17,18,19]) state.dex[id]='seen'
    state.shinyDex={1:'caught',5:'seen'}
  }
  if (['trainer','toast-buy','season','season-wild'].includes(scene))
    state.wallet={balance:460,purchaseSeq:0,date:state.daily.date,dayTokens:1_000_000,laterTokensPerCoin:COIN_RULES.laterTokensPerCoin}
  if (['toast-hatch','toast-hatch-encounter'].includes(scene)) {
    state.eggs[0].tokens=199_500
    state.tokenBaseline={'shop-demo':200_000}
    if (scene==='toast-hatch-encounter') state.gauge={tokens:99_000,rolls:0,toolMark:state.counters.tools}
  }
  if (scene==='toast-evolution') state.box[state.buddy].exp=nextLevelExp(15,state.box[state.buddy].speciesId)-1
  if (scene==='wild') {
    state.box[state.buddy].exp=nextLevelExp(15,state.box[state.buddy].speciesId)-1
    const eevee=Object.values(state.box).find(p=>p.speciesId===133)
    Object.assign(eevee,{level:19,exp:nextLevelExp(19,133)-1,friendship:80})
  }
  if (scene==='miss') state.items.greatBall=1
  if (scene==='last-monster') state.items={ball:1,greatBall:0,ultraBall:2,quickBall:3}
  if (scene==='last-only') state.items={ball:0,greatBall:1,ultraBall:0,quickBall:0}
  if (scene==='shop') {
    // Existing progression predates the shop. Only new observations can earn money.
    delete state.wallet
    state.eggs=[]
    state.daily.rawExp=600
    state.tokenBaseline={'shop-demo':200_000}
  }
  if (scene==='shop-items') {
    state.wallet={balance:21_000,purchaseSeq:0,date:state.daily.date,dayTokens:0}
    state.consumables={rareCandy:1,silverCap:1}
    state.box[state.buddy].ivs=[31,3,8,13,21,29]
    state.box[state.buddy].exp=110
  }
  if (scene==='shop-wild') {
    state.items={ball:0,greatBall:0,ultraBall:0,quickBall:0,masterBall:0}
    state.wallet={balance:SHOP_PRICES.masterBall+SHOP_PRICES.ball,purchaseSeq:4,date:state.daily.date,dayTokens:0}
  }
  if (scene==='branch') {
    addPokemon(state,79,36,now)
    const slowpoke=Object.values(state.box).find(p=>p.speciesId===79)
    slowpoke.exp=nextLevelExp(36,79)-1
  }
  if (scene==='candy') {
    const pikachu=Object.values(state.box).find(p=>p.speciesId===25)
    Object.assign(pikachu,{level:19,exp:nextLevelExp(19,25)-1,friendship:80})
    addPokemon(state,26,MAX_LEVEL,now)
    state.party=state.party.filter(uid=>uid!==pikachu.uid)
  }
  if (scene==='locked') state.counters.tools=320
  if (scene==='trade-origin') {
    const offered={speciesId:64,level:16,exp:0,ivs:[12,25,9,30,22,18],ball:'greatBall',caughtAt:Date.UTC(2026,10,30)}
    const sender={trainer:params.get('trainer') ?? '이슬',speciesId:25}
    state=receiveTradedPokemon(state,offered,sender,'preview-origin',Date.UTC(2026,11,1,15,1),catalog)
  }
  if (scene==='growth') {
    const level=MAX_LEVEL-2
    addPokemon(state,45,level,now)
    state.buddy=state.party.at(-1)
    Object.assign(state.box[state.buddy],{exp:nextLevelExp(level,45)-10,friendship:253})
    state.candies={43:3}
  }
  if (scene==='wartortle') state.box[state.buddy].exp=nextLevelExp(15,state.box[state.buddy].speciesId)-1
  if (scene==='companions') {
    for (const id of [2,3,4,5,6,8,9,597,1025]) addPokemon(state,id,16,now)
  }
  if (/^tier-[0-4]$/.test(scene)) state.box[state.buddy].friendship=[38,88,126,186,241][Number(scene.at(-1))]
  if (scene==='buddy-caught') {
    state.box[state.buddy].level=24
    state.box[state.buddy].friendship=186
    prepareResearch(state,'research-bonus-claimed',now)
    state=catchWild(meet(state,25,now),now)
  }
  if (scene==='buddy-failure') state=transition(state,{type:'done',id:'first-attempt',outcome:'failure'},catalog,now,()=>.5)
  if (['buddy-friendship','toast-friendship','toast-pickup'].includes(scene)) {
    state.box[state.buddy].friendship=scene==='toast-pickup' ? 186 : 148
    state=transition(state,{type:'done',id:'pair-work',outcome:'success'},catalog,now,()=>.03)
  }
  if (scene==='toast-research-auto') prepareResearch(state,'research-ready',start)
  if (scene==='toast-weekly') state=transition(state,{type:'tool',name:'read'},catalog,start,()=>.9)
  if (scene==='report-this-week' || scene==='report-last-week') state=recordedWeeks()
  if (scene==='report-empty') delete state.weekly // A returning trainer's first week with reporting enabled.
  if (scene==='friendship-miss' || scene==='friendship-flee') {
    state.box[state.buddy].friendship=149
    state.buddySince=now-28*60000
  }
  const sync=scene==='conflict' ? {status:'conflict',message:'이어갈 진행을 선택하세요.',lastSyncedAt:now-3600000,
    conflict:{token:'fixture',heads:[{id:'remote',label:'두 번째 PC'}],localAvailable:true}} : scene==='drive-import' ? {status:'pending',message:'Drive 백업을 가져올지 선택해 주세요.',driveImport:'offer',lastSyncedAt:null} : {...local}
  if (scene==='shop-items' && params.has('paused')) sync.progressPaused=true
  if (scene.startsWith('mp-')) {
    if (scene==='mp-team' && params.has('shiny')) {
      for (const member of Object.values(state.box)) member.shiny=true
    }
    if (!scene.startsWith('mp-hall')) {
      addPokemon(state,35,16,now).encrypted={takenAt:now}
      state.anonymous={wins:0,losses:1}
    }
    state.party=scene.startsWith('mp-trade') ? [state.buddy] : Object.keys(state.box)
    if (scene==='mp-trade' && params.has('sendBall'))
      Object.values(state.box).find(p=>p.uid!==state.buddy && !p.encrypted).ball=params.get('sendBall')
    if (scene==='mp-mega') {
      state.isekai={runs:[],attempts:{},guideSeen:['first-stone']}
      const lead=addPokemon(state,6,50,now,undefined,params.has('shiny'),()=>.5)
      lead.megaStones=['x','y']
      state.party=[lead.uid,...state.party.filter(id=>id!==lead.uid && !state.box[id].encrypted).slice(0,2)]
      state.keyStone={unlockedAt:now}
    }
    if (scene==='mp-hall-champion') {
      for (const id of [58,147]) addPokemon(state,id,80,now)
      state.league={badges:8,eliteWins:4,clears:0}
      state.party=state.party.filter(id=>!state.box[id].encrypted)
      for (const id of state.party) state.box[id].level=100
      state=transition(state,{type:'battle.start',opponentId:'champion-release',seed:12},catalog,now,()=>.5)
      state.battle.foe.members.forEach((p,i)=>p.hp=i===0 ? 1 : 0)
      state.battle.foe.endured=true
      state.battle.foe.guardsLeft=0
      state.battle.ally.seen=[0,1,2]
      while (state.battle.phase!=='won' && state.battle.seq<20)
        state=transition(state,{type:'battle.act',id:state.battle.id,seq:state.battle.seq,action:{type:'auto'},championAccount:'me'},catalog,now,()=>.5)
    }
  }
  if (scene==='achievements') {
    for (let id=1; id<=503; id++) state.dex[id]='caught'
    state.counters.successes=99
    state.counters.tools=1320
  }
  if (params.has('paused')) Object.assign(sync,{status:'displaced',progressPaused:true})
  const guide = scene.startsWith('guide-') ? scene.slice(6) : params.get('unseenGuide')
  state.guides = { seen: guide === 'onboarding' ? [] : Object.keys(guidePageCounts).filter(id => id !== guide) }
  if (!validateGame(state)) throw new Error('Invalid panel fixture')
  const model={state,sync,scene,throws:0,clockOffset:now-wallTime,rolls:[],pollWeather:await weatherPoller(weatherFetch)}
  if (scene==='branch') model.alternateSave=structuredClone(state)
  // Use an in-memory save and the host's real action queue
  // so a rejected replay returns feedback without replacing durable progress.
  const save={
    load:async()=>model.state,
    write:async next=>{model.state=next},
    seed:async next=>{model.state=next},
  }
  model.session=gameSession(save,catalog,()=>{},()=>Date.now()+model.clockOffset,()=>model.rolls.shift() ?? 0.01)
  if (scene==='mp-friends') await model.session.action({type:'title.select',id:'successes-10'})
  if (scene==='achievements') {
    await model.session.action({type:'title.select',id:'kanto-151'})
    await model.session.action({type:'achievement.claim',id:'dex-300'})
  }
  if (scene.startsWith('mp-') || scene==='achievements') model.multiplayer=multiplayerFixture(model,catalog,params)
  if (params.has('unsigned') && model.multiplayer) {
    const member=model.state.box[model.state.party.find(id=>!model.state.box[id].encrypted)]
    delete member.receipt
  }
  if (scene==='mp-trade-result') await model.multiplayer('trade.claim',{confirm:true})
  return model
}
function bridge(session,clockOffset) {
  // Exposes the exact *frame* facade, including an explicit second click for external opens.
  return `<script>
    (() => {
      const listeners=new Map();
      const url=new URL(location.href);
      const scene=url.searchParams.get('scene');
        let offset=${JSON.stringify(clockOffset)};
      if (offset) {
        const Clock=Date;
        window.Date=class extends Clock {
          static now() { return Clock.now()+offset; }
          constructor(...args) { super(...(args.length ? args : [Clock.now()+offset])); }
        };
      }
      url.searchParams.set('session',${JSON.stringify(session)});
      history.replaceState(null,'',url);
      window.orca={
        storage:{
          async get(key) { return JSON.parse(localStorage.getItem(${JSON.stringify(session)}+key)); },
          async set(key,value) { localStorage.setItem(${JSON.stringify(session)}+key,JSON.stringify(value)); }
        },
        plugin:{
          on(name,callback) {listeners.set(name,callback); return {dispose:()=>listeners.delete(name)}},
          async request(name,input) {
            const response=await fetch('/fixture/'+${JSON.stringify(session)},{
              method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,input})});
            if (!response.ok) throw new Error(await response.text() || 'Fixture request failed');
            if (response.headers.has('X-Preview-Offset')) offset=Number(response.headers.get('X-Preview-Offset'));
            const result=await response.json();
            if (['game.action','fixture.auto','fixture.tool','fixture.done','fixture.tokens','fixture.restore','fixture.shopMidnight','fixture.mp','trade.confirm','trade.claim','weather.set','sync.reclaim','sync.resolve','sync.skipDrive','sync.importDrive'].includes(name)) listeners.get('game.changed')?.();
            return result;
          }},
        shell:{openExternal:async () => {
          document.body.dataset.openedByGesture=String(navigator.userActivation.isActive);
          return {opened:true};
        }}
      };
      document.addEventListener('DOMContentLoaded',()=>{
        const battleRoom=['mp-team','mp-arena','mp-mega','mp-replacement','mp-grace','mp-end'].includes(scene);
        const target=battleRoom || scene==='mp-hall-champion' ? 'battle' :
          scene?.startsWith('mp-') && scene!=='mp-active' ? 'multiplayer' : scene?.startsWith('tier-') ? 'party' : scene?.startsWith('report-') ? 'report' :
          scene?.startsWith('research-') || scene==='toast-bonus' ? 'research' : scene==='weather-settings' ? 'weather' :
          ({'shiny-party':'party','dex-grid':'dex',trainer:'trainer',achievements:'achievements','toast-buy':'shop',
            'guide-battle':'battle','guide-party':'party','guide-dex':'dex','guide-shop':'shop','guide-trainer':'trainer','guide-multiplayer':'multiplayer'})[scene];
        if (target) navigate(target);
        // Deep-link into the same public controls a trainer uses, once the fake worker has replied.
        const steps=battleRoom ? ['#battle [data-action="mp-room"]'] :
          scene==='mp-own-profile' ? ['[data-section="profile"]'] :
          scene==='mp-profile' ? ['[data-action="mp-peer"][data-uid="trainer-sol"]'] :
          scene==='mp-profile-fallback' ? ['[data-action="mp-peer"][data-uid="trainer-rin"]'] :
          scene==='mp-records' ? ['[data-action="mp-records"]'] :
          scene==='mp-pending' ? ['[data-section="trade"]'] :
          ['mp-trade','mp-trade-open','mp-trade-result'].includes(scene) ? ['[data-section="trade"]','#mp-content [data-action="mp-room"]'] : [];
        if (steps.length) {
          const advance=()=>{
            const button=document.querySelector(steps[0]);
            if (!button || button.disabled || !button.getClientRects().length) return;
            steps.shift();
            if (!steps.length) observer.disconnect();
            button.click();
          };
          const observer=new MutationObserver(advance);
          observer.observe(document.body,{subtree:true,childList:true,attributes:true});
          advance();
        }
        if (scene?.startsWith('tier-')) {
          const roster=document.querySelector('#party');
          const ready=new MutationObserver(()=>{
            const buddy=roster.querySelector('.member:has(.badge)');
            if (!buddy) return;
            ready.disconnect();
            buddy.click();
          });
          ready.observe(roster,{subtree:true,childList:true});
        }
        if (scene==='report-last-week') {
          const last=document.querySelector('#report-previous');
          last.open=true;
          const ready=new MutationObserver(()=>{
            if (last.hidden) return;
            ready.disconnect();
            last.scrollIntoView();
          });
          ready.observe(last,{attributes:true});
        }
        if (scene==='weather-settings') {
          const search=new MutationObserver(()=>{
            if (document.querySelector('#city-picker').hidden) return;
            search.disconnect();
            const input=document.querySelector('#city-query');
            input.value='광주'; input.dispatchEvent(new Event('input'));
          });
          search.observe(document.querySelector('#weather'),{subtree:true,attributes:true});
        }
        if (!scene?.startsWith('toast-')) return;
        const play=new MutationObserver(()=>{
          const button=scene==='toast-bonus' ? document.querySelector('.research-task .claim-button') :
            scene==='toast-buy' ? document.querySelector('.shop-buy:not([aria-disabled="true"])') :
            document.querySelector('.catch-button:not(:disabled)');
          if (!button && !document.querySelector('.hero-title')) return;
          play.disconnect();
          if (['toast-research','toast-bigTask','toast-streak','toast-evolution'].includes(scene)) void window.orca.plugin.request('fixture.done');
          else if (scene.startsWith('toast-hatch')) void window.orca.plugin.request('fixture.tokens',{total:201000});
          else button?.click();
        });
        play.observe(document.body,{subtree:true,childList:true});
      });
    })();
  </script>`
}

async function run(model,name,input) {
  if (name==='isekai.image') return trainingImage(await model.session.open(),input)
  if (['isekai.destination','isekai.live','isekai.footprints','isekai.replay'].includes(name))
    return trainingRead(await model.session.open(),name,input)
  if (name==='battle.panelPresence') return null
  if (name==='battle.formArt') return battleFormArt(formArtQuery(input))
  if (name==='battle.allyBack') {
    const {id,shiny,still}=allyBackQuery(input)
    return allyBack(await model.session.get(),id,shiny,still)
  }
  if (/^(account|profile|friends|multiplayer|records|battle|trade|hall)\./.test(name) || ['fixture.mp','sync.reclaim'].includes(name)) {
    if (!model.multiplayer && name==='account.status') return {uid:null,verified:false,online:false,replaced:false,error:null,levelRule:'free'}
    return model.multiplayer(name,input)
  }
  if (name==='fixture.expire') {
    if (model.scene!=='journal-encounter' || !model.state.encounter) throw new Error('No pending fixture expiry')
    model.clockOffset=model.state.encounter.expiresAt-Date.now()
  }
  // Each scripted duplicate encounter takes place after the real cooldown.
  if (model.scene==='candy' && name==='fixture.tool')
    model.clockOffset=Math.max(model.clockOffset,model.state.cooldownUntil-Date.now())
  // Cross the boundary on the throw itself, after the initial tick and sprite reads.
  if (name==='game.action' && input?.type==='throw' && !model.advanced &&
      ['weekly-shiny-catch','friendship-flee','friendship-miss'].includes(model.scene)) {
    model.advanced=true
    model.clockOffset+=3*60000
  }
  const now=Date.now()+model.clockOffset
  let state
  switch (name) {
    case 'fixture.shopMidnight':
      if (model.scene!=='shop-items') throw new Error('This scene does not simulate a shop rollover')
      model.clockOffset=new Date(now).setHours(24,0,0,0)-Date.now()
      model.advanced=true
      state=await model.session.get()
      break
    case 'fixture.restore':
      if (!['discovery','branch'].includes(model.scene)) throw new Error('This scene does not simulate a restore')
      if (model.scene==='branch') {
        // Restore both directions between real saves of the same individual.
        const previous=model.state
        model.state=model.alternateSave
        model.alternateSave=previous
      } else model.state=(await fixture('discovery')).state
      await model.session.reload()
      break
    case 'fixture.tool': {
      if (model.scene.startsWith('training-')) {
        state=await model.session.action({type:'tool',name:'read'},true)
        break
      }
      if (!['discovery','candy'].includes(model.scene)) throw new Error('This scene does not simulate tool calls')
      const target=model.scene==='discovery' ? 774 : 25
      // Pick the middle of the species interval; let the engine handle the encounter.
      model.rolls=encounterRolls(model.state,catalog,target,now)
      state=await model.session.action({type:'tool',name:'read'},true)
      break
    }
    case 'fixture.done':
      if (!['achievements','wild','branch','wartortle','growth','buddy-failure','toast-evolution','toast-research','toast-bigTask','toast-streak'].includes(model.scene)) throw new Error('This scene does not simulate completed work')
      state=await model.session.action({type:'done',id:'done-'+model.state.counters.successes,outcome:'success'},true)
      break
    case 'fixture.tokens':
      if (!['shop','toast-hatch','toast-hatch-encounter'].includes(model.scene) || !Number.isSafeInteger(input?.total) || input.total<0) throw new Error('Invalid token fixture usage')
      state=await model.session.action({type:'tokens',sessions:[{id:'shop-demo',total:input.total}]},true)
      break
    case 'fixture.auto': {
      if (model.scene !== 'field-rain-night') throw Error('Unexpected auto throw')
      const { ball } = autoCatchPlan(model.state,catalog,now)
      state=await model.session.autoThrow({type:'throw',encounterId:model.state.encounter.id,source:'auto',
        ball,timing:1,expectedThrows:throwCount(model.state)},()=>true)
      break
    }
    case 'game.action': {
      const action=playerAction(input)
      if (action.type==='throw') {
        // The first miss leaves this encounter available for a successful retry.
        const miss=(firstMissScenes.has(model.scene) || model.scene==='friendship-miss') && model.throws++===0
        model.rolls=action.ball==='masterBall' ? [0.999999,0.01] : miss ? [0.99,0.99] : ['flee','toast-escape','friendship-flee'].includes(model.scene) ? [0.99,0.01] : []
      }
      if (action.type==='battle.act') {
        const {state,events}=await model.session.battleTurn(action)
        return {...snapshot(state,catalog,model.sync,1,Date.now()+model.clockOffset),evolution:model.session.evolution,battleEvents:events}
      }
      state=await model.session.action(action)
      break
    }
    case 'fixture.expire': case 'game.get': state=await model.session.get(); break
    case 'weather.search': return searchCities(weatherSearchQuery(input),weatherFetch)
    case 'weather.set': {
      state=await model.session.action({type:'weather.set',...weatherSetParams(input)})
      const event=await model.pollWeather(state,now)
      if (event) await model.session.weather(event,state.settings.weather.city)
      state=await model.session.get()
      break
    }
    case 'dex.page': return dexPage(await model.session.get(),catalog,now,pageQuery(input))
    case 'dex.detail': return dexDetail(await model.session.get(),catalog,now,spriteQuery(input))
    case 'dex.sprite': {
      const {id,shiny,artId}=dexSpriteQuery(input)
      return sprite(id,shiny,shiny ? await model.session.get() : undefined,artId)
    }
    case 'buddy.encryptedAtlas': return encryptedPetAtlas(await model.session.get(),spriteQuery(input))
    case 'buddy.sprite': case 'buddy.battle': {
      const id=spriteQuery(input), state=await model.session.get()
      return name==='buddy.sprite' ? buddySprite(state,id) : buddyBattle(state,id)
    }
    case 'sync.status': return model.sync
    case 'sync.importDrive':
    case 'sync.skipDrive':
      if (input!==model.sync.driveImport) throw new Error('Stale offer')
      model.sync={status:'synced',message:'클라우드 백업과 이 PC의 진행이 같습니다.',lastSyncedAt:Date.now()}
      return model.sync
    case 'sync.resolve':
      if (input.token!==model.sync.conflict?.token) throw new Error('Stale choice')
      model.sync={status:'synced',message:'선택한 기록을 저장했습니다.',lastSyncedAt:now}
      return model.sync
    case 'sync.now': return model.sync
    default: throw new Error('Unregistered fixture handler')
  }
  const timing=name==='game.get' ? input?.timing : undefined
  // The action may have recorded its result after the request began.
  return {...snapshot(state ?? model.state,catalog,model.sync,timing,Date.now()+model.clockOffset),evolution:model.session.evolution,lastThrow:model.session.lastThrow}
}
export async function startPanelPreview(port = 0) {
  const models=new Map()
  const server=createServer(async (req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1')
    try {
      if (req.method==='GET' && url.pathname==='/panel/index.html') {
        const scene=url.searchParams.get('scene') ?? 'wild'
        const previous=url.searchParams.get('session')
        const session=models.get(previous)?.scene===scene ? previous : randomUUID()
        if (!models.has(session)) models.set(session,await fixture(scene,url.searchParams))
        const html=await readFile(new URL('panel/index.html',root),'utf8')
        const imageSources=url.searchParams.get('images')==='data' ? 'data:' : "'self' data: blob:"
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
          'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src "+imageSources+"; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"})
        res.end(html.replace('<script src="./panel.js"',bridge(session,models.get(session).clockOffset)+'<script src="./panel.js"'))
        return
      }
      if (req.method==='POST' && url.pathname.startsWith('/fixture/')) {
        const model=models.get(url.pathname.slice('/fixture/'.length))
        if (!model) throw new Error('Unknown fixture')
        let body=''
        for await (const part of req) { body+=part; if (body.length>4000) throw new Error('Oversized request') }
        const {name,input}=JSON.parse(body)
        const output=await run(model,name,input)
        res.writeHead(200,{'Content-Type':'application/json',...(model.advanced && {'X-Preview-Offset':model.clockOffset})})
        res.end(JSON.stringify(output)); return
      }
      const file=url.pathname.slice(1)
      const panelAsset=/^panel\/(?:(?:panel|multiplayer|battle|isekai-view)\.(?:css|js)|battle-(?:fx|sizes)\.js|encrypted-pet\.js|trainer-art\.js)$/.test(file)
      const pokemonArt=/^sprites\/(?:dex(?:-shiny)?\/(?:\d{1,4}|forms\/\d{5})\.png|battle(?:-back)?(?:-shiny)?\/(?:\d{1,4}|forms\/\d{5})(?:-still)?\.webp|mega\/symbol\.svg|mega\/(?:back\/)?(?:normal|shiny)\/(?:\d{1,4}-(?:mega|x|y)|\d{5})(?:-still)?\.webp)$/.test(file)
      const trainerArt=/^sprites\/trainers\/(?:jobs\/[a-z-]+\/v[012]-(?:idle|throw)|anonymous\/v[012]-(?:idle|throw|lose)|(?:league|legends)\/[a-z-]+\/(?:idle|throw|lose))\.png$/.test(file)
      if (!panelAsset && !pokemonArt && !trainerArt) { res.writeHead(404); res.end(); return }
      const type=file.endsWith('png') ? 'image/png' : file.endsWith('webp') ? 'image/webp' : file.endsWith('svg') ? 'image/svg+xml' : file.endsWith('css') ? 'text/css' : 'text/javascript'
      res.writeHead(200,{'Content-Type':type}); res.end(await readFile(new URL(file,root)))
    } catch (error) { if (!res.headersSent) res.writeHead(400); res.end(error.message) }
  })
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
  return server
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=await startPanelPreview(Number(process.argv[2] ?? 0))
  console.log('http://127.0.0.1:'+server.address().port+'/panel/index.html?scene=wild')
}
