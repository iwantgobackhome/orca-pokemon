import { checkGame, digest, digestPattern, GameValidationError, message, object, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'
import { createLocal } from './local.ts'
import type { LocalData, RecordRead, SaveHost } from './local.ts'
import { google } from './google.ts'
import type { Credentials, DesktopConfig, Fetch, History, Node } from './google.ts'
import { loopback } from './oauth.ts'

type Code = 'local' | 'connecting' | 'synced' | 'pending' | 'conflict' | 'error'
export type Resolution = { token: string, choice: 'local' } | { token: string, choice: 'cloud', head: string }
export type SyncStatus = {
  status: Code
  message: string
  lastSyncedAt: number | null
  conflict?: { token: string, heads: { id: string, label: string }[], localAvailable: boolean }
}
const credentialName = 'pokemon.google.v1'
const localMessage = '이 PC에 저장하고 있습니다.'
const offlineMessage = 'Google에 연결할 수 없습니다. 이 PC의 진행은 계속 저장됩니다.'
const signedError = '로컬 저장소나 보안 키를 읽고 쓸 수 없습니다. Orca 저장 공간과 운영체제 키 저장소를 확인하세요.'
const pendingMessage = '이 PC의 진행을 Google과 동기화할 예정입니다.'
const staleMessage = '진행이 바뀌었습니다. 동기화 상태에서 사용할 진행을 다시 선택해 주세요.'

function initial(game: GameState, seed: boolean): LocalData {
  return { version: 1, game, seed, owner: null, base: null, baseGame: null, lastSyncedAt: null }
}

export function createSave(orca: SaveHost, validateGame: Validate, options: { fetch?: Fetch } = {}) {
  const local = createLocal(orca, validateGame)
  const fetcher = options.fetch ?? globalThis.fetch
  let cloudTail = Promise.resolve()
  let localTail = Promise.resolve()
  // Advance this marker only for writes that actually descend from the observed local record.
  let observed: { tag: string | undefined } | null = null
  let status: SyncStatus = { status: 'local', message: localMessage, lastSyncedAt: null }
  let initializedStatus = false
  let login: AbortController | null = null
  let network: AbortController | null = null
  let restoredGeneration = 0
  let disposed = false
  let connectionEpoch = 0
  let account: string | null | undefined
  let accessCache: { credential: string, access: string, expires: number } | null = null
  let index: { owner: string, history: History } | null = null
  let verifiedHead = ''

  function cloudQueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = cloudTail.then(operation)
    cloudTail = result.then(() => {}, () => {})
    return result
  }

  function localQueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = localTail.then(operation)
    localTail = result.then(() => {}, () => {})
    return result
  }

  function update(code: Code, text: string, lastSyncedAt = status.lastSyncedAt) {
    status = { status: code, message: text, lastSyncedAt }
    initializedStatus = true
  }

  async function localAction<T>(action: () => Promise<T>): Promise<T> {
    try { return await action() } catch (error) {
      const text = message(error, signedError)
      update('error', text)
      if (error instanceof GameValidationError) throw error
      throw new SaveError(text, { cause: error })
    }
  }

  async function credentials(): Promise<Credentials | null> {
    try {
      const raw = await orca.secrets.get(credentialName)
      if (raw === null) { account = null; return null }
      const parsed: unknown = JSON.parse(raw)
      if (object(parsed) && typeof parsed.clientId === 'string' && typeof parsed.refreshToken === 'string' && parsed.refreshToken &&
          typeof parsed.owner === 'string' && digestPattern.test(parsed.owner) &&
          (parsed.clientSecret === undefined || typeof parsed.clientSecret === 'string')) {
        account = parsed.owner
        return parsed as unknown as Credentials
      }
    } catch { /* Keep the original credentials when the keyring cannot be opened. */ }
    throw new SaveError('Google 연결 정보를 읽을 수 없습니다. 운영체제 키 저장소를 확인해 주세요.')
  }

  function remote(signal: AbortSignal) {
    return google(fetcher, AbortSignal.any([signal, AbortSignal.timeout(30000)]))
  }

  async function accessFor(client: ReturnType<typeof google>, creds: Credentials) {
    const credential = digest(creds)
    if (accessCache?.credential === credential && accessCache.expires > Date.now() + 60000) return accessCache.access
    const token = await client.tokens(creds, { grant_type: 'refresh_token', refresh_token: creds.refreshToken })
    if (await client.drive(token.access).owner(creds) !== creds.owner) throw new SaveError('Google 계정이 변경되었습니다. 다시 연결하세요.')
    if (token.refresh && token.refresh !== creds.refreshToken) {
      creds.refreshToken = token.refresh
      await orca.secrets.set(credentialName, JSON.stringify(creds))
    }
    accessCache = { credential: digest(creds), access: token.access, expires: Date.now() + token.expiresIn * 1000 }
    return token.access
  }

  function conflict(record: RecordRead | null, owner: string, heads: Node[], foreign: boolean) {
    update('conflict', foreign ? '다른 Google 계정의 로컬 진행입니다. 복사하거나 복원할 진행을 직접 선택해 주세요.'
      : '서로 다른 진행이 있습니다. 이어서 사용할 진행을 선택해 주세요.')
    status.conflict = {
      token: digest([owner, record?.tag ?? null, heads.map(h => h.id)]),
      localAvailable: Boolean(record && !record.data.seed),
      heads: heads.map(h => ({ id: h.id, label: '보관 ' + h.header.caught + '마리 · 도구 ' + h.header.tools + '회 · ' + h.id.slice(0, 8) }))
    }
    return status.conflict
  }

  async function reconcile(epoch: number, resolution?: Resolution): Promise<GameState | null> {
    const record = await localQueue(() => localAction(async () => {
      const snapshot = await local.read()
      observed = { tag: snapshot?.tag }
      return snapshot
    }))
    const data = record?.data
    status.lastSyncedAt = data?.lastSyncedAt ?? null
    if (login || disposed || epoch !== connectionEpoch) return null
    const creds = await credentials()
    if (disposed || epoch !== connectionEpoch) return null
    if (!creds) { update('local', localMessage); return null }
    const controller = new AbortController()
    network = controller
    try {
      const client = remote(controller.signal)
      const drive = client.drive(await accessFor(client, creds))
      const history = await drive.history(index?.owner === creds.owner ? index.history : null)
      index = { owner: creds.owner, history }
      const { nodes, heads } = history
      const top = heads.length === 1 ? heads[0] : undefined
      const gameHash = data ? digest(data.game) : null
      const foreign = Boolean(data?.owner && !data.seed && data.owner !== creds.owner)
      if (!foreign && data?.base && !nodes.has(data.base)) throw new SaveError('이 PC의 기준 백업을 Google에서 찾지 못했습니다. 기존 계정과 백업을 확인해 주세요.')
      const different = top && data && !data.seed && gameHash !== top.header.gameHash
      const diverged = different && data.base !== top.id && data.baseGame !== gameHash
      const needsChoice = foreign || heads.length > 1 || Boolean(diverged)
      if (needsChoice) {
        const current = conflict(record, creds.owner, heads, foreign)
        if (!resolution) return null
        if (resolution.token !== current.token ||
            (resolution.choice === 'local' ? !current.localAvailable : resolution.choice !== 'cloud' || !heads.some(h => h.id === resolution.head))) {
          throw new SaveError(staleMessage)
        }
      } else if (resolution) {
        throw new SaveError(staleMessage)
      }
      const same = top && !foreign && data?.base === top.id && top.header.gameHash === gameHash
      const stamp = top ? digest([creds.owner, top.id, top.file, top.revision]) : ''
      if (same && stamp === verifiedHead) {
        return await localQueue(() => localAction(async () => {
          const latest = await local.read()
          if (latest?.tag === record?.tag) update('synced', 'Google 백업과 이 PC의 진행이 같습니다.')
          else update('pending', pendingMessage)
          return null
        }))
      }
      // Verify the authenticated remote body before selecting it or appending its child.
      const verified = new Map<string, GameState>()
      for (const h of heads) verified.set(h.id, await drive.download(h, validateGame))
      verifiedHead = stamp
      let selected: GameState | undefined
      let base: Node | undefined
      if (resolution?.choice === 'cloud') {
        selected = verified.get(resolution.head)
        if (heads.length === 1) base = top
      } else if (resolution?.choice === 'local') {
        selected = data?.game
      } else if (top && (!data || data.seed || data.baseGame === gameHash || top.header.gameHash === gameHash)) {
        selected = verified.get(top.id)
        base = top
      } else if (data && !data.seed) {
        selected = data.game
      }
      if (!selected) { update('pending', '게임을 시작하면 첫 Google 백업을 만듭니다.'); return null }
      if (top && digest(selected) === top.header.gameHash) base = top
      const current = await localQueue(() => localAction(local.read))
      if (current?.tag !== record?.tag) {
        if (resolution) throw new SaveError(staleMessage)
        if (!base && !foreign && selected === data?.game && current && observed?.tag === current.tag) {
          // The parent was verified while gameplay continued. Back up the newest
          // observed descendant, then check again after Drive accepts the request.
          selected = current.data.game
        } else {
          update('pending', pendingMessage)
          return null
        }
      }
      if (same) { update('synced', 'Google 백업과 이 PC의 진행이 같습니다.'); return null }
      controller.signal.throwIfAborted()
      const target = base ?? await drive.append(heads.map(h => h.id), selected)
      const next = { ...initial(selected, false), owner: creds.owner, base: target.id, baseGame: target.header.gameHash, lastSyncedAt: Date.now() }
      return await localQueue(() => localAction(async () => {
        controller.signal.throwIfAborted()
        const latest = await local.read()
        if (latest?.tag !== current?.tag) {
          // A valid local snapshot may already have reached Drive. Move the base
          // forward under its newer local descendant, retaining all intervening moves.
          if (!base && !foreign && latest && observed?.tag === latest.tag && current && digest(current.data.game) === target.header.gameHash) {
            await local.commit(latest, { ...next, game: latest.data.game })
            status.lastSyncedAt = next.lastSyncedAt
          }
          update('pending', pendingMessage)
          if (resolution) throw new SaveError(staleMessage)
          return null
        }
        const restored = !current || digest(current.data.game) !== target.header.gameHash
        await local.commit(current, next, Boolean(resolution && (restored || foreign)))
        update('synced', restored ? 'Google 백업에서 진행을 복원했습니다.' : 'Google에 진행을 백업했습니다.', next.lastSyncedAt)
        if (restored) restoredGeneration++
        return restored ? next.game : null
      }))
    } finally {
      if (network === controller) network = null
    }
  }

  function sync(resolution?: Resolution) {
    const epoch = connectionEpoch
    return cloudQueue(async () => {
      try { return await reconcile(epoch, resolution) } catch (error) {
        const text = message(error, offlineMessage)
        if (text === staleMessage && status.conflict) status.message = text
        else update('error', text)
        if (resolution) throw new SaveError(text)
        return null
      } finally {
        observed = null
      }
    })
  }

  function persist(game: GameState, seed: boolean, previous?: GameState | null) {
    const generation = restoredGeneration
    const copy = structuredClone(game)
    const expected = previous === undefined ? undefined : previous === null ? null : digest(previous)
    return localQueue(() => localAction(async () => {
      const record = await local.read()
      if ((seed && record) || generation !== restoredGeneration || (expected !== undefined && expected !== (record ? digest(record.data.game) : null))) {
        throw new SaveError('로컬 진행이 이미 바뀌었습니다. 현재 진행을 새로 읽어 주세요.')
      }
      checkGame(copy, validateGame)
      if (record && digest(copy) === digest(record.data.game)) return
      const data = record ? { ...record.data, game: copy, seed: false } : initial(copy, seed)
      if (!data.owner && !data.seed) {
        if (account === undefined) {
          try { await credentials() } catch { /* Local gameplay also works without readable Google credentials. */ }
        }
        data.owner = account ?? null
      }
      const tag = await local.commit(record, data)
      if (observed && observed.tag === record?.tag) observed.tag = tag
      if (status.status === 'synced') update('pending', pendingMessage)
    }))
  }

  function stopLogin() {
    login?.abort()
    login = null
  }

  return {
    load: () => localQueue(() => localAction(async () => (await local.read())?.data.game ?? null)),
    seed: (state: GameState) => persist(state, true, null),
    write: (state: GameState, previous?: GameState | null) => persist(state, false, previous),
    status: () => localQueue(async () => {
      if (!initializedStatus) {
        try {
          const record = await localAction(local.read)
          update((await credentials()) ? 'pending' : 'local', localMessage, record?.data.lastSyncedAt ?? null)
          if (status.status === 'pending') status.message = pendingMessage
        } catch (error) { update('error', message(error, signedError)) }
      }
      return structuredClone(status)
    }),
    connect: (input: Partial<DesktopConfig> = {}) => cloudQueue(async () => {
      if (disposed) throw new SaveError('저장 기능이 종료되었습니다.')
      const old = await credentials()
      const clientId = input.clientId?.trim() || old?.clientId
      const clientSecret = input.clientSecret?.trim() || (old?.clientId === clientId ? old?.clientSecret : undefined)
      if (!clientId || !/^[A-Za-z0-9_-]{1,220}\.apps\.googleusercontent\.com$/.test(clientId) || (clientSecret && clientSecret.length > 512)) {
        throw new SaveError('Google 데스크톱 앱의 클라이언트 ID를 입력해 주세요.')
      }
      stopLogin()
      const controller = new AbortController()
      const config = clientSecret ? { clientId, clientSecret } : { clientId }
      login = controller
      update('connecting', '시스템 브라우저에서 Google 계정을 선택해 주세요.')
      const fail = (text: string) => {
        if (login === controller) { login = null; update('error', text) }
      }
      try {
        return await loopback(config, controller.signal, input => cloudQueue(async () => {
          if (login !== controller) throw new SaveError('이미 종료한 로그인입니다.')
          const client = remote(controller.signal)
          const token = await client.tokens(config, { grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier, redirect_uri: input.redirect })
          if (!token.refresh) throw new SaveError('오프라인 연결 권한을 받지 못했습니다. Google 계정을 다시 연결해 주세요.')
          const owner = await client.drive(token.access).owner(config)
          controller.signal.throwIfAborted()
          const creds = { ...config, owner, refreshToken: token.refresh }
          await localQueue(() => localAction(async () => {
            controller.signal.throwIfAborted()
            const existing = await local.read()
            if (existing && !existing.data.owner && !existing.data.seed) {
              // Preserve the first connection even if it goes offline before its first upload.
              await local.commit(existing, { ...existing.data, owner: old?.owner ?? owner })
            }
            controller.signal.throwIfAborted()
            await orca.secrets.set(credentialName, JSON.stringify(creds))
            account = owner
          }))
          accessCache = { credential: digest(creds), access: token.access, expires: Date.now() + token.expiresIn * 1000 }
          if (login === controller) { login = null; update('pending', pendingMessage) }
        }), fail)
      } catch (error) { fail(message(error, 'Google 로그인을 시작할 수 없습니다.')); throw error }
    }),
    syncNow: () => sync(),
    resolveConflict: (choice: Resolution) => sync(choice),
    disconnect: () => {
      connectionEpoch++
      stopLogin()
      network?.abort()
      return cloudQueue(() => localAction(async () => {
        stopLogin()
        await orca.secrets.delete(credentialName)
        account = null
        accessCache = null
        index = null
        verifiedHead = ''
        update('local', localMessage)
      }))
    },
    dispose: () => { disposed = true; connectionEpoch++; stopLogin(); network?.abort(); accessCache = null }
  }
}
