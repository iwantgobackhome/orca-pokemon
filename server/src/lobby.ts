import { firebase, type Identity } from './firebase'
import { object, roomId, uid, requireValue, type Wire } from './protocol'
import type { Notice } from './room'
import { emit, failure, internal, SocketObject, stub, type Env, type Session } from './socket'

type Profile = Session & { uid: string; name: string }
type Mark = { friend: string; rule: string; result: string; reason: string; at: number }
export class Lobby extends SocketObject {
  private sql: SqlStorage
  constructor(ctx: DurableObjectState, env: Env, services = firebase) {
    super(ctx, env, services)
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY, uid TEXT, name TEXT, deviceId TEXT, sessionEpoch INTEGER);
      CREATE TABLE IF NOT EXISTS credential(id INTEGER PRIMARY KEY, iv BLOB, ciphertext BLOB);
      CREATE TABLE IF NOT EXISTS friends(uid TEXT PRIMARY KEY, online INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS inbox(room TEXT PRIMARY KEY, msg TEXT, deadline INTEGER);
      CREATE TABLE IF NOT EXISTS rooms(room TEXT PRIMARY KEY, epoch INTEGER);
      CREATE TABLE IF NOT EXISTS revoked(room TEXT, epoch INTEGER, PRIMARY KEY(room,epoch));
      CREATE TABLE IF NOT EXISTS receipts(room TEXT PRIMARY KEY, n INTEGER);
      CREATE TABLE IF NOT EXISTS pending(tradeId TEXT PRIMARY KEY, room TEXT, deviceId TEXT, msg TEXT);
      CREATE TABLE IF NOT EXISTS totals(friend TEXT, rule TEXT, result TEXT, count INTEGER, PRIMARY KEY(friend,rule,result));
      CREATE TABLE IF NOT EXISTS recent(room TEXT PRIMARY KEY, friend TEXT, rule TEXT, result TEXT, reason TEXT, at INTEGER);
      CREATE INDEX IF NOT EXISTS recent_friend ON recent(friend,at DESC)`)
    if (!this.sql.exec('PRAGMA table_info(recent)').toArray().some(c => c.name === 'megas')) {
      this.sql.exec('ALTER TABLE recent ADD COLUMN megas TEXT')
    }
  }
  private profile() {
    return this.sql.exec<Profile>('SELECT uid,name,deviceId,sessionEpoch FROM profile').toArray()[0]
  }
  private active(session: Partial<Session>) {
    const active = this.profile()
    requireValue(active && active.deviceId === session.deviceId &&
      (session.sessionEpoch === undefined || active.sessionEpoch === session.sessionEpoch), 'session_replaced')
    return active
  }
  private broadcast(message: Wire) { for (const ws of this.sockets()) emit(ws, message) }
  private presence() {
    const friends = this.sql.exec<{ uid: string }>('SELECT uid FROM friends WHERE online=1 ORDER BY uid').toArray().map(r => r.uid)
    // Include page metadata so even a large friend list stays within the wire limit.
    const pages: string[][] = [[]]
    let bytes = 0
    for (const id of friends) {
      const size = new TextEncoder().encode(JSON.stringify(id)).length + 1
      if (bytes + size > 15_000) { pages.push([]); bytes = 0 }
      pages.at(-1)!.push(id)
      bytes += size
    }
    pages.forEach((friends, page) => this.broadcast({ type: 'presence', friends, page, pages: pages.length }))
  }
  private async announce(id: string, online: boolean, peers: string[]) {
    // Keep subrequest concurrency bounded for large friend lists.
    for (let i = 0; i < peers.length; i += 8) {
      await Promise.allSettled(peers.slice(i, i + 8).map(async peer => {
        const response = await internal<{ online: boolean }>(stub(this.env.LOBBY, peer), 'presence', { uid: id, online })
        this.sql.exec('UPDATE friends SET online=? WHERE uid=?', Number(response.online), peer)
      }))
    }
  }
  private peers() { return this.sql.exec<{ uid: string }>('SELECT uid FROM friends').toArray().map(r => r.uid) }
  protected async authorize(ws: WebSocket, who: Identity, token: string, deviceId: string, msg: Wire) {
    requireValue(who.uid === this.session(ws).target, 'unauthorized')
    const project = this.env.FIREBASE_PROJECT_ID
    const [friends, { name }] = await Promise.all([this.services.directory.friends(project, who.uid, token),
      this.services.directory.profile(project, who.uid, token)])
    // Attach only the small, connection-scoped key. Full Firebase tokens with custom claims can exceed
    // the hibernation attachment limit. SQLite alone cannot recover the caller's bearer credential.
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) as CryptoKey
    const tokenKey = await crypto.subtle.exportKey('raw', key) as ArrayBuffer
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token))
    const previous = this.profile()
    requireValue(ws.readyState === 1, 'session_replaced')
    if (msg.sessionEpoch !== undefined) this.active({ deviceId, sessionEpoch: msg.sessionEpoch as number })
    const takeover = !!previous && previous.deviceId !== deviceId
    const sessionEpoch = previous ? previous.sessionEpoch + Number(takeover) : 1
    this.ctx.storage.transactionSync(() => {
      if (takeover) this.sql.exec('INSERT OR IGNORE INTO revoked SELECT room, epoch FROM rooms WHERE epoch=?', previous.sessionEpoch)
      this.sql.exec('INSERT OR REPLACE INTO profile VALUES(1,?,?,?,?)', who.uid, name, deviceId, sessionEpoch)
      this.sql.exec('INSERT OR REPLACE INTO credential VALUES(1,?,?)', iv.buffer, ciphertext)
      this.sql.exec('DELETE FROM friends')
      for (const friend of friends) this.sql.exec('INSERT INTO friends(uid) VALUES(?)', friend)
    })
    ws.serializeAttachment({ ...this.session(ws), ...who, session: { deviceId, sessionEpoch }, tokenKey })
    for (const old of this.sockets()) {
      if (old === ws) continue
      if (takeover) emit(old, { type: 'session.replaced', message: '다른 기기에서 멀티플레이에 접속해 이 기기의 연결을 끊었어요.' })
      old.close(4001, takeover ? 'Session replaced' : 'Session reconnected')
    }
    if (takeover) {
      await this.ctx.storage.setAlarm(Date.now() + 1000)
      await this.revoke()
    }
    return { deviceId, sessionEpoch }
  }
  protected async connected(ws: WebSocket, who: Identity) {
    const { deviceId, sessionEpoch } = this.active(this.session(ws).session!)
    emit(ws, { type: 'session.ready', deviceId, sessionEpoch })
    const now = Date.now()
    this.sql.exec('DELETE FROM inbox WHERE deadline<=?', now)
    for (const row of this.sql.exec<{ msg: string }>(
      "SELECT msg FROM inbox LEFT JOIN rooms USING(room) WHERE json_extract(msg,'$.status')='invited' OR rooms.epoch=?", sessionEpoch)) {
      emit(ws, JSON.parse(row.msg))
    }
    await this.announce(who.uid, true, this.peers())
    this.presence()
  }
  protected async disconnected(id: string) {
    this.sql.exec('DELETE FROM credential')
    await this.announce(id, false, this.peers())
  }
  private async token(ws: WebSocket) {
    const raw = this.session(ws).tokenKey
    const sealed = this.sql.exec<{ iv: ArrayBuffer; ciphertext: ArrayBuffer }>('SELECT iv,ciphertext FROM credential').toArray()[0]
    requireValue(raw && sealed, 'reauth_required')
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
    const decoded = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, key, sealed.ciphertext)
    return new TextDecoder().decode(decoded)
  }
  private async revoke() {
    for (const rev of this.sql.exec<{ room: string; epoch: number }>('SELECT room,epoch FROM revoked').toArray()) {
      try {
        await internal(stub(this.env.ROOM, rev.room), 'replaced', { uid: this.profile().uid, epoch: rev.epoch })
        this.sql.exec('DELETE FROM revoked WHERE room=? AND epoch=?', rev.room, rev.epoch)
      } catch {
        // Keep this notice durable while delivering the remaining Rooms' notices.
        continue
      }
    }
  }
  async alarm() {
    await this.revoke()
    if (this.sql.exec('SELECT 1 FROM revoked LIMIT 1').toArray().length) await this.ctx.storage.setAlarm(Date.now() + 5000)
  }
  protected async message(ws: WebSocket, id: string, msg: Wire) {
    const session = this.session(ws).session!
    const profile = this.active(session)
    if (msg.type === 'invite') {
      requireValue(msg.kind!=='trade' || this.env.TRADE_DRAIN!=='1','trade_draining')
      requireValue(uid(msg.to) && msg.to !== id && (msg.kind === 'battle' || msg.kind === 'trade'))
      const rule = object(msg.rules) ? msg.rules.levelRule : undefined
      requireValue(msg.kind === 'trade' || rule === 'free' || rule === 'fifty', 'invalid_level_rule')
      const token = await this.token(ws)
      requireValue(await this.services.directory.isFriend(this.env.FIREBASE_PROJECT_ID, id, msg.to, token), 'not_friends')
      this.active(session)
      const room = crypto.randomUUID()
      await internal(stub(this.env.ROOM, room), 'create', { id: room, kind: msg.kind, rule: rule ?? 'free',
        from: { uid: id, name: profile.name }, to: msg.to, session })
    } else if (msg.type === 'invite.answer') {
      requireValue(roomId(msg.roomId) && typeof msg.accept === 'boolean')
      const invite = this.sql.exec<{ msg: string }>('SELECT msg FROM inbox WHERE room=? AND deadline>?', msg.roomId, Date.now()).toArray()[0]
      requireValue(invite && JSON.parse(invite.msg).status === 'invited' && JSON.parse(invite.msg).to === id, 'invite_unavailable')
      await internal(stub(this.env.ROOM, msg.roomId), 'answer', { player: { uid: id, name: profile.name }, accept: msg.accept, session })
    } else requireValue(false, 'unknown_message')
  }
  private notice(n: number, notice: Notice) {
    const { roomId, type, payload } = notice
    const fresh = this.ctx.storage.transactionSync(() => {
      const last = this.sql.exec<{ n: number }>('SELECT n FROM receipts WHERE room=?', roomId).toArray()[0]
      if (last && last.n >= n) return false
      this.sql.exec('INSERT OR REPLACE INTO receipts VALUES(?,?)', roomId, n)
      if (type === 'invite') {
        if (payload.status === 'invited' || payload.status === 'accepted') this.sql.exec('INSERT OR REPLACE INTO inbox VALUES(?,?,?)',
          roomId, JSON.stringify(payload), payload.status === 'accepted' ? Number.MAX_SAFE_INTEGER : Number(payload.deadline))
        else this.sql.exec('DELETE FROM inbox WHERE room=?', roomId)
      }
      if (type === 'pending') this.sql.exec('INSERT OR REPLACE INTO pending VALUES(?,?,?,?)',
        String(payload.tradeId), roomId, String(payload.deviceId), JSON.stringify(payload))
      if (type === 'applied') this.sql.exec('DELETE FROM pending WHERE tradeId=?', String(payload.tradeId))
      if (type === 'record') {
        const { friend, rule, result, reason, at } = payload as unknown as Mark
        this.sql.exec(`INSERT INTO totals VALUES(?,?,?,1) ON CONFLICT(friend,rule,result) DO UPDATE SET count=count+1`, friend, rule, result)
        this.sql.exec('INSERT INTO recent(room,friend,rule,result,reason,at,megas) VALUES(?,?,?,?,?,?,?)',
          roomId, friend, rule, result, reason, at, payload.megas ? JSON.stringify(payload.megas) : null)
        this.sql.exec(`DELETE FROM recent WHERE friend=? AND room NOT IN
          (SELECT room FROM recent WHERE friend=? ORDER BY at DESC,room DESC LIMIT 10)`, friend, friend)
      }
      if (type === 'closed' || type === 'record' || type === 'applied' ||
        type === 'invite' && ['declined', 'expired'].includes(String(payload.status))) {
        this.sql.exec('DELETE FROM rooms WHERE room=?', roomId)
        this.sql.exec('DELETE FROM inbox WHERE room=?', roomId)
      }
      return true
    })
    if (fresh && type === 'invite') this.broadcast(payload)
  }
  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    if (request.method === 'GET') return this.upgrade(request, decodeURIComponent(path.slice('/lobby/'.length)))
    try {
      const data = await request.json<Record<string, unknown>>()
      if (path === '/notice') this.notice(Number(data.n), data.notice as Notice)
      else if (path === '/presence') {
        // The announcing Lobby just read the accepted friendship with its owner's token.
        // A newly accepted peer may be online with a roster from before acceptance.
        if (uid(data.uid)) {
          if (data.online === true) this.sql.exec('INSERT OR REPLACE INTO friends(uid,online) VALUES(?,1)', data.uid)
          else this.sql.exec('UPDATE friends SET online=0 WHERE uid=?', data.uid)
        }
        this.presence()
        return Response.json({ online: this.sockets().length > 0 })
      } else if (path === '/session') {
        const { deviceId, sessionEpoch } = this.active(data)
        if (roomId(data.register)) this.sql.exec('INSERT OR REPLACE INTO rooms VALUES(?,?)', data.register, sessionEpoch)
        return Response.json({ deviceId, sessionEpoch })
      } else if (path === '/pending' || path === '/claim') {
        const session = this.active(data)
        if (path === '/claim') {
          requireValue(data.confirm === true, 'confirmation_required')
          const pending = this.sql.exec<{ room: string; tradeId: string }>('SELECT room,tradeId FROM pending WHERE deviceId<>?', session.deviceId).toArray()
          for (const row of pending) await internal(stub(this.env.ROOM, row.room), 'claim', { ...row, ...session })
        }
        const rooms = this.sql.exec<{ room: string }>('SELECT room FROM pending WHERE deviceId=? UNION SELECT room FROM rooms', session.deviceId)
        const trades = []
        for (const { room } of rooms.toArray()) {
          const { trade } = await internal<{ trade: Wire | null }>(stub(this.env.ROOM, room), 'pending', session)
          if (trade) trades.push(trade)
        }
        this.active(session)
        return Response.json({ trades })
      } else if (path === '/records') {
        requireValue(uid(data.friend))
        const totals = { free: { win: 0, lose: 0, draw: 0 }, fifty: { win: 0, lose: 0, draw: 0 } }
        for (const row of this.sql.exec<{ rule: keyof typeof totals; result: 'win' | 'lose' | 'draw'; count: number }>(
          'SELECT rule,result,count FROM totals WHERE friend=?', data.friend)) totals[row.rule][row.result] = row.count
        const recent = this.sql.exec('SELECT room,rule,result,reason,at,megas FROM recent WHERE friend=? ORDER BY at DESC,room DESC',
          data.friend).toArray().map(({megas,...row}) => typeof megas === 'string' ? {...row,megas:JSON.parse(megas)} : row)
        return Response.json({ totals, recent })
      } else requireValue(false, 'not_found')
      return Response.json({ ok: true })
    } catch (e) { return Response.json(failure(e), { status: 400 }) }
  }
}
