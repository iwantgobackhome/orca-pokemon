import assert from 'node:assert/strict'
import { inflateRawSync, deflateRawSync } from 'node:zlib'
import { canonical, digest } from '../src/save/format.ts'

const root = 'projects/test-project/databases/(default)/documents/saves/'
export function testToken(uid, verified = true) {
  const payload = Buffer.from(JSON.stringify({ sub: uid, email_verified: verified })).toString('base64url')
  return 'test.' + payload + '.test'
}
export function fakeFirestore() {
  const docs = new Map(), commits = [], calls = [], snapshots = new Map()
  const sessionWrites = []
  const sessionName = uid => root.replace('/saves/', '/sessions/') + uid
  let version = 0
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
    const claims = JSON.parse(Buffer.from(init.headers.Authorization.split('.')[1], 'base64url'))
    assert.equal(claims.email_verified, true)
    const account = claims.sub
    assert.ok(['A', 'B'].includes(account))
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
      // Production denies this consistency selector to Firebase ID-token clients.
      if (body.newTransaction?.readWrite) return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 })
      return Response.json(rows)
    }
    assert.equal(body.transaction, undefined)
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
    const session = body.writes.find(w => w.update?.name === sessionName(account))
    if (body.writes.some(w => w.update?.name === root + account)) {
      assert.ok(session?.currentDocument.updateTime, 'save and checked session must be in the same commit')
      assert.deepEqual(session.update.fields, { deviceId: docs.get(sessionName(account)).fields.deviceId,
        epoch: docs.get(sessionName(account)).fields.epoch })
    }
    if (session) assert.deepEqual(session.updateTransforms, [{ fieldPath: 'claimedAt', setToServerValue: 'REQUEST_TIME' }])
    version++
    const writeResults = body.writes.map(write => {
      if (write.delete) { docs.delete(write.delete); return {} }
      docs.set(write.update.name, { ...write.update, updateTime: stamp() })
      return { updateTime: stamp() }
    })
    if (session) sessionWrites.push(session)
    if (body.writes.some(w => w.update?.name === root + account)) commits.push(body.writes)
    return Response.json({ writeResults, commitTime: stamp() })
  }
  return { fetch, doc, game, corrupt, commits, calls, sessionWrites, provision }
}
