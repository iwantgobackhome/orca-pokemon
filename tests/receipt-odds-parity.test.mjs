import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame } from '../src/engine/progression.ts'
import { encounterDrawOdds } from '../src/engine/odds.ts'
import { recordTool, toolGroups } from '../src/engine/tools.ts'
import { WEATHER_TYPES } from '../src/engine/environment.ts'

test('receipt odds retain the pre-optimization float64 probabilities in catalog order', () => {
  // All 1,025 probabilities per case, including 2-hour slots, regional forms,
  // local-season/event boundaries, Paradox, and locked/unlocked special shares.
  const hash = createHash('sha256'),
    packed = Buffer.alloc(dex.length * 8)
  const state = createGame(0)
  state.starterId = 7
  state.settings = { weather: { mode: 'real', city: { name: '서울', lat: 37.5, lon: 127 } } }
  for (const [month, day] of [
    [0, 1],
    [3, 4],
    [8, 25],
    [10, 12],
    [11, 25]
  ]) {
    for (const weather of Object.keys(WEATHER_TYPES)) {
      for (let hour = 0; hour < 24; hour += 2) {
        const at = +new Date(2026, month, day, hour)
        state.realWeather = { kind: weather, at }
        recordTool(state, toolGroups[(day + hour) % 6])
        state.counters.tools = hour % 4 ? 499 : 0
        state.anonymous = { wins: 1, losses: 0, coordinates: month % 2 }
        state.bugBoostUntil = hour % 6 ? at + 1000 : 0
        state.bigTaskBoostUntil = day % 2 ? at + 1000 : 0
        for (const level of [49, 50]) {
          const table = encounterDrawOdds(state, dex, at, level)
          for (let i = 0; i < dex.length; i++) packed.writeDoubleLE(table[dex[i].id], 8 * i)
          hash.update(packed)
        }
      }
    }
  }
  assert.equal(hash.digest('hex'), 'e820a39d37639c6af1b9ca40964b210ceda081a811a5c476f5ed27c4dd2bf362')
})
