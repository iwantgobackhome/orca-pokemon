import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMultiplayer, sessionReplacedMessage } from '../src/multiplayer/index.ts'
import trainers from '../data/trainers.json' with { type: 'json' }
import { profileSummary, validStats, validParty } from '../src/multiplayer/profile.ts'
import { createGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { achievements } from '../src/engine/achievements.ts'
import legends from '../data/legends.json' with { type: 'json' }

const config = { apiKey: 'unit-key', projectId: 'demo-orca-pokemon' }
const signed = { localId: 'alice', idToken: 'id-a', refreshToken: 'refresh-a', expiresIn: '3600' }
const renewed = { user_id: 'alice', id_token: 'id-b', refresh_token: 'refresh-b', expires_in: '3600' }
const timestamp = '2026-11-30T00:00:00.000Z'
const str = stringValue => ({ stringValue })
const missing = () => Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 })
const denied = () => Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 })
const exists = () => Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 })

test('public summary counts caught species and exports only visible party fields in the first six slots', () => {
  const state = createGame(0)
  const members = [6, 150, 774, 4, 13, 25, 2].map((id, i) => addPokemon(state, id, 10+i, i))
  Object.assign(members[0], { megaStones:['x'], ivs:[1,2,3,4,5,6], origin:{ trainer:'private', tradedAt:9 }, nickname:'private' })
  members[1].encrypted = { takenAt:1234 }
  Object.assign(members[2], { shiny:true, form:'코어의 모습' })
  state.party = [members[2], members[1], members[0], ...members.slice(3)].map(p=>p.uid)
  state.keyStone = { unlockedAt:99 }
  Object.assign(state, { league:{ badges:7, clears:4 }, legend:{ defeated:['a','b'] }, anonymous:{ wins:5 },
    dex:{ 4:'seen', 6:'caught', 774:'caught' }, shinyDex:{ 25:'seen', 774:'caught' }, achievements:{ unlocked:{a:0,b:99} } })
  const { stats, party } = profileSummary(state)
  assert.deepEqual(stats, { badges:7, championWins:4, legendsDefeated:2, dexCaught:2, shinyCaught:1, anonymousWins:5, achievementsEarned:2 })
  assert.deepEqual(party, [{ speciesId:774, level:12, shiny:true, form:'코어의 모습' }, { speciesId:6, level:10, buddy:true, megaCapable:true },
    { speciesId:4, level:13 }, { speciesId:13, level:14 }, { speciesId:25, level:15 }])
  assert.ok(validParty(party) && validStats(stats))
  assert.ok(validStats({ ...stats, achievementsEarned:achievements.length, legendsDefeated:legends.filter(r=>r.pair!==undefined).length }))
  assert.equal(validStats({ ...stats, achievementsEarned:achievements.length + 1 }),false)
  delete members[1].encrypted
  assert.equal(profileSummary(state).party.length, 6)
})
const bobLook = { job:'backend', variant:2 }
const bobProfile = { fields: { name:str('솔바람'), friendCode:str('ABCD-EFGH'), createdAt:{ timestampValue:timestamp },
  showcase:{ arrayValue:{} }, look:{ mapValue:{ fields:{ job:str(bobLook.job), variant:{ integerValue:'2' } } } },
  lines:{ mapValue:{ fields:{ greeting:str('반가워요!'), victory:str('잘했어!'), defeat:str('다음에 또!') } } } } }
const codeDoc = uid => ({ fields: { uid: str(uid) } })
const pending = (from, to, status = 'pending') => ({ fields: { from: str(from), to: str(to), status: str(status), createdAt: { timestampValue: timestamp } } })
function store() {
  const items = new Map()
  return { items, get: async k => items.get(k) ?? null, set: async (k, v) => { items.set(k, v) }, delete: async k => { items.delete(k) } }
}
function fixture(host = { storage: store(), secrets: store() }) {
  const calls = [], replies = []
  const fetch = async (url, init) => {
    const call = { url: new URL(url), headers: init.headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }
    calls.push(call)
    assert.ok(replies.length, 'unexpected ' + url)
    const reply = replies.shift()
    const result = typeof reply === 'function' ? await reply(call) : reply
    return result instanceof Response ? result : Response.json(result)
  }
  const client = createMultiplayer(host, { config, fetch })
  return { host, client, calls, replies,
    async login() { replies.push(signed); await client.signIn('alice@example.test', 'password') },
    done() { assert.equal(replies.length, 0, 'unused mock responses') },
  }
}

test('signup sends verification, caches only the ID token in memory and rotates the secret on restoration', async () => {
  const f = fixture()
  assert.equal(f.client.provider.uid(), null)
  assert.equal(await f.client.restoreSession(), null)
  f.replies.push(signed, {}, {}, renewed)
  assert.equal(await f.client.signUp('alice@example.test', 'password'), 'alice')
  assert.deepEqual(f.calls[0].body, { email: 'alice@example.test', password: 'password', returnSecureToken: true })
  assert.equal(f.calls[0].url.href, 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=unit-key')
  assert.deepEqual(f.calls[1].body, { requestType: 'VERIFY_EMAIL', idToken: 'id-a' })
  assert.equal(f.calls[1].url.pathname, '/v1/accounts:sendOobCode')
  assert.equal(await f.client.provider.idToken(), 'id-a')
  assert.equal(f.client.provider.uid(), 'alice')
  assert.equal(f.client.provider.projectId, config.projectId)
  await f.client.sendVerificationEmail()
  assert.deepEqual([...f.host.secrets.items.values()], ['refresh-a'])
  assert.deepEqual([...f.host.storage.items.values()], [])
  assert.equal((await f.client.refreshIdToken()).idToken, 'id-b')
  assert.equal(f.calls[3].url.href, 'https://securetoken.googleapis.com/v1/token?key=unit-key')
  assert.equal(f.calls[3].body.toString(), 'grant_type=refresh_token&refresh_token=refresh-a')
  const reopened = fixture(f.host)
  reopened.replies.push(renewed)
  assert.deepEqual(await reopened.client.restoreSession(), { uid: 'alice', idToken: 'id-b' })
  assert.equal(reopened.calls[0].body.get('refresh_token'), 'refresh-b')
  await reopened.client.signOut()
  assert.equal(reopened.client.provider.uid(), null)
  assert.equal(f.host.secrets.items.size, 0)
  await assert.rejects(reopened.client.getSession(), { code: 'SIGNED_OUT' })
  f.done(); reopened.done()
})

test('concurrent callers share an automatic near-expiry refresh and logout wins over its result', async () => {
  const f = fixture()
  f.replies.push({ ...signed, expiresIn: '10' }, renewed)
  await f.client.signIn('alice@example.test', 'pw')
  assert.equal(f.calls[0].url.pathname, '/v1/accounts:signInWithPassword')
  const sessions = await Promise.all([f.client.getSession(), f.client.getSession()])
  assert.deepEqual(sessions[0], sessions[1])
  assert.equal(f.calls.length, 2)
  f.replies.push(renewed)
  await Promise.all([f.client.refreshIdToken(), f.client.signOut()])
  await assert.rejects(f.client.provider.idToken(), { code: 'SIGNED_OUT' })
  f.done()
})

test('auth errors use Korean messages and a failed mail send preserves a new account', async () => {
  const f = fixture()
  f.replies.push(Response.json({ error: { message: 'WEAK_PASSWORD : provider details' } }, { status: 400 }))
  await assert.rejects(f.client.signUp('a', 'b'), { code: 'WEAK_PASSWORD', message: '더 긴 비밀번호를 입력해 주세요.' })
  f.replies.push(signed, denied())
  await assert.rejects(f.client.signUp('a', 'b'), { code: 'VERIFICATION_EMAIL_FAILED' })
  assert.equal(await f.client.provider.idToken(), 'id-a')
  f.replies.push(() => { throw Error('provider detail') })
  await assert.rejects(f.client.refreshIdToken(), { code: 'NETWORK' })
  f.replies.push({ id_token: 'incomplete' })
  await assert.rejects(f.client.refreshIdToken(), { code: 'BAD_RESPONSE' })
  const offline = createMultiplayer(f.host, { config: { apiKey: '', projectId: '' }, fetch: assert.fail })
  await assert.rejects(offline.signIn('a', 'b'), { code: 'CONFIG' })
  f.done()
})

test('profile creates code and trainer atomically, retries a proven collision, and preserves an existing profile', async () => {
  const f = fixture()
  await assert.rejects(f.client.createProfile('가'), { code: 'INVALID_NAME' })
  await assert.rejects(f.client.createProfile('가'.repeat(13)), { code: 'INVALID_NAME' })
  await f.login()
  let profile, firstCode
  f.replies.push(missing(), ({ body }) => { firstCode = body.writes[0].update.name.split('/').pop(); return denied() }, missing(), codeDoc('other'),
    ({ url, headers, body }) => {
      assert.equal(url.pathname.split('/').pop(), 'documents:commit')
      assert.equal(headers.Authorization, 'Bearer id-a')
      const [claim, trainer] = body.writes
      const fields = trainer.update.fields
      assert.match(fields.friendCode.stringValue, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
      assert.equal(claim.update.name.split('/').pop(), fields.friendCode.stringValue)
      assert.equal(claim.update.fields.uid.stringValue, 'alice')
      assert.equal(fields.name.stringValue, '봄날')
      assert.ok(claim.currentDocument.exists === false && trainer.currentDocument.exists === false)
      assert.deepEqual(trainer.updateTransforms, [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }])
      const job = trainers.jobs.find(j => j.id === fields.look.mapValue.fields.job.stringValue)
      assert.deepEqual(fields.lines.mapValue.fields, Object.fromEntries(Object.entries(job.lines).map(([k, v]) => [k, str(v)])))
      profile = { fields: { ...fields, createdAt: { timestampValue: timestamp } } }
      return {}
    }, () => profile, () => profile)
  const result = await f.client.createProfile(' 봄날 ')
  assert.equal(result.name, '봄날')
  assert.equal(f.calls[4].url.pathname.split('/').pop(), firstCode)
  assert.deepEqual(await f.client.createProfile('새이름'), result)
  assert.deepEqual(result.showcase, [])
  assert.ok([0, 1, 2].includes(result.look.variant))
  await assert.rejects(f.client.updateAppearance({ job: 'legend', variant: 1 }, result.lines), { code: 'INVALID_LOOK' })
  await assert.rejects(f.client.updateAppearance(result.look, { ...result.lines, victory: '' }), { code: 'INVALID_LINES' })
  f.replies.push({})
  await f.client.updateAppearance({ job: 'pm', variant: 0 }, result.lines)
  assert.deepEqual(f.calls.at(-1).body.writes[0].updateMask.fieldPaths, ['look', 'lines'])
  await assert.rejects(f.client.updateAppearance(result.look, result.lines, '봄'), { code: 'INVALID_NAME' })
  f.replies.push({})
  await f.client.updateAppearance(result.look, result.lines, ' 가을 ')
  assert.deepEqual(f.calls.at(-1).body.writes[0].update.fields.name, { stringValue: '가을' })
  assert.deepEqual(f.calls.at(-1).body.writes[0].updateMask.fieldPaths, ['look', 'lines', 'name'])
  f.done()
})

test('profile creation propagates permission denial without spinning when the code is free', async () => {
  const f = fixture(); await f.login()
  f.replies.push(missing(), denied(), missing(), missing())
  await assert.rejects(f.client.createProfile('봄날'), { code: 'PERMISSION_DENIED' })
  f.done()
})

test('friend requests resolve a code, reject self/unknown codes, and tolerate repeated sends', async () => {
  const f = fixture(); await f.login()
  await assert.rejects(f.client.sendFriendRequest('0BCD-EFGH'), { code: 'INVALID_CODE' })
  f.replies.push(missing(), codeDoc('alice'), codeDoc('bob'), {}, codeDoc('bob'), exists(), pending('alice', 'bob'))
  await assert.rejects(f.client.sendFriendRequest('abcdefgh'), { code: 'UNKNOWN_CODE' })
  await assert.rejects(f.client.sendFriendRequest('abcdefgh'), { code: 'SELF_REQUEST' })
  assert.equal(await f.client.sendFriendRequest('abcd-efgh'), 'bob')
  assert.equal(f.calls[3].url.pathname.split('/').pop(), 'ABCD-EFGH')
  const write = f.calls[4].body.writes[0]
  assert.ok(write.update.name.endsWith('/friendRequests/alice_bob'))
  assert.deepEqual(write.update.fields, { from: str('alice'), to: str('bob'), status: str('pending') })
  assert.equal(write.currentDocument.exists, false)
  assert.equal(await f.client.sendFriendRequest('abcdefgh'), 'bob')
  f.done()
})

test('inbox query limits by recipient; acceptance creates both edges, decline only changes status', async () => {
  const f = fixture(); await f.login()
  f.replies.push([{ document: pending('bob', 'alice') }, { document: pending('old', 'alice', 'declined') }, { readTime: timestamp }], bobProfile, {}, {},
    exists(), pending('bob', 'alice', 'accepted'))
  assert.deepEqual((await f.client.listIncomingRequests()).map(r => [r.from,r.name,r.look]), [['bob','솔바람',bobLook]])
  assert.ok(f.calls[2].url.pathname.endsWith('/trainers/bob'))
  assert.equal(f.calls[1].body.structuredQuery.where.fieldFilter.field.fieldPath, 'to')
  await f.client.acceptFriendRequest('bob')
  const writes = f.calls[3].body.writes
  assert.deepEqual(writes.map(w => w.update.name.split('/documents/')[1]),
    ['friendRequests/bob_alice', 'trainers/bob/friends/alice', 'trainers/alice/friends/bob'])
  assert.deepEqual(writes[0].updateMask.fieldPaths, ['status'])
  assert.ok(writes.slice(1).every(w => w.currentDocument.exists === false && w.updateTransforms[0].fieldPath === 'since'))
  await f.client.declineFriendRequest('other')
  assert.equal(f.calls[4].body.writes.length, 1)
  assert.equal(f.calls[4].body.writes[0].update.fields.status.stringValue, 'declined')
  await f.client.acceptFriendRequest('bob')
  f.done()
})

test('friend list resolves each paginated edge to a public profile and keeps missing trainers visible', async () => {
  const f = fixture(); await f.login()
  const doc = uid => ({ name: 'trainers/alice/friends/' + uid, fields: { since: { timestampValue: timestamp } } })
  f.replies.push({ documents: [doc('bob')], nextPageToken: 'x/y+' }, { documents: [doc('kira')] }, bobProfile, missing(), {})
  assert.deepEqual(await f.client.listFriends(), [{ uid:'bob', since:timestamp, name:'솔바람', look:bobLook },
    { uid:'kira', since:timestamp, name:'알 수 없는 트레이너', look:null }])
  assert.ok(f.calls[2].url.pathname.endsWith('/trainers/alice/friends'))
  assert.equal(f.calls[2].url.searchParams.get('pageToken'), 'x/y+')
  assert.deepEqual(await f.client.listFriends(), [])
  f.done()
})

test('a displaced device closes both transports, stops reconnects, and shares its stable ID with saves', async () => {
  const f = fixture(); await f.login()
  const first = f.client.startMultiplayerSession()
  const [hello, deviceId] = await Promise.all([first.hello(3), f.client.deviceId()])
  assert.deepEqual(hello, { type: 'hello', token: 'id-a', protocol: 3, deviceId })
  assert.equal(await fixture(f.host).client.deviceId(), deviceId)
  assert.notEqual(await fixture().client.deviceId(), deviceId)
  first.handleServerMessage({ type: 'presence' })
  assert.equal(first.signal.aborted, false)
  first.handleServerMessage({ type: 'session.replaced' })
  assert.equal(first.signal.reason.message, sessionReplacedMessage)
  await assert.rejects(first.hello(3), { code: 'SESSION_REPLACED' })
  assert.equal(await f.client.provider.idToken(), 'id-a')
  const second = f.client.startMultiplayerSession()
  first.handleServerMessage({ type: 'session.replaced' })
  assert.deepEqual(await second.hello(3), hello)
  await f.client.signOut()
  assert.equal(second.signal.aborted, true)
  assert.equal(await f.client.deviceId(), deviceId)
  f.done()
})
