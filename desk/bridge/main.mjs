import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { startLink,localSeconds } from './link.mjs'
import { claimMaintenance } from './maintenance.mjs'
import { sweepBacklight } from './backlight.mjs'
import { screenshot, T } from './protocol.mjs'
import { scenarios } from './mock.mjs'

const args=process.argv.slice(2)
const option=(key,def)=>args.includes(key)?args[args.indexOf(key)+1]:def
const portName=option('--port'), mock=args.includes('--mock'), capture=args.includes('--capture-all')
const motion=args.includes('--capture-motion')
const verifyPages=args.includes('--check-navigation')
const verifyDisplay=args.includes('--check-display')
const sweep=args.includes('--backlight-sweep')
const hz=args.includes('--hz')?Number(option('--hz')):undefined
if(sweep){
  for(let i=0;i<args.length;i++){
    if(args[i]==='--backlight-sweep')continue
    if(!['--port','--hz'].includes(args[i]) || !args[i+1] || args[i+1].startsWith('--'))
      throw Error('단독 점검 명령입니다. --port COM8, --hz 1000처럼 값을 지정하세요.')
    i++
  }
}
if(args.includes('--hz') && (!sweep || ![160,1000,2000,5000,20000].includes(hz)))
  throw Error('--backlight-sweep --hz 160|1000|2000|5000|20000')
if(args.includes('--live-throw-once')) throw Error('실제 투구는 보드의 터치로만 할 수 있어요.')
const captureLive=args.includes('--capture-live')
const captureWild=args.includes('--capture-live-wild')
const readOnly=!mock
if((captureLive || captureWild) && mock) throw Error('실제 화면 저장은 모의 모드와 동시에 실행할 수 없어요.')
if ((capture || motion || verifyPages || verifyDisplay) && !mock) throw Error('장면·동작 촬영에는 --mock이 필요합니다.')
const root=fileURLToPath(new URL('../../',import.meta.url))
const folder=path.join(root,'desk','screenshots')
const cli=process.env.ORCA_CLI_COMMAND || (process.env.ORCA_DEV_REPO_ROOT?'orca-dev':process.platform==='linux'&&!process.env.ORCA_TERMINAL_ID?'orca-ide':'orca')
const run=promisify(execFile)
async function request(method,input) {
  if(mock || method!=='desk.snapshot') throw Error('읽기 전용 연결')
  const a=['plugin','dev','request',root,method,'--json']
  if (input!==undefined) a.push('--data',JSON.stringify(input))
  let stdout
  try { ({stdout}=await run(cli,a,{windowsHide:true,timeout:12000,maxBuffer:4*1024*1024})) }
  catch(e) { throw Error(safeError(e.stdout) || 'Orca 연결 대기 중') }
  const reply=JSON.parse(stdout)
  if (!reply.ok) throw Error(safeError(stdout))
  return reply.result.result
}
function safeError(stdout) {
  try {
    const {code,message}=JSON.parse(stdout).error
    if(code==='invalid_argument' && message?.includes('not approved and enabled')) return '이 개발 폴더의 Orca 승인 대기 중'
    if(code==='plugin_not_found') return '이 폴더에서 orca plugin dev load . --json을 실행하세요.'
    return code
  } catch { return '' }
}
// Keep the normal USB link available to the player until there is something to photograph.
if(captureWild){
  const deadline=Date.now()+Number(option('--wait-seconds',90))*1000
  let found=false
  do {
    const s=await request('desk.snapshot')
    if(s.wild?.leftMs>6000){found=true;break}
    await delay(1500)
  } while(Date.now()<deadline)
  if(!found){console.log('촬영할 야생 손님이 없어요.');process.exit(0)}
}

const release=await claimMaintenance()
const link=startLink({request,portName,mock,readOnly,backlightTest:sweep,previewScenes:!(verifyPages || verifyDisplay),initialScene:option('--scene','idle-day')})
const {choose,poll,send,rpc}=link
async function stats() {
  try{return JSON.parse(await rpc(T.STATS,T.METRICS))}
  catch(error){
    if(!link.ready || !error.message.includes('시간 초과'))throw error
    return JSON.parse(await rpc(T.STATS,T.METRICS))
  }
}
async function shot(name) {
  const file=path.join(folder,name.replace(/[^a-zA-Z0-9_-]/g,'_')+'.png')
  // A serial touch can complete before LVGL's next physical refresh.
  await delay(140)
  const encoded=screenshot(await rpc(T.SHOT,T.PNGDATA))
  await mkdir(folder,{recursive:true});await writeFile(file,encoded)
  console.log(file)
}
async function until(test,limit=30000) {
  const end=Date.now()+limit
  do { if (await test()) return;await delay(250) } while(Date.now()<end)
  throw Error('장면 준비 시간 초과 · '+link.scenario)
}
async function mockScene(name,wanted){
  choose(name);await poll(true)
  await until(async()=>{
    if(!link.current)return false
    const s=await stats()
    return s.mode==='mock' && s.scene===wanted && !s.missing && s.version===link.version
  })
}
async function captureMotion(){
  await until(()=>link.ready)
  const framesRoot=path.join(root,'desk','media','frames')
  async function clip(name,scene,page,count,dt,at=async()=>{},prepare=async()=>{}){
    if(args.includes('--clip') && name!==option('--clip'))return
    console.log('모의 장면 준비',name)
    await mockScene(scene,page);await prepare()
    const output=path.join(framesRoot,name)
    await mkdir(output,{recursive:true})
    try{
      // Latch the actual device scene and clock before the first scenario event.
      await link.captureFrame(0,true)
      for(let i=0;i<count;i++){
        await at(i)
        let rgb=await link.captureFrame(i?dt:0)
        if((await stats()).missing){
          await until(async()=>!(await stats()).missing,30000)
          rgb=await link.captureFrame(0)
        }
        await writeFile(path.join(output,String(i).padStart(3,'0')+'.png'),screenshot(rgb))
        if(name==='swipe' && i===14)await shot('swipe')
      }
      await writeFile(path.join(output,'meta.json'),JSON.stringify({dt_ms:dt,frames:count})+'\n')
      console.log('장치 동작 촬영',name,count,dt)
    }finally{await link.captureFrame(0,false,true)}
  }
  const tap=(x,y,phase)=>link.mockTap({x,y,phase})
  await clip('idle','idle-day','desk',40,160)
  await clip('idle-sleep','idle-night','desk',22,150)
  await clip('clock','clock-day','clock',32,120)
  await clip('pet','idle-day','desk',27,100,async i=>{
    if(i===3)await tap(120,140)
  })
  await clip('workshop','work-6','work',28,120)
  await clip('wild-shiny','wild','wild',22,70)
  await clip('throw','wild','wild',30,80,async i=>{
    if(i===3)await tap(119,168)
    if(i===6){await tap(120,196);await delay(50)}
  })
  await clip('workshop-home','work-3','work',23,65,async i=>{
    if(i===7)await mockScene('idle-day','desk')
  })
  await clip('swipe','work-3','work',26,50,async i=>{
    if(i===4)await tap(211,120,'down')
    if(i>=5 && i<=16)await tap(211-(i-4)*13,120,'move')
    if(i===17)await tap(54,120,'up')
  },async()=>{
    await tap(26,228)
    await until(async()=>{const s=await stats();return s.scene==='desk' && !s.missing})
  })
}
async function verifyNavigation(){
  const checks=[]
  async function pageIs(want){
    let observed
    try{await until(async()=>{observed=await stats();return observed.mode==='mock' && observed.scene===want && !observed.drag})}
    catch(error){throw Error(want+' 페이지 확인 실패 · '+JSON.stringify(observed)+' · '+error.message)}
    console.log('페이지 확인',want)
  }
  const tap=(x,y,phase)=>link.mockTap({x,y,phase})
  await until(()=>link.ready)
  await mockScene('idle-day','desk')
  await mockScene('work-1','work')
  checks.push('work starts → workshop')
  await tap(150,228);await pageIs('party')
  choose('idle-day');await poll(true);await pageIs('party')
  checks.push('manual party survives all agents leaving')
  choose('work-1');await poll(true)
  await link.captureFrame(0,true)
  for(let n=0;n<16;n++)await link.captureFrame(8000)
  await pageIs('work');checks.push('automatic workshop resumes after 120 seconds')
  await link.captureFrame(0,false,true)
  await tap(179,228);await pageIs('today')
  choose('work-3');await poll(true)
  await until(()=>link.current?.workers.some(w=>w.state==='waiting-input'))
  await pageIs('today');await link.captureFrame(0,true);await link.captureFrame(400);await shot('waiting-banner');await link.captureFrame(4600)
  await pageIs('work');checks.push('new input wait shows banner before switching')
  await link.captureFrame(0,false,true)
  await tap(150,228);await pageIs('party')
  choose('wild');await poll(true);await until(()=>!!link.current?.wild)
  await pageIs('party');await shot('wild-banner');await pageIs('wild')
  const id=link.current.wild.id
  await tap(118,196,'down');await tap(155,196,'move');await tap(118,196,'up')
  await pageIs('wild')
  if(link.current?.wild?.id!==id || (await stats()).result)throw Error('드래그 중 투구가 발생했습니다.')
  checks.push('drag across throw control leaves encounter and inventory intact')
  choose('idle-day');await poll(true);await pageIs('party')
  checks.push('wild encounter returns to the previously selected page')
  await tap(60,228);await pageIs('clock')
  if(!(await stats()).homeClock)throw Error('시계가 귀가할 방으로 선택되지 않았습니다.')
  await tap(220,228);await pageIs('settings');await tap(120,45)
  await tap(165,78);await tap(165,150)
  let settings=await stats()
  if(settings.auto || !settings.twelve || !/오[전후]/.test(settings.clock))throw Error('생활 설정을 적용할 수 없습니다.')
  choose('work-3');await poll(true);await until(()=>link.current?.workers.some(w=>w.state==='waiting-input'))
  await link.captureFrame(0,true);await link.captureFrame(6000);await pageIs('settings')
  choose('wild-normal');await poll(true);await until(()=>!!link.current?.wild)
  await link.captureFrame(6000);await pageIs('settings')
  await link.captureFrame(0,false,true);await tap(164,40);await pageIs('wild')
  choose('idle-day');await poll(true);await pageIs('settings')
  checks.push('automatic switching can be disabled; wild banner opens by choice and returns to settings')
  await tap(165,78);await tap(165,150)
  await link.captureFrame(0,true)
  for(let n=0;n<16;n++)await link.captureFrame(8000)
  await pageIs('clock')
  await link.captureFrame(0,false,true)
  checks.push('12-hour clock works and the preferred clock room is restored after grace expires')
  await writeFile(path.join(folder,'navigation-check.json'),JSON.stringify({mode:'mock',checks},null,2)+'\n')
  console.log(checks)
}
async function verifyBacklight(){
  await until(()=>link.ready);await mockScene('idle-day','desk')
  const noon=Date.UTC(2026,10,28,12)/1000
  const readings={}
  try {
    const {pwmFloor,pwmHz}=await stats()
    const mapped=level=>pwmFloor+Math.round((255-pwmFloor)*((level-10)/90)**2)
    readings.pwmFloor=pwmFloor;readings.hz=pwmHz
    for(const [name,offset,wanted] of [['day',0,mapped(75)],['start',11*3600,mapped(25)],['beforeEnd',-5*3600-2,mapped(25)],['end',-5*3600,mapped(75)]]){
      await send(T.CLOCK,{local:noon+offset})
      await until(async()=>(await stats()).pwm===wanted)
      readings[name]=wanted
    }
    await link.mockTap({x:220,y:228});await until(async()=>(await stats()).scene==='settings')
    for(const [name,y,hour] of [['day',86,12],['night',190,23]]){
      await send(T.CLOCK,{local:noon+(hour-12)*3600});await delay(150)
      for(const [x,pct] of [[22,10],[216,100]]){
        await link.mockTap({x,y})
        const key=name==='day'?'level':'nightLevel'
        await until(async()=>{const s=await stats();return s[key]===pct && s.pwm===mapped(pct)})
        readings[name+pct]=mapped(pct)
      }
    }
    await link.mockTap({x:120,y:45});await until(async()=>(await stats()).settingsTab===1)
    await link.mockTap({x:160,y:183});await until(async()=>(await stats()).timeoutMinutes===3)
    const start=await stats();let end
    // Exercise the real inactivity timer. Serial requests do not count as touches.
    for(let n=0;n<40;n++){
      await delay(5000);end=await stats()
      if(end.off && end.pwm===0)break
    }
    if(!end.off || end.pwm!==0)throw Error('절전 확인 실패 · '+JSON.stringify(end))
    readings.offAfterMs=end.ms-start.ms
    await link.mockTap({x:220,y:228})
    await until(async()=>{const awake=await stats();return awake.scene===end.scene && !awake.off && awake.pwm>0})
    readings.firstTouchWokeWithoutNavigating=true
    await writeFile(path.join(folder,'display-check.json'),JSON.stringify({mode:'mock',...readings},null,2)+'\n')
    console.log(readings)
  }finally{await send(T.CLOCK,{local:localSeconds()})}
}
async function evidence() {
  const readings={}
  await until(()=>link.ready)
  const subset=option('--only-scenes','').split(',').filter(Boolean)
  if(subset.some(s=>!scenarios.includes(s)))throw Error('촬영할 장면 이름을 확인하세요.')
  const firstScenes=['clock-day','clock-night','party','settings']
  for (const name of [...firstScenes,...scenarios.filter(name=>!firstScenes.includes(name))]) {
    if(subset.length && !subset.includes(name))continue
    choose(name);await poll(true)
    const want=name.startsWith('idle')?'desk':name.startsWith('wild')?'wild':name.startsWith('battle-')?'battle':name==='disconnected'?'sleep':name.startsWith('clock-')?'clock':['settings','party','today'].includes(name)?name:'work'
    await until(async()=>{
      const s=await stats()
      return s.scene===want && s.missing===0 && (want!=='battle' || s.battlePhase===name.slice(7)) &&
        (want==='sleep' || (link.current && s.version===link.version && (want!=='work'||s.count===Math.max(1,link.current.workers.length))))
    })
    await delay(850)
    if (!subset.length && ['idle-day','work-6','idle-rain','work-rain','party','today','clock-day','clock-night'].includes(name)) {
      const start=await stats();await delay(5500);const end=await stats()
      readings[name]={frames:end.frames-start.frames,ms:end.ms-start.ms,fps:+((end.frames-start.frames)*1000/(end.ms-start.ms)).toFixed(2),touch:end.touch,freePSRAM:end.freePSRAM,lvFree:end.lvFree}
    }
    if(name==='settings'){await link.mockTap({x:42,y:45});await delay(120)}
    await shot(name)
    if(readings[name]){
      console.log(name,readings[name])
      await writeFile(path.join(folder,'measurements.json'),JSON.stringify(readings,null,2)+'\n')
    }
    if(name==='settings'){
      // Use noon for this mock measurement so the base brightness slider is active.
      await send(T.CLOCK,{local:Date.UTC(2026,10,28,12)/1000});await delay(120)
      await link.mockTap({x:100,y:86,phase:'down'});await link.mockTap({x:22,y:86,phase:'up'})
      const low=await stats()
      if(low.pwm!==low.pwmFloor || low.level!==10)throw Error('백라이트 PWM 검증 실패 '+JSON.stringify(low))
      await shot('settings-low');await writeFile(path.join(folder,'brightness-check.json'),JSON.stringify({port:portName||'auto',level:low.level,pwm:low.pwm,pwmHz:low.pwmHz,range:255,mode:low.mode},null,2)+'\n')
      await link.mockTap({x:120,y:45});await shot('settings-life')
      await link.mockTap({x:200,y:45});await shot('settings-info')
      await link.mockTap({x:40,y:45});await link.mockTap({x:162,y:85});await send(T.CLOCK,{local:localSeconds()})
    }
    if(name==='party'){
      await link.mockTap({x:40,y:85});await link.captureFrame(500)
      try {
        await until(async()=>{const s=await stats();return s.detail===0 && !s.missing})
        await link.captureFrame(120);await shot('party-detail')
      } finally {await link.captureFrame(0,false,true)}
      await link.mockTap({x:120,y:100})
    }
    if(name==='idle-day'){
      const pet=await stats();await link.mockTap({x:pet.petX??120,y:pet.petY??140});await delay(520)
      if(!(await stats()).pet)throw Error('쓰다듬기 반응을 확인할 수 없습니다.')
      await shot('idle-pet')
    }
    if(name==='wild') {
      await link.mockTap({x:118,y:168});await delay(100);await link.mockTap({x:119,y:196})
      await until(async()=>(await stats()).result==='caught')
      await delay(350);await shot('throw-result')
    }
  }
  if(subset.length)return
  await mockScene('work-6','work')
  await link.mockTap({phase:'down',x:216,y:127})
  await link.mockTap({phase:'move',x:167,y:127})
  await until(async()=>(await stats()).drag)
  const first=await stats(),startDrag=performance.now()
  while(performance.now()-startDrag<5500){
    const x=110+Math.round(73*Math.sin((performance.now()-startDrag)*.0065))
    await link.mockTap({phase:'move',x,y:127});await delay(9)
  }
  const last=await stats(),frames=last.frames-first.frames,ms=last.ms-first.ms
  readings.drag={frames,ms,fps:+(frames*1000/ms).toFixed(2),touch:last.touch}
  await link.mockTap({phase:'up',x:53,y:127})
  await until(async()=>!(await stats()).drag)
  choose('disconnected');await until(async()=>(await stats()).scene==='sleep')
  // Withhold further clock packets while this mock PC is offline; observe midnight on the ESP.
  const midnight=Date.UTC(2026,10,28)/1000
  try{
    await send(T.CLOCK,{local:midnight-2});await delay(130)
    const before=await stats();await delay(2300);const after=await stats()
    if(before.scene!=='sleep' || before.clock!=='23:59' || after.clock!=='00:00')throw Error('연결 대기 시계 검증 실패')
    await writeFile(path.join(folder,'clock-check.json'),JSON.stringify({scene:after.scene,before:before.clock,after:after.clock,ms:after.ms-before.ms},null,2)+'\n')
  }finally{await send(T.CLOCK,{local:localSeconds()})}
  await writeFile(path.join(folder,'measurements.json'),JSON.stringify(readings,null,2)+'\n')
  console.log(readings)
}
async function liveEvidence() {
  await until(()=>link.ready && link.current)
  let capturedWild=''
  async function liveWild(){
    const wild=link.current?.wild
    if(!wild || wild.id===capturedWild)return
    link.visitRoom('');await poll(true)
    await until(async()=>{
      if(link.current?.wild?.id!==wild.id)return true
      const s=await stats()
      return s.scene==='wild' && !s.missing && s.version===link.version
    })
    await delay(650)
    if(link.current?.wild?.id===wild.id && (await stats()).scene==='wild'){
      await shot('live-wild');capturedWild=wild.id
      console.log('읽기 전용 야생 촬영',wild.name)
    }
  }
  await liveWild()
  if(captureWild){
    if(!capturedWild)console.log('그림을 준비하는 동안 야생 손님이 떠났어요.')
    return
  }
  for(const [name,room] of [['live-work',false],['live-idle',true]]) {
    link.visitRoom(room?'desk':'work')
    await poll(true)
    const wanted=room?'desk':'work'
    await until(async()=>{
      if(link.current?.scene!==wanted) return false
      const s=await stats()
      return s.scene===wanted && !s.missing && s.version===link.version
    },60000)
    await delay(850)
    await shot(name)
    console.log(link.current.lead?.name,link.current.lead?.lv,link.current.time,link.current.weather,link.current.workers.map(w=>[w.kind,w.state]))
  }
  link.visitRoom('')
  await poll(true)
  await liveWild()
}

async function stop(){
  clearInterval(cycling);io?.close();process.stdin.pause();process.stdin.unref?.()
  await link.stop();await release()
}
let demoIndex=0
const cycling=setInterval(()=>{
  if(mock&&!capture&&!motion&&!verifyPages&&!verifyDisplay&&!args.includes('--scene')&&!args.includes('--shot')) choose(scenarios[++demoIndex%scenarios.length])
},16000)
let io
try {
  if(sweep){
    const controller=new AbortController()
    const cancel=()=>controller.abort()
    process.once('SIGINT',cancel);process.once('SIGTERM',cancel)
    try{
      await until(()=>{controller.signal.throwIfAborted();return link.ready})
      await sweepBacklight(link,{hz,signal:controller.signal})
    }finally{process.off('SIGINT',cancel);process.off('SIGTERM',cancel)}
  }
  else if(verifyDisplay) await verifyBacklight()
  else if(verifyPages) await verifyNavigation()
  else if(motion) await captureMotion()
  else if(captureLive || captureWild) await liveEvidence()
  else if(capture) await evidence()
  else if(args.includes('--shot')) {await until(()=>link.ready);await delay(6500);await shot(option('--shot','device'))}
  else {
    io=createInterface({input:process.stdin,terminal:false})
    io.on('line',async line=>{
      const [command,name]=line.trim().split(/\s+/)
      try {
        if(command==='shot') await shot(name||'device')
        if(command==='stats') console.log(await stats())
        if(command==='tap' && mock) {
          const [,x,y]=line.trim().split(/\s+/).map(Number)
          if(Number.isInteger(x)&&Number.isInteger(y))await link.mockTap({x,y})
        }
        if(command==='scene' && mock) {choose(name);await poll(true)}
        if(command==='quit') stop()
      } catch(e){console.error(e.message)}
    })
    console.log((portName||'USB 자동 찾기')+' · '+(mock?'모의 장면':readOnly?'Orca 읽기 전용':'Orca')+' · shot 이름 / stats / quit')
  }
} catch(e) {console.error(e.message);process.exitCode=1}
finally {if(sweep||verifyDisplay||verifyPages||motion||captureLive||captureWild||capture||args.includes('--shot'))await stop()}
process.on('SIGINT',stop)
