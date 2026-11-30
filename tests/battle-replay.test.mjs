import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { applyAction, startBattle } from '../src/engine/battle/combat.ts'

const mon = (speciesId, level = 30) => ({ speciesId, level, friendship: 200, ivs: [15,15,15,15,15,15] })
const scenarios = [
  { mode: 'trainer', ally: [mon(52)], party: [mon(52)] },
  { mode: 'gym', ally: [mon(6),mon(493),mon(130)], party: [mon(493),mon(94),mon(6)] },
  { mode: 'legend', ally: [mon(7,35),mon(4,40),mon(1,45)], party: [mon(25),mon(130),mon(143)] },
  { mode: 'anonymous', ally: [mon(68),mon(94),mon(52)], party: [{...mon(52),uid:'hostage'},mon(143),mon(200)] },
]

function actionFor(state, manual) {
  if (!state.ally.members[state.ally.active].hp) {
    return { type: 'replace', slot: state.ally.members.findLastIndex(member => member.hp > 0) }
  }
  if (!manual || state.turns % 3 === 2) return { type: 'auto' }
  if (state.ally.gauge === 100) return { type: 'ultimate' }
  if (state.turns % 5 === 0 && state.ally.guardsLeft) return { type: 'guard' }
  const bench = state.ally.members.findIndex((member, i) => member.hp > 0 && i !== state.ally.active)
  if (state.turns % 5 === 1 && bench !== -1) return { type: 'switch', slot: bench }
  return { type: 'attack', moveType: state.ally.members[state.ally.active].types[0] }
}

test('256 seeded single-player battles replay byte-for-byte', () => {
  // SHA-256 of the initial state and every serialized {state, events} through the final KO.
  // Odd seeds mix manual and auto moves and choose the last eligible replacement after a manual KO.
  const expected = {
    trainer: '169a8ac37804bc233e7ddc3f189df09534b8ae3da2b55cec2a4c736b09c49295',
    gym: '97130c39f4875ef0b36050593a041c1eb3491475de606950ad7bbaebfe544ff3',
    legend: '3055bc6645c62af3ec7d35e2133a48e6c827684ad8ac7672a29b83f95d658ed6',
    anonymous: 'e5b4aa7b8dff925daf48297c402b0c0e39559bf2b61d294811625efe634bf88c',
  }
  const actual = {}
  for (const { mode, ally, party } of scenarios) {
    const hash = createHash('sha256')
    const opponent = { id: 'replay', mode, difficulty: 'easy', title: 'Cup', name: 'Rival', className: 'Ace',
      theme: 'normal', lines: { greeting: 'Go!', victory: 'Yes!', defeat: 'Good game!' }, party }
    for (let seed = 0; seed < 64; seed++) {
      let state = startBattle({ id: 'replay', opponent, ally, seed, gauge: seed % 4 === 1 ? 100 : 0 }, dex)
      hash.update(JSON.stringify(state))
      while (state.phase === 'intro' || state.phase === 'turn') {
        const result = applyAction(state, actionFor(state, seed % 2 === 1), dex)
        assert.ok(result.events.length && result.state.turns <= 200)
        hash.update(JSON.stringify(result))
        state = result.state
      }
    }
    actual[mode] = hash.digest('hex')
  }
  assert.deepEqual(actual, expected)
})
