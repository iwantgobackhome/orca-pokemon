import { engine, type Engine } from '../src/engine-adapter'
import { pair, type Member } from '../src/protocol'

export const member: Member = { speciesId: 1, level: 12, friendship: 80, ivs: [1, 2, 3, 4, 5, 6] }
export const team = [member, { ...member, speciesId: 4 }, { ...member, speciesId: 7 }]
export const offer = { ...member, ball: 'ball', exp: 12, caughtAt: 123 }
export const players = pair({ uid: 'alice', name: 'Alice' }, { uid: 'bob', name: 'Bob' })
export const fake: Engine = {
  ...engine,
  available: true,
  autoMove: () => ({ type: 'guard' }),
  applyTurn(previous, moves) {
    return { state: { ...previous, seq: previous.seq + 1, phase: 'turn' },
      events: [{ kind: moves.ally.type, side: 'ally' }, { kind: moves.foe.type, side: 'foe' }] }
  },
  replacementSlot: (state, side) => state[side].members.findLastIndex(m => m.hp > 0),
  applyReplacement(previous, side, slot) {
    const state = structuredClone(previous)
    state[side].active = slot
    state.seq++
    return { state, events: [{ kind: 'switch', side }] }
  },
}
