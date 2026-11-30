// Legacy Drive client. Only the read path is used for migration. Remove next release.
import { randomUUID } from 'node:crypto'
import { checkGame, digest, digestPattern, maxBytes, object, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'

export const scope = 'https://www.googleapis.com/auth/drive.appdata'
const api = 'https://www.googleapis.com/drive/v3/'
const namePrefix = 'orca-pokemon-v1-'
const graphError = 'Google 백업의 버전, 해시 또는 변경 이력을 확인할 수 없습니다.'

export type Fetch = (url: string, init: RequestInit) => Promise<Response>
export interface DesktopConfig { clientId: string, clientSecret?: string }
export interface Credentials extends DesktopConfig { owner: string, refreshToken: string }
export interface Header {
  version: 1
  parents: string[]
  gameHash: string
  tools: number
  caught: number
}
export interface Node {
  id: string
  file: string
  revision: string
  header: Header
}
export interface History {
  cursor: string
  files: Map<string, Node>
  nodes: Map<string, Node>
  heads: Node[]
}

class ExpiredCursor extends Error {}

function headerFor(parents: string[], game: GameState): Header {
  return { version: 1, parents: [...new Set(parents)].sort(), gameHash: digest(game), tools: game.counters.tools, caught: Object.keys(game.box).length }
}

function parseHeader(raw: unknown): Header {
  if (!object(raw) || raw.version !== 1 || typeof raw.gameHash !== 'string' || !digestPattern.test(raw.gameHash) ||
      !Array.isArray(raw.parents) || raw.parents.length > 128 || !raw.parents.every(p => typeof p === 'string' && digestPattern.test(p)) ||
      !Number.isSafeInteger(raw.tools) || Number(raw.tools) < 0 || !Number.isSafeInteger(raw.caught) || Number(raw.caught) < 0) {
    throw new SaveError(graphError)
  }
  const parents = [...new Set(raw.parents)].sort()
  if (JSON.stringify(parents) !== JSON.stringify(raw.parents)) throw new SaveError(graphError)
  return { version: 1, parents, gameHash: raw.gameHash, tools: Number(raw.tools), caught: Number(raw.caught) }
}

// Reads only Google's machine-readable reason codes from an error body; provider text is never shown.
async function errorReasons(res: Response): Promise<Set<string>> {
  const reasons = new Set<string>()
  if (!res.body) return reasons
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size <= 16384) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      chunks.push(part.value)
    }
    if (size > 16384) return reasons
    const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const error = object(raw) && object(raw.error) ? raw.error : null
    if (!error) return reasons
    for (const list of [error.errors, error.details]) {
      if (!Array.isArray(list)) continue
      for (const item of list) {
        if (object(item) && typeof item.reason === 'string' && /^[A-Za-z_]{1,64}$/.test(item.reason)) reasons.add(item.reason)
      }
    }
    if (typeof error.status === 'string' && /^[A-Z_]{1,64}$/.test(error.status)) reasons.add(error.status)
  } catch { /* An unreadable error body falls back to the HTTP status. */ } finally {
    await reader.cancel().catch(() => {})
  }
  return reasons
}

function failureMessage(status: number, reasons: Set<string>): string {
  const has = (...names: string[]) => names.some(name => reasons.has(name))
  if (has('accessNotConfigured', 'SERVICE_DISABLED')) {
    return 'Google Drive API가 사용 설정되지 않았습니다. 클라이언트를 만든 Google Cloud 프로젝트에서 Drive API를 사용 설정하고 몇 분 뒤 다시 동기화하세요.'
  }
  if (has('storageQuotaExceeded')) return 'Google 계정 저장 공간이 가득 찼습니다. 저장 공간을 확보한 뒤 다시 동기화하세요.'
  if (has('insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) {
    return 'Google Drive 앱 데이터 권한이 없습니다. 동의 화면에서 권한을 모두 허용해 계정을 다시 연결하세요.'
  }
  if (status === 429 || has('rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED')) {
    return 'Google 요청 한도를 잠시 넘었습니다. 몇 분 뒤 다시 동기화하세요.'
  }
  if (status >= 500) return `Google 서버가 일시적으로 응답하지 않습니다(HTTP ${status}). 잠시 뒤 다시 동기화하세요.`
  const code = status ? `HTTP ${status}` : '응답 없음'
  return `Google 요청을 완료하지 못했습니다(${code}). 네트워크, Drive API 설정과 저장 공간을 확인하세요.`
}

export function google(fetcher: Fetch, signal: AbortSignal) {
  async function request(url: string, init: RequestInit = {}, limit = maxBytes): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)])
    const res = await fetcher(url, { ...init, signal: timeout, redirect: 'error' })
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) {
      const reasons = res.ok ? new Set<string>() : await errorReasons(res)
      await res.body?.cancel().catch(() => {})
      if (res.status === 410 && url.startsWith(api + 'changes?')) throw new ExpiredCursor()
      if (res.status === 401 || (url.includes('oauth2.googleapis.com') && res.status === 400)) {
        throw new SaveError('Google 인증이 만료되었거나 앱 정보가 일치하지 않습니다. 계정을 다시 연결하세요.')
      }
      throw new SaveError(failureMessage(res.status, reasons))
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.byteLength
        if (size > limit) throw new SaveError('Google 응답이 크기 제한을 넘었습니다.')
        chunks.push(part.value)
      }
    } finally {
      await reader.cancel()
    }
    let json: unknown
    try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new SaveError('Google 응답 형식을 확인할 수 없습니다.') }
    if (!object(json)) throw new SaveError('Google 응답 형식을 확인할 수 없습니다.')
    return json
  }

  async function tokens(config: DesktopConfig, fields: Record<string, string>) {
    const body = new URLSearchParams({ client_id: config.clientId, ...fields })
    if (config.clientSecret) body.set('client_secret', config.clientSecret)
    const data = await request('https://oauth2.googleapis.com/token', { method: 'POST', body }, 65536)
    if (typeof data.access_token !== 'string' || !data.access_token || (data.token_type as string)?.toLowerCase() !== 'bearer' ||
        (data.scope !== undefined && (typeof data.scope !== 'string' || !data.scope.split(' ').includes(scope)))) {
      throw new SaveError('Google Drive 앱 데이터 권한을 승인해 주세요.')
    }
    return { access: data.access_token, refresh: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expiresIn: typeof data.expires_in === 'number' ? Math.max(0, Math.min(3600, data.expires_in)) : 0 }
  }

  function drive(access: string) {
    const headers = { Authorization: 'Bearer ' + access }

    async function owner(config: DesktopConfig) {
      const data = await request(api + 'about?fields=user(permissionId)', { headers }, 65536)
      if (!object(data.user) || typeof data.user.permissionId !== 'string' || !data.user.permissionId) {
        throw new SaveError('연결한 Google 계정을 확인할 수 없습니다.')
      }
      return digest([config.clientId, data.user.permissionId])
    }

    function fileNode(file: unknown) {
      if (!object(file) || typeof file.name !== 'string' || !file.name.startsWith(namePrefix) ||
          typeof file.id !== 'string' || !file.id || typeof file.description !== 'string' ||
          typeof file.version !== 'string' || !/^\d+$/.test(file.version)) throw new SaveError(graphError)
      const id = file.name.slice(namePrefix.length)
      let raw: unknown
      try { raw = JSON.parse(file.description) } catch { throw new SaveError(graphError) }
      const header = parseHeader(raw)
      if (digest(header) !== id) throw new SaveError(graphError)
      return { id, file: file.id, revision: file.version, header }
    }

    async function allFiles() {
      const files = new Map<string, Node>()
      const params = new URLSearchParams({ spaces: 'appDataFolder', q: "trashed = false and name contains '" + namePrefix + "'",
        fields: 'nextPageToken,incompleteSearch,files(id,name,description,version)', pageSize: '1000' })
      const seenPages = new Set<string>()
      do {
        const page = await request(api + 'files?' + params, { headers })
        if (page.incompleteSearch || !Array.isArray(page.files)) throw new SaveError(graphError)
        for (const file of page.files) {
          const node = fileNode(file)
          files.set(node.file, node)
        }
        if (page.nextPageToken === undefined) break
        if (typeof page.nextPageToken !== 'string' || !page.nextPageToken || seenPages.has(page.nextPageToken)) throw new SaveError(graphError)
        seenPages.add(page.nextPageToken)
        params.set('pageToken', page.nextPageToken)
      } while (true)
      return files
    }

    function graph(files: Map<string, Node>, cursor: string): History {
      const nodes = new Map([...files.values()].map(node => [node.id, node]))
      const heads = new Set(nodes.keys())
      for (const { header } of nodes.values()) {
        for (const parent of header.parents) {
          if (!nodes.has(parent)) throw new SaveError(graphError)
          heads.delete(parent)
        }
      }
      if ((heads.size === 0 && nodes.size > 0) || heads.size > 128) throw new SaveError(graphError)
      return { cursor, files, nodes, heads: [...heads].sort().map(id => nodes.get(id)!) }
    }

    async function history(prior: History | null): Promise<History> {
      let cursor = prior?.cursor
      if (!cursor) {
        const data = await request(api + 'changes/startPageToken?fields=startPageToken', { headers }, 65536)
        if (typeof data.startPageToken !== 'string' || !data.startPageToken) throw new SaveError(graphError)
        cursor = data.startPageToken
      }
      // Take the cursor before the first full listing to capture concurrent creates.
      let files = prior ? null : await allFiles()
      const seen = new Set<string>()
      while (!seen.has(cursor)) {
        seen.add(cursor)
        const params = new URLSearchParams({ pageToken: cursor, spaces: 'appDataFolder', pageSize: '1000',
          fields: 'nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,description,version,trashed))' })
        let page
        try { page = await request(api + 'changes?' + params, { headers }) } catch (error) {
          if (prior && error instanceof ExpiredCursor) return history(null)
          throw error
        }
        if (!Array.isArray(page.changes)) throw new SaveError(graphError)
        for (const change of page.changes) {
          if (!object(change) || typeof change.fileId !== 'string') throw new SaveError(graphError)
          if (!files) files = new Map(prior!.files)
          if (change.removed) files.delete(change.fileId)
          else {
            const f = change.file
            if (!object(f) || f.id !== change.fileId || typeof f.name !== 'string') throw new SaveError(graphError)
            if (f.trashed || !f.name.startsWith(namePrefix)) files.delete(change.fileId)
            else files.set(change.fileId, fileNode(f))
          }
        }
        if (page.nextPageToken === undefined) {
          if (typeof page.newStartPageToken !== 'string' || !page.newStartPageToken) throw new SaveError(graphError)
          return files ? graph(files, page.newStartPageToken) : { ...prior!, cursor: page.newStartPageToken }
        }
        if (typeof page.nextPageToken !== 'string' || !page.nextPageToken) throw new SaveError(graphError)
        cursor = page.nextPageToken
      }
      throw new SaveError(graphError)
    }

    async function download(node: Node, validate: Validate) {
      const snapshot = await request(api + 'files/' + encodeURIComponent(node.file) + '?alt=media', { headers })
      checkGame(snapshot.game, validate)
      const header = parseHeader(snapshot.header)
      if (digest(header) !== node.id || digest(headerFor(header.parents, snapshot.game)) !== node.id) throw new SaveError(graphError)
      return snapshot.game
    }

    async function append(parents: string[], game: GameState) {
      const header = headerFor(parents, game)
      const id = digest(header)
      const metadata = { name: namePrefix + id, description: JSON.stringify(header), parents: ['appDataFolder'], mimeType: 'application/json' }
      const boundary = 'orca_' + randomUUID()
      const part = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'
      const body = part + JSON.stringify(metadata) + '\r\n' + part + JSON.stringify({ header, game }) + '\r\n--' + boundary + '--\r\n'
      const result = await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'multipart/related; boundary=' + boundary }, body
      }, 65536)
      if (typeof result.id !== 'string' || !result.id) throw new SaveError('Google 백업의 저장 결과를 확인할 수 없습니다.')
      return { id, header, file: result.id, revision: typeof result.version === 'string' ? result.version : '' }
    }

    return { owner, history, download, append }
  }
  return { tokens, drive }
}
