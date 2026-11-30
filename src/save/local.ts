import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { decode, encode } from './chunks.ts'
import { canonical, checkGame, digestPattern, object, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'

const saveName = 'pokemon.save.v1'
const keyName = 'pokemon.signing.v1'
const invalid = '로컬 저장의 서명이나 형식을 확인할 수 없습니다. 원래 PC의 저장소와 보안 키를 확인하세요.'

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

export function createLocal(host: SaveHost, validate: Validate) {
  async function read(): Promise<RecordRead | null> {
    const raw = await host.storage.get(saveName)
    const key = parseKey(await host.secrets.get(keyName))
    if (raw === null) {
      // The API uses null for both an absent entry and a stored JSON null.
      if ((key && !key.pending) || (await host.storage.keys()).includes(saveName)) throw new SaveError(invalid)
      return null
    }
    if (typeof raw !== 'string' || !key) throw new SaveError(invalid)
    let envelope: unknown
    try { envelope = await decode(raw, key.value, host.storage) } catch { throw new SaveError(invalid) }
    if (!object(envelope) || Object.keys(envelope).length !== 2 || !object(envelope.data) ||
        typeof envelope.tag !== 'string' || !digestPattern.test(envelope.tag)) {
      throw new SaveError(invalid)
    }
    const data = envelope.data as unknown as LocalData
    const expected = Buffer.from(sign(data, key.value), 'hex')
    if (!timingSafeEqual(expected, Buffer.from(envelope.tag, 'hex')) || data.version !== 1) throw new SaveError(invalid)
    checkGame(data.game, validate)
    if (key.pending) await host.secrets.set(keyName, key.value)
    return { data, tag: envelope.tag, raw }
  }

  async function assertCurrent(expected: RecordRead | null) {
    const current = await read()
    if (current?.tag !== expected?.tag) throw new SaveError('다른 작업에서 로컬 저장을 바꿨습니다. 진행을 새로 읽어 주세요.')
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
    const next = await encode(JSON.stringify({ data, tag }), key.value, host.storage, expected?.raw)
    if (archive && expected) await host.storage.set('pokemon.archive.' + expected.tag, expected.raw)
    // Compression and chunk writes may have taken time. Check the published
    // value again immediately before replacing the root.
    await assertCurrent(expected)
    await host.storage.set(saveName, next)
    if (key.pending) await host.secrets.set(keyName, key.value)
    return tag
  }

  return { read, commit }
}
