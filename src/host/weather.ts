import { HOUR_MS, validCity, validCityName } from '../engine/environment.ts'
import type { GameState, Weather, WeatherCity } from '../engine/types.ts'
import type { OrcaWorkerApi } from 'orca/worker'

export const WEATHER_TIMEOUT_MS = 5000
const attemptKey = 'pokemon.weather.lastAttempt'
const snowCodes = new Set([71, 73, 75, 77, 85, 86])
const rainCodes = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 97, 99])

export function wmoWeather(code: unknown, windKmh: unknown): Weather | undefined {
  if (typeof code !== 'number' || !Number.isInteger(code) ||
      typeof windKmh !== 'number' || !Number.isFinite(windKmh) || windKmh < 0) return
  if (code === 45 || code === 48) return 'fog'
  if (snowCodes.has(code)) return 'snow'
  if (rainCodes.has(code)) return 'rain'
  if (code < 0 || code > 3) return
  if (windKmh >= 30) return 'windy'
  return code < 2 ? 'clear' : code === 2 ? 'partlyCloudy' : 'cloudy'
}

async function fetchJson(url: URL, fetcher: typeof fetch) {
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS), redirect: 'error', credentials: 'omit' })
    if (response.ok) return await response.json()
  } catch { /* Offline and timed-out requests leave the last reading intact. */ }
}

export async function searchCities(query: string, fetcher = fetch) {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
  url.search = new URLSearchParams({ name: query, language: 'ko', count: '5' }).toString()
  const data = await fetchJson(url, fetcher)
  const results: (WeatherCity & { admin?: string; country?: string })[] = []
  if (Array.isArray(data?.results)) {
    for (const row of data.results) {
      const city = { name: row?.name, lat: row?.latitude, lon: row?.longitude }
      if (validCity(city)) results.push({ ...city, ...(validCityName(row.admin1) && { admin: row.admin1 }),
        ...(validCityName(row.country) && { country: row.country }) })
      if (results.length === 5) break
    }
  }
  return { results }
}

// Keep the last attempt on this PC, even when a failed request is followed by a worker restart.
export async function weatherPoller(fetcher = fetch, storage?: Pick<OrcaWorkerApi['storage'], 'get' | 'set'>) {
  const saved = await storage?.get(attemptKey).catch(() => null)
  let lastAttempt = typeof saved === 'string' && /^\d{1,16}$/.test(saved) ? Number(saved) : -Infinity
  return async function poll(state: GameState, now: number) {
    const settings = state.settings?.weather
    if (settings?.mode !== 'real' || !settings.city) return
    const readingAge = now - (state.realWeather?.at ?? -Infinity)
    if ((lastAttempt <= now && now - lastAttempt < HOUR_MS) || (readingAge >= 0 && readingAge < HOUR_MS)) return
    lastAttempt = now
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({ latitude: String(settings.city.lat), longitude: String(settings.city.lon),
      current: 'weather_code,wind_speed_10m', wind_speed_unit: 'kmh' }).toString()
    const [data] = await Promise.all([fetchJson(url, fetcher), storage?.set(attemptKey, String(now)).catch(() => {})])
    const kind = wmoWeather(data?.current?.weather_code, data?.current?.wind_speed_10m)
    if (kind) return { type: 'weather', kind, at: now } as const
  }
}
