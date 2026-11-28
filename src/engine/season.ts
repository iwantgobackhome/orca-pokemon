import calendar from '../../data/events.json' with { type: 'json' }
import type { Ball } from './types.ts'

type Period = { start: string; end: string }
export type SeasonalEvent = {
  id: string
  name: string
  priority: number
  period?: Period
  dates?: Record<string, Period | undefined>
  background: string
  boost: { types: string[]; factor: number }
  research?: { kind: string; type: string; target: number; title: string; reward: { balls: Partial<Record<Ball, number>> } }
  product?: { id: string; name: string; price: number; balls: Partial<Record<Ball, number>> }
  lines: string[]
}
export const events: readonly SeasonalEvent[] = calendar
export const seasons = {
  spring: { name: '봄', types: ['grass', 'bug'] },
  summer: { name: '여름', types: ['water', 'fire'] },
  autumn: { name: '가을', types: ['ground', 'ghost'] },
  winter: { name: '겨울', types: ['ice'] },
}
export const SEASON_FACTOR = 1.2

export function seasonAt(now: number): keyof typeof seasons {
  const month = new Date(now).getMonth() + 1
  if (month <= 2 || month === 12) return 'winter'
  if (month <= 5) return 'spring'
  return month <= 8 ? 'summer' : 'autumn'
}

function periodEnd(today: string, year: number, period?: Period) {
  if (!period) return null
  const start = year + '-' + period.start
  const endYear = period.start > period.end ? year + 1 : year
  const end = endYear + '-' + period.end
  return start <= today && today <= end ? end : null
}

export function activeEvent(now: number, definitions = events) {
  const date = new Date(now), year = date.getFullYear()
  const today = year + '-' + [date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  let active: { event: SeasonalEvent; daysRemaining: number } | null = null
  for (const event of definitions) {
    if (active && event.priority <= active.event.priority) continue
    const end = periodEnd(today, year, event.period ?? event.dates?.[year]) ??
      periodEnd(today, year - 1, event.period ?? event.dates?.[year - 1])
    // ISO date-only strings count local calendar days without 23/25-hour DST offsets.
    if (end) active = { event, daysRemaining: (Date.parse(end) - Date.parse(today)) / 86_400_000 }
  }
  return active
}

export function seasonState(now: number) {
  return { season: seasonAt(now), eventId: activeEvent(now)?.event.id ?? null }
}

// Used by the development preview's isolated clock and in-memory save.
export function previewDate(now: number, override: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(override)) throw new Error('미리보기 날짜는 YYYY-MM-DD 형식이에요.')
  const [year, month, day] = override.split('-').map(Number)
  const date = new Date(now)
  date.setFullYear(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) throw new Error('존재하는 날짜를 입력해 주세요.')
  return date.getTime()
}
