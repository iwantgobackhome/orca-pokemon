import { createHash } from 'node:crypto'
import { trainerSnapshot } from '../../desk/bridge/trainer-art.mjs'
import { throwCount } from '../engine/auto-catch.ts'
import type { OrcaWorkerApi, PluginEvents } from 'orca/worker'
import type { GameState, Species } from '../engine/types.ts'
import { nextLevelExp } from '../engine/growth.ts'
import { environmentView } from '../engine/environment.ts'
import { toBattleView } from '../engine/battle/combat.ts'
import { megaForm } from '../engine/battle/mega.ts'
import { ambushTerms, anonymousOpponent, anonymousOutcome, encryptedName } from '../engine/battle/anonymous.ts'
import type { BattleEvent, BattleState, BattleView, Fighter } from '../engine/battle/types.ts'
import type { BattleFrame } from '../multiplayer/protocol.ts'
import { seasonState } from '../engine/season.ts'
import { journalText } from '../engine/journal.ts'
import { TOKENS_PER_ROLL } from '../engine/odds.ts'
import { buddyReaction, reactionInput } from '../engine/reactions.ts'
import { researchSnapshot } from '../engine/research.ts'
import { ballInventory, creditedDayTokens, localDay, MAX_DAY_TOKENS, walletView } from '../engine/shop.ts'
import { journalToday } from './catalog.ts'
import { invalidRequest } from './requests.ts'

type Status = PluginEvents['agent.status.changed']
type DeskState = 'working' | 'waiting-input' | 'idle' | 'done' | 'failed'
type Pane = { id: string; kind: string | null; state: DeskState; changedAt: number; focusable?: boolean }
type TrackedPane = Pane & { target?: { terminalId: string; workspaceId: string } }
const needsFocus = (state: DeskState) => state === 'waiting-input' || state === 'failed'
type NextEncounter = { kind: 'cooldown'; remainingMs: number } | { kind: 'tokens'; current: number; target: number }
const identity = (id: string) => createHash('sha256').update(JSON.stringify(['desk-pane', id])).digest('hex').slice(0, 24)
const kinds = new Set(['claude', 'codex', 'gemini', 'opencode', 'omp', 'antigravity', 'aider', 'cursor', 'copilot'])
const normalized = (state: Status['state'], outcome?: string): DeskState =>
  state === 'blocked' || state === 'waiting' ? 'waiting-input' :
    state === 'done' && outcome === 'failure' ? 'failed' : state

// History includes closed terminals. Ask for the live workspace rosters instead.
// Reconcile periodically so a closed pane also disappears without a status event.
export function deskPanes(host: OrcaWorkerApi['host']) {
  const panes = new Map<string, TrackedPane>()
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
    const workspaceId = event.workspaceListId ?? old?.target?.workspaceId
    const target = event.terminalId && workspaceId ? { terminalId: event.terminalId, workspaceId } : undefined
    panes.set(id, { id, kind: old?.kind ?? null, state, changedAt, target })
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
      const groups = await Promise.all(active.slice(i, i + 4).map(async ({ id: workspaceId }) =>
        ({ workspaceId, ...await host.call('agents.list', { workspaceId }) })))
      for (const { workspaceId, agents } of groups) for (const row of agents) {
        const key = row.terminalId || row.sessionId
        if (!key) continue
        const id = identity(key)
        seen.add(id)
        const old = panes.get(id)
        const latest = old && (old.changedAt > row.stateStartedAt || (edited.get(id) ?? 0) > before ||
          (old.changedAt === row.stateStartedAt && old.state === 'failed' && row.state === 'done'))
        const kind = kinds.has(row.agent ?? '') ? row.agent : null
        const target = row.terminalId ? { workspaceId, terminalId: row.terminalId } : undefined
        panes.set(id, latest ? { ...old, kind, target } : { id, kind, state: normalized(row.state), changedAt: row.stateStartedAt, target })
      }
    }
    if (!truncated) for (const id of panes.keys()) if (!seen.has(id) && (edited.get(id) ?? 0) <= before) {
      panes.delete(id)
      edited.delete(id)
    }
  }
  async function focus(id: string, stillCurrent: () => boolean) {
    const pane = panes.get(id)
    if (!pane?.target || !needsFocus(pane.state)) return false
    const { workspaceId, terminalId } = pane.target
    // A closed agent can leave its shell open between roster polls. Resolve it again on tap.
    const { agents } = await host.call('agents.list', { workspaceId })
    const row = agents.find(agent => agent.terminalId === terminalId)
    const latest = panes.get(id)
    if (!row || latest?.target?.workspaceId !== workspaceId || !needsFocus(latest.state) || !stillCurrent()) return false
    // The roster reports failures as "done". The status event supplies the outcome for that turn.
    const failed = row.state === 'done' && latest.state === 'failed' && row.stateStartedAt === latest.changedAt
    if (normalized(row.state) !== 'waiting-input' && !failed) return false
    return (await host.call('terminal.focus', { terminalId })).focused
  }
  return { observe, focus, async list() {
    if (!pending && Date.now() - refreshed > 15_000) {
      refreshed = Date.now()
      pending = reconcile().catch(() => {}).finally(() => { pending = undefined })
    }
    await pending
    return [...panes.values()].sort((a, b) => a.id.localeCompare(b.id)).map(({ target, ...pane }) =>
      target && needsFocus(pane.state) ? { ...pane, focusable: true } : pane)
  } }
}

function deskForm(f: Fighter) {
  return (f.mega && megaForm(f.speciesId, f.mega, f.form)?.pokemonId) ?? f.battleForm ?? f.artId
}
function deskEvent(e: BattleEvent, activeUid?: string) {
  const base = { kind: e.kind, line: e.line }
  switch (e.kind) {
    case 'attack': case 'ultimate':
      return { ...base, side: e.side, moveType: e.moveType ?? 'normal', damage: e.damage ?? 0,
        effectiveness: e.effectiveness ?? 1, critical: !!e.critical }
    case 'mega': case 'form': case 'switch': case 'evolve': {
      if (!e.incoming || (e.kind === 'evolve' && e.uid !== activeUid)) return base
      const { speciesId, name, level, hp, maxHp, shiny, hostage } = e.incoming
      const battleForm = deskForm(e.incoming)
      return { ...base, kind: e.kind === 'form' || e.kind === 'mega' ? 'form' : 'switch', side: e.side, ...(shiny && e.kind === 'evolve' && { evolved: true }),
        incoming: { speciesId, name, level, hp, maxHp, shiny: !!shiny, ...(battleForm && {battleForm}), ...(hostage && { hostage }) } }
    }
    case 'guard': return { ...base, side: e.side, hp: e.hp }
    case 'endure': case 'faint': case 'won': case 'lost':
      return { ...base, side: e.side }
    default: return base
  }
}
function deskTurn(battle: BattleState, events: BattleEvent[]) {
  const active = battle.ally.members[battle.ally.active].uid
  const rows = events.map(e => deskEvent(e, active))
  const limit = battle.opponent.mode === 'anonymous' ? 24 : 16
  const compact = rows.length + events.filter(e => e.kind === 'exp' && e.levelLine).length > limit
  // Reserve space for ability captions and evolution animations in the fixed firmware buffer.
  let expSlots = limit - rows.filter(e => e.kind !== 'exp').length
  return { id: battle.id, seq: battle.seq, events: events.flatMap((e, i) => {
    const entry = rows[i]
    if (compact && e.kind === 'exp') {
      if (expSlots-- <= 0) return []
      return [{ ...entry, line: e.levelLine ? e.line + ' ' + e.levelLine : e.line }]
    }
    return e.kind === 'exp' && e.levelLine ? [entry, { kind: e.kind, line: e.levelLine }] : [entry]
  }) }
}
type DeskTurn = ReturnType<typeof deskTurn>
type DeskBattle = Omit<BattleView, 'phase'> & {
  phase: BattleView['phase'] | 'draw'
  prize?: number
  trainer: ReturnType<typeof trainerSnapshot>
  turn?: { seq: number; events: { kind: string; line: string }[] }
  selection?: 'turn' | 'replace'
  deadline?: number
}
function deskBattle(game: GameState, catalog: Species[], latest?: DeskTurn): DeskBattle {
  const battle = game.battle!
  const view = { ...toBattleView(battle, catalog), trainer: trainerSnapshot(battle.opponent,battle.phase),
    ...(battle.opponent.mode === 'anonymous' && {
      prize: battle.phase === 'won' && battle.reward ? battle.reward.coins : ambushTerms(battle.opponent.tier).prize,
      ...(battle.reward && { outcome: anonymousOutcome(game,battle,catalog).map(e=>e.line) })
    }) }
  for (const f of [view.ally, view.foe]) {
    const form = deskForm(f)
    if (form) f.battleForm = form
  }
  if (latest?.id !== view.id || latest.seq !== view.seq) return view
  return { ...view, turn: { seq: latest.seq, events: latest.events } }
}

// Owned by one activated host. A restore or an idle USB session releases old results.
export function deskBattleFeed(catalog: Species[]) {
  let results: DeskBattle[] = []
  let friend: DeskBattle | undefined
  let latest: DeskTurn | undefined
  let lastRead = 0
  const idle = () => Date.now() - lastRead > 6500
  return {
    clearFriends() {
      friend = undefined
      results = results.filter(b => b.mode !== 'friend')
    },
    friendBattle(roomId: string, frame: BattleFrame) {
      if (frame.type === 'team.state') return
      const prior = friend?.id === roomId ? friend : undefined
      if (frame.type === 'battle.end') {
        if (!prior) return
        friend = undefined
        if (idle()) return
        if (prior.phase === 'won' || prior.phase === 'lost') {
          results.push(prior) // The KO turn already contains the attacks and result.
          return
        }
        const phase = frame.result === 'win' ? 'won' : frame.result === 'lose' ? 'lost' : 'draw'
        const seq = prior.seq + 1
        const reason = { timeout: '시간 초과', disconnect: '연결 끊김', time: '제한 시간 종료', forfeit: '기권', ko: '배틀 종료' }[frame.reason]
        const lastLine = reason + ' · ' + { won: '승리', lost: '패배', draw: '무승부' }[phase]
        const events = frame.reason === 'timeout' ? prior.turn?.events.filter(e => e.kind === 'timeout') ?? [] : []
        const { deadline, selection, ...battle } = prior
        results.push({ ...battle, seq, phase, lastLine, trainer: trainerSnapshot(frame.opponent, phase),
          turn: { seq, events: [...events, { kind: phase, line: lastLine }] } })
        return
      }
      const { view, opponent, seq } = frame
      if (view?.mode !== 'friend' || view.id !== roomId || (prior && prior.seq > seq)) return
      const events = frame.events.flatMap<{kind:string;line:string}>(e => {
        if (e.kind === 'intro') return [] // The trainer introduction supplies its own caption.
        if (typeof e.line === 'string') {
          if (e.kind === 'mega' || e.kind === 'form' || e.kind === 'switch') return [deskEvent(e as BattleEvent)]
          return [{ ...e, line: e.line }]
        }
        if (e.kind !== 'timeout') return []
        return [{ kind: e.kind, line: (e.side === 'ally' ? '나' : view.opponentName) + ' · 시간 초과' }]
      })
      const turn = events.length ? { seq, events } : prior?.seq === seq ? prior.turn : undefined
      friend = { ...view, ally: {...view.ally,battleForm:deskForm(view.ally)}, foe: {...view.foe,battleForm:deskForm(view.foe)},
        trainer: opponent ? trainerSnapshot(opponent, view.phase) : null,
        ...((view.phase === 'intro' || view.phase === 'turn') && (frame.phase === 'turn' || frame.phase === 'replace') &&
          { selection: frame.phase, deadline: frame.deadline }),
        ...(turn && { turn }) }
    },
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
      view.battle = results.shift() ?? friend ?? view.battle
      return view
    },
  }
}

export function deskSnapshot(game: GameState, catalog: Species[], agents: Pane[], now = Date.now(), latest?: DeskTurn) {
  const member = (uid: string) => {
    const p = game.box[uid]
    const name = catalog[p.speciesId - 1].name
    return { uid, speciesId: p.speciesId, name: p.encrypted ? encryptedName(uid, name) : name, level: p.level, affection: p.friendship,
      shiny: !!p.shiny, ...(p.encrypted ? { encrypted: true } : { exp: p.exp, nextLevelExp: nextLevelExp(p.level, p.speciesId) || null }) }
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
      ...ambushTerms(opponent.tier), leftMs: a.expiresAt - now, trainer: trainerSnapshot(opponent, 'intro') } : null,
    coordinates: game.anonymous?.coordinates ?? 0,
    today: {
      date, weekday: '일월화수목금토'[new Date(now).getDay()],
      catches, tokens, coins: earnedToday, earnedToday, dailyCap, capReached,
      dayTokens: creditedDayTokens(game.wallet, date), maxDayTokens: MAX_DAY_TOKENS, balance,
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
