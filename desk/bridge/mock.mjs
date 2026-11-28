import { balls } from './view.mjs'
const events={
  christmas:{season:'winter',date:'2026-12-24T14:24:00',line:'메리 크리스마스!'},
  'new-year':{season:'winter',date:'2026-12-31T23:59:50',line:'세 번만 더 세면 새해야!'},
  seollal:{season:'winter',date:'2026-02-17T11:10:00',line:'저 연, 구름까지 닿을까?'},
  'cherry-blossom':{season:'spring',date:'2026-04-05T14:15:00',line:'꽃잎이 코끝에 앉았어.'},
  'summer-sea':{season:'summer',date:'2026-07-25T15:20:00',line:'조개에 귀를 대 봐!'},
  chilseok:{season:'summer',date:'2026-08-19T21:07:00',line:'은하수를 보며 지라치에게 소원을 빌어 봐.'},
  halloween:{season:'autumn',date:'2026-10-31T20:31:00',line:'호박이 나한테 웃었어!'},
  chuseok:{season:'autumn',date:'2026-09-25T19:25:00',line:'달 속에 토끼가 보여.'},
}
const seasonalScenes=[...Object.keys(events),'christmas-dusk','christmas-night'].flatMap(id=>['idle-'+id,'clock-'+id])
export const scenarios=['idle-day','idle-night','idle-dusk','idle-rain','idle-snow','idle-fog','idle-long','work-1','work-3','work-6',
  'work-dusk','work-rain','work-snow','work-fog',
  'state-working','state-waiting-input','state-idle','state-done','state-failed','work-quiet','party','today','clock-day','clock-night','settings','wild-normal','wild','disconnected',
  'battle-won','battle-lost',...seasonalScenes]
const names=['피카츄','이상해씨','파이리','꼬부기','이브이','고라파덕']
const ids=[25,1,4,7,133,54]
const allies=[
  {speciesId:25,name:'피카츄',level:18,maxHp:66,types:['electric']},
  {speciesId:1,name:'이상해씨',level:19,maxHp:68,types:['grass','poison']},
  {speciesId:7,name:'꼬부기',level:21,maxHp:72,types:['water']},
]
const foes=[
  {speciesId:133,name:'이브이',level:20,maxHp:70,types:['normal'],shiny:true},
  {speciesId:54,name:'고라파덕',level:19,maxHp:68,types:['water']},
  {speciesId:4,name:'파이리',level:20,maxHp:70,types:['fire']},
]
function mockBattle(outcome, id, elapsed) {
  const seq=Math.floor(elapsed/2200)
  if(seq>5)return null
  const won=outcome==='won'
  const turns=[
    [0,66,0,70,65,'준비됐어? 오늘도 같이 힘내자!'],
    [0,42,0,25,70,'피카츄의 전기 공격!'],
    [1,51,1,39,85,'이상해씨가 고라파덕의 공격을 막았어요.'],
    [2,61,2,47,100,'꼬부기와 파이리가 마지막으로 나왔어요.'],
    [2,28,2,12,won?100:5,'마지막 한 번, 힘을 모아요!'],
    [2,won?28:0,2,won?0:12,won?0:10,won?'꼬부기의 필살기! 배틀에서 이겼어요.':'잘했어, 꼬부기! 다음에 다시 만나자.'],
  ]
  const [a,hp,f,enemyHp,gauge,lastLine]=turns[seq]
  return {id,mode:'trainer',title:'오늘의 트레이너',opponentName:'보리',opponentClass:'테스트 장인',
    phase:seq===0?'intro':seq===5?outcome:'turn',auto:seq>=2,seq,
    ally:{...allies[a],hp},foe:{...foes[f],hp:enemyHp},
    allyRemaining:hp?3-a:0,foeRemaining:enemyHp?3-f:0,gauge,lastLine}
}
export function mockGame(scenario) {
  const now=Date.now()
  const party=ids.map((speciesId,i)=>({speciesId,name:names[i],level:18+i,affection:168,shiny:false}))
  const single=scenario.startsWith('state-')?scenario.slice(6):null
  const n=scenario==='work-quiet'?0:single?(single==='idle'?2:1):scenario.startsWith('work-')?(Number(scenario.slice(5))||6):0
  const states=single?[single,'working']:n===3?['working','waiting-input','done']:['working','waiting-input','idle','done','failed','working']
  if(scenario==='idle-long' || scenario==='work-dusk')party[0]={...party[0],speciesId:1021,name:'날뛰는우레'}
  const weather=scenario.split('-')[1]
  const data={lead:party[0],party,weather:['rain','snow','fog'].includes(weather)?weather:'clear',
    timeOfDay:['night','rain','snow','fog'].includes(weather)?'night':weather==='dusk'?'dusk':'day',
    line:scenario==='idle-long'?'창가에 모여 앉아서 빗소리를 듣고 있으면 아주 길었던 하루도 포근한 담요처럼 느껴져. 내일도 이 자리에서 같이 기다릴게.':
      weather==='rain'?'빗소리가 톡톡 박자를 맞추네요.':'네가 치면 내가 박수 칠게.',
    today:{catches:2,earnedToday:38,dailyCap:500,nextEncounter:{kind:'tokens',current:14000,target:20000},news:['이브이가 파티에 합류했어요.']},
    research:[{title:'새 친구 만나기',progress:1,target:1},{title:'작업 두 번 마치기',progress:0,target:2},{title:'야생 포켓몬 만나기',progress:3,target:5}],
    agents:Array.from({length:n},(_,i)=>({id:'mock-'+i,kind:i%2?'claude':'codex',state:states[i],changedAt:now})),
    balls:Object.fromEntries(balls.map((b,i)=>[b,[12,6,4,2,1][i]])),
    wild:scenario.startsWith('wild')?{id:'mock-meadow-'+scenario,name:'이브이',speciesId:133,shiny:scenario==='wild',expiresAt:now+600000}:null}
  const variant=scenario.slice(scenario.indexOf('-')+1)
  const christmasBand=variant==='christmas-night'?'night':variant==='christmas-dusk'?'dusk':null
  const eventId=christmasBand?'christmas':variant
  const event=(scenario.startsWith('idle-') || scenario.startsWith('clock-')) && Object.hasOwn(events,eventId) && events[eventId]
  const eventDate=event?new Date(event.date):null
  if(event){
    if(christmasBand)eventDate.setHours(christmasBand==='night'?21:17)
    data.season={season:event.season,eventId}
    data.timeOfDay=christmasBand ?? (eventDate.getHours()>=18?'night':'day')
    if(event.line)data.line=event.line
  }
  let battleStart
  return { eventDate, snapshot(at=Date.now()){
    if(scenario==='disconnected')return null
    if(!scenario.startsWith('battle-'))return data
    battleStart??=at
    return {...data,battle:mockBattle(scenario.slice(7),scenario+'-'+now,Math.max(0,at-battleStart))}
  }, throw(event){
    if (!data.wild || data.wild.id!==event.encounterId || !data.balls[event.ball]) return 'stale'
    data.balls[event.ball]--;data.wild=null
    return 'caught'
  } }
}
