import { engine, type Engine } from './engine-adapter'
import { firebase, type Identity } from './firebase'
import { GRACE, MatchController, megaRecord, newMatch, result, type Match } from './match'
import { other, pair, sides, requireValue, RelayError, type Invite, type Kind, type Member, type LevelRule, type Pair, type Player, type Side, type Wire } from './protocol'
import { SocketObject, emit, failure, internal, stub, type Env, type Session } from './socket'
import { rights } from './ownership'
import { team, offer } from './validation'
import { TradeLedger } from './trade'

type RoomData = { id: string; kind: Kind; rule: LevelRule; players: Pair<Player>; sessions: Pair<Session | null>;
  retired?: Partial<Pair<number>>; submittedProofs?: Partial<Pair<Member[]>>; deadline: number;
  status: 'invited' | 'accepted' | 'declined' | 'expired'; match?: Match }
export type Notice = { type: 'invite' | 'record' | 'pending' | 'applied' | 'closed'; roomId: string; payload: Wire }
type Delivery = { n: number; uid: string; notice: string; attempts: number; due: number }
export class Room extends SocketObject {
  private sql: SqlStorage
  private ledger: TradeLedger
  private sending?: Promise<void>
  protected now() { return Date.now() }
  constructor(ctx: DurableObjectState, env: Env, private battleEngine: Engine = engine, services = firebase) {
    super(ctx, env, services)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS room(id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
    this.sql.exec(`CREATE TABLE IF NOT EXISTS outbox(n INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL,
      notice TEXT NOT NULL, attempts INTEGER DEFAULT 0, due INTEGER NOT NULL)`)
    this.ledger = new TradeLedger(this.sql)
  }
  private read(): RoomData | null {
    const row = this.sql.exec<{ data: string }>('SELECT data FROM room WHERE id=1').toArray()[0]
    return row ? JSON.parse(row.data) : null
  }
  private side(r: RoomData, uid: string) {
    const side = sides.find(s => r.players[s].uid === uid)
    requireValue(side, 'not_a_participant')
    return side
  }
  private notify(r: RoomData, side: Side, type: Notice['type'], payload: Wire) {
    const notice: Notice = { type, roomId: r.id, payload }
    this.sql.exec('INSERT INTO outbox(uid,notice,due) VALUES(?,?,?)', r.players[side].uid, JSON.stringify(notice), this.now())
  }
  private invite(r: RoomData) {
    for (const side of sides) this.notify(r, side, 'invite', { type: 'invite', roomId: r.id, status: r.status,
      from: r.players.ally.uid, fromName: r.players.ally.name, to: r.players.foe.uid, kind: r.kind, rules: { levelRule: r.rule }, deadline: r.deadline } satisfies Invite)
  }
  private match(r: RoomData, send: (s: Side, m: Wire) => void = () => {}) {
    return new MatchController(r.match!, this.battleEngine, r.id, r.players, r.rule, send)
  }
  private next(r: RoomData) {
    if (r.status === 'invited') return r.deadline
    if (r.status !== 'accepted') return null
    return r.kind === 'battle' ? this.match(r).next() : this.ledger.row.status==='confirmed' ? this.ledger.row.deadline : this.ledger.next()
  }
  private mutate(fn: (r: RoomData, send: (side: Side, msg: Wire) => void) => void) {
    const messages: [string, string, Wire][] = []
    this.ctx.storage.transactionSync(() => {
      const r = this.read()
      requireValue(r, 'room_not_found')
      const before = JSON.stringify(r)
      const ended = r.match?.end
      const trading = r.status === 'accepted' && r.kind === 'trade' && this.ledger.next() !== null
      fn(r, (s, msg) => messages.push([r.players[s].uid, r.sessions[s]!.deviceId, msg]))
      if (r.match?.end && !ended && r.match.battle) {
        for (const s of sides) this.notify(r, s, 'record', { type: 'record', friend: r.players[other(s)].uid,
          rule: r.rule, at: r.match.end.at, result: result(r.match.end, s), reason: r.match.end.reason, megas: megaRecord(r.match,s) })
        r.match.battle = null
        r.match.teams = pair(null, null)
        r.match.moves = pair(null, null)
      } else if (r.match?.end && !ended || trading && this.ledger.row.status === 'cancelled') {
        for (const s of sides) this.notify(r, s, 'closed', { type: 'closed' })
      }
      const after = JSON.stringify(r)
      if (before !== after) this.sql.exec('UPDATE room SET data=? WHERE id=1', after)
    })
    for (const [uid, deviceId, msg] of messages) for (const ws of this.sockets(uid)) {
      if (this.session(ws).session?.deviceId === deviceId) emit(ws, msg)
    }
  }
  private tradeViews(r: RoomData, send: (side: Side, msg: Wire) => void) {
    for (const s of sides) send(s, this.ledger.view(s, r.players, r.id))
  }
  private pending(r: RoomData, side: Side) {
    this.notify(r, side, 'pending', { ...this.ledger.view(side, r.players, r.id), deviceId: r.sessions[side]!.deviceId })
  }
  private checkSession(uid: string, session: Partial<Session>, register?: string) {
    return internal<Session>(stub(this.env.LOBBY, uid), 'session', { ...session, register })
  }
  private async register(uid: string, session: Session, room: string | undefined, apply: () => void) {
    // The Lobby's /session route is a local SQLite lookup. Queue any takeover delivered back to this
    // Room until the side that it needs to disconnect has been recorded.
    const failure = await this.ctx.blockConcurrencyWhile(async () => {
      try { await this.checkSession(uid, session, room); apply(); return null }
      catch (error) { return { error } }
    })
    if (failure) throw failure.error
  }
  private allowed(r: RoomData, side: Side, session: Session) {
    const pinned = r.sessions[side]
    requireValue(r.retired?.[side] !== session.sessionEpoch && pinned?.deviceId === session.deviceId && (pinned.sessionEpoch === session.sessionEpoch ||
      (r.kind === 'trade' && this.ledger.row.status === 'committed')), 'session_replaced')
  }
  private advance(now: number) {
    this.mutate((r, send) => {
      if (r.status === 'invited' && r.deadline <= now) { r.status = 'expired'; this.invite(r) }
      if (r.status !== 'accepted') return
      if (r.match) this.match(r, send).advance(now)
      else {
        const deadline = this.ledger.next()
        if (deadline !== null && deadline <= now) {
          this.ledger.cancel()
          this.tradeViews(r, send)
        }
      }
    })
  }
  private async schedule() {
    // Serialize just the local alarm comparison. Remote lobby calls never hold this gate.
    await this.ctx.blockConcurrencyWhile(async () => {
      const r = this.read()
      if (!r) return
      const delivery = this.sql.exec<{ due: number }>('SELECT due FROM outbox ORDER BY n LIMIT 1').toArray()[0]
      const due = Math.min(this.next(r) ?? Infinity, delivery?.due ?? Infinity)
      const armed = await this.ctx.storage.getAlarm()
      if (due === Infinity) { if (armed !== null) await this.ctx.storage.deleteAlarm() }
      else if (armed !== due) await this.ctx.storage.setAlarm(due)
      if (!delivery && !this.sockets().length && (r.status === 'expired' || r.status === 'declined' || r.match?.end)) {
        this.sql.exec('DELETE FROM room')
      }
    })
  }
  private async deliver() {
    for (;;) {
      const head = this.sql.exec<Delivery>('SELECT * FROM outbox ORDER BY n LIMIT 1').toArray()[0]
      if (!head || head.due > this.now()) return
      try {
        await internal(stub(this.env.LOBBY, head.uid), 'notice', { n: head.n, notice: JSON.parse(head.notice) })
        this.sql.exec('DELETE FROM outbox WHERE n=?', head.n)
      } catch {
        const retry = this.now() + Math.min(60_000, 1000 * 2 ** Math.min(head.attempts, 6))
        this.sql.exec('UPDATE outbox SET due=?,attempts=attempts+1 WHERE n=?', retry, head.n)
        return
      }
    }
  }
  private async finishTransfer() {
    const r=this.read()
    if (r?.kind!=='trade' || r.status!=='accepted') return
    const row=this.ledger.row
    if (row.status!=='confirmed' || !row.trade_id) return
    let receipts:Pair<string>|null
    try {
      receipts=await rights(this.env,'transfer',{id:row.trade_id,owners:[r.players.ally.uid,r.players.foe.uid],
        offers:[JSON.parse(row.ally!),JSON.parse(row.foe!)]})
    } catch(error) {
      if (!(error instanceof RelayError) || !['wrong_owner','member_mismatch','duplicate_member','invalid_receipt','receipt_required','invalid_trade'].includes(error.code)) {
        this.sql.exec("UPDATE trade SET deadline=? WHERE status='confirmed'",this.now()+5000)
        return
      }
      receipts=null
    }
    this.mutate((current,send)=>{
      if (!this.ledger.finish(row.trade_id!,receipts)) return
      for (const side of sides) {
        if (receipts) this.pending(current,side)
        else this.notify(current,side,'closed',{type:'closed'})
      }
      this.tradeViews(current,send)
    })
  }
  private async settle() {
    await this.finishTransfer()
    await this.schedule()
    this.sending ??= this.deliver().finally(() => { this.sending = undefined })
    await this.sending
    await this.schedule()
  }
  async alarm() {
    if (!this.read()) return
    this.advance(this.now())
    await this.settle()
  }
  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    if (request.method === 'GET') {
      const r = this.read()
      return r ? this.upgrade(request, r.id) : new Response(null, { status: 404 })
    }
    try {
      const now = this.now()
      if (path === '/create') {
        const data = await request.json<{ id: string; kind: Kind; rule: LevelRule; from: Player; to: string; session: Session }>()
        await this.register(data.from.uid, data.session, data.id, () => {
          const r: RoomData = { id: data.id, kind: data.kind, rule: data.rule, players: pair(data.from, { uid: data.to, name: '' }),
            status: 'invited', deadline: this.now() + GRACE, sessions: pair(data.session, null) }
          this.ctx.storage.transactionSync(() => {
            requireValue(!this.read(), 'room_exists')
            this.sql.exec('INSERT INTO room VALUES(1,?)', JSON.stringify(r))
            this.invite(r)
          })
        })
      } else if (path === '/answer') {
        const { player, accept, session } = await request.json<{ player: Player; accept: boolean; session: Session }>()
        const invited = this.read()
        requireValue(invited?.status === 'invited' && invited.players.foe.uid === player.uid, 'invite_unavailable')
        await this.register(player.uid, session, accept ? invited.id : undefined, () => {
          const answeredAt = this.now()
          this.advance(answeredAt)
          this.mutate(r => {
            requireValue(r.status === 'invited' && r.players.foe.uid === player.uid, 'invite_unavailable')
            r.status = accept ? 'accepted' : 'declined'
            r.players.foe = player
            r.sessions.foe = session
            if (accept && r.kind === 'battle') r.match = newMatch(answeredAt)
            if (accept && r.kind === 'trade') this.ledger.open(answeredAt)
            if (accept) r.deadline = this.next(r)!
            this.invite(r)
          })
        })
      } else if (path === '/replaced') {
        const { uid, epoch } = await request.json<{ uid: string; epoch: number }>()
        if (!this.read()) return Response.json({ ok: true })
        this.advance(now)
        this.mutate((r, send) => {
          const s = this.side(r, uid)
          if (r.sessions[s]?.sessionEpoch !== epoch) return
          r.retired ??= {}
          r.retired[s] = epoch
          if (r.status === 'invited') { r.status = 'expired'; this.invite(r) }
          else if (r.status === 'accepted' && r.match && !r.match.end && r.match.grace[s] === null) {
            r.match.grace[s] = now + GRACE
            this.match(r, send).snapshot(other(s))
          }
          else if (r.status === 'accepted' && !r.match && this.ledger.next() !== null) {
            this.ledger.cancel()
            this.tradeViews(r, send)
          }
        })
        for (const ws of this.sockets(uid)) if (this.session(ws).session?.sessionEpoch === epoch) {
          emit(ws, { type: 'session.replaced' })
          ws.close(4001, 'Session replaced')
        }
      } else if (path === '/pending') {
        const { uid, deviceId } = await request.json<{ uid: string; deviceId: string }>()
        const r = this.read()
        if (r?.kind !== 'trade' || r.status !== 'accepted') return Response.json({ trade: null })
        const s = this.side(r, uid), row = this.ledger.row
        const eligible = row.status === 'committed' && !row[`${s}_applied`] && r.sessions[s]?.deviceId === deviceId
        return Response.json({ trade: eligible ? this.ledger.view(s, r.players, r.id) : null })
      } else if (path === '/claim') {
        const data = await request.json<Session & { uid: string; tradeId: string }>()
        const session = await this.checkSession(data.uid, data, this.read()?.id)
        this.mutate(r => {
          const s = this.side(r, data.uid), row = this.ledger.row
          requireValue(row.status === 'committed' && row.trade_id === data.tradeId && !row[`${s}_applied`], 'invalid_trade')
          r.sessions[s] = session
          this.pending(r, s)
        })
      } else throw new RelayError('not_found')
      return Response.json({ ok: true })
    } catch (e) { return Response.json(failure(e), { status: 400 }) }
    finally { await this.settle() }
  }
  protected async authorize(ws: WebSocket, who: Identity, token: string, deviceId: string, msg: Wire) {
    const joined = this.session(ws).session
    if (joined) requireValue(joined.deviceId === deviceId &&
      (msg.sessionEpoch === undefined || joined.sessionEpoch === msg.sessionEpoch), 'session_replaced')
    const session = joined ?? await this.checkSession(who.uid, { deviceId, sessionEpoch: msg.sessionEpoch as number | undefined })
    const r = this.read()
    requireValue(r?.status === 'accepted', 'invite_unavailable')
    this.allowed(r, this.side(r, who.uid), session)
    if (!joined && r.match?.phase === 'team') {
      const player = await this.services.directory.profile(this.env.FIREBASE_PROJECT_ID, who.uid, token)
      this.mutate(current => {
        if (current.match?.phase === 'team') current.players[this.side(current, who.uid)] = player
      })
    }
    return session
  }
  protected async connected(ws: WebSocket, who: Identity) {
    this.advance(this.now())
    this.mutate((r, send) => {
      const s = this.side(r, who.uid)
      this.allowed(r, s, this.session(ws).session!)
      if (r.match) {
        const reconnecting = r.match.grace[s] !== null && !r.match.end
        r.match.grace[s] = null
        if (reconnecting) this.match(r, send).snapshot(other(s))
        this.match(r, (_s, msg) => emit(ws, msg)).snapshot(s, 'battle.start')
      } else emit(ws, this.ledger.view(s, r.players, r.id))
    })
    await this.settle()
  }
  protected async message(ws: WebSocket, uid: string, msg: Wire) {
    const session = this.session(ws).session!
    requireValue(msg.sessionEpoch === undefined || msg.sessionEpoch === session.sessionEpoch, 'session_replaced')
    const now = this.now()
    this.advance(now)
    try {
      if (msg.type==='team') {
        const failed=await this.ctx.blockConcurrencyWhile(async()=>{
          try {
            const r=this.read()
            requireValue(r?.match?.phase==='team' && !r.match.end && typeof msg.keyStone==='boolean','wrong_phase')
            const side=this.side(r,uid), peer=other(side), members=team(msg.team)
            this.allowed(r,side,session)
            requireValue(!r.match.teams[side],'wrong_phase')
            const rosters=[{owner:uid,members}]
            if (r.match.teams[peer]) {
              const previous=r.submittedProofs?.[peer]
              requireValue(previous,'receipt_required')
              rosters.push({owner:r.players[peer].uid,members:previous})
            }
            await rights(this.env,'teams',{rosters})
            this.advance(this.now())
            this.mutate((current,send)=>{
              this.match(current,send).action(side,{...msg,team:members.map(({receipt,capMask,...p})=>p)},this.now())
              if (current.match!.phase==='team') (current.submittedProofs ??= {})[side]=members
              else delete current.submittedProofs
            })
          } catch(error) { return {error} }
        })
        if (failed) throw failed.error
        return
      }
      if (msg.type==='trade.offer') {
        const current=this.read()
        requireValue(current?.status==='accepted' && current.kind==='trade','wrong_phase')
        this.allowed(current,this.side(current,uid),session)
        const members=[offer(msg.offer)]
        await rights(this.env,'gate',{owner:uid,members})
        this.advance(this.now())
      }
      this.mutate((r, send) => {
        const s = this.side(r, uid)
        this.allowed(r, s, session)
        if (r.match) return this.match(r, send).action(s, msg, this.now())
        const before = this.ledger.row
        this.ledger.action(s, msg, now)
        const after = this.ledger.row
        if (after.status!=='confirmed') this.tradeViews(r, send)
        if (!before[`${s}_applied`] && after[`${s}_applied`]) this.notify(r, s, 'applied', { type: 'trade.applied', tradeId: after.trade_id })
      })
    } finally { await this.settle() }
  }
  protected async disconnected(uid: string) {
    if (!this.read()) return
    const now = this.now()
    this.advance(now)
    this.mutate((r, send) => {
      const s = this.side(r, uid)
      if (r.match) {
        if (!r.match.end && r.match.grace[s] === null) {
          r.match.grace[s] = now + GRACE
          this.match(r, send).snapshot(other(s))
        }
      } else if (this.ledger.next() !== null) {
        this.ledger.cancel()
        this.tradeViews(r, send)
      }
    })
    await this.settle()
  }
}
