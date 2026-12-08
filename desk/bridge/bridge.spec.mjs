import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { frame, decoder, screenshot, T } from './protocol.mjs'
import { mockGame,scenarios } from './mock.mjs'
import { projection,spriteKey } from './view.mjs'
import { trainerSnapshot,trainerFrames } from './trainer-art.mjs'
import manifest from '../../data/trainer-art.json' with {type:'json'}
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { startLink,localSeconds,spriteSource,packedSprite } from './link.mjs'
import { SerialPortMock } from 'serialport'
import megas from '../../data/megas.json' with {type:'json'}

test('Hall uses the registered portrait and a named introduction, and Mega Dragonite packs distinct front and back art',async()=>{
  const trainer=trainerSnapshot({id:'hall-owner',mode:'hall',name:'보리',className:'전당 트레이너',
    look:{job:'qa',variant:2},lines:{greeting:'안녕',victory:'승리',defeat:'패배'}},'intro')
  assert.equal(trainer.challengeLine,'전당 트레이너 보리가 승부를 걸어왔다!')
  assert.deepEqual(trainerFrames(trainer),trainerFrames({id:'qa',variant:2,pose:'idle'}))
  const form=megas.find(p=>p.speciesId===149).pokemonId-8500
  const views=await Promise.all([7,2].map(async role=>{
    const mega=await packedSprite(spriteKey({speciesId:form},role),0)
    const base=await packedSprite(spriteKey({speciesId:149},role),0)
    assert.notDeepEqual(mega.subarray(2),base.subarray(2))
    return mega.subarray(2)
  }))
  assert.notDeepEqual(views[0],views[1])
})

test('a missing Mega view sends the base pixels and shiny palette under the requested ART key',async()=>{
  for(const role of [2,7]){
    const key=spriteKey({speciesId:10035-8500,shiny:true},role)
    const base=spriteKey({speciesId:6,shiny:true},role)
    const missing=async(request,row)=>{
      if(request===key)throw Object.assign(new Error('missing fixture'),{code:'ENOENT'})
      return spriteSource(request,row)
    }
    const fallback=await packedSprite(key,0,undefined,missing)
    const original=await packedSprite(base,0)
    assert.equal(fallback.readUInt16LE(),key)
    assert.deepEqual(fallback.subarray(2),original.subarray(2))
    assert.notDeepEqual(fallback,await packedSprite(key,0))
  }
})

test('regional fighter keys follow the available desk artwork for each direction and palette',async()=>{
  let atlas={}
  try { atlas=JSON.parse(await readFile(new URL('../../data/regional-art.json',import.meta.url),'utf8')) }
  catch (error) { if (error.code!=='ENOENT') throw error }
  const snap=mockGame('battle-won').snapshot(0)
  for (const [id,speciesId] of [[10103,37],[10178,555],[10253,194]]) {
    for (const shiny of [false,true]) {
      for (const side of ['ally','foe']) Object.assign(snap.battle[side],{speciesId,battleForm:id,shiny})
      const battle=projection()(snap).battle
      for (const [side,role,face] of [['ally',7,shiny?'shinyBack':'back'],['foe',2,shiny?'shiny':'battle']]) {
        const hasAtlas=atlas[id]?.desk?.[face]
        assert.equal(battle[side].art,spriteKey({speciesId:hasAtlas?id-8500:speciesId,shiny},role))
        if (hasAtlas) assert.equal(battle[side].baseArt,spriteKey({speciesId,shiny},role))
      }
    }
  }
})

test('battle form events carry a distinct ally rear and opponent atlas, with base shiny fallback',async()=>{
  const snap=mockGame('battle-won').snapshot(0), b=snap.battle
  b.ally={...b.ally,speciesId:681,battleForm:10026,shiny:true}
  b.foe={...b.foe,speciesId:774,battleForm:10136,shiny:true}
  b.turn={seq:b.seq,events:[{kind:'form',side:'ally',line:'블레이드폼!',incoming:b.ally},
    {kind:'form',side:'foe',line:'코어의 모습!',incoming:b.foe}]}
  const view=projection()(snap).battle
  assert.equal(view.ally.art,spriteKey({speciesId:1526,shiny:true},7))
  assert.equal(view.foe.art,spriteKey(b.foe,2))
  assert.deepEqual(view.turn.events.map(e=>[e.kind,e.side,e.incoming.art]),[['form','ally',view.ally.art],['form','foe',view.foe.art]])
  const rear=await spriteSource(view.ally.art,0), sheet=await spriteSource(view.ally.art,1)
  assert.equal(rear.toString('ascii',8,12),'WEBP')
  assert.notDeepEqual(rear,sheet)
})
import { sweepBacklight } from './backlight.mjs'
import { crc32 } from 'node:zlib'

test('locked ownership changes the local renderer seed and hides stats without replacing species artwork',()=>{
  const raw=mockGame('battle-won').snapshot(0), project=projection()
  raw.lead=raw.party[0];raw.agents=[{id:'agent',kind:'codex',state:'working',changedAt:0}]
  Object.assign(raw.lead,{exp:394,nextLevelExp:500})
  const original=project(raw,0), member={...raw.lead,encrypted:true,uid:'p-99',name:'?#@'}
  raw.lead=member;raw.party=[member];raw.battle.foe.hostage=true
  const locked=project(raw,0)
  assert.equal(locked.lead.art,original.lead.art);assert.equal(locked.party[0].art,original.party[0].art)
  assert.equal(locked.lead.lv,0);assert.equal(locked.party[0].love,0)
  for (const member of [original.lead,original.party[0]]) assert.deepEqual([member.exp,member.nextLevelExp],[394,500])
  for (const member of [locked.lead,locked.party[0]]) assert.ok(!('exp' in member) && !('nextLevelExp' in member))
  assert.ok(locked.lead.seed>0);assert.equal(locked.workers[0].seed,locked.lead.seed)
  assert.deepEqual(projection()(raw,0).lead,locked.lead)
  assert.equal(locked.battle.foe.hostage,true);assert.equal(locked.battle.foe.name,original.battle.foe.name)
  raw.lead={...member,uid:'p-100'}
  assert.notEqual(project(raw,0).lead.seed,locked.lead.seed)
  assert.equal(original.lead.encrypted,undefined);assert.equal(original.lead.seed,undefined)
})
test('battle and season travel in a UTF-8 v3 frame with a verified CRC and bounded display fields',()=>{
  const game=mockGame('battle-won').snapshot(0)
  game.season={season:'winter',eventId:'christmas'}
  Object.assign(game.battle.foe,{name:'긴이름🌟'.repeat(64),hp:0,level:100})
  Object.assign(game.battle,{foeRemaining:0,gauge:100,lastLine:'이겼어요!\n마지막 한 턴'})
  const view=projection()(game)
  const envelope={session:'mock',base:65535,v:0,view}
  const bytes=frame(T.FULL,65535,envelope)
  assert.equal(bytes.readUInt32LE(7),Buffer.byteLength(JSON.stringify(envelope)))
  assert.ok(bytes.readUInt32LE(7)<16000)
  assert.equal(bytes.readUInt32LE(bytes.length-4),crc32(bytes.subarray(4,-4)))
  const corrupt=Buffer.from(bytes)
  corrupt[corrupt.indexOf(Buffer.from('이겼어요'))]^=1
  const got=[],push=decoder((type,n,data)=>got.push([type,n,JSON.parse(data)]))
  push(corrupt);push(bytes.subarray(0,12));push(bytes.subarray(12))
  assert.deepEqual(got,[[T.FULL,65535,envelope]])
  const b=got[0][2].view.battle
  assert.equal(b.foe.art,0x8000|2<<12|2048|133)
  assert.equal(b.foe.shiny,true)
  assert.equal(b.ally.shiny,undefined)
  assert.equal(b.ally.art,0x8000|7<<12|25)
  assert.deepEqual([b.foe.hp,b.foe.maxHp,b.foe.lv,b.foeRemaining,b.gauge],[0,70,100,0,100])
  assert.equal(Array.from(b.foe.name).length,40)
  assert.ok(b.foe.name.endsWith('…') && !b.foe.name.includes('\ufffd'))
  assert.equal(b.lastLine,'이겼어요! 마지막 한 턴')
  assert.deepEqual(view.season,game.season)
})

test('only anonymous battles forward the host prize, including a recorded zero payout',()=>{
  const raw=mockGame('battle-won').snapshot(0), project=projection()
  raw.battle.prize=300
  assert.ok(!Object.hasOwn(project(raw).battle,'prize'))
  raw.battle.mode='anonymous'
  assert.equal(project(raw).battle.prize,300)
  raw.battle.prize=0
  assert.equal(project(raw).battle.prize,0)
  delete raw.battle.prize
  assert.ok(!Object.hasOwn(project(raw).battle,'prize'))
})

test('both mock battles replay turns, replacements and a terminal result before clearing',()=>{
  for(const outcome of ['won','lost']){
    const mock=mockGame('battle-'+outcome), project=projection()
    const frames=Array.from({length:7},(_,turn)=>project(mock.snapshot(100+2200*turn)).battle)
    const battle=frames.slice(0,6)
    assert.deepEqual(battle.map(b=>b.phase),['intro','turn','turn','turn','turn',outcome])
    assert.deepEqual(battle.map(b=>b.seq),[0,1,2,3,4,5])
    assert.equal(new Set(battle.map(b=>b.id)).size,1)
    assert.notEqual(battle[0].foe.art,battle[3].foe.art)
    assert.deepEqual([battle[0].auto,battle[5].auto],[false,true])
    const loser=outcome==='won'?'foe':'ally'
    assert.equal(battle[5][loser].hp,0)
    assert.equal(battle[5][loser+'Remaining'],0)
    assert.equal(frames[6],null)
  }
  const raw=mockGame('idle-day').snapshot(), view=projection()(raw)
  assert.equal(view.battle,null);assert.equal(view.season,null)
})

test('297 flash frame indexes agree with resident atlas offsets, with the final trainer appended',()=>{
  const paths=Object.entries(manifest.desk.frames).sort((a,b)=>a[1].offset-b[1].offset).map(([path])=>path)
  const all=new Set()
  for(const [id,job] of Object.entries(manifest.jobs)){
    for(const variant of job.variants){
      const f=trainerFrames({id,variant,pose:'lose'})
      for(const pose of ['idle','throw']){
        assert.equal(paths[f[pose]],job.files[pose].replace('{variant}',variant));all.add(f[pose])
      }
      assert.equal(f.result,f.idle)
    }
  }
  for(const [id,league] of [...Object.entries(manifest.league),...Object.entries(manifest.legends)]){
    const f=trainerFrames({id,pose:'lose'})
    for(const [key,pose] of [['idle','idle'],['throw','throw'],['result','lose']]){
      assert.equal(paths[f[key]],league.files[pose]);all.add(f[key])
    }
  }
  for(const variant of [0,1,2]){
    const f=trainerFrames({id:'anonymous',variant,pose:'lose'})
    for(const [key,pose] of [['idle','idle'],['throw','throw'],['result','lose']]){
      assert.equal(paths[f[key]],'anonymous/v'+variant+'-'+pose+'.png')
      assert.ok(f[key]>=285 && f[key]<=293);all.add(f[key])
    }
  }
  assert.equal(trainerFrames({id:'legend-von-neumann',pose:'lose'}).idle,294)
  assert.equal(all.size,297)
  const raw=mockGame('battle-won').snapshot()
  const legend={...manifest.legends['legend-turing'],id:'legend-turing',mode:'legend',lines:{defeat:'축하해요.',victory:'다음에 만나요.'}}
  raw.battle.mode=legend.mode
  raw.battle.trainer=trainerSnapshot(legend,'won')
  const wire=projection()(raw).battle
  assert.equal(wire.mode,'legend')
  assert.equal(wire.trainer.challengeLine,'전설의 트레이너 앨런 튜링이 승부를 걸어왔다!')
  assert.equal(wire.trainer.resultLine,legend.lines.defeat)
  assert.ok(wire.trainer.idle>254 && wire.trainer.result>wire.trainer.throw)
  const base={id:'day1',mode:'trainer',name:'보리',className:'테스트 장인',lines:{defeat:'졌다',victory:'이겼다'}}
  const old=trainerSnapshot(base,'won'),current=trainerSnapshot({...base,id:'day2',className:'QA 엔지니어'},'lost')
  assert.equal(old.variant,current.variant);assert.equal(old.id,'qa')
  assert.deepEqual([old.resultLine,current.resultLine,old.pose],['졌다','이겼다','idle'])
  assert.equal(old.challengeLine,'테스트 장인 보리가 승부를 걸어왔다!')
  assert.equal(trainerFrames({id:'missing'}),null)
})

test('friend snapshots use the chosen outfit, Korean name particle and opponent dialogue',()=>{
  const raw=mockGame('battle-won').snapshot(0), project=projection()
  const lines={greeting:'준비됐어?',victory:'또 도전해!',defeat:'다음에 또 만나!'}
  for(const [name,particle] of [['보리','가'],['하늘','이']]){
    for(const variant of [0,1,2]){
      const look={job:'qa',variant}, opponent={id:'gym-spout',className:'QA 엔지니어',name,look,mode:'friend',lines}
      for(const [phase,line] of [['intro',''],['won',lines.defeat],['lost',lines.victory]]){
        Object.assign(raw.battle,{phase,mode:'friend',opponentName:name,lastLine:lines.greeting,trainer:trainerSnapshot(opponent,phase)})
        const b=project(raw).battle
        assert.equal(b.opponentName,name)
        assert.equal(b.lastLine,lines.greeting)
        assert.deepEqual(b.trainer,{...trainerFrames({id:'qa',variant,pose:'idle'}),
          challengeLine:'QA 엔지니어 '+name+particle+' 승부를 걸어왔다!',resultLine:line})
      }
    }
  }
  for(const look of [undefined,{job:'gym-spout',variant:0},{job:'qa',variant:3}]){
    assert.equal(trainerSnapshot({mode:'friend',className:'QA 엔지니어',look},'intro'),null)
  }
})

test('friend timers follow the current server deadline across polls, expiry and replacement',()=>{
  const match=mockGame('battle-won'), project=projection(), now=1800000000000
  match.snapshot(0)
  const raw=match.snapshot(2200)
  const b=raw.battle
  Object.assign(b,{mode:'friend',deadline:now+30000,selection:'turn'})
  b.turn.events.unshift({kind:'timeout',side:'foe',line:'보리 · 시간 초과'})
  for(const [elapsed,remainingSeconds] of [[-2000,30],[0,30],[19999,10.001],[20000,10],[30000,0],[40000,0]]){
    const wire=project(raw,now+elapsed).battle
    assert.deepEqual(wire.timer,{limitSeconds:30,remainingSeconds})
    assert.equal(wire.seq,b.seq)
    assert.deepEqual(wire.turn.events[0],{kind:'timeout',line:'보리 · 시간 초과'})
    assert.ok(!('deadline' in wire))
  }
  Object.assign(b,{selection:'replace',deadline:now+15000})
  assert.deepEqual(project(raw,now+2400).battle.timer,{limitSeconds:15,remainingSeconds:12.6})
  for(const overrides of [{phase:'won'},{phase:'lost'},{phase:'draw'},{mode:'trainer'},
    {selection:undefined},{deadline:undefined},{deadline:null},{deadline:NaN},{deadline:0}]){
    assert.ok(!('timer' in project({...raw,battle:{...b,...overrides}},now).battle))
  }
})

test('only a matching turn travels, with ordered events, bounded text and incoming art',()=>{
  const game=mockGame('battle-won').snapshot(0)
  const b=game.battle
  b.seq=8
  b.turn={seq:8,events:[
    {kind:'ultimate',side:'ally',moveType:'electric',damage:20,critical:true,effectiveness:2,line:'전기 공격!'},
    {kind:'switch',side:'foe',incoming:b.foe,line:'교대!'},
    {kind:'exp',side:'ally',line:'경험치 20 · 레벨 업',amount:20},
    {kind:'coinsLost',side:'ally',amount:40,line:'포켓머니 감소'},
    {kind:'shift',side:'foe',type:'ghost',line:'아르세우스, 고스트 타입으로 변했어요!'},
    {kind:'futureReward',line:'새 보상'},
  ]}
  const project=projection(),turn=project(game).battle.turn
  assert.equal(turn.seq,b.seq)
  assert.deepEqual(turn.events[0],b.turn.events[0])
  assert.deepEqual(turn.events[1].incoming,project(game).battle.foe)
  assert.deepEqual(turn.events.slice(2),[{kind:'exp',line:'경험치 20 · 레벨 업'},{kind:'coinsLost',line:'포켓머니 감소'},
    {kind:'shift',line:'아르세우스, 고스트 타입으로 변했어요!'},{kind:'futureReward',line:'새 보상'}])
  b.turn.seq--
  assert.ok(!('turn' in project(game).battle))
  b.turn={seq:8,events:Array.from({length:16},()=>({...b.turn.events[1],line:'🌟'.repeat(120),
    incoming:{...b.foe,name:'🌟'.repeat(50)}}))}
  assert.ok(frame(T.FULL,1,{session:'x'.repeat(36),v:1,view:project(game)}).readUInt32LE(7)<16000)
  b.turn.events.push({kind:'exp',line:'경험치'})
  assert.ok(!('turn' in project(game).battle))
})

test('active evolution plays its switch caption and sprite while a reserve evolution only captions',()=>{
  const raw=mockGame('battle-won').snapshot(0), b=raw.battle
  const incoming={speciesId:5,name:'리자드',level:16,hp:35,maxHp:46,shiny:true}
  const line='오잉!? 파이리가 리자드로 진화했다!'
  const bench={kind:'evolve',line:'오잉!? 피카츄가 라이츄로 진화했다!'}
  b.ally=incoming
  b.turn={seq:b.seq,events:[{kind:'switch',side:'ally',incoming,line,evolved:true},bench]}
  const wire=projection()(raw).battle
  assert.deepEqual(wire.turn.events,[{kind:'switch',side:'ally',incoming:wire.ally,line,evolved:true},bench])
  assert.equal(wire.turn.events[0].incoming.shiny,true)
  assert.equal(wire.ally.art,spriteKey(incoming,7))
  b.foe=incoming
  assert.equal(projection()(raw).battle.foe.art,spriteKey(incoming,2))
})

test('a guard carries the healed fighter HP and an older relay can omit it',()=>{
  const raw=mockGame('battle-won').snapshot(0), project=projection()
  const b=raw.battle
  b.foe.hp=42
  const healed={kind:'guard',side:'foe',hp:42,line:'이브이의 방어! HP +17'}
  b.turn={seq:b.seq,events:[healed]}
  assert.deepEqual(project(raw).battle.turn.events,[healed])
  const legacy={kind:'guard',side:'foe',line:'이브이의 방어!'}
  b.turn.events=[legacy]
  const wire=project(raw).battle
  assert.deepEqual(wire.turn.events,[legacy])
  assert.equal(wire.foe.hp,42)
})

test('each event can be replayed in the window and clock with its full event ID',()=>{
  const expected={winter:['christmas','new-year','seollal'],spring:['cherry-blossom'],
    summer:['summer-sea','chilseok'],autumn:['halloween','chuseok']}
  for(const [season,ids] of Object.entries(expected))for(const eventId of ids){
    for(const room of ['idle','clock']){
      const name=room+'-'+eventId
      assert.ok(scenarios.includes(name))
      const mock=mockGame(name),view=projection()(mock.snapshot())
      assert.deepEqual(view.season,{season,eventId})
      assert.equal(view.time,mock.eventDate.getHours()>=18?'night':'day')
    }
  }
})

test('Christmas previews cover three local lighting periods while preserving host weather and dialogue',()=>{
  for(const room of ['idle','clock'])for(const [band,hour] of [['day',14],['dusk',17],['night',21]]){
    const name=room+'-christmas'+(band==='day'?'':'-'+band)
    assert.ok(scenarios.includes(name))
    const mock=mockGame(name),raw=mock.snapshot(),project=projection()
    assert.equal(mock.eventDate.getHours(),hour)
    assert.equal(project(raw).line,'메리 크리스마스!')
    for(const weather of ['clear','rain','fog']){
      const view=project({...raw,weather,line:'창밖을 봐!'})
      assert.deepEqual(view.season,{season:'winter',eventId:'christmas'})
      assert.deepEqual([view.time,view.weather,view.line],[band,weather,'창밖을 봐!'])
    }
  }
})

test('USB snapshots introduce, replace and clear optional overlays through ordinary v3 patches',async t=>{
  const packets=[],requests=[]
  let game=mockGame('wild-normal').snapshot()
  class Port extends EventEmitter {
    constructor({path}){super();this.path=path}
    open(done){this.isOpen=true;done()}
    close(done){this.isOpen=false;done()}
    drain(done){done()}
    write(bytes,done){
      decoder((type,n,data)=>{
        const body=JSON.parse(data)
        if(type===T.HELLO)this.emit('data',frame(T.HELLO,n,{...body,device:'orca-desk'}))
        if(type===T.FULL || type===T.PATCH)packets.push({type,...body})
      })(bytes);done()
    }
  }
  const link=startLink({managed:true,portName:'test',Serial:Port,maintenance:async()=>false,
    log:()=>{},request:async(method,input)=>{requests.push([method,input]);return game}})
  t.after(()=>link.stop())
  await t.waitFor(()=>assert.ok(link.current))
  const [initial]=packets, mock=mockGame('battle-lost')
  assert.deepEqual(requests[0],['desk.snapshot',{latest:true}])
  assert.equal(initial.type,T.FULL)
  assert.equal(initial.view.battle,null)
  game.battle=mock.snapshot(0).battle
  game.season={season:'spring',eventId:null}
  await link.poll()
  const intro=packets.at(-1)
  assert.deepEqual(requests.at(-1),['desk.snapshot',undefined])
  assert.equal(intro.base,initial.v)
  assert.equal(intro.type,T.PATCH)
  assert.deepEqual(Object.keys(intro.view).sort(),['battle','season'])
  assert.equal(intro.view.battle.foe.hp,70)
  Object.assign(game.season,{season:'winter',eventId:'christmas'})
  await link.poll()
  assert.deepEqual(packets.at(-1).view,{season:{season:'winter',eventId:'christmas'}})
  game.battle=mock.snapshot(11000).battle
  await link.poll()
  assert.equal(packets.at(-1).view.battle.ally.hp,0)
  delete game.battle;delete game.season
  await link.poll()
  assert.deepEqual(packets.at(-1).view,{battle:null,season:null})
  assert.equal(link.current.scene,'wild')
})

test('serial reader recovers after a split header, CRC mismatch and invalid length',()=>{
  const good=frame(T.PATCH,37,{v:2})
  const bad=Buffer.from(good);bad[11]^=1
  const oversized=Buffer.from(good);oversized.writeUInt32LE(0xffffffff,7)
  const stream=Buffer.concat([Buffer.from('ESP-ROM'),bad,oversized,good])
  const got=[],push=decoder((t,n,d)=>got.push([t,n,JSON.parse(d)]))
  for(let i=0;i<stream.length;i+=3)push(stream.subarray(i,i+3))
  assert.deepEqual(got,[[T.PATCH,37,{v:2}]])
})
test('screenshot expands exactly the physical pixels and validates run boundaries',()=>{
  const h=Buffer.alloc(20);h.writeUInt16LE(480);h.writeUInt16LE(480,2)
  let remaining=480*480
  for(let offset=4;offset<h.length;offset+=4){
    const run=Math.min(remaining,65535);remaining-=run
    h.writeUInt16LE(run,offset);h.writeUInt16LE(0xf800,offset+2)
  }
  const png=PNG.sync.read(screenshot(h))
  assert.deepEqual([png.width,png.height,png.data.readUInt32BE(0)],[480,480,0xff0000ff])
  h.writeUInt16LE(0x07e0,10);h.writeUInt16LE(0x001f,14)
  const mixed=PNG.sync.read(screenshot(h))
  assert.equal(mixed.data.readUInt32BE(65534*4),0xff0000ff)
  assert.equal(mixed.data.readUInt32BE(65535*4),0x00ff00ff)
  assert.equal(mixed.data.readUInt32BE(2*65535*4),0x0000ffff)
  assert.throws(()=>screenshot(h.subarray(0,16)))
})
test('session keeps its party member across reordered, joined and completed turns',()=>{
  const s=mockGame('work-6').snapshot(),view=projection(),start=Date.now()
  const first=view(s,start);assert.equal(first.workers.length,6)
  const old=new Map(first.workers.map(a=>[a.id,a.art]))
  s.agents.reverse();s.agents[0].state='waiting-input'
  for(const a of view(s,start+1000).workers)assert.equal(a.art,old.get(a.id))
  s.agents.forEach(a=>{a.state='done';a.changedAt=start+2000})
  assert.equal(view(s,start+2001).scene,'work')
  assert.equal(view(s,start+11000).scene,'desk')
  s.party=s.party.slice(0,1);s.agents[0].state='working'
  assert.equal(new Set(view(s,start+12000).workers.map(a=>a.art)).size,1)
})

function busyWorkshop(count) {
  const game=mockGame('work-6').snapshot()
  game.agents=game.agents.slice(0,count).map(a=>({...a,state:'working',changedAt:0}))
  return game
}

test('expired roster rows free their desk and party member without moving their neighbors',()=>{
  for(const [state,expires] of [['idle',15_000],['done',90_000],['failed',90_000]]){
    const game=busyWorkshop(3), project=projection()
    const original=project(game,0).workers
    game.agents[1].state=state
    assert.deepEqual(project(game,expires).workers.map(w=>w.id),['mock-0','mock-2'])
    game.agents.push({...game.agents[0],id:'new'})
    const workers=project(game,expires+1).workers
    assert.deepEqual(workers.map(w=>w.id),['mock-0','new','mock-2'])
    assert.deepEqual(workers.map(w=>w.art),original.map(w=>w.art))
  }
})

test('successive prioritized arrivals reuse the displaced desk in a roster larger than six',()=>{
  const game=busyWorkshop(6), project=projection()
  let previous=project(game,0).workers
  for(let i=1;i<=7;i++){
    const id='new-'+i
    game.agents.push({id,state:'waiting-input',changedAt:i,kind:'claude'})
    const workers=project(game,i).workers
    assert.equal(workers.length,6)
    assert.ok(workers.some(w=>w.id===id))
    assert.equal(new Set(workers.map(w=>w.art)).size,6)
    for(const [slot,w] of workers.entries()){
      if(w.id!==id)assert.equal(w.id,previous[slot].id)
      assert.equal(w.art,previous[slot].art)
    }
    previous=workers
  }
})

test('short parties cycle, keep visible assignments, and stop sharing once a member is free',()=>{
  const game=busyWorkshop(5), project=projection()
  game.party=game.party.slice(0,2)
  const [first,second]=game.party.map(p=>p.name)
  const names=()=>project(game,0).workers.map(w=>w.name)
  assert.deepEqual(names(),[first,second,first,second,first])
  game.agents.splice(1,1)
  assert.deepEqual(names(),[first,first,second,first])
  game.agents.pop()
  assert.deepEqual(names(),[first,first,second])
  game.agents.pop()
  assert.deepEqual(names(),[first,second])
  game.party=[];game.lead=null
  assert.deepEqual(names(),['알','알'])
})

test('party edits keep members at their desks and only replace a member removed from the party',()=>{
  const game=busyWorkshop(3), project=projection()
  const [a,b,c,d]=game.party.map((p,i)=>({...p,uid:'p-'+i}))
  const twin={...c,speciesId:b.speciesId,name:b.name}
  game.party=[a,b,twin,d]
  const desks=()=>project(game,0).workers.map(w=>[w.id,w.name])
  const initial=desks()
  game.party=[d,twin,b,a]
  assert.deepEqual(desks(),initial)
  // Only one of two individuals with the same artwork evolves.
  const evolved={...twin,speciesId:2,name:'이상해풀'}
  game.party=[evolved,a,d]
  assert.deepEqual(desks(),[initial[0],['mock-1',d.name],['mock-2',evolved.name]])
  assert.deepEqual(project(game,0).party.map(p=>p.name),[evolved.name,a.name,d.name])
  assert.doesNotMatch(JSON.stringify(project(game,0)),/"uid"/)
})

test('finished workers rest after 75 seconds and leave after 90 while a colleague works',()=>{
  const game=mockGame('work-6').snapshot(), project=projection(), start=Date.now()
  for(const a of game.agents)a.changedAt=start
  const at=t=>new Map(project(game,start+t).workers.map(a=>[a.id,a.state]))
  assert.equal(at(74_999).get('mock-3'),'done')
  assert.equal(at(74_999).get('mock-4'),'failed')
  assert.equal(at(75_000).get('mock-3'),'idle')
  assert.equal(at(89_999).get('mock-4'),'idle')
  assert.equal(at(90_000).has('mock-3'),false)
  assert.equal(at(90_000).has('mock-4'),false)
  assert.equal(at(3_600_000).get('mock-1'),'waiting-input')
  assert.equal(at(3_600_000).has('mock-2'),false)
})
test('a quiet room shows a brief farewell and never reopens for a stale terminal',()=>{
  const game=mockGame('state-done').snapshot(), project=projection()
  const stamp=game.agents[0].changedAt
  assert.equal(project(game,stamp+4_999).workers[0].state,'done')
  assert.equal(project(game,stamp+5_000).workers[0].state,'idle')
  assert.equal(project(game,stamp+7_999).scene,'work')
  assert.equal(project(game,stamp+8_000).scene,'desk')
  assert.equal(projection()(game,stamp+600_000).scene,'desk')
  game.agents[0].state='waiting-input'
  assert.equal(project(game,stamp+600_000).scene,'work')
})

test('managed USB stays quiet, identifies the board, yields the port and stops even after hotplug',async t=>{
  let ports=[],held=false,opens=0,closes=0
  const log=[],packets=[]
  class Adapter extends EventEmitter {
    static async list(){return ports}
    constructor({path}){super();this.path=path}
    open(done){opens++;this.isOpen=true;done()}
    write(bytes,done){
      decoder((type,seq,data)=>{
        packets.push(type)
        if(type===T.HELLO)this.emit('data',frame(T.HELLO,seq,{device:'orca-desk',...JSON.parse(data)}))
        if(type===T.CLOCK)assert.ok(Math.abs(JSON.parse(data).local-localSeconds())<=1)
      })(bytes)
      done()
    }
    drain(done){done()}
    close(done){closes++;this.isOpen=false;this.emit('close');done()}
  }
  const methods=[]
  const link=startLink({managed:true,Serial:Adapter,maintenance:async()=>held,retryMs:10,
    log:m=>log.push(m),request:async m=>{methods.push(m);return mockGame('idle-day').snapshot()}})
  t.after(()=>link.stop())
  ports=[{path:'other',vendorId:'1A86',productId:'0000'}]
  await delay(35);assert.equal(opens,0);assert.deepEqual(log,[])
  ports.push({path:'COM42',vendorId:'1a86',productId:'7523'})
  await t.waitFor(()=>assert.ok(link.ready && link.current))
  assert.equal(opens,1);assert.deepEqual(methods,['desk.snapshot'])
  assert.ok(packets.indexOf(T.CLOCK)<packets.indexOf(T.FULL))
  held=true;await t.waitFor(()=>assert.equal(closes,1))
  ports=[];held=false;await delay(40);assert.equal(opens,1)
  ports=[{path:'COM17',vendorId:'1A86',productId:'7523'}]
  await t.waitFor(()=>assert.equal(opens,2))
  await link.stop();await delay(40);assert.equal(opens,2);assert.equal(closes,2)
})

test('live USB only forwards physical GT911 commands for its current exclusive session',async t=>{
  const path='desk-source-test'
  SerialPortMock.binding.createPort(path,{record:true})
  let port,hello
  class Adapter extends SerialPortMock {
    constructor(opts){super(opts);assert.equal(opts.lock,true);port=this}
  }
  const requests=[],logs=[],game=mockGame('wild').snapshot()
  const link=startLink({Serial:Adapter,portName:path,managed:true,maintenance:async()=>false,
    log:m=>logs.push(m),request:async(method,event)=>{
      if(method==='desk.snapshot')return game
      requests.push(event);return {state:{lastResult:{kind:'missed'}}}
    }})
  t.after(()=>link.stop())
  await t.waitFor(()=>{assert.ok(port?.port?.recording.length);decoder((type,seq,data)=>{
    if(type===T.HELLO)hello=JSON.parse(data)
  })(port.port.recording);assert.equal(hello.mode,'live')})
  const emit=(type,seq,body)=>port.port.emitData(frame(type,seq,body))
  const reply={...hello,device:'orca-desk',firmwareVersion:'v0.6.0 (012abcd)'}
  emit(T.HELLO,1,{...reply,protocol:1});emit(T.HELLO,1,{...reply,protocol:1})
  await t.waitFor(()=>assert.equal(logs.filter(s=>s.includes('포케데스크 펌웨어를 업데이트하세요')).length,1))
  assert.deepEqual(await link.status(),{connected:false,protocol:1,firmwareVersion:reply.firmwareVersion})
  emit(T.HELLO,2,reply);await t.waitFor(()=>assert.ok(link.current?.wild))
  const status=link.status()
  await t.waitFor(()=>{
    let sequence
    decoder((type,n)=>{if(type===T.STATS)sequence=n})(port.port.recording)
    assert.ok(sequence);emit(T.METRICS,sequence,{scene:'wild',count:1,missing:0,version:17,touch:'gt911'})
  })
  assert.deepEqual(await status,{connected:true,protocol:3,firmwareVersion:reply.firmwareVersion,
    scene:'wild',count:1,missing:0,version:17,touch:'gt911'})
  await assert.rejects(link.mockTap({x:120,y:195}))
  await assert.rejects(link.captureFrame(100))
  await assert.rejects(link.backlight({duty:32}))
  const offer=(seq,extra)=>emit(T.THROW,seq,{id:game.wild.id,ball:0,timing:1,...extra})
  offer(5,{});offer(6,{...hello,origin:'injected'});offer(7,{...hello,origin:'gt911',session:'stale'})
  offer(8,{...hello,origin:'gt911',mode:'mock'})
  await t.waitFor(()=>assert.equal(logs.filter(s=>s.includes('거절')).length,4))
  assert.deepEqual(requests,[])
  // Host playback is a view patch, independent of the physical touch RPC.
  game.lastThrow={id:'roll-1',encounterId:game.wild.id,source:'auto',ball:'greatBall',result:'missed'}
  game.wild.throws=1
  await link.poll()
  const patches=[]
  decoder((type,seq,data)=>{if(type===T.PATCH)patches.push(JSON.parse(data).view)})(port.port.recording)
  assert.deepEqual(patches.at(-1).lastThrow,{id:'roll-1',wild:game.wild.id,ball:1,result:'missed'})
  assert.deepEqual(requests,[])
  offer(9,{...hello,origin:'gt911'});offer(9,{...hello,origin:'gt911'})
  await t.waitFor(()=>assert.equal(requests.length,1))
  assert.equal(requests[0].encounterId,game.wild.id)
  assert.equal(requests[0].expectedThrows,1)
})

test('FOCUS requires a fresh visible terminal, a physical live session and a one-second interval',async t=>{
  for(const mode of ['live','read-only','mock','maintenance'])await t.test(mode,async t=>{
    let port,hello
    class Port extends EventEmitter {
      constructor({path}){super();this.path=path;port=this}
      open(done){this.isOpen=true;done()}
      close(done){this.isOpen=false;done()}
      drain(done){done()}
      write(bytes,done){
        decoder((type,n,data)=>{
          if(type===T.HELLO){
            hello=JSON.parse(data)
            this.emit('data',frame(T.HELLO,n,{...hello,device:'orca-desk'}))
          }
        })(bytes);done()
      }
    }
    const game=mockGame('work-3').snapshot(), now=Date.now(), logs=[],calls=[]
    game.agents=['waiting-input','failed','working','waiting-input'].map((state,i)=>
      ({id:['waiting','failure','busy','chat'][i],kind:'codex',state,changedAt:now,...(i!==3 && {focusable:true})}))
    let checkSession,focusError
    const link=startLink({managed:true,readOnly:mode==='read-only',mock:mode==='mock',backlightTest:mode==='maintenance',
      Serial:Port,portName:'mock-port',maintenance:async()=>false,log:m=>logs.push(m),request:async()=>game,
      focusWorker:async(id,stillCurrent)=>{
        checkSession=stillCurrent
        assert.equal(stillCurrent(),true)
        if(focusError)throw focusError
        calls.push(id);return true
      }})
    t.after(()=>link.stop())
    await t.waitFor(()=>assert.ok(link.ready && (mode==='maintenance' || link.current)))
    const tap=(seq,extra)=>port.emit('data',frame(T.FOCUS,seq,{session:hello.session,mode,origin:'gt911',id:'waiting',...extra}))
    if(mode!=='live'){
      tap(1,{});tap(2,{mode:'live'})
      assert.equal(logs.filter(m=>m.includes('거절')).length,2)
      assert.deepEqual(calls,[])
      return
    }
    for(const [i,extra] of [{origin:'injected'},{session:'older'},{mode:'mock'},{id:'unknown'},{id:'chat'},{id:'busy'}].entries())tap(i+1,extra)
    assert.equal(logs.filter(m=>m.includes('거절')).length,6)
    assert.deepEqual(calls,[])
    let clock=now
    t.mock.method(Date,'now',()=>clock)
    tap(7,{});await Promise.resolve()
    clock+=999;tap(8,{id:'failure'})
    assert.deepEqual(calls,['waiting'])
    clock++;tap(7,{});tap(9,{id:'failure'});await Promise.resolve()
    assert.deepEqual(calls,['waiting','failure'])
    focusError=Object.assign(Error(),{code:'action_failed'})
    clock+=1000;tap(10,{});await Promise.resolve()
    assert.ok(logs.some(m=>m.includes('action_failed')))
    clock+=10_000;tap(11,{})
    assert.equal(checkSession(),false)
    assert.equal(logs.filter(m=>m.includes('거절')).length,7)
    assert.deepEqual(calls,['waiting','failure'])
  })
})

test('maintenance negotiates its own session and sends no game traffic or touch',async t=>{
  let device
  const packets=[],requests=[]
  class Port extends EventEmitter {
    constructor({path,lock}){super();this.path=path;assert.equal(lock,true);device=this}
    open(done){this.isOpen=true;done()}
    close(done){this.isOpen=false;done()}
    drain(done){done()}
    write(bytes,done){
      decoder((type,seq,data)=>{
        const body=JSON.parse(data);packets.push(type)
        if(type===T.HELLO){
          assert.equal(body.mode,'maintenance')
          this.session=body.session
          this.emit('data',frame(T.HELLO,seq,{...body,device:'orca-desk'}))
        }
        if(type===T.BACKLIGHT){
          assert.equal(body.session,this.session)
          this.emit('data',frame(T.BACKLIGHT_ACK,seq,{ok:true,active:true,pwm:body.duty,hz:body.hz}))
        }
      })(bytes);done()
    }
  }
  const link=startLink({portName:'desk-test',Serial:Port,backlightTest:true,request:m=>requests.push(m),log:()=>{}})
  t.after(()=>link.stop())
  await t.waitFor(()=>assert.ok(link.ready))
  device.emit('data',frame(T.THROW,12,{session:device.session,id:'wild-1',mode:'maintenance',origin:'gt911'}))
  await link.poll();await assert.rejects(link.mockTap({x:1,y:1}))
  assert.equal((await link.backlight({duty:32,hz:1000})).pwm,32)
  assert.deepEqual(requests,[])
  assert.ok(packets.includes(T.CLOCK))
  assert.ok(packets.every(type=>[T.HELLO,T.CLOCK,T.BACKLIGHT].includes(type)))
})

test('sweep holds acknowledged raw duties for four seconds and always restores on exit',async()=>{
  for(const interrupt of [false,true]){
    const duties=[],controller=new AbortController()
    const link={ready:true,async backlight({duty,restore,hz}){
      duties.push(restore?'restore':duty)
      return {pwm:restore?194:duty,hz,active:!restore}
    }}
    const run=sweepBacklight(link,{hz:160,log:()=>{},signal:controller.signal,hold:async ms=>{
      assert.equal(ms,4000)
      if(interrupt)controller.abort()
    }})
    if(interrupt)await assert.rejects(run,{name:'AbortError'})
    else await run
    assert.deepEqual(duties,interrupt?[255,'restore']:[255,224,192,160,128,112,96,80,64,48,32,'restore'])
  }
})

test('mock capture waits for exclusive handoff and its throws never reach the live worker',async t=>{
  let owner=null,maintenance=false
  const attempts=[],liveRequests=[],logs=[]
  const game=mockGame('wild').snapshot()
  class Port extends EventEmitter {
    constructor(opts){super();this.path=opts.path;assert.equal(opts.lock,true)}
    open(done){
      if(owner){attempts.push('busy');done(Error('busy'));return}
      owner=this;this.isOpen=true;done()
    }
    close(done){if(owner===this)owner=null;this.isOpen=false;this.emit('close');done()}
    drain(done){done()}
    write(bytes,done){
      decoder((type,seq,data)=>{
        if(type===T.HELLO){this.hello=JSON.parse(data);this.emit('data',frame(T.HELLO,seq,{...this.hello,device:'orca-desk'}))}
      })(bytes);done()
    }
  }
  const base={Serial:Port,portName:'COM8',retryMs:12}
  const live=startLink({...base,managed:true,maintenance:async()=>maintenance,
    request:async(m)=>{if(m!=='desk.snapshot')liveRequests.push(m);return game},log:()=>{}})
  t.after(()=>live.stop())
  await t.waitFor(()=>assert.ok(live.current))
  const former=owner.hello
  const mock=startLink({...base,mock:true,initialScene:'wild',log:m=>logs.push(m),
    request:async()=>{throw Error('mock called Orca')}})
  t.after(()=>mock.stop())
  await t.waitFor(()=>assert.ok(attempts.length));assert.equal(mock.ready,false)
  maintenance=true
  await t.waitFor(()=>assert.ok(mock.ready && mock.current && !live.ready))
  const session=owner.hello
  assert.notEqual(session.session,former.session);assert.equal(session.mode,'mock')
  owner.emit('data',frame(T.THROW,14,{...session,origin:'injected',id:mock.current.wild.id,ball:0,timing:1}))
  await t.waitFor(()=>assert.ok(logs.some(l=>l.includes('caught'))))
  await mock.stop();maintenance=false
  await t.waitFor(()=>assert.ok(live.current && owner.hello.mode==='live'))
  owner.emit('data',frame(T.THROW,15,{...session,origin:'injected',id:game.wild.id,ball:0,timing:1}))
  await delay(30);assert.deepEqual(liveRequests,[])
})
