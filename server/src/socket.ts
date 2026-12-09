import { firebase, type Identity } from './firebase'
import { maxBytes, parseFrame, protocol, RelayError, requireValue, uid, type Wire } from './protocol'

export type Env = { LOBBY: DurableObjectNamespace; ROOM: DurableObjectNamespace; OWNERSHIP: DurableObjectNamespace; RECEIPT_KEY: string; RECEIPT_KEY_SCHEDULE?:string; MIGRATION_KEY?: string; TRADE_DRAIN?: string; FIREBASE_PROJECT_ID: string; HALL_SERVICE_ACCOUNT?: string }
export type Session = { deviceId: string; sessionEpoch: number }
export type Attachment = { target: string; uid?: string; expires?: number; protocol?: number; arrivals: number[]; session?: Session; tokenKey?: ArrayBuffer }
export function stub(ns: DurableObjectNamespace, name: string) { return ns.get(ns.idFromName(name)) }
export async function internal<T>(object: DurableObjectStub, path: string, payload: unknown): Promise<T> {
  const response = await object.fetch('https://internal/' + path, { method: 'POST', body: JSON.stringify(payload) })
  const body = await response.json<T & { code?: string }>()
  if (!response.ok) throw new RelayError(body.code ?? 'relay_unavailable')
  return body
}
export function failure(error: unknown): Wire {
  if (error instanceof RelayError) return { type: 'error', code: error.code, message: error.message }
  return { type: 'error', code: 'relay_unavailable', message: 'Relay temporarily unavailable.' }
}
export function emit(ws: WebSocket, message: Wire) {
  const data = JSON.stringify(message)
  if (new TextEncoder().encode(data).length > maxBytes) throw new RelayError('message_too_large')
  try { ws.send(data) } catch { /* A disconnected client receives the persisted snapshot on reconnect. */ }
}
export abstract class SocketObject {
  private queue = new WeakMap<WebSocket, Promise<void>>()
  constructor(protected ctx: DurableObjectState, protected env: Env, protected services = firebase) {}
  protected upgrade(request: Request, target: string) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ target, arrivals: [] } satisfies Attachment)
    return new Response(null, { status: 101, webSocket: client })
  }
  protected session(ws: WebSocket): Attachment { return ws.deserializeAttachment() }
  protected sockets(id?: string) {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === 1 && this.session(ws)?.uid &&
      (id === undefined || this.session(ws).uid === id))
  }
  protected abstract authorize(ws: WebSocket, who: Identity, token: string, deviceId: string, msg: Wire): Promise<Session>
  protected abstract connected(ws: WebSocket, who: Identity): Promise<void>
  protected abstract message(ws: WebSocket, id: string, msg: Wire): Promise<void>
  protected abstract disconnected(id: string): Promise<void>
  private ordered(ws: WebSocket, run: () => Promise<void>) {
    const promise = (this.queue.get(ws) ?? Promise.resolve()).catch(() => {}).then(run)
    this.queue.set(ws, promise)
    return promise
  }
  webSocketMessage(ws: WebSocket, frame: string | ArrayBuffer) {
    let msg: Wire
    try {
      const a = this.session(ws), now = Date.now()
      a.arrivals = a.arrivals.filter(t => now - t < 1000)
      requireValue(a.arrivals.length < 10, 'rate_limit')
      a.arrivals.push(now)
      ws.serializeAttachment(a)
      msg = parseFrame(frame)
    } catch (error) {
      emit(ws, failure(error))
      ws.close(1008, 'Invalid frame')
      return
    }
    return this.ordered(ws, async () => {
      if (ws.readyState !== 1) return
      const a = this.session(ws)
      try {
        if (msg.type === 'hello') {
          if (msg.protocol !== protocol) throw new RelayError('protocol_mismatch', 'Update the plugin to protocol ' + protocol + '.')
          requireValue(typeof msg.token === 'string' && uid(msg.deviceId), 'unauthorized')
          const who = await this.services.verify(msg.token, this.env.FIREBASE_PROJECT_ID)
          requireValue(!a.uid || who.uid === a.uid, 'unauthorized')
          const session = await this.authorize(ws, who, msg.token, msg.deviceId, msg)
          ws.serializeAttachment({ ...this.session(ws), ...who, session, protocol })
          await this.connected(ws, who)
        } else {
          requireValue(a.uid && (a.expires ?? 0) > Date.now(), 'hello_required')
          if (a.protocol !== protocol) throw new RelayError('protocol_mismatch', 'Update the plugin to protocol ' + protocol + '.')
          await this.message(ws, a.uid, msg)
        }
      } catch (error) {
        emit(ws, failure(error))
        if (error instanceof RelayError && error.code === 'protocol_mismatch') ws.close(1008,'Plugin update required')
        else if (msg.type === 'hello' || !a.uid || (a.expires ?? 0) <= Date.now()) ws.close(1008, 'Authentication required')
      }
    })
  }
  webSocketClose(ws: WebSocket, code: number) {
    return this.ordered(ws, async () => {
      const a = this.session(ws)
      try { ws.close(code === 1006 || code === 1005 ? 1000 : code) } catch { /* Already closed. */ }
      if (a?.uid && !this.sockets(a.uid).some(open => open !== ws)) await this.disconnected(a.uid)
    })
  }
  webSocketError(ws: WebSocket) { return this.webSocketClose(ws, 1011) }
}
