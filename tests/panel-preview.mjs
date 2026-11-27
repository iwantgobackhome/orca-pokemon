// Local visual fixture. Run with Node 24; the printed loopback URL is test-only.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createGame, eligibleEncounterOdds, markShinyEncounter, SHOP_PRICES, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon, MAX_LEVEL, nextLevelExp } from '../src/engine/progression.ts'
import { buddyBattle, buddySprite, dexPage, readCatalog, snapshot, sprite } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { dexSpriteQuery, pageQuery, playerAction, spriteQuery } from '../src/host/requests.ts'

const root = new URL('../', import.meta.url)
const catalog = await readCatalog()
const local = {status:'local',message:'이 PC에 저장하고 있습니다.',lastSyncedAt:null}
const firstMissScenes=new Set(['miss','discovery','quick-retry','last-monster','last-only','shop-wild'])
const fieldPokemon={'field-clear-day':4,'field-rain-night':54,'field-partly-cloudy-dawn':133,'field-cloudy-day':35,
  'field-windy-dawn':16,'field-snow-day':220,'field-fog-dusk':200}
function fixture(scene) {
  const now = Date.now()
  let state = createGame(now)
  if (scene !== 'starter') {
    const speciesId=scene==='wartortle' ? 7 : 1
    state = transition(state,{type:'starter',speciesId},catalog,now,()=>0.1)
    state.box[state.buddy].level=15
    for (const id of [25,133,7]) if (id!==speciesId) addPokemon(state,id,8,now)
    state.party = state.party.slice(0,2)
    state.items={ball:12,greatBall:3,ultraBall:2,quickBall:3,masterBall:0}
    state.counters.tools=527
    state.counters.successes=32
    state.recentTools=['read','shell','read','write','web']
    state.eggs[0].tokens=84500
    state.lastResult=null
  }
  if (['wild','miss','flee','quick-retry','last-monster','last-only','shop-wild','shiny-encounter','shiny-buddy-wild','night','toast-catch','toast-escape'].includes(scene)) {
    state.encounter={id:'wild-'+state.nextId++,speciesId:774,captureRate:30,form:'유성의 모습',expiresAt:now+540000,hasThrown:false}
    state.dex[774]='seen'
    state.cooldownUntil=now+120000
  }
  if (scene==='shiny-encounter') markShinyEncounter(state)
  if (Object.hasOwn(fieldPokemon,scene)) {
    const speciesId=fieldPokemon[scene]
    state.encounter={id:'wild-'+state.nextId++,speciesId,captureRate:catalog[speciesId-1].captureRate,expiresAt:now+540000,hasThrown:false}
    state.dex[speciesId] ??= 'seen'
    state.cooldownUntil=now+120000
  }
  if (scene==='shiny-buddy-802') {
    addPokemon(state,802,12,now,undefined,true)
    state.buddy=state.party.at(-1)
  }
  if (['shiny-party','shiny-buddy','shiny-buddy-wild','dex-grid','trainer'].includes(scene)) {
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
  const model={state,sync,scene,throws:0,clockOffset:0,rolls:[]}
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
function bridge(session) {
  // Exposes the exact *frame* facade, including an explicit second click for external opens.
  return `<script>
    (() => {
      const listeners=new Map();
      const url=new URL(location.href);
      const scene=url.searchParams.get('scene');
      const hour=scene==='night' ? 23 : Number(url.searchParams.get('hour') ?? NaN);
      if (Number.isInteger(hour) && hour>=0 && hour<24) Date.prototype.getHours=()=>hour;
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
            if (['game.action','fixture.tool','fixture.done','fixture.tokens','fixture.restore','fixture.field-event','weather.set','sync.resolve','sync.disconnect','sync.connect'].includes(name)) listeners.get('game.changed')?.();
            return result;
          }},
        shell:{openExternal:async () => {
          document.body.dataset.openedByGesture=String(navigator.userActivation.isActive);
          return {opened:true};
        }}
      };
      document.addEventListener('DOMContentLoaded',()=>{
        const target=scene?.startsWith('research-') ? 'research' : scene==='weather-settings' ? 'weather' :
          ({'shiny-party':'party','dex-grid':'dex',trainer:'trainer','toast-buy':'shop'})[scene];
        if (target) document.querySelector('button[data-nav="'+target+'"]').click();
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
          const button=scene==='toast-buy' ? document.querySelector('.shop-buy:not(:disabled)') :
            document.querySelector('.catch-button:not(:disabled)');
          if (!button && !document.querySelector('.hero-title')) return;
          play.disconnect();
          if (['toast-research','toast-bonus','toast-bigTask','toast-streak'].includes(scene)) void window.orca.plugin.request('fixture.field-event');
          else if (scene.startsWith('toast-hatch')) void window.orca.plugin.request('fixture.tokens',{total:201000});
          else if (scene==='toast-evolution') void window.orca.plugin.request('fixture.done');
          else button?.click();
        });
        play.observe(document.body,{subtree:true,childList:true});
      });
    })();
  </script>`
}
// PHASE2-STUB-BEGIN
// Scripted presentation snapshots until the environment and research host land.
// Existing scenes still exercise the unextended host. The samples never award items or roll encounters.
const fieldSamples={
  'field-clear-day':['clear','day',['fire','grass','ground','bug','electric'],'불꽃 · 풀 · 땅','불꽃 · 벌레 · 전기'],
  'field-rain-night':['rain','night',['water','electric','bug','ghost','dark','ice'],'물 · 전기 · 벌레','고스트 · 악 · 얼음'],
  'field-partly-cloudy-dawn':['partlyCloudy','dawn',['normal','rock','flying','grass'],'노말 · 바위','노말 · 비행 · 풀'],
  'field-cloudy-day':['cloudy','day',['fairy','fighting','poison','fire','bug','electric'],'페어리 · 격투 · 독','불꽃 · 벌레 · 전기'],
  'field-windy-dawn':['windy','dawn',['flying','dragon','psychic','normal','grass'],'비행 · 드래곤 · 에스퍼','노말 · 비행 · 풀'],
  'field-snow-day':['snow','day',['ice','steel','fire','bug','electric'],'얼음 · 강철','불꽃 · 벌레 · 전기'],
  'field-fog-dusk':['fog','dusk',['ghost','dark','psychic','fairy','poison'],'고스트 · 악','에스퍼 · 페어리 · 독'],
}
const taskSamples=[
  {id:'field-notes',kind:'encounter',params:{},title:'야생 포켓몬 3마리 만나기',target:3,progress:1,done:false,claimed:false,reward:{coins:40}},
  {id:'work-log',kind:'complete',params:{},title:'작업 2회 성공하기',target:2,progress:2,done:true,claimed:false,reward:{balls:{greatBall:1}}},
  {id:'catch-log',kind:'catchType',params:{type:'water'},title:'물 타입 포켓몬 1마리 잡기',target:1,progress:1,done:true,claimed:true,reward:{coins:30}},
]
const bonusSample={reward:{balls:{greatBall:1,ultraBall:1}},claimed:false,available:false}
const claimedSamples=taskSamples.map(task=>({...task,progress:task.target,done:true,claimed:true}))
const citySamples=[
  {name:'광주',admin:'광주광역시',country:'대한민국',lat:35.15,lon:126.92},
  {name:'광주',admin:'경기도',country:'대한민국',lat:37.41,lon:127.26},
]
function previewFields(model,result) {
  const {scene}=model
  if (!(Object.hasOwn(fieldSamples,scene) || scene.startsWith('research-') || scene==='weather-settings' ||
    ['toast-research','toast-bonus','toast-bigTask','toast-streak'].includes(scene))) return result
  const [weather,timeOfDay,boostedTypes,weatherLabel,timeLabel]=fieldSamples[scene] ?? fieldSamples['field-clear-day']
  const boosts=[{kind:'weather',label:weatherLabel+' 타입 조우 보너스'},{kind:'time',label:timeLabel+' 타입 조우 보너스'}]
  if (model.played && scene==='toast-bigTask') boosts.push({kind:'bigTask',label:'특별 무리의 조우 가중치가 올랐어요.'})
  if (model.played && scene==='toast-streak') boosts.push({kind:'streak',label:'다음 조우의 이로치 확률이 두 배예요.'})
  const settings=model.previewSettings ?? (scene==='weather-settings' ? {mode:'real',city:{name:'서울',lat:37.57,lon:126.98}} : {mode:'game'})
  result.state.settings={weather:settings}
  result.state.environment={timeOfDay,weather,weatherSource:settings.mode,boostedTypes,boosts}
  const finalClaim=scene==='research-last-claim'
  const allDone=['research-all-done','research-bonus-claimed'].includes(scene) || (scene==='toast-bonus' && model.played) || (finalClaim && !!model.claimedId)
  let tasks=structuredClone(allDone ? claimedSamples : taskSamples)
  const bonus={...bonusSample,available:allDone,claimed:scene==='research-bonus-claimed'}
  if (scene==='research-empty') tasks=[]
  if ((scene==='toast-bonus' || finalClaim) && !allDone) tasks=[claimedSamples[0],taskSamples[1],claimedSamples[2]]
  if (scene==='toast-research' && model.played) {
    tasks[0]={...taskSamples[0],progress:3,done:true}
    result.state.lastResult={kind:'research',message:'야생 포켓몬 3마리 만나기 달성!'}
  }
  if (model.claimedId==='work-log') tasks[1]={...taskSamples[1],claimed:true}
  if (model.claimedId==='bonus' || bonus.claimed) { bonus.claimed=true; bonus.available=false }
  result.state.research={date:model.state.daily.date,tasks,bonus}
  return result
}
function previewRequest(model,name,input) {
  if (name==='fixture.field-event') { model.played=true; return true }
  if (name==='weather.search') return {results:input.query==='광주' ? citySamples : []}
  if (name==='weather.set') { model.previewSettings={...input}; return true }
  if (name==='game.action' && input?.type==='research.claim') { model.claimedId=input.id; return true }
  return false
}
// PHASE2-STUB-END
async function run(model,name,input) {
  // Each scripted duplicate encounter takes place after the real cooldown.
  if (model.scene==='candy' && name==='fixture.tool')
    model.clockOffset=Math.max(model.clockOffset,model.state.cooldownUntil-Date.now())
  const now=Date.now()+model.clockOffset
  let state
  const preview=previewRequest(model,name,input)
  if (preview && preview!==true) return preview
  if (!preview) switch (name) {
    case 'fixture.restore':
      if (!['discovery','branch'].includes(model.scene)) throw new Error('This scene does not simulate a restore')
      if (model.scene==='branch') {
        // Restore both directions between real saves of the same individual.
        const previous=model.state
        model.state=model.alternateSave
        model.alternateSave=previous
      } else model.state=fixture('discovery').state
      await model.session.reload()
      break
    case 'fixture.tool': {
      if (!['discovery','candy'].includes(model.scene)) throw new Error('This scene does not simulate tool calls')
      const target=model.scene==='discovery' ? 774 : 25
      // Pick the middle of the species interval; let the engine handle the encounter.
      const weights=eligibleEncounterOdds(model.state,catalog,now)
      const sum=Object.values(weights).reduce((a,b)=>a+b,0)
      const before=catalog.slice(0,target-1).reduce((a,row)=>a+weights[row.id],0)
      model.rolls=[0.01,(before+weights[target]/2)/sum,0.1]
      state=await model.session.action({type:'tool',name:'read'},true)
      break
    }
    case 'fixture.done':
      if (!['wild','branch','wartortle','growth','toast-evolution'].includes(model.scene)) throw new Error('This scene does not simulate completed work')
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
  return previewFields(model,{...snapshot(state ?? model.state,catalog,model.sync,timing,now),evolution:model.session.evolution})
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
        if (!models.has(session)) models.set(session,fixture(scene))
        const html=await readFile(new URL('panel/index.html',root),'utf8')
        const imageSources=url.searchParams.get('images')==='data' ? 'data:' : "'self' data: blob:"
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
          'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src "+imageSources+"; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"})
        res.end(html.replace('<script src="./panel.js"',bridge(session)+'<script src="./panel.js"'))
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
