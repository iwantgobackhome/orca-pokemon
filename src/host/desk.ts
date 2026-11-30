import { createHash } from 'node:crypto'
import { trainerSnapshot } from '../../desk/bridge/trainer-art.mjs'
import { throwCount } from '../engine/auto-catch.ts'
import type { OrcaWorkerApi, PluginEvents } from 'orca/worker'
import type { GameState, Species } from '../engine/types.ts'
import { environmentView } from '../engine/environment.ts'
import { toBattleView } from '../engine/battle/combat.ts'
import { anonymousOpponent, anonymousOutcome, encryptedName } from '../engine/battle/anonymous.ts'
import type { BattleEvent, BattleState, BattleView } from '../engine/battle/types.ts'
import { seasonState } from '../engine/season.ts'
import { journalText } from '../engine/journal.ts'
import { TOKENS_PER_ROLL } from '../engine/odds.ts'
import { buddyReaction, reactionInput } from '../engine/reactions.ts'
import { researchSnapshot } from '../engine/research.ts'
import { ballInventory, localDay, MAX_DAY_TOKENS, walletView } from '../engine/shop.ts'
import { journalToday } from './catalog.ts'
import { invalidRequest } from './requests.ts'

type Status = PluginEvents['agent.status.changed']
type DeskState = 'working' | 'waiting-input' | 'idle' | 'done' | 'failed'
type Pane = { id: string; kind: string | null; state: DeskState; changedAt: number }
type NextEncounter = { kind: 'cooldown'; remainingMs: number } | { kind: 'tokens'; current: number; target: number }
const identity = (id: string) => createHash('sha256').update(JSON.stringify(['desk-pane', id])).digest('hex').slice(0, 24)
const kinds = new Set(['claude', 'codex', 'gemini', 'opencode', 'omp', 'antigravity', 'aider', 'cursor', 'copilot'])
const normalized = (state: Status['state'], outcome?: string): DeskState =>
  state === 'blocked' ? 'waiting-input' : state === 'waiting' ? 'idle' :
    state === 'done' && outcome === 'failure' ? 'failed' : state

// History includes closed terminals. Ask for the live workspace rosters instead.
// Reconcile periodically so a closed pane also disappears without a status event.
export function deskPanes(host: OrcaWorkerApi['host']) {
  const panes = new Map<string, Pane>()
  let refreshed = -Infinity
  let pending: Promise<void> | undefined
  let revision = 0
  const edited = new Map<string, number>()
  function observe(event: Status) {
    const id = identity(event.terminalId || event.sessionId || event.paneKey)
    const changedAt = event.mainAgent?.stateStartedAt ?? event.receivedAt
    const old = panes.get(id)
    if (!Number.isFinite(changedAt) || (old && old.changedAt > changedAt)) return
    const state = normalized(event.state, event.mainAgent?.outcome)
    panes.set(id, { id, kind: old?.kind ?? null, state, changedAt })
    edited.set(id, ++revision)
    if (panes.size > 256) {
      const first = panes.keys().next().value!
      panes.delete(first)
      edited.delete(first)
    }
  }
  async function reconcile() {
    const before = revision
    const { workspaces, truncated } = await host.call('workspace.list', { includeStatus: true })
    const active = workspaces.filter(row => row.status?.terminalCount !== 0)
    const seen = new Set<string>()
    for (let i = 0; i < active.length; i += 4) {
      const groups = await Promise.all(active.slice(i, i + 4).map(row => host.call('agents.list', { workspaceId: row.id })))
      for (const { agents } of groups) for (const row of agents) {
        const key = row.terminalId || row.sessionId
        if (!key) continue
        const id = identity(key)
        seen.add(id)
        const old = panes.get(id)
        const latest = old && (old.changedAt > row.stateStartedAt || (edited.get(id) ?? 0) > before ||
          (old.changedAt === row.stateStartedAt && old.state === 'failed' && row.state === 'done'))
        const kind = kinds.has(row.agent ?? '') ? row.agent : null
        panes.set(id, latest ? { ...old, kind } : { id, kind, state: normalized(row.state), changedAt: row.stateStartedAt })
      }
    }
    if (!truncated) for (const id of panes.keys()) if (!seen.has(id) && (edited.get(id) ?? 0) <= before) {
      panes.delete(id)
      edited.delete(id)
    }
  }
  return { observe, async list() {
    if (!pending && Date.now() - refreshed > 15_000) {
      refreshed = Date.now()
      pending = reconcile().catch(() => {}).finally(() => { pending = undefined })
    }
    await pending
    return [...panes.values()].sort((a, b) => a.id.localeCompare(b.id))
  } }
}

function deskEvent(e: BattleEvent) {
  const base = { kind: e.kind, line: e.line }
  switch (e.kind) {
    case 'attack': case 'ultimate':
      return { ...base, side: e.side, moveType: e.moveType ?? 'normal', damage: e.damage ?? 0,
        effectiveness: e.effectiveness ?? 1, critical: !!e.critical }
    case 'switch': {
      if (!e.incoming) return base
      const { speciesId, name, level, hp, maxHp, shiny, hostage } = e.incoming
      return { ...base, side: e.side, incoming: { speciesId, name, level, hp, maxHp, shiny: !!shiny, ...(hostage && { hostage }) } }
    }
    case 'guard': case 'endure': case 'faint': case 'won': case 'lost':
      return { ...base, side: e.side }
    default: return base
  }
}
function deskTurn(battle: BattleState, events: BattleEvent[]) {
  return { id: battle.id, seq: battle.seq, events: events.flatMap(e => {
    const entry = deskEvent(e)
    return e.kind === 'exp' && e.levelLine ? [entry, { kind: e.kind, line: e.levelLine }] : [entry]
  }) }
}
type DeskTurn = ReturnType<typeof deskTurn>
type DeskBattle = BattleView & { trainer: ReturnType<typeof trainerSnapshot>; turn?: Omit<DeskTurn, 'id'> }
function deskBattle(game: GameState, catalog: Species[], latest?: DeskTurn): DeskBattle {
  const battle = game.battle!
  const view = { ...toBattleView(battle, catalog), trainer: trainerSnapshot(battle.opponent,battle.phase),
    ...(battle.opponent.mode === 'anonymous' && battle.reward && { outcome: anonymousOutcome(game,battle,catalog).map(e=>e.line) }) }
  if (latest?.id !== view.id || latest.seq !== view.seq) return view
  return { ...view, turn: { seq: latest.seq, events: latest.events } }
}

// Owned by one activated host. A restore or an idle USB session releases old results.
export function deskBattleFeed(catalog: Species[]) {
  const results: DeskBattle[] = []
  let latest: DeskTurn | undefined
  let lastRead = 0
  const idle = () => Date.now() - lastRead > 6500
  return {
    publish(game: GameState, previous: GameState | undefined, restored: boolean, events?: BattleEvent[]) {
      const b = game.battle
      if (restored || idle()) results.length = 0
      if (restored || !b || b.id !== latest?.id || b.seq !== latest.seq) latest = undefined
      if (b && events?.length) latest = deskTurn(b, events)
      if (b && (b.phase === 'won' || b.phase === 'lost') &&
          (b.id !== previous?.battle?.id || b.phase !== previous.battle.phase)) {
        results.push(deskBattle(game, catalog, latest))
      }
    },
    snapshot(game: GameState, agents: Pane[], input?: unknown) {
      if (input != null && (typeof input !== 'object' || Array.isArray(input) ||
          Object.entries(input).some(([key, value]) => key !== 'latest' || value !== true))) invalidRequest()
      if ((input && typeof input === 'object' && 'latest' in input) || idle()) results.length = 0
      lastRead = Date.now()
      const view = deskSnapshot(game, catalog, agents, lastRead, latest)
      view.battle = results.shift() ?? view.battle
      return view
    },
  }
}

export function deskSnapshot(game: GameState, catalog: Species[], agents: Pane[], now = Date.now(), latest?: DeskTurn) {
  const member = (uid: string) => {
    const p = game.box[uid]
    const name = catalog[p.speciesId - 1].name
    return { speciesId: p.speciesId, name: p.encrypted ? encryptedName(uid, name) : name, level: p.level, affection: p.friendship,
      shiny: !!p.shiny, ...(p.encrypted && { encrypted: true, uid }) }
  }
  const lead = game.buddy ? member(game.buddy) : null
  const receipt = game.journal?.slice().reverse().find(entry => entry.kind === 'decrypted' && entry.keyPrice && now >= entry.at && now - entry.at < 10_000)
  const environment = environmentView(game, now)
  const date = localDay(now)
  const research = researchSnapshot(game.research?.date === date ? game.research : undefined, date)
  const { balance, earnedToday } = walletView(game, now)
  const { catches, tokens, coinsCap: dailyCap, capReached } = journalToday(game, date, earnedToday)
  const wild = game.encounter && game.encounter.expiresAt > now ? game.encounter : null
  const a = game.anonymous?.ambush
  const opponent = a && anonymousOpponent(a)
  const gaugeTokens = game.gauge?.tokens ?? 0
  let nextEncounter: NextEncounter | null = null
  if (lead && !wild) {
    if (game.cooldownUntil > now) nextEncounter = { kind: 'cooldown', remainingMs: game.cooldownUntil - now }
    else if (gaugeTokens > 0) nextEncounter = { kind: 'tokens', current: gaugeTokens, target: TOKENS_PER_ROLL }
  }
  return {
    battle: game.battle ? deskBattle(game, catalog, latest) : null, season: seasonState(now),
    ambush: a && opponent && a.expiresAt > now ? { id: a.id, agent: opponent.name, expiresAt: a.expiresAt,
      leftMs: a.expiresAt - now, trainer: trainerSnapshot(opponent, 'intro') } : null,
    coordinates: game.anonymous?.coordinates ?? 0,
    today: {
      date, weekday: '일월화수목금토'[new Date(now).getDay()],
      catches, tokens, coins: earnedToday, earnedToday, dailyCap, capReached,
      dayTokens: game.wallet?.date === date ? game.wallet.dayTokens : 0, maxDayTokens: MAX_DAY_TOKENS, balance,
      cooldownUntil: game.cooldownUntil, nextEncounter,
      researchBonus: research.tasks.length ? research.bonus : null,
      news: (game.journal ?? []).slice(-3).reverse().map(entry => journalText(entry, catalog)),
    },
    lead, party: game.party.slice(0, 6).map(member), agents,
    ...(receipt && { keyReceipt: { id: receipt.at + '/' + receipt.speciesId, line: journalText(receipt,catalog) } }),
    line: lead ? buddyReaction(reactionInput(game, catalog[lead.speciesId - 1], now, environment))?.text ?? '' : '',
    wild: wild ? { id: wild.id, speciesId: wild.speciesId, name: catalog[wild.speciesId - 1].name,
      level: wild.level ?? 1, throws: throwCount(game), shiny: !!wild.shiny, expiresAt: wild.expiresAt, leftMs: wild.expiresAt - now } : null,
    balls: ballInventory(game.items), weather: environment.weather, timeOfDay: environment.timeOfDay,
    research: research.tasks.map(({ title, progress, target, claimed, reward }) => ({ title, progress, target, claimed, reward })),
  }
}
