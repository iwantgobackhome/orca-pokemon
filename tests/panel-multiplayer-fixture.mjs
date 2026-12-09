import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startBattle, toBattleView, applyTurn } from '../src/engine/battle/combat.ts'
import { teamMember, tradeOffer } from '../src/multiplayer/trades.ts'
import { tradeEvolution } from '../src/engine/evolution.ts'
import { titleTier } from '../src/engine/achievements.ts'

const uid='me', peer='trainer-sol', roomId='preview-room'
const lines={greeting:'오늘은 내가 먼저 던질게!',victory:'다음에도 같이 겨루자!',defeat:'멋진 한 수였어!'}
function trainer(uid,name,friendCode,job,variant) {
  return {uid,name,friendCode,look:{job,variant},lines:{...lines},createdAt:'2026-11-01T09:00:00Z',showcase:[]}
}
const profiles=new Map([
  {...trainer(peer,'솔바람','GHJK-LMNP','backend',2),title:'그린 빌더',
    stats:{badges:6,championWins:3,legendsDefeated:2,dexCaught:247,shinyCaught:8,anonymousWins:12,achievementsEarned:14},
    party:[{speciesId:6,level:72,shiny:true,buddy:true,megaCapable:true},{speciesId:774,level:54,form:'코어의 모습'},
      {speciesId:25,level:50},{speciesId:130,level:47},{speciesId:282,level:45},{speciesId:143,level:42}]},
  {...trainer('trainer-rin','여울','PQRS-TUVW','ios',1),title:'옛 칭호'},
  {...trainer('trainer-bom','봄꽃','YZAB-CDEF','android',0),title:'관동 박사'},
  trainer('trainer-gaeul','가을빛','ABCD-EFGH','pm',1),
].map(profile=>[profile.uid,{...profile,titleTier:titleTier(profile.title)}]))
const friendRow=id=>{
  const {name,look,title,titleTier,stats,party}=profiles.get(id)
  return {uid:id,name,look,title,titleTier,stats,party,since:'2026-11-05T12:00:00Z'}
}
const opponent={id:peer,name:profiles.get(peer).name,trainerTitle:profiles.get(peer).title,titleTier:profiles.get(peer).titleTier,className:'백엔드 개발자',mode:'friend',look:{job:'backend',variant:2},lines,title:'친구 배틀',theme:''}
const roomPair=(ally,foe)=>({ally,foe})
const grace=()=>roomPair(null,null)
export function multiplayerFixture(model,catalog,params) {
  const {scene,state}=model
  if (scene.startsWith('mp-')) for (const p of Object.values(state.box)) p.receipt=Buffer.from(p.uid).toString('base64url')+'.'+'f'.repeat(64)
  if (state.hall?.candidate && scene.startsWith('mp-')) state.hall.candidate.proofs=state.hall.candidate.party.map((_,i)=>{const p=state.box[state.party[i]] ?? state.box[state.buddy];return {uid:p.uid,caughtAt:p.caughtAt,receipt:p.receipt}})
  const now=()=>Date.now()+model.clockOffset
  const account={uid:scene==='mp-account' ? null : uid,verified:!['mp-account','mp-verify'].includes(scene),online:true,replaced:false,error:null,levelRule:'fifty'}
  let profile=trainer(uid,'단풍','K7QM-2XPA','frontend',1)
  let friends=[friendRow(peer),friendRow('trainer-rin')]
  const sender=profiles.get('trainer-bom')
  let incoming=[{from:sender.uid,to:uid,status:'pending',createdAt:'2026-11-30T08:00:00Z',name:sender.name,look:sender.look,title:sender.title,titleTier:sender.titleTier}]
  let requestSent=false
  let invites=[], battle=null, trade=null, match=null, claimed=false
  const outgoing=Object.values(state.box).find(p=>p.uid!==state.buddy && !p.encrypted)
  const eligible=(scene==='mp-mega' ? state.party : Object.keys(state.box)).filter(id=>!state.box[id].encrypted).slice(0,3)
  const since=now()-40000
  const species=scene==='mp-hall-arena' || scene==='mp-hall-list' ? [6,131,25,448,149,94] : [6,131,25]
  const hallParty=species.map((speciesId,i)=>({speciesId,level:72-i*3,friendship:122,ivs:[25,31,26,30,24,30],
    ...(i===0 && {megaStones:['x'],shiny:true})}))
  const entry={...profiles.get(peer),receiptsVersion:1,party:hallParty,keyStone:true,version:2,registeredAt:since,wins:3,losses:1,clears:2}
  let notices=scene==='mp-hall-notice' ? [{name:'여울',defended:true,seq:3},{name:'봄꽃',defended:false,seq:4}] : []
  const entries=scene==='mp-hall-empty' ? [] : [entry,{...entry,uid:'trainer-bom',name:'봄꽃',look:{job:'android',variant:0},title:'관동 박사',wins:1,losses:2}]
  if (scene==='mp-hall-discovery' || scene==='mp-hall-arena') {
    entries[1]={...entries[1],wins:12,losses:3}
    for (const [i,name] of ['하늘','가람','노을','가을','은솔','여름','푸름','겨울','파도'].entries())
      entries.push({...entry,uid:'hall-'+i,name,wins:10,losses:4+i,registeredAt:since-i-1})
  }
  if (scene==='mp-hall-arena') entries.push({...entry,...profile,wins:4,losses:3})
  const presentation=e=>({...e,party:e.party.map(p=>({...p,name:catalog[p.speciesId-1].name}))})
  const offer={...teamMember(state,state.buddy),speciesId:params.has('noEvolution') ? 147 : 366,exp:0,level:17,
    ivs:[31,30,29,24,22,19],shiny:params.has('shiny'),ball:params.get('receiveBall') ?? 'greatBall',caughtAt:since}
  function invite(kind,incoming=true) {
    return {type:'invite',kind,roomId,from:incoming ? peer : uid,to:incoming ? uid : peer,fromName:incoming ? opponent.name : profile.name,
      status:'invited',rules:{levelRule:account.levelRule},deadline:now()+60_000}
  }
  function team() {
    battle={type:'team.state',submitted:false,reconnectDeadline:grace(),deadline:now()+60_000,opponent,levelRule:account.levelRule}
  }
  let megas=[]
  function frame(type,events,more={}) {
    const view=toBattleView(match,catalog)
    const log=[...(battle?.log ?? []),...events.flatMap(e=>e.kind==='timeout' ? [(e.side==='ally' ? '나' : '상대')+' · 시간 초과'] : e.line ? [e.line] : [])]
    battle={type,view,seq:match.seq,phase:'turn',deadline:now()+30_000,matchDeadline:now()+900_000,warnAt:now()+20_000,
      reconnectDeadline:grace(),warning:false,timeouts:roomPair(0,0),auto:false,submitted:false,replacementSlots:[],opponent:{...opponent,party:null},
      active:match.ally.active,members:match.ally.members,events,log,...more}
  }
  function start(uids) {
    assert.equal(new Set(uids).size,3)
    megas=[]
    const mons=uids.map(id=>teamMember(state,id))
    const peerParty=mons.slice().reverse()
    if (scene==='mp-mega') peerParty[0]={...peerParty[0],speciesId:448,level:50,megaStones:['z']}
    match=startBattle({id:roomId,seed:3,levelRule:account.levelRule,ally:mons,opponent:{...opponent,party:peerParty}},catalog)
    match.ally.friendMega={keyStone:!!state.keyStone,stones:mons.map(p=>p.megaStones ?? [])}
    match.foe.friendMega={keyStone:scene==='mp-mega',stones:peerParty.map(p=>p.megaStones ?? [])}
    frame('battle.start',[{kind:'intro'}])
  }
  function turn(move={type:'guard'},peerMove=scene==='mp-mega' && match.seq===0 ? {type:'guard',mega:'z'} : {type:'guard'}) {
    const step=applyTurn(match,roomPair(move,peerMove),catalog,{ally:'standard',foe:'standard'},{externalReplacements:true})
    match=step.state
    for (const e of step.events) if (e.kind==='mega') megas.push({side:e.side,fighter:e.incoming})
    frame('battle.turn',[{kind:'timeout',side:'foe'},...step.events],{deadline:now()+9000,timeouts:roomPair(0,1)})
  }
  function replacement() {
    match.ally.members[0].hp=0
    frame('battle.turn',[],{phase:'replace',replacementSlots:[1,2],deadline:now()+15_000})
  }
  function end(reason,result) {
    const finalTurn=reason==='ko' && battle?.type==='battle.turn' ? battle : undefined
    battle={type:'battle.end',opponent,reason,result,log:battle?.log ?? [],megas,...(finalTurn && {finalTurn})}
  }
  function exchange(own=false) {
    trade={type:'trade.state',roomId,status:own ? 'offered' : 'open',revision:own ? 2 : 1,tradeId:null,deadline:now()+120_000,
      peer:{uid:peer,name:opponent.name},confirmed:roomPair(false,own),applied:false,offers:roomPair(own ? tradeOffer(state,outgoing.uid) : null,offer),
      evolutionOptions:offer.speciesId===366 ? [367,368] : [],evolvesTo:null,received:null}
  }
  async function commit() {
    const tradeId=randomUUID()
    trade={...trade,status:'committed',tradeId,deadline:null,confirmed:roomPair(true,true),received:{...offer,origin:{trainer:opponent.name,tradedAt:now()}},
      evolvesTo:tradeEvolution(offer.speciesId,trade.offers.ally.speciesId,catalog,tradeId)}
    if (!params.has('deferReceipt')) await applyReceipt()
  }
  async function applyReceipt() {
    await model.session.applyTrade(trade,uid,new AbortController().signal)
    trade.applied=true
  }
  if (scene==='mp-invite') invites=[invite('battle')]
  if (scene==='mp-team') team()
  if (scene==='mp-mega') start(eligible)
  if (scene==='mp-trade-invite') invites=[invite('trade')]
  if (['mp-arena','mp-replacement','mp-grace','mp-end'].includes(scene)) {
    start(eligible); turn()
    if (scene==='mp-replacement') replacement()
    if (scene==='mp-grace') battle.reconnectDeadline.foe=now()+60_000
    if (scene==='mp-end') end('disconnect','win')
  }
  if (scene==='mp-trade' || scene==='mp-trade-open') exchange(scene==='mp-trade')
  if (scene==='mp-active') {
    account.replaced=true; account.online=false
    model.sync={status:'displaced',canReclaim:true,progressPaused:true,message:'다른 PC에서 플레이를 이어 가고 있어요.',lastSyncedAt:null}
  }
  if (scene==='mp-verify') {
    profile=null
    model.sync={status:'error',message:'클라우드 저장 권한을 확인할 수 없습니다.',progressPaused:true,canReclaim:true,lastSyncedAt:null}
  }
  if (scene==='mp-offline') {
    account.online=false
    model.sync={status:'offline',offline:true,message:'오프라인으로 진행 중',lastSyncedAt:null}
  }
  return async function run(name,input) {
    switch (name) {
      case 'hall.entry': return scene.startsWith('mp-hall') ? entries.filter(e=>e.uid===input.uid).map(presentation)[0] ?? null : null
      case 'hall.today': return entries.slice(0,3).map((e,i)=>({...presentation(e),similar:scene==='mp-hall-arena' ? i===1 : scene!=='mp-hall-list' && i===0}))
      case 'hall.ranking': {
        const rows=entries.filter(e=>e.wins+e.losses>=5).map(e=>({...presentation(e),rankScore:Math.round(1e6*(e.wins+2)/(e.wins+e.losses+4))}))
          .sort((a,b)=>b.rankScore-a.rankScore || b.wins-a.wins || a.registeredAt-b.registeredAt || a.uid.localeCompare(b.uid))
        const start=input ? rows.findIndex(e=>e.uid===input.uid)+1 : 0
        return rows.slice(start,start+8)
      }
      case 'hall.recent': {
        const rows=entries.slice().sort((a,b)=>b.registeredAt-a.registeredAt || b.uid.localeCompare(a.uid))
        const start=input?.uid ? rows.findIndex(e=>e.uid===input.uid)+1 : 0
        return rows.slice(start,start+(input?.limit ?? 8)).map(presentation)
      }
      case 'hall.notices': return notices
      case 'hall.seen': notices=notices.filter(n=>n.seq>input.seq); return null
      case 'hall.challenge': {
        const target=entries.find(e=>e.uid===input.uid)
        if (!target || input.version!==target.version) throw Error('전당 등록이 바뀌었어요. 목록을 새로고침해 주세요.')
        await model.session.startHall(target,uid,new AbortController().signal,input.uids)
        return null
      }
      case 'hall.register':
        await model.session.multiplayerWrite(uid,new AbortController().signal,g=>{
          assert.equal(g.hall.candidate.clears,input.clears)
          const { candidate,...hall }=g.hall
          entries.push({...profile,receiptsVersion:1,party:candidate.party,keyStone:candidate.keyStone,clears:candidate.clears,
            version:1,wins:0,losses:0,registeredAt:now()})
          return {...g,hall}
        })
        return null
      case 'account.status': return account
      case 'account.signUp': case 'account.signIn':
        assert.ok(input.email.includes('@'))
        if (input.password==='invalid') throw Error('이메일 또는 비밀번호를 확인해 주세요.')
        Object.assign(account,{uid,verified:name==='account.signIn'})
        if (!account.verified) profile=null
        return uid
      case 'account.verify': return null
      case 'account.refresh':
        account.verified=true
        model.sync={status:'synced',message:'동기화 완료',lastSyncedAt:Date.now()}
        return uid
      case 'account.signOut': Object.assign(account,{uid:null,verified:false,online:false}); return null
      case 'profile.get': return input?.uid && input.uid!==uid ? profiles.get(input.uid) ?? null : profile
      case 'profile.create': profile={uid,name:input.name,friendCode:'K7QM-2XPA',look:{job:'ios',variant:0},lines}; return profile
      case 'profile.update':
        assert.ok(Object.values(input.lines).every(v=>Array.from(v).length<=30))
        Object.assign(profile,input); return null
      case 'friends.list': return friends
      case 'friends.incoming': return incoming
      case 'friends.presence': return [peer]
      case 'friends.lookup': assert.equal(input.code,'ABCD-EFGH'); return 'trainer-gaeul'
      case 'friends.request': assert.equal(input.code,'ABCD-EFGH'); requestSent=true; return 'trainer-gaeul'
      case 'friends.accept': case 'friends.decline':
        assert.ok(incoming.some(r=>r.from===input.from))
        incoming=incoming.filter(r=>r.from!==input.from)
        if (name==='friends.accept') friends.push(friendRow(input.from))
        return null
      case 'multiplayer.connect': account.online=true; return null
      case 'records.get':
        if (input.friendUid==='trainer-rin') return {totals:{free:{win:0,lose:0,draw:0},fifty:{win:0,lose:0,draw:0}},recent:[]}
        assert.equal(input.friendUid,peer)
        return {totals:{free:{win:3,lose:2,draw:0},fifty:{win:2,lose:2,draw:1}},
          recent:Array.from({length:10},(_,i)=>({at:now()-i*86400000,room:'r'+i,rule:i%2 ? 'fifty' : 'free',result:['lose','draw','win'][i%3],reason:'time',
            ...(i===0 && battle?.type==='battle.end' && {megas})}))}
      case 'multiplayer.invites': return invites
      case 'multiplayer.rooms': return {battle:battle ? [roomId] : [],trade:trade ? [roomId] : []}
      case 'battle.invite': case 'trade.invite':
        assert.equal(input.to,peer)
        if (input.levelRule) account.levelRule=input.levelRule
        invites=[invite(name.split('.')[0],false)]; return null
      case 'battle.answer': case 'trade.answer':
        assert.ok(invites.some(i=>i.roomId===input.roomId))
        if (input.accept) { if (name==='battle.answer') team(); else exchange() }
        invites=[]; return null
      case 'battle.current': assert.equal(input.roomId,roomId); return battle
      case 'battle.team': assert.equal(input.roomId,roomId); start(input.uids); return null
      case 'battle.move': assert.equal(input.seq,battle.seq); turn(input.move); return null
      case 'battle.auto': battle.auto=input.enabled; return null
      case 'battle.replace': assert.ok(battle.replacementSlots.includes(input.slot)); match.ally.active=input.slot; frame('battle.turn',[]); return null
      case 'battle.forfeit': end('forfeit','lose'); return null
      case 'trade.current': {
        assert.equal(input.roomId,roomId)
        if (!trade?.received) return trade
        const speciesId=trade.evolvesTo ?? trade.received.speciesId
        return {...trade,received:{...trade.received,name:catalog[trade.received.speciesId-1].name},
          resultMember:{speciesId,name:catalog[speciesId-1].name,shiny:trade.received.shiny}}
      }
      case 'trade.offer':
        trade.offers.ally=tradeOffer(model.state,input.uid); trade.revision++; trade.status='offered'
        trade.confirmed=roomPair(false,false); return null
      case 'trade.confirm':
        assert.equal(input.revision,trade.revision); trade.confirmed.ally=true
        if (trade.confirmed.foe) await commit()
        return null
      case 'trade.cancel': trade.status='cancelled'; return null
      case 'trade.pending': return []
      case 'trade.claim': assert.equal(input.confirm,true); claimed=true; exchange(true); await commit(); return [{roomId,tradeId:trade.tradeId}]
      case 'fixture.mp':
        if (input.event==='apply-receipt') await applyReceipt()
        if (input.event==='hall-reregister') {
          entry.version++
          entry.party=entry.party.map(p=>({...p,level:p.level+1}))
        }
        if (input.event==='mega-ko') {
          match.foe.members.forEach((p,i)=>p.hp=i===0 ? 1 : 0)
          match.foe.endured=true
          turn({type:'attack',moveType:'dragon',mega:'x'},{type:'attack',moveType:'fighting',mega:'z'})
          assert.equal(match.phase,'won')
          end('ko','win')
        }
        if (input.event==='friend-confirm') { trade.confirmed.foe=true; if (trade.confirmed.ally) await commit() }
        if (input.event==='accept') { if (invites[0].kind==='battle') team(); else exchange(); invites=[] }
        if (input.event==='replace') replacement()
        if (input.event==='end') end(input.reason,input.result)
        if (input.event==='grace') battle.reconnectDeadline.foe=now()+60_000
        return {claimed,requestSent}
      case 'sync.reclaim': account.replaced=false; account.online=true
        model.sync={status:'conflict',progressPaused:true,message:'이어갈 저장본을 선택해 주세요.',lastSyncedAt:null,
          conflict:{token:'fixture',localAvailable:true,heads:[{id:'remote',label:'최신 진행'}]}}; return model.sync
      default: throw Error('Unknown multiplayer fixture method '+name)
    }
  }
}
