import { applyReplacement, applyTurn, startBattle, toBattleView } from '../../src/engine/battle/combat'
import { speciesIndex, tradeEvolutionTargets, chooseTradeEvolution } from '../../src/engine/evolution'
import dex from '../../data/pokedex.json' with { type: 'json' }
import { legacyNextLevelExp } from '../../src/engine/growth'
import type { Species } from '../../src/engine/types'
import { aiMove, replacementSlot } from '../../src/engine/battle/ai'
import { typePoolFor } from '../../src/engine/battle/matchup'
import { randomStream } from '../../src/engine/battle/random'
import type { BattleState, BattleView } from '../../src/engine/battle/types'
import { other, type LevelRule, type Member, type Move, type Pair, type Player, type Side } from './protocol'
import { opponent } from './trainer'

export type { BattleState }
export { validTradeStones } from '../../src/engine/trade'
const catalog = dex as Species[]
export const speciesById = speciesIndex(catalog).byId
export const maxExperience = (level: number) => level === 100 ? 0 : legacyNextLevelExp(level) - 1

export function evolutionPreview(speciesId: number | undefined, partnerSpeciesId: number | undefined, tradeId: string | null) {
  const evolutionOptions = speciesId ? tradeEvolutionTargets(speciesId, partnerSpeciesId ?? 0, catalog) : []
  return { evolutionOptions, evolvesTo: chooseTradeEvolution(evolutionOptions, tradeId) }
}
export type Event = { kind: string; side?: Side; [key: string]: unknown }
export type Step = { state: BattleState; events: Event[] }
export interface Engine {
  start(id: string, teams: Pair<Member[]>, players: Pair<Player>, rule: LevelRule, seed: number): BattleState
  view(state: BattleState, side: Side, player: Player, auto: boolean): BattleView
  legal(state: BattleState, side: Side, move: Move): boolean
  autoMove(state: BattleState, side: Side): Move
  applyTurn(state: BattleState, moves: Pair<Move>): Step
  replacementSlot(state: BattleState, side: Side): number
  applyReplacement(state: BattleState, side: Side, slot: number): Step
}

export const engine: Engine = {
  start(id, teams, players, levelRule, seed) {
    return startBattle({ id, seed, levelRule, ally: teams.ally,
      opponent: { ...opponent(players.foe), party: teams.foe } }, catalog)
  },
  view(state, side, player, auto) {
    const phase = side === 'ally' ? state.phase : state.phase === 'won' ? 'lost' : state.phase === 'lost' ? 'won' : state.phase
    const trainer = opponent(player)
    return toBattleView({ ...state, ally: state[side], foe: state[other(side)], phase, auto,
      lastLine: phase === 'won' || phase === 'lost' ? endingLine(phase, trainer) :
        state.phase === 'intro' ? trainer.lines.greeting : state.lastLine,
      opponent: trainer }, catalog)
  },
  legal(state, side, move) {
    const team = state[side]
    switch (move.type) {
      case 'attack': return (typePoolFor(team) ?? team.members[team.active].types).includes(move.moveType)
      case 'switch': return move.slot !== team.active && (team.members[move.slot]?.hp ?? 0) > 0
      case 'guard': return (team.guardsLeft ?? 2) > 0
      case 'ultimate': return team.gauge === 100
    }
  },
  autoMove(state, side) {
    const rng = randomStream(state.rng)
    const move = aiMove(state, side, rng.next(), catalog, 'standard')
    state.rng = rng.cursor()
    return move
  },
  applyTurn(state, moves) {
    return applyTurn(state, moves, catalog, { ally: 'standard', foe: 'standard' }, { externalReplacements: true })
  },
  replacementSlot: (state, side) => replacementSlot(state, side, true, catalog, 'standard'),
  applyReplacement,
}

function endingLine(kind: 'won' | 'lost', trainer: ReturnType<typeof opponent>) {
  const won = kind === 'won'
  return (won ? '승리! ' : '패배. ') + trainer.name + ' “' + (won ? trainer.lines.defeat : trainer.lines.victory) + '”'
}
export function perspective(events: Event[], side: Side, trainer: ReturnType<typeof opponent>) {
  return events.map(event => {
    const projected = side === 'ally' ? event : { ...event, ...(event.side && { side: other(event.side) }),
      kind: event.kind === 'won' ? 'lost' : event.kind === 'lost' ? 'won' : event.kind }
    if (projected.kind === 'won' || projected.kind === 'lost') return { ...projected, line: endingLine(projected.kind, trainer) }
    if (projected.kind === 'intro') return { ...projected, line: trainer.className + ' ' + trainer.name + '이 승부를 걸어왔다!' }
    return projected
  })
}

export function hpWinner(state: BattleState): Side | null {
  // Exact sums also recognize ties across different max-HP values and team orders.
  const sum = (side: Side) => state[side].members.reduce(([n, d], member) =>
    [n * BigInt(member.maxHp) + BigInt(member.hp) * d, d * BigInt(member.maxHp)], [0n, 1n])
  const [a, b] = sum('ally'), [c, d] = sum('foe')
  const diff = a * d - c * b
  return diff === 0n ? null : diff > 0n ? 'ally' : 'foe'
}
