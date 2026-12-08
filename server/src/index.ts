import { firebase, type Verify } from './firebase'
import { Lobby } from './lobby'
import { Room } from './room'
import { protocol, RelayError, requireValue, roomId, uid } from './protocol'
import { failure, stub, type Env } from './socket'
import { firestoreHall } from './hall-store'
import { writeHall } from './hall'
import { publishHallDaily } from './hall-daily'
export { Lobby, Room }

export function createWorker(verify: Verify = firebase.verify,
    hall = { profile: firebase.directory.profile, store: firestoreHall }): ExportedHandler<Env> {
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
      let path: string
      if (request.method === 'POST' && (pathname === '/hall/register' || pathname === '/hall/result')) path = pathname.slice(6)
      else if (request.method === 'GET' && pathname === '/trades/pending') path = 'pending'
      else if (request.method === 'POST' && pathname === '/trades/claim') path = 'claim'
      else if (request.method === 'GET' && route?.[1] === 'records' && uid(id)) path = 'records'
      else return new Response(null, { status: 404 })
      const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '')
      requireValue(bearer, 'unauthorized')
      const who = await verify(bearer[1], env.FIREBASE_PROJECT_ID)
      if (path === 'register' || path === 'result') {
        requireValue(Number(request.headers.get('Content-Length')) <= 8192, 'message_too_large')
        const body = await request.text()
        requireValue(body.length <= 8192, 'message_too_large')
        const profile = await hall.profile(env.FIREBASE_PROJECT_ID,who.uid,bearer[1],path === 'register')
        const db = await hall.store(env.FIREBASE_PROJECT_ID,env.HALL_SERVICE_ACCOUNT)
        return Response.json(await writeHall(db,path,profile,JSON.parse(body)),{headers:{'Cache-Control':'no-store'}})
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
