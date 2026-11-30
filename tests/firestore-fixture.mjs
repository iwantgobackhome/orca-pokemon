import assert from 'node:assert/strict'
import { inflateRawSync, deflateRawSync } from 'node:zlib'
import { canonical, digest } from '../src/save/format.ts'

const root = 'projects/test-project/databases/(default)/documents/saves/'
export function fakeFirestore() {
  const docs = new Map(), commits = [], calls = [], snapshots = new Map()
  const transactions = new Map(), sessionWrites = []
  const sessionName = uid => root.replace('/saves/', '/sessions/') + uid
  let version = 0, serial = 0
  function provision(uid, deviceId) {
    const name = sessionName(uid)
    if (!docs.has(name)) docs.set(name, { name, updateTime: stamp(), fields: {
      deviceId: { stringValue: deviceId }, epoch: { integerValue: '1' }, claimedAt: { timestampValue: stamp() },
    } })
  }
  const stamp = () => new Date(1_700_000_000_000 + version).toISOString()
  const doc = (uid = 'A') => docs.get(root + uid)
  function game(uid) {
    const f = doc(uid)?.fields
    if (!f) return null
    const encoded = f.payload?.stringValue ?? f.chunks.arrayValue.values.map((_, i) => doc((uid ?? 'A') + '/chunks/' + i).fields.data.stringValue).join('')
    return JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64')))
  }
  function corrupt(change, rehash = false) {
    const state = game(), f = doc().fields
    change(state)
    const bytes = deflateRawSync(canonical(state))
    f.payload.stringValue = bytes.toString('base64')
    f.size.integerValue = String(bytes.length)
    if (rehash) f.digest.stringValue = digest(state)
  }
  async function fetch(url, init) {
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(init.signal.aborted, false)
    const account = /^Bearer token-([AB])$/.exec(init.headers.Authorization)?.[1]
    assert.ok(account)
    const body = JSON.parse(init.body)
    calls.push({ url, init })
    const own = name => assert.ok(name === sessionName(account) || name === root + account || name.startsWith(root + account + '/chunks/'))
    if (url.endsWith('/documents:batchGet')) {
      const readTime = body.readTime ?? stamp()
      if (!body.readTime) snapshots.set(readTime, new Map(docs))
      const snapshot = snapshots.get(readTime)
      const rows = body.documents.map(name => {
        own(name)
        return snapshot.has(name) ? { found: snapshot.get(name), readTime } : { missing: name, readTime }
      }).reverse()
      if (body.newTransaction) {
        const token = 'transaction-' + ++serial
        transactions.set(token, docs.get(sessionName(account))?.updateTime)
        rows.unshift({ transaction: token })
      }
      return Response.json(rows)
    }
    if (url.endsWith(':rollback')) {
      transactions.delete(body.transaction)
      return Response.json({})
    }
    if (body.transaction && (!transactions.has(body.transaction) || transactions.get(body.transaction) !== docs.get(sessionName(account))?.updateTime)) {
      return Response.json({ error: { status: 'ABORTED' } }, { status: 409 })
    }
    transactions.delete(body.transaction)
    assert.equal(url, 'https://firestore.googleapis.com/v1/projects/test-project/databases/(default)/documents:commit')
    for (const write of body.writes) {
      const name = write.update?.name ?? write.delete
      own(name)
      if (name !== root + account && name !== sessionName(account)) continue
      const existing = docs.get(name)
      const condition = write.currentDocument
      assert.ok(condition)
      if (condition.exists === false ? existing : condition.updateTime !== existing?.updateTime) {
        return Response.json({ error: { status: existing ? 'FAILED_PRECONDITION' : 'NOT_FOUND' } }, { status: 400 })
      }
    }
    version++
    const writeResults = body.writes.map(write => {
      if (write.delete) { docs.delete(write.delete); return {} }
      docs.set(write.update.name, { ...write.update, updateTime: stamp() })
      return { updateTime: stamp() }
    })
    if (body.writes[0].update?.name === sessionName(account)) sessionWrites.push(body.writes)
    else commits.push(body.writes)
    return Response.json({ writeResults, commitTime: stamp() })
  }
  return { fetch, doc, game, corrupt, commits, calls, sessionWrites, provision }
}
