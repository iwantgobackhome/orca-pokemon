import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { collect, DamagedChunk, decode, previousName, publishEncoded, saveName } from './chunks.ts'
import { canonical, checkGame, digestPattern, object, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'

const keyName = 'pokemon.signing.v1'
const invalid = '로컬 저장의 서명이나 형식을 확인할 수 없습니다. 원래 PC의 저장소와 보안 키를 확인하세요.'
const changed = '다른 작업에서 로컬 저장을 바꿨습니다. 진행을 새로 읽어 주세요.'

export interface SaveHost {
  storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: string): Promise<void>
    delete(key: string): Promise<void>
    keys(): Promise<string[]>
  }
  secrets: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
    delete(key: string): Promise<void>
  }
}

export interface LocalData {
  version: 1
  game: GameState
  seed: boolean
  owner: string | null
  base: string | null
  sessionConflict?: string
  baseGame: string | null
  lastSyncedAt: number | null
}
export interface RecordRead {
  data: LocalData
  tag: string
  raw: string
}

function sign(data: LocalData, key: string) {
  return createHmac('sha256', Buffer.from(key, 'hex')).update('orca-pokemon/local/v1\0').update(canonical(data)).digest('hex')
}

function parseKey(secret: string | null) {
  if (secret === null) return null
  const match = /^(new:)?([a-f0-9]{64})$/.exec(secret)
  if (!match) throw new SaveError(invalid)
  return { pending: Boolean(match[1]), value: match[2]! }
}

export function queue() {
  let tail = Promise.resolve()
  return <T>(operation: () => Promise<T>) => {
    const result = tail.then(operation)
    tail = result.then(() => {}, () => {})
    return result
  }
}

// All local handles in this worker share the same publication/repair queue.
const serialized = queue()

export function createLocal(host: SaveHost, validate: Validate) {
  async function verified(raw: unknown, key: string): Promise<RecordRead> {
    if (typeof raw !== 'string') throw new SaveError(invalid)
    let envelope: unknown
    try { envelope = await decode(raw, key, host.storage) } catch (error) {
      if (error instanceof DamagedChunk) throw error
      throw new SaveError(invalid)
    }
    if (!object(envelope) || Object.keys(envelope).length !== 2 || !object(envelope.data) ||
        typeof envelope.tag !== 'string' || !digestPattern.test(envelope.tag)) {
      throw new SaveError(invalid)
    }
    const data = envelope.data as unknown as LocalData
    const expected = Buffer.from(sign(data, key), 'hex')
    if (!timingSafeEqual(expected, Buffer.from(envelope.tag, 'hex')) || data.version !== 1) throw new SaveError(invalid)
    checkGame(data.game, validate)
    return { data, tag: envelope.tag, raw }
  }

  async function read(recover = true): Promise<RecordRead | null> {
    const raw = await host.storage.get(saveName)
    const key = parseKey(await host.secrets.get(keyName))
    if (raw === null) {
      // The API uses null for both an absent entry and a stored JSON null.
      if ((key && !key.pending) || (await host.storage.keys()).includes(saveName)) throw new SaveError(invalid)
      return null
    }
    if (!key) throw new SaveError(invalid)
    let record: RecordRead
    try { record = await verified(raw, key.value) } catch (error) {
      if (!(error instanceof DamagedChunk)) throw error
      if (!recover) throw new SaveError(invalid)
      try { record = await verified(await host.storage.get(previousName), key.value) } catch {
        if (await host.storage.get(saveName) !== raw) return read()
        throw new SaveError(invalid)
      }
      // Repair is also a publication. Protect the verified chunks from
      // concurrent collection and recheck the damaged root before replacing it.
      try {
        record.raw = await publishEncoded(JSON.stringify({ data: record.data, tag: record.tag }), key.value, host.storage, async next => {
          if (await host.storage.get(saveName) !== raw) throw new SaveError(changed)
          await host.storage.set(saveName, next)
        })
      } catch {
        if (await host.storage.get(saveName) !== raw) return read()
        // The verified backup is readable even during a repair write outage.
        // The next read retries; commits still require a verified primary.
      }
    }
    if (key.pending) await host.secrets.set(keyName, key.value)
    return record
  }

  async function assertCurrent(expected: RecordRead | null, recover = true) {
    const current = await read(recover)
    if (current?.tag !== expected?.tag) throw new SaveError(changed)
  }

  async function commit(expected: RecordRead | null, data: LocalData, archive = false) {
    checkGame(data.game, validate)
    await assertCurrent(expected)
    let key = parseKey(await host.secrets.get(keyName))
    if (!key) {
      if (expected) throw new SaveError(invalid)
      key = { value: randomBytes(32).toString('hex'), pending: true }
      await host.secrets.set(keyName, 'new:' + key.value)
    }
    if (expected && !timingSafeEqual(Buffer.from(expected.tag, 'hex'), Buffer.from(sign(expected.data, key.value), 'hex'))) {
      throw new SaveError(invalid)
    }
    const tag = sign(data, key.value)
    const signingKey = key.value
    const raw = await publishEncoded(JSON.stringify({ data, tag }), signingKey, host.storage, async (next, chunked) => {
      // A staged commit already owns this worker's pin. A concurrently
      // damaged basis must be reloaded before starting a different publication.
      await assertCurrent(expected, false)
      if (expected) {
        if (archive) await host.storage.set('pokemon.archive.' + expected.tag, expected.raw)
        // Start rotating the backup when entering or leaving chunked storage.
        // Installations with only inline saves still use one atomic write.
        if (chunked || JSON.parse(expected.raw).layout === 'chunks-v1' || await host.storage.get(previousName) !== null) {
          await host.storage.set(previousName, expected.raw)
        }
        if (await host.storage.get(saveName) !== expected.raw) throw new SaveError(changed)
      }
      await host.storage.set(saveName, next)
    })
    if (key.pending) await host.secrets.set(keyName, signingKey)
    // Publication is durable even if listing, reading or deleting garbage fails.
    await collect(host.storage, signingKey, raw, expected?.raw).catch(() => {})
    return { data, tag, raw }
  }

  return {
    read: () => serialized(read),
    commit: (expected: RecordRead | null, data: LocalData, archive = false) =>
      serialized(() => commit(expected, data, archive)),
  }
}
