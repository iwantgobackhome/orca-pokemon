import { readFileSync } from 'node:fs'
import { trainerFrames } from './trainer-art.mjs'
import formSources from '../../data/battle-form-sources.json' with {type:'json'}
import megas from '../../data/megas.json' with {type:'json'}
const balls = ['ball','greatBall','ultraBall','quickBall','masterBall']
export { balls }
export const spriteKey = (p,role) => p ? 0x8000 | p.speciesId | (p.shiny ? 2048 : 0) | (role<<12) : 0
export const battleAllyRole = 7
const megaSpecies = new Map(megas.map(f=>[f.pokemonId,f.speciesId]))
let regionalArt = {}
try { regionalArt = JSON.parse(readFileSync(new URL('../../data/regional-art.json',import.meta.url),'utf8')) }
catch (error) { if (error.code !== 'ENOENT') throw error }
export const formBaseSpecies = new Map([...megaSpecies, ...Object.entries(regionalArt).map(([id,row])=>[Number(id),row.speciesId])])
const priorities = {'waiting-input':0, working:1, failed:2, done:3, idle:4}
const celebrateMs=75_000, departMs=90_000, idleMs=15_000, farewellMs=8_000
const bounded = (value, min, max) => Math.max(min, Math.min(max, Math.trunc(value) || 0))
function displayLine(value, limit) {
  const letters = Array.from((value ?? '').replace(/\s+/gu, ' ').trim())
  return letters.length > limit ? letters.slice(0,limit-1).join('')+'…' : letters.join('')
}
function lockFields(p) {
  if (!p?.encrypted) return {}
  let seed=2166136261
  for (const c of String(p.uid ?? p.speciesId)) seed=Math.imul(seed^c.codePointAt(0),16777619)
  return {encrypted:true,seed:seed>>>0 || 1}
}
function fighter(p,side) {
  const maxHp = bounded(p.maxHp,1,65535)
  const atlas='pets/battle-forms/'+p.battleForm+(p.shiny?'-shiny':'')+'.webp'
  const mega=!!p.battleForm && megaSpecies.get(p.battleForm)===p.speciesId
  const regional=regionalArt[p.battleForm]
  const face=side==='ally' ? (p.shiny?'shinyBack':'back') : (p.shiny?'shiny':'battle')
  const regionalAtlas=regional?.speciesId===p.speciesId && regional.desk?.[face]
  const artId=mega || regionalAtlas || formSources[p.battleForm]?.outputs[atlas] ? p.battleForm-8500 : p.speciesId
  const role=side==='ally'?battleAllyRole:2
  return {art:spriteKey({...p,speciesId:artId},role), ...((mega || regionalAtlas) && {baseArt:spriteKey(p,role)}), name:displayLine(p.name,40), lv:bounded(p.level,1,100),
    hp:bounded(p.hp,0,maxHp), maxHp,...(p.shiny && {shiny:true}),...(p.hostage && {hostage:true})}
}
function battleEvent(e) {
  const base={kind:displayLine(e.kind,24),line:displayLine(e.line,96)}
  if(e.side!=='ally' && e.side!=='foe')return base
  switch(e.kind){
    case 'attack': case 'ultimate':
      return {...base,side:e.side,moveType:displayLine(e.moveType,12),damage:bounded(e.damage,0,65535),
        effectiveness:Number.isFinite(e.effectiveness)?e.effectiveness:1,critical:!!e.critical}
    case 'form': case 'switch': return e.incoming?{...base,side:e.side,incoming:fighter(e.incoming,e.side),...(e.evolved && {evolved:true})}:base
    case 'guard': return {...base,side:e.side,...(Number.isFinite(e.hp) && {hp:bounded(e.hp,0,65535)})}
    case 'endure': case 'faint': case 'won': case 'lost': return {...base,side:e.side}
    default: return base
  }
}
function battleView(b, now) {
  if (!b?.id || !b.ally || !b.foe) return null
  const poses=trainerFrames(b.trainer)
  const limit=b.selection==='replace'?15:b.selection==='turn'?30:0
  const timed=b.mode==='friend' && (b.phase==='intro' || b.phase==='turn') && limit && Number.isFinite(b.deadline) && b.deadline>0
  return {id:b.id, seq:b.seq, mode:b.mode, phase:b.phase, auto:!!b.auto,
    title:displayLine(b.title,40), opponentName:displayLine(b.opponentName,40),
    ...(b.mode==='anonymous' && b.tier && {tier:b.tier,tierLabel:b.tierLabel}),
    ...(b.mode==='anonymous' && Number.isInteger(b.prize) && {prize:b.prize}),
    opponentClass:displayLine(b.opponentClass,40), ally:fighter(b.ally,'ally'), foe:fighter(b.foe,'foe'),
    allyRemaining:bounded(b.allyRemaining,0,3), foeRemaining:bounded(b.foeRemaining,0,3),
    gauge:bounded(b.gauge,0,100), lastLine:displayLine(b.lastLine,96),
    ...(b.openingForms && {openingForms:b.openingForms}),
    ...(timed && {timer:{limitSeconds:limit,remainingSeconds:bounded(b.deadline-now,0,limit*1000)/1000}}),
    ...(b.mode==='anonymous' && Array.isArray(b.outcome) && {outcome:displayLine(b.outcome.join(' '),96)}),
    ...(poses && {trainer:{...poses,challengeLine:displayLine(b.trainer.challengeLine,96),
      resultLine:displayLine(b.trainer.resultLine,96)}}),
    ...(b.turn?.seq===b.seq && Array.isArray(b.turn?.events) && b.turn.events.length<=(b.mode==='anonymous'?24:16) &&
      {turn:{seq:b.seq,events:b.turn.events.map(battleEvent)}})}
}
function workshopWorkers(seats, rows, party) {
  const visible = new Map(rows.map(row => [row.id,row]))
  for (let i=0; i<seats.length; i++) {
    if (!visible.has(seats[i]?.id)) seats[i]=null
  }
  for (const {id} of rows) {
    if (!seats.some(seat => seat?.id===id)) seats[seats.indexOf(null)]={id}
  }

  // Keep a desk in place even if its party member moves to another slot.
  const occupied = seats.filter(Boolean)
  const key = p => p?.uid ?? spriteKey(p,0) // Older snapshots only identify the artwork.
  const groups = (party.length ? party : [null]).map(member => ({member, key:key(member), seats:[]}))
  const byUse = (a,b) => a.seats.length-b.seats.length
  const unassigned = []
  for (const seat of occupied) {
    const group = groups.filter(g => g.key===key(seat.member)).sort(byUse)[0]
    if (group) group.seats.push(seat)
    else unassigned.push(seat)
  }
  // Newcomers cycle through the least-used members in party order. Reassign a
  // returning worker only if another member is free and its own is shared.
  for (;;) {
    const ranked = groups.toSorted(byUse)
    const least = ranked[0], most = ranked.at(-1)
    if (unassigned.length) least.seats.push(unassigned.shift())
    else if (!least.seats.length && most.seats.length>1) least.seats.push(most.seats.pop())
    else break
  }
  for (const group of groups) for (const seat of group.seats) seat.member=group.member
  return occupied.map(({id,member:p}) => {
    const a=visible.get(id)
    return {...lockFields(p), id, art:spriteKey(p,rows.length===1?3:1), name:p?.name ?? '알', kind:a.kind, state:a.state,
      ...(a.focusable && (a.state==='waiting-input' || a.state==='failed') && {focusable:true})}
  })
}
function experience(p) {
  return !p.encrypted && p.exp !== undefined ? {exp:p.exp,nextLevelExp:p.nextLevelExp} : {}
}
export function projection() {
  const seats = Array(6).fill(null)
  let lastActive = -Infinity
  return (s, now=Date.now()) => {
    const party = s.party.length ? s.party : (s.lead ? [s.lead] : [])
    const busy=s.agents.some(a=>a.state==='working' || a.state==='waiting-input')
    if(busy) lastActive=now
    const finished=s.agents.filter(a=>a.state==='done' || a.state==='failed')
    const lastFinish=finished.reduce((t,a)=>Math.max(t,Math.min(now,a.changedAt)),lastActive)
    const farewellAge=now-lastFinish
    const rows=busy || farewellAge<farewellMs ? s.agents.flatMap(a=>{
      const age=Math.max(0,now-a.changedAt)
      if(a.state==='idle') return age<idleMs?[a]:[]
      if(a.state!=='done' && a.state!=='failed') return [a]
      if(age>=departMs) return []
      if(age>=celebrateMs || (!busy && farewellAge>=5000)) return [{...a,state:'idle'}]
      return [a]
    }).sort((a,b)=>priorities[a.state]-priorities[b.state] || b.changedAt-a.changedAt || a.id.localeCompare(b.id)).slice(0,seats.length) : []
    const workers = workshopWorkers(seats,rows,party)
    const wild=s.wild && s.wild.expiresAt>now ? {id:s.wild.id,name:s.wild.name,art:spriteKey(s.wild,2),shiny:s.wild.shiny,throws:s.wild.throws??0} : null
    const roll=s.lastThrow
    const raid=s.ambush && s.ambush.expiresAt>now ? s.ambush : null
    return {
      scene:wild?'wild':workers.length?'work':'desk',
      weather:s.weather,time:s.timeOfDay,
      ...(s.keyReceipt && {keyReceipt:{id:s.keyReceipt.id,line:displayLine(s.keyReceipt.line,96)}}),
      lead:s.lead ? {...lockFields(s.lead),...experience(s.lead),name:s.lead.name,lv:s.lead.encrypted?0:s.lead.level,love:s.lead.encrypted?0:s.lead.affection,art:spriteKey(s.lead,0),shiny:s.lead.shiny}:null,
      line:(s.line||'').replace(/^.*?[“「]/,'').replace(/[”」]$/,''),
      workers, restArt:spriteKey(s.lead,3),
      party:party.map((p,i)=>({...lockFields(p),...experience(p),name:p.name,lv:p.encrypted?0:p.level,love:p.encrypted?0:p.affection,shiny:p.shiny,art:spriteKey(p,6),clockArt:spriteKey(p,i<3?4:5)})),
      tasks:s.research.slice(0,3).map(t=>({name:t.title,n:t.progress,max:t.target})),
      today:{catches:s.today?.catches??0,coins:s.today?.earnedToday??0,cap:s.today?.dailyCap??1500,
        hint:s.today?.nextEncounter?.kind==='cooldown'?'풀숲이 쉬는 중 · '+Math.ceil(s.today.nextEncounter.remainingMs/60000)+'분':
          s.today?.nextEncounter?.kind==='tokens'?'다음 발자국까지 '+Math.ceil((s.today.nextEncounter.target-s.today.nextEncounter.current)/1000)+'천 토큰':'작업할 때 풀숲을 살펴봐요.',
        news:s.today?.news?.[0]??''},
      wild, battle:battleView(s.battle,now),
      ambush:raid ? {id:raid.id,agent:raid.agent,leftMs:bounded(raid.expiresAt-now,0,600000),
        ...(raid.tier && {tier:raid.tier,tierLabel:raid.tierLabel,prize:raid.prize,tollCap:raid.tollCap}),
        idle:trainerFrames(raid.trainer)?.idle ?? -1} : null,
      coordinates:bounded(s.coordinates,0,5),
      lastThrow:roll && roll.source!=='desk' ? {id:roll.id,wild:roll.encounterId,ball:balls.indexOf(roll.ball),result:roll.result} : null,
      season:s.season ? {season:s.season.season,eventId:s.season.eventId ?? null} : null,
      balls:balls.map(b=>s.balls[b]||0),
      research:[s.research.filter(t=>t.progress>=t.target).length,s.research.length]
    }
  }
}
