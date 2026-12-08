import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { mockGame } from '../../bridge/mock.mjs'
import { projection } from '../../bridge/view.mjs'
import { packedSprite } from '../../bridge/link.mjs'
import { trainerSnapshot } from '../../bridge/trainer-art.mjs'
import roster from '../../../data/anonymous.json' with { type:'json' }
import { ANONYMOUS, ambushTerms, coordinateLine, ransomPrice } from '../../../src/engine/battle/anonymous.ts'
import { screenshot } from '../../bridge/protocol.mjs'
import { startBattle, applyAction, applyTurn, toBattleView } from '../../../src/engine/battle/combat.ts'
import { createGame } from '../../../src/engine/index.ts'
import { addPokemon } from '../../../src/engine/progression.ts'
import { legendOpponents } from '../../../src/engine/battle/opponents.ts'
import { deskBattleFeed } from '../../../src/host/desk.ts'
import { startHall } from '../../../src/engine/battle/hall.ts'
import dex from '../../../data/pokedex.json' with {type:'json'}

const desk=fileURLToPath(new URL('../../',import.meta.url))
const out=path.join(desk,'firmware','.pio','battle-preview')
const python=process.env.DESK_PYTHON || (process.platform==='win32'?'py':'python3')
const megaDuels=[
  {name:'charizard-x',species:6,stone:'x',day:'2026-01-22',legend:0,shiny:false},
  {name:'charizard-y',species:6,stone:'y',day:'2026-01-01',legend:0,shiny:true},
  {name:'lucario',species:448,stone:'mega',day:'2026-01-08',legend:1,shiny:false},
]
mkdirSync(out,{recursive:true})
if(process.argv[2]==='prepare'){
  const keys=new Set()
  const wild=mockGame('wild').snapshot(),projectWild=projection()
  const wildView=projectWild(wild)
  keys.add(wildView.wild.art)
  writeFileSync(path.join(out,'wild.json'),JSON.stringify(wildView))
  const caught=projectWild({...wild,wild:null,lastThrow:{id:'auto-1',encounterId:wild.wild.id,source:'auto',ball:'greatBall',result:'caught'}})
  writeFileSync(path.join(out,'caught.json'),JSON.stringify(caught))
  const room={...wild,agents:[],wild:null}
  const lockedLead={...wild.lead,uid:'p-42',encrypted:true,name:'?#@'}
  const locked=projection()({...room,lead:lockedLead,party:[lockedLead],line:'…01001…'})
  keys.add(locked.lead.art)
  writeFileSync(path.join(out,'encrypted-buddy.json'),JSON.stringify(locked))
  const lead={...wild.lead,affection:Math.max(0,wild.lead.affection-ANONYMOUS.friendshipChange)}
  const price=ransomPrice({...lead,encrypted:{takenAt:0}},0)
  const keyReceipt={id:'123/25',line:`복호화 키 ${price}P를 지불했어요. 복호화 완료! 피카츄가 돌아왔다!`}
  const recovered=projection()({...room,lead,party:[lead],keyReceipt})
  writeFileSync(path.join(out,'anonymous-decrypted.json'),JSON.stringify(recovered))
  const opponent={...roster.agents[0],className:roster.className,id:'anonymous/ambush-1',mode:'anonymous'}
  const raidMatch=mockGame('battle-won'), raw=raidMatch.snapshot(0), time=Date.now()
  const raidBattle={id:'battle-raid',mode:'anonymous',title:roster.title,
    opponentName:opponent.name,opponentClass:opponent.className,...ambushTerms('high')}
  raw.battle={...raw.battle,...raidBattle,allyRemaining:3,foeRemaining:3,
    lastLine:opponent.lines.greeting,trainer:trainerSnapshot(opponent,'intro')}
  raw.battle.foe={...raw.battle.foe,hostage:true}
  writeFileSync(path.join(out,'anonymous-intro.json'),JSON.stringify(projection()(raw,time)))
  const invitation={id:'ambush-1',agent:opponent.name,expiresAt:time+589000,trainer:raw.battle.trainer}
  for(const tier of ['low','mid','high']){
    const ambush={...invitation,...ambushTerms(tier)}
    writeFileSync(path.join(out,'anonymous-alert-'+tier+'.json'),JSON.stringify(projection()({...raw,battle:null,ambush},time)))
  }
  const won=raidMatch.snapshot(11000)
  Object.assign(won.battle,raidBattle,{trainer:trainerSnapshot(opponent,'won'),outcome:[coordinateLine]})
  writeFileSync(path.join(out,'anonymous-won.json'),JSON.stringify(projection()(won,time)))
  const friend={id:'friend-1',mode:'friend',name:'보리',className:'QA 엔지니어',title:'친구 배틀',theme:'',look:{job:'qa',variant:2},
    lines:{greeting:'오늘도 같이 힘내자!',defeat:'다음에 또 만나!',victory:'즐거운 배틀이었어!'}}
  const match=mockGame('battle-won')
  const shinyAlly={...match.snapshot(0)}
  shinyAlly.battle={...shinyAlly.battle,ally:shinyAlly.battle.foe}
  const shinyReplacement=projection()(shinyAlly).battle.ally
  keys.add(shinyReplacement.art)
  writeFileSync(path.join(out,'shiny-replacement.json'),JSON.stringify(shinyReplacement))
  for(const [stage,seq] of [['intro',0],['turn',1],['replace',2],['won',5]]){
    const raw=match.snapshot(seq*2200), b=raw.battle
    Object.assign(b,{id:'friend-match',mode:'friend',title:'친구 배틀',opponentName:friend.name,opponentClass:friend.className,
      gauge:seq*5,allyRemaining:3,foeRemaining:stage==='won'?0:stage==='replace'?2:3,
      trainer:trainerSnapshot(friend,b.phase),selection:stage==='replace'?'replace':'turn',deadline:time+(stage==='replace'?15000:30000)})
    if(stage==='intro')b.lastLine=friend.lines.greeting
    if(stage==='turn')b.turn.events.unshift({kind:'timeout',line:'보리 · 시간 초과'})
    if(stage==='replace'){
      b.foe={...match.snapshot(2200).battle.foe,hp:0}
      b.lastLine='이브이, 쓰러졌어요.'
      b.turn.events=b.turn.events.filter(e=>e.kind!=='switch')
    }
    writeFileSync(path.join(out,'friend-'+stage+'.json'),JSON.stringify(projection()(raw,time)))
  }
  for(const outcome of ['won','lost']){
    const mock=mockGame('battle-'+outcome),project=projection()
    for(let seq=0;seq<=5;seq++){
      const view=project(mock.snapshot(seq*2200))
      view.season=outcome==='won'?{season:'winter',eventId:'christmas'}:{season:'summer',eventId:'chilseok'}
      for(const side of ['ally','foe'])keys.add(view.battle[side].art)
      writeFileSync(path.join(out,outcome+seq+'.json'),JSON.stringify(view))
    }
  }
  const team = (speciesId,level) => [{speciesId,level,ivs:Array(6).fill(15)}]
  const hallGame=createGame(time)
  for(const id of [149,7,25]) addPokemon(hallGame,id,50,time)
  hallGame.party=Object.keys(hallGame.box)
  const hall=startHall(hallGame,{uid:friend.id,name:friend.name,look:friend.look,lines:friend.lines,version:1,keyStone:false,
    party:[6,9,3].map(id=>({...team(id,50)[0],friendship:80}))},
    {account:'visitor',owner:friend.id,version:1,attempt:'12345678-1234-4321-8765-123456789abc'},dex,time,5)
  const hallFrame=projection()(deskBattleFeed(dex).snapshot(hall,[]),time)
  for (const side of ['ally','foe']) keys.add(hallFrame.battle[side].art)
  writeFileSync(path.join(out,'hall-intro.json'),JSON.stringify(hallFrame))
  const id='friend-dragonite', live=deskBattleFeed(dex)
  const before=startBattle({id,seed:5,ally:team(149,50),opponent:{...friend,party:team(6,50)}},dex)
  before.ally.friendMega={keyStone:true,stones:[['mega']]}
  before.foe.friendMega={keyStone:true,stones:[['x']]}
  const both=applyTurn(before,{ally:{type:'guard',mega:'mega'},foe:{type:'guard',mega:'x'}},dex)
  live.snapshot(hallGame,[])
  for(const [stage,state,events] of [['intro',before,[]],['turn',both.state,both.events]]) {
    live.friendBattle(id,{type:stage==='intro'?'battle.start':'battle.turn',seq:state.seq,phase:'turn',opponent:friend,
      deadline:time+30000,view:toBattleView(state,dex),events})
    const frame=projection()(live.snapshot(hallGame,[]),time)
    for(const side of ['ally','foe']) keys.add(frame.battle[side].art)
    writeFileSync(path.join(out,id+'-'+stage+'.json'),JSON.stringify(frame))
  }
  const duel = startBattle({id:'preview-forms',seed:10,ally:team(681,75),
    opponent:{...friend,mode:'friend',party:team(778,25)}},dex)
  const changed = applyTurn(duel,{ally:{type:'attack',moveType:'steel'},foe:{type:'attack',moveType:'fairy'}})
  for (const [name,state,events] of [['form-intro',duel,[]],['form-turn',changed.state,changed.events]]) {
    const raw=match.snapshot(0)
    raw.battle={...toBattleView(state,dex),trainer:raw.battle.trainer,turn:{seq:state.seq,events}}
    const display=projection()(raw)
    keys.add(display.battle.ally.art);keys.add(display.battle.foe.art)
    for (const e of display.battle.turn.events) if (e.incoming) keys.add(e.incoming.art)
    writeFileSync(path.join(out,name+'.json'),JSON.stringify(display))
  }
  for(const {name,species,stone,day,legend,shiny} of megaDuels){
    const game=createGame(time), lead=addPokemon(game,species,100,time,undefined,shiny,()=>.5)
    game.keyStone={unlockedAt:time};lead.megaStones=[stone]
    const opponent=legendOpponents(day)[legend]
    opponent.party.sort((a,b)=>Number(b.speciesId===opponent.signatureMega)-Number(a.speciesId===opponent.signatureMega))
    opponent.party[0].shiny=shiny
    game.battle=startBattle({id:'preview-'+name,ally:[lead],opponent,seed:14},dex)
    const feed=deskBattleFeed(dex)
    const save=(stage,state)=>{
      const display=projection()(feed.snapshot(state,[]),time)
      for(const side of ['ally','foe'])keys.add(display.battle[side].art)
      writeFileSync(path.join(out,name+'-'+stage+'.json'),JSON.stringify(display))
    }
    save('intro',game)
    const turn=applyAction(game.battle,{type:'guard',mega:stone},dex,game.box,undefined,game.keyStone)
    const next={...game,battle:turn.state}
    feed.publish(next,game,false,turn.events)
    save('turn',next)
  }
  for(const key of keys){
    const rows=key===wildView.wild.art?[0,4]:key===locked.lead.art?[0,3]:[0]
    for(const motion of rows){
      const row=await packedSprite(key,motion)
      writeFileSync(path.join(out,key+'-'+motion+'.bin'),row)
    }
  }
}else if(process.argv[2]==='export-megas'){
  for(const {name} of megaDuels){
    const frames=mkdtempSync(path.join(out,name+'-frames-'))
    const count=Number(readFileSync(path.join(out,name+'-frames.txt'),'utf8'))
    for(let i=0;i<count;i++){
      writeFileSync(path.join(frames,i+'.png'),screenshot(readFileSync(path.join(out,name+'-frame-'+i+'.rgb'))))
    }
    writeFileSync(path.join(desk,'screenshots','preview-mega-'+name+'.png'),screenshot(readFileSync(path.join(out,name+'.rgb'))))
    execFileSync(python,[path.join(desk,'tools','make_gif.py'),frames,path.join(desk,'media','mega-'+name+'.gif'),
      '--scale','0.5','--dt-ms','100'],{stdio:'inherit'})
  }
}else if(process.argv[2]==='export-hall'){
  const shots=path.join(desk,'..','docs','media','preview','hall-discovery')
  mkdirSync(shots,{recursive:true})
  for(const name of ['hall-header','friend-ally-mega-flash','friend-foe-mega-flash'])
    writeFileSync(path.join(shots,'desk-'+name+'.png'),screenshot(readFileSync(path.join(out,name+'.rgb'))))
}else if(process.argv[2]==='export-friend'){
  const shots=path.join(desk,'..','.orca','desk-shots')
  mkdirSync(shots,{recursive:true})
  for(const stage of ['intro','timeout','warning','replace','won']){
    const name='friend-'+stage
    writeFileSync(path.join(shots,name+'.png'),screenshot(readFileSync(path.join(out,name+'.rgb'))))
  }
}else if(process.argv[2]==='export-forms'){
  const shots=path.join(desk,'..','.orca','battle-forms-evidence')
  mkdirSync(shots,{recursive:true})
  for (const name of ['desk-blade','desk-disguise'])
    writeFileSync(path.join(shots,name+'.png'),screenshot(readFileSync(path.join(out,name+'.rgb'))))
}else if(process.argv[2]==='export-anonymous'){
  for(const name of ['anonymous-alert','anonymous-alert-mid','anonymous-alert-high','anonymous-won','anonymous-intro','anonymous-hostage','encrypted-buddy','anonymous-decrypted']){
    writeFileSync(path.join(desk,'screenshots','preview-'+name+'.png'),screenshot(readFileSync(path.join(out,name+'.rgb'))))
  }
}else if(process.argv[2]==='export'){
  const frames=mkdtempSync(path.join(out,'frames-'))
  const intro=mkdtempSync(path.join(out,'intro-'))
  const introCount=Number(readFileSync(path.join(out,'intro-frames.txt'),'utf8'))
  const count=Number(readFileSync(path.join(out,'frames.txt'),'utf8'))
  for(let i=1;i<=count;i++){
    const png=screenshot(readFileSync(path.join(out,'frame-'+i+'.rgb')))
    writeFileSync(path.join(frames,i+'.png'),png)
    if(i<=introCount)writeFileSync(path.join(intro,i+'.png'),png)
  }
  for(const stage of ['intro','attack','super','ultimate','faint','won','lost','trainer-win']){
    writeFileSync(path.join(desk,'screenshots','preview-battle-'+stage+'.png'),screenshot(readFileSync(path.join(out,stage+'.rgb'))))
  }
  writeFileSync(path.join(desk,'screenshots','preview-auto-catch.png'),screenshot(readFileSync(path.join(out,'auto-catch.rgb'))))
  for(const stage of ['settings','settings-low','settings-life','settings-about']){
    const png=screenshot(readFileSync(path.join(out,stage+'.rgb')))
    const name=stage==='settings-about'?'settings-info':stage
    writeFileSync(path.join(desk,'screenshots',name+'.png'),png)
  }
  execFileSync(python,[path.join(desk,'tools','make_gif.py'),intro,path.join(desk,'media','battle-intro.gif'),
    '--scale','0.5','--dt-ms','100'],{stdio:'inherit'})
  execFileSync(python,[path.join(desk,'tools','make_gif.py'),frames,path.join(desk,'media','battle-turn.gif'),
    '--scale','0.5','--dt-ms','100'],{stdio:'inherit'})
}else throw Error('Use prepare, export, export-megas, export-forms, export-friend, export-hall or export-anonymous')
