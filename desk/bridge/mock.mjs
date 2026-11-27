import { balls } from './view.mjs'
export const scenarios=['idle-day','idle-night','idle-dusk','idle-rain','idle-snow','idle-fog','idle-long','work-1','work-3','work-6',
  'work-dusk','work-rain','work-snow','work-fog',
  'state-working','state-waiting-input','state-idle','state-done','state-failed','work-quiet','party','today','clock-day','clock-night','settings','wild-normal','wild','disconnected']
const names=['피카츄','이상해씨','파이리','꼬부기','이브이','고라파덕']
const ids=[25,1,4,7,133,54]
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
  return { snapshot:()=>scenario==='disconnected'?null:data, throw(event){
    if (!data.wild || data.wild.id!==event.encounterId || !data.balls[event.ball]) return 'stale'
    data.balls[event.ball]--;data.wild=null
    return 'caught'
  } }
}
