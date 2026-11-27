import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, transition } from '../src/engine/index.ts'
import { HOUR_MS } from '../src/engine/environment.ts'
import { readCatalog } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { playerAction, weatherSearchQuery, weatherSetParams } from '../src/host/requests.ts'
import { searchCities, weatherPoller, WEATHER_TIMEOUT_MS, wmoWeather } from '../src/host/weather.ts'

const city = { name: '서울', lat: 37.5, lon: 127 }
const real = { settings: { weather: { mode: 'real', city } } }
const now = 1_800_000_000_000
const data = current => Response.json({ current })
const conditions = { weather_code: 63, wind_speed_10m: 10 }

test('Open-Meteo WMO table and dry-sky wind threshold map to the seven game conditions', () => {
  for (const [kind, codes] of Object.entries({
    clear: [0, 1], partlyCloudy: [2], cloudy: [3], fog: [45, 48],
    rain: [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 97, 99], snow: [71, 73, 75, 77, 85, 86],
  })) for (const code of codes) {
    assert.equal(wmoWeather(code, 29.99), kind)
    assert.equal(wmoWeather(code, 30), code <= 3 ? 'windy' : kind)
  }
  for (const [code, wind] of [[4, 50], [-1, 5], [null, 5], ['95', 0], [2, NaN], [0, -1], [0, Infinity], [45, null]])
    assert.equal(wmoWeather(code, wind), undefined)
})

test('weather inputs accept only bounded names, a mode and numeric geographic coordinates', () => {
  assert.equal(weatherSearchQuery({ query: ' 서울 ' }), '서울')
  assert.deepEqual(weatherSetParams({ mode: 'game' }), { mode: 'game' })
  assert.deepEqual(weatherSetParams({ mode: 'real', city: { ...city, name: ' 서울 ' } }), real.settings.weather)
  for (const query of [null, { query: '' }, { query: 'x\n' }, { query: 'x'.repeat(121) }, { query: 1 }, { query: '서울', token: 'x' }])
    assert.throws(() => weatherSearchQuery(query), { code: 'invalid_params' })
  for (const input of [null, [], {}, { mode: 'off' }, { ...real.settings.weather, token: 'x' }, { mode: 'real', city: undefined },
    ...[{ ...city, lat: 91 }, { ...city, lon: -181 }, { ...city, lat: '37' }, { ...city, lat: NaN }, { ...city, admin: 'X' }, { name: 'X' }]
      .map(city => ({ mode: 'real', city }))]) assert.throws(() => weatherSetParams(input), { code: 'invalid_params' })
  for (const event of [{ type: 'weather', kind: 'rain', at: 0 }, { type: 'weather.set', mode: 'game' }])
    assert.throws(() => playerAction(event), { code: 'invalid_params' })
})

test('Korean geocoding sends only the query, returns up to five valid projected cities, and handles offline replies', async () => {
  const row = { name: '서울', latitude: 37.5, longitude: 127, admin1: '서울특별시', country: '대한민국', extra: 'private' }
  const result = await searchCities('서울 & 경기', async (url, options) => {
    assert.equal(url.origin + url.pathname, 'https://geocoding-api.open-meteo.com/v1/search')
    assert.deepEqual(Object.fromEntries(url.searchParams), { name: '서울 & 경기', language: 'ko', count: '5' })
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json({ results: [null, { ...row, latitude: 91 }, ...Array(8).fill(row)] })
  })
  assert.deepEqual(result.results, Array(5).fill({ ...city, admin: '서울특별시', country: '대한민국' }))
  for (const fetcher of [async () => { throw Error('offline') }, async () => new Response('', { status: 503 }),
    async () => new Response('invalid'), async () => Response.json({ error: true })]) {
    assert.deepEqual(await searchCities('서울', fetcher), { results: [] })
  }
})

test('forecast polling is opt-in, coalesces overlapping attempts, throttles failures and retains the last reading', async () => {
  let calls = 0, finish
  let storedAttempt
  const storage = { get: async () => storedAttempt, set: async (_key, value) => { storedAttempt = value } }
  const poll = await weatherPoller(async (url, options) => {
    calls++
    assert.equal(url.origin + url.pathname, 'https://api.open-meteo.com/v1/forecast')
    assert.deepEqual(Object.fromEntries(url.searchParams), { latitude: '37.5', longitude: '127', current: 'weather_code,wind_speed_10m', wind_speed_unit: 'kmh' })
    assert.ok(options.signal instanceof AbortSignal)
    if (calls === 1) return new Promise(resolve => { finish = resolve })
    if (calls === 2) throw Error('offline')
    return data({ weather_code: 999, wind_speed_10m: 3 })
  }, storage)
  for (const state of [{}, { settings: { weather: { mode: 'real' } } }, { settings: { weather: { mode: 'game', city } } }])
    assert.equal(await poll(state, now), undefined)
  assert.equal(calls, 0)
  const pending = poll(real, now)
  assert.equal(await poll(real, now), undefined)
  finish(data(conditions))
  assert.deepEqual(await pending, { type: 'weather', kind: 'rain', at: now })
  const recorded = { ...real, realWeather: { kind: 'rain', at: now } }
  const before = structuredClone(recorded)
  for (const elapsed of [HOUR_MS - 1, HOUR_MS, HOUR_MS + 1, 2 * HOUR_MS])
    assert.equal(await poll(recorded, now + elapsed), undefined)
  assert.equal(calls, 3)
  assert.deepEqual(recorded, before)
  const restarted = await weatherPoller(async () => { calls++; return data(conditions) }, storage)
  assert.equal(await restarted(recorded, now + HOUR_MS - 1), undefined)
  assert.equal(await restarted(recorded, now + 3 * HOUR_MS - 1), undefined)
  assert.equal(calls, 3)
})

test('an HTTP timeout aborts the query and is returned as an empty result', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout', ms => {
    assert.equal(ms, WEATHER_TIMEOUT_MS)
    return AbortSignal.abort()
  })
  assert.deepEqual(await searchCities('서울', async (_url, { signal }) => {
    signal.throwIfAborted()
    return Response.json({ results: [] })
  }), { results: [] })
  assert.equal(WEATHER_TIMEOUT_MS, 5000)
  assert.equal(timeout.mock.callCount(), 1)
})

test('a forecast for a former city cannot overwrite the selected city during a save rebase', async () => {
  const rows = await readCatalog()
  const original = transition(createGame(now), { type: 'weather.set', ...real.settings.weather }, rows, now, () => .5)
  const restored = transition(original, { type: 'weather.set', mode: 'real', city: { ...city, lon: 128 } }, rows, now, () => .5)
  let durable = original, writes = 0
  const session = gameSession({ load: async () => durable, write: async () => {
    writes++
    durable = restored
    throw Error('concurrent restore')
  } }, rows, () => {}, () => now, () => .5)
  const event = { type: 'weather', kind: 'snow', at: now }
  assert.equal((await session.weather(event, city)).realWeather, undefined)
  assert.deepEqual((await session.get()).settings, restored.settings)
  assert.equal((await session.weather(event, city)).realWeather, undefined)
  assert.equal(writes, 1)
})
