import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import dex from '../../data/pokedex.json' with { type: 'json' }
import type { Species, Pokemon } from '../../src/engine/types'
import {
  dayOf,
  slotOf,
  validMask,
  validReceipt,
  validSeed,
  type Birth,
  type Source,
  type PendingBirth
} from '../../src/engine/receipt-types'
import {
  birthDomain,
  type BirthBlocks,
  type BirthPurpose,
  validPending,
  replayBirth
} from '../../src/engine/receipts'
import { descendsFrom } from '../../src/engine/evolution'
import { validAppearance } from '../../src/engine/regional'
import { calendarGuests } from '../../src/engine/season'
import { staticTraits, prepareEggPool, type OddsCache } from '../../src/engine/odds'
import { integer, object, requireValue, uid, type Member } from './protocol'
import type { Env } from './socket'

export const catalog = dex as Species[]
// Immutable form/type grouping belongs to isolate initialization, outside the request budget.
const drawTraits = staticTraits(catalog)
for (const featured of calendarGuests) drawTraits.plan(featured, false)
prepareEggPool(catalog)
export type Credential = {
  v: 1
  kid?: number
  origin: string
  owner: string
  generation: number
  birth: Birth
  at: number
  anchor: [number, string | null]
}
type Keys = Pick<Env, 'RECEIPT_KEY' | 'RECEIPT_KEY_SCHEDULE' | 'FIREBASE_PROJECT_ID'>
const json = (v: unknown) => JSON.stringify(v)
const message = (env: Keys, purpose: string, fields: unknown[]) =>
  json([1, env.FIREBASE_PROJECT_ID, purpose, ...fields])
export function mac(env: Keys, purpose: string, ...fields: unknown[]) {
  requireValue(validSeed(env.RECEIPT_KEY), 'receipts_unconfigured')
  return createHmac('sha256', Buffer.from(env.RECEIPT_KEY, 'hex'))
    .update(message(env, purpose, fields))
    .digest('hex')
}
const equalTag = (a: string, b: string) =>
  validSeed(a) && validSeed(b) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
type Era = { fromSlot: number; key: string }
let cachedSchedule: { input: string; eras: Era[] } | undefined
function signingEra(env: Keys, slot: number) {
  const input = env.RECEIPT_KEY_SCHEDULE
  if (input && input !== cachedSchedule?.input) {
    const eras: unknown = JSON.parse(input)
    requireValue(
      Array.isArray(eras) &&
        eras.length <= 12 &&
        eras.every(
          (e, i) =>
            object(e) && integer(e.fromSlot, 1) && validSeed(e.key) && (!i || eras[i - 1].fromSlot < e.fromSlot)
        ),
      'receipts_unconfigured'
    )
    cachedSchedule = { input, eras }
  }
  return (
    (input && cachedSchedule?.eras.findLast((e) => e.fromSlot <= slot)) || { fromSlot: 0, key: env.RECEIPT_KEY }
  )
}
function memberPayload(c: Credential, kid: number) {
  const bytes = encoder.encode(json({ ...c, kid }))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}
export function sign(env: Keys, c: Credential) {
  const era = signingEra(env, c.at)
  const payload = memberPayload(c, era.fromSlot)
  return (
    payload + '.' + mac({ FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID, RECEIPT_KEY: era.key }, 'member', payload)
  )
}
export function credential(env: Keys, value: unknown, owner: string): Credential {
  requireValue(validReceipt(value), 'receipt_required')
  const [payload, tag] = value.split('.')
  let c: Credential
  try {
    c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    requireValue(false, 'invalid_receipt')
  }
  requireValue(object(c) && c.v === 1 && integer(c.at, 0), 'invalid_receipt')
  const era = signingEra(env, c.at)
  requireValue(
    (c.kid ?? 0) === era.fromSlot &&
      equalTag(tag, mac({ FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID, RECEIPT_KEY: era.key }, 'member', payload)),
    'invalid_receipt'
  )
  requireValue(c.owner === owner, 'wrong_owner')
  return c
}
function grantEra(env: Keys, kind: string, id: number[]) {
  return signingEra(env, kind === 'wild' ? id[0] : kind === 'egg' ? id[0] * 480 : 0)
}
export function grant(env: Keys, owner: string, kind: string, ...id: number[]) {
  const era = grantEra(env, kind, id)
  return mac({ FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID, RECEIPT_KEY: era.key }, 'seed', owner, kind, ...id)
}
export function book(env: Keys, owner: string, now: number) {
  const firstSlot = slotOf(now),
    day = dayOf(now)
  return {
    owner,
    firstSlot,
    day,
    slots: Array.from({ length: 20 }, (_, i) => grant(env, owner, 'wild', firstSlot + i)),
    starter: grant(env, owner, 'starter'),
    firstEgg: grant(env, owner, 'firstEgg')
  }
}
export function birthCredential(
  env: Keys,
  owner: string,
  origin: string,
  birth: Birth,
  caughtAt: number
): Credential {
  return {
    v: 1,
    origin,
    owner,
    generation: 0,
    birth,
    at: slotOf(caughtAt),
    anchor: [birth.speciesId, birth.form ?? null]
  }
}
const encoder = new TextEncoder()
const hmac = { name: 'HMAC', hash: 'SHA-256' }
const importedSecrets = new Map<string, CryptoKey>()
const hexByte = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
const nibble = new Uint8Array(128)
for (let i = 0; i < 16; i++) nibble['0123456789abcdef'.charCodeAt(i)] = i
// All callers have validated a 32-byte lowercase hexadecimal value.
function rawKey(hex: string) {
  const bytes = new Uint8Array(32)
  for (let i = 0; i < 32; i++) bytes[i] = nibble[hex.charCodeAt(i * 2)] * 16 + nibble[hex.charCodeAt(i * 2 + 1)]
  return bytes
}
const importSeed = (hex: string) => crypto.subtle.importKey('raw', rawKey(hex), hmac, false, ['sign', 'verify'])
async function serverKey(hex: string) {
  const cached = importedSecrets.get(hex)
  if (cached) return cached
  requireValue(validSeed(hex), 'receipts_unconfigured')
  const key = await importSeed(hex)
  if (importedSecrets.size >= 16) importedSecrets.clear()
  importedSecrets.set(hex, key)
  return key
}
async function verifyGrant(env: Keys, owner: string, kind: string, id: number[], supplied: string) {
  const key = await serverKey(grantEra(env, kind, id).key)
  return crypto.subtle.verify(
    'HMAC',
    key,
    rawKey(supplied),
    encoder.encode(message(env, 'seed', [owner, kind, ...id]))
  )
}
const purposes: Record<Source['kind'], readonly BirthPurpose[]> = {
  wild: ['gate', 'draw', 'form', 'shiny', 'ivs'],
  starter: ['ivs'],
  egg: ['draw', 'form', 'shiny', 'ivs'],
  firstEgg: ['draw', 'form', 'shiny', 'ivs']
}
const domainBytes = new Map<string, Uint8Array>()
for (const [kind, list] of Object.entries(purposes)) {
  for (const purpose of list) {
    if (purpose !== 'gate') domainBytes.set(kind + '/' + purpose, encoder.encode(json([kind, purpose, 0])))
  }
}
async function randomBlocks(source: Source) {
  // Slot/ticket seeds are per member. They never enter the isolate's secret cache.
  const key = await importSeed(source.seed)
  const blocks: BirthBlocks = {}
  for (const purpose of purposes[source.kind]) {
    const data =
      domainBytes.get(source.kind + '/' + purpose) ?? encoder.encode(json([...birthDomain(source, purpose), 0]))
    blocks[purpose] = await crypto.subtle.sign('HMAC', key, data)
  }
  return blocks
}
async function signedHex(key: CryptoKey, data: string) {
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)))
  let hex = ''
  for (const b of bytes) hex += hexByte[b]
  return hex
}
export async function issueBirth(env: Keys, owner: string, input: unknown, now: number, cache: OddsCache) {
  requireValue(validPending(input), 'invalid_birth')
  const { source, caughtAt, birth } = input as PendingBirth
  requireValue(
    source.owner === owner &&
      caughtAt <= now &&
      (source.kind === 'egg' || source.kind === 'firstEgg' || now - source.at <= 7 * 86400000),
    'invalid_grant'
  )
  if (source.kind === 'starter') requireValue(caughtAt === source.at, 'invalid_birth')
  if (source.kind !== 'wild')
    requireValue(await verifyGrant(env, owner, 'wild', [slotOf(source.at)], source.slotSeed!), 'invalid_grant')
  const args =
    source.kind === 'wild' ? [slotOf(source.at)] : source.kind === 'egg' ? [dayOf(source.at), source.index] : []
  requireValue(await verifyGrant(env, owner, source.kind, args, source.seed), 'invalid_grant')
  const blocks = await randomBlocks(source)
  const expected = replayBirth(source, catalog, cache, blocks)
  requireValue(
    expected &&
      expected.speciesId === birth.speciesId &&
      expected.form === birth.form &&
      expected.level === birth.level &&
      expected.shiny === birth.shiny &&
      expected.ivs.every((iv, i) => iv === birth.ivs[i]),
    'birth_mismatch'
  )
  const origin = await signedHex(
    await serverKey(env.RECEIPT_KEY),
    message(env, 'origin', [owner, source.kind, ...args])
  )
  const c = birthCredential(env, owner, origin, expected, caughtAt),
    era = signingEra(env, c.at)
  const payload = memberPayload(c, era.fromSlot)
  return payload + '.' + (await signedHex(await serverKey(era.key), message(env, 'member', [payload])))
}

export function reachable(from: [number, string | null], to: Pick<Pokemon, 'speciesId' | 'form'>): boolean {
  return descendsFrom(catalog, from, to)
}
export function authenticateMember(env: Keys, owner: string, m: Member & { caughtAt?: number }) {
  const c = credential(env, m.receipt, owner),
    mask = m.capMask ?? 0
  requireValue(
    validMask(mask) &&
      (m.shiny === true) === c.birth.shiny &&
      !!catalog[m.speciesId - 1] &&
      (m.form === undefined || validAppearance(catalog[m.speciesId - 1], m.form)) &&
      reachable(c.anchor, m) &&
      m.ivs.every((v, i) => v === (mask & (1 << i) ? 31 : c.birth.ivs[i])) &&
      (m.caughtAt === undefined || slotOf(m.caughtAt) === c.at),
    'member_mismatch'
  )
  return c
}
export async function boundedJson(req: Request, limit = 16384): Promise<unknown> {
  requireValue(Number(req.headers.get('content-length')) <= limit, 'message_too_large')
  const reader = req.body?.getReader()
  requireValue(reader, 'invalid_message')
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
  let text = '',
    size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      requireValue(false, 'message_too_large')
    }
    text += decoder.decode(value, { stream: true })
  }
  try {
    return JSON.parse(text + decoder.decode())
  } catch {
    requireValue(false, 'invalid_message')
  }
}
export function challengeTicket(env: Keys, owner: string, request: unknown, lineup: string) {
  requireValue(
    object(request) &&
      uid(request.owner) &&
      request.owner !== owner &&
      integer(request.version, 1) &&
      typeof request.attempt === 'string',
    'invalid_hall'
  )
  return mac(env, 'challenger', owner, request.owner, request.version, request.attempt, lineup)
}
