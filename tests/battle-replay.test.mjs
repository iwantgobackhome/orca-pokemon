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
  if (!manual || state.turns % 3 === 2) return { type: 'auto' }
  if (state.ally.gauge === 100) return { type: 'ultimate' }
  if (state.turns % 5 === 0 && state.ally.guardsLeft) return { type: 'guard' }
  const bench = state.ally.members.findIndex((member, i) => member.hp > 0 && i !== state.ally.active)
  if (state.turns % 5 === 1 && bench !== -1) return { type: 'switch', slot: bench }
  return { type: 'attack', moveType: state.ally.members[state.ally.active].types[0] }
}

test('256 seeded single-player battles replay byte-for-byte', () => {
  // SHA-256 of the initial state and every serialized {state, events} through the final KO.
  // Each baseline was captured from d65f4b2 before extracting the two-player resolver.
  const expected = {
    trainer: 'c68c0abf0cdd82d42f1c78722dbe8c4a691c780df6a79c26ef57301834510a33',
    gym: 'c469cbc3cc4190cdac572f24a79a1a6a2707139030bb431319c143706de98fb9',
    legend: '03574fb1fe49b58aaa13f7eba4c39a1bf86ae797466412e7725017af23165705',
    anonymous: 'ed92e09289fce38bf3e18d5b0ecc4ca3fc54ad904fd63adf26de657cfb4e6356',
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
