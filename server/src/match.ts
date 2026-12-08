import { hpWinner, perspective, type BattleState, type Engine, type Event } from './engine-adapter'
import { opponent } from './trainer'
import { other, pair, sides, type BattleFrame, type EndReason, type LevelRule, type Member, type Pair, type Player, type Side, type Wire,
  requireValue, type Move, type MegaRecord, integer } from './protocol'
import { displayFighter } from '../../src/engine/battle/combat'
import { move, team } from './validation'

export const SECOND = 1000
export const TURN = 30 * SECOND, REPLACE = 15 * SECOND, GRACE = 60 * SECOND, MATCH = 15 * 60 * SECOND
export type Reason = EndReason
export type End = { winner: Side | null; reason: Reason; at: number }
export type Send = (side: Side, message: BattleFrame) => void
export type Match = {
  teams: Pair<Member[] | null>; battle: BattleState | null; auto: Pair<boolean>; moves: Pair<Move | null>
  keyStones?: Pair<boolean>; megas?: MegaRecord[]
  timeouts: Pair<number>; grace: Pair<number | null>; deadline: number; limit: number | null
  warned: boolean; phase: 'team' | 'turn' | 'replace' | 'end'; end: End | null
}
export function newMatch(now: number): Match {
  return { teams: pair(null, null), battle: null, auto: pair(false, false), moves: pair(null, null),
    timeouts: pair(0, 0), grace: pair(null, null), deadline: now + GRACE, limit: null, warned: false, phase: 'team', end: null }
}
export function result(end: End, side: Side) {
  return end.winner === null ? 'draw' : end.winner === side ? 'win' : 'lose'
}
export function megaRecord(match: Match, side: Side) {
  return match.megas?.map(m => ({ ...m, side: m.side === side ? 'ally' as const : 'foe' as const }))
}
export class MatchController {
  constructor(readonly m: Match, private engine: Engine, private id: string, private players: Pair<Player>,
    private rule: LevelRule, private send: Send) {}

  private slots(side: Side) {
    const team = this.m.battle![side]
    if (team.members[team.active].hp > 0) return []
    return team.members.flatMap((member, i) => member.hp > 0 ? [i] : [])
  }
  snapshot(side: Side, type: 'battle.start' | 'battle.turn' = 'battle.turn', events: Event[] = []) {
    const m = this.m
    const trainer = opponent(this.players[other(side)])
    const reconnectDeadline = pair(m.grace[side], m.grace[other(side)])
    if (m.end) return this.send(side, { type: 'battle.end', result: result(m.end, side), reason: m.end.reason, opponent: trainer,
      ...(m.megas?.length && {megas: megaRecord(m,side)}) })
    if (!m.battle) return this.send(side, { type: 'team.state', submitted: !!m.teams[side], deadline: m.deadline, reconnectDeadline,
      opponent: trainer, levelRule: this.rule })
    const enemy = other(side)
    this.send(side, { type, seq: m.battle.seq, phase: m.phase, deadline: m.deadline, matchDeadline: m.limit, reconnectDeadline,
      warnAt: m.phase === 'turn' ? m.deadline - 10 * SECOND : null, warning: m.warned,
      timeouts: pair(m.timeouts[side], m.timeouts[enemy]), auto: m.auto[side], submitted: !!m.moves[side],
      replacementSlots: this.slots(side), view: this.engine.view(m.battle, side, this.players[enemy], m.auto[side]),
      active: m.battle[side].active, members: m.battle[side].members.map((_,i) => displayFighter(m.battle![side],false,undefined,i)),
      ...(type === 'battle.start' && { opponent: { ...trainer, party: m.teams[enemy]?.map(({megaStones,...member}) => member) ?? null } }),
      events: perspective(events, side, trainer) })
  }
  private broadcast(type?: 'battle.start' | 'battle.turn', events?: Event[]) {
    for (const side of sides) this.snapshot(side, type, events)
  }
  private finish(winner: Side | null, reason: Reason, at: number) {
    this.m.phase = 'end'
    this.m.end = { winner, reason, at }
    this.broadcast()
  }
  private replace(side: Side, slot: number, events: Event[]) {
    requireValue(this.slots(side).includes(slot), 'invalid_replacement')
    const step = this.engine.applyReplacement(this.m.battle!, side, slot)
    this.m.battle = step.state
    events.push(...step.events)
  }
  private startPhase(now: number, events: Event[]) {
    const m = this.m
    for (const side of sides) {
      const slots = this.slots(side)
      if (slots.length === 1) this.replace(side, slots[0], events)
    }
    const replacement = sides.some(side => this.slots(side).length > 0)
    m.phase = replacement ? 'replace' : 'turn'
    m.deadline = now + (replacement ? REPLACE : TURN)
    m.warned = false
    this.broadcast('battle.turn', events)
  }
  private turn(now: number, expired: boolean) {
    const m = this.m, battle = m.battle!
    const events: Event[] = []
    for (const side of sides) {
      if (!m.moves[side] && expired && !m.auto[side] && m.grace[side] === null) {
        m.timeouts[side]++
        events.push({ kind: 'timeout', side })
      }
    }
    const forfeits = sides.filter(s => m.timeouts[s] >= 3)
    if (forfeits.length) {
      this.broadcast('battle.turn', events)
      return this.finish(forfeits.length === 1 ? other(forfeits[0]) : null, 'timeout', now)
    }
    const moves = pair(m.moves.ally ?? this.engine.autoMove(battle, 'ally'), m.moves.foe ?? this.engine.autoMove(battle, 'foe'))
    const step = this.engine.applyTurn(battle, moves)
    for (const event of step.events) {
      if (event.kind === 'mega' && event.side && event.incoming) {
        (m.megas ??= []).push({side: event.side, fighter: event.incoming as MegaRecord['fighter']})
      }
    }
    m.battle = step.state
    m.moves = pair(null, null)
    events.push(...step.events)
    if (step.state.phase === 'won' || step.state.phase === 'lost') {
      this.broadcast('battle.turn', events)
      return this.finish(step.state.phase === 'won' ? 'ally' : 'foe', 'ko', now)
    }
    this.startPhase(now, events)
  }
  next(): number | null {
    const m = this.m
    if (m.end) return null
    return Math.min(m.deadline, m.limit ?? Infinity, m.grace.ally ?? Infinity, m.grace.foe ?? Infinity,
      m.phase === 'turn' && !m.warned ? m.deadline - 10 * SECOND : Infinity)
  }
  advance(now: number) {
    // Process overdue alarms in original order, including after hibernation or an alarm retry.
    const m = this.m
    for (let due = this.next(); due !== null && due <= now; due = this.next()) {
      if (m.limit === due) this.finish(hpWinner(m.battle!), 'time', due)
      else if (m.grace.ally === due || m.grace.foe === due) {
        const gone = sides.filter(s => m.grace[s] === due)
        this.finish(gone.length === 2 ? null : other(gone[0]), 'disconnect', due)
      } else if (m.phase === 'team') {
        this.finish(m.teams.ally ? 'ally' : m.teams.foe ? 'foe' : null, 'timeout', due)
      } else if (due !== m.deadline) {
        m.warned = true
        this.broadcast()
      } else if (m.phase === 'replace') {
        const events: Event[] = []
        for (const side of sides) {
          if (!this.slots(side).length) continue
          events.push({ kind: 'timeout', side })
          this.replace(side, this.engine.replacementSlot(m.battle!, side), events)
        }
        this.startPhase(due, events)
      } else this.turn(due, true)
    }
  }
  action(side: Side, msg: Wire, now: number) {
    const m = this.m
    requireValue(!m.end, 'match_ended')
    switch (msg.type) {
      case 'team': {
        requireValue(m.phase === 'team' && !m.teams[side], 'wrong_phase')
        requireValue(typeof msg.keyStone === 'boolean', 'invalid_team')
        m.teams[side] = team(msg.team)
        m.keyStones ??= pair(false,false)
        m.keyStones[side] = msg.keyStone
        if (!m.teams.ally || !m.teams.foe) return this.broadcast()
        m.battle = this.engine.start(this.id, pair(m.teams.ally, m.teams.foe), this.players, this.rule,
          crypto.getRandomValues(new Uint32Array(1))[0], m.keyStones)
        m.phase = 'turn'
        m.deadline = now + TURN
        m.limit = now + MATCH
        return this.broadcast('battle.start', [{ kind: 'intro' }])
      }
      case 'battle.forfeit': return this.finish(other(side), 'forfeit', now)
      case 'battle.auto':
        requireValue(m.battle && typeof msg.enabled === 'boolean')
        m.auto[side] = msg.enabled
        if (m.phase === 'turn' && m.auto[side] && m.moves[other(side)]) return this.turn(now, false)
        return this.broadcast()
      case 'battle.move':
        requireValue(m.phase === 'turn' && msg.seq === m.battle!.seq && !m.moves[side], 'invalid_seq')
        const action = move(msg.move)
        requireValue(!m.auto[side] && this.engine.legal(m.battle!, side, action), 'illegal_move')
        m.timeouts[side] = 0
        m.moves[side] = action
        if (m.moves[other(side)] || m.auto[other(side)]) this.turn(now, false)
        else this.snapshot(side)
        return
      case 'battle.replace': {
        requireValue(m.phase === 'replace' && integer(msg.slot, 0, 2), 'invalid_replacement')
        const events: Event[] = []
        this.replace(side, msg.slot, events)
        m.timeouts[side] = 0
        if (sides.some(s => this.slots(s).length)) this.broadcast('battle.turn', events)
        else this.startPhase(now, events)
        return
      }
      default: requireValue(false, 'unknown_message')
    }
  }
}
