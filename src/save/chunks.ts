import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { canonical, digestPattern, maxBytes, object, SaveError } from './format.ts'
import type { SaveHost } from './local.ts'

const compress = promisify(deflateRaw)
const expand = promisify(inflateRaw)
const prefix = 'pokemon.blob.'
const staging = 'pokemon.staging.'
const sweeping = 'pokemon.sweep.'
// The local queue allows one operation per worker. Reuse its two bookkeeping
// keys so a failed cleanup cannot leak one key per commit.
const owner = process.pid + '.' + randomUUID()
export const saveName = 'pokemon.save.v1'
export const previousName = saveName + '.prev'
const pieceBytes = 144 * 1024
const maxPieces = Math.ceil(maxBytes / pieceBytes) + 1
const damaged = '분할 저장의 서명이나 데이터 조각을 확인할 수 없습니다. 원본 저장소를 확인하세요.'
const proof = (key: string, hashes: string[]) => createHmac('sha256', Buffer.from(key, 'hex'))
  .update('orca-pokemon/chunks/v1\0').update(canonical(hashes)).digest()
const idOf = (encoded: string) => createHash('sha256').update(encoded).digest('hex')

function hashesFor(json: unknown, key: string): string[] | null {
  if (!object(json) || json.layout !== 'chunks-v1') return null
  if (Object.keys(json).length !== 3 || typeof json.proof !== 'string' || !digestPattern.test(json.proof) || !Array.isArray(json.hashes) ||
      !json.hashes.length || json.hashes.length > maxPieces ||
      !json.hashes.every(h => typeof h === 'string' && digestPattern.test(h)) ||
      !timingSafeEqual(proof(key, json.hashes), Buffer.from(json.proof, 'hex'))) throw new SaveError(damaged)
  return json.hashes
}

export class DamagedChunk extends SaveError {}

export async function decode(raw: string, key: string, storage: SaveHost['storage']): Promise<unknown> {
  const json: unknown = JSON.parse(raw)
  const hashes = hashesFor(json, key)
  if (!hashes) return json
  const pieces = await Promise.all(hashes.map(async h => {
    const piece = await storage.get(prefix + h)
    if (typeof piece !== 'string' || piece.length > pieceBytes * 4 / 3 || idOf(piece) !== h) throw new DamagedChunk(damaged)
    return Buffer.from(piece, 'base64')
  }))
  return JSON.parse((await expand(Buffer.concat(pieces), { maxOutputLength: maxBytes })).toString('utf8'))
}

function keepRoots(keep: Set<string>, roots: unknown[], key: string) {
  for (const raw of roots) {
    if (raw == null) continue
    if (typeof raw !== 'string') throw new SaveError(damaged)
    for (const hash of hashesFor(JSON.parse(raw), key) ?? []) keep.add(hash)
  }
}

export async function collect(storage: SaveHost['storage'], key: string, written: string, previous?: string) {
  const keys = await storage.keys()
  // A process that exited cannot resume its writes or deletes. Leave markers
  // alone when its liveness is uncertain (including a permissions error).
  for (const name of keys) {
    const match = /^pokemon\.(?:staging|sweep)\.([1-9]\d*)\.[a-f0-9-]{36}$/.exec(name)
    if (!match) continue
    if (name === staging + owner || name === sweeping + owner) await storage.delete(name)
    else if (Number(match[1]) !== process.pid) {
      try { process.kill(Number(match[1]), 0) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') await storage.delete(name)
      }
    }
  }
  const keep = new Set<string>()
  keepRoots(keep, [written, previous], key)
  const candidates = keys.filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
    .filter(hash => digestPattern.test(hash) && !keep.has(hash))
  if (!candidates.length) return

  // A root read and a delete are separate host calls. Announce this exact set
  // before checking in-flight writers; later writers must avoid these addresses.
  const ticket = sweeping + owner
  await storage.set(ticket, JSON.stringify(candidates))
  try {
    // Follow a hash in publication order as its staging pin can be released
    // after the primary is written, and that primary can in turn be archived.
    const pins = (await storage.keys()).filter(k => k.startsWith(staging))
    keepRoots(keep, await Promise.all(pins.map(k => storage.get(k))), key)
    keepRoots(keep, [await storage.get(saveName), await storage.get(previousName)], key)
    const archives = (await storage.keys()).filter(k => k.startsWith('pokemon.archive.'))
    keepRoots(keep, await Promise.all(archives.map(k => storage.get(k))), key)
    for (const hash of candidates) {
      if (keep.has(hash)) continue
      keepRoots(keep, [await storage.get(previousName), await storage.get(saveName)], key)
      if (!keep.has(hash)) await storage.delete(prefix + hash)
    }
  } finally {
    await storage.delete(ticket)
  }
}

function split(packed: Buffer, reserved: Set<string>) {
  const pieces: { value: string; hash: string }[] = []
  let offset = 0
  while (offset < packed.length) {
    let end = Math.min(offset + pieceBytes, packed.length)
    for (;;) {
      const value = packed.subarray(offset, end).toString('base64')
      const hash = idOf(value)
      if (!reserved.has(hash)) {
        pieces.push({ value, hash })
        offset = end
        break
      }
      // Shift a boundary instead of doubling the piece count of a large save.
      // Leave a usable tail when the reserved piece was the final one.
      if (end === packed.length) end = offset + Math.floor((end - offset) / 2)
      else end--
      if (end === offset) throw new SaveError(damaged)
    }
  }
  if (pieces.length > maxPieces) throw new SaveError(damaged)
  return pieces
}

export async function publishEncoded(body: string, key: string, storage: SaveHost['storage'], publish: (raw: string, chunked: boolean) => Promise<void>) {
  // Orca measures the serialized JSON value, including escapes around our JSON string.
  if (Buffer.byteLength(JSON.stringify(body)) <= 250 * 1024) {
    await publish(body, false)
    return body
  }
  const packed = await compress(Buffer.from(body), { level: 3 })
  const reserved = new Set<string>()
  const pin = staging + owner
  try {
    for (;;) {
      const pieces = split(packed, reserved)
      const hashes = pieces.map(piece => piece.hash)
      const raw = JSON.stringify({ layout: 'chunks-v1', hashes, proof: proof(key, hashes).toString('hex') })
      await storage.set(pin, raw)
      const tickets = (await storage.keys()).filter(k => k.startsWith(sweeping) && k !== sweeping + owner)
      for (const value of await Promise.all(tickets.map(k => storage.get(k)))) {
        if (typeof value === 'string') for (const hash of JSON.parse(value)) reserved.add(hash)
      }
      // An older sweep may already have issued a delete. Choose different v1
      // piece boundaries for its reserved addresses before publishing.
      if (hashes.some(hash => reserved.has(hash))) continue
      for (const { hash, value } of pieces) {
        // The content hash authenticates the exact replacement bytes, including
        // when replaying progress whose old chunk was damaged before recovery.
        if (await storage.get(prefix + hash) !== value) await storage.set(prefix + hash, value)
      }
      await publish(raw, true)
      return raw
    }
  } finally {
    await storage.delete(pin).catch(() => {})
  }
}
