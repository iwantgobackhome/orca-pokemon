import { firebase, type Verify } from './firebase'
import { Lobby } from './lobby'
import { Room } from './room'
import { protocol, RelayError, requireValue, roomId, uid } from './protocol'
import { failure, stub, type Env } from './socket'
export { Lobby, Room }

export function createWorker(verify: Verify = firebase.verify): ExportedHandler<Env> {
  return { async fetch(request, env) {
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
      if (request.method === 'GET' && pathname === '/trades/pending') path = 'pending'
      else if (request.method === 'POST' && pathname === '/trades/claim') path = 'claim'
      else if (request.method === 'GET' && route?.[1] === 'records' && uid(id)) path = 'records'
      else return new Response(null, { status: 404 })
      const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '')
      requireValue(bearer, 'unauthorized')
      const who = await verify(bearer[1], env.FIREBASE_PROJECT_ID)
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
