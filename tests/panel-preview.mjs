// Local visual fixture. Run with Node 24; the printed loopback URL is test-only.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createGame, eligibleEncounterOdds, markShinyEncounter, SHOP_PRICES, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon, MAX_LEVEL, nextLevelExp } from '../src/engine/progression.ts'
import { BIG_TASK_TOOLS, gameWeather, SHINY_STREAK } from '../src/engine/environment.ts'
import { generateResearch } from '../src/engine/research.ts'
import { buddyBattle, buddySprite, dexPage, readCatalog, snapshot, sprite } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { dexSpriteQuery, pageQuery, playerAction, spriteQuery, weatherSearchQuery, weatherSetParams } from '../src/host/requests.ts'
import { searchCities, weatherPoller } from '../src/host/weather.ts'

process.env.TZ='Asia/Seoul'
const root = new URL('../', import.meta.url)
const catalog = await readCatalog()
const local = {status:'local',message:'이 PC에 저장하고 있습니다.',lastSyncedAt:null}
const firstMissScenes=new Set(['miss','discovery','quick-retry','last-monster','last-only','shop-wild'])
const fields={
  'field-clear-day':{id:4,weather:'clear',period:'day'},
  'field-rain-night':{id:54,weather:'rain',period:'night'},
  'field-partly-cloudy-dawn':{id:133,weather:'partlyCloudy',period:'dawn'},
  'field-cloudy-day':{id:35,weather:'cloudy',period:'day'},
  'field-windy-dawn':{id:16,weather:'windy',period:'dawn'},
  'field-snow-day':{id:220,weather:'snow',period:'day'},
  'field-fog-dusk':{id:200,weather:'fog',period:'dusk'},
}
function sceneTime(scene,params,wallTime) {
  const field=scene==='weather-settings' ? fields['field-clear-day'] : Object.hasOwn(fields,scene) ? fields[scene] : null
  const hour=field ? {dawn:6,day:11,dusk:18,night:22}[params.get('period') ?? field.period] :
    ['night','buddy-night','buddy-night-wild'].includes(scene) ? 23 : params.has('hour') ? Number(params.get('hour')) : null
  if (hour===null) return wallTime
  if (!Number.isInteger(hour) || hour<0 || hour>23) throw new Error('Invalid preview hour')
  const at=new Date(2026,5,1,hour,15)
  for (let days=0; days<366; days++,at.setDate(at.getDate()+1)) {
    if (!field || gameWeather(at.getTime())===field.weather) return at.getTime()
  }
  throw new Error('No matching game weather for '+scene)
}
function encounterRolls(state,target,now) {
  const weights=eligibleEncounterOdds(state,catalog,now)
  const sum=Object.values(weights).reduce((a,b)=>a+b,0)
  const before=catalog.slice(0,target-1).reduce((a,row)=>a+weights[row.id],0)
  return [0.01,(before+weights[target]/2)/sum,0.1]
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
  let state = createGame(now)
  if (!['starter','research-empty'].includes(scene)) {
    const speciesId=scene==='wartortle' ? 7 : 1
    state = transition(state,{type:'starter',speciesId},catalog,now,()=>0.1)
    state.box[state.buddy].level=15
    for (const id of [25,133,7]) if (id!==speciesId) addPokemon(state,id,8,now)
    state.party = state.party.slice(0,2)
    state.items={ball:12,greatBall:3,ultraBall:2,quickBall:3,masterBall:0}
    state.counters.tools=527
    state.toolsSinceCompletion=0
    state.counters.successes=32
    state.recentTools=['read','shell','read','write','web']
    state.eggs[0].tokens=84500
    state.lastResult=null
  }
  if (['wild','miss','flee','quick-retry','last-monster','last-only','shop-wild','shiny-encounter','shiny-buddy-wild','night','buddy-night-wild','toast-catch','toast-escape'].includes(scene)) {
    state.encounter={id:'wild-'+state.nextId++,speciesId:774,captureRate:30,form:'유성의 모습',expiresAt:now+540000,hasThrown:false}
    state.dex[774]='seen'
    state.cooldownUntil=now+120000
  }
  if (scene==='shiny-encounter') markShinyEncounter(state)
  const field=Object.hasOwn(fields,scene)
  if (field || (scene.startsWith('research-') && scene!=='research-empty') || ['toast-research','toast-bonus'].includes(scene))
    prepareResearch(state,scene,now)
  if (field) {
    const rolls=encounterRolls(state,fields[scene].id,now)
    state=transition(state,{type:'tool',name:'read'},catalog,now,()=>rolls.shift() ?? 0.1)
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
  if (['shiny-party','shiny-buddy','shiny-buddy-wild','dex-grid','trainer','report-this-week','report-last-week','toast-weekly'].includes(scene)) {
    state.box[state.buddy].shiny=true
    addPokemon(state,4,12,now)
    for (const id of [2,5,10,12,15,17,18,19]) state.dex[id]='seen'
    state.shinyDex={1:'caught',5:'seen'}
  }
  if (['trainer','toast-buy'].includes(scene))
    state.wallet={balance:190,purchaseSeq:0,date:state.daily.date,dayTokens:1_000_000}
  if (['toast-hatch','toast-hatch-encounter'].includes(scene)) {
    state.eggs[0].tokens=199_500
    state.tokenBaseline={'shop-demo':200_000}
    if (scene==='toast-hatch-encounter') state.gauge={tokens:99_000,rolls:0,toolMark:state.counters.tools}
  }
  if (scene==='toast-evolution') state.box[state.buddy].exp=nextLevelExp(15)-1
  if (scene==='wild') {
    state.box[state.buddy].exp=nextLevelExp(15)-1
    const eevee=Object.values(state.box).find(p=>p.speciesId===133)
    Object.assign(eevee,{level:19,exp:nextLevelExp(19)-1,friendship:80})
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
  if (scene==='shop-wild') {
    state.items={ball:0,greatBall:0,ultraBall:0,quickBall:0,masterBall:0}
    state.wallet={balance:SHOP_PRICES.masterBall+SHOP_PRICES.ball,purchaseSeq:4,date:state.daily.date,dayTokens:0}
  }
  if (scene==='branch') {
    addPokemon(state,79,36,now)
    const slowpoke=Object.values(state.box).find(p=>p.speciesId===79)
    slowpoke.exp=nextLevelExp(36)-1
  }
  if (scene==='candy') {
    const pikachu=Object.values(state.box).find(p=>p.speciesId===25)
    Object.assign(pikachu,{level:19,exp:nextLevelExp(19)-1,friendship:80})
    addPokemon(state,26,MAX_LEVEL,now)
    state.party=state.party.filter(uid=>uid!==pikachu.uid)
  }
  if (scene==='locked') state.counters.tools=320
  if (scene==='growth') {
    const level=MAX_LEVEL-2
    addPokemon(state,45,level,now)
    state.buddy=state.party.at(-1)
    Object.assign(state.box[state.buddy],{exp:nextLevelExp(level)-10,friendship:253})
    state.candies={43:3}
  }
  if (scene==='wartortle') state.box[state.buddy].exp=nextLevelExp(15)-1
  if (scene==='companions') {
    for (const id of [2,3,4,5,6,8,9,597,1025]) addPokemon(state,id,16,now)
  }
  const sync=scene==='conflict' ? {status:'conflict',message:'이어갈 진행을 선택하세요.',lastSyncedAt:now-3600000,
    conflict:{token:'fixture',heads:[{id:'remote',label:'두 번째 PC'}],localAvailable:true}} : {...local}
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
  return model
}
function bridge(session,clockOffset) {
  // Exposes the exact *frame* facade, including an explicit second click for external opens.
  return `<script>
    (() => {
      const listeners=new Map();
      const url=new URL(location.href);
      const scene=url.searchParams.get('scene');
      const offset=${JSON.stringify(clockOffset)};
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
        plugin:{
          on(name,callback) {listeners.set(name,callback); return {dispose:()=>listeners.delete(name)}},
          async request(name,input) {
            const response=await fetch('/fixture/'+${JSON.stringify(session)},{
              method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,input})});
            if (!response.ok) throw new Error('Fixture request failed');
            const result=await response.json();
            if (['game.action','fixture.tool','fixture.done','fixture.tokens','fixture.restore','weather.set','sync.resolve','sync.disconnect','sync.connect'].includes(name)) listeners.get('game.changed')?.();
            return result;
          }},
        shell:{openExternal:async () => {
          document.body.dataset.openedByGesture=String(navigator.userActivation.isActive);
          return {opened:true};
        }}
      };
      document.addEventListener('DOMContentLoaded',()=>{
        const target=scene?.startsWith('tier-') ? 'party' : scene?.startsWith('report-') ? 'report' :
          scene?.startsWith('research-') || scene==='toast-bonus' ? 'research' : scene==='weather-settings' ? 'weather' :
          ({'shiny-party':'party','dex-grid':'dex',trainer:'trainer','toast-buy':'shop'})[scene];
        if (target) document.querySelector('button[data-nav="'+target+'"]').click();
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
            scene==='toast-buy' ? document.querySelector('.shop-buy:not(:disabled)') :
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
// PHASE3-STUB-BEGIN
// Display-only snapshots for the two parallel engine branches. Other scenes exercise
// the old host without the optional views. Never write these values into a game save.
function phase3Preview(result,scene) {
  const tierSamples=[
    {value:38,tier:{name:'처음 만난 사이',min:0,next:70}},
    {value:88,tier:{name:'알아가는 중',min:70,next:100}},
    {value:126,tier:{name:'친한 사이',min:100,next:150}},
    {value:186,tier:{name:'단짝',min:150,next:220}},
    {value:241,tier:{name:'최고의 파트너',min:220,next:null}},
  ]
  const reactions={
    caught:{key:'caught',text:'새 친구가 생겼네! 우리 셋이 같이 걸어 볼까?'},
    failure:{key:'failure',text:'잠깐 쉬어 가자. 네 곁에서 기다릴게.'},
    night:{key:'night',text:'밤하늘에 반짝이는 별을 바라보면서 오늘은 우리 둘이 천천히 걸어가자.'},
    friendship:{key:'friendship',text:'이제는 네 발걸음 소리만 들어도 알겠어!'},
  }
  const results={
    'toast-friendship':{kind:'friendship',message:'이상해씨와 단짝이 되었어요!'},
    'toast-pickup':{kind:'pickup',message:'이상해씨가 슈퍼볼 1개를 주워 왔어요!'},
    'toast-research-auto':{kind:'research.auto',message:'어제 달성한 리서치 보상 40P를 받았어요.'},
    'toast-weekly':{kind:'weekly',message:'지난 주의 모험 기록이 도착했어요.'},
  }
  if (!/^(buddy-(caught|failure|night|night-wild|friendship)|tier-[0-4]|report-(this-week|last-week|empty))$/.test(scene) && !Object.hasOwn(results,scene)) return result
  const {state}=result
  const sample=tierSamples[scene.startsWith('tier-') ? Number(scene.at(-1)) : 3]
  state.box[state.buddy].friendship=sample.value
  for (const member of Object.values(state.box))
    member.friendshipTier=member.uid===state.buddy ? sample.tier : tierSamples[1].tier
  const key=scene==='buddy-night-wild' ? 'night' : scene.slice(6)
  state.buddyView={tier:sample.tier,reaction:reactions[key] ?? reactions.caught,pickupsToday:1}
  if (scene==='buddy-failure' && state.counters.successes>32) state.buddyView.reaction=reactions.friendship
  if (Object.hasOwn(results,scene)) state.lastResult=results[scene]
  const current={
    week:'2026-W48',totals:{tools:128,successes:19,failures:2,encounters:15,catches:8,shinies:1,newDex:4,researchClaimed:6,activeDays:4},
    topTool:{group:'write',title:'코드 장인',count:78},
    topTypes:[{type:'grass',count:4},{type:'electric',count:3},{type:'water',count:1}],
    bestCatch:{speciesId:1,name:'이상해씨',shiny:true,score:1234},activeDays:['2026-11-23','2026-11-24','2026-11-26','2026-11-27'],
    delta:{tools:32,successes:6,failures:-1,encounters:5,catches:2,shinies:1,newDex:1,researchClaimed:2,activeDays:1},
  }
  const previous={
    week:'2026-W47',totals:{tools:96,successes:13,failures:3,encounters:10,catches:6,shinies:0,newDex:3,researchClaimed:4,activeDays:3},
    topTool:{group:'shell',title:'터미널 마법사',count:52},topTypes:[{type:'electric',count:4},{type:'water',count:2}],
    bestCatch:{speciesId:25,name:'피카츄',shiny:false,score:65},activeDays:['2026-11-16','2026-11-20','2026-11-22'],delta:null,
  }
  const history=[
    {week:'2026-W40',catches:3,successes:7},{week:'2026-W41',catches:4,successes:12},
    {week:'2026-W42',catches:2,successes:9},{week:'2026-W44',catches:5,successes:15},
    {week:'2026-W45',catches:7,successes:19},{week:'2026-W46',catches:4,successes:11},{week:'2026-W47',catches:6,successes:13},
  ]
  const empty={week:'2026-W48',totals:{tools:0,successes:0,failures:0,encounters:0,catches:0,shinies:0,newDex:0,researchClaimed:0,activeDays:0},
    topTool:null,topTypes:[],bestCatch:null,activeDays:[],delta:null}
  state.weeklyReport=scene==='report-empty' ? {current:empty,previous:null,history:[]} : {current,previous,history}
  return result
}
// PHASE3-STUB-END

async function run(model,name,input) {
  // Each scripted duplicate encounter takes place after the real cooldown.
  if (model.scene==='candy' && name==='fixture.tool')
    model.clockOffset=Math.max(model.clockOffset,model.state.cooldownUntil-Date.now())
  const now=Date.now()+model.clockOffset
  let state
  switch (name) {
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
      if (!['discovery','candy'].includes(model.scene)) throw new Error('This scene does not simulate tool calls')
      const target=model.scene==='discovery' ? 774 : 25
      // Pick the middle of the species interval; let the engine handle the encounter.
      model.rolls=encounterRolls(model.state,target,now)
      state=await model.session.action({type:'tool',name:'read'},true)
      break
    }
    case 'fixture.done':
      if (!['wild','branch','wartortle','growth','buddy-failure','toast-evolution','toast-research','toast-bigTask','toast-streak'].includes(model.scene)) throw new Error('This scene does not simulate completed work')
      state=await model.session.action({type:'done',id:'done-'+model.state.counters.successes,outcome:'success'},true)
      break
    case 'fixture.tokens':
      if (!['shop','toast-hatch','toast-hatch-encounter'].includes(model.scene) || !Number.isSafeInteger(input?.total) || input.total<0) throw new Error('Invalid token fixture usage')
      state=await model.session.action({type:'tokens',sessions:[{id:'shop-demo',total:input.total}]},true)
      break
    case 'game.action': {
      const action=playerAction(input)
      if (action.type==='throw') {
        // The first miss leaves this encounter available for a successful retry.
        const miss=firstMissScenes.has(model.scene) && model.throws++===0
        model.rolls=action.ball==='masterBall' ? [0.999999,0.01] : miss ? [0.99,0.99] : ['flee','toast-escape'].includes(model.scene) ? [0.99,0.01] : []
      }
      state=await model.session.action(action)
      break
    }
    case 'game.get': state=await model.session.get(); break
    case 'weather.search': return searchCities(weatherSearchQuery(input),weatherFetch)
    case 'weather.set': {
      state=await model.session.action({type:'weather.set',...weatherSetParams(input)})
      const event=await model.pollWeather(state,now)
      if (event) await model.session.weather(event,state.settings.weather.city)
      state=await model.session.get()
      break
    }
    case 'dex.page': return dexPage(await model.session.get(),catalog,now,pageQuery(input))
    case 'dex.sprite': {
      const {id,shiny}=dexSpriteQuery(input)
      return sprite(id,shiny,shiny ? await model.session.get() : undefined)
    }
    case 'buddy.sprite': case 'buddy.battle': {
      const id=spriteQuery(input), state=await model.session.get()
      return name==='buddy.sprite' ? buddySprite(state,id) : buddyBattle(state,id)
    }
    case 'sync.status': return model.sync
    case 'sync.connect':
      model.sync={status:'connecting',message:'Google에서 인증을 기다리고 있어요.',lastSyncedAt:null}
      return {url:'https://accounts.google.com/o/oauth2/v2/auth?state=fixture'}
    case 'sync.resolve':
      if (input.token!==model.sync.conflict?.token) throw new Error('Stale choice')
      model.sync={status:'synced',message:'선택한 기록을 저장했습니다.',lastSyncedAt:now}
      return model.sync
    case 'sync.now': return model.sync
    case 'sync.disconnect': model.sync={...local}; return model.sync
    default: throw new Error('Unregistered fixture handler')
  }
  const timing=name==='game.get' ? input?.timing : undefined
  return phase3Preview({...snapshot(state ?? model.state,catalog,model.sync,timing,now),evolution:model.session.evolution},model.scene)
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
        res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(output)); return
      }
      const file=url.pathname.slice(1)
      if (!/^(panel\/panel\.(css|js)|sprites\/dex\/\d{1,4}\.png)$/.test(file)) { res.writeHead(404); res.end(); return }
      const type=file.endsWith('png') ? 'image/png' : file.endsWith('css') ? 'text/css' : 'text/javascript'
      res.writeHead(200,{'Content-Type':type}); res.end(await readFile(new URL(file,root)))
    } catch { if (!res.headersSent) res.writeHead(400); res.end() }
  })
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
  return server
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=await startPanelPreview(Number(process.argv[2] ?? 0))
  console.log('http://127.0.0.1:'+server.address().port+'/panel/index.html?scene=wild')
}
