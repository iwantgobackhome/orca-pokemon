import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createDirectory, createVerifier } from '../src/firebase'
import { maxBytes, parseFrame } from '../src/protocol'
import { offer, team } from '../src/validation'
import { member, offer as good } from './fixtures'

const project = 'demo', now = 1_750_000_000_000, seconds = now / 1000
const claims = { aud: project, iss: 'https://securetoken.google.com/demo', exp: seconds + 3600,
  iat: seconds, auth_time: seconds, sub: 'alice', email_verified: true }
const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
let keys: CryptoKeyPair, publicKey: JsonWebKey
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
const json = (v: unknown) => encode(new TextEncoder().encode(JSON.stringify(v)))
async function token(change = {}, header = {}) {
  const prefix = json({ kid: 'one', alg: 'RS256', ...header }) + '.' + json({ ...claims, ...change })
  return prefix + '.' + encode(new Uint8Array(await crypto.subtle.sign(alg, keys.privateKey, new TextEncoder().encode(prefix))))
}
beforeAll(async () => {
  keys = await crypto.subtle.generateKey({ ...alg, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']) as CryptoKeyPair
  publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey) as JsonWebKey
})
function verifier() {
  const request = vi.fn(async () => Response.json({ keys: [{ ...publicKey, kid: 'one' }] }, { headers: { 'cache-control': 'max-age=60' } }))
  return { verify: createVerifier(request, () => now), request }
}
describe('Firebase ID tokens', () => {
  it('imports only the requested kid and drops previously imported keys at JWKS expiry', async () => {
    let clock = now
    const changed = await crypto.subtle.generateKey({ ...alg, modulusLength:2048, publicExponent:new Uint8Array([1,0,1]) },true,['sign','verify']) as CryptoKeyPair
    const replacement = await crypto.subtle.exportKey('jwk', changed.publicKey) as JsonWebKey
    let current = publicKey
    const upstream = vi.fn(async () => Response.json({keys:[{ ...current,kid:'one' }, {kty:'RSA',kid:'unused'}]},
      {headers:{'cache-control':'max-age=60'}}))
    const verify = createVerifier(upstream, () => clock), jwt = await token()
    await Promise.all([verify(jwt,project),verify(jwt,project)])
    await expect(verify(await token({}, {kid:'unused'}),project)).rejects.toThrow()
    expect(upstream).toHaveBeenCalledTimes(1)
    current = replacement
    clock += 61000
    await expect(verify(jwt,project)).rejects.toThrow()
    const unsigned = jwt.slice(0,jwt.lastIndexOf('.'))
    const rotated = unsigned+'.'+encode(new Uint8Array(await crypto.subtle.sign(alg,changed.privateKey,new TextEncoder().encode(unsigned))))
    await expect(verify(rotated,project)).resolves.toMatchObject({uid:'alice'})
    expect(upstream).toHaveBeenCalledTimes(2)
  })
  it('verifies a local RS256 key and shares its cached JWKS across callers', async () => {
    const { verify, request } = verifier()
    const jwt = await token()
    expect(await Promise.all([verify(jwt, project), verify(jwt, project)])).toEqual(Array(2).fill({ uid: 'alice', expires: claims.exp * 1000 }))
    expect(request).toHaveBeenCalledTimes(1)
  })
  it.each([{ exp: seconds }, { iat: seconds + 1 }, { auth_time: seconds + 1 }, { aud: 'another' },
    { iss: 'other' }, { email_verified: false }, { email_verified: 'true' }, { sub: '' }])('rejects invalid claims %j', async change => {
    await expect(verifier().verify(await token(change), project)).rejects.toThrow('unauthorized')
  })
  it('rejects an unknown key, wrong algorithm, modified payload and malformed JWT', async () => {
    const { verify } = verifier()
    const [h,,s] = (await token()).split('.')
    for (const jwt of [await token({}, { kid: 'absent' }), await token({}, { alg: 'HS256' }),
      h + '.' + json({ ...claims, sub: 'bob' }) + '.' + s, 'bad']) await expect(verify(jwt, project)).rejects.toThrow()
  })
})
it('reads the named Firestore friendship under the caller credential and fails closed', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 404 }))
  const directory = createDirectory(request)
  await expect(directory.isFriend(project, 'alice', 'bob', 'id-token')).resolves.toBe(false)
  expect(request).toHaveBeenCalledWith('https://firestore.googleapis.com/v1/projects/demo/databases/(default)/documents/trainers/alice/friends/bob',
    { headers: { Authorization: 'Bearer id-token' } })
  request.mockResolvedValueOnce(new Response(null, { status: 200 }))
  await expect(directory.isFriend(project, 'alice', 'bob', 'id-token')).resolves.toBe(true)
})
it('validates actual species, forms, IVs, levels, friendship, trade fields and UTF-8 bytes', () => {
  for (const bad of [{ level: 0 }, { level: 101 }, { speciesId: 99999 }, { form: 'bad' }, { ivs: [0, 0, 0, 0, 0, 32] },
    { ivs: [0] }, { friendship: 256 }, { shiny: 1 }, { uid: 'local' }]) {
    expect(() => team([{ ...member, ...bad }, member, member])).toThrow()
  }
  expect(() => team([member])).toThrow()
  for (const bad of [{ ball: 'master' }, { caughtAt: -2 }, { exp: 0.5 }, { level: 100, exp: 1 },
    { ball: ['ball'] }, { encrypted: true }]) expect(() => offer({ ...good, ...bad })).toThrow()
  expect(offer(good)).toEqual(good)
  expect(() => parseFrame(JSON.stringify({ type: 'x', v: '포'.repeat(maxBytes / 2) }))).toThrow('message_too_large')
})
it('reads both nested appearance maps from the authenticated Firestore trainer document', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ fields: {
    name: { stringValue: 'Alice' }, look: { mapValue: { fields: { job: { stringValue: 'ios' }, variant: { integerValue: '2' } } } },
    title: { stringValue: '빌드 장인' },
    lines: { mapValue: { fields: { greeting: { stringValue: '안녕!' }, victory: { stringValue: 'a'.repeat(31) } } } },
  } }))
  const profile = await createDirectory(request).profile(project, 'alice', 'user-token')
  expect(new URL(request.mock.calls[0][0]).searchParams.getAll('mask.fieldPaths')).toContain('title')
  expect(profile.title).toBe('빌드 장인')
  expect(request.mock.calls[0][1]).toEqual({ headers: { Authorization: 'Bearer user-token' } })
  expect(profile).toMatchObject({ uid: 'alice', name: 'Alice', look: { job: 'ios', variant: 2 }, lines: { greeting: '안녕!' } })
  expect(profile.lines.victory.length).toBeLessThanOrEqual(30)
})
