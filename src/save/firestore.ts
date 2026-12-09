import { tokenClaims } from '../multiplayer/token.ts'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { canonical, checkGame, digest, digestPattern, maxBytes, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'

export interface SaveProvider {
  uid(): string | null
  idToken(forceRefresh?: boolean): Promise<string>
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
export class EmailUnverified extends SaveError {
  constructor() { super('이메일 인증을 마치면 클라우드 동기화가 시작돼요.') }
}
export function requireVerifiedEmail(token: string) {
  if (tokenClaims(token)?.email_verified !== true) throw new EmailUnverified()
}
class SavePermissionError extends SaveError {}
export class OtherDevice extends Error {}
export class SaveNetworkError extends SaveError {
  constructor() { super('클라우드에 연결할 수 없습니다. 이 PC의 진행은 계속 저장됩니다.') }
}

// The Firebase auth adapter also marks transport failures with NETWORK.
export function networkFailure(error: unknown) {
  return error instanceof SaveNetworkError || (error instanceof DOMException && error.name === 'TimeoutError') ||
    (error instanceof Error && 'code' in error && error.code === 'NETWORK')
}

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
type SessionDoc = { deviceId: string; epoch: number; updateTime: string }
type Row = { found?: { name: string, fields: Fields, updateTime: string }, missing?: string, readTime?: string }

export async function decodeRemoteSave(root:string,rows:Row[],readParts:(documents:string[],readTime:string)=>Promise<Row[]>,validate:Validate): Promise<RemoteSave|null> {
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
    const parts: Row[] = await readParts(documents, rows[0].readTime)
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

export function firestore(connection: SaveConnection, uid: string, fetcher: SaveFetch, signal: AbortSignal, validate: Validate) {
  const { provider } = connection
  if (!/^[a-zA-Z0-9-]+$/.test(provider.projectId) || !uid || uid.includes('/')) throw new SaveError('저장 계정을 확인할 수 없습니다.')
  const database = 'projects/' + provider.projectId + '/databases/(default)/documents'
  const root = database + '/saves/' + uid
  const sessionPath = database + '/sessions/' + uid
  let checkedSession: SessionDoc | null = null
  const endpoint = 'https://firestore.googleapis.com/v1/' + database
  async function request(method: 'batchGet' | 'commit', body: object) {
    const token = await provider.idToken()
    signal.throwIfAborted()
    if (!token || provider.uid() !== uid) throw new SaveError('저장 계정이 바뀌었습니다. 다시 동기화해 주세요.')
    requireVerifiedEmail(token)
    let res: Response
    try {
      res = await fetcher(endpoint + ':' + method, { method: 'POST', signal, redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } catch { throw new SaveNetworkError() }
    if (res.ok) {
      try { return await res.json() } catch (error) {
        if (error instanceof SyntaxError) throw new SaveError(invalid)
        throw new SaveNetworkError()
      }
    }
    if (res.status === 408 || res.status >= 500) throw new SaveNetworkError()
    const error = await res.json().catch(() => null)
    if (method === 'commit' && (res.status === 409 || res.status === 412 ||
        ['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED', 'NOT_FOUND'].includes(error?.error?.status))) throw new RemoteChanged()
    if (res.status === 401 || res.status === 403) throw new SavePermissionError('클라우드 저장 권한을 확인할 수 없습니다. 로그인과 이메일 인증을 확인해 주세요.')
    if (res.status === 429) throw new SaveError('클라우드 요청 한도를 넘었습니다. 이 PC의 진행은 계속 저장됩니다.')
    throw new SaveError('클라우드에 연결할 수 없습니다. 이 PC의 진행은 계속 저장됩니다.')
  }

  async function sessionDocument(): Promise<SessionDoc | null> {
    const rows: Row[] = await request('batchGet', { documents: [sessionPath] })
    if (!Array.isArray(rows)) throw new SaveError(invalid)
    const doc = rows.find(row => row.found?.name === sessionPath)?.found
    if (!doc && rows.some(row => row.missing === sessionPath)) return null
    const deviceId = doc?.fields.deviceId?.stringValue
    const epoch = Number(doc?.fields.epoch?.integerValue)
    if (!doc?.updateTime || !deviceId || !Number.isSafeInteger(epoch) || epoch < 1) throw new SaveError(invalid)
    return { deviceId, epoch, updateTime: doc.updateTime }
  }

  function sessionWrite(deviceId: string, epoch: number, prior: SessionDoc | null) {
    return { update: { name: sessionPath, fields: { deviceId: str(deviceId), epoch: int(epoch) } },
      updateTransforms: [{ fieldPath: 'claimedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: prior ? { updateTime: prior.updateTime } : { exists: false } }
  }

  async function claim(onTakeover?: () => Promise<void>) {
    const deviceId = await connection.deviceId()
    if (!deviceId || deviceId.length > 64) throw new SaveError(invalid)
    let prior = await sessionDocument()
    for (let attempt = 0; ; attempt++) {
      const takeover = !!prior && prior.deviceId !== deviceId
      if (takeover) {
        if (!onTakeover) throw new OtherDevice()
        await onTakeover()
      }
      const epoch = prior ? prior.epoch + Number(takeover) : 1
      try {
        await request('commit', { writes: [sessionWrite(deviceId, epoch, prior)] })
        return { deviceId, epoch, takeover }
      } catch (error) {
        if (attempt >= 2 || !(error instanceof RemoteChanged || error instanceof SavePermissionError)) throw error
        const latest = await sessionDocument()
        if (error instanceof SavePermissionError && latest?.updateTime === prior?.updateTime) throw error
        prior = latest
      }
    }
  }

  async function checkSession(epoch?: number) {
    const id = await connection.deviceId()
    const holder = await sessionDocument()
    checkedSession = holder && holder.deviceId === id && (epoch === undefined || epoch === holder.epoch) ? holder : null
    return checkedSession !== null
  }

  async function read(): Promise<RemoteSave | null> {
    const rows: Row[] = await request('batchGet', {documents:[root]})
    return decodeRemoteSave(root,rows,(documents,readTime)=>request('batchGet',{documents,readTime}),validate)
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
    let holder = checkedSession
    checkedSession = null
    if (!holder || holder.deviceId !== id) throw new SaveError('저장 전에 활성 PC를 확인해 주세요.')
    let reply
    for (let attempt = 0; ; attempt++) {
      try {
        reply = await request('commit', { writes: [...writes, sessionWrite(id, holder.epoch, holder)] })
        break
      } catch (error) {
        if (!(error instanceof RemoteChanged || error instanceof SavePermissionError)) throw error
        // Rules may reject a stale device/epoch before Firestore checks the updateTime.
        const latest = await sessionDocument()
        if (!latest || latest.deviceId !== id || latest.epoch !== holder.epoch) throw new RemoteChanged()
        if (latest.updateTime === holder.updateTime || attempt >= 2) throw error
        holder = latest
      }
    }
    const updateTime = reply?.writeResults?.[chunks]?.updateTime
    if (typeof updateTime !== 'string' || !updateTime) throw new SaveError('클라우드 저장 결과를 확인할 수 없습니다.')
    return { game, digest: checksum, updateTime, chunks }
  }
  return { read, write, claim, checkSession }
}
