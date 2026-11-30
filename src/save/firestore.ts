import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { canonical, checkGame, digest, digestPattern, maxBytes, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'

export interface SaveProvider {
  uid(): string | null
  idToken(): Promise<string>
  projectId: string
}

export interface SaveConnection {
  provider: SaveProvider
  deviceId(): string | Promise<string>
}

// Wiring point for createMultiplayer(host).provider and client.deviceId().
export const offlineConnection: SaveConnection = {
  provider: { projectId: '', uid: () => null, idToken: async () => { throw new Error('Signed out') } },
  deviceId: () => ''
}

export type SaveFetch = (url: string, init: RequestInit) => Promise<Response>
export interface RemoteSave {
  game: GameState
  digest: string
  updateTime: string
  chunks: number
}
export class RemoteChanged extends Error {}

const compress = promisify(deflateRaw)
const inflate = promisify(inflateRaw)
const format = 'orca-pokemon/save/v1'
const sliceLength = 900_000 // Firestore limits the stored base64 string, including its expansion.
const invalid = '클라우드 백업의 형식이나 해시를 확인할 수 없습니다.'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const str = (stringValue: string) => ({ stringValue })
const int = (n: number) => ({ integerValue: String(n) })

interface Value { stringValue?: string, integerValue?: string, arrayValue?: { values?: Value[] } }
type Fields = Record<string, Value>
type Write = { update: { name: string, fields: Fields }, currentDocument?: { updateTime: string } | { exists: false } } | { delete: string }
type Row = { found?: { name: string, fields: Fields, updateTime: string }, missing?: string, readTime?: string }

export function firestore(connection: SaveConnection, uid: string, fetcher: SaveFetch, signal: AbortSignal, validate: Validate) {
  const { provider } = connection
  if (!/^[a-zA-Z0-9-]+$/.test(provider.projectId) || !uid || uid.includes('/')) throw new SaveError('저장 계정을 확인할 수 없습니다.')
  const database = 'projects/' + provider.projectId + '/databases/(default)/documents'
  const root = database + '/saves/' + uid
  const endpoint = 'https://firestore.googleapis.com/v1/' + database
  async function request(method: 'batchGet' | 'commit', body: object) {
    const token = await provider.idToken()
    signal.throwIfAborted()
    if (!token || provider.uid() !== uid) throw new SaveError('저장 계정이 바뀌었습니다. 다시 동기화해 주세요.')
    const res = await fetcher(endpoint + ':' + method, { method: 'POST', signal, redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) return res.json()
    const error = await res.json().catch(() => null)
    if (method === 'commit' && (res.status === 409 || res.status === 412 ||
        ['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED', 'NOT_FOUND'].includes(error?.error?.status))) throw new RemoteChanged()
    if (res.status === 401 || res.status === 403) throw new SaveError('클라우드 저장 권한을 확인할 수 없습니다. 로그인과 이메일 인증을 확인해 주세요.')
    if (res.status === 429) throw new SaveError('클라우드 요청 한도를 넘었습니다. 이 PC의 진행은 계속 저장됩니다.')
    throw new SaveError('클라우드에 연결할 수 없습니다. 이 PC의 진행은 계속 저장됩니다.')
  }

  async function read(): Promise<RemoteSave | null> {
    // batchGet supplies a readTime so numbered chunks can be read from exactly this same snapshot.
    const rows: Row[] = await request('batchGet', { documents: [root] })
    if (!Array.isArray(rows) || rows.length !== 1) throw new SaveError(invalid)
    if (rows[0]?.missing === root) return null
    const doc = rows[0]?.found
    const f = doc?.fields
    const size = Number(f?.size?.integerValue)
    const expected = f?.digest?.stringValue
    if (!doc?.updateTime || doc.name !== root || f?.format?.stringValue !== format || !expected || !digestPattern.test(expected) ||
        !Number.isSafeInteger(size) || size < 1 || size > maxBytes || !f.deviceId?.stringValue || f.deviceId.stringValue.length > 64 ||
        !Number.isSafeInteger(Number(f.savedAt?.integerValue))) throw new SaveError(invalid)
    let encoded: string
    let chunks = 0
    if (f.layout?.stringValue === 'inline' && !f.chunks && typeof f.payload?.stringValue === 'string') {
      encoded = f.payload.stringValue
      if (encoded.length > sliceLength) throw new SaveError(invalid)
    } else if (f.layout?.stringValue === 'chunks' && !f.payload && rows[0].readTime) {
      const hashes = f.chunks?.arrayValue?.values?.map(v => v.stringValue)
      if (!hashes?.length || hashes.length > 8 || !hashes.every(h => h && digestPattern.test(h))) throw new SaveError(invalid)
      chunks = hashes.length
      const documents = hashes.map((_, i) => root + '/chunks/' + i)
      const parts: Row[] = await request('batchGet', { documents, readTime: rows[0].readTime })
      if (!Array.isArray(parts) || parts.length !== chunks) throw new SaveError(invalid)
      const byName = new Map(parts.map(row => [row.found?.name, row.found?.fields]))
      encoded = documents.map((name, i) => {
        const chunk = byName.get(name)
        const data = chunk?.data?.stringValue
        if (!data || data.length > sliceLength || Number(chunk.index?.integerValue) !== i ||
            chunk.hash?.stringValue !== hashes[i] || hash(data) !== hashes[i]) throw new SaveError(invalid)
        return data
      }).join('')
    } else throw new SaveError(invalid)
    if (encoded.length !== 4 * Math.ceil(size / 3)) throw new SaveError(invalid)
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.length !== size || bytes.toString('base64') !== encoded) throw new SaveError(invalid)
    let game: unknown
    try { game = JSON.parse((await inflate(bytes, { maxOutputLength: maxBytes })).toString('utf8')) } catch { throw new SaveError(invalid) }
    checkGame(game, validate)
    if (digest(game) !== expected) throw new SaveError(invalid)
    return { game, digest: expected, chunks, updateTime: doc.updateTime }
  }

  async function write(game: GameState, prior: RemoteSave | null): Promise<RemoteSave> {
    checkGame(game, validate)
    const json = canonical(game)
    const checksum = hash(json)
    if (prior?.digest === checksum) return prior
    const bytes = await compress(json)
    const encoded = bytes.toString('base64')
    const id = await connection.deviceId()
    if (!id || id.length > 64 || bytes.length > maxBytes) throw new SaveError('기기 정보나 저장 데이터의 크기를 확인해 주세요.')
    const fields: Fields = { format: str(format), digest: str(checksum), savedAt: int(Date.now()), deviceId: str(id), size: int(bytes.length) }
    const writes: Write[] = []
    if (encoded.length <= sliceLength) {
      fields.layout = str('inline')
      fields.payload = str(encoded)
    } else {
      fields.layout = str('chunks')
      const values = []
      for (let start = 0; start < encoded.length; start += sliceLength) {
        const data = encoded.slice(start, start + sliceLength)
        const index = writes.length
        const checksum = str(hash(data))
        values.push(checksum)
        writes.push({ update: { name: root + '/chunks/' + index, fields: { index: int(index), hash: checksum, data: str(data) } } })
      }
      fields.chunks = { arrayValue: { values } }
    }
    const chunks = writes.length
    // One atomic commit prevents a losing writer from damaging numbered chunks belonging to the winner.
    writes.push({ update: { name: root, fields }, currentDocument: prior ? { updateTime: prior.updateTime } : { exists: false } })
    for (let i = chunks; i < (prior?.chunks ?? 0); i++) writes.push({ delete: root + '/chunks/' + i })
    const reply = await request('commit', { writes })
    const updateTime = reply?.writeResults?.[chunks]?.updateTime
    if (typeof updateTime !== 'string' || !updateTime) throw new SaveError('클라우드 저장 결과를 확인할 수 없습니다.')
    return { game, digest: checksum, updateTime, chunks }
  }
  return { read, write }
}
