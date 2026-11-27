import { isDeepStrictEqual } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { validateGame, type GameEvent, type GameState } from './engine/index.ts'
import { createSave, type SyncStatus } from './save/index.ts'
import { SaveError } from './save/format.ts'
import { buddyBattle, buddySprite, dexPage, readCatalog, snapshot, sprite } from './host/catalog.ts'
import { conflictChoice, connectParams, dexSpriteQuery, invalidRequest, pageQuery, playerAction, spriteQuery,
  weatherSearchQuery, weatherSetParams } from './host/requests.ts'
import { completionEvents, tokensEvent, toolEvent, workspaceEvent } from './host/events.ts'
import { gameSession } from './host/game.ts'
import { HOUR_MS, REAL_WEATHER_MAX_AGE } from './engine/environment.ts'
import { searchCities, weatherPoller } from './host/weather.ts'

let stop: (() => Promise<void>) | undefined
const CLOUD_INTERVAL = 3 * 60_000

export default async function activate(orca: OrcaWorkerApi) {
  const catalog = await readCatalog()
  const save = createSave(orca, validateGame)
  let syncState: SyncStatus = await save.status()
  let closed = false
  let hasBuddy = false
  let pulse: NodeJS.Timeout | undefined
  let backup: NodeJS.Timeout | undefined
  let backupDue = Infinity
  let expiry: NodeJS.Timeout | undefined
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

  function background(work: Promise<unknown>) {
    void work.catch(() => {
      if (!closed) { orca.log('포켓몬 진행을 갱신하지 못했습니다. 도감에서 저장 상태를 확인해 주세요.'); notify() }
    })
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
      else background(syncNow())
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
    expiry = setTimeout(() => background(session.get().then(state => {
      scheduleBoundary(state)
      notify()
    })), Math.min(boundary - now, 2147483647)).unref()
  }

  function published(game: GameState, event?: GameEvent, previous?: GameState, evolved = false) {
    if (closed) return
    hasBuddy = !!game.buddy
    const buddy = game.buddy ? game.box[game.buddy] : undefined
    const label = game.encounter ? '야생 발견! · ' + catalog[game.encounter.speciesId - 1].name
      : buddy ? catalog[buddy.speciesId - 1].name + ' 레벨 ' + buddy.level : '첫 포켓몬을 선택하세요'
    if (barText !== label) {
      barText = label
      background(orca.host.call('statusBar.update', {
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
    if (state.status === 'connecting') loginWatch = setTimeout(() => background(watchLogin()), 1000).unref()
    else if (state.status === 'pending') scheduleBackup(0)
  }

  async function pollHostUpdates() {
    if (closed) return
    const state = await session.get()
    if (closed) return
    background(refreshWeather(state))
    if (!state.buddy || pollingTokens) return
    pollingTokens = true
    try {
      const result = await orca.host.call('agent.listSessions', {limit: 200})
      if (!closed) await session.action(tokensEvent(result.sessions), true)
    } finally { pollingTokens = false }
  }

  // Do not echo provider errors, payloads, keys, paths or OAuth parameters through IPC.
  function handle(name: string, handler: (input: unknown) => unknown) {
    orca.panels.handle(name, async input => {
      try { return await handler(input) } catch (error) {
        if (error instanceof SaveError) { await updateStatus(); throw error }
        if (error instanceof Error && 'code' in error && error.code === 'invalid_params') throw error
        throw new Error('요청을 완료하지 못했습니다. 로컬 도감과 저장 상태를 확인해 주세요.')
      }
    })
  }
  handle('game.get', async input => {
    let timing = 1
    if (input !== undefined && input !== null) {
      if (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'timing')) invalidRequest()
      if ('timing' in input) {
        if (typeof input.timing !== 'number' || !Number.isFinite(input.timing) || input.timing < 1 || input.timing > 1.5) invalidRequest()
        timing = input.timing
      }
    }
    return { ...snapshot(await session.get(), catalog, syncState, timing), evolution: session.evolution }
  })
  handle('game.action', async input => {
    const event = playerAction(input)
    const state = await session.action(event)
    if (event.type === 'starter' && state.buddy) background(pollHostUpdates())
    return { ...snapshot(state, catalog, syncState), evolution: session.evolution }
  })
  handle('dex.page', async input => dexPage(await session.get(), catalog, Date.now(), pageQuery(input)))
  handle('weather.search', input => searchCities(weatherSearchQuery(input)))
  handle('weather.set', async input => {
    const state = await session.action({ type: 'weather.set', ...weatherSetParams(input) })
    await refreshWeather(state)
    return { ...snapshot(await session.get(), catalog, syncState), evolution: session.evolution }
  })
  handle('dex.sprite', async input => {
    const { id, shiny } = dexSpriteQuery(input)
    return sprite(id, shiny, shiny ? await session.get() : undefined)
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
  const completions = completionEvents(event => background(Promise.resolve(observe(event))))
  orca.events.on('agent.status.changed', event => {
    if (!closed) return observe(completions.observe(event, hasBuddy))
  })
  const timer = setInterval(() => background(pollHostUpdates()), 60000).unref()
  stop = async () => {
    closed = true
    completions.dispose()
    clearInterval(timer)
    for (const timeout of [pulse, expiry, loginWatch, backup]) clearTimeout(timeout)
    save.dispose()
    await Promise.allSettled([session.settled(), syncJob])
  }
  // A corrupt save remains available for inspection; the handlers still show its error.
  try {
    await session.get()
    if (syncState.status !== 'local') scheduleBackup(0)
    background(pollHostUpdates())
  } catch { await updateStatus() }
}

export async function deactivate() {
  const shutdown = stop
  stop = undefined
  await shutdown?.()
}
