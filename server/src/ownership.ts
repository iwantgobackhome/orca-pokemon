import {
  authenticateMember,
  birthCredential,
  catalog,
  grant,
  mac,
  reachable,
  sign,
  type Credential
} from './receipts'
import { member, offer } from './validation'
import { failure, internal, stub, type Env } from './socket'
import { object, integer, uid, roomId, requireValue, RelayError } from './protocol'
import { evolutionRules, tradeEvolution } from '../../src/engine/evolution'
import { dayOf, type Birth } from '../../src/engine/receipt-types'
import { validBirth } from '../../src/engine/receipts'

export async function rights<T>(env: Env, path: string, data: unknown): Promise<T> {
  // Reacquire a stub once after hibernation/deployment invalidates the object.
  // Every mutation has a stable source, transfer ID or manifest key.
  const call = () => internal<T>(stub(env.OWNERSHIP, 'ownership-v1'), path, data)
  try {
    return await call()
  } catch (error) {
    if (!(error instanceof Error) || !/invalidat|reset|disconnected|relay_unavailable/i.test(error.message))
      throw error
    return call()
  }
}
type Held = { owner: string; gen: number; fingerprint: string; anchor: string }
type Frozen = { local: string; at: number; birth: string }
export class Ownership {
  private sql: SqlStorage
  constructor(
    private ctx: DurableObjectState,
    private env: Env
  ) {
    this.sql = ctx.storage.sql
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS held(id TEXT PRIMARY KEY,owner TEXT,gen INTEGER,fingerprint TEXT,anchor TEXT)'
    )
    this.sql.exec('CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY, intent TEXT, reply TEXT)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS eggs(owner TEXT,day INTEGER,PRIMARY KEY(owner,day))')
    this.sql.exec('CREATE TABLE IF NOT EXISTS release(id INTEGER PRIMARY KEY,cutoff TEXT,sealed INTEGER,accounts INTEGER,expected INTEGER,imported INTEGER)')
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS manifests(owner TEXT PRIMARY KEY,version TEXT,digest TEXT,total INTEGER,imported INTEGER)'
    )
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS frozen(owner TEXT,local TEXT,at INTEGER,birth TEXT,PRIMARY KEY(owner,local))'
    )
  }
  private check(owner: string, raw: unknown) {
    const m = object(raw) && 'caughtAt' in raw ? offer(raw) : member(raw, false)
    const c = authenticateMember(this.env, owner, m)
    const fingerprint = mac(this.env, 'birth', c.birth, c.at)
    const anchor: [number, string | null] = [m.speciesId, m.form ?? null]
    const row = this.sql.exec<Held>('SELECT * FROM held WHERE id=?', c.origin).toArray()[0]
    if (!row) {
      requireValue(c.generation === 0, 'wrong_owner')
      this.sql.exec('INSERT INTO held VALUES(?,?,?,?,?)', c.origin, owner, 0, fingerprint, JSON.stringify(anchor))
    } else {
      requireValue(
        row.owner === owner && row.gen === c.generation && row.fingerprint === fingerprint,
        'wrong_owner'
      )
      requireValue(reachable(JSON.parse(row.anchor), m), 'member_mismatch')
      if (row.anchor !== JSON.stringify(anchor))
        this.sql.exec('UPDATE held SET anchor=? WHERE id=?', JSON.stringify(anchor), c.origin)
    }
    return c
  }
  private transfer(data: Record<string, unknown>) {
    const { id, owners, offers } = data
    requireValue(
      roomId(id) &&
        Array.isArray(owners) &&
        owners.length === 2 &&
        owners.every(uid) &&
        owners[0] !== owners[1] &&
        Array.isArray(offers) &&
        offers.length === 2,
      'invalid_trade'
    )
    const intent = mac(this.env, 'transfer', owners, offers)
    const old = this.sql
      .exec<{ intent: string; reply: string }>('SELECT intent,reply FROM transfers WHERE id=?', id)
      .toArray()[0]
    if (old) {
      requireValue(old.intent === intent, 'invalid_trade')
      return JSON.parse(old.reply)
    }
    const snapshots = offers.map(offer)
    const claims = owners.map((owner, i) => this.check(owner, snapshots[i]))
    requireValue(claims[0].origin !== claims[1].origin, 'duplicate_member')
    const received = claims.map((c, i) => {
      const m = snapshots[i],
        owner = owners[1 - i],
        generation = c.generation + 1
      const evolved = tradeEvolution(m.speciesId, snapshots[1 - i].speciesId, catalog, id, m.form)
      const rule = evolutionRules(catalog[m.speciesId - 1], m.form).find((r) => r.to === evolved && r.trade)
      const form = evolved
        ? (rule?.toForm ?? (catalog[evolved - 1].forms?.some((f) => f.name === m.form) ? m.form : undefined))
        : m.form
      const anchor: Credential['anchor'] = [evolved ?? m.speciesId, form ?? null]
      this.sql.exec(
        'UPDATE held SET owner=?,gen=?,anchor=? WHERE id=?',
        owner,
        generation,
        JSON.stringify(anchor),
        c.origin
      )
      return sign(this.env, { ...c, owner, generation, anchor })
    })
    const reply = { ally: received[1], foe: received[0] }
    this.sql.exec('INSERT INTO transfers VALUES(?,?,?)', id, intent, JSON.stringify(reply))
    return reply
  }
  private manifest(path: string, d: Record<string, unknown>) {
    const release = this.sql
      .exec<{ cutoff: string; sealed: number; accounts:number; expected:number; imported:number }>('SELECT * FROM release WHERE id=1')
      .toArray()[0]
    if (path === 'begin') {
      requireValue(
        typeof d.cutoff === 'string' && Number.isFinite(Date.parse(d.cutoff)) && Date.parse(d.cutoff) <= Date.now(),
        'invalid_cutoff'
      )
      requireValue(!release || release.cutoff === d.cutoff, 'different_release')
      if (!release) this.sql.exec('INSERT INTO release VALUES(1,?,0,0,0,0)', d.cutoff)
      return { ok: true, sealed: !!release?.sealed }
    }
    requireValue(release, 'migration_pending')
    if (path === 'legacy') {
      requireValue(release.sealed, 'migration_pending')
      requireValue(uid(d.owner) && typeof d.after === 'string', 'invalid_cursor')
      const rows = this.sql
        .exec<Frozen>(
          'SELECT local,at,birth FROM frozen WHERE owner=? AND local>? ORDER BY local LIMIT 5',
          d.owner,
          d.after
        )
        .toArray()
      const data = rows.map((r) => {
        const birth: Birth = JSON.parse(r.birth)
        const origin = mac(this.env, 'legacy', release.cutoff, d.owner, r.local)
        return {
          local: r.local,
          at: r.at,
          birth,
          receipt: sign(this.env, birthCredential(this.env, d.owner as string, origin, birth, r.at))
        }
      })
      return { data, after: rows.length === 5 ? rows[4].local : null }
    }
    if (path === 'seal') {
      requireValue(
        integer(d.accounts, 0) && release.accounts === d.accounts && release.expected === release.imported,
        'incomplete_manifest'
      )
      this.sql.exec('UPDATE release SET sealed=1 WHERE id=1')
      return { ok: true }
    }
    requireValue(
      !release.sealed &&
        uid(d.owner) &&
        typeof d.version === 'string' &&
        typeof d.digest === 'string' &&
        /^[a-f0-9]{64}$/.test(d.digest) &&
        integer(d.total, 0) &&
        Array.isArray(d.rows) &&
        d.rows.length <= 50,
      'invalid_manifest'
    )
    const existing = this.sql
      .exec<{
        version: string
        digest: string
        total: number
        imported: number
      }>('SELECT version,digest,total,imported FROM manifests WHERE owner=?', d.owner)
      .toArray()[0]
    requireValue(
      !existing || (existing.version === d.version && existing.digest === d.digest && existing.total === d.total),
      'different_manifest'
    )
    if (!existing) {
      this.sql.exec('INSERT INTO manifests VALUES(?,?,?,?,0)', d.owner, d.version, d.digest, d.total)
      this.sql.exec('UPDATE release SET accounts=accounts+1,expected=expected+? WHERE id=1', d.total)
    }
    let added = 0
    for (const r of d.rows) {
      requireValue(
        object(r) &&
          typeof r.local === 'string' &&
          /^p-[0-9]+$/.test(r.local) &&
          integer(r.at, 0) &&
          validBirth(r.birth),
        'invalid_manifest'
      )
      const old = this.sql
        .exec<Frozen>('SELECT at,birth,local FROM frozen WHERE owner=? AND local=?', d.owner, r.local)
        .toArray()[0]
      requireValue(!old || (old.at === r.at && old.birth === JSON.stringify(r.birth)), 'different_manifest')
      if (!old) {
        this.sql.exec('INSERT INTO frozen VALUES(?,?,?,?)', d.owner, r.local, r.at, JSON.stringify(r.birth))
        added++
      }
    }
    requireValue((existing?.imported ?? 0) + added <= d.total, 'different_manifest')
    if (added) {
      this.sql.exec('UPDATE manifests SET imported=imported+? WHERE owner=?',added,d.owner)
      this.sql.exec('UPDATE release SET imported=imported+? WHERE id=1',added)
    }
    return { ok: true }
  }
  async fetch(request: Request) {
    try {
      const path = new URL(request.url).pathname.slice(1),
        d = await request.json<Record<string, unknown>>()
      requireValue(object(d))
      const result = this.ctx.storage.transactionSync(() => {
        if (path === 'teams') {
          requireValue(Array.isArray(d.rosters) && d.rosters.length <= 2 && d.rosters.length > 0, 'invalid_team')
          const ids = d.rosters.flatMap((r) => {
            requireValue(
              object(r) && uid(r.owner) && Array.isArray(r.members) && r.members.length === 3,
              'invalid_team'
            )
            return r.members.map((m) => this.check(r.owner as string, m).origin)
          })
          requireValue(new Set(ids).size === ids.length, 'duplicate_member')
          return { ok: true }
        }
        if (path === 'gate') {
          requireValue(
            uid(d.owner) && Array.isArray(d.members) && d.members.length >= 1 && d.members.length <= 6,
            'invalid_team'
          )
          const ids = d.members.map((m) => this.check(d.owner as string, m).origin)
          requireValue(new Set(ids).size === ids.length, 'duplicate_member')
          return { ok: true }
        }
        if (path === 'transfer') return this.transfer(d)
        if (path === 'eggs') {
          requireValue(uid(d.owner), 'invalid_uid')
          const day = dayOf(Date.now())
          this.sql.exec('INSERT OR IGNORE INTO eggs VALUES(?,?)', d.owner, day)
          return {
            day,
            eggs: Array.from({ length: 10 }, (_, i) => grant(this.env, d.owner as string, 'egg', day, i))
          }
        }
        if (['begin', 'page', 'seal', 'legacy'].includes(path)) return this.manifest(path, d)
        throw new RelayError('not_found')
      })
      return Response.json(result)
    } catch (e) {
      return Response.json(failure(e), { status: 400 })
    }
  }
}
