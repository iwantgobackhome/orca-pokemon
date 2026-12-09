import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, beforeEach, test } from 'node:test'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { createMockUserToken } from '@firebase/util'
import { firestore as saveStore, RemoteChanged } from '../src/save/firestore.ts'
import { createGame, validateGame } from '../src/engine/index.ts'
import { createMultiplayer } from '../src/multiplayer/index.ts'
import { hallDay, hallRankScore } from '../src/engine/battle/hall.ts'
import {
  collection, deleteDoc, deleteField, doc, getDoc, getDocs, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore'

import { frozenRules } from '../server/scripts/freeze-receipts.mjs'

let env
before(async () => {
  const port = Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) ?? 8080)
  env = await initializeTestEnvironment({
    projectId: 'demo-orca-pokemon',
    firestore: { host: '127.0.0.1', port, rules: await readFile(new URL('firestore.rules', import.meta.url), 'utf8') },
  })
})
beforeEach(async () => env.clearFirestore())
after(async () => env?.cleanup())

const aliceCode = 'ABCD-EFGH', bobCode = 'K7QM-2XPA'
const look = { job: 'frontend', variant: 1 }
const lines = { greeting: '안녕!', victory: '이겼다!', defeat: '다음에 만나!' }
const dbFor = (uid, verified = true) => env.authenticatedContext(uid, { email_verified: verified }).firestore()
test('cutover rules keep owner reads and freeze root and chunk create/update/delete',async()=>{
  const [host,port]=(process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  const source=await readFile(new URL('./firestore.rules',import.meta.url),'utf8')
  const freeze=await initializeTestEnvironment({projectId:'demo-receipt-freeze',firestore:{host,port:Number(port),rules:frozenRules(source)}})
  try {
    const db=freeze.authenticatedContext('alice',{email_verified:true}).firestore()
    const root={format:'orca-pokemon/save/v1',layout:'inline',digest:'f'.repeat(64),deviceId:'pc',savedAt:1,size:1,payload:'eA=='}
    const chunk={index:0,hash:'f'.repeat(64),data:'eA=='}
    await freeze.withSecurityRulesDisabled(async c=>{
      await setDoc(doc(c.firestore(),'saves/alice'),root)
      await setDoc(doc(c.firestore(),'saves/alice/chunks/0'),chunk)
    })
    for(const path of ['saves/alice','saves/alice/chunks/0']) {
      await assertSucceeds(getDoc(doc(db,path)))
      await assertFails(deleteDoc(doc(db,path)))
    }
    await assertFails(updateDoc(doc(db,'saves/alice'),{savedAt:2}))
    await assertFails(updateDoc(doc(db,'saves/alice/chunks/0'),{data:'eQ=='}))
    await assertFails(setDoc(doc(db,'saves/alice/chunks/1'),{...chunk,index:1}))
    const bob=freeze.authenticatedContext('bob',{email_verified:true}).firestore()
    await assertFails(setDoc(doc(bob,'saves/bob'),root))
  } finally {await freeze.cleanup()}
})
test('Hall entries are public to verified players, receipts belong to defenders, and all client writes are denied', async () => {
  const main='hallOfFame/alice', receipt=main+'/results/1_bob'
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore()
    await setDoc(doc(db,main),{wins:1,losses:0,version:1})
    await setDoc(doc(db,receipt),{challenger:'bob',defended:true,seq:1})
  })
  for (const db of [dbFor('alice'),dbFor('bob')]) {
    await assertSucceeds(getDoc(doc(db,main)))
    await assertSucceeds(getDocs(collection(db,'hallOfFame')))
    await assertSucceeds(getDoc(doc(db,'hallMeta/today')))
    await assertFails(getDocs(collection(db,'hallMeta')))
    await assertFails(setDoc(doc(db,'hallMeta/today'),{day:'2026-12-02',entries:'[]'}))
    await assertFails(updateDoc(doc(db,main),{rankScore:999999,defenses:99}))
    for (const path of [main,receipt,main+'/results/1_other','hallOfFame/other']) {
      await assertFails(setDoc(doc(db,path),{wins:10}))
      await assertFails(deleteDoc(doc(db,path)))
    }
  }
  await assertSucceeds(getDoc(doc(dbFor('alice'),receipt)))
  await assertFails(getDoc(doc(dbFor('bob'),receipt)))
  await assertFails(getDocs(collection(dbFor('bob'),main+'/results')))
  for (const db of [dbFor('alice',false),env.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(db,main)))
    await assertFails(getDoc(doc(db,'hallMeta/today')))
    await assertFails(getDoc(doc(db,receipt)))
  }
})
function register(db, uid, code, name = '트레이너', extra = {}) {
  const batch = writeBatch(db)
  batch.set(doc(db, 'friendCodes', code), { uid })
  batch.set(doc(db, 'trainers', uid), { name, friendCode: code, createdAt: serverTimestamp(), showcase: [], look, lines, ...extra })
  return batch.commit()
}
function invite(db, from = 'alice', to = 'bob', extra = {}) {
  return setDoc(doc(db, 'friendRequests', from + '_' + to), { from, to, status: 'pending', createdAt: serverTimestamp(), ...extra })
}
async function players(pending = false) {
  const alice = dbFor('alice'), bob = dbFor('bob'), other = dbFor('third')
  await register(alice, 'alice', aliceCode)
  await register(bob, 'bob', bobCode)
  if (pending) await invite(alice)
  return { alice, bob, other }
}
function accept(db, edges = [['alice', 'bob'], ['bob', 'alice']], extra = {}) {
  const batch = writeBatch(db)
  batch.update(doc(db, 'friendRequests/alice_bob'), { status: 'accepted', ...extra })
  for (const [owner, other] of edges) batch.set(doc(db, 'trainers', owner, 'friends', other), { since: serverTimestamp() })
  return batch.commit()
}

test('only the verified session owner can read or claim, and takeover advances exactly one epoch', async () => {
  const db = dbFor('alice'), path = doc(db, 'sessions/alice')
  const lease = (deviceId = 'pc', epoch = 1) => ({ deviceId, epoch, claimedAt: serverTimestamp() })
  for (const denied of [dbFor('bob'), dbFor('alice', false), env.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(doc(denied, 'sessions/alice')))
    await assertFails(setDoc(doc(denied, 'sessions/alice'), lease()))
  }
  for (const data of [lease('', 1), lease('pc', 2), { ...lease(), claimedAt: Timestamp.fromMillis(0) },
    { ...lease(), extra: true }]) await assertFails(setDoc(path, data))
  await assertSucceeds(setDoc(path, lease()))
  await assertSucceeds(getDoc(path))
  await assertSucceeds(setDoc(path, lease()))
  for (const data of [lease('pc', 2), lease('other', 1), lease('other', 3)]) await assertFails(setDoc(path, data))
  await assertSucceeds(setDoc(path, lease('other', 2)))
  await assertFails(getDocs(collection(db, 'sessions')))
  await assertFails(deleteDoc(path))
})

test('profile and unique code are claimed together by their verified owner', async () => {
  const alice = dbFor('alice'), bob = dbFor('bob')
  await assertFails(register(env.unauthenticatedContext().firestore(), 'alice', aliceCode))
  await assertFails(register(dbFor('alice', false), 'alice', aliceCode))
  await assertFails(register(bob, 'alice', aliceCode))
  await assertFails(setDoc(doc(alice, 'friendCodes', aliceCode), { uid: 'alice' }))
  await assertFails(setDoc(doc(alice, 'trainers/alice'), { name: '트레이너', friendCode: aliceCode, createdAt: serverTimestamp(), showcase: [] }))
  await assertSucceeds(register(alice, 'alice', aliceCode))
  await assertFails(register(bob, 'bob', aliceCode))
  assert.equal((await getDoc(doc(bob, 'trainers/bob'))).exists(), false)
  await assertFails(updateDoc(doc(alice, 'friendCodes', aliceCode), { uid: 'bob' }))
  await assertFails(deleteDoc(doc(alice, 'friendCodes', aliceCode)))
  await assertFails(setDoc(doc(alice, 'friendCodes', bobCode), { uid: 'alice' }))
})

test('profile schema enforces name, immutable fields and up to three showcase entries', async () => {
  const alice = dbFor('alice')
  for (const name of ['가', '가'.repeat(13)]) await assertFails(register(alice, 'alice', aliceCode, name))
  for (const code of ['ABCD-0FGH', 'ABCD-OF1I', 'ABCDEFGH']) await assertFails(register(alice, 'alice', code))
  await assertFails(register(alice, 'alice', aliceCode, '유저', { createdAt: Timestamp.fromMillis(0) }))
  await assertSucceeds(register(alice, 'alice', aliceCode, '가'.repeat(12)))
  const path = doc(alice, 'trainers/alice')
  await assertSucceeds(updateDoc(path, { name: '유저', showcase: [{ speciesId: 25 }] }))
  for (const patch of [{ name: '가' }, { friendCode: bobCode }, { createdAt: serverTimestamp() }, { admin: true }, { showcase: [1, 2, 3, 4] }]) {
    await assertFails(updateDoc(path, patch))
  }
  await assertFails(updateDoc(doc(dbFor('bob'), 'trainers/alice'), { name: '수정' }))
  await assertFails(deleteDoc(path))
})

test('verified users can get public profiles and codes by ID, and nobody can enumerate them', async () => {
  const { alice, bob } = await players()
  await assertSucceeds(getDoc(doc(alice, 'trainers/alice')))
  await assertSucceeds(getDoc(doc(bob, 'trainers/alice')))
  const unverified = dbFor('alice', false), guest = env.unauthenticatedContext().firestore()
  for (const db of [unverified, guest]) await assertFails(getDoc(doc(db, 'trainers/alice')))
  for (const db of [alice, bob, unverified, guest]) await assertFails(getDocs(collection(db, 'trainers')))
  await assertSucceeds(getDoc(doc(bob, 'friendCodes', aliceCode)))
  await assertFails(getDocs(collection(bob, 'friendCodes')))
  await assertFails(getDoc(doc(dbFor('bob', false), 'friendCodes', aliceCode)))
})

test('a cosmetic title can be omitted, set or removed only by the owner', async () => {
  const alice = dbFor('alice'), path = doc(alice, 'trainers/alice')
  await assertSucceeds(register(alice, 'alice', aliceCode, '봄날', { title: '도감 연구원' }))
  await assertSucceeds(updateDoc(path, { title: '가'.repeat(24) }))
  for (const title of [25, null, '', '   ', '가'.repeat(25)]) await assertFails(updateDoc(path, { title }))
  await assertFails(updateDoc(doc(dbFor('bob'), 'trainers/alice'), { title: '도구 탐험가' }))
  await assertSucceeds(updateDoc(path, { title: deleteField() }))
  assert.equal((await getDoc(path)).data().title, undefined)
})

test('public stats and all six party slots enforce bounds, public fields and ownership', async () => {
  const { alice, bob } = await players()
  const path = doc(alice, 'trainers/alice')
  const stats = { badges:8, championWins:4, legendsDefeated:3, dexCaught:1025, shinyCaught:12, anonymousWins:2, achievementsEarned:32 }
  const member = { speciesId:774, level:100, shiny:true, form:'코어의 모습', buddy:true }
  const party = [member, ...Array(5).fill({ speciesId:6, level:1, megaCapable:true })]
  const full = Array.from({length:6}, (_,i) => ({ ...member, buddy:i===0, megaCapable:false }))
  await assertSucceeds(register(dbFor('full'), 'full', 'ABCD-PQRS', '여름', { title:'리그 챔피언', party:full, stats }))
  await assertSucceeds(updateDoc(path, { stats, party }))
  assert.deepEqual((await getDoc(doc(bob, 'trainers/alice'))).data().party, party)
  await assertFails(updateDoc(doc(bob, 'trainers/alice'), { stats, party:[] }))
  for (const invalid of [null, { badges:1 }, { ...stats, badges:9 }, { ...stats, championWins:-1 },
    { ...stats, legendsDefeated:1.5 }, { ...stats, shinyCaught:'2' }, { ...stats, dexCaught:1026 },
    { ...stats, anonymousWins:false }, { ...stats, achievementsEarned:33 }, { ...stats, private:0 }])
    await assertFails(updateDoc(path, { stats:invalid }))
  for (const invalid of [Array(7).fill(member), {}, ['private'], [{ level:1 }], [{ ...member, speciesId:0 }],
    [{ ...member, level:101 }], [{ ...member, form:'닉네임' }], [{ ...member, shiny:1 }], [{ ...member, buddy:'yes' }],
    [{ ...member, megaCapable:1 }], [...party.slice(0,5), { ...member, ivs:[31,31,31,31,31,31] }]])
    await assertFails(updateDoc(path, { party:invalid }))
  const dex = JSON.parse(await readFile(new URL('../data/pokedex.json',import.meta.url),'utf8'))
  const appearances = dex.flatMap(s=>[...(s.forms ?? []), ...(s.regionalForms ?? [])]
    .map(f=>({...member, speciesId:s.id, form:f.name})))
  for (let start=0;start<appearances.length;start+=6) {
    await assertSucceeds(updateDoc(path, {party:appearances.slice(start,start+6)}))
  }
  await assertFails(updateDoc(path, { party:[{...appearances[0], speciesId:1}] }))
  await assertSucceeds(updateDoc(path, { party:[] }))
})

test('appearance accepts every catalog job and checks outfit and all three lines', async () => {
  const { alice } = await players()
  const path = doc(alice, 'trainers/alice')
  const catalog = JSON.parse(await readFile(new URL('../data/trainer-art.json', import.meta.url), 'utf8'))
  for (const job of Object.keys(catalog.jobs)) await assertSucceeds(updateDoc(path, { look: { job, variant: 2 } }))
  for (const patch of [{ look: { job: 'champion', variant: 0 } }, { look: { ...look, variant: 3 } },
    { look: { ...look, extra: true } }, { lines: { ...lines, defeat: '' } }, { lines: { ...lines, greeting: '가'.repeat(31) } },
    { lines: { greeting: '안녕' } }]) await assertFails(updateDoc(path, patch))
  await assertSucceeds(updateDoc(path, { lines: { ...lines, victory: '가'.repeat(30) } }))
})

const hash = 'ab'.repeat(32)
const save = { format: 'orca-pokemon/save/v1', layout: 'inline', digest: hash, deviceId: 'test-pc',
  savedAt: 1700000000000, size: 3, payload: 'QUJD' }
const chunk = { index: 0, hash, data: 'QUJD' }

test('owner can touch the active session atomically with a save; invalid lease changes reject both writes', async () => {
  const db = dbFor('alice'), session = doc(db, 'sessions/alice'), head = doc(db, 'saves/alice')
  await setDoc(session, { deviceId: 'pc', epoch: 1, claimedAt: serverTimestamp() })
  function backup(deviceId, epoch, savedAt) {
    const batch = writeBatch(db)
    batch.update(session, { deviceId, epoch, claimedAt: serverTimestamp() })
    batch.set(head, { ...save, deviceId, savedAt })
    return batch.commit()
  }
  await assertSucceeds(backup('pc', 1, 100))
  for (const [deviceId, epoch] of [['pc', 2], ['other', 1], ['other', 3]]) {
    await assertFails(backup(deviceId, epoch, 200))
  }
  assert.equal((await getDoc(head)).data().savedAt, 100)
  assert.equal((await getDoc(session)).data().epoch, 1)
})

test('saves and chunks allow only verified owner reads, writes and cleanup', async () => {
  const alice = dbFor('alice')
  for (const [path, data] of [['saves/alice', save], ['saves/alice/chunks/0', chunk]]) {
    await assertSucceeds(setDoc(doc(alice, path), data))
    await assertSucceeds(getDoc(doc(alice, path)))
    for (const db of [dbFor('alice', false), dbFor('bob'), env.unauthenticatedContext().firestore()]) {
      await assertFails(getDoc(doc(db, path)))
      await assertFails(setDoc(doc(db, path), data))
      await assertFails(deleteDoc(doc(db, path)))
    }
    await assertSucceeds(deleteDoc(doc(alice, path)))
  }
})

test('inline save and chunk manifest enforce bounded, mutually exclusive document shapes', async () => {
  const path = doc(dbFor('alice'), 'saves/alice')
  await assertSucceeds(setDoc(path, { ...save, payload: 'A'.repeat(900000) }))
  for (const patch of [{ payload: 'A'.repeat(900001) }, { payload: '가'.repeat(100) }, { payload: '' },
    { extra: 'x' }, { chunks: [hash] }, { format: 1 }, { size: 4194305 }, { size: 0 }, { savedAt: 1.5 },
    { digest: 'bad' }, { deviceId: '' }, { deviceId: 'd'.repeat(65) }]) await assertFails(setDoc(path, { ...save, ...patch }))
  const { payload, ...meta } = save
  const manifest = { ...meta, layout: 'chunks', chunks: Array(8).fill(hash) }
  await assertSucceeds(setDoc(path, manifest))
  for (const patch of [{ payload }, { chunks: [] }, { chunks: Array(9).fill(hash) },
    { chunks: [...Array(7).fill(hash), 'bad'] }]) await assertFails(setDoc(path, { ...manifest, ...patch }))
})

test('chunk index, digest and ASCII payload limits apply before the parent exists', async () => {
  const db = dbFor('alice')
  await assertSucceeds(setDoc(doc(db, 'saves/alice/chunks/7'), { ...chunk, index: 7, data: 'A'.repeat(900000) }))
  for (const [id, patch] of [['0', { data: 'A'.repeat(900001) }], ['0', { data: '가' }], ['0', { hash: 'z'.repeat(64) }],
    ['0', { extra: true }], ['1', {}], ['8', { index: 8 }], ['00', {}]]) {
    await assertFails(setDoc(doc(db, 'saves/alice/chunks', id), { ...chunk, ...patch }))
  }
})

test('only the authenticated sender can address a different registered trainer; requests stay private', async () => {
  const { alice, bob, other } = await players()
  await assertFails(invite(bob))
  await assertFails(invite(alice, 'alice', 'alice'))
  await assertFails(invite(alice, 'alice', 'absent'))
  await assertFails(invite(alice, 'alice', 'bob', { status: 'accepted' }))
  await assertFails(invite(dbFor('alice', false)))
  await assertFails(setDoc(doc(alice, 'friendRequests/wrong'), { from: 'alice', to: 'bob', createdAt: serverTimestamp(), status: 'pending' }))
  await assertSucceeds(invite(alice))
  await assertFails(invite(bob, 'bob', 'alice'))
  await assertSucceeds(getDoc(doc(alice, 'friendRequests/alice_bob')))
  await assertSucceeds(getDocs(query(collection(bob, 'friendRequests'), where('to', '==', 'bob'))))
  await assertFails(getDoc(doc(other, 'friendRequests/alice_bob')))
  await assertFails(getDocs(collection(bob, 'friendRequests')))
})

test('only the recipient can accept, atomically establishing the two owner-readable friend records', async () => {
  const { alice, bob, other } = await players(true)
  await assertFails(accept(alice))
  await assertFails(accept(other))
  await assertFails(accept(dbFor('bob', false)))
  await assertFails(accept(bob, []))
  await assertFails(accept(bob, [['bob', 'alice']]))
  await assertFails(accept(bob, undefined, { from: 'third' }))
  await assertFails(setDoc(doc(bob, 'trainers/bob/friends/alice'), { since: serverTimestamp() }))
  await assertSucceeds(accept(bob))
  for (const [db, uid, friendUid] of [[alice, 'alice', 'bob'], [bob, 'bob', 'alice']]) {
    assert.equal((await getDocs(collection(db, 'trainers', uid, 'friends'))).docs[0].id, friendUid)
    await assertSucceeds(getDoc(doc(db, 'trainers', uid, 'friends', friendUid)))
    await assertFails(getDocs(collection(other, 'trainers', uid, 'friends')))
    await assertFails(getDoc(doc(dbFor(uid, false), 'trainers', uid, 'friends', friendUid)))
    await assertFails(updateDoc(doc(db, 'trainers', uid, 'friends', friendUid), { since: serverTimestamp() }))
  }
  await assertFails(setDoc(doc(other, 'trainers/third/friends/bob'), { since: serverTimestamp() }))
  await assertFails(invite(bob, 'bob', 'alice'))
})

test('decline is recipient-only and final, and grants no friendship', async () => {
  const { alice, bob, other } = await players(true)
  const decline = db => updateDoc(doc(db, 'friendRequests/alice_bob'), { status: 'declined' })
  await assertFails(decline(alice))
  await assertFails(decline(other))
  await assertSucceeds(decline(bob))
  await assertFails(accept(bob))
  assert.equal((await getDocs(collection(alice, 'trainers/alice/friends'))).empty, true)
  await assertFails(setDoc(doc(bob, 'trainers/bob/friends/alice'), { since: serverTimestamp() }))
})

function emulatorFetch(input, init) {
  const url = new URL(input)
  assert.equal(url.hostname, 'firestore.googleapis.com')
  const port = process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) ?? '8080'
  return fetch('http://127.0.0.1:' + port + url.pathname + url.search, init)
}
const projectId = 'demo-orca-pokemon'
async function clientFor(uid) {
  const store = new Map()
  const local = { get: async k => store.get(k) ?? null, set: async (k, v) => { store.set(k, v) }, delete: async k => { store.delete(k) } }
  const client = createMultiplayer({ storage: local, secrets: local }, { config: { projectId, apiKey: 'emulated' },
    fetch: async (input, init) => {
      const url = new URL(input)
      if (url.hostname === 'identitytoolkit.googleapis.com') {
        return Response.json({ localId: uid, refreshToken: 'local-secret', expiresIn: '3600',
          idToken: createMockUserToken({ sub: uid, email_verified: true }, projectId) })
      }
      return emulatorFetch(input, init)
    } })
  await client.signIn(uid + '@example.test', 'local-password')
  return client
}

test('Hall public pages survive timestamp ties; defense notices resume at the signed cursor',async()=>{
  const party=[1,4,7].map(speciesId=>({speciesId,level:50,friendship:70,ivs:[1,2,3,4,5,6]}))
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore(), batch=writeBatch(db)
    for(let i=0;i<10;i++){
      const uid='trainer-'+i
      const wins=i===9?1:5,losses=i===9?0:2
      const data={registeredAt:10,version:1,clears:1,wins,losses,defenses:wins+losses,rankScore:hallRankScore(wins,losses),
        snapshot:JSON.stringify({uid,name:'전당 '+i,look,lines,keyStone:false,party})}
      batch.set(doc(db,'hallOfFame',uid),data)
      if (i===2) batch.set(doc(db,'hallMeta/today'),{day:hallDay(Date.now()),entries:JSON.stringify([{uid,data}])})
    }
    for(let i=1;i<=3;i++) batch.set(doc(db,'hallOfFame/trainer-0/results/1_c'+i),{name:'도전자 '+i,defended:i!==2,seq:i})
    await batch.commit()
  })
  const trainer=await clientFor('trainer-0')
  const first=await trainer.hallRecent(), second=await trainer.hallRecent(first.at(-1))
  assert.equal(first.length,8)
  assert.equal(second.length,2)
  assert.equal(new Set([...first,...second].map(e=>e.uid)).size,10)
  const ranked=await trainer.hallRanking(), last=ranked.at(-1)
  assert.deepEqual(ranked.map(e=>e.uid),Array.from({length:8},(_,i)=>'trainer-'+i))
  assert.equal(last.rankScore,hallRankScore(last.wins,last.losses))
  assert.deepEqual((await trainer.hallRanking(last)).map(e=>e.uid),['trainer-8'])
  assert.deepEqual((await trainer.hallToday()).map(e=>e.uid),['trainer-2'])
  assert.deepEqual((await trainer.hallEntry('trainer-9')).party,party)
  assert.equal(await trainer.hallEntry('absent'),null)
  assert.deepEqual(await trainer.hallNotices('trainer-0',1),[
    {name:'도전자 2',defended:false,seq:2},{name:'도전자 3',defended:true,seq:3}])
})

test('production REST requests register profiles, deliver an inbox request, and list the accepted friendship on each side', async () => {
  const alice = await clientFor('rest-alice'), bob = await clientFor('rest-bob')
  const [a, b] = await Promise.all([alice.createProfile('봄날'), bob.createProfile('여름')])
  const stats = { badges:6, championWins:1, legendsDefeated:0, dexCaught:147, shinyCaught:3, anonymousWins:2, achievementsEarned:7 }
  const party = [{ speciesId:774, level:54, shiny:true, form:'코어의 모습', buddy:true }]
  await alice.updatePublicProfile(a.uid, { title:'도감 연구원', stats, party })
  assert.equal(await alice.sendFriendRequest(b.friendCode), b.uid)
  assert.equal((await bob.getProfile(a.uid)).name, '봄날')
  const [incoming] = await bob.listIncomingRequests()
  assert.deepEqual([incoming.from, incoming.name, incoming.look], [a.uid, a.name, a.look])
  assert.equal(incoming.title, '도감 연구원')
  assert.equal(incoming.titleTier, 'bronze')
  assert.deepEqual([incoming.stats, incoming.party], [stats, party])
  await bob.acceptFriendRequest(a.uid)
  await bob.acceptFriendRequest(a.uid)
  assert.deepEqual((await alice.listFriends()).map(f => [f.uid, f.name, f.look]), [[b.uid, b.name, b.look]])
  assert.deepEqual((await bob.listFriends()).map(f => f.uid), [a.uid])
  assert.deepEqual(await bob.listIncomingRequests(), [])
  await alice.updateAppearance({ job: 'pm', variant: 2 }, lines)
  assert.deepEqual((await alice.getProfile()).look, { job: 'pm', variant: 2 })
  assert.equal((await bob.listFriends())[0].title, '도감 연구원')
  await alice.updateTitle(a.uid, undefined)
  assert.equal((await bob.listFriends())[0].title, undefined)
  assert.deepEqual((await bob.listFriends())[0].party, party)
})

test('the multiplayer provider and installation ID can round-trip a save under the checked-in rules', async () => {
  const client = await clientFor('save-trainer')
  const store = saveStore(client, client.provider.uid(), emulatorFetch, new AbortController().signal, validateGame)
  const game = createGame(Date.now())
  assert.equal(await store.read(), null)
  await store.claim(async () => {})
  assert.equal(await store.checkSession(1), true)
  const written = await store.write(game, null)
  assert.deepEqual((await store.read()).game, game)
  const saved = await getDoc(doc(dbFor('save-trainer'), 'saves/save-trainer'))
  assert.equal(saved.data().deviceId, await client.deviceId())
  assert.equal(saved.data().digest, written.digest)
  assert.equal(await store.checkSession(1), true)
  const laptop = await clientFor('save-trainer')
  const second = saveStore(laptop, 'save-trainer', emulatorFetch, new AbortController().signal, validateGame)
  assert.deepEqual(await second.claim(async () => {}), { deviceId: await laptop.deviceId(), epoch: 2, takeover: true })
  const stale = structuredClone(game)
  stale.counters.tools++
  await assert.rejects(store.write(stale, written), RemoteChanged)
  assert.equal(await store.checkSession(1), false)
  assert.deepEqual((await second.read()).game, game)
})
