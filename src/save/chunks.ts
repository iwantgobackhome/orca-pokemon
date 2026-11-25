import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { canonical, digestPattern, maxBytes, object, SaveError } from './format.ts'
import type { SaveHost } from './local.ts'

const compress = promisify(deflateRaw)
const expand = promisify(inflateRaw)
const prefix = 'pokemon.blob.'
const pieceBytes = 144 * 1024
const damaged = '분할 저장의 서명이나 데이터 조각을 확인할 수 없습니다. 원본 저장소를 확인하세요.'
const proof = (key: string, hashes: string[]) => createHmac('sha256', Buffer.from(key, 'hex'))
  .update('orca-pokemon/chunks/v1\0').update(canonical(hashes)).digest()
const idOf = (encoded: string) => createHash('sha256').update(encoded).digest('hex')

function hashesFor(json: unknown, key: string): string[] | null {
  if (!object(json) || json.layout !== 'chunks-v1') return null
  if (Object.keys(json).length !== 3 || typeof json.proof !== 'string' || !digestPattern.test(json.proof) || !Array.isArray(json.hashes) ||
      !json.hashes.length || json.hashes.length > Math.ceil(maxBytes / pieceBytes) + 1 ||
      !json.hashes.every(h => typeof h === 'string' && digestPattern.test(h)) ||
      !timingSafeEqual(proof(key, json.hashes), Buffer.from(json.proof, 'hex'))) throw new SaveError(damaged)
  return json.hashes
}

export async function decode(raw: string, key: string, storage: SaveHost['storage']): Promise<unknown> {
  const json: unknown = JSON.parse(raw)
  const hashes = hashesFor(json, key)
  if (!hashes) return json
  const pieces = await Promise.all(hashes.map(async h => {
    const piece = await storage.get(prefix + h)
    if (typeof piece !== 'string' || piece.length > pieceBytes * 4 / 3 || idOf(piece) !== h) throw new SaveError(damaged)
    return Buffer.from(piece, 'base64')
  }))
  return JSON.parse((await expand(Buffer.concat(pieces), { maxOutputLength: maxBytes })).toString('utf8'))
}

// One active trusted worker owns these immutable chunks. Keep every chunk
// referenced by the published primary or an archived signed manifest.
async function collect(storage: SaveHost['storage'], primary: string | undefined, key: string) {
  const keys = await storage.keys()
  if (!keys.some(k => k.startsWith(prefix))) return
  const keep = new Set<string>()
  const roots = [primary, ...await Promise.all(keys.filter(k => k.startsWith('pokemon.archive.')).map(k => storage.get(k)))]
  for (const raw of roots) {
    if (raw === undefined) continue
    if (typeof raw !== 'string') throw new SaveError(damaged)
    for (const hash of hashesFor(JSON.parse(raw), key) ?? []) keep.add(prefix + hash)
  }
  for (const k of keys) if (k.startsWith(prefix) && digestPattern.test(k.slice(prefix.length)) && !keep.has(k)) await storage.delete(k)
}

export async function encode(body: string, key: string, storage: SaveHost['storage'], current: string | undefined) {
  // Orca measures the serialized JSON value, including escapes around our JSON string.
  if (Buffer.byteLength(JSON.stringify(body)) <= 250 * 1024) return body
  await collect(storage, current, key)
  const packed = await compress(Buffer.from(body), { level: 3 })
  const hashes: string[] = []
  for (let offset = 0; offset < packed.length; offset += pieceBytes) {
    const encoded = packed.subarray(offset, offset + pieceBytes).toString('base64')
    const hash = idOf(encoded)
    hashes.push(hash)
    const existing = await storage.get(prefix + hash)
    if (existing === null) await storage.set(prefix + hash, encoded)
    else if (existing !== encoded) throw new SaveError(damaged)
  }
  return JSON.stringify({ layout: 'chunks-v1', hashes, proof: proof(key, hashes).toString('hex') })
}
