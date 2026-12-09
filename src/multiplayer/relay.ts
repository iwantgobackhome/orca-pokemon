import { tokenClaims } from './token.ts'
import type { createMultiplayer } from './index.ts'
import { relayBaseUrl } from './config.ts'
import type { HallCandidate, HallResult } from '../engine/battle/hall.ts'
import { MultiplayerError, badResponse } from './rest.ts'
import { maxBytes, protocol, type Hello, type LobbyCommand, type Records, type RelayMessage, type RoomCommand, type TradeState } from './protocol.ts'

type Client = ReturnType<typeof createMultiplayer>
export type TransportOptions = { baseUrl?: string; socket?: (url: string) => WebSocket; fetch?: typeof fetch }
export type RelayListener = (roomId: string | null, message: RelayMessage, signal: AbortSignal) => void
const grace = 60_000
const disconnected = () => new MultiplayerError('RELAY_OFFLINE', '멀티플레이 연결을 확인해 주세요.')

export function connectRelay(client: Client, listener: RelayListener, options: TransportOptions = {}, changed?: () => void) {
  const base = new URL(options.baseUrl ?? relayBaseUrl)
  if (!['http:', 'https:'].includes(base.protocol)) throw disconnected()
  const uid = client.provider.uid()
  if (!uid) throw disconnected()
  const session = client.startMultiplayerSession()
  const lifetime = new AbortController()
  const signal = AbortSignal.any([session.signal, lifetime.signal])
  const channels = new Map<string | null, Channel>()
  let epoch: number | undefined
  type Channel = { ws?: WebSocket; hello?: () => Promise<void>; ready: boolean; attempts: number; until: number;
    timer?: ReturnType<typeof setTimeout>; refresh?: ReturnType<typeof setTimeout> }

  function drop(room: string | null) {
    const channel = channels.get(room)
    if (!channel) return
    channels.delete(room)
    clearTimeout(channel.timer)
    clearTimeout(channel.refresh)
    channel.ws?.close()
  }
  signal.addEventListener('abort', () => { for (const room of channels.keys()) drop(room) }, { once: true })
  const replaced = () => session.handleServerMessage({ type: 'session.replaced' })

  function open(room: string | null, ch: Channel) {
    if (signal.aborted || channels.get(room) !== ch) return
    if (ch.until && Date.now() >= ch.until) {
      drop(room)
      listener(room, { type: 'error', code: 'reconnect_expired', message: '재접속 시간이 지났습니다.' }, signal)
      return
    }
    const url = new URL(room === null ? '/lobby/' + encodeURIComponent(uid!) : '/room/' + encodeURIComponent(room), base)
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
    const retry = () => {
      if (channels.get(room) !== ch || signal.aborted) return
      clearTimeout(ch.timer)
      clearTimeout(ch.refresh)
      ch.ready = false
      ch.ws = undefined
      if (room !== null && !ch.until) ch.until = Date.now() + grace
      changed?.()
      const delay = Math.min(500 * 2 ** Math.min(ch.attempts++, 4), 5000, ch.until ? ch.until - Date.now() : Infinity)
      ch.timer = setTimeout(() => open(room, ch), delay)
    }
    let ws: WebSocket
    try { ws = (options.socket ?? (url => new WebSocket(url)))(url.href) }
    catch { retry(); return }
    ch.ws = ws
    const current = () => !signal.aborted && channels.get(room) === ch && ch.ws === ws
    let authenticating = false
    async function hello() {
      if (authenticating || !current()) return
      authenticating = true
      clearTimeout(ch.refresh)
      try {
        const auth: Hello = await session.hello(protocol)
        if (!current() || ws.readyState !== 1) return
        if (epoch !== undefined) auth.sessionEpoch = epoch
        ws.send(JSON.stringify(auth))
        // getSession rotates tokens inside their last minute. Schedule against the actual
        // Firebase expiry so a Room opened late in the hour also reauthenticates in time.
        const expires = tokenClaims(auth.token)?.exp
        const interval = typeof expires === 'number' ? expires * 1000 - Date.now() - 30_000 : 3_570_000
        ch.refresh = setTimeout(() => void hello(), Math.max(1000, Math.min(interval, 3_570_000)))
      } catch { if (current()) ws.close() }
      finally { authenticating = false }
    }
    ch.hello = hello
    ws.onopen = () => void hello()
    ws.onmessage = event => {
      if (!current()) return
      let msg: RelayMessage
      try {
        if (typeof event.data !== 'string' || Buffer.byteLength(event.data) > maxBytes) badResponse()
        msg = JSON.parse(event.data)
        if (!msg || typeof msg.type !== 'string') badResponse()
      } catch { ws.close(); return }
      if (msg.type === 'session.replaced' || (room === null && msg.type === 'error' && msg.code === 'session_replaced')) {
        listener(room, { type: 'session.replaced' }, signal)
        replaced()
        return
      }
      if (msg.type === 'error') {
        listener(room, msg, signal)
        if (['protocol_mismatch', 'unauthorized', 'trainer_profile_unavailable', 'invalid_trainer_name', 'session_replaced'].includes(msg.code)) drop(room)
        return
      }
      if (room === null && msg.type === 'session.ready') epoch = msg.sessionEpoch
      if (room !== null || msg.type === 'session.ready') {
        ch.ready = true
        ch.attempts = 0
        ch.until = 0
      }
      listener(room, msg, signal)
    }
    ws.onerror = () => { if (current()) ws.close() }
    ws.onclose = event => {
      if (!current()) return
      if (event.code === 4001 && room === null) {
        // Another socket on this installation can reconnect without taking the game to a new PC.
        if (event.reason !== 'Session reconnected') listener(null, { type: 'session.replaced' }, signal)
        replaced()
      } else retry()
    }
    // A stalled handshake must not use up the entire reconnect window.
    ch.timer = setTimeout(() => { if (current() && !ch.ready) ws.close() }, ch.until ? Math.min(8000, Math.max(0, ch.until - Date.now())) : 8000)
  }
  function join(room: string | null) {
    signal.throwIfAborted()
    if (room !== null && epoch === undefined) throw disconnected()
    if (!channels.has(room)) {
      const ch: Channel = { ready: false, attempts: 0, until: 0 }
      channels.set(room, ch)
      open(room, ch)
    }
  }
  function send(room: string | null, message: LobbyCommand | RoomCommand) {
    signal.throwIfAborted()
    const channel = channels.get(room)
    if (!channel?.ready || channel.ws?.readyState !== 1) throw disconnected()
    channel.ws.send(JSON.stringify(message))
  }
  async function http<T>(path: string, payload?: object): Promise<T> {
    const [token, deviceId] = await Promise.all([client.provider.idToken(), client.deviceId()])
    signal.throwIfAborted()
    const res = await (options.fetch ?? fetch)(new URL(path, base).href, {
      method: payload ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: { Authorization: 'Bearer ' + token, 'X-Device-Id': deviceId, 'Content-Type': 'application/json' },
      ...(payload && { body: JSON.stringify(payload) }),
    })
    const body = await res.json()
    signal.throwIfAborted()
    if (!res.ok) throw new MultiplayerError(typeof body?.code === 'string' ? body.code : 'RELAY_ERROR', '중계 서버 요청을 확인해 주세요.')
    return body as T
  }
  join(null)
  return {
    signal, close: () => lifetime.abort(), joinRoom: (id: string) => join(id), leaveRoom: (id: string) => drop(id),
    get online() { return !!channels.get(null)?.ready },
    reconnectUntil: (room: string) => channels.get(room)?.until || null,
    refreshLobby: async () => { const ch = channels.get(null); if (ch?.ready) await ch.hello?.() },
    lobby: (message: LobbyCommand) => send(null, message),
    room: (id: string, message: RoomCommand) => send(id, message),
    records: (friend: string) => http<Records>('/records/' + encodeURIComponent(friend)),
    hallRegister: ({party,clears,keyStone}: HallCandidate) => http<{version:number}>('/hall/register',{party,clears,keyStone}),
    hallChallenge: (payload:object) => http<{ticket:string}>('/hall/challenge',payload),
    hallResult: ({owner,version,attempt,won,ticket}: HallResult) => http<{prizeAttempt:string|null}>('/hall/result',{owner,version,attempt,won,ticket}),
    async pending(claim = false) {
      const { trades } = await http<{ trades: TradeState[] }>(claim ? '/trades/claim' : '/trades/pending', claim ? {confirm:true} : undefined)
      if (!Array.isArray(trades)) badResponse()
      for (const trade of trades) {
        if (trade.type !== 'trade.state' || trade.status !== 'committed' || typeof trade.roomId !== 'string') badResponse()
        // Joining rechecks device ownership and returns the current ledger, including the applied flag.
        join(trade.roomId)
      }
      return trades
    },
  }
}
