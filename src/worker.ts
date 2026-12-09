import { isDeepStrictEqual } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { validateGame, type GameEvent, type GameState } from './engine/index.ts'
import { createSave, type SaveOptions, type SyncStatus } from './save/index.ts'
import { networkFailure } from './save/firestore.ts'
import { uploadPolicy } from './save/policy.ts'
import { GameValidationError, SaveError } from './save/format.ts'
import { allyBack, battleFormArt, buddyBattle, buddySprite, encryptedPetAtlas, dexDetail, dexPage, readCatalog, snapshot, sprite } from './host/catalog.ts'
import { formArtQuery } from './host/requests.ts'
import { allyBackQuery, conflictChoice, dexSpriteQuery, fields, identifier, invalidRequest, pageQuery, playerAction, spriteQuery,
  weatherSearchQuery, weatherSetParams } from './host/requests.ts'
import { completionEvents, tokensEvent, toolEvent, workspaceEvent } from './host/events.ts'
import { gameSession } from './host/game.ts'
import { trainingImage, trainingRead } from './host/isekai.ts'
import type { BattleEvent } from './engine/battle/types.ts'
import { deskBattleFeed, deskPanes } from './host/desk.ts'
import { HOUR_MS, REAL_WEATHER_MAX_AGE } from './engine/environment.ts'
import { WORK_GAP } from './engine/work-activity.ts'
import { searchCities, weatherPoller } from './host/weather.ts'
import { multiplayerPanel } from './host/multiplayer.ts'
import { receiptSync } from './multiplayer/receipt-sync.ts'
import { createMultiplayer, MultiplayerError } from './multiplayer/index.ts'
import type { TransportOptions } from './multiplayer/relay.ts'
import { autoCatchPlan, throwCount } from './engine/auto-catch.ts'

let stop: (() => Promise<void>) | undefined
let saveTriggers: { accountChanged(): Promise<SyncStatus>, priority(): Promise<SyncStatus> } | undefined

// Call after Firebase sign-in/sign-out and after the signed trade result is durable.
export function refreshSaveAccount() { return saveTriggers?.accountChanged() }
export function prioritySave() { return saveTriggers?.priority() }

declare module 'orca' {
  interface PluginRequests {
    'battle.panelPresence': { input: { panel: string; visible: boolean }; output: null }
    'sync.reclaim': { input: null | undefined; output: SyncStatus }
  }
}

type DeskLink = typeof import('../desk/bridge/link.mjs')

export default function activate(orca: OrcaWorkerApi) {
  // The host test runner must never claim the user's physical port.
  return activateWorker(orca, process.env.NODE_TEST_CONTEXT ? undefined : () => import('../desk/bridge/link.mjs'))
}

export async function activateWorker(orca: OrcaWorkerApi, loadLink?: () => Promise<DeskLink>, connection?: SaveOptions,
    multiplayerOptions: { client?: ReturnType<typeof createMultiplayer>; transport?: TransportOptions } = {}) {
  await deactivate()
  const catalog = await readCatalog()
  const client = multiplayerOptions.client ?? createMultiplayer(orca)
  // A network or keyring failure must leave the signed offline game playable.
  let restoreError: unknown
  try { await client.restoreSession() } catch (error) { restoreError = error }
  const save = createSave(orca, validateGame, connection ?? { provider: client.provider, deviceId: client.deviceId })
  let syncState: SyncStatus = await save.status()
  let closed = false
  let wasPaused = false
  let wasOffline = false
  let wasClaimed = false
  let hasBuddy = false
  let publishedState: GameState | undefined
  const desk = deskBattleFeed(catalog)
  let pulse: NodeJS.Timeout | undefined
  let expiry: NodeJS.Timeout | undefined
  let catchTimer: NodeJS.Timeout | undefined
  let catchAttempt = ''
  let catchGeneration = 0
  const battlePanels = new Map<string, NodeJS.Timeout>()
  let battleTimer: NodeJS.Timeout | undefined
  let battleAttempt = ''
  let battleGeneration = 0
  const policy = uploadPolicy(() => background('클라우드 동기화', runSync(save.uploadChanged)))
  let pollingTokens = false
  let barText = ''
  const pollWeather = await weatherPoller(fetch, orca.storage)

  function notify() {
    if (closed || pulse) return
    pulse = setTimeout(() => {
      pulse = undefined
      if (!closed) orca.panels.post('game.changed', null)
    }, 100).unref()
  }

  function suspendActivity() {
    wasPaused = true
    cancelAutoCatch()
    cancelAutoBattle()
    clearTimeout(expiry)
    completions.dispose()
    multiplayer.suspend()
  }

  async function updateStatus() {
    const waitingForVerification = syncState.status === 'connecting'
    const next = await save.status()
    if (!isDeepStrictEqual(next, syncState)) {
      syncState = next
      notify()
    }
    if (!closed) {
      policy.refresh(save.needsUpload(), next.lastSyncedAt)
      if (next.offline && !wasOffline) multiplayer.suspend()
      if ((wasOffline || waitingForVerification) && save.claimed) {
        multiplayer.start()
      }
      if (save.claimed && !wasClaimed && publishedState) multiplayer.syncProfile(publishedState)
      wasClaimed = save.claimed
      wasOffline = !!next.offline
      if (save.progressPaused && !wasPaused) {
        suspendActivity()
      } else if (!save.progressPaused && wasPaused && publishedState) {
        scheduleBoundary(publishedState)
        scheduleAutoCatch(publishedState)
        scheduleAutoBattle()
        multiplayer.start()
        void pollHostUpdates()
      }
      wasPaused = save.progressPaused
    }
    return next
  }

  function backgroundError(phase: string, error: unknown) {
    if (closed) return
    // Host messages can contain paths or credentials. Only log known local diagnostics.
    const knownSave = ['게임 데이터 형식을 확인할 수 없습니다.', '로컬 진행이 이미 바뀌었습니다. 현재 진행을 새로 읽어 주세요.',
      '다른 작업에서 로컬 저장을 바꿨습니다. 진행을 새로 읽어 주세요.',
      '로컬 저장의 서명이나 형식을 확인할 수 없습니다. 원래 PC의 저장소와 보안 키를 확인하세요.',
      '로컬 저장소나 보안 키를 읽고 쓸 수 없습니다. Orca 저장 공간과 운영체제 키 저장소를 확인하세요.']
    const cause = error instanceof SaveError && error.cause instanceof Error ? error.cause : error
    const code = cause instanceof Error && 'code' in cause ? cause.code : null
    const knownCode = ['rate_limited', 'timeout', 'unavailable', 'capability_denied', 'invalid_params',
      'EACCES', 'EBUSY', 'EIO', 'ENOENT', 'ENOSPC', 'EPERM', 'ETIMEDOUT']
    const reason = error instanceof GameValidationError ? error.message
      : error instanceof SaveError ? (knownSave.includes(error.message) ? error.message : '저장 작업 오류')
      : cause instanceof TypeError ? 'TypeError' : cause instanceof RangeError ? 'RangeError' : '작업 오류'
    // Match only a frame from this plugin's source URL; omit the machine-specific prefix.
    const source = new URL('./', import.meta.url).href
    const frame = cause instanceof Error ? cause.stack?.split('\n').slice(1).find(line => line.includes(source)) : null
    const location = frame?.split(source)[1]?.match(/^((?:engine|host|save)\/[a-z-]+\.ts:\d+:\d+)\)?$/)?.[1]
    const details = [phase, reason, typeof code === 'string' && knownCode.includes(code) ? code : '', location].filter(Boolean)
    orca.log('포켓몬 진행을 갱신하지 못했습니다. ' + details.join(' · '))
    notify()
  }
  function background(phase: string, work: Promise<unknown>) {
    void work.catch(error => backgroundError(phase, error))
  }

  function scheduleBoundary(game: GameState) {
    clearTimeout(expiry)
    const now = Date.now()
    const local = new Date(now)
    const nextHour = now + HOUR_MS - ((local.getMinutes() * 60 + local.getSeconds()) * 1000 + local.getMilliseconds())
    const readingExpiry = game.settings?.weather?.mode === 'real' && game.realWeather ? game.realWeather.at + REAL_WEATHER_MAX_AGE + 1 : 0
    const campTimes = (game.isekai?.runs ?? []).filter(r => !r.resting).map(r => (game.workActivity?.lastAt ?? r.startedAt) + WORK_GAP)
    const boundary = Math.min(...[...campTimes, game.encounter?.expiresAt ?? game.cooldownUntil, game.bugBoostUntil,
      game.bigTaskBoostUntil ?? 0, readingExpiry, nextHour].filter(t => t > now))
    if (closed || save.progressPaused || !Number.isFinite(boundary)) return
    expiry = setTimeout(() => background('시간 경계 진행 조회', session.get().then(state => {
      scheduleBoundary(state)
      notify()
    })), Math.min(boundary - now, 2147483647)).unref()
  }

  function cancelAutoCatch() {
    clearTimeout(catchTimer)
    catchAttempt = ''
    catchGeneration++
  }

  function scheduleAutoCatch(game: GameState) {
    if (save.progressPaused) return
    const plan = autoCatchPlan(game, catalog, Date.now())
    const wild = game.encounter
    const count = throwCount(game)
    const key = wild && plan.status === 'ready' ? wild.id + '/' + count + '/' + plan.ball : ''
    if (key === catchAttempt) return plan.status
    cancelAutoCatch()
    if (wild && plan.status === 'ready' && !closed) {
      catchAttempt = key
      const generation = catchGeneration
      const valid = () => !closed && !save.progressPaused && generation === catchGeneration
      catchTimer = setTimeout(() => {
        background('자동 포획', session.autoThrow({ type: 'throw', source: 'auto', encounterId: wild.id,
          expectedThrows: count, ball: plan.ball, timing: 1 }, valid).catch(error => {
          // Validation already retried the signed revision. Wait for a new
          // publication before scheduling this encounter again.
          if (valid() && error instanceof GameValidationError) cancelAutoCatch()
          throw error
        }).finally(() => {
          // A failed write or an obsolete selection may leave the same attempt eligible.
          if (valid() && publishedState) { cancelAutoCatch(); scheduleAutoCatch(publishedState) }
        }))
      }, count ? 4000 : 2750).unref()
    }
    return plan.status
  }

  function cancelAutoBattle() {
    clearTimeout(battleTimer)
    battleAttempt = ''
    battleGeneration++
  }

  function scheduleAutoBattle() {
    const b = publishedState?.battle
    if (closed || save.progressPaused || battlePanels.size || !b?.auto || b.opponent.mode === 'friend' ||
        (b.phase !== 'intro' && b.phase !== 'turn')) {
      if (battleAttempt) cancelAutoBattle()
      return
    }
    const { id, seq } = b
    const key = id + '/' + seq
    if (key === battleAttempt) return
    cancelAutoBattle()
    battleAttempt = key
    const generation = battleGeneration
    const valid = () => !closed && !save.progressPaused && generation === battleGeneration
    battleTimer = setTimeout(() => {
      background('자동 전투', session.battleTurn({ type:'battle.act', id, seq, action:{ type:'auto' } }, valid)
        .catch(error => {
          if (valid() && error instanceof GameValidationError) cancelAutoBattle()
          throw error
        }).finally(() => {
          // Publication usually arms the next turn. Retry a transient failure at normal cadence.
          if (valid()) { cancelAutoBattle(); scheduleAutoBattle() }
        }))
    }, 900).unref()
  }

  function published(game: GameState, event?: GameEvent, previous?: GameState, _evolved = false, events?: BattleEvent[]) {
    if (closed) return
    desk.publish(game, previous, !event, events)
    publishedState = game
    multiplayer.syncProfile(game)
    if (game.hall?.pending?.length) void multiplayer.flushHall()
    if (!event) { cancelAutoCatch(); cancelAutoBattle() }
    const catchStatus = scheduleAutoCatch(game)
    scheduleAutoBattle()
    hasBuddy = !!game.buddy
    const buddy = game.buddy ? game.box[game.buddy] : undefined
    const label = catchStatus === 'empty' ? '볼이 없어 자동 포획을 멈췄어요 · 상점'
      : game.encounter ? '야생 발견! · ' + catalog[game.encounter.speciesId - 1].name
      : buddy ? catalog[buddy.speciesId - 1].name + ' 레벨 ' + buddy.level : '첫 포켓몬을 선택하세요'
    if (barText !== label) {
      barText = label
      background('상태 표시줄 갱신', orca.host.call('statusBar.update', {
        id: 'buddy', text: label,
        icon: game.encounter ? 'zap' : 'star',
        tone: game.encounter ? 'warning' : 'neutral',
        tooltip: '오른쪽 사이드바에서 포켓몬 도감을 여세요.',
      }))
    }
    scheduleBoundary(game)
    if (event) {
      syncState = save.currentStatus
      policy.refresh(save.needsUpload(), syncState.lastSyncedAt)
    }
    notify()
  }
  const receiptAccount=()=>save.claimed ? client.provider.uid() : save.offlineVerified ? save.offlineUid : null
  const receipts=receiptSync(client.provider,client.deviceId,catalog,orca.storage,receiptAccount,()=>save.claimed && !save.progressPaused,multiplayerOptions.transport)
  await receipts.restore().catch(()=>{})
  const session = gameSession(save, catalog, published, Date.now, Math.random,receiptAccount,receipts.seedBook)
  const panes = deskPanes(orca.host)

  async function refreshWeather(game: GameState) {
    if (save.progressPaused) return
    const generation = save.takeoverGeneration
    const city = game.settings?.weather?.city
    const event = await pollWeather(game, Date.now())
    if (!closed && !save.progressPaused && generation === save.takeoverGeneration && event && city) await session.weather(event, city)
  }

  async function runSync(operation: () => Promise<GameState | null>) {
    try {
      if (save.claimed && operation!==save.startup) await receipts.flush(session).catch(()=>{})
      const result = operation()
      if (!closed && save.progressPaused && !wasPaused) suspendActivity()
      if (await result && !closed) await session.reload()
    } finally { await updateStatus() }
    if (save.claimed && !closed) background('포획 시드',receipts.refresh())
    return syncState
  }

  async function pollHostUpdates() {
    if (closed || save.progressPaused) return
    const generation = save.takeoverGeneration
    if (save.claimed) background('포획 시드',receipts.refresh())
    if (receipts.retryDue()) background('포획 영수증 재시도',runSync(save.uploadChanged))
    let phase = '정기 진행 조회'
    try {
      const state = await session.get()
      if (state.hall?.pending?.length) void multiplayer.flushHall()
      if (closed || save.progressPaused || generation !== save.takeoverGeneration) return
      background('날씨 갱신', refreshWeather(state))
      if (!state.buddy || pollingTokens) return
      pollingTokens = true
      try {
        phase = '에이전트 사용량 조회'
        const result = await orca.host.call('agent.listSessions', {limit: 200})
        phase = '토큰 반영'
        if (!closed && !save.progressPaused && generation === save.takeoverGeneration) await session.action(tokensEvent(result.sessions), true)
      } finally { pollingTokens = false }
    } catch (error) { backgroundError(phase, error) }
  }

  // Do not echo provider errors, payloads, keys, paths or OAuth parameters through IPC.
  function handle(name: string, handler: (input: unknown) => unknown) {
    orca.panels.handle(name, async input => {
      try { return await handler(input) } catch (error) {
        if (error instanceof SaveError) {
          if (error instanceof GameValidationError) orca.log(name + ' · ' + error.message)
          await updateStatus()
          throw error
        }
        if (error instanceof MultiplayerError) throw error
        if (error instanceof Error && 'code' in error && error.code === 'invalid_params') throw error
        throw new Error('요청을 완료하지 못했습니다. 로컬 도감과 저장 상태를 확인해 주세요.')
      }
    })
  }
  async function readDesk(input?: unknown) {
    if (!publishedState) throw new Error('로컬 도감 대기 중')
    const agents = await panes.list()
    return { ...desk.snapshot(publishedState, agents, input), lastThrow: session.lastThrow }
  }
  handle('desk.snapshot', readDesk)
  handle('battle.panelPresence', input => {
    const { panel, visible } = fields(input, ['panel','visible'])
    const id = identifier(panel)
    if (typeof visible !== 'boolean') return invalidRequest()
    if (closed) return null
    clearTimeout(battlePanels.get(id))
    if (visible) {
      // Frames renew during playback. An unmounted frame can disappear without sending pagehide.
      battlePanels.set(id, setTimeout(() => {
        battlePanels.delete(id)
        scheduleAutoBattle()
      }, 5000).unref())
    } else battlePanels.delete(id)
    scheduleAutoBattle()
    return null
  })
  handle('game.get', async input => {
    let timing = 1
    if (input !== undefined && input !== null) {
      if (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'timing')) invalidRequest()
      if ('timing' in input) {
        if (typeof input.timing !== 'number' || !Number.isFinite(input.timing) || input.timing < 1 || input.timing > 1.5) invalidRequest()
        timing = input.timing
      }
    }
    return { ...snapshot(await session.get(), catalog, syncState, timing), evolution: session.evolution, lastThrow: session.lastThrow }
  })
  async function gameAction(input: unknown, throwOnly = false) {
    const event = playerAction(input)
    if (throwOnly && event.type !== 'throw') invalidRequest()
    if (event.type === 'battle.act') {
      const { state, events } = await session.battleTurn(event)
      return { ...snapshot(state, catalog, syncState), evolution: session.evolution, lastThrow: session.lastThrow, battleEvents: events }
    }
    const manual = (event.type === 'throw' || event.type === 'catch.manual') && event.encounterId === publishedState?.encounter?.id
    if (manual) cancelAutoCatch()
    const action = event.type === 'throw' ? { ...event,
      ...(manual && publishedState && event.expectedThrows === undefined && { expectedThrows: throwCount(publishedState) }),
      ...(throwOnly && { source: 'desk' as const }) } : event
    let state
    try { state = await session.action(action) }
    finally { if (manual && publishedState && !closed) scheduleAutoCatch(publishedState) }
    if (event.type === 'starter' && state.buddy) void pollHostUpdates()
    return { ...snapshot(state, catalog, syncState), evolution: session.evolution, lastThrow: session.lastThrow }
  }
  handle('game.action', gameAction)
  for (const method of ['isekai.destination','isekai.footprints','isekai.live','isekai.replay']) {
    handle(method, async input => trainingRead(await session.open(), method, input))
  }
  handle('isekai.image', async input => trainingImage(await session.open(), input))
  handle('dex.page', async input => dexPage(await session.get(), catalog, Date.now(), pageQuery(input)))
  handle('dex.detail', async input => dexDetail(await session.get(), catalog, Date.now(), spriteQuery(input)))
  handle('weather.search', input => searchCities(weatherSearchQuery(input)))
  handle('weather.set', async input => {
    const state = await session.action({ type: 'weather.set', ...weatherSetParams(input) })
    await refreshWeather(state)
    return { ...snapshot(await session.get(), catalog, syncState), evolution: session.evolution, lastThrow: session.lastThrow }
  })
  handle('dex.sprite', async input => {
    const { id, shiny, artId } = dexSpriteQuery(input)
    return sprite(id, shiny, shiny ? await session.get() : undefined, artId)
  })
  handle('buddy.encryptedAtlas', async input => encryptedPetAtlas(await session.get(), spriteQuery(input)))
  handle('battle.formArt', async input => battleFormArt(formArtQuery(input)))
  handle('battle.allyBack', async input => {
    const { id, shiny, still } = allyBackQuery(input)
    return allyBack(await session.get(), id, shiny, still)
  })
  handle('buddy.sprite', async input => {
    const id = spriteQuery(input)
    return buddySprite(await session.get(), id)
  })
  handle('buddy.battle', async input => {
    const id = spriteQuery(input)
    return buddyBattle(await session.get(), id)
  })
  handle('sync.status', updateStatus)
  handle('sync.now', () => runSync(save.syncNow))
  handle('sync.reclaim', async input => {
    if (input != null && (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length)) return invalidRequest()
    if (!(connection?.provider ?? client.provider).uid() || !save.currentStatus.canReclaim) return invalidRequest()
    const state = await runSync(save.startup)
    if (save.claimed) multiplayer.start()
    return state
  })
  handle('sync.resolve', input => runSync(() => save.resolveConflict(conflictChoice(input))))
  handle('sync.importDrive', input => {
    if (typeof input !== 'string') return invalidRequest()
    return runSync(() => save.importDrive(input))
  })
  handle('sync.skipDrive', input => {
    if (typeof input !== 'string') return invalidRequest()
    return runSync(() => save.skipDrive(input))
  })
  saveTriggers = { accountChanged: () => runSync(save.startup), priority: () => runSync(save.uploadChanged) }

  const multiplayer = multiplayerPanel(client, session, {
    desk,
    replaced: () => background('활성 PC 확인', save.relayReplaced().finally(updateStatus)),
    canPlay: () => save.claimed,
    refreshAccount: () => runSync(save.resumeVerified),
    accountChanged: async () => refreshSaveAccount(), prioritySave: async () => prioritySave(), changed: notify,
  }, multiplayerOptions.transport)
  for (const [name, handler] of Object.entries(multiplayer.handlers)) handle(name, async input => {
    if (save.currentStatus.offline) {
      if (name === 'account.status') {
        return { uid: save.offlineUid, verified: save.offlineVerified, online: false, replaced: false,
          error: { code: 'OFFLINE', roomId: null }, levelRule: (await session.open()).multiplayer?.levelRule ?? 'free' }
      }
      if (!['account.signIn', 'account.signUp', 'account.signOut'].includes(name)) {
        throw new MultiplayerError('OFFLINE', '오프라인에서는 멀티플레이를 이용할 수 없어요.')
      }
    }
    return handler.handle(input)
  })
  client.onEmailVerified(() => background('이메일 인증 확인', runSync(save.resumeVerified).then(() => {
    if (!closed && save.claimed) multiplayer.start()
  })))
  if (restoreError) multiplayer.problem(restoreError)

  function observe(event: GameEvent | null) {
    if (event && !closed && !save.progressPaused) return session.action(event, true).then(() => {}, async error => {
      await updateStatus()
      throw error
    })
  }
  orca.hooks.on('agent.tool.after', event => observe(toolEvent(event)))
  orca.events.on('workspace.created', event => observe(workspaceEvent(event)))
  const completions = completionEvents(event => background('작업 완료 반영', Promise.resolve(observe(event))))
  orca.events.on('agent.status.changed', event => {
    if (!closed) panes.observe(event)
    if (!closed && !save.progressPaused) return observe(completions.observe(event, hasBuddy))
  })
  const timer = setInterval(() => void pollHostUpdates(), 60000).unref()
  let device: { stop(): Promise<void>, status(): Promise<{connected: boolean}> } | undefined
  handle('desk.device', () => device?.status() ?? { connected: false })
  stop = async () => {
    closed = true
    client.onEmailVerified()
    policy.clear()
    cancelAutoCatch()
    cancelAutoBattle()
    for (const lease of battlePanels.values()) clearTimeout(lease)
    battlePanels.clear()
    completions.dispose()
    clearInterval(timer)
    for (const timeout of [pulse, expiry]) clearTimeout(timeout)
    try {
      await multiplayer.close()
      saveTriggers = undefined
      await device?.stop()
    } finally {
      await session.settled()
      try { if (save.claimed) await receipts.flush(session).catch(()=>{}); await save.uploadChanged() } finally { receipts.close(); save.dispose() }
    }
  }
  // A corrupt save remains available for inspection; the handlers still show its error.
  try {
    // Publish the signed save immediately. A startup tick can change yesterday's
    // clean save, so reconcile it before polling time, weather or usage.
    if (networkFailure(restoreError)) {
      await save.offlineStartup(async () => {
        try { return await client.restoreSession() } catch (error) {
          if (!networkFailure(error)) multiplayer.problem(error)
          throw error
        }
      })
      await updateStatus()
      await session.open()
      void pollHostUpdates()
    } else if ((connection?.provider ?? client.provider).uid()) {
      background('클라우드 저장 확인', runSync(save.startup).then(async () => {
        if (closed) return
        await session.open()
        multiplayer.start()
        await pollHostUpdates()
      }))
    } else {
      await session.open()
      void pollHostUpdates()
    }
  } catch { await updateStatus() }
  if (!closed && loadLink) {
    try {
      const { startLink } = await loadLink()
      if (!closed) device = startLink({
        managed: true, log: message => orca.log(message),
        focusWorker: (id, stillCurrent) => panes.focus(id, () => !closed && stillCurrent()),
        async request(method, input) {
          if (closed) throw new Error('도감 종료 중')
          if (method === 'desk.snapshot') return readDesk(input)
          if (method === 'game.action') return gameAction(input, true)
          return invalidRequest()
        },
      })
    } catch {
      orca.log('포케데스크 USB 모듈을 불러오지 못했습니다. desk/bridge에서 npm ci를 실행한 뒤 플러그인을 다시 여세요.')
    }
  }
}

export async function deactivate() {
  const shutdown = stop
  stop = undefined
  await shutdown?.()
}
