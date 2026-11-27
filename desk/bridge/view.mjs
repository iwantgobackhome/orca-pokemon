const balls = ['ball','greatBall','ultraBall','quickBall','masterBall']
export { balls }
export const spriteKey = (p,role) => p ? 0x8000 | p.speciesId | (p.shiny ? 2048 : 0) | (role<<12) : 0
const priorities = {'waiting-input':0, working:1, failed:2, done:3, idle:4}
const celebrateMs=75_000, departMs=90_000, idleMs=15_000, farewellMs=8_000
export function projection() {
  const seats = new Map()
  let lastActive = -Infinity
  return (s, now=Date.now()) => {
    const active = new Set(s.agents.map(a=>a.id))
    for (const id of seats.keys()) if (!active.has(id)) seats.delete(id)
    const party = s.party.length ? s.party : (s.lead ? [s.lead] : [])
    const busy=s.agents.some(a=>a.state==='working' || a.state==='waiting-input')
    if(busy) lastActive=now
    const finished=s.agents.filter(a=>a.state==='done' || a.state==='failed')
    const lastFinish=finished.reduce((t,a)=>Math.max(t,Math.min(now,a.changedAt)),lastActive)
    const farewellAge=now-lastFinish
    const rows=s.agents.flatMap(a=>{
      const age=Math.max(0,now-a.changedAt)
      if(a.state==='idle') return age<idleMs?[a]:[]
      if(a.state!=='done' && a.state!=='failed') return [a]
      if(age>=departMs) return []
      if(age>=celebrateMs || (!busy && farewellAge>=5000)) return [{...a,state:'idle'}]
      return [a]
    }).sort((a,b)=>priorities[a.state]-priorities[b.state] || b.changedAt-a.changedAt || a.id.localeCompare(b.id)).slice(0,6)
    for (const row of rows) if (!seats.has(row.id)) {
      const used = new Set(seats.values())
      let slot = 0
      while (used.has(slot)) slot++
      seats.set(row.id,slot)
    }
    const workers = rows.sort((a,b)=>seats.get(a.id)-seats.get(b.id)).map(a=>{
      const p = party[seats.get(a.id)%party.length]
      return {id:a.id, art:spriteKey(p,rows.length===1?3:1), name:p?.name ?? '알', kind:a.kind, state:a.state}
    })
    const wild=s.wild && s.wild.expiresAt>now ? {id:s.wild.id,name:s.wild.name,art:spriteKey(s.wild,2),shiny:s.wild.shiny} : null
    return {
      scene:wild?'wild':workers.length && (busy || farewellAge<farewellMs)?'work':'desk',
      weather:s.weather,time:s.timeOfDay,
      lead:s.lead ? {name:s.lead.name,lv:s.lead.level,love:s.lead.affection,art:spriteKey(s.lead,0),shiny:s.lead.shiny}:null,
      line:(s.line||'').replace(/^.*?[“「]/,'').replace(/[”」]$/,''),
      workers:busy || farewellAge<farewellMs?workers:[], restArt:spriteKey(s.lead,3),
      party:party.map((p,i)=>({name:p.name,lv:p.level,love:p.affection,shiny:p.shiny,art:spriteKey(p,6),clockArt:spriteKey(p,i<3?4:5)})),
      tasks:s.research.slice(0,3).map(t=>({name:t.title,n:t.progress,max:t.target})),
      today:{catches:s.today?.catches??0,coins:s.today?.earnedToday??0,cap:s.today?.dailyCap??500,
        hint:s.today?.nextEncounter?.kind==='cooldown'?'풀숲이 쉬는 중 · '+Math.ceil(s.today.nextEncounter.remainingMs/60000)+'분':
          s.today?.nextEncounter?.kind==='tokens'?'다음 발자국까지 '+Math.ceil((s.today.nextEncounter.target-s.today.nextEncounter.current)/1000)+'천 토큰':'작업할 때 풀숲을 살펴봐요.',
        news:s.today?.news?.[0]??''},
      wild, balls:balls.map(b=>s.balls[b]||0),
      research:[s.research.filter(t=>t.progress>=t.target).length,s.research.length]
    }
  }
}
