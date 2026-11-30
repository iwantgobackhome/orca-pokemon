import { isDeepStrictEqual } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { validateGame, type GameEvent, type GameState } from './engine/index.ts'
import { createSave, type SyncStatus } from './save/index.ts'
import { GameValidationError, SaveError } from './save/format.ts'
import { buddyBattle, buddySprite, encryptedPetAtlas, dexPage, readCatalog, snapshot, sprite } from './host/catalog.ts'
import { conflictChoice, connectParams, dexSpriteQuery, invalidRequest, pageQuery, playerAction, spriteQuery,
  weatherSearchQuery, weatherSetParams } from './host/requests.ts'
import { completionEvents, tokensEvent, toolEvent, workspaceEvent } from './host/events.ts'
import { gameSession } from './host/game.ts'
import type { BattleEvent } from './engine/battle/types.ts'
import { deskBattleFeed, deskPanes } from './host/desk.ts'
import { HOUR_MS, REAL_WEATHER_MAX_AGE } from './engine/environment.ts'
import { searchCities, weatherPoller } from './host/weather.ts'
import { autoCatchPlan, throwCount } from './engine/auto-catch.ts'

let stop: (() => Promise<void>) | undefined
const CLOUD_INTERVAL = 3 * 60_000

type DeskLink = typeof import('../desk/bridge/link.mjs')

export default function activate(orca: OrcaWorkerApi) {
  // The host test runner must never claim the user's physical port.
  return activateWorker(orca, process.env.NODE_TEST_CONTEXT ? undefined : () => import('../desk/bridge/link.mjs'))
}

export async function activateWorker(orca: OrcaWorkerApi, loadLink?: () => Promise<DeskLink>) {
  await deactivate()
  const catalog = await readCatalog()
  const save = createSave(orca, validateGame)
  let syncState: SyncStatus = await save.status()
  let closed = false
  let hasBuddy = false
  let publishedState: GameState | undefined
  const desk = deskBattleFeed(catalog)
  let pulse: NodeJS.Timeout | undefined
  let backup: NodeJS.Timeout | undefined
  let backupDue = Infinity
  let expiry: NodeJS.Timeout | undefined
  let catchTimer: NodeJS.Timeout | undefined
  let catchAttempt = ''
  let catchGeneration = 0
  let loginWatch: NodeJS.Timeout | undefined
  let syncJob: Promise<SyncStatus> | null = null
  let syncAgain = false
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

  async function updateStatus() {
    const next = await save.status()
    if (!isDeepStrictEqual(next, syncState)) {
      syncState = next
      notify()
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

  function scheduleBackup(delay = CLOUD_INTERVAL) {
    if (closed || syncState.status === 'local' || syncState.status === 'connecting' || syncState.status === 'conflict') return
    const due = Date.now() + delay
    if (backup && backupDue <= due) return
    clearTimeout(backup)
    backupDue = due
    backup = setTimeout(() => {
      backup = undefined
      backupDue = Infinity
      if (syncJob) syncAgain = true
      else background('클라우드 동기화', syncNow())
    }, delay).unref()
  }

  function scheduleBoundary(game: GameState) {
    clearTimeout(expiry)
    const now = Date.now()
    const local = new Date(now)
    const nextHour = now + HOUR_MS - ((local.getMinutes() * 60 + local.getSeconds()) * 1000 + local.getMilliseconds())
    const readingExpiry = game.settings?.weather?.mode === 'real' && game.realWeather ? game.realWeather.at + REAL_WEATHER_MAX_AGE + 1 : 0
    const boundary = Math.min(...[game.encounter?.expiresAt ?? game.cooldownUntil, game.bugBoostUntil,
      game.bigTaskBoostUntil ?? 0, readingExpiry, nextHour].filter(t => t > now))
    if (closed || !Number.isFinite(boundary)) return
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
    const plan = autoCatchPlan(game, catalog, Date.now())
    const wild = game.encounter
    const count = throwCount(game)
    const key = wild && plan.status === 'ready' ? wild.id + '/' + count + '/' + plan.ball : ''
    if (key === catchAttempt) return plan.status
    cancelAutoCatch()
    if (wild && plan.status === 'ready' && !closed) {
      catchAttempt = key
      const generation = catchGeneration
      const valid = () => !closed && generation === catchGeneration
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

  function published(game: GameState, event?: GameEvent, previous?: GameState, evolved = false, events?: BattleEvent[]) {
    if (closed) return
    desk.publish(game, previous, !event, events)
    publishedState = game
    if (!event) cancelAutoCatch()
    const catchStatus = scheduleAutoCatch(game)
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
      if (syncState.status === 'synced') {
        syncState = { ...syncState, status: 'pending', message: '이 PC에 저장했습니다. 다음 Google 백업을 기다립니다.' }
      }
      // A successful throw can also complete research and use the research toast.
      const caught = event.type === 'throw' && previous && game.nextId > previous.nextId
      const priority = evolved || event.type === 'starter' || caught
      scheduleBackup(priority ? 2500 : CLOUD_INTERVAL)
    }
    notify()
  }
  const session = gameSession(save, catalog, published)
  const panes = deskPanes(orca.host)

  async function refreshWeather(game: GameState) {
    const city = game.settings?.weather?.city
    const event = await pollWeather(game, Date.now())
    if (!closed && event && city) await session.weather(event, city)
  }

  function syncNow(): Promise<SyncStatus> {
    if (syncJob) return syncJob
    clearTimeout(backup)
    backup = undefined
    backupDue = Infinity
    syncJob = (async () => {
      try {
        if (await save.syncNow()) await session.reload()
        return await updateStatus()
      } finally {
        syncJob = null
        scheduleBackup(syncAgain ? 2500 : CLOUD_INTERVAL)
        syncAgain = false
      }
    })()
    return syncJob
  }

  async function watchLogin() {
    clearTimeout(loginWatch)
    if (closed) return
    const state = await updateStatus()
    if (closed) return
    if (state.status === 'connecting') loginWatch = setTimeout(() => background('로그인 확인', watchLogin()), 1000).unref()
    else if (state.status === 'pending') scheduleBackup(0)
  }

  async function pollHostUpdates() {
    if (closed) return
    let phase = '정기 진행 조회'
    try {
      const state = await session.get()
      if (closed) return
      background('날씨 갱신', refreshWeather(state))
      if (!state.buddy || pollingTokens) return
      pollingTokens = true
      try {
        phase = '에이전트 사용량 조회'
        const result = await orca.host.call('agent.listSessions', {limit: 200})
        phase = '토큰 반영'
        if (!closed) await session.action(tokensEvent(result.sessions), true)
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
  handle('dex.page', async input => dexPage(await session.get(), catalog, Date.now(), pageQuery(input)))
  handle('weather.search', input => searchCities(weatherSearchQuery(input)))
  handle('weather.set', async input => {
    const state = await session.action({ type: 'weather.set', ...weatherSetParams(input) })
    await refreshWeather(state)
    return { ...snapshot(await session.get(), catalog, syncState), evolution: session.evolution, lastThrow: session.lastThrow }
  })
  handle('dex.sprite', async input => {
    const { id, shiny } = dexSpriteQuery(input)
    return sprite(id, shiny, shiny ? await session.get() : undefined)
  })
  handle('buddy.encryptedAtlas', async input => encryptedPetAtlas(await session.get(), spriteQuery(input)))
  handle('buddy.sprite', async input => {
    const id = spriteQuery(input)
    return buddySprite(await session.get(), id)
  })
  handle('buddy.battle', async input => {
    const id = spriteQuery(input)
    return buddyBattle(await session.get(), id)
  })
  handle('sync.status', updateStatus)
  handle('sync.connect', async input => {
    const result = await save.connect(connectParams(input))
    await watchLogin()
    return {url: result.url}
  })
  handle('sync.now', syncNow)
  handle('sync.resolve', async input => {
    try {
      if (await save.resolveConflict(conflictChoice(input))) await session.reload()
    } finally { await updateStatus(); scheduleBackup() }
    return syncState
  })
  handle('sync.disconnect', async () => {
    clearTimeout(loginWatch)
    clearTimeout(backup)
    backup = undefined
    await save.disconnect()
    return updateStatus()
  })

  function observe(event: GameEvent | null) {
    if (event && !closed) return session.action(event, true).then(() => {}, async error => {
      await updateStatus()
      throw error
    })
  }
  orca.hooks.on('agent.tool.after', event => observe(toolEvent(event)))
  orca.events.on('workspace.created', event => observe(workspaceEvent(event)))
  const completions = completionEvents(event => background('작업 완료 반영', Promise.resolve(observe(event))))
  orca.events.on('agent.status.changed', event => {
    if (!closed) panes.observe(event)
    if (!closed) return observe(completions.observe(event, hasBuddy))
  })
  const timer = setInterval(() => void pollHostUpdates(), 60000).unref()
  let device: { stop(): Promise<void>, status(): Promise<{connected: boolean}> } | undefined
  handle('desk.device', () => device?.status() ?? { connected: false })
  stop = async () => {
    closed = true
    cancelAutoCatch()
    completions.dispose()
    clearInterval(timer)
    for (const timeout of [pulse, expiry, loginWatch, backup]) clearTimeout(timeout)
    await device?.stop()
    save.dispose()
    await Promise.allSettled([session.settled(), syncJob])
  }
  // A corrupt save remains available for inspection; the handlers still show its error.
  try {
    await session.get()
    if (syncState.status !== 'local') scheduleBackup(0)
    void pollHostUpdates()
  } catch { await updateStatus() }
  if (!closed && loadLink) {
    try {
      const { startLink } = await loadLink()
      if (!closed) device = startLink({ managed: true, log: message => orca.log(message), async request(method, input) {
        if (closed) throw new Error('도감 종료 중')
        if (method === 'desk.snapshot') return readDesk(input)
        if (method === 'game.action') return gameAction(input, true)
        return invalidRequest()
      } })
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
