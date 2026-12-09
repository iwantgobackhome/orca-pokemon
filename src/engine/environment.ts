import type { GameState, Species, TimeOfDay, Weather, WeatherCity, WeatherSettings } from './types.ts'
import pokedex from '../../data/pokedex.json' with { type: 'json' }
import { activeEvent, events, SEASON_FACTOR, seasonAt, seasons, type SeasonalEvent } from './season.ts'

export const HOUR_MS = 3_600_000
export const REAL_WEATHER_MAX_AGE = 3 * HOUR_MS
export const BIG_TASK_TOOLS = 30
export const BIG_TASK_MS = 600_000
export const SHINY_STREAK = 5

export const WEATHER_TYPES: Record<Weather, string[]> = {
  clear: ['fire', 'grass', 'ground'], rain: ['water', 'electric', 'bug'], partlyCloudy: ['normal', 'rock'],
  cloudy: ['fairy', 'fighting', 'poison'], windy: ['flying', 'dragon', 'psychic'], snow: ['ice', 'steel'], fog: ['ghost', 'dark'],
}
export const WEATHER_FACTORS: Record<Weather, number> = {
  clear: 1.5, partlyCloudy: 1.5, rain: 2.5, cloudy: 2.5, windy: 2.5, snow: 2.5, fog: 2.5,
}
const TIME_FACTOR = 1.5
// Two-hour slots starting at local midnight. Each of the 18 types gets one slot.
const TIME_SLOTS = [
  ['ghost'], ['dragon'], ['ice'], ['flying'], ['grass', 'bug'], ['electric', 'steel'],
  ['fire', 'normal'], ['ground', 'rock'], ['water', 'fighting'], ['psychic', 'poison'], ['fairy'], ['dark'],
]
export function timeSlotTypes(now: number, utc = false): readonly string[] {
  return TIME_SLOTS[Math.floor((utc ? new Date(now).getUTCHours() : new Date(now).getHours()) / 2)]
}
export const WEATHER_NAMES = { clear: '맑음', rain: '비', partlyCloudy: '구름 조금', cloudy: '흐림', windy: '강풍', snow: '눈', fog: '안개' }
export const TIME_NAMES = { dawn: '새벽', day: '낮', dusk: '해질녘', night: '밤' }
const kinds = Object.keys(WEATHER_TYPES) as Weather[]
export const typeNames: Record<string, string> = {
  fire: '불꽃', grass: '풀', ground: '땅', water: '물', electric: '전기', bug: '벌레', normal: '노말', rock: '바위',
  fairy: '페어리', fighting: '격투', poison: '독', flying: '비행', dragon: '드래곤', psychic: '에스퍼',
  ice: '얼음', steel: '강철', ghost: '고스트', dark: '악',
}

export function isWeather(value: unknown): value is Weather {
  return typeof value === 'string' && Object.hasOwn(WEATHER_TYPES, value)
}
export function isTimeOfDay(value: unknown): value is TimeOfDay {
  return typeof value === 'string' && Object.hasOwn(TIME_NAMES, value)
}
export function validCityName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 120 && !/[\x00-\x1f\x7f]/u.test(value)
}
function hasOnlyFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return (prototype === null || prototype === Object.prototype) && Object.keys(value).every(key => fields.includes(key))
}
export function validCity(value: unknown): value is WeatherCity {
  return hasOnlyFields(value, ['name', 'lat', 'lon']) && validCityName(value.name) &&
    typeof value.lat === 'number' && Math.abs(value.lat) <= 90 &&
    typeof value.lon === 'number' && Math.abs(value.lon) <= 180
}
export function validWeatherSettings(value: unknown): value is WeatherSettings {
  return hasOnlyFields(value, ['mode', 'city']) && (value.mode === 'game' || value.mode === 'real') &&
    (!Object.hasOwn(value, 'city') || validCity(value.city))
}

export function timeOfDay(now: number, utc = false): TimeOfDay {
  const hour = utc ? new Date(now).getUTCHours() : new Date(now).getHours()
  if (hour < 5 || hour >= 20) return 'night'
  if (hour < 8) return 'dawn'
  return hour < 17 ? 'day' : 'dusk'
}

// Hash local calendar blocks, independent of player, time zone offset and reducer RNG.
function hash(block: number) {
  let n = Math.imul(block ^ (block >>> 16), 0x21f0aaad)
  n = Math.imul(n ^ (n >>> 15), 0x735a2d97)
  return (n ^ (n >>> 15)) >>> 0
}
export function gameWeather(now: number): Weather {
  const wallHour = Math.floor((now - new Date(now).getTimezoneOffset() * 60_000) / HOUR_MS)
  const block = Math.floor(wallHour / 8)
  const first = kinds[hash(block) % kinds.length]
  const split = 2 + hash(~block) % 5
  if (wallHour - block * 8 < split) return first
  // The second spell differs from both neighbors, including across midnight.
  const next = kinds[hash(block + 1) % kinds.length]
  const others = kinds.filter(kind => kind !== first && kind !== next)
  return others[hash(block ^ 0x5bd1e995) % others.length]
}

export function encounterEnvironment(state: GameState, now: number) {
  const reading = state.realWeather
  const real = state.settings?.weather?.mode === 'real' && reading && now >= reading.at && now - reading.at <= REAL_WEATHER_MAX_AGE
  return { timeOfDay: timeOfDay(now), weather: real ? reading.kind : gameWeather(now), weatherSource: real ? 'real' as const : 'game' as const }
}

export function environmentMultiplier(species: Species, weather: Weather, slot: readonly string[], bigTask: boolean,
    season?: keyof typeof seasons, event?: SeasonalEvent) {
  return Math.max(weatherBoost(species, weather), timeBoost(species, slot)) *
    (bigTask ? taskBoost(species) : 1) * seasonalBoost(species, season) * eventBoost(species, event)
}

const weatherBoost = (s: Species, weather: Weather) =>
  s.types.some(t => WEATHER_TYPES[weather].includes(t)) ? WEATHER_FACTORS[weather] : 1
const timeBoost = (s: Species, slot: readonly string[]) => s.types.some(t => slot.includes(t)) ? TIME_FACTOR : 1
const taskBoost = (s: Species) => s.legendary || s.mythical || s.sublegendary ? 4 : 1
const seasonalBoost = (s: Species, season?: keyof typeof seasons) =>
  season && s.types.some(t => seasons[season].types.includes(t)) ? SEASON_FACTOR : 1
const eventBoost = (s: Species, event?: SeasonalEvent) =>
  event && s.types.some(t => event.boost.types.includes(t)) ? event.boost.factor : 1

// The six tool-group weights vary per encounter. Weather, clock, seasonal and
// calendar affinities depend only on the immutable species/type groups.
export function environmentTables(groups: Species[]) {
  const weather = Object.fromEntries(kinds.map(k => [k, groups.map(s => weatherBoost(s, k))]))
  const time = new Map(TIME_SLOTS.map(slot => [slot as readonly string[], groups.map(s => timeBoost(s, slot))]))
  const season = Object.fromEntries((Object.keys(seasons) as (keyof typeof seasons)[])
    .map(k => [k, groups.map(s => seasonalBoost(s, k))]))
  const task = groups.map(taskBoost)
  const normal = groups.map(() => 1)
  const calendar = new WeakMap<SeasonalEvent, number[]>(events.map(e => [e, groups.map(s => eventBoost(s,e))]))
  return (w: Weather, t: readonly string[], k: keyof typeof seasons, big: boolean, e?: SeasonalEvent) => {
    const weatherRow = weather[w], timeRow = time.get(t)!, seasonRow = season[k], taskRow = big ? task : normal
    let eventRow = e && calendar.get(e)
    if (e && !eventRow) calendar.set(e, eventRow = groups.map(s => eventBoost(s, e)))
    const eventValues = eventRow ?? normal
    return (i: number) => Math.max(weatherRow[i], timeRow[i]) * taskRow[i] * seasonRow[i] * eventValues[i]
  }
}

export function toolsSinceCompletion(state: GameState) {
  // A legacy save with no completed turns still has an exact count. Otherwise start tracking at upgrade.
  return state.toolsSinceCompletion ?? (state.rewardedDone.length ? 0 : state.counters.tools)
}

export function recordCompletion(state: GameState, outcome: string, now: number) {
  if (outcome === 'success' && toolsSinceCompletion(state) >= BIG_TASK_TOOLS) state.bigTaskBoostUntil = now + BIG_TASK_MS
  state.toolsSinceCompletion = 0
  state.successStreak = outcome === 'success' ? Math.min(Number.MAX_SAFE_INTEGER, (state.successStreak ?? 0) + 1) : 0
}

export function environmentView(state: GameState, now: number, active = activeEvent(now)) {
  const env = encounterEnvironment(state, now)
  const season = seasonAt(now), event = active?.event
  const weatherTypes = WEATHER_TYPES[env.weather], timeTypes = timeSlotTypes(now)
  const boostedTypes = new Set([...weatherTypes, ...timeTypes, ...seasons[season].types, ...(event?.boost.types ?? [])])
  const boosts: { kind: 'weather' | 'time' | 'season' | 'event' | 'bigTask' | 'streak' | 'bug'; label: string; until?: number }[] = [
    { kind: 'weather', label: WEATHER_NAMES[env.weather] + ' · ' + weatherTypes.map(t => typeNames[t]).join('·') + ' 가중치 ' + WEATHER_FACTORS[env.weather] + '배' },
    { kind: 'time', label: TIME_NAMES[env.timeOfDay] + ' · ' + timeTypes.map(t => typeNames[t]).join('·') + ' 가중치 ' + TIME_FACTOR + '배' },
    { kind: 'season', label: seasons[season].name + ' · ' + seasons[season].types.map(t => typeNames[t]).join('·') + ' 가중치 ' + SEASON_FACTOR + '배' },
  ]
  if (event) boosts.push({ kind: 'event', label: event.name + ' · ' + event.boost.types.map(t => typeNames[t]).join('·') + ' 가중치 ' + event.boost.factor + '배' })
  if ((state.bigTaskBoostUntil ?? 0) > now) boosts.push({ kind: 'bigTask', label: '큰 작업 완료 · 특별 무리 안에서 전설·준전설·환상 가중치 4배', until: state.bigTaskBoostUntil })
  if ((state.successStreak ?? 0) >= SHINY_STREAK) boosts.push({ kind: 'streak', label: '연속 성공 · 다음 야생 이로치 확률 1/256' })
  if (state.bugBoostUntil > now) {
    boostedTypes.add('bug')
    boosts.push({ kind: 'bug', label: '작업 실패 · 벌레 타입 가중치 3배', until: state.bugBoostUntil })
  }
  return { ...env, season, eventId: event?.id ?? null,
    event: active && { name: active.event.name, background: active.event.background, daysRemaining: active.daysRemaining,
      featured: active.featured.map(id => pokedex[id - 1].name) },
    boostedTypes: [...boostedTypes], boosts }
}

export function setWeather(state: GameState, settings: WeatherSettings) {
  if (!state.settings?.weather && settings.mode === 'game' && !settings.city) return
  const previous = state.settings?.weather?.city
  const city = settings.city ?? previous
  if (city?.lat !== previous?.lat || city?.lon !== previous?.lon) delete state.realWeather
  state.settings = { ...state.settings, weather: { mode: settings.mode, ...(city && { city: { ...city } }) } }
}
