// Used only by receipt-cpu-benchmark. The two *ForBenchmark exports come from
// its in-memory esbuild module. The unmodified engine is the parity oracle.
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame, transition, diagnoseGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { ambushChance } from '../src/engine/battle/anonymous.ts'
import { ENCOUNTER_CHANCE, COOLDOWN_MS, SHINY_ODDS, canEncounter, drawWildPokemon, pickForm,
  drawWildForBenchmark, oddsForBenchmark, encounterWeight, encounterDrawOdds } from '../src/engine/odds.ts'
import { encounterEnvironment, environmentMultiplier, SHINY_STREAK, timeSlotTypes } from '../src/engine/environment.ts'
import { formOf, regionalForm } from '../src/engine/regional.ts'
import { activeEvent, seasonAt } from '../src/engine/season.ts'
import { rollIvs } from '../src/engine/stats.ts'
import { recordTool, toolGroups } from '../src/engine/tools.ts'

const encoder = new TextEncoder()
const uid = 'benchmark-trainer'
const algorithm = { name: 'HMAC', hash: 'SHA-256' }
const key = bytes => crypto.subtle.importKey('raw', bytes, algorithm, false, ['sign'])
const mac = (key, tuple) => crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(tuple)))
const word = (block, index) => new DataView(block).getUint32(4 * index, false) / 2 ** 32
const fixtureCount = 72
let seedKey, receiptKey, fixtures

// Immutable classes use exactly the inputs read by encounterWeight and
// environmentMultiplier. Regional forms have their own type tuple.
const classes = new Map(), classOf = new Map(), forms = new Map()
function indexRow(row) {
  const id = JSON.stringify([row.types, !!(row.legendary || row.mythical || row.sublegendary)])
  if (!classes.has(id)) classes.set(id, classes.size)
  classOf.set(row, classes.get(id))
}
function staticForm(row, name) {
  return forms.get(row).get(name)
}
function weightFunction(weights, weather, slot, bigTask, season, event, bug) {
  const values = new Array(classes.size)
  return row => {
    const i = classOf.get(row)
    return values[i] ??= encounterWeight(row, weights, environmentMultiplier(row, weather, slot, bigTask, season, event), bug)
  }
}

function fixture(i, churn) {
  // player() and party-level cases in wild-level.test.mjs, the badge/party
  // setup in anonymous.test.mjs, and the real-rain mode in environment.test.mjs.
  const now = new Date(2026, churn && i % 3 === 1 ? 8 : 10, churn && i % 3 === 1 ? 25 : 12, 12).getTime() + i * COOLDOWN_MS
  const state = transition(createGame(now), { type: 'starter', speciesId: 7 }, dex, now, () => .5)
  const level = churn ? [5, 40, 70][i % 3] : 70
  for (const id of [25, 4]) addPokemon(state, id, level, now, undefined, false, () => .5)
  state.box[state.buddy].level = level
  state.league = { badges: 2, eliteWins: 0, clears: 0 }
  state.counters.tools = churn && i % 3 === 0 ? 125 : 501
  state.anonymous = { wins: 1, losses: 0, coordinates: 5 }
  state.settings = { weather: { mode: 'real', city: { name: '서울', lat: 37.5, lon: 127 } } }
  state.realWeather = { kind: churn ? ['clear', 'rain', 'fog'][i % 3] : 'rain', at: now }
  state.successStreak = 5
  if (churn && i % 2) state.bigTaskBoostUntil = state.bugBoostUntil = now + 600000
  const count = churn ? 20 + i : 20
  for (let n = 0; n < count; n++) recordTool(state, toolGroups[(n % 5 + (churn ? i : 0)) % 6])
  const issue = diagnoseGame(state)
  if (issue) throw Error('Invalid fixture: ' + issue)
  return { state, now, slot: Math.floor(now / COOLDOWN_MS) }
}

async function slotKey(slot) {
  return key(await mac(seedKey, ['slot', 1, uid, slot]))
}
function wildGate(state, now, block) {
  return canEncounter(state, now) && word(block, 0) < ENCOUNTER_CHANCE && word(block, 1) >= ambushChance(state)
}
async function acceptedFixture(i, churn) {
  const row = fixture(i, churn)
  const seed = await slotKey(row.slot)
  // Pre-generate successful synthetic tool rolls so N counts catches. Replay
  // still derives and tests the gate. Failed rolls would cost much less.
  for (let attempt = 0; attempt < 2048; attempt++) {
    if (wildGate(row.state, row.now, await mac(seed, ['gate', attempt]))) return { ...row, attempt }
  }
  throw Error('Synthetic workload has no wild encounter')
}

function tableKey(state, now, level, active) {
  const env = encounterEnvironment(state, now)
  return JSON.stringify([state.recentTools, toolGroups.map(g => state.toolBaseline[g]),
    env.weather, env.timeOfDay, timeSlotTypes(now), seasonAt(now), active?.event.id ?? null, active?.featured ?? [],
    level >= 50, state.bugBoostUntil > now, (state.bigTaskBoostUntil ?? 0) > now,
    state.counters.tools + (state.gauge?.rolls ?? 0) + 1 >= 500, !!state.anonymous?.coordinates,
    state.starterId !== null, ambushChance(state)])
}

function draw(row, block, strategy, cache) {
  const { state, now } = row
  const active = activeEvent(now)
  let cursor = 0
  const rng = () => word(block, cursor++)
  if (strategy === 'full') return drawWildPokemon(state, dex, now, rng, active)
  function table(level) {
    const k = tableKey(state, now, level, active)
    if (!cache.has(k)) {
      const odds = strategy === 'cache' ? encounterDrawOdds(state, dex, now, level, active)
        : oddsForBenchmark(state, dex, now, level, active, weightFunction, staticForm)
      cache.set(k, odds)
    }
    return cache.get(k)
  }
  return drawWildForBenchmark(state, dex, now, rng, active, table)
}

async function replay(row, strategy, cache) {
  const seed = await slotKey(row.slot)
  const gate = await mac(seed, ['gate', row.attempt])
  if (!wildGate(row.state, row.now, gate)) throw Error('Failed fixture gate')
  const identity = await mac(seed, ['wild', 'draw'])
  const wild = draw(row, identity, strategy, cache)
  const form = regionalForm(wild.species, wild.form) ?? pickForm(wild.species, () => word(identity, 3))
  const shiny = word(identity, 4) < SHINY_ODDS * (row.state.successStreak >= SHINY_STREAK ? 2 : 1)
  const ivBlock = await mac(seed, ['wild', 'ivs'])
  let cursor = 0
  const ivs = rollIvs(wild.species.id, () => word(ivBlock, cursor++))
  const payload = [1, uid, 'wild', row.slot, wild.species.id, form?.name ?? null, wild.level, shiny, ivs]
  const tag = await mac(receiptKey, payload)
  return { payload, tag: new DataView(tag).getUint32(0) }
}

export async function initialize() {
  seedKey = await key(new Uint8Array(32).fill(1))
  receiptKey = await key(new Uint8Array(32).fill(2))
  for (const row of dex) {
    indexRow(row)
    const table = new Map()
    for (const form of row.regionalForms ?? []) {
      const resolved = formOf(row, form.name)
      table.set(form.name, resolved)
      indexRow(resolved)
    }
    forms.set(row, table)
  }
  fixtures = {}
  for (const profile of ['repeat', 'churn']) {
    const rows = []
    for (let i = 0; i < fixtureCount; i++) rows.push(await acceptedFixture(i, profile === 'churn'))
    fixtures[profile] = rows
    const caches = [new Map(), new Map()]
    for (const row of rows) {
      const ref = JSON.stringify(await replay(row, 'full', null))
      for (const [i, mode] of ['cache', 'traits'].entries()) {
        if (JSON.stringify(await replay(row, mode, caches[i])) !== ref) throw Error('Receipt parity: ' + mode)
      }
      for (const level of [1, 50]) {
        const args = [row.state, dex, row.now, level, activeEvent(row.now)]
        const expected = encounterDrawOdds(...args)
        const got = oddsForBenchmark(...args, weightFunction, staticForm)
        if (dex.some(s => !Object.is(got[s.id], expected[s.id]))) throw Error('Odds parity at ' + row.slot)
      }
    }
  }
  return { fixtures: fixtureCount * 2, fixturesPerProfile: fixtureCount, species: dex.length, classes: classes.size }
}

export async function batch(profile, mode, size, start) {
  const cache = new Map()
  let checksum = 0
  for (let i = 0; i < size; i++) {
    const row = fixtures[profile][(start + i) % fixtureCount]
    checksum ^= (await replay(row, mode, cache)).tag
  }
  return checksum
}
