import { env } from 'cloudflare:test'
import { birthCredential, sign, mac } from '../src/receipts'
import { describe, expect, it } from 'vitest'
import { writeHall } from '../src/hall'
import { dailyPicks, publishHallDaily } from '../src/hall-daily'
import { hallRankScore, hallDay, hallStrength, type HallMember } from '../../src/engine/battle/hall'
import type { HallDocument, HallStore, HallWrite } from '../src/hall-store'
import { appearance } from '../src/trainer'
import { createWorker } from '../src/index'
import { requireValue } from '../src/protocol'
import type { Env } from '../src/socket'

function store() {
  const docs = new Map<string,HallDocument>()
  let revision = 0
  const db: HallStore = {
    async get(path) { return docs.get(path) ?? null },
    async entries(order,limit,after) {
      return [...docs].filter(([p])=>/^hallOfFame\/[^/]+$/.test(p)).map(([p,row])=>({uid:p.split('/')[1],...row}))
        .filter(r=>!after || r.uid>after).sort((a,b)=>order==='recent' ? Number(b.data.registeredAt)-Number(a.data.registeredAt) :
          a.uid.localeCompare(b.uid)).slice(0,limit)
    },
    async commit(writes:HallWrite[]) {
      if (writes.some(w=>docs.get(w.path)?.revision !== w.revision)) return false
      for (const w of writes) docs.set(w.path,{data:w.data,revision:String(++revision)})
      return true
    },
  }
  return db
}
const player = (uid:string) => ({uid,name:uid,championWins:2,...appearance(null,null)})
const alice=player('alice'), bob=player('bob'), chris=player('chris')
const party=[6,3,9].map<HallMember>(speciesId=>({speciesId,level:85,ivs:[31,24,10,8,31,0],friendship:156,
  ...(speciesId===6 && {megaStones:['x','y']})}))
const registration={party,keyStone:true,clears:2}
describe('Hall of Fame relay',()=>{
  it('stores complete three-to-six member rosters and refuses incomplete or oversized snapshots',async()=>{
    const db=store(), six=[...party,...party]
    for (const size of [3,4,5,6]) {
      const roster=six.slice(0,size), actor=player('size'+size)
      await writeHall(db,'register',actor,{...registration,party:roster})
      expect(JSON.parse(String((await db.get('hallOfFame/'+actor.uid))?.data.snapshot)).party).toEqual(roster)
    }
    for (const roster of [party.slice(0,2),[...six,party[0]]])
      await expect(writeHall(db,'register',alice,{...registration,party:roster})).rejects.toThrow('invalid_snapshot')
  })
  it('draws from low, middle and high registered levels when all teams have the same species',async()=>{
    const db=store(), time=Date.UTC(2026,10,30,15)
    const levels=[100,10,50,10,50,100,50,100,10]
    for (const [i,level] of levels.entries()) {
      await writeHall(db,'register',player('p'+i),{...registration,party:party.map(p=>({...p,level}))},time)
    }
    const pool=await db.entries('recent',64)
    for (let day=0;day<7;day++) {
      const firstRound=dailyPicks(pool,time+day*86400000).slice(0,3)
      expect(firstRound.map(p=>levels[Number(p.uid.slice(1))]).sort((a,b)=>a-b)).toEqual([10,50,100])
    }
  })
  it('publishes one stable Korean-day document, mixes strengths and migrates old defenses atomically',async()=>{
    const db=store(), time=Date.UTC(2026,10,30,15)
    for (const [i,speciesId] of [10,13,16,25,37,58,149,248,384].entries()) {
      const p=party.map(member=>({...member,speciesId,megaStones:[]}))
      await writeHall(db,'register',player('p'+i),{...registration,party:p},time-i)
    }
    await writeHall(db,'register',player('old'),registration,time-91*86400000)
    const legacy=(await db.get('hallOfFame/p5'))!
    const {defenses,rankScore,...fields}=legacy.data
    await db.commit([{path:'hallOfFame/p5',revision:legacy.revision,data:{...fields,wins:5,losses:2}},
      {path:'hallOfFame/empty',data:{registeredAt:time,snapshot:'{}'}}])
    const pool=await db.entries('recent',64), picks=dailyPicks(pool,time)
    expect(picks).toEqual(dailyPicks([...pool].reverse(),time))
    expect(picks).toHaveLength(5)
    expect(picks.every(p=>/^p[0-8]$/.test(p.uid))).toBe(true)
    expect(new Set(picks.map(p=>Math.floor(Number(p.uid[1])/3))).size).toBe(3)
    expect(dailyPicks(pool.filter(r=>r.uid==='p0'),time)).toHaveLength(1)
    expect(hallStrength(party,true)).toBeGreaterThan(hallStrength(party,false))
    await Promise.all([publishHallDaily(db,time),publishHallDaily(db,time)])
    const today=await db.get('hallMeta/today')
    expect(today?.data.day).toBe('2026-12-01')
    expect(JSON.parse(String(today?.data.entries)).map((e:{uid:string})=>e.uid)).toEqual(picks.map(e=>e.uid))
    expect((await db.get('hallOfFame/p5'))?.data).toMatchObject({defenses:7,rankScore:hallRankScore(5,2)})
    await publishHallDaily(db,time-86400000)
    expect(await db.get('hallMeta/today')).toEqual(today)
    const worker=createWorker(undefined,{store:async()=>db,profile:async(_project,uid)=>player(uid)})
    await worker.scheduled!({scheduledTime:time+86400000} as ScheduledController,{} as Env,{} as ExecutionContext)
    expect((await db.get('hallMeta/today'))?.data.day).toBe(hallDay(time+86400000))
  })
  it('ranks from the fifth recorded defense and shrinks small samples toward one half',async()=>{
    const db=store()
    await writeHall(db,'register',alice,registration)
    for (let i=0;i<5;i++) {
      await writeHall(db,'result',player('challenger'+i),{owner:'alice',version:1,attempt:crypto.randomUUID(),won:i===4})
      expect((await db.get('hallOfFame/alice'))?.data).toMatchObject({defenses:i+1,rankScore:i===4?666667:-1})
    }
    expect(hallRankScore(40,10)).toBeGreaterThan(hallRankScore(4,1))
  })
  it('serves the verified HTTP registration and result routes using only the authenticated identity',async()=>{
    const db=store()
    const worker=createWorker(async token=>{
      requireValue(token==='alice' || token==='bob','unauthorized')
      return {uid:token,expires:Date.now()+60000}
    },{store:async()=>db, profile:async(_project,uid)=>player(uid)},async()=>{})
    const post=async(action:string,token:string,input:object)=>worker.fetch!(new Request('https://relay.test/hall/'+action,{
      method:'POST',headers:{Authorization:'Bearer '+token,'X-Device-Id':'pc'},body:JSON.stringify(input)}),env,{} as ExecutionContext)
    expect((await post('register','unverified',registration)).status).toBe(401)
    const signedParty=(owner:string)=>party.map((p,i)=>({...p,receipt:sign(env,birthCredential(env,owner,mac(env,'hall-test',owner,i),
      {speciesId:p.speciesId,shiny:false,ivs:p.ivs,level:p.level},0))}))
    expect((await post('register','alice',registration)).status).toBe(400)
    expect(await (await post('register','alice',{...registration,party:signedParty('alice')})).json()).toEqual({version:1})
    const attempt=crypto.randomUUID()
    expect((await post('challenge','bob',{owner:'alice',attempt,version:1,party})).status).toBe(400)
    const {ticket}=await (await post('challenge','bob',{owner:'alice',attempt,version:1,party:signedParty('bob')})).json<{ticket:string}>()
    expect((await post('result','bob',{owner:'alice',attempt,version:1,won:true})).status).toBe(400)
    expect(await (await post('result','bob',{owner:'alice',attempt,version:1,won:true,ticket})).json()).toEqual({prizeAttempt:attempt})
    expect((await db.get('hallOfFame/alice/results/1_bob'))?.data.challenger).toBe('bob')
  })
  it('derives ownership from identity, validates the snapshot, and replaces only for a newer clear',async()=>{
    const db=store()
    for (const invalid of [{...registration,owner:'bob'},{...registration,party:[{...party[0],ivs:[36]},...party.slice(1)]},
      {...registration,party:[{...party[0],megaStones:['z-bogus']},...party.slice(1)]}])
      await expect(writeHall(db,'register',alice,invalid)).rejects.toThrow()
    await expect(Promise.all([writeHall(db,'register',alice,registration),writeHall(db,'register',alice,registration)]))
      .resolves.toEqual([{version:1},{version:1}])
    await expect(writeHall(db,'register',alice,{...registration,clears:3})).rejects.toThrow('invalid_snapshot')
    await expect(writeHall(db,'register',{...alice,championWins:3},{...registration,clears:3})).resolves.toEqual({version:2})
    await expect(writeHall(db,'register',alice,registration)).rejects.toThrow('outdated_entry')
  })
  it('stores Z stones and individual Mega forms and rejects an ordinary Floette with a stone',async()=>{
    const db=store()
    const expandedParty=[
      {...party[0],speciesId:448,megaStones:['z']},
      {...party[1],speciesId:670,form:'영원의꽃',megaStones:['mega']},
      {...party[2],speciesId:978,form:'뻗은모습',megaStones:['mega']},
    ]
    await expect(writeHall(db,'register',alice,{...registration,party:expandedParty})).resolves.toEqual({version:1})
    const saved=await db.get('hallOfFame/alice')
    expect(JSON.parse(String(saved?.data.snapshot)).party).toEqual(expandedParty)
    await expect(writeHall(db,'register',bob,{...registration,party:[
      expandedParty[0],{...expandedParty[1],form:'빨간 꽃'},expandedParty[2],
    ]})).rejects.toThrow('invalid_snapshot')
  })
  it('atomically counts only the first challenge, keeps first-win ownership across retries and accepts queued old-version results',async()=>{
    const db=store(), id=crypto.randomUUID()
    await writeHall(db,'register',alice,registration)
    const result={owner:'alice',version:1,attempt:id,won:false}
    await expect(writeHall(db,'result',alice,result)).rejects.toThrow()
    await expect(writeHall(db,'result',bob,{...result,version:2})).rejects.toThrow()
    await Promise.all([writeHall(db,'result',bob,result),writeHall(db,'result',bob,result)])
    await writeHall(db,'register',{...alice,championWins:4},{...registration,clears:4})
    const firstWin={...result,attempt:crypto.randomUUID(),won:true}
    await expect(writeHall(db,'result',bob,firstWin)).resolves.toEqual({prizeAttempt:firstWin.attempt})
    await expect(writeHall(db,'result',bob,{...firstWin,attempt:crypto.randomUUID()})).resolves.toEqual({prizeAttempt:firstWin.attempt})
    await Promise.all([writeHall(db,'result',chris,firstWin),writeHall(db,'result',bob,{...firstWin,version:2})])
    expect((await db.get('hallOfFame/alice'))?.data).toMatchObject({wins:1,losses:2,version:2})
    expect((await db.get('hallOfFame/alice/results/1_bob'))?.data).toMatchObject({seq:1,defended:true,prizeAttempt:firstWin.attempt})
  })
})
