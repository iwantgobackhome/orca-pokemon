import { describe, expect, it } from 'vitest'
import { writeHall } from '../src/hall'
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
const party=[6,3,9].map(speciesId=>({speciesId,level:85,ivs:[31,24,10,8,31,0],friendship:156,
  ...(speciesId===6 && {megaStones:['x','y']})}))
const registration={party,keyStone:true,clears:2}
describe('Hall of Fame relay',()=>{
  it('serves the verified HTTP registration and result routes using only the authenticated identity',async()=>{
    const db=store()
    const worker=createWorker(async token=>{
      requireValue(token==='alice' || token==='bob','unauthorized')
      return {uid:token,expires:Date.now()+60000}
    },{store:async()=>db, profile:async(_project,uid)=>player(uid)})
    const post=async(action:string,token:string,input:object)=>worker.fetch!(new Request('https://relay.test/hall/'+action,{
      method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(input)}),{} as Env,{} as ExecutionContext)
    expect((await post('register','unverified',registration)).status).toBe(401)
    expect(await (await post('register','alice',registration)).json()).toEqual({version:1})
    const attempt=crypto.randomUUID()
    expect(await (await post('result','bob',{owner:'alice',attempt,version:1,won:true})).json()).toEqual({prizeAttempt:attempt})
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
