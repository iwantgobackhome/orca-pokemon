import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockHost, mountWorker } from 'orca/testing'
import { activateWorker, deactivate, prioritySave } from '../src/worker.ts'
import { createMultiplayer } from '../src/multiplayer/index.ts'
import { connectRelay } from '../src/multiplayer/relay.ts'
import { applyCommittedTrade, tradeOffer } from '../src/multiplayer/trades.ts'
import { createGame, transition } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { readCatalog } from '../src/host/catalog.ts'
import { device, memory } from './save-fixtures.mjs'
import { fakeFirestore, testToken } from './firestore-fixture.mjs'
import { mockGame } from '../desk/bridge/mock.mjs'

function sockets(onSend = () => {}) {
  const opened = []
  return { opened, socket(url) {
    const ws = { url: new URL(url), sent: [], readyState: 0,
      send(raw) {
        const msg = JSON.parse(raw)
        ws.sent.push(msg)
        onSend(ws, msg)
      },
      emit(msg) { ws.onmessage?.({ data: JSON.stringify(msg) }) },
      close(code = 1000) {
        if (ws.readyState === 3) return
        ws.readyState = 3
        ws.onclose?.({ code })
      },
    }
    opened.push(ws)
    queueMicrotask(() => { if (ws.readyState !== 3) { ws.readyState = 1; ws.onopen?.() } })
    return ws
  } }
}
const config = { apiKey: 'unit', projectId: 'test-project' }
const roomId = 'b24b7726-ef26-4412-a0de-c02ecb8deb69'
const battleId = '939128b8-ab41-4f49-b113-47c13ee894fe'
const now = Date.now()
const signed = { localId: 'A', idToken: testToken('A'), refreshToken: 'refresh', expiresIn: '3600' }
const restored = { user_id: 'A', id_token: testToken('A'), refresh_token: 'rotated', expires_in: '3600' }
const turn = { type: 'battle.turn', deadline: now + 30_000, seq: 3, view: { id: battleId } }
async function fixture(t, withPending, outage = {}) {
  const db = fakeFirestore(), pc = device(db), catalog = await readCatalog()
  const started = transition(createGame(now), { type: 'starter', speciesId: 1 }, catalog, now, () => .5)
  if (outage.hall) started.hall={pending:structuredClone(outage.hall)}
  if (outage.trainer) started.counters.tools = 1000
  const outgoing = addPokemon(started, 4, 9, now, undefined, false, () => .25)
  const twin = addPokemon(started, 4, 9, now, undefined, false, () => .25)
  if (outage.megaStones) outgoing.megaStones = outage.megaStones
  for (const member of Object.values(started.box)) member.receipt=Buffer.from(member.uid).toString('base64url')+'.'+'a'.repeat(64)
  const own = tradeOffer(started, outgoing.uid)
  if (outage.training) {
    started.party = started.party.filter(uid => uid !== outgoing.uid)
    started.isekai = { attempts: {}, runs: [{ uid: outgoing.uid, mapId: 'forest', seed: 1, startedAt: now,
      attempt: 0, turns: 0, budget: 0, focus: 0, inputs: [], resting: true }] }
  }
  const received = { speciesId: 64, level: 8, exp: 6, caughtAt: now - 50, ivs: [1,2,3,4,5,6], friendship: 70,
    origin: { trainer: 'Bob', tradedAt: now } }
  const trade = { type: 'trade.state', status: 'committed', roomId, tradeId: 'trade-1', applied: false, revision: 2,
    confirmed: { ally: true, foe: true }, offers: { ally: own, foe: received }, received, evolutionOptions: [65], evolvesTo: 65, deadline: null }
  const openTrade = { ...trade, status: 'open', tradeId: null, offers: { ally: null, foe: null }, received: null, revision: 0 }
  await pc.save.write(started)
  pc.save.dispose()
  if (withPending) pc.host.secret.set('pokemon.multiplayer.refresh.v1', 'saved')
  const host = mockHost({ storage: Object.fromEntries(pc.host.data), secrets: Object.fromEntries(pc.host.secret),
    results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  const httpCalls = [], authCalls = [], acks = []
  let pending = withPending, failWrite = false
  const wire = sockets((ws, msg) => {
    if (msg.type === 'hello') {
      const path = ws.url.pathname
      queueMicrotask(() => ws.emit(path.startsWith('/lobby') ?
        { type: 'session.ready', deviceId: msg.deviceId, sessionEpoch: 7 } :
        path.endsWith(battleId) ? turn : pending ? trade : openTrade))
    }
    if (msg.type === 'trade.applied') {
      // Inspect both durable stores at send time, before the relay records the acknowledgement.
      const local = JSON.parse(host.data().storage['pokemon.save.v1']).data.game
      acks.push({ local, cloud: db.game(), msg })
    }
  })
  const transport = { baseUrl: 'https://relay.test', socket: wire.socket, async fetch(url, init) {
    if (String(url).includes('/receipts/')) return Response.json({data:[],after:null})
    if (String(url).endsWith('/hall/challenge')) return Response.json({ticket:'a'.repeat(64)+'.'+'b'.repeat(64)})
    httpCalls.push({ url, init })
    if (url.endsWith('/hall/result')) {
      if (outage.resultOffline) throw new TypeError('network')
      return Response.json({prizeAttempt:JSON.parse(init.body).attempt})
    }
    if (url.includes('/records/')) return Response.json({ totals: {}, recent: [] })
    return Response.json({ trades: pending ? [trade] : [] })
  } }
  const worker = await mountWorker({ deactivate, default: orca => {
    const client = createMultiplayer(orca, { config, async fetch(url) {
      authCalls.push(url)
      if (url.includes('securetoken.')) {
        if (outage.auth === 'offline') throw new TypeError('network')
        if (outage.auth === 'denied') return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 })
        if (outage.auth === 'revoked') return Response.json({ error:{ message:'INVALID_REFRESH_TOKEN' } }, { status:400 })
        return Response.json(outage.unverified ? { ...restored, id_token: testToken('A', false) } : restored)
      }
      if (url.includes('signUp')) return Response.json({ ...signed, idToken: testToken('A', false),
        ...(outage.shortToken && { expiresIn: '65' }) })
      if (url.includes('signInWithPassword')) return Response.json(signed)
      if (url.includes('friendCodes')) return Response.json({ fields: { uid: { stringValue: 'B' } } })
      if (url.includes('/trainers/')) return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 })
      return Response.json({})
    } })
    if (outage.hallDefender) client.hallEntry=async uid=>uid===outage.hallDefender.uid ? outage.hallDefender : null
    if (outage.trainer) {
      outage.reads = 0
      outage.writes = []
      client.getProfile = async () => { outage.reads++; return structuredClone(outage.trainer) }
      client.updatePublicProfile = async (uid, changes) => {
        assert.equal(uid, 'A')
        outage.writes.push(structuredClone(changes))
        Object.assign(outage.trainer, changes)
        if (changes.title === null) delete outage.trainer.title
      }
    }
    const storage = { ...orca.storage, async set(key, value) {
      if (failWrite && key === 'pokemon.save.v1') throw new Error('disk unavailable')
      return orca.storage.set(key, value)
    } }
    return activateWorker({ ...orca, storage }, undefined, { provider: client.provider, deviceId: client.deviceId, fetch: (url, init) => {
      if (outage.save) { outage.attempts = (outage.attempts ?? 0) + 1; throw new TypeError('network') }
      if (outage.denyClaim) return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 })
      return db.fetch(url, init)
    } }, { client, transport })
  } }, { host })
  t.after(() => worker.deactivate())
  const find = async path => {
    await t.waitFor(() => assert.ok(wire.opened.some(ws => ws.url.pathname === path && ws.sent.length)))
    return wire.opened.find(ws => ws.url.pathname === path)
  }
  const req = (name, payload) => worker.request(name, payload)
  return { worker, wire, host, db, req, find, httpCalls, authCalls, acks, outgoing, twin, trade, openTrade, started,
    markPending() { pending = true }, failWrites(value) { failWrite = value } }
}

test('the mounted Hall challenge rejects invalid selections and saves a team in the submitted order',async t=>{
  const party=[6,9,3].map(speciesId=>({speciesId,level:72,friendship:70,ivs:[1,2,3,4,5,6]}))
  const hallDefender={uid:'B',version:4,clears:2,party,keyStone:false,look:{job:'backend',variant:0},
    name:'솔바람',lines:{greeting:'안녕!',victory:'승리!',defeat:'다음에!'},wins:0,losses:0,registeredAt:now}
  const f=await fixture(t,false,{hallDefender})
  await f.req('account.signIn',{email:'alice@example.test',password:'password'})
  await t.waitFor(async()=>assert.equal((await f.req('account.status')).online,true))
  const [a,b,c]=f.started.party
  const challenge=(uids,version=4)=>f.req('hall.challenge',{uid:'B',version,uids})
  await assert.rejects(challenge([a,c,b],3),/전당 등록이 바뀌었어요/)
  for (const uids of [[a,b,'missing'],[a,b,b],[a,b],null])
    await assert.rejects(challenge(uids),/출전 가능한|요청 값/)
  assert.equal((await f.req('game.get')).battle,null)
  await challenge([c,a,b])
  assert.deepEqual((await f.req('game.get')).battle.members.map(p=>p.uid),[c,a,b])
})

test('the mounted worker retries the signed Hall outbox on reconnect and pays only the authenticated challenger',async t=>{
  const own={ticket:'a'.repeat(64)+'.'+'b'.repeat(64),account:'A',owner:'B',version:2,won:true,attempt:crypto.randomUUID()}
  const other={...own,account:'C',attempt:crypto.randomUUID()}
  const outage={hall:[own,other],resultOffline:true}, f=await fixture(t,false,outage)
  await f.req('account.signIn',{email:'alice@example.test',password:'password'})
  const lobby=await f.find('/lobby/A')
  await t.waitFor(()=>assert.ok(f.httpCalls.some(c=>c.url.endsWith('/hall/result'))))
  const saved=()=>JSON.parse(f.host.data().storage['pokemon.save.v1']).data.game
  assert.deepEqual(saved().hall.pending,[own,other])
  const balance=saved().wallet?.balance ?? 0
  outage.resultOffline=false
  lobby.emit({type:'session.ready',deviceId:'test-pc',sessionEpoch:7})
  await t.waitFor(()=>assert.deepEqual(saved().hall.pending,[other]))
  assert.equal(saved().wallet.balance,balance+120)
  await t.waitFor(()=>assert.equal(f.db.game()?.wallet?.balance,balance+120))
  const results=f.httpCalls.filter(c=>c.url.endsWith('/hall/result')).map(c=>JSON.parse(c.init.body))
  assert.ok(results.length>=2)
  assert.ok(results.every(r=>r.attempt===own.attempt && !('account' in r)))
})

test('unverified signup stays local; verification claims the session and uploads existing progress', async t => {
  const account = { unverified: true }, f = await fixture(t, false, account)
  await f.req('account.signUp', { email: 'new@example.test', password: 'password' })
  assert.equal((await f.req('account.status')).verified, false)
  await f.req('sync.now')
  const status = await f.req('sync.status')
  assert.equal(status.status, 'connecting')
  assert.equal(status.message, '이메일 인증을 마치면 클라우드 동기화가 시작돼요.')
  assert.ok(!status.progressPaused)
  await f.worker.hooks.fire('agent.tool.after', { agent: 'codex', tool: 'read', workspaceId: null, input: {} })
  const tools = (await f.req('game.get')).state.counters.tools
  await prioritySave()
  assert.equal(f.db.calls.length, 0)
  assert.equal(f.wire.opened.length, 0)
  account.unverified = false
  await f.req('account.refresh')
  assert.equal((await f.req('account.status')).verified, true)
  assert.equal((await f.req('sync.status')).status, 'synced')
  assert.equal(f.db.sessionWrites.length, 2)
  assert.equal(f.db.game().counters.tools, tools)
  await f.find('/lobby/A')
})

test('selecting and clearing an unlocked local title publishes it to the signed-in trainer profile', async t => {
  const trainer = {uid:'A', name:'봄날'}
  const {req} = await fixture(t, false, {trainer})
  await req('account.signIn', {email:'alice@example.test', password:'test-password'})
  const select = id => req('game.action', {type:'title.select',id})
  assert.equal((await select('tools-1000')).state.title, '자동화 장인')
  await t.waitFor(() => assert.equal(trainer.title, '자동화 장인'))
  assert.equal((await select('dex-500')).state.title, '자동화 장인')
  assert.equal((await select(null)).state.title, null)
  await t.waitFor(() => assert.equal(trainer.title, undefined))
})

test('public summary sync reads and writes only on change, and skips unclaimed and offline play', async t => {
  const outage = { trainer:{ uid:'A', name:'봄날' } }, f = await fixture(t, false, outage)
  const buddy = f.started.buddy
  const party = uids => f.req('game.action', { type:'party', uids })
  await party([buddy, f.outgoing.uid])
  assert.equal(outage.reads, 0)
  await f.req('account.signIn', {email:'alice@example.test',password:'test-password'})
  await t.waitFor(() => assert.equal(outage.writes.length, 1))
  assert.deepEqual(outage.trainer.party.map(p=>p.speciesId), [1,4])
  assert.ok(outage.trainer.stats.achievementsEarned > 0)
  const reads = outage.reads
  for (let i=0; i<3; i++) await f.req('game.get')
  await party([buddy, f.outgoing.uid])
  assert.equal(outage.reads, reads)
  await party([buddy])
  await t.waitFor(() => assert.equal(outage.writes.length, 2))
  assert.deepEqual(Object.keys(outage.writes[1]), ['party'])
  await f.req('profile.get')
  assert.equal(outage.writes.length, 2)
  outage.save = true
  assert.equal((await f.req('sync.now')).offline, true)
  const offlineReads = outage.reads
  await party([buddy, f.twin.uid])
  await f.req('game.get')
  assert.equal(outage.reads, offlineReads)
  assert.equal(outage.writes.length, 2)
  outage.save = false
  await f.req('sync.now')
  await t.waitFor(() => assert.equal(outage.writes.length, 3))
  assert.deepEqual(outage.trainer.party.map(p=>p.speciesId), [1,4])
})

test('manual sync refreshes a cached unverified token and claims when verification is complete', async t => {
  const f = await fixture(t, false)
  await f.req('account.signUp', { email: 'new@example.test', password: 'password' })
  assert.equal(f.db.calls.length, 0)
  assert.equal((await f.req('sync.now')).status, 'synced')
  assert.equal(f.db.sessionWrites.length, 2)
  await f.find('/lobby/A')
})

test('a failed verification-token refresh before the first claim remains retryable', async t => {
  const outage = {}, f = await fixture(t, false, outage)
  await f.req('account.signUp', { email: 'new@example.test', password: 'password' })
  outage.auth = 'denied'
  assert.equal((await f.req('sync.now')).status, 'error')
  assert.equal(f.db.calls.length, 0)
  outage.auth = 'online'
  await f.req('account.refresh')
  assert.equal((await f.req('sync.status')).status, 'synced')
  assert.equal(f.db.sessionWrites.length, 2)
})

test('an automatic token rotation that first sees verified starts the save without a panel confirmation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = await fixture(t, false, { shortToken: true })
  await f.req('account.signUp', { email: 'new@example.test', password: 'password' })
  assert.equal(f.db.calls.length, 0)
  t.mock.timers.tick(6000)
  assert.equal((await f.req('account.status')).verified, true)
  await f.find('/lobby/A')
  assert.equal((await f.req('sync.status')).status, 'synced')
  assert.equal(f.db.sessionWrites.length, 2)
})

for (const command of ['account.refresh', 'sync.now']) {
  test(command + ' retries a 403 startup hold and uploads the signed progress', async t => {
    const outage = { denyClaim: true }, f = await fixture(t, false, outage)
    await f.req('account.signIn', { email: 'verified@example.test', password: 'password' })
    assert.equal((await f.req('sync.status')).progressPaused, true)
    assert.equal(f.db.commits.length, 0)
    outage.denyClaim = false
    await f.req(command)
    const status = await f.req('sync.status')
    assert.equal(status.status, 'synced')
    assert.ok(!status.progressPaused)
    assert.equal(f.db.commits.length, 1)
  })
}

test('verification retries a denied backup even when the initial session claim already succeeded', async t => {
  const outage = {}, f = await fixture(t, false, outage)
  await f.req('account.signIn', { email: 'verified@example.test', password: 'password' })
  outage.denyClaim = true
  assert.equal((await f.req('sync.now')).status, 'error')
  outage.denyClaim = false
  await f.req('account.refresh')
  assert.equal((await f.req('sync.status')).status, 'synced')
  assert.equal(f.db.sessionWrites.length, 2, 'one claim and one upload touch')
})

test('cold offline token restoration keeps host activity and retries identity only on a backup', async t => {
  const outage = { auth:'offline' }, f = await fixture(t, true, outage)
  const status = await f.req('sync.status')
  assert.equal(status.offline, true)
  assert.equal(status.progressPaused, undefined)
  const before = (await f.req('game.get')).state.counters.tools
  await f.worker.hooks.fire('agent.tool.after', { agent:'codex', tool:'read', workspaceId:null, input:{} })
  assert.equal((await f.req('game.get')).state.counters.tools, before + 1)
  for (let i = 0; i < 3; i++) {
    assert.equal((await f.req('account.status')).error.code, 'OFFLINE')
    await assert.rejects(f.req('friends.list'), /오프라인에서는 멀티플레이/)
    await assert.rejects(f.req('multiplayer.connect'), /오프라인에서는 멀티플레이/)
  }
  assert.equal(f.wire.opened.length, 0)
  assert.equal(f.authCalls.length, 1)
  assert.equal(f.db.calls.length, 0)
  await f.req('sync.now')
  assert.equal(f.authCalls.length, 2)
  assert.equal(f.db.calls.length, 0)
  outage.auth = 'online'
  await f.req('sync.now')
  assert.equal(f.db.game().counters.tools, before + 1)
  assert.equal(f.authCalls.filter(url => url.includes('securetoken.')).length, 3)
  assert.equal((await f.req('sync.status')).offline, undefined)
  await f.find('/lobby/A')
})

test('offline host ticks and status reads make no cloud attempts between ordinary backup points', async t => {
  t.mock.timers.enable({ apis:['Date', 'setTimeout', 'setInterval'], now })
  const outage = { save:true }, f = await fixture(t, false, outage)
  await f.req('account.signIn', { email:'a@example.test', password:'password' })
  assert.equal(outage.attempts, 1)
  t.mock.timers.tick(30 * 60_000 - 1)
  await f.req('game.get')
  await f.req('sync.status')
  await f.req('account.status')
  assert.equal(outage.attempts, 1)
  t.mock.timers.tick(1)
  await t.waitFor(() => assert.equal(outage.attempts, 2))
  await prioritySave()
  assert.equal(outage.attempts, 3)
  await f.worker.deactivate()
  assert.equal(outage.attempts, 4)
})

test('a revoked refresh token on cold restore keeps the existing signed-out save and auth error', async t => {
  const f = await fixture(t, true, { auth:'revoked' })
  const status = await f.req('account.status')
  assert.equal(status.uid, null)
  assert.equal(status.error.code, 'INVALID_REFRESH_TOKEN')
  assert.equal((await f.req('sync.status')).status, 'local')
  assert.equal(f.db.calls.length, 0)
  assert.equal(f.wire.opened.length, 0)
})

test('sign-in with an unreachable Firestore keeps single-player active and blocks multiplayer until manual recovery', async t => {
  const outage = { save:true }, f = await fixture(t, false, outage)
  assert.equal(await f.req('account.signIn', { email:'a@example.test', password:'password' }), 'A')
  assert.ok((await f.req('sync.status')).offline)
  assert.equal((await f.req('account.status')).uid, 'A')
  await assert.rejects(f.req('trade.invite', { to:'B' }), /오프라인에서는 멀티플레이/)
  assert.equal(f.wire.opened.length, 0)
  await f.worker.hooks.fire('agent.tool.after', { agent:'codex', tool:'read', workspaceId:null, input:{} })
  outage.save = false
  await f.req('sync.now')
  assert.equal(f.db.game().counters.tools, 1)
  await f.find('/lobby/A')
})

test('restored account consumes a pending exchange, persists both halves before ack, and safely replays a lost ack', async t => {
  const f = await fixture(t, true)
  await t.waitFor(() => assert.equal(f.acks.length, 1))
  const [ack] = f.acks
  for (const state of [ack.local, ack.cloud]) {
    assert.equal(state.box[f.outgoing.uid], undefined)
    assert.equal(state.box[f.twin.uid].speciesId, 4)
    assert.deepEqual(state.multiplayer.appliedTrades, ['trade-1'])
    const received = state.box['p-' + f.started.nextId]
    assert.equal(received.speciesId, 65)
    assert.equal(received.friendship, 70)
    assert.deepEqual(received.origin, f.trade.received.origin)
    assert.ok(!state.party.includes(received.uid))
  }
  assert.equal(f.authCalls[0].includes('securetoken.'), true)
  const lobby = await f.find('/lobby/A'), room = await f.find('/room/' + roomId)
  assert.deepEqual(room.sent[0], { ...lobby.sent[0], sessionEpoch: 7 })
  assert.equal(f.httpCalls[0].init.headers['X-Device-Id'], lobby.sent[0].deviceId)
  assert.equal(f.httpCalls[0].init.headers.Authorization, 'Bearer ' + testToken('A'))
  const commits = f.db.commits.length
  room.emit(f.trade)
  await t.waitFor(() => assert.equal(f.acks.length, 2))
  assert.equal(f.db.commits.length, commits)
  assert.equal(f.acks[1].local.nextId, ack.local.nextId)
  room.emit({ ...f.trade, applied: true })
  assert.equal(room.readyState, 3)
  await assert.rejects(f.req('trade.claim', { confirm: false }))
  await f.req('trade.claim', { confirm: true })
  assert.ok(f.httpCalls.some(c => c.init.method === 'POST' && c.url.endsWith('/trades/claim') && JSON.parse(c.init.body).confirm))
})

test('a relay takeover pauses the game without a Firestore read and token refresh cannot reclaim the PC', async t => {
  const f = await fixture(t, false)
  await f.req('account.signIn', { email: 'e@example.test', password: 'password' })
  const lobby = await f.find('/lobby/A')
  await f.req('sync.now')
  const other = device(f.db)
  other.host.testDevice = 'laptop'
  other.host.testAccount = 'A'
  await other.save.startup()
  const calls = f.db.calls.length
  lobby.emit({ type: 'session.replaced' })
  await t.waitFor(async () => assert.equal((await f.req('sync.status')).status, 'displaced'))
  await f.req('account.refresh')
  await assert.rejects(f.req('multiplayer.connect'))
  assert.equal(f.db.calls.length, calls)
  assert.equal((await f.req('account.status')).replaced, true)
  assert.equal((await f.req('sync.reclaim')).progressPaused, undefined)
  assert.equal(f.db.sessionWrites.length, 4)
})

test('a relay rejecting a stone field releases the offer reservation and keeps the owned stones', async t => {
  const f = await fixture(t, false, { megaStones:['x'] })
  await f.req('account.signIn', { email:'e@example.test', password:'password' })
  const lobby = await f.find('/lobby/A')
  const otherRoom = '19e168d5-f59f-40ab-93e0-f0417bbbe28d'
  for (const id of [roomId,otherRoom]) {
    lobby.emit({type:'invite',status:'accepted',kind:'trade',roomId:id})
    const room = await f.find('/room/'+id)
    await f.req('trade.offer',{roomId:id,uid:f.outgoing.uid})
    assert.deepEqual(room.sent.at(-1).offer.megaStones,['x'])
    room.emit({type:'error',code:'invalid_snapshot',message:'invalid_snapshot'})
  }
  assert.equal(f.acks.length,0)
})

test('mounted panel commands authenticate without returning tokens and consume lobby, battle and live trade messages', async t => {
  const f = await fixture(t, false)
  assert.equal((await f.req('account.status')).uid, null)
  assert.equal(await f.req('account.signIn', { email: 'e@example.test', password: 'password' }), 'A')
  const lobby = await f.find('/lobby/A')
  assert.equal((await f.req('account.status')).online, true)
  await f.req('account.verify')
  assert.equal(await f.req('friends.lookup', { code: 'ABCD-EFGH' }), 'B')
  assert.equal(await f.req('profile.get', { uid: 'B' }), null)
  assert.ok(f.authCalls.at(-1).endsWith('/trainers/B'))
  assert.equal(await f.req('profile.get'), null)
  assert.ok(f.authCalls.at(-1).endsWith('/trainers/A'))
  await assert.rejects(f.req('profile.update', { look: { job: 'gym', variant: 42 }, lines: {} }))
  await f.req('battle.invite', { to: 'B', levelRule: 'fifty' })
  assert.deepEqual(lobby.sent.at(-1), { type: 'invite', kind: 'battle', to: 'B', rules: { levelRule: 'fifty' } })
  assert.equal((await f.req('account.status')).levelRule, 'fifty')
  await f.req('trade.invite', { to: 'B' })
  lobby.emit({ type: 'presence', friends: ['B'], page: 0, pages: 2 })
  lobby.emit({ type: 'presence', friends: ['C'], page: 1, pages: 2 })
  assert.deepEqual(await f.req('friends.presence'), ['B', 'C'])
  const invite = { type: 'invite', kind: 'battle', from: 'B', to: 'A', rules: { levelRule: 'fifty' }, roomId: battleId,
    status: 'invited', deadline: Date.now() + 60_000 }
  lobby.emit(invite)
  assert.deepEqual(await f.req('multiplayer.invites'), [invite])
  await f.req('battle.answer', { roomId: battleId, accept: true })
  assert.deepEqual(lobby.sent.at(-1), { type: 'invite.answer', roomId: battleId, accept: true })
  lobby.emit({ ...invite, status: 'accepted' })
  const battle = await f.find('/room/' + battleId)
  const room = { roomId: battleId }
  assert.deepEqual(await f.req('battle.current', room), turn)
  battle.emit({ ...turn, events: [{ kind: 'timeout', side: 'ally' }, { kind: 'guard', line: '방어했어요.' }] })
  battle.emit({ ...turn, events: [] })
  assert.deepEqual((await f.req('battle.current', room)).log, ['나 · 시간 초과', '방어했어요.'])
  await f.req('battle.team', { ...room, uids: [f.started.buddy, f.outgoing.uid, f.twin.uid] })
  assert.equal(battle.sent.at(-1).team.length, 3)
  assert.equal(battle.sent.at(-1).keyStone,false)
  assert.ok(battle.sent.at(-1).team.every(m => !('uid' in m) && m.ivs.length === 6))
  await assert.rejects(f.req('battle.move', { ...room, seq: 3, move: { type: 'replace', slot: 1 } }))
  await f.req('battle.move', { ...room, seq: 3, move: { type: 'attack', moveType: 'grass', mega: 'z' } })
  assert.deepEqual(battle.sent.at(-1).move,{type:'attack',moveType:'grass',mega:'z'})
  await f.req('battle.replace', { ...room, slot: 1 })
  await f.req('battle.auto', { ...room, enabled: true })
  await f.req('battle.forfeit', room)
  assert.deepEqual(battle.sent.slice(-4).map(m => m.type), ['battle.move', 'battle.replace', 'battle.auto', 'battle.forfeit'])
  const mega={kind:'mega',side:'ally',line:'메가진화!',incoming:{speciesId:448,mega:'z',megaArtId:10310}}
  battle.emit({ ...turn, seq:4, events:[mega] })
  battle.emit({ type: 'battle.end', reason: 'ko', result: 'lose' })
  const ended=await f.req('battle.current',room)
  assert.deepEqual(ended.log, ['나 · 시간 초과', '방어했어요.', '메가진화!'])
  assert.deepEqual(ended.finalTurn.events,[mega])
  assert.deepEqual(await f.req('records.get', { friendUid: 'B' }), { totals: {}, recent: [] })
  lobby.emit({ ...invite, kind: 'trade', status: 'accepted', roomId })
  const swap = await f.find('/room/' + roomId)
  await assert.rejects(f.req('trade.offer', { roomId, uid: f.started.buddy }))
  await f.req('trade.offer', { roomId, uid: f.outgoing.uid })
  assert.deepEqual(swap.sent.at(-1).offer, f.trade.offers.ally)
  swap.emit({ ...f.trade, status: 'offered', tradeId: null, received: null })
  await assert.rejects(f.req('trade.confirm', { roomId, revision: 1 }))
  await f.req('trade.confirm', { roomId, revision: 2 })
  assert.deepEqual(swap.sent.at(-1), { type: 'trade.confirm', revision: 2 })
  swap.emit(f.trade)
  await t.waitFor(() => assert.equal(f.acks.length, 1))
  await f.req('account.signOut')
  assert.equal(lobby.readyState, 3)
  assert.equal((await f.req('sync.status')).status, 'local')
  assert.deepEqual(await f.req('multiplayer.rooms'), { battle: [], trade: [] })
})

test('desk.snapshot mirrors live room frames, preserves same-turn events and delivers the final result once', async t => {
  const f = await fixture(t, false)
  await f.req('account.signIn', { email: 'e@example.test', password: 'password' })
  const lobby = await f.find('/lobby/A')
  lobby.emit({ type: 'invite', status: 'accepted', kind: 'battle', roomId: battleId })
  const room = await f.find('/room/' + battleId)
  const read = async () => (await f.req('desk.snapshot')).battle
  const opponent = { id: 'B', name: '보리', mode: 'friend', className: 'QA 엔지니어', look: { job: 'qa', variant: 2 },
    lines: { greeting: '반가워!', victory: '또 도전해!', defeat: '잘했어!' }, party: [] }
  const {trainer, ...fighters} = mockGame('battle-won').snapshot(0).battle
  const view = { ...fighters, id: battleId, mode: 'friend', opponentName: opponent.name, opponentClass: opponent.className,
    title: '친구 배틀', lastLine: opponent.lines.greeting }
  const start = { type: 'battle.start', seq: 0, view, opponent, phase: 'turn', deadline: now+30000, events: [{kind:'intro'}] }
  room.emit(start)
  const intro = await read()
  assert.deepEqual([intro.trainer.id, intro.trainer.variant, intro.lastLine, intro.deadline],
    ['qa', 2, '반가워!', start.deadline])
  assert.equal(intro.trainer.challengeLine, 'QA 엔지니어 보리가 승부를 걸어왔다!')
  const next = { type: 'battle.turn', seq: 1, view: { ...view, phase: 'turn', seq: 1, lastLine: '교체할 차례!' },
    phase: 'replace', deadline: now+15000, events: [{ kind: 'timeout', side: 'foe' }] }
  room.emit(next)
  room.emit({ ...next, events: [], submitted: true })
  const replacement = await read()
  assert.equal(replacement.deadline, next.deadline)
  assert.equal(replacement.selection, 'replace')
  assert.deepEqual(replacement.trainer, intro.trainer)
  assert.deepEqual(replacement.turn.events, [{ kind:'timeout', line:'보리 · 시간 초과' }])
  room.emit({ type: 'battle.end', result: 'win', reason: 'forfeit', opponent })
  const final = await read()
  assert.deepEqual([final.phase, final.seq, final.trainer.resultLine], ['won', 2, '잘했어!'])
  assert.ok(!('deadline' in final))
  assert.equal(await read(), null)
})

test('a failed or ambiguous local exchange stays pending without removing either twin', async t => {
  const f = await fixture(t, false)
  await f.req('account.signIn', { email: 'e@example.test', password: 'password' })
  const lobby = await f.find('/lobby/A')
  lobby.emit({ type: 'invite', status: 'accepted', kind: 'trade', roomId })
  const swap = await f.find('/room/' + roomId)
  const own = { ...f.trade.offers.ally }
  delete own.sourceUid
  delete own.receipt
  swap.emit({ ...f.trade, offers: { ...f.trade.offers, ally: own } })
  await t.waitFor(async () => assert.equal((await f.req('account.status')).error?.code, 'POKEMON_UNAVAILABLE'))
  assert.equal(f.acks.length, 0)
  const game = JSON.parse(f.host.data().storage['pokemon.save.v1']).data.game
  assert.ok(game.box[f.outgoing.uid] && game.box[f.twin.uid])
  assert.equal(game.nextId, f.started.nextId)
})

test('a training member cannot be submitted to a room, confirmed from an earlier offer or removed on delivery', async t => {
  const f = await fixture(t, false, { training: true })
  await f.req('account.signIn', { email: 'e@example.test', password: 'password' })
  const lobby = await f.find('/lobby/A')
  lobby.emit({ type: 'invite', status: 'accepted', kind: 'battle', roomId: battleId })
  const room = await f.find('/room/' + battleId)
  await assert.rejects(f.req('battle.team', { roomId: battleId, uids: [f.started.buddy, f.outgoing.uid, f.twin.uid] }), /포켓몬을 확인/)
  assert.ok(!room.sent.some(msg => msg.type === 'team'))
  lobby.emit({ type: 'invite', status: 'accepted', kind: 'trade', roomId })
  const swap = await f.find('/room/' + roomId)
  await assert.rejects(f.req('trade.offer', { roomId, uid: f.outgoing.uid }), /포켓몬을 확인/)
  swap.emit({ ...f.trade, status: 'offered', tradeId: null, received: null })
  await assert.rejects(f.req('trade.confirm', { roomId, revision: f.trade.revision }), /포켓몬을 확인/)
  assert.ok(!swap.sent.some(msg => msg.type === 'trade.offer' || msg.type === 'trade.confirm'))
  swap.emit(f.trade)
  await t.waitFor(async () => assert.equal((await f.req('account.status')).error?.code, 'POKEMON_UNAVAILABLE'))
  assert.equal(f.acks.length, 0)
  assert.ok(JSON.parse(f.host.data().storage['pokemon.save.v1']).data.game.box[f.outgoing.uid])
})

test('a committed exchange follows the original boxed member through local evolution', async () => {
  const catalog = await readCatalog()
  const game = transition(createGame(now), { type: 'starter', speciesId: 1 }, catalog, now, () => .5)
  const original = addPokemon(game, 4, 15, now), own = tradeOffer(game, original.uid)
  const received = { ...own, speciesId: 7, origin: { trainer: 'Bob', tradedAt: now } }
  const trade = { status: 'committed', tradeId: 'evolved-locally', offers: { ally: own }, received }
  original.speciesId = 5
  const next = applyCommittedTrade(game, trade, catalog)
  assert.equal(next.box[original.uid], undefined)
  assert.equal(next.box['p-' + game.nextId].speciesId, 7)
  original.speciesId = 25
  assert.throws(() => applyCommittedTrade(game, trade, catalog), { code: 'POKEMON_UNAVAILABLE' })
})

test('a failed signed write leaves the ledger unacknowledged and a pending retry repairs it', async t => {
  const f = await fixture(t, false)
  await f.req('account.signIn', { email: 'e@example.test', password: 'password' })
  const lobby = await f.find('/lobby/A')
  lobby.emit({ type: 'invite', status: 'accepted', kind: 'trade', roomId })
  const room = await f.find('/room/' + roomId)
  f.failWrites(true)
  room.emit(f.trade)
  await t.waitFor(async () => assert.equal((await f.req('account.status')).error?.roomId, roomId))
  assert.equal(f.acks.length, 0)
  const before = JSON.parse(f.host.data().storage['pokemon.save.v1']).data.game
  assert.ok(before.box[f.outgoing.uid])
  assert.equal(before.nextId, f.started.nextId)
  f.failWrites(false)
  f.markPending()
  await f.req('trade.pending')
  await t.waitFor(() => assert.equal(f.acks.length, 1))
  assert.deepEqual(f.acks[0].cloud.multiplayer.appliedTrades, ['trade-1'])
})

test('relay repeats hello with rotated tokens, reconnects with the epoch, and stops after displacement', async t => {
  const time = Date.now()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: time })
  const jwt = exp => 'x.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.x'
  const client = createMultiplayer(memory(), { config, fetch: async url => Response.json(url.includes('securetoken.') ?
    { ...restored, id_token: jwt(time / 1000 + 3605) } : { ...signed, expiresIn: '65', idToken: jwt(time / 1000 + 65) }) })
  await client.signIn('a@b.test', 'password')
  const socketsSeen = sockets(), seen = []
  const relay = connectRelay(client, (_room, msg) => seen.push(msg), { baseUrl: 'http://localhost:8787', socket: socketsSeen.socket })
  t.after(() => relay.close())
  const flush = () => new Promise(resolve => setImmediate(resolve))
  await flush()
  const first = socketsSeen.opened[0]
  first.emit({ type: 'session.ready', sessionEpoch: 8, deviceId: first.sent[0].deviceId })
  relay.joinRoom(roomId)
  await flush()
  const room = socketsSeen.opened[1]
  room.emit(turn)
  t.mock.timers.tick(35_000)
  await flush()
  assert.equal(first.sent.length, 2)
  assert.equal(room.sent.length, 2)
  assert.notEqual(first.sent[0].token, first.sent[1].token)
  room.close(1006)
  assert.equal(relay.reconnectUntil(roomId), Date.now() + 60_000)
  t.mock.timers.tick(500)
  await flush()
  assert.equal(socketsSeen.opened[2].sent[0].sessionEpoch, 8)
  socketsSeen.opened[2].emit(turn)
  assert.equal(relay.reconnectUntil(roomId), null)
  first.close(1006)
  t.mock.timers.tick(500)
  await flush()
  const next = socketsSeen.opened.at(-1)
  assert.deepEqual(next.sent[0], { ...first.sent[1], sessionEpoch: 8 })
  next.emit({ type: 'session.replaced' })
  t.mock.timers.tick(120_000)
  await flush()
  assert.equal(socketsSeen.opened.length, 4)
  assert.ok(relay.signal.aborted)
  assert.equal(seen.at(-1).type, 'session.replaced')
})
