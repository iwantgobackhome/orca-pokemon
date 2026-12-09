import { timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { Ownership, rights } from './ownership'
import { book, boundedJson, challengeTicket, issueBirth, mac } from './receipts'
import { object } from './protocol'
import { issueBatchLimit } from '../../src/engine/receipt-types'
import { activeSaveDevice, firebase, type Verify } from './firebase'
import { Lobby } from './lobby'
import { Room } from './room'
import { protocol, RelayError, requireValue, roomId, uid } from './protocol'
import { failure, stub, type Env } from './socket'
import { firestoreHall } from './hall-store'
import { writeHall } from './hall'
import { publishHallDaily } from './hall-daily'
export { Lobby, Room, Ownership }

export function createWorker(verify: Verify = firebase.verify,
    hall = { profile: firebase.directory.profile, store: firestoreHall }, checkDevice=activeSaveDevice): ExportedHandler<Env> {
  return { async scheduled(event,env) {
    const db=await hall.store(env.FIREBASE_PROJECT_ID,env.HALL_SERVICE_ACCOUNT)
    await publishHallDaily(db,event.scheduledTime)
  }, async fetch(request, env) {
    try {
      const { pathname } = new URL(request.url)
      if (request.method === 'GET' && pathname === '/health') return Response.json({ ok: true, protocol })
      const route = /^\/(lobby|room|records)\/([^/]+)$/.exec(pathname)
      const id = route && decodeURIComponent(route[2])
      if (route && route[1] !== 'records' && request.method === 'GET') {
        requireValue(route[1] === 'room' ? roomId(id) : uid(id), 'invalid_id')
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 })
        return stub(route[1] === 'room' ? env.ROOM : env.LOBBY, id!).fetch(request)
      }
      if (request.method==='POST' && /^\/_migration\/(begin|page|seal)$/.test(pathname)) {
        const admin=env.MIGRATION_KEY, token=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
        requireValue(admin && /^[0-9a-f]{64}$/.test(admin) && token && /^[0-9a-f]{64}$/.test(token) &&
          timingSafeEqual(Buffer.from(admin,'hex'),Buffer.from(token,'hex')),'unauthorized')
        return Response.json(await rights(env,pathname.split('/')[2],await boundedJson(request,65536)))
      }
      let path: string
      if (request.method==='POST' && /^\/receipts\/(seeds|issue|eggs|legacy)$/.test(pathname)) path=pathname
      else if (request.method === 'POST' && ['/hall/register','/hall/result','/hall/challenge'].includes(pathname)) path = pathname.slice(6)
      else if (request.method === 'GET' && pathname === '/trades/pending') path = 'pending'
      else if (request.method === 'POST' && pathname === '/trades/claim') path = 'claim'
      else if (request.method === 'GET' && route?.[1] === 'records' && uid(id)) path = 'records'
      else return new Response(null, { status: 404 })
      const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '')
      requireValue(bearer, 'unauthorized')
      const who = await verify(bearer[1], env.FIREBASE_PROJECT_ID)
      if (path.startsWith('/receipts/') || ['register','challenge','result'].includes(path)) {
        const device=request.headers.get('X-Device-Id')
        requireValue(uid(device),'invalid_device')
        await checkDevice(env.FIREBASE_PROJECT_ID,who.uid,bearer[1],device)
      }
      if (path.startsWith('/receipts/')) {
        const body=await boundedJson(request)
        requireValue(object(body),'invalid_message')
        const now=Date.now(), owner=who.uid
        let reply:unknown
        if (path==='/receipts/seeds') reply=book(env,owner,now)
        else if (path==='/receipts/eggs') reply=await rights(env,'eggs',{owner})
        else if (path==='/receipts/legacy') reply=await rights(env,'legacy',{owner,after:body.after ?? ''})
        else {
          requireValue(Array.isArray(body.entries) && body.entries.length>=1 && body.entries.length<=issueBatchLimit,'invalid_batch')
          const cache=new Map()
          const results = []
          for (const entry of body.entries) {
            try { results.push({receipt:await issueBirth(env,owner,entry,now,cache)}) } catch(e) {
              if (!(e instanceof RelayError) || e.code==='receipts_unconfigured') throw e
              results.push({error:e.code})
            }
          }
          reply = {results}
        }
        return Response.json(reply,{headers:{'Cache-Control':'no-store'}})
      }
      if (path === 'register' || path === 'result' || path==='challenge') {
        const body=await boundedJson(request)
        requireValue(object(body),'invalid_hall')
        if (path==='register' || path==='challenge') {
          requireValue(Array.isArray(body.party) && body.party.length>=3 && body.party.length<=(path==='challenge'?3:6),'invalid_team')
          await rights(env,'gate',{owner:who.uid,members:body.party})
          if (path==='challenge') {
            requireValue(typeof body.owner==='string' && roomId(body.attempt),'invalid_hall')
            const db=await hall.store(env.FIREBASE_PROJECT_ID,env.HALL_SERVICE_ACCOUNT)
            const entry=await db.get('hallOfFame/'+body.owner)
            requireValue(entry?.data.receiptsVersion===1 && entry.data.version===body.version,'outdated_entry')
            const lineup=mac(env,'lineup',body.party)
            return Response.json({ticket:lineup+'.'+challengeTicket(env,who.uid,body,lineup)},{headers:{'Cache-Control':'no-store'}})
          }
          body.party=body.party.map(({receipt,capMask,...publicMember})=>publicMember)
        } else {
          requireValue(typeof body.ticket==='string' && /^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(body.ticket),'receipt_required')
          const [lineup,tag]=body.ticket.split('.')
          requireValue(timingSafeEqual(Buffer.from(tag,'hex'),Buffer.from(challengeTicket(env,who.uid,body,lineup),'hex')),'invalid_receipt')
          delete body.ticket
        }
        const profile = await hall.profile(env.FIREBASE_PROJECT_ID,who.uid,bearer[1],path === 'register')
        const db = await hall.store(env.FIREBASE_PROJECT_ID,env.HALL_SERVICE_ACCOUNT)
        return Response.json(await writeHall(db,path,profile,body),{headers:{'Cache-Control':'no-store'}})
      }
      const deviceId = request.headers.get('X-Device-Id')
      if (path !== 'records') requireValue(uid(deviceId), 'invalid_device')
      let confirm = false
      if (path === 'claim') {
        const body = await request.json<{ confirm?: boolean }>().catch(() => null)
        confirm = body?.confirm === true
      }
      const reply = await stub(env.LOBBY, who.uid).fetch('https://internal/' + path, {
        method: 'POST', body: JSON.stringify({ deviceId, friend: id, confirm }) })
      return new Response(reply.body, { status: reply.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
    } catch (e) {
      return Response.json(failure(e), { status: e instanceof RelayError && e.code === 'unauthorized' ? 401 : 400 })
    }
  } }
}
export default createWorker()
