import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { encounterEnvironment, environmentMultiplier, environmentView, gameWeather, HOUR_MS, timeOfDay, timeSlotTypes, WEATHER_TYPES } from '../src/engine/environment.ts'
import { encounterDrawOdds, encounterWeight } from '../src/engine/odds.ts'
import { TOOL_TYPES, toolBaseline, typeWeights } from '../src/engine/tools.ts'
import { dexPage, readCatalog, snapshot } from '../src/host/catalog.ts'
import { pageQuery } from '../src/host/requests.ts'

const catalog = await readCatalog()
const now = new Date(2026, 0, 5, 12).getTime()
const step = (s, e, rng = () => .99, at = now) => transition(s, e, catalog, at, rng)
const started = step(createGame(now), { type: 'starter', speciesId: 1 })
const city = { name: '서울', lat: 37.5, lon: 127 }
const real = step(started, { type: 'weather.set', mode: 'real', city })
const rain = step(real, { type: 'weather', kind: 'rain', at: now })
const view = (s, at = now) => snapshot(s, catalog, { status: 'local' }, 1, at).state
const tool = { type: 'tool', name: 'Read' }
const done = (id, outcome = 'success') => ({ type: 'done', id, outcome })
const nearly = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' ≠ ' + b)

test('local time periods switch at exactly 05, 08, 17 and 20', () => {
  for (const [hour, period] of [[0, 'night'], [5, 'dawn'], [8, 'day'], [17, 'dusk'], [20, 'night']]) {
    const at = new Date(2026, 0, 5, hour).getTime()
    assert.equal(timeOfDay(at), period)
    if (hour) assert.notEqual(timeOfDay(at - 1), period)
  }
})

test('two-hour local slots cover every type once and rotate through ten types between 09:00 and 18:00', () => {
  const all = [], working = new Set()
  for (let hour = 0; hour < 24; hour += 2) {
    const at = +new Date(2026, 0, 5, hour), types = timeSlotTypes(at)
    assert.ok(types.length >= 1 && types.length <= 2)
    assert.deepEqual(timeSlotTypes(at + 2 * HOUR_MS - 1), types)
    assert.notDeepEqual(timeSlotTypes(at - 1), types)
    all.push(...types)
    if (hour + 2 > 9 && hour < 18) for (const type of types) working.add(type)
  }
  assert.deepEqual(all.sort(), [...new Set(catalog.flatMap(row => row.types))].sort())
  assert.equal(working.size, 10)
})

test('weather keeps its own factor across both modes and overlaps with time only once per species', () => {
  for (const [weather, types] of Object.entries(WEATHER_TYPES)) {
    const expected = ['clear', 'partlyCloudy'].includes(weather) ? 1.5 : 2.5
    const label = environmentView({ ...real, realWeather: { kind: weather, at: now } }, now).boosts[0]
    assert.ok(label.label.endsWith(expected + '배'))
    for (const type of types) {
      nearly(environmentMultiplier({ types: [type] }, weather, [type], false), expected)
      nearly(environmentMultiplier({ types: [type, 'test'] }, weather, ['test'], false), expected)
    }
  }
})

const heavy = { shell: .7, read: .3, write: 0, web: 0, agent: 0, other: 0 }
const shells = Array(20).fill('shell')
const typical = [...Array(14).fill('shell'), ...Array(6).fill('read')]

test('all six tool groups boost only their positive excess over baseline, up to 3x', () => {
  assert.deepEqual(Object.values(TOOL_TYPES).flat().sort(), [...new Set(catalog.flatMap(row => row.types))].sort())
  for (const [group, types] of Object.entries(TOOL_TYPES)) {
    const baseline = { ...heavy, shell: 0, read: 0, [group === 'other' ? 'shell' : 'other']: 1 }
    const weights = typeWeights({ recentTools: Array(20).fill(group), toolBaseline: baseline })
    assert.deepEqual([...weights], types.map(type => [type, 3]))
  }
  assert.equal(typeWeights({ recentTools: typical, toolBaseline: heavy }).size, 0)
  assert.equal(typeWeights({ recentTools: shells, toolBaseline: heavy }).get('fire'), 1.6)
  nearly(typeWeights({ recentTools: shells, toolBaseline: toolBaseline({}) }).get('fire'), 8 / 3)
})

test('real-catalog shares stay within twice the plain fire share for a shell-heavy player at clear noon', t => {
  const clear = step(real, { type: 'weather', kind: 'clear', at: now })
  const env = encounterEnvironment(clear, now)
  assert.equal(env.weatherSource, 'real')
  assert.equal(catalog.length, 1025)
  const share = (weights, type) => catalog.reduce((sum, s, i) => sum + (s.types.includes(type) ? weights[i] : 0), 0) /
    weights.reduce((a, b) => a + b, 0)
  const plainFire = share(catalog.map(() => 1), 'fire')
  nearly(plainFire, 81 / 1025)
  const scenarios = [
    ['no tools', [], heavy], ['shell, heavy baseline', shells, heavy], ['shell, uniform baseline', shells, toolBaseline({})],
  ]
  for (const [name, recentTools, baseline] of scenarios) {
    const weights = typeWeights({ recentTools, toolBaseline: baseline })
    for (const useEnv of [false, true]) {
      const raw = catalog.map(s => encounterWeight(s, weights, useEnv ? environmentMultiplier(s, env.weather, timeSlotTypes(now), false) : 1))
      const shares = ['fire', 'water', 'normal', 'ghost'].map(type => share(raw, type))
      if (baseline === heavy) assert.ok(shares[0] <= 2 * plainFire)
      t.diagnostic([name, useEnv ? 'clear noon' : 'no environment', ...shares.map(p => (p * 100).toFixed(2) + '%')].join(' | '))
    }
  }
  // Exercise the real draw too, including winter, the unlocked herds and their normalization.
  const state = { ...clear, counters: { ...clear.counters, tools: 500 }, toolBaseline: heavy }
  const odds = encounterDrawOdds({ ...state, recentTools: shells }, catalog, now, 100)
  assert.ok(share(catalog.map(s => odds[s.id]), 'fire') <= 2 * plainFire)
  assert.deepEqual(encounterDrawOdds({ ...state, recentTools: typical }, catalog, now, 100),
    encounterDrawOdds({ ...state, recentTools: [] }, catalog, now, 100))
})

test('the same local calendar hour determines weather across time zones and repeated DST hours', () => {
  const path = new URL('../src/engine/environment.ts', import.meta.url).href
  const script = 'import {timeOfDay, gameWeather} from ' + JSON.stringify(path) + ';' +
    'console.log(JSON.stringify(Array.from({length: 168}, (_,i) => {const t = +new Date(2026,0,1,i);return [timeOfDay(t),gameWeather(t)]})))'
  const sample = TZ => execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' })
  const utc = sample('UTC')
  assert.equal(sample('Asia/Kathmandu'), utc)
  assert.equal(sample('America/New_York'), utc)
  const dst = 'import {gameWeather} from ' + JSON.stringify(path) +
    ';console.log(gameWeather(Date.parse("2026-11-01T01:30-04:00"))===gameWeather(Date.parse("2026-11-01T01:30-05:00")))'
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', dst],
    { env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8' }).trim(), 'true')
})

test('over a year each 2–6 hour spell changes only on an hour and all seven kinds have comparable shares', () => {
  const counts = new Map(), spells = []
  let last, length = 0
  // Isolate the calendar from DST and from the local timezone of other tests.
  const path = new URL('../src/engine/environment.ts', import.meta.url).href
  const script = `import assert from 'node:assert/strict'
    import {gameWeather, HOUR_MS} from ${JSON.stringify(path)}
    const sample = []
    for (let hour = 0; hour < 365 * 24; hour++) {
      const at = Date.UTC(2026, 0, 1, hour), weather = gameWeather(at)
      assert.equal(gameWeather(at + HOUR_MS - 1), weather)
      sample.push(weather)
    }
    console.log(JSON.stringify(sample))`
  const sample = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script],
    { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' }))
  for (const weather of sample) {
    counts.set(weather, (counts.get(weather) ?? 0) + 1)
    if (last !== weather) { if (last) spells.push(length); last = weather; length = 0 }
    length++
  }
  assert.deepEqual([...counts.keys()].sort(), Object.keys(WEATHER_TYPES).sort())
  for (const hours of counts.values()) assert.ok(hours / 8760 > .12 && hours / 8760 < .17)
  assert.equal(Math.min(...spells), 2)
  assert.equal(Math.max(...spells), 6)
})

test('real weather lasts through exactly three hours and existing encounters keep their creation conditions', () => {
  assert.equal(encounterEnvironment(real, now).weatherSource, 'game')
  assert.equal(encounterEnvironment(rain, now - 1).weatherSource, 'game')
  assert.equal(encounterEnvironment(rain, now + 3 * HOUR_MS).weatherSource, 'real')
  const later = now + 3 * HOUR_MS + 1
  assert.deepEqual(encounterEnvironment(rain, later), { timeOfDay: 'day', weather: gameWeather(later), weatherSource: 'game' })
  const wild = step(rain, tool, () => 0)
  const changed = step(wild, { type: 'weather', kind: 'fog', at: now + 100 }, () => 0, now + 100)
  const model = view(changed, now + 100)
  assert.deepEqual([model.environment.weather, model.encounter.weather, model.encounter.timeOfDay], ['fog', 'rain', 'day'])
  assert.deepEqual(model.settings.weather, { mode: 'real', city })
  assert.deepEqual(model.environment.boostedTypes, ['ghost', 'dark', 'fire', 'normal', 'ice'])
  assert.equal(model.environment.boosts[1].label, '낮 · 불꽃·노말 가중치 1.5배')
  assert.deepEqual(model.environment.boosts.map(b => b.kind), ['weather', 'time', 'season'])
  assert.deepEqual(view(started).settings.weather, { mode: 'game' })
  assert.equal(step(rain, { type: 'weather.set', mode: 'game' }).settings.weather.city.name, city.name)
  assert.equal(step(rain, { type: 'weather.set', mode: 'real', city: { ...city, lon: 128 } }).realWeather, undefined)
})

test('the Pokédex publishes the capped multiplicative weights actually sampled in each herd', () => {
  const game = { ...rain, recentTools: ['read', 'shell'], bugBoostUntil: now + 60_000, counters: { ...rain.counters, tools: 499 } }
  const rows = [
    { types: ['bug'] }, { types: ['water', 'bug'] }, { types: ['electric', 'psychic'] }, { types: ['steel'] },
    { types: ['rock'], special: true, legendary: true }, { types: ['rock'], special: true, mythical: true },
    { types: ['rock'], special: true, sublegendary: true }, { types: ['rock'], special: true },
  ].map((row, i) => ({ ...catalog[i], special: false, evolvesTo: [], ...row }))
  const weights = [4, 4, 4, 1, 4, 4, 4, 1]
  const active = { ...game, bigTaskBoostUntil: now + 1 }
  const table = (state, at) => dexPage(state, rows, at, pageQuery({})).rows
  assert.ok(table({ ...active, counters: { ...active.counters, tools: 498 } }, now).slice(4).every(row => row.encounterChance === 0))
  let preceding = 0
  for (const [i, row] of table(active, now).entries()) {
    const expected = .04 * (i < 4 ? .99 : .01) * weights[i] / 13
    nearly(row.encounterChance, expected)
    assert.equal(row.eligibleEncounterChance, row.encounterChance)
    const draws = [0, 0, (preceding + expected / 2) / .04, .99]
    const wild = transition(active, tool, rows, now, () => draws.shift()).encounter
    assert.equal(wild.speciesId, row.id)
    preceding += expected
  }
  nearly(preceding, .04)
  for (const row of table(active, now + 1).slice(4)) nearly(row.encounterChance, .04 * .01 / 4)
})

test('exactly 30 tool calls qualify the next successful completion for ten minutes; cancellation resets the count', () => {
  let s = started
  const work = n => { for (let i = 0; i < n; i++) s = step(s, tool) }
  work(29)
  s = step(s, done('small'))
  assert.equal(s.bigTaskBoostUntil, undefined)
  work(30)
  s = step(s, done('cancelled', 'cancellation'))
  assert.deepEqual([s.successStreak, s.toolsSinceCompletion, s.bugBoostUntil, s.counters.failures], [0, 0, 0, 0])
  s = step(s, done('empty'))
  assert.equal(s.bigTaskBoostUntil, undefined)
  work(30)
  const active = step(s, done('large'))
  assert.equal(active.bigTaskBoostUntil, now + 600_000)
  assert.strictEqual(step(active, done('large')), active)
  const hasBigTask = at => environmentView(active, at).boosts.some(b => b.kind === 'bigTask' && b.until === now + 600_000)
  assert.equal(hasBigTask(now + 599_999), true)
  assert.equal(hasBigTask(now + 600_000), false)
  const legacy = { ...started, counters: { ...started.counters, tools: 29 } }
  assert.equal(step(step(legacy, tool), done('first')).bigTaskBoostUntil, now + 600_000)
  assert.equal(step(step({ ...legacy, rewardedDone: ['old'] }, tool), done('after-upgrade')).bigTaskBoostUntil, undefined)
})

test('five successes double the next actual wild shiny roll once, including a normal-color result', () => {
  let s = started
  const encounter = (state, shinyRoll) => {
    const draws = [0, 0, 0, shinyRoll]
    return step(state, tool, () => draws.shift())
  }
  for (let i = 0; i < 4; i++) s = step(s, done('task-' + i))
  assert.equal(encounter(s, 1 / 512).encounter.shiny, undefined)
  s = step(s, done('task-4'))
  assert.ok(environmentView(s, now).boosts.some(b => b.kind === 'streak'))
  assert.equal(step(s, tool).successStreak, 5)
  assert.equal(step(s, done('failed', 'failure')).successStreak, 0)
  assert.equal(step(s, done('cancelled', 'cancellation')).successStreak, 0)
  for (const [roll, shiny] of [[1 / 256 - Number.EPSILON, true], [1 / 256, undefined]]) {
    const wild = encounter(s, roll)
    assert.equal(wild.encounter.shiny, shiny)
    assert.equal(wild.successStreak, 0)
    assert.ok(!environmentView(wild, now).boosts.some(b => b.kind === 'streak'))
  }
  const tokens = total => ({ type: 'tokens', sessions: [{ id: 'session', total }] })
  const almost = step(s, tokens(0))
  almost.eggs[0].tokens = 199_999
  const hatched = step(almost, tokens(1), () => 1 / 512)
  assert.equal(hatched.eggs.length, 0)
  assert.equal(hatched.box[hatched.party.at(-1)].shiny, false)
  assert.equal(hatched.successStreak, 5)
  const rolls = [0, 0, 0, 1 / 512]
  const fromGauge = step(hatched, tokens(100_000), () => rolls.shift())
  assert.equal(fromGauge.encounter.shiny, true)
  assert.equal(fromGauge.encounter.weather, gameWeather(now))
  assert.equal(fromGauge.successStreak, 0)
})

test('optional environment fields validate strictly and old saves and encounters acquire no fields on read', () => {
  const old = structuredClone(started)
  const original = JSON.stringify(old)
  assert.ok(validateGame(old))
  view(old)
  assert.equal(JSON.stringify(old), original)
  const wild = step(rain, tool, () => 0)
  assert.ok(validateGame(wild))
  const badSettings = [null, [], { weather: null }, { weather: { mode: 'REAL' } }, { weather: { mode: 'real', city: null } },
    ...[{ ...city, name: '' }, { ...city, lat: '0' }, { ...city, lon: 181 }, { ...city, lat: NaN }, { ...city, extra: 1 }]
      .map(city => ({ weather: { mode: 'real', city } }))]
  for (const settings of badSettings) assert.equal(validateGame({ ...wild, settings }), false)
  for (const realWeather of [undefined, null, [], { kind: 'storm', at: now }, { kind: 'clear', at: -1 }, { kind: 'fog', at: '0' }])
    assert.equal(validateGame({ ...wild, realWeather }), false)
  for (const key of ['successStreak', 'bigTaskBoostUntil', 'toolsSinceCompletion'])
    for (const bad of [-1, null, undefined, '1', .5, Infinity])
      assert.equal(validateGame({ ...wild, [key]: bad }), false)
  for (const key of ['weather', 'timeOfDay'])
    for (const bad of [false, 1, null, undefined, 'constructor', 'unknown'])
      assert.equal(validateGame({ ...wild, encounter: { ...wild.encounter, [key]: bad } }), false)
  delete wild.encounter.weather
  delete wild.encounter.timeOfDay
  assert.ok(validateGame(wild))
  assert.ok(!Object.hasOwn(view(wild).encounter, 'weather'))
})
