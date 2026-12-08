import { formOf } from './regional.ts'
import { speciesIndex } from './evolution.ts'
import { toolGroups, toolGroup } from './tools.ts'
import { localDay } from './shop.ts'
import type { GameEvent, GameResult, GameState, Species, ToolGroup, WeeklyStats } from './types.ts'

export const WEEKLY_HISTORY_LIMIT = 8
export const weeklyCounters = ['successes', 'failures', 'encounters', 'catches', 'shinies', 'newDex', 'researchClaimed'] as const
const titles: Record<ToolGroup, string> = {
  shell: '터미널 마법사', write: '코드 장인', read: '탐색가', web: '웹 서퍼', agent: '팀 리더', other: '만능 트레이너',
}
const dayMs = 86_400_000

// The input is already a local calendar date. UTC arithmetic on its components
// keeps a daylight-saving change from shortening or lengthening an ISO week.
export function isoWeek(day: string): string {
  const thursday = new Date(day + 'T00:00:00Z')
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))
  const year = String(thursday.getUTCFullYear()).padStart(4, '0')
  const jan1 = Date.parse(year + '-01-01T00:00:00Z')
  const week = 1 + Math.floor((thursday.getTime() - jan1) / (7 * dayMs))
  return year + '-W' + String(week).padStart(2, '0')
}

function previousWeek(week: string) {
  const year = week.slice(0, 4), number = Number(week.slice(6))
  // December 28 is always in the last ISO week of its year.
  return number === 1 ? isoWeek(String(Number(year) - 1).padStart(4, '0') + '-12-28') :
    year + '-W' + String(number - 1).padStart(2, '0')
}

function emptyWeek(week: string): WeeklyStats {
  return { week, tools: {}, successes: 0, failures: 0, encounters: 0, catches: 0, shinies: 0, newDex: 0,
    researchClaimed: 0, activeDays: [], topTypes: {} }
}

export function hasWeeklyActivity(week: WeeklyStats): boolean {
  return week.activeDays.length > 0 || Object.values(week.tools).some(n => n > 0) || weeklyCounters.some(k => week[k] > 0)
}

function weeksAt(state: GameState, key: string) {
  const saved = state.weekly, history = state.weeklyHistory ?? []
  if (saved && saved.week >= key) return { current: saved, history, archived: null }
  const archived = saved && hasWeeklyActivity(saved) ? saved : null
  return { current: emptyWeek(key), history: archived ? [...history, archived].slice(-WEEKLY_HISTORY_LIMIT) : history, archived }
}

// The actual wild form supplies captureRate (0..255). Each higher priority
// outweighs every lower one combined. Equal scores keep the first catch.
export function bestCatchScore(species: Species, shiny: boolean, captureRate: number): number {
  const rarity = species.legendary || species.mythical ? 512 : species.sublegendary ? 256 : 0
  return (shiny ? 1024 : 0) + rarity + 255 - captureRate
}

export function trackWeekly(previous: GameState, state: GameState, event: GameEvent, catalog: Species[],
    today: string, key: string, result: GameResult | null) {
  if (state.starterId === null || (state.weekly && state.weekly.week > key)) return
  const { current: week, history, archived } = weeksAt(state, key)
  if (archived) state.weeklyHistory = history
  state.weekly = week

  if (event.type === 'tool') {
    const group = toolGroup(event.name)
    week.tools[group] = (week.tools[group] ?? 0) + 1
  }
  week.successes += state.counters.successes - previous.counters.successes
  week.failures += state.counters.failures - previous.counters.failures
  if (state.encounter && state.encounter.id !== previous.encounter?.id) week.encounters++
  week.newDex += Object.keys(state.dex).length - Object.keys(previous.dex).length
  if (event.type === 'research.claim' && result?.kind === 'research.claim') week.researchClaimed++

  const wild = event.type === 'throw' && result?.kind === 'caught' ? previous.encounter : null
  if (wild) {
    week.catches++
    if (wild.shiny) week.shinies++
    const species = speciesIndex(catalog).byId.get(wild.speciesId)
    if (species) {
      for (const type of formOf(species, wild.form).types) week.topTypes[type] = (week.topTypes[type] ?? 0) + 1
      const shiny = wild.shiny ?? false
      const score = bestCatchScore(species, shiny, wild.captureRate)
      if (!week.bestCatch || score > week.bestCatch.score) week.bestCatch = { speciesId: species.id, shiny, score }
    }
  }
  const completed = event.type === 'done' && state.rewardedDone.length > previous.rewardedDone.length
  if ((wild || completed || event.type === 'tool') && !week.activeDays.includes(today)) {
    week.activeDays.push(today)
    week.activeDays.sort()
  }
  return archived?.week
}

function totals(week: WeeklyStats) {
  return { tools: Object.values(week.tools).reduce((a, b) => a + b, 0), successes: week.successes, failures: week.failures,
    encounters: week.encounters, catches: week.catches, shinies: week.shinies, newDex: week.newDex,
    researchClaimed: week.researchClaimed, activeDays: week.activeDays.length }
}

export function weeklyReport(week: WeeklyStats, catalog: Species[], previous?: WeeklyStats) {
  const counts = totals(week)
  let delta = null
  if (previous && previous.week === previousWeek(week.week)) {
    delta = totals(previous)
    for (const k of ['tools', ...weeklyCounters, 'activeDays'] as const) delta[k] = counts[k] - delta[k]
  }
  let topTool: { group: ToolGroup; title: string; count: number } | null = null
  for (const group of toolGroups) {
    const count = week.tools[group] ?? 0
    if (count > (topTool?.count ?? 0)) topTool = { group, title: titles[group], count }
  }
  const topTypes = Object.entries(week.topTypes).filter(([, n]) => n > 0)
    .sort(([a, n], [b, m]) => m - n || a.localeCompare(b, 'en'))
    .slice(0, 3).map(([type, count]) => ({ type, count }))
  const best = week.bestCatch
  const bestCatch = best ? { ...best, name: speciesIndex(catalog).byId.get(best.speciesId)?.name ?? '포켓몬' } : null
  return { week: week.week, totals: counts, topTool, topTypes, bestCatch, activeDays: [...week.activeDays], delta }
}

export function weeklySnapshot(state: GameState, catalog: Species[], now: number) {
  const { current, history } = weeksAt(state, isoWeek(localDay(now)))
  const previous = history.at(-1)
  return {
    current: weeklyReport(current, catalog, previous),
    previous: previous?.week === previousWeek(current.week) ? weeklyReport(previous, catalog, history.at(-2)) : null,
    history: history.map(({ week, catches, successes }) => ({ week, catches, successes })),
  }
}
