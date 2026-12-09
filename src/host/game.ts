import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { createGame, transitionWithEvents, validateGame, type GameEvent, type GameState, type Species } from '../engine/index.ts'
import type { createSave } from '../save/index.ts'
import { rebaseTokens } from '../engine/progression.ts'
import { awardAchievements } from '../engine/achievements.ts'
import { GameValidationError, SaveError, upgradeGame } from '../save/format.ts'
import type { Ball, WeatherCity } from '../engine/types.ts'
import { applyCommittedTrade, signedMember } from '../multiplayer/trades.ts'
import type { LevelRule, Member, TradeState } from '../multiplayer/protocol.ts'
import { throwCount } from '../engine/auto-catch.ts'
import type { BattleEvent } from '../engine/battle/types.ts'
import type { BattleStartRequest, RecallRequest } from './requests.ts'
import { trainingRecordId } from './isekai.ts'
import { startHall, type HallEntry } from '../engine/battle/hall.ts'

type GameSave = Pick<ReturnType<typeof createSave>, 'load' | 'seed' | 'write'> &
  Partial<Pick<ReturnType<typeof createSave>, 'currentStatus' | 'progressPaused' | 'takeoverGeneration' | 'acknowledgeBaseline'>>
type Evolution = { id: string; trade?: true; changes: { uid: string; from: number; to: number }[] }
type ThrowPlayback = { id: string; encounterId: string; ball: Ball; timing: number; result: 'caught' | 'missed' | 'fled'; source: 'auto' | 'desk' | 'panel' }

/** All reducer calls and publication pass through this queue, including cloud restores. */
export function gameSession(save: GameSave, catalog: Species[], changed: (state: GameState, event?: GameEvent, previous?: GameState, evolved?: boolean, events?: BattleEvent[]) => void,
    clock: () => number = Date.now, rng: () => number = Math.random, hallAccount: () => string | null = () => null,
    seedBook?: () => import('../engine/receipt-types.ts').SeedBook | undefined) {
  const pausedError = () => new SaveError(save.currentStatus?.status === 'displaced' ? save.currentStatus.message : '활성 PC와 저장본을 확인해 주세요.')
  let tokenGeneration = 0
  let game: GameState | null = null
  let migrationPending = false
  let evolution: Evolution | null = null
  let lastThrow: ThrowPlayback | null = null
  let tail: Promise<void> = Promise.resolve()
  function serial<T>(job: () => Promise<T>) {
    const result = tail.then(job)
    tail = result.then(() => {}, () => {})
    // A panel, device or host callback can retain its reply across future actions.
    return result.then(value => structuredClone(value))
  }
  function use(state: GameState, event?: GameEvent, events?: BattleEvent[]) {
    if (!validateGame(state)) throw new GameValidationError(state)
    const previous = game && (event || validateGame(game)) ? game : undefined
    // A restored save can contain the same uid and a real evolution message.
    // Only a committed reducer event in this session can start a presentation.
    const changes: Evolution['changes'] = []
    if (event && previous) {
      for (const member of Object.values(previous.box)) {
        const to = state.box[member.uid]?.speciesId
        if (to && to !== member.speciesId) changes.push({ uid: member.uid, from: member.speciesId, to })
      }
    }
    if (!event) evolution = null
    else if (changes.length) evolution = { id: randomUUID(), changes }
    if (!event || (state.encounter && state.encounter.id !== previous?.encounter?.id)) lastThrow = null
    if (event?.type === 'throw' && previous?.encounter?.id === event.encounterId &&
        state.lastResult?.ball === event.ball && (!state.encounter || throwCount(state) > throwCount(previous))) {
      lastThrow = { id: randomUUID(), encounterId: event.encounterId, ball: event.ball, timing: event.timing, source: event.source ?? 'panel',
        result: state.encounter ? 'missed' : state.nextId > previous.nextId ? 'caught' : 'fled' }
    }
    game = state
    // Fast-path transitions can share nested objects with the previous revision.
    const view = structuredClone({ state, previous, events })
    changed(view.state, event, view.previous, changes.length > 0, view.events)
    return state
  }
  async function loadGame() {
    for (let attempt=0; ; attempt++) {
      const original=await save.load()
      if (!original) return null
      const migrated=upgradeGame(original,clock())
      migrationPending = migrated !== original && !!save.progressPaused
      if (migrated===original) return original
      if (!validateGame(migrated)) throw new GameValidationError(original)
      if (save.progressPaused) return migrated
      try { await save.write(migrated,original); return migrated }
      catch (error) { if (attempt) throw error }
    }
  }
  async function current() {
    if (game && (!migrationPending || save.progressPaused)) return game
    const saved = await loadGame()
    if (saved !== null) return use(saved)
    const initial = createGame(clock())
    await save.seed(initial)
    return use(initial)
  }
  async function apply(event: GameEvent | RecallRequest, fromHost: boolean, expectedCity?: WeatherCity, committedEvents?: BattleEvent[], valid?: () => boolean) {
    let previous = await current()
    const now = clock()
    let lastWriteError: unknown
    let recovered = false
    async function recover(invalid: GameState) {
      if (recovered) throw new GameValidationError(invalid)
      recovered = true
      // Never seed, repair or replace a missing or unreadable signed record.
      let latest: GameState | null
      try { latest = await loadGame() } catch (error) {
        if (error instanceof GameValidationError) throw error
        throw new GameValidationError(invalid, {cause:error})
      }
      if (!latest) throw new GameValidationError(invalid)
      if (!validateGame(latest)) throw new GameValidationError(latest)
      return isDeepStrictEqual(game, latest) ? latest : use(latest)
    }
    if (!validateGame(previous)) previous = await recover(previous)
    for (let attempt = 0; ;) {
      if (save.progressPaused) {
        if (fromHost || event.type === 'tick') return previous
        throw pausedError()
      }
      // A fresh PC must remain eligible for automatic restore until a starter is chosen.
      if (fromHost && !previous.buddy) return previous
      if (valid && !valid()) return previous
      if (event.type === 'isekai.recall' && 'expectedRun' in event &&
          !previous.isekai?.runs.some(r => r.uid === event.uid && trainingRecordId(r) === event.expectedRun)) {
        return { ...previous, lastResult: { kind: 'invalid' as const, message: '수련 기록이 바뀌었어요. 현재 수련을 확인해 주세요.' } }
      }
      if (event.type === 'isekai.send' && (previous.box[event.uid]?.pendingMegaClears || previous.isekai?.pendingChoice?.uid === event.uid)) {
        return { ...previous, lastResult: { kind: 'invalid' as const, message: '먼저 이 포켓몬의 메가스톤을 골라 주세요.' } }
      }
      // A request can outlive a city change or a concurrent cloud restore.
      if (expectedCity) {
        const settings = previous.settings?.weather
        if (settings?.mode !== 'real' || settings.city?.lat !== expectedCity.lat || settings.city?.lon !== expectedCity.lon) return previous
      }
      // Orca reports cumulative usage. After a takeover the first sample establishes
      // this installation's baseline without paying out activity from a paused PC.
      const generation = save.takeoverGeneration ?? 0
      const rebase = event.type === 'tokens' && tokenGeneration !== generation
      const { state: next, events } = rebase ? { state: rebaseTokens(previous, event.sessions), events: [] } :
        transitionWithEvents(previous, event.type === 'battle.act' ? { ...event, championAccount: hallAccount() ?? undefined } : event, catalog, now, rng, seedBook?.(), hallAccount() ?? undefined)
      if (previous === next) return previous
      if (!validateGame(next)) {
        previous = await recover(next)
        continue
      }
      if (isDeepStrictEqual(previous, next)) {
        if (rebase) { await save.acknowledgeBaseline?.(generation); tokenGeneration = generation }
        return previous
      }
      // Feedback for a rejected/repeated player action belongs to this response.
      // In particular, it must not turn a fresh PC into a nonempty cloud save.
      if (!fromHost && event.type !== 'tick' && isDeepStrictEqual(previous, { ...next, lastResult: previous.lastResult })) return next
      // A lost response to the retry can still resolve to a stale purchase
      // above. A further write would exceed the single rebase attempt.
      if (attempt >= 2) throw lastWriteError
      try {
        await save.write(next, previous)
      } catch (error) {
        // A remote restore may have committed just before this write. Read only the
        // verified durable state; retry the event once against that newer basis.
        let latest: GameState | null
        try { latest = await loadGame() } catch { throw error }
        if (!latest || isDeepStrictEqual(latest, previous)) throw error
        use(latest)
        // A competing purchase or candy spend can produce the identical save.
        // Recheck the original intent against the durable balance or purchase sequence.
        const purchase = event.type === 'buy' || event.type === 'anonymous.ransom'
        if (event.type !== 'candy' && !purchase && isDeepStrictEqual(latest, next)) return latest
        if ((attempt && !purchase) || (fromHost && !latest.buddy)) throw error
        lastWriteError = error
        previous = latest
        attempt++
        continue
      }
      if (rebase) { await save.acknowledgeBaseline?.(generation); tokenGeneration = generation }
      committedEvents?.push(...events)
      return use(next, event, events)
    }
  }
  // Trade delivery and normal play share the same publication queue. Re-read the
  // signed basis so a cloud restore or a lost write response can safely replay.
  function multiplayerWrite(account: string, signal: AbortSignal, change: (state: GameState) => GameState, trade?: TradeState) {
    return serial(async () => {
      const previous = await loadGame()
      signal.throwIfAborted()
      if (save.progressPaused) throw pausedError()
      if (!previous) throw new Error('게임 저장을 확인해 주세요.')
      const next = awardAchievements(change(previous), clock())
      await save.write(next, previous, account)
      if (!isDeepStrictEqual(game, next)) use(next)
      if (next !== previous && trade?.received) {
        const uid = 'p-' + previous.nextId
        const from = trade.received.speciesId, to = next.box[uid].speciesId
        if (from !== to) evolution = { id: trade.tradeId!, trade: true, changes: [{ uid, from, to }] }
      }
    })
  }
  return {
    multiplayerWrite,
    startHall: (entry: HallEntry, account: string, signal: AbortSignal, uids?: string[], auth?: {attempt:string;ticket:string; members:Member[]}) => multiplayerWrite(account, signal, game => {
      if (auth && (!uids || uids.some((id,i)=>!isDeepStrictEqual(signedMember(game,id),auth.members[i])))) throw new SaveError('출전 명단이 바뀌었습니다.')
      return startHall(game, entry, { owner: entry.uid, version: entry.version, account, attempt: auth?.attempt ?? randomUUID(), ...(auth && {ticket:auth.ticket}) }, catalog, clock(), Math.floor(rng() * 0x100000000), uids)
    }),
    applyTrade: (trade: TradeState, account: string, signal: AbortSignal) =>
      multiplayerWrite(account, signal, game => applyCommittedTrade(game, trade, catalog), trade),
    rememberRule: (levelRule: LevelRule, account: string, signal: AbortSignal) => multiplayerWrite(account, signal, game =>
      game.multiplayer?.levelRule === levelRule ? game : { ...game, multiplayer: { appliedTrades: [], ...game.multiplayer, levelRule } }),
    get evolution() { return evolution },
    get lastThrow() { return lastThrow },
    autoThrow: (event: Extract<GameEvent, {type:'throw'}>, valid: () => boolean) =>
      serial(() => apply(event, true, undefined, undefined, valid)),
    battleTurn: (event: Extract<GameEvent, {type:'battle.act'}>, backgroundValid?: () => boolean) => serial(async () => {
      const events: BattleEvent[] = []
      const state = await apply(event, !!backgroundValid, undefined, events, backgroundValid)
      return { state, events }
    }),
    action: (event: GameEvent | BattleStartRequest, fromHost = false) => serial(() =>
      apply(event.type === 'battle.start' && !('seed' in event)
        ? { ...event, seed: Math.floor(rng() * 0x100000000) } : event, fromHost)),
    weather: (event: Extract<GameEvent, {type:'weather'}>, city: WeatherCity) => serial(() => apply(event, false, city)),
    open: () => serial(current),
    get: () => serial(() => apply({type: 'tick'}, false)),
    // The restore result can already be older than a local action by this point.
    reload: () => serial(async () => {
      const latest = await loadGame()
      if (!latest) throw new Error('복원된 게임을 읽을 수 없습니다.')
      if (!isDeepStrictEqual(game, latest)) use(latest)
    }),
    settled: () => tail,
  }
}
