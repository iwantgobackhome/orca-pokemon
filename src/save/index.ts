import { checkGame, digest, GameValidationError, message, object, SaveError } from './format.ts'
import type { GameState, Validate } from './format.ts'
import { createLocal } from './local.ts'
import type { LocalData, SaveHost } from './local.ts'
import { driveImport } from './drive-import.ts'
import { EmailUnverified, firestore, networkFailure, offlineConnection, OtherDevice, RemoteChanged, requireVerifiedEmail } from './firestore.ts'
import type { SaveConnection, SaveFetch } from './firestore.ts'

type Code = 'local' | 'connecting' | 'synced' | 'pending' | 'conflict' | 'displaced' | 'offline' | 'error'
type Mode = 'startup' | 'verified' | 'manual' | 'changed' | 'import' | 'skip'
export type Resolution = { token: string, choice: 'local' } | { token: string, choice: 'cloud', head: string }
type Head = { id: string, label: string, hash: string, load(): Promise<GameState> }
export type SyncStatus = {
  status: Code
  message: string
  lastSyncedAt: number | null
  progressPaused?: boolean
  offline?: true
  canReclaim?: boolean
  driveImport?: string
  conflict?: { token: string, heads: { id: string, label: string }[], localAvailable: boolean }
}
export type SaveOptions = SaveConnection & { fetch?: SaveFetch }
export const displacedMessage = '다른 PC에서 플레이를 이어 가고 있어요.'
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
  let active: { uid: string; epoch: number } | null = null
  let hold: { uid: string; reason: 'claiming' | 'displaced' | 'choice' | 'retry' } | null = null
  let pendingClaim: { uid: string } | null = null
  const paused = () => {
    const uid = provider.uid()
    return !!uid && (hold?.uid === uid || pendingClaim?.uid === uid)
  }
  let takeoverGeneration = 0
  const rebaseKey = 'pokemon.usage-rebase.v1'
  const lifetime = new AbortController()
  const checkpointKey = 'pokemon.save-session.v1.' + provider.projectId
  type Checkpoint = { uid: string | null; epoch: number | null; offline: boolean }
  let checkpoint: Checkpoint | null = null
  let offline = false
  let restoreAuth: (() => Promise<unknown>) | undefined

  async function readCheckpoint() {
    const raw = await orca.storage.get(checkpointKey)
    checkpoint = null
    if (raw === null) return
    if (typeof raw === 'string') {
      let value: unknown
      try { value = JSON.parse(raw) } catch { /* An unreadable checkpoint must never authorize taking a session. */ }
      if (object(value) && (value.uid === null || typeof value.uid === 'string') &&
          (value.epoch === null || (typeof value.epoch === 'number' && Number.isSafeInteger(value.epoch) && value.epoch > 0)) &&
          typeof value.offline === 'boolean') {
        checkpoint = { uid: value.uid, epoch: value.epoch, offline: value.offline }
        return
      }
    }
    checkpoint = { uid: null, epoch: null, offline: true }
  }

  async function remember(uid: string | null, epoch: number | null, disconnected: boolean) {
    if (checkpoint && uid === checkpoint.uid && epoch === checkpoint.epoch && disconnected === checkpoint.offline) return
    const next = { uid, epoch, offline: disconnected }
    await orca.storage.set(checkpointKey, JSON.stringify(next))
    checkpoint = next
  }

  async function goOffline(uid: string | null) {
    await localQueue(() => localAction(async () => {
      const record = await local.read()
      const data = record?.data
      // Older installations have only a refresh token and the signed save owner.
      // This identity is for local display; uploads always use a fresh authenticated UID.
      const prefix = ownerFor('')
      const lastUid = uid ?? checkpoint?.uid ?? (data?.owner?.startsWith(prefix) ? data.owner.slice(prefix.length) : null)
      const epoch = active && active.uid === lastUid ? active.epoch : checkpoint?.uid === lastUid ? checkpoint.epoch : null
      if (lastUid && provider.uid() === lastUid && data?.sessionConflict === lastUid) {
        hold = { uid: lastUid, reason: 'displaced' }
        offline = false
        update('displaced', displacedMessage)
        status.conflict = { token: record!.tag, localAvailable: true, heads: [] }
        return
      }
      await remember(lastUid, epoch, true)
      dirty = !!data && !data.seed && (!lastUid || data.owner !== ownerFor(lastUid) || digest(data.game) !== data.baseGame)
      offline = true
      hold = null
      update('offline', '오프라인으로 진행 중', data?.lastSyncedAt ?? null)
    }))
  }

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

  async function protectUnsynced(uid: string) {
    // Persist the choice before taking the remote lease, even if the process exits
    // after the lease commit and before it has fetched the cloud save.
    await localQueue(() => localAction(async () => {
      await orca.storage.set(rebaseKey, uid)
      const latest = await local.read()
      const data = latest?.data
      if (latest && data && !data.seed && data.baseGame !== digest(data.game) && data.sessionConflict !== uid) {
        await local.commit(latest, { ...data, sessionConflict: uid })
      }
    }))
  }

  async function reconcile(uid: string | null, mode: Mode, store: ReturnType<typeof firestore> | null,
      signal: AbortSignal, resolution?: Resolution, offer?: string, check = mode !== 'startup', recovering = false): Promise<GameState | null> {
    let record = await localQueue(() => localAction(async () => {
      let snapshot = await local.read()
      if ((mode === 'startup' || mode === 'verified') && uid && uid === provider.uid() && snapshot && !snapshot.data.seed && !snapshot.data.owner) {
        // Remember the first account even if its first read or upload goes offline.
        await local.commit(snapshot, { ...snapshot.data, owner: ownerFor(uid) })
        snapshot = await local.read()
      }
      observed = { tag: snapshot?.tag }
      return snapshot
    }))
    let data = record?.data
    let localHash = data ? digest(data.game) : null
    status.lastSyncedAt = data?.lastSyncedAt ?? null
    if (provider.uid() !== uid || lifetime.signal.aborted) return null
    if (!uid) {
      dirty = false
      active = hold = null
      offline = false
      importOwner = racedOwner = null
      delete status.driveImport
      update('local', localMessage)
      return null
    }
    const owner = ownerFor(uid)
    let bound = data?.owner === owner
    dirty = !!data && !data.seed && (!bound || data.baseGame !== localHash)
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
    if (!store) throw new SaveError(offlineMessage)
    let displaced = false
    if (recovering) {
      try {
        // The CAS claim retries only while absent or still ours, even if a
        // different installation claims between this read and the write.
        const claimed = await store.claim()
        assertAccount()
        active = { uid, epoch: claimed.epoch }
        await remember(uid, claimed.epoch, true)
      } catch (error) {
        if (!(error instanceof OtherDevice)) throw error
        displaced = true
      }
    }
    if (displaced || (check && !await store.checkSession(active?.uid === uid ? active.epoch : undefined))) {
      assertAccount()
      displaced = true
      hold = { uid, reason: 'displaced' }
      active = null
      takeoverGeneration++
      await protectUnsynced(uid)
      offline = false
      await remember(uid, checkpoint?.uid === uid ? checkpoint.epoch : null, false)
      record = await localQueue(() => localAction(local.read))
      data = record?.data
      localHash = data ? digest(data.game) : null
      bound = data?.owner === owner
      dirty = !!data && !data.seed && (!bound || data.baseGame !== localHash)
      update('displaced', displacedMessage)
      if (!dirty || !record) return null
      status.conflict = { token: record.tag, localAvailable: true, heads: [] }
    }
    const top = await store.read()
    assertAccount()
    if (status.driveImport && !importing && !displaced && data?.sessionConflict !== uid) {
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
    // A different process on this installation can advance the cloud head while
    // this worker is offline. Preserve the decision through the next sync request.
    if (recovering && bound && data?.base && data.base !== top?.updateTime && head?.hash !== localHash) racedOwner = owner
    const diverged = !!head && data && !data.seed && localHash !== head.hash && baseline !== localHash && baseline !== head.hash
    const missing = !head && bound && !!data?.base
    const raced = racedOwner === owner && (!head || head.hash !== localHash)
    const protectedLocal = (displaced || data?.sessionConflict === uid) && dirty && head?.hash !== localHash
    const needsChoice = protectedLocal || foreign || heads.length > 1 || diverged || missing || raced
    if (needsChoice) {
      if (protectedLocal && !displaced) hold = { uid, reason: 'choice' }
      update(displaced ? 'displaced' : 'conflict', displaced ? displacedMessage : foreign ? '다른 계정의 로컬 진행입니다. 이어갈 저장본을 직접 선택해 주세요.'
        : '서로 다른 진행이 있습니다. 이어서 사용할 진행을 선택해 주세요.')
      const conflict = { token: digest([owner, record?.tag, top?.updateTime, heads.map(h => h.id), importing]),
        localAvailable: !!data && !data.seed, heads: heads.map(({ id, label }) => ({ id, label })) }
      status.conflict = conflict
      if (displaced || !resolution) return null
      if (resolution.token !== conflict.token || (resolution.choice === 'local'
        ? !conflict.localAvailable : !heads.some(h => h.id === resolution.head))) throw new SaveError(staleMessage)
    } else if (resolution) {
      update('pending', staleMessage)
      throw new SaveError(staleMessage)
    }

    if (displaced) return null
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
      const same = !current?.data.sessionConflict && !restored && bound && current.data.base === target.updateTime && !current.data.seed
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

  // A Lobby replacement already identifies the displaced device. Pause immediately
  // without a Firestore request; reclaim will read the latest selectable cloud head.
  async function relayReplaced() {
    const uid = provider.uid()
    if (!uid || active?.uid !== uid || hold?.reason === 'displaced') return
    hold = { uid, reason: 'displaced' }
    active = null
    takeoverGeneration++
    update('displaced', displacedMessage)
    await protectUnsynced(uid)
    const record = await localQueue(() => localAction(local.read))
    if (provider.uid() === uid && hold?.reason === 'displaced' && record?.data.sessionConflict === uid) {
      status.conflict = { token: record.tag, localAvailable: true, heads: [] }
    }
  }

  function sync(mode: Mode, resolution?: Resolution, offer?: string) {
    const requestedUid = provider.uid()
    const claim = requestedUid && mode === 'startup' ? { uid: requestedUid } : null
    if (claim) pendingClaim = claim
    return cloudQueue(async () => {
      let uid = requestedUid
      if (provider.uid() !== uid) {
        if (claim && pendingClaim === claim) pendingClaim = null
        return null
      }
      const explicitReclaim = paused() && (hold?.reason === 'displaced' || hold?.reason === 'choice' || hold?.reason === 'retry')
      const resuming = !!uid && !offline && (mode === 'verified' || mode === 'manual' || mode === 'changed') &&
        (status.status === 'connecting' || (hold?.uid === uid && hold.reason === 'retry' && mode !== 'changed'))
      // An upload can receive a 403 after startup already claimed the session.
      // Retrying that upload must check the current owner, just like manual sync.
      if (mode === 'verified' && !resuming && status.status !== 'error') return null
      if (claim) hold = { uid: claim.uid, reason: 'claiming' }
      if (uid && paused() && mode !== 'startup' && !resuming && hold?.reason !== 'choice') return null
      if (offline && (resolution || mode === 'import' || mode === 'skip')) throw new SaveError('오프라인으로 진행 중입니다. 지금 동기화로 연결을 확인해 주세요.')
      const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)])
      let store: ReturnType<typeof firestore> | null = null
      try {
        const refreshToken = mode === 'manual' && (resuming || status.status === 'error')
        if (uid && (mode === 'startup' || resuming || refreshToken)) {
          requireVerifiedEmail(await provider.idToken(refreshToken))
          if (resuming) hold = { uid, reason: 'claiming' }
        }
        if (mode === 'startup') {
          restoreAuth = undefined
          await readCheckpoint()
          if (uid && !explicitReclaim && checkpoint?.offline && (!checkpoint.uid || checkpoint.uid === uid)) {
            await goOffline(uid)
            return null
          }
          offline = false
        } else if (offline && restoreAuth) {
          if (mode === 'changed' && !dirty) return null
          try { await restoreAuth() } catch (error) {
            if (networkFailure(error)) return null
            // A rejected refresh at cold start has no authenticated account.
            restoreAuth = undefined
            offline = false
            await remember(null, null, false)
            return reconcile(null, mode, null, signal)
          }
          restoreAuth = undefined
          uid = provider.uid()
          if (!uid) await remember(null, null, false)
        }
        if (uid) store = firestore(options, uid, fetcher, signal, validateGame)
        if (uid && store && (mode === 'startup' || (resuming && active?.uid !== uid))) {
          const account = uid
          const claimed = await store.claim(() => protectUnsynced(account))
          if (provider.uid() !== uid) return null
          if (claimed.takeover || await orca.storage.get(rebaseKey) === uid) takeoverGeneration++
          active = { uid, epoch: claimed.epoch }
          await remember(uid, claimed.epoch, false)
        }
        let result: GameState | null
        const recovering = offline && !!uid
        if (recovering && mode === 'changed' && !dirty) return null
        try {
          result = await reconcile(uid, resuming ? 'verified' : mode, store, signal, resolution, offer, mode !== 'startup', recovering)
        } catch (error) {
          if (!(error instanceof RemoteChanged) || !uid || provider.uid() !== uid) throw error
          racedOwner = ownerFor(uid)
          // Recheck ownership after a raced commit. A retry never claims another PC's session.
          result = await reconcile(uid, importOwner === racedOwner ? 'import' : 'startup', store, signal,
            undefined, status.driveImport, true)
        }
        if (recovering && uid && status.status !== 'offline') {
          offline = false
          await remember(uid, active?.epoch ?? checkpoint?.epoch ?? null, false)
        }
        if (paused() && hold?.reason !== 'displaced' &&
            (hold?.reason === 'claiming' || !status.conflict && !status.driveImport)) hold = null
        return result
      } catch (error) {
        if (lifetime.signal.aborted || provider.uid() !== uid) return null
        if (error instanceof EmailUnverified) {
          active = hold = null
          offline = false
          update('connecting', error.message)
          return null
        }
        if (uid && networkFailure(error) && !explicitReclaim && hold?.reason !== 'displaced' && hold?.reason !== 'choice') {
          await goOffline(uid)
          return null
        }
        const text = message(error, offlineMessage)
        if (offline && uid && !networkFailure(error)) {
          offline = false
          await remember(uid, checkpoint?.uid === uid ? checkpoint.epoch : null, false)
          hold = { uid, reason: 'retry' }
        }
        if (uid && (hold?.reason === 'claiming' || (resuming && !hold))) hold = { uid, reason: 'retry' }
        if (paused() && hold?.reason === 'displaced') {
          // Keep the local choice visible if fetching the remote choice failed.
          status = { ...status, status: 'displaced', message: displacedMessage }
        } else if (paused() && hold?.reason === 'retry') {
          const cause = text.replace(' 이 PC의 진행은 계속 저장됩니다.', '')
          update('error', cause + ' 이 PC에서 계속을 눌러 활성 PC와 저장본을 다시 확인해 주세요.')
        } else if (text === staleMessage) status.message = text
        else update('error', text)
        if (resolution || mode === 'import' || mode === 'skip') throw new SaveError(text)
        return null
      } finally {
        observed = null
        if (claim && pendingClaim === claim) pendingClaim = null
      }
    })
  }

  function persist(game: GameState, seed: boolean, previous?: GameState | null, account?: string) {
    const generation = restoredGeneration
    const copy = structuredClone(game)
    const expected = previous === undefined ? undefined : previous === null ? null : digest(previous)
    return localQueue(async () => {
      if (!seed && paused()) throw new SaveError(hold?.reason === 'displaced' ? displacedMessage : '활성 PC와 저장본을 확인해 주세요.')
      return localAction(async () => {
        const record = await local.read()
        if (account !== undefined && (offline || provider.uid() !== account || record?.data.owner !== ownerFor(account) ||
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
        dirty = (!!uid || offline) && !data.seed && (!uid || data.owner !== ownerFor(uid) || hash !== data.baseGame)
        if (dirty && status.status === 'synced') update('pending', pendingMessage)
        if (!dirty && uid && data.owner === ownerFor(uid) && data.baseGame === hash && status.status === 'pending' && !status.driveImport) {
          update('synced', '클라우드 백업과 이 PC의 진행이 같습니다.')
        }
      })
    })
  }

  function viewStatus() {
    const view = structuredClone(status)
    if (offline) view.offline = true
    if (paused()) {
      view.progressPaused = true
      if (pendingClaim?.uid !== provider.uid() && (hold?.reason === 'displaced' || hold?.reason === 'retry')) view.canReclaim = true
    }
    return view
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
      return viewStatus()
    }),
    offlineStartup: (restore: () => Promise<unknown>) => cloudQueue(async () => {
      restoreAuth = restore
      await readCheckpoint()
      await goOffline(provider.uid())
    }),
    get offlineUid() { return offline ? provider.uid() ?? checkpoint?.uid ?? null : null },
    get offlineVerified() { return offline && !!checkpoint?.epoch && (!provider.uid() || provider.uid() === checkpoint.uid) },
    get currentStatus() { return viewStatus() },
    get progressPaused() { return paused() },
    acknowledgeBaseline: (generation: number) => localQueue(async () => {
      if (generation === takeoverGeneration && !paused()) await orca.storage.delete(rebaseKey)
    }),
    get takeoverGeneration() { return takeoverGeneration },
    resumeVerified: () => sync('verified'),
    get claimed() { return !offline && !!active && active.uid === provider.uid() && !paused() },
    needsUpload: () => !paused() && (!!provider.uid() || offline) && dirty && !status.driveImport && !status.conflict,
    relayReplaced,
    startup: () => sync('startup'),
    syncNow: () => sync('manual'),
    uploadChanged: () => sync('changed'),
    resolveConflict: (choice: Resolution) => sync(importOwner && status.driveImport ? 'import' : 'manual', choice, status.driveImport),
    importDrive: (offer: string) => sync('import', undefined, offer),
    skipDrive: (offer: string) => sync('skip', undefined, offer),
    dispose: () => lifetime.abort()
  }
}
