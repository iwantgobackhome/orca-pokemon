import { checkGame, digest, GameValidationError, message, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'
import { createLocal } from './local.ts'
import type { LocalData, SaveHost } from './local.ts'
import { driveImport } from './drive-import.ts'
import { firestore, offlineConnection, RemoteChanged } from './firestore.ts'
import type { SaveConnection, SaveFetch } from './firestore.ts'

type Code = 'local' | 'connecting' | 'synced' | 'pending' | 'conflict' | 'error'
type Mode = 'startup' | 'manual' | 'changed' | 'import' | 'skip'
export type Resolution = { token: string, choice: 'local' } | { token: string, choice: 'cloud', head: string }
type Head = { id: string, label: string, hash: string, load(): Promise<GameState> }
export type SyncStatus = {
  status: Code
  message: string
  lastSyncedAt: number | null
  driveImport?: string
  conflict?: { token: string, heads: { id: string, label: string }[], localAvailable: boolean }
}
export type SaveOptions = SaveConnection & { fetch?: SaveFetch }
const localMessage = '이 PC에 저장하고 있습니다. 트레이너 계정에 로그인하면 클라우드와 동기화할 수 있어요.'
const offlineMessage = '클라우드에 연결할 수 없습니다. 이 PC의 진행은 계속 저장됩니다.'
const signedError = '로컬 저장소나 보안 키를 읽고 쓸 수 없습니다. Orca 저장 공간과 운영체제 키 저장소를 확인하세요.'
const pendingMessage = '이 PC에 저장했습니다. 다음 클라우드 백업을 기다립니다.'
const staleMessage = '진행이 바뀌었습니다. 동기화 상태에서 사용할 진행을 다시 선택해 주세요.'

function initial(game: GameState, seed: boolean): LocalData {
  return { version: 1, game, seed, owner: null, base: null, baseGame: null, lastSyncedAt: null }
}

function queue() {
  let tail = Promise.resolve()
  return <T>(operation: () => Promise<T>) => {
    const result = tail.then(operation)
    tail = result.then(() => {}, () => {})
    return result
  }
}

export function createSave(orca: SaveHost, validateGame: Validate, options: SaveOptions = offlineConnection) {
  const local = createLocal(orca, validateGame)
  const fetcher = options.fetch ?? globalThis.fetch
  const legacy = driveImport(orca, fetcher, validateGame)
  const provider = options.provider
  const ownerFor = (uid: string) => 'firebase:' + provider.projectId + '/' + uid
  const cloudQueue = queue(), localQueue = queue()
  let observed: { tag: string | undefined } | null = null
  let status: SyncStatus = { status: 'local', message: localMessage, lastSyncedAt: null }
  let initializedStatus = false
  let restoredGeneration = 0
  let dirty = false
  let importOwner: string | null = null
  let racedOwner: string | null = null
  const lifetime = new AbortController()

  function update(code: Code, text: string, lastSyncedAt = status.lastSyncedAt) {
    status = { status: code, message: text, lastSyncedAt, ...(status.driveImport && { driveImport: status.driveImport }) }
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

  async function reconcile(uid: string | null, mode: Mode, resolution?: Resolution, offer?: string): Promise<GameState | null> {
    const record = await localQueue(() => localAction(async () => {
      let snapshot = await local.read()
      if (mode === 'startup' && uid && uid === provider.uid() && snapshot && !snapshot.data.seed && !snapshot.data.owner) {
        // Remember the first account even if its first read or upload goes offline.
        await local.commit(snapshot, { ...snapshot.data, owner: ownerFor(uid) })
        snapshot = await local.read()
      }
      observed = { tag: snapshot?.tag }
      return snapshot
    }))
    const data = record?.data
    const localHash = data ? digest(data.game) : null
    status.lastSyncedAt = data?.lastSyncedAt ?? null
    if (provider.uid() !== uid || lifetime.signal.aborted) return null
    if (!uid) {
      dirty = false
      importOwner = racedOwner = null
      delete status.driveImport
      update('local', localMessage)
      return null
    }
    const owner = ownerFor(uid)
    const bound = data?.owner === owner
    dirty = !!data && !data.seed && (!bound || data.baseGame !== localHash)
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)])
    const assertAccount = () => {
      signal.throwIfAborted()
      if (provider.uid() !== uid) throw new SaveError('저장 계정이 바뀌었습니다. 다시 동기화해 주세요.')
    }
    const creds = await legacy.credentials()
    assertAccount()
    if (creds) status.driveImport = digest([owner, creds.owner])
    else delete status.driveImport
    if (mode === 'import' || mode === 'skip') {
      if (!creds || offer !== status.driveImport) throw new SaveError(staleMessage)
      if (mode === 'skip') {
        await legacy.disconnect()
        delete status.driveImport
        importOwner = null
      } else importOwner = owner
    }
    const importing = Boolean(creds && importOwner === owner && (mode === 'import' || resolution))
    if (mode === 'changed' && (!dirty || status.conflict || status.driveImport)) return null
    const store = firestore(options, uid, fetcher, signal, validateGame)
    const top = await store.read()
    assertAccount()
    if (status.driveImport && !importing) {
      if (!status.conflict || importOwner !== owner) update('pending', '이전에 연결한 Drive 백업을 가져올지 선택해 주세요.')
      return null
    }
    const drive = importing && creds ? await legacy.open(creds, signal) : null
    const heads: Head[] = []
    if (top) heads.push({ id: top.digest, hash: top.digest,
      label: '보관 ' + Object.keys(top.game.box).length + '마리 · 도구 ' + top.game.counters.tools + '회 · ' + top.digest.slice(0, 8),
      load: async () => top.game })
    for (const node of drive?.heads ?? []) {
      if (!heads.some(h => h.hash === node.header.gameHash)) heads.push({ id: node.id, hash: node.header.gameHash,
        label: 'Drive · 보관 ' + node.header.caught + '마리 · 도구 ' + node.header.tools + '회 · ' + node.id.slice(0, 8),
        load: () => drive!.download(node) })
    }
    // Drive's old owner and revision are meaningful only while explicitly importing its verified account.
    const legacyBound = !!(drive && data?.owner && data.owner === creds?.owner)
    const foreign = !!data?.owner && !data.seed && !bound && !legacyBound
    const baseline = bound || legacyBound ? data?.baseGame : null
    const head = heads[0]
    const diverged = !!head && data && !data.seed && localHash !== head.hash && baseline !== localHash && baseline !== head.hash
    const missing = !head && bound && !!data?.base
    const raced = racedOwner === owner && (!head || head.hash !== localHash)
    const needsChoice = foreign || heads.length > 1 || diverged || missing || raced
    if (needsChoice) {
      update('conflict', foreign ? '다른 계정의 로컬 진행입니다. 이어갈 저장본을 직접 선택해 주세요.'
        : '서로 다른 진행이 있습니다. 이어서 사용할 진행을 선택해 주세요.')
      const conflict = { token: digest([owner, record?.tag, top?.updateTime, heads.map(h => h.id), importing]),
        localAvailable: !!data && !data.seed, heads: heads.map(({ id, label }) => ({ id, label })) }
      status.conflict = conflict
      if (!resolution) return null
      if (resolution.token !== conflict.token || (resolution.choice === 'local'
        ? !conflict.localAvailable : !heads.some(h => h.id === resolution.head))) throw new SaveError(staleMessage)
    } else if (resolution) {
      update('pending', staleMessage)
      throw new SaveError(staleMessage)
    }

    let selectedHead = resolution?.choice === 'cloud' ? heads.find(h => h.id === resolution.head) : undefined
    if (!resolution && head && (!data || data.seed || baseline === localHash || head.hash === localHash)) selectedHead = head
    let selected = selectedHead ? await selectedHead.load() : data && !data.seed ? data.game : null
    const finishImport = async () => {
      if (importing) {
        assertAccount()
        await legacy.disconnect()
        delete status.driveImport
        importOwner = null
      }
    }
    if (!selected) {
      await finishImport()
      // The player may have chosen a starter during the remote read.
      update('pending', dirty ? pendingMessage : '게임을 시작하면 첫 클라우드 백업을 만듭니다.')
      return null
    }
    const upload = digest(selected) !== top?.digest
    if (upload && (mode === 'startup' || mode === 'skip')) {
      dirty = true
      update('pending', pendingMessage)
      return null
    }
    assertAccount()
    const current = await localQueue(() => localAction(local.read))
    if (current?.tag !== record?.tag) {
      if (upload && !resolution && !importing && !selectedHead && !foreign && current && observed?.tag === current.tag) {
        selected = current.data.game
      } else {
        update('pending', pendingMessage)
        if (resolution) throw new SaveError(staleMessage)
        return null
      }
    }
    const target = upload ? await store.write(selected, top) : top!
    assertAccount()
    return localQueue(() => localAction(async () => {
      const latest = await local.read()
      assertAccount()
      const next = { ...initial(selected, false), owner, base: target.updateTime, baseGame: target.digest, lastSyncedAt: Date.now() }
      if (latest?.tag !== current?.tag) {
        // Record the uploaded ancestor under its newer local descendant, retaining intervening moves.
        if (upload && !foreign && current && digest(current.data.game) === target.digest && latest && observed?.tag === latest.tag) {
          await local.commit(latest, { ...next, game: latest.data.game })
          status.lastSyncedAt = next.lastSyncedAt
        }
        dirty = true
        update('pending', pendingMessage)
        if (resolution) throw new SaveError(staleMessage)
        return null
      }
      const restored = !current || digest(current.data.game) !== target.digest
      const same = !restored && bound && current.data.base === target.updateTime && !current.data.seed
      if (!same) await local.commit(current, next, Boolean(current && (resolution || importing) && (restored || foreign)))
      if (restored) restoredGeneration++
      dirty = false
      racedOwner = null
      // Local restoration is durable at this point. Let the session reload it
      // even if removing the old credential fails. The offer remains retryable.
      try { await finishImport() } catch {
        update('error', '진행을 저장했지만 Drive 연결을 해제하지 못했습니다. 가져오기를 다시 눌러 주세요.', next.lastSyncedAt)
        return restored ? selected : null
      }
      update('synced', restored ? '클라우드 백업에서 진행을 복원했습니다.' : '클라우드 백업과 이 PC의 진행이 같습니다.',
        same ? current.data.lastSyncedAt : next.lastSyncedAt)
      return restored ? selected : null
    }))
  }

  function sync(mode: Mode, resolution?: Resolution, offer?: string) {
    const uid = provider.uid()
    return cloudQueue(async () => {
      try {
        try { return await reconcile(uid, mode, resolution, offer) }
        catch (error) {
          if (!(error instanceof RemoteChanged) || !uid || provider.uid() !== uid) throw error
          racedOwner = ownerFor(uid)
          // Re-read the winner and build fresh choices. Never retry a failed write unconditionally.
          return await reconcile(uid, importOwner === racedOwner ? 'import' : 'startup', undefined, status.driveImport)
        }
      } catch (error) {
        const text = message(error, offlineMessage)
        if (text === staleMessage) status.message = text
        else update('error', text)
        if (resolution || mode === 'import' || mode === 'skip') throw new SaveError(text)
        return null
      } finally { observed = null }
    })
  }

  function persist(game: GameState, seed: boolean, previous?: GameState | null, account?: string) {
    const generation = restoredGeneration
    const copy = structuredClone(game)
    const expected = previous === undefined ? undefined : previous === null ? null : digest(previous)
    return localQueue(() => localAction(async () => {
      const record = await local.read()
      if (account !== undefined && (provider.uid() !== account || record?.data.owner !== ownerFor(account) ||
          status.conflict || status.driveImport)) throw new SaveError('교환하기 전에 계정과 저장본을 확인해 주세요.')
      if ((seed && record) || generation !== restoredGeneration || (expected !== undefined && expected !== (record ? digest(record.data.game) : null))) {
        throw new SaveError('로컬 진행이 이미 바뀌었습니다. 현재 진행을 새로 읽어 주세요.')
      }
      checkGame(copy, validateGame)
      const hash = digest(copy)
      if (record && hash === digest(record.data.game)) return
      const data = record ? { ...record.data, game: copy, seed: false } : initial(copy, seed)
      const uid = provider.uid()
      if (uid && !data.owner && !data.seed) data.owner = ownerFor(uid)
      const tag = await local.commit(record, data)
      if (observed && observed.tag === record?.tag) observed.tag = tag
      dirty = !!uid && !data.seed && (data.owner !== ownerFor(uid) || hash !== data.baseGame)
      if (dirty && status.status === 'synced') update('pending', pendingMessage)
      if (!dirty && uid && data.owner === ownerFor(uid) && data.baseGame === hash && status.status === 'pending' && !status.driveImport) {
        update('synced', '클라우드 백업과 이 PC의 진행이 같습니다.')
      }
    }))
  }

  return {
    load: () => localQueue(() => localAction(async () => (await local.read())?.data.game ?? null)),
    seed: (state: GameState) => persist(state, true, null),
    write: (state: GameState, previous?: GameState | null, account?: string) => persist(state, false, previous, account),
    status: () => localQueue(async () => {
      if (!initializedStatus) {
        try {
          const record = await localAction(local.read)
          const uid = provider.uid()
          update(uid ? 'pending' : 'local', uid ? pendingMessage : localMessage, record?.data.lastSyncedAt ?? null)
        } catch (error) { update('error', message(error, signedError)) }
      }
      return structuredClone(status)
    }),
    get currentStatus() { return structuredClone(status) },
    needsUpload: () => !!provider.uid() && dirty && !status.driveImport && !status.conflict,
    startup: () => sync('startup'),
    syncNow: () => sync('manual'),
    uploadChanged: () => sync('changed'),
    resolveConflict: (choice: Resolution) => sync(importOwner && status.driveImport ? 'import' : 'manual', choice, status.driveImport),
    importDrive: (offer: string) => sync('import', undefined, offer),
    skipDrive: (offer: string) => sync('skip', undefined, offer),
    dispose: () => lifetime.abort()
  }
}
