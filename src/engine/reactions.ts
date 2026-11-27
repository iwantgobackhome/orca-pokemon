import lines from '../../data/buddy-lines.json' with { type: 'json' }
import { HOUR_MS, SHINY_STREAK } from './environment.ts'
import type { friendshipTier } from './friendship.ts'
import type { GameResult, TimeOfDay, Weather } from './types.ts'

type ReactionKey = keyof typeof lines
type Buddy = { name: string; types: string[]; shiny: boolean; tier: ReturnType<typeof friendshipTier>['name'] }
type Input = {
  buddy: Buddy | null
  lastResult: GameResult | null
  weather: Weather
  timeOfDay: TimeOfDay
  bigTask: boolean
  successStreak: number
  now: number
}

function eventKey(result: GameResult | null, now: number): ReactionKey | null {
  if (!result || (result.at !== undefined && (now < result.at || now - result.at >= 10 * 60_000))) return null
  switch (result.kind) {
    case 'caught': return result.shiny ? 'shinyCaught' : 'caught'
    case 'expired': return 'fled'
    case 'fled': case 'missed': case 'hatch': case 'evolved': case 'friendship': case 'pickup': case 'failure':
      return result.kind
    case 'research': case 'research.claim': case 'research.auto':
      if (result.shiny && result.ball) return 'shinyCaught'
      return result.researchBonus ? 'researchBonus' : 'research'
    default: return null
  }
}

const typeKeys: Partial<Record<string, ReactionKey>> = {
  fire: 'idle.fire', water: 'idle.water', grass: 'idle.grass', electric: 'idle.electric', ghost: 'idle.ghost', dragon: 'idle.dragon',
}

function ambientKey(input: Input, buddy: Buddy): ReactionKey {
  if (input.bigTask) return 'bigTask'
  if (input.successStreak >= SHINY_STREAK) return 'successStreak'
  if (input.weather === 'snow' || input.weather === 'rain') return input.weather
  if (input.timeOfDay === 'night') return 'night'
  if (buddy.shiny) return 'idle.shiny'
  for (const type of buddy.types) {
    if (Object.hasOwn(typeKeys, type)) return typeKeys[type]!
  }
  return 'idle'
}

export function buddyReaction(input: Input): { key: string; text: string } | null {
  const buddy = input.buddy
  if (!buddy) return null
  const key = eventKey(input.lastResult, input.now) ?? ambientKey(input, buddy)
  const choices = lines[key][buddy.tier]
  const seed = [Math.floor(input.now / HOUR_MS), buddy.name, key, input.lastResult?.message ?? ''].join('|')
  let hash = 2166136261
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  const text = choices[(hash >>> 0) % choices.length].replace('{name}', buddy.name)
  return { key, text }
}
