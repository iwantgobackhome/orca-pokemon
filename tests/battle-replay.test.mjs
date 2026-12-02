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
    gym: 'b0952f17d14358faa2bcb89cbd3791acfbc73808e9f5b8ec242c52854e437e55',
    legend: 'c346e568875c096ff744aa5400fd65e71461c58f0c3545b07380a6f94bb90c36',
    // A tierless invitation now uses the high-rank expert controller.
    anonymous: 'cf380bfec445f580fc16341c4ac3c187b1e0335d42822fa45d6edef92fe874c8',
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
