import { hallDay, hallStrength, hallUid, validHallParty } from '../../src/engine/battle/hall'
import { validLines, validLook } from '../../src/multiplayer/look'
import { defenseRecord } from './hall'
import type { HallRow, HallStore, HallWrite } from './hall-store'

const poolSize = 64
const maxAge = 90 * 86400000
function shuffleKey(text: string) {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0),16777619)
  hash ^= hash >>> 16
  return Math.imul(hash,0x85ebca6b) >>> 0
}

export function dailyPicks(rows: HallRow[], time: number) {
  const day = hallDay(time)
  const candidates = rows.flatMap(({uid,data})=>{
    if (data.receiptsVersion!==1 || !hallUid(uid) || !Number.isSafeInteger(data.registeredAt) || Number(data.registeredAt) < time-maxAge ||
        Number(data.registeredAt)>time || typeof data.snapshot!=='string') return []
    let p
    try { p = JSON.parse(data.snapshot) } catch { return [] }
    if (p?.uid!==uid || !validHallParty(p.party) || typeof p.keyStone!=='boolean' ||
        typeof p.name!=='string' || !p.name.trim() || !validLook(p.look) || !validLines(p.lines) ||
        ![data.version,data.clears,data.wins,data.losses].every(n=>typeof n==='number' && Number.isSafeInteger(n) && n>=0)) return []
    return [{uid,data,strength:hallStrength(p.party,p.keyStone),key:shuffleKey(day+'/'+uid)}]
  }).sort((a,b)=>a.strength-b.strength || a.uid.localeCompare(b.uid))
  const bands = [0,1,2].map(b=>candidates.slice(Math.ceil(b*candidates.length/3),Math.ceil((b+1)*candidates.length/3))
    .sort((a,b)=>a.key-b.key || a.uid.localeCompare(b.uid)))
  const picks = []
  const start = shuffleKey(day)%3
  for (let round=0; picks.length<Math.min(5,candidates.length); round++) {
    for (let i=0;i<3 && picks.length<5;i++) {
      const entry = bands[(start+i)%3][round]
      if (entry) picks.push({uid:entry.uid,data:entry.data})
    }
  }
  return picks
}

export async function publishHallDaily(db: HallStore, time: number) {
  const path='hallMeta/today', day=hallDay(time)
  for (let retry=0; retry<5; retry++) {
    const old=await db.get(path)
    if (String(old?.data.day ?? '')>=day) return
    const [recent,legacy]=await Promise.all([db.entries('recent',poolSize),old?.data.migrated ? [] :
      db.entries('uid',poolSize,String(old?.data.cursor ?? ''))])
    const writes: HallWrite[]=[]
    for (const row of legacy) {
      if (row.data.defenses!==undefined && row.data.rankScore!==undefined) continue
      const wins=Number(row.data.wins), losses=Number(row.data.losses)
      if (![wins,losses].every(n=>Number.isSafeInteger(n) && n>=0)) continue
      writes.push({path:'hallOfFame/'+row.uid,revision:row.revision,data:{...row.data,...defenseRecord(wins,losses)}})
    }
    writes.push({path,revision:old?.revision,data:{day,entries:JSON.stringify(dailyPicks(recent,time)),
      migrated:legacy.length<poolSize,cursor:legacy.at(-1)?.uid ?? ''}})
    if (await db.commit(writes)) return
  }
  throw new Error('Hall daily publication conflicted with concurrent writes')
}
