import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createRequire } from 'node:module'
import { frame,decoder,T } from './protocol.mjs'
import { balls,projection,battleAllyRole,formBaseSpecies } from './view.mjs'
import { mockGame,scenarios } from './mock.mjs'
import { isMaintained } from './maintenance.mjs'

export const root=fileURLToPath(new URL('../../',import.meta.url))
const require=createRequire(import.meta.url)
const {SerialPort}=process.platform==='win32' && process.arch==='x64'
  ?require('./runtime/serialport.cjs'):require('serialport')
const protocol=3
export async function spriteSource(key,row) {
  const species=key&2047
  if (species>1025) {
    const name=String(species+8500)+(key&2048?'-shiny':'')
    const rear=((key>>12)&7)===battleAllyRole && row===0
    return readFile(path.join(root,'pets','battle-forms',name+(rear?'-back':'')+'.webp'))
  }
  if (((key>>12)&7)===battleAllyRole && row===0) {
    try { return await readFile(path.join(root,'pets','battle-back',species+'.webp')) }
    catch(e) { if(e.code!=='ENOENT')throw e }
  }
  return readFile(path.join(root,'pets',species+'.codex-pet','spritesheet.webp'))
}
// A partial bundle can answer a form ART request with base pixels. Convert
// using the source key so its shiny palette and rear-strip rules still apply.
export async function packedSprite(key,row,signal,source=spriteSource) {
  let sourceKey=key, bytes
  try { bytes=await source(key,row) }
  catch(e) {
    const base=formBaseSpecies.get((key&2047)+8500)
    if(e.code!=='ENOENT' || !base)throw e
    sourceKey=(key&~2047)|base
    bytes=await source(sourceKey,row)
  }
  return new Promise((resolve,reject)=>{
    const p=spawn(process.env.DESK_PYTHON || (process.platform==='win32'?'py':'python3'),
      [path.join(root,'desk','bridge','sprites.py'),String(sourceKey),String(row)],{signal,windowsHide:true,stdio:['pipe','pipe','pipe']})
    const parts=[],errors=[]
    p.stdout.on('data',d=>parts.push(d));p.stderr.on('data',d=>errors.push(d))
    p.on('error',reject);p.on('close',code=>{
      if(code!==0)return reject(Error('Python 종료 코드 '+code+' · '+(Buffer.concat(errors).toString().split(/\r?\n/).filter(l=>l.trim()).at(-1)||'오류 출력 없음')))
      const payload=Buffer.concat(parts)
      if(payload.length<6)return reject(Error('ART 헤더 누락'))
      payload.writeUInt16LE(key)
      resolve(payload)
    })
    p.stdin.on('error',()=>{});p.stdin.end(bytes)
  })
}
// Plugin logs omit absolute paths (MIDNIGHT.md), so keep the reason but reduce paths to file names.
export function artFailure(e){
  const reason=e?.syscall && e?.code ? e.syscall+' '+e.code : String(e?.message ?? e)
  const hint=/^spawn /.test(e?.syscall||'') ? ' · Python을 실행하지 못했습니다. DESK_PYTHON에 python.exe 경로를 지정하세요.' : ''
  return reason.replace(/[A-Za-z]:[\\/][^\s'"]*|\/(?:[^\s'"/]+\/)+[^\s'"]*/g,m=>path.basename(m)).slice(0,200)+hint
}
export function localSeconds(date=new Date()){
  return Math.floor(date.getTime()/1000)-date.getTimezoneOffset()*60
}
export function startLink({request,focusWorker,portName,managed=false,mock=false,readOnly=false,backlightTest=false,previewScenes=true,initialScene='idle-day',
  log=console.log,Serial=SerialPort,maintenance=isMaintained,retryMs=1700}){
  const conversions=new AbortController()
  const mode=backlightTest?'maintenance':mock?'mock':managed && !readOnly?'live':'read-only'
  let scenarioStart=0
  let session=''
  let source, project, current, previous, scenario, lastFull=0
  let turnArt=[], resultArt=[], resultArtUntil=0
  let portrait='', lastClock=0, searching=false, cursor=0, openedAt=0
  let port, transport=0, seq=0, version=0, ready=false, writing=Promise.resolve()
  let reported=null, warnedProtocol=null
  let opening=Promise.resolve()
  let lastError='', lastTick=0, inflight=false, acting=false, stopping=false, epoch=0
  let lastFocus=-Infinity, focusing=false
  const outstanding=new Map(), assets=new Map(), sentAt=new Map(), loading=new Set(), handled=new Set()
  function choose(name) {
    if (!scenarios.includes(name)) throw Error('알 수 없는 장면 '+name)
    scenario=name;scenarioStart=Date.now();lastClock=0; source=mockGame(name); project=projection(); previous=null; current=null; turnArt=[]; resultArt=[]; epoch++
  }
  choose(initialScene)
  function closeLink() {
    reported=warnedProtocol=null
    session=''; sentAt.clear(); ready=false; previous=null; current=null; turnArt=[]; resultArt=[]; transport++; writing=Promise.resolve()
    for (const r of outstanding.values()) r.reject(Error('USB 연결 끊김'))
    outstanding.clear()
  }
  function send(type,data,number=++seq&65535) {
    const link=transport
    const bytes=frame(type,number,data)
    const job=writing.then(()=>new Promise((resolve,reject)=>{
      if (!port?.isOpen || link!==transport) return reject(Error('USB 연결 대기 중'))
      const p=port
      p.write(bytes,e=>e?reject(e):p.drain(e=>e?reject(e):resolve()))
    }))
    writing=job.catch(()=>{})
    return job
  }
  function rpc(type,answer,body={}) {
    const number=++seq&65535
    return new Promise((resolve,reject)=>{
      const original=transport
      // These diagnostic requests are idempotent. Firmware deduplicates a frame step by sequence.
      const retry=[T.STATS,T.STEP,T.SHOT].includes(type)?setTimeout(()=>{
        if(ready && original===transport)void send(type,body,number).catch(()=>{})
      },3500):undefined
      const timer=setTimeout(()=>{outstanding.delete(number);reject(Error('장치 응답 시간 초과 · '+type+' · '+scenario))},9000)
      const finish=fn=>value=>{clearTimeout(timer);clearTimeout(retry);outstanding.delete(number);fn(value)}
      outstanding.set(number,{answer,resolve:finish(resolve),reject:finish(reject)})
      send(type,body,number).catch(finish(reject))
    })
  }

  async function poll(force=false) {
    if (!ready || inflight || acting) return
    const link=transport, mode=epoch
    inflight=true
    try {
      if(!lastClock || (Date.now()-lastClock>=30000 && !(mock && scenario==='disconnected'))) await syncClock()
      if(backlightTest)return
      const raw=mock?source.snapshot():await request('desk.snapshot',current?undefined:{latest:true})
      if (link!==transport || mode!==epoch || !raw) return
      const view=project(raw)
      view.visit=''
      if (mock && previewScenes) view.visit=scenario.startsWith('work') || scenario.startsWith('state')?'work': scenario.startsWith('clock-')?'clock':['settings','party','today'].includes(scenario)?scenario:'desk'
      if(portrait)view.visit=portrait
      if(portrait==='desk')view.scene='desk'
      if(portrait==='work')view.scene='work'
      const full=force || !previous || Date.now()-lastFull>15000
      const diff=full?view:Object.fromEntries(Object.entries(view).filter(([k,v])=>JSON.stringify(previous[k])!==JSON.stringify(v)))
      const next=(version+1)&65535
      await send(full?T.FULL:T.PATCH,{session,base:version,v:next,view:diff})
      if (link!==transport || mode!==epoch) return
      if (full) lastFull=Date.now()
      // The board may still be painting the result after the host clears battle.
      if(!view.battle && ['won','lost','draw'].includes(current?.battle?.phase)){
        resultArt=[current.battle.ally.art,current.battle.foe.art,...turnArt]
        resultArtUntil=Date.now()+7500
      }else if(view.battle)resultArt=[]
      if(!view.battle || current?.battle?.id!==view.battle.id)turnArt=[]
      else if(current.battle.seq!==view.battle.seq)turnArt=[current.battle.ally.art,current.battle.foe.art,
        ...(view.battle.turn?.events||[]).flatMap(e=>e.incoming?[e.incoming.art]:[])]
      current=view; previous=view; version=next; lastError=''; lastTick=Date.now()
    } catch(e) {
      previous=null
      if (!stopping && e.message!==lastError) { log('도감 연결 대기 중');lastError=e.message }
    } finally { inflight=false }
  }

  async function serve(key,row) {
    const token=key*16+row
    if (row>8 || ![current?.lead?.art,current?.wild?.art,current?.battle?.ally.art,current?.battle?.foe.art,
      ...turnArt,...(Date.now()<resultArtUntil?resultArt:[]),
      ...(current?.workers||[]).map(a=>a.art),...(current?.party||[]).flatMap(a=>[a.art,a.clockArt]),current?.restArt].includes(key) || !key || loading.has(token) || Date.now()-(sentAt.get(token)||0)<1500) return
    loading.add(token)
    const owner=transport
    try {
      if (!assets.has(token)) {
        const value=await packedSprite(key,row,conversions.signal)
        if(assets.size>=96)assets.delete(assets.keys().next().value)
        assets.set(token,value)
      }
      if(transport===owner){await send(T.ART,assets.get(token));sentAt.set(token,Date.now());if(sentAt.size>128)sentAt.delete(sentAt.keys().next().value)}
    } finally { loading.delete(token) }
  }
  function rememberAction(number){
    handled.add(number)
    if (handled.size>128) handled.delete(handled.values().next().value)
  }
  async function focus(body,number){
    if (mode!=='live' || body?.mode!==mode || body.session!==session || body.origin!=='gt911'){
      log('USB 터미널 전환 거절 · 세션 또는 입력 출처 불일치')
      return
    }
    const stillCurrent=()=>ready && !stopping && session===body.session && Date.now()-lastTick<6000 &&
      !!current?.workers.some(w=>w.id===body.id && w.focusable===true)
    if (!stillCurrent()){
      log('USB 터미널 전환 거절 · 현재 작업실에 전환 가능한 친구가 없습니다.')
      return
    }
    if (focusing || handled.has(number) || Date.now()-lastFocus<1000) return
    rememberAction(number)
    lastFocus=Date.now();focusing=true
    try {
      if (!await focusWorker(body.id,stillCurrent)) log('USB 터미널 전환 거절 · 대상이 바뀌었거나 전환되지 않았습니다.')
    } catch(e) {
      log('USB 터미널 전환 실패 · '+(e?.code || 'Orca 호출 오류'))
    } finally { focusing=false }
  }
  async function action(body, number) {
    if (acting || stopping || handled.has(number)) return
    if (body.session!==session || body.mode!==mode || (mode==='live' && body.origin!=='gt911') ||
        (mode==='mock' && !['gt911','injected'].includes(body.origin)) || !['live','mock'].includes(mode)) {
      log('USB 투구 거절 · 세션 또는 입력 출처 불일치')
      return
    }
    rememberAction(number)
    const link=transport
    acting=true
    let result='stale'
    let physicalThrow=false
    try {
      if (current?.scene==='wild' && current.wild?.id===body.id && Date.now()-lastTick<6000 &&
          Number.isInteger(body.ball) && current.balls[body.ball]>0 && Number.isFinite(body.timing) && body.timing>=1 && body.timing<=1.5) {
        const event={type:'throw',encounterId:body.id,ball:balls[body.ball],timing:body.ball===4?1:body.timing,
          expectedThrows:body.expectedThrows ?? current.wild.throws}
        if (mock) result=source.throw(event)
        else {
          physicalThrow=true;log('USB 실물 터치 투구 · '+event.encounterId+' · '+event.ball)
          const {state}=await request('game.action',event)
          result=state.lastResult?.kind
          if (!['caught','missed','fled'].includes(result)) {
            const journal=state.journal?.find(j=>['caught','fled','encounter'].includes(j.kind) && j.speciesId===(current.wild.art&2047))
            result=state.lastResult?.ball!==event.ball?'stale':state.encounter?.id===body.id?'missed':
              ['caught','fled'].includes(journal?.kind)?journal.kind:'unknown'
          }
        }
      }
    } catch { result='unknown' }
    finally { acting=false }
    if(mock) log('모의 투구 '+body.ball+' '+result)
    if(physicalThrow)log('USB 투구 결과 · '+body.id+' · '+result)
    if (link===transport) { await send(T.RESULT,{session,id:body.id,result},number);await poll(true) }
  }
  function receive(type,number,data) {
    const waiter=outstanding.get(number)
    if (waiter?.answer===type) {waiter.resolve(data);return}
    if (type===T.HELLO) {
      let hello
      try { hello=JSON.parse(data) } catch {return}
      if(hello?.device!=='orca-desk' || !Number.isInteger(hello.protocol))return
      if(hello.protocol===protocol && hello.session && (hello.session!==session || hello.mode!==mode))return
      reported={protocol:hello.protocol,firmwareVersion:typeof hello.firmwareVersion==='string'?hello.firmwareVersion:null}
      if(hello.protocol!==protocol){
        ready=false;current=previous=null
        if(warnedProtocol!==hello.protocol){
          warnedProtocol=hello.protocol
          log(`포케데스크 펌웨어를 업데이트하세요 · 프로토콜 v${hello.protocol} (필요 v${protocol})`)
        }
        return
      }
      if(!hello.session){
        ready=false;current=null;previous=null;turnArt=[];resultArt=[];session=randomUUID()
        void identify().catch(()=>{})
        return
      }
      if(!ready){handled.clear();if(managed)log('포케데스크 USB 연결됨 · '+port.path)}
      ready=true;previous=null;lastClock=0;void poll(true)
    } else if (ready && type===T.NEED && data.length===3) void serve(data.readUInt16LE(),data[2]).catch(e=>{if(!stopping)log('동행 그림 준비 실패 · '+(data.readUInt16LE()&2047)+'번 · 동작 '+data[2]+' · '+artFailure(e))})
    else if (ready && type===T.FOCUS) {
      let body
      try{body=JSON.parse(data)}catch{return}
      void focus(body,number)
    } else if (ready && type===T.THROW) {
      let body
      try{body=JSON.parse(data)}catch{return}
      if(body && typeof body.id==='string')void action(body,number).catch(()=>log('USB 투구 응답을 전달하지 못했습니다.'))
    }
  }
  function identify(){return send(T.HELLO,{protocol,session,mode,port:path.basename(port?.path||"USB")})}
  async function syncClock(){
    let date=new Date()
    if(mock && source.eventDate){
      date=new Date(source.eventDate.getTime()+Date.now()-scenarioStart)
    }else if(mock && scenario.startsWith('clock-')){
      const night=scenario==='clock-night'
      date=new Date(scenarioStart);date.setHours(night?23:14,night?7:24,0,0)
      date=new Date(date.getTime()+Date.now()-scenarioStart)
    }
    await send(T.CLOCK,{local:localSeconds(date)});lastClock=Date.now()
  }
  async function release(){
    const p=port
    if(!p)return
    port=null;closeLink()
    await opening
    if(p.isOpen)await new Promise(resolve=>p.close(resolve))
  }
  async function scan(){
    if(stopping || searching)return
    searching=true
    try{
      if(managed && await maintenance()){
        if(port)await release()
        return
      }
      if(stopping)return
      if(port?.isOpen){
        if(!ready && Date.now()-openedAt>4500 && !portName)await release()
        else if(!ready)await identify()
        return
      }
      let device=portName
      if(!device){
        const matches=(await Serial.list()).filter(p=>p.vendorId?.toLowerCase()==='1a86' && p.productId?.toLowerCase()==='7523')
        if(!matches.length)return
        device=matches[cursor++%matches.length].path
      }
      if(stopping)return
      const p=new Serial({path:device,baudRate:921600,autoOpen:false,lock:true})
      port=p;session=randomUUID()
      if(!managed && process.env.DESK_USB_DIAGNOSTICS)p.on('data',d=>{
        for(const m of d.toString('latin1').matchAll(/(?:Guru Meditation|assert failed:|abort\(\) was called|Backtrace:|rst:0x)[ -~]{0,200}/g))log(m[0])
      })
      p.on('data',decoder((...args)=>{if(!stopping && p===port)receive(...args)}))
      p.on('error',()=>{})
      p.on('close',()=>{if(port===p){if(ready && managed)log('포케데스크 USB 연결 해제');port=null;closeLink()}})
      opening=new Promise(resolve=>p.open(resolve))
      const error=await opening
      if(!error && !stopping && p===port){openedAt=Date.now();await identify()}
    } catch { /* Device removal can race enumeration and open. Retry on the next scan. */ }
    finally {searching=false}
  }
  const reconnect=setInterval(()=>void scan(),retryMs),polling=setInterval(()=>void poll(),1250)
  reconnect.unref();polling.unref();void scan()
  return {choose,poll,send,rpc,get ready(){return ready},get current(){return current},
    async backlight(body){
      if(!ready || mode!=='maintenance')throw Error('백라이트 점검 연결이 필요합니다.')
      const result=JSON.parse(await rpc(T.BACKLIGHT,T.BACKLIGHT_ACK,{...body,session}))
      if(!result.ok)throw Error('장치가 PWM 설정을 거절했습니다.')
      return result
    },
    get version(){return version},get scenario(){return scenario},async mockTap(body){
      if(!ready || mode!=='mock')throw Error('모의 장치 연결이 필요합니다.')
      await send(T.TAP,{...body,session})
    },
    async captureFrame(dt, reset=false, resume=false){
      if(!ready || mode!=='mock')throw Error('모의 촬영 전용입니다.')
      return rpc(T.STEP,T.PNGDATA,{dt,reset,resume,session})
    },
    async status(){
      if(!ready)return {connected:false,...reported}
      const {scene,count,missing,version,touch}=JSON.parse(await rpc(T.STATS,T.METRICS))
      return {connected:true,...reported,scene,count,missing,version,touch}
    },
    visitRoom(value){if(readOnly)portrait=value},
    async stop(){
      stopping=true;clearInterval(reconnect);clearInterval(polling);conversions.abort()
      await release()
    }
  }
}
