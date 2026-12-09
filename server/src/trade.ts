import { GRACE } from './match'
import { pair, other, requireValue, type Offer, type TradeState, type Pair, type Player, type Side, type Wire } from './protocol'
import { offer } from './validation'
import { evolutionPreview } from './engine-adapter'

type Status = 'open' | 'offered' | 'confirmed' | 'committed' | 'cancelled'
type Row = { status: Status; trade_id: string | null; deadline: number; committed_at: number | null; revision: number;
  ally: string | null; foe: string | null; ally_confirmed: number; foe_confirmed: number; ally_applied: number; foe_applied: number }
export class TradeLedger {
  constructor(private sql: SqlStorage) {
    sql.exec('CREATE TABLE IF NOT EXISTS received(id INTEGER PRIMARY KEY,ally TEXT,foe TEXT)')
    sql.exec(`CREATE TABLE IF NOT EXISTS trade (
      id INTEGER PRIMARY KEY CHECK (id=1), status TEXT NOT NULL, trade_id TEXT UNIQUE, deadline INTEGER NOT NULL,
      committed_at INTEGER, revision INTEGER NOT NULL DEFAULT 0, ally TEXT, foe TEXT,
      ally_confirmed INTEGER DEFAULT 0, foe_confirmed INTEGER DEFAULT 0, ally_applied INTEGER DEFAULT 0, foe_applied INTEGER DEFAULT 0)`)
  }
  open(now: number) {
    this.sql.exec("INSERT INTO trade(id,status,deadline) VALUES(1,'open',?)", now + 2 * GRACE)
  }
  get row() { return this.sql.exec<Row>('SELECT * FROM trade WHERE id=1').one() }
  next() {
    const { status, deadline } = this.row
    return status === 'open' || status === 'offered' ? deadline : null
  }
  cancel() {
    this.sql.exec("UPDATE trade SET status='cancelled',ally_confirmed=0,foe_confirmed=0 WHERE status IN ('open','offered')")
  }
  action(side: Side, msg: Wire, now: number) {
    const row = this.row
    if (msg.type === 'trade.applied') {
      requireValue(row.status === 'committed' && msg.tradeId === row.trade_id, 'invalid_trade')
      this.sql.exec(`UPDATE trade SET ${side}_applied=1 WHERE ${side}_applied=0`)
      return
    }
    if (row.status === 'committed' && msg.type === 'trade.confirm' &&
      (msg.revision === undefined || msg.revision === row.revision)) return
    if (row.status === 'cancelled' && msg.type === 'trade.cancel') return
    requireValue(row.status === 'open' || row.status === 'offered', 'trade_closed')
    if (msg.type === 'trade.cancel') return this.cancel()
    if (msg.type === 'trade.offer') {
      const serialized = JSON.stringify(offer(msg.offer))
      if (row[side] === serialized) return
      this.sql.exec(`UPDATE trade SET ${side}=?,status=?,revision=revision+1,ally_confirmed=0,foe_confirmed=0`,
        serialized, row[other(side)] ? 'offered' : 'open')
      return
    }
    requireValue(msg.type === 'trade.confirm' && row.status === 'offered', 'wrong_phase')
    requireValue(msg.revision === undefined || msg.revision === row.revision, 'stale_offer')
    this.sql.exec(`UPDATE trade SET ${side}_confirmed=1`)
    if (row[`${other(side)}_confirmed`]) {
      // The caller encloses both transitions and pending-index notifications in one SQLite transaction.
      this.sql.exec("UPDATE trade SET status='confirmed',trade_id=?,committed_at=?,deadline=?", crypto.randomUUID(), now, now+2000)
    }
  }
  finish(id:string, receipts: Pair<string> | null) {
    const row=this.row
    if (row.status!=='confirmed' || row.trade_id!==id) return false
    if (receipts) this.sql.exec('INSERT OR REPLACE INTO received VALUES(1,?,?)',receipts.ally,receipts.foe)
    this.sql.exec('UPDATE trade SET status=? WHERE id=1',receipts?'committed':'cancelled')
    return true
  }
  view(side: Side, players: Pair<Player>, roomId: string): TradeState {
    const row = this.row, enemy = other(side)
    const read = (s: Side): Offer | null => row[s] ? JSON.parse(row[s]!) : null
    const own = read(side), peer = read(enemy)
    // Only the owner needs its save key for recovery and explicit device claims.
    if (peer) {delete peer.sourceUid; delete peer.receipt}
    const receipts=row.status==='committed' ? this.sql.exec<Pair<string>>('SELECT ally,foe FROM received WHERE id=1').toArray()[0] : undefined
    const theirs = peer
    return { type: 'trade.state', roomId, status: row.status, tradeId: row.trade_id, revision: row.revision,
      peer: { uid: players[enemy].uid, name: players[enemy].name },
      offers: pair(own, theirs), confirmed: pair(!!row[`${side}_confirmed`], !!row[`${enemy}_confirmed`]),
      applied: !!row[`${side}_applied`], deadline: this.next(), ...evolutionPreview(theirs?.speciesId, own?.speciesId, row.trade_id, theirs?.form),
      received: row.status === 'committed' && theirs ? { ...theirs, ...(receipts && {receipt:receipts[side]}),
        friendship: 70, origin: { trainer: players[enemy].name, tradedAt: row.committed_at! } } : null }
  }
}
