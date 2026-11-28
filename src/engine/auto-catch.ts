import { captureChance, ENCOUNTER_MS, encounterHasThrown, partyReferenceLevel } from './odds.ts'
import { activeEvent } from './season.ts'
import { ballInventory } from './shop.ts'
import { speciesIndex } from './evolution.ts'
import type { AutoCatchSettings, Ball, GameState, Species } from './types.ts'

export const defaultAutoCatch: Readonly<AutoCatchSettings> = { enabled: false, preferRare: true, maxThrows: 5 }

export function autoCatchIssue(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const s = value as Partial<AutoCatchSettings>
  if (typeof s.enabled !== 'boolean') return '.enabled'
  if (typeof s.preferRare !== 'boolean') return '.preferRare'
  if (typeof s.maxThrows !== 'number' || !Number.isInteger(s.maxThrows) || s.maxThrows < 1 || s.maxThrows > 5) return '.maxThrows'
  return Object.keys(s).every(k => ['enabled', 'preferRare', 'maxThrows'].includes(k)) ? null : ''
}

export function validAutoCatch(value: unknown): value is AutoCatchSettings {
  return autoCatchIssue(value) === null
}

export function throwCount(state: GameState) {
  const wild = state.encounter
  return wild ? wild.throws ?? Number(encounterHasThrown(wild, state.lastResult)) : 0
}

export function autoCatchPlan(state: GameState, catalog: Species[], now: number) {
  const settings = state.settings?.autoCatch
  const wild = state.encounter
  if (!settings?.enabled) return { status: 'off' } as const
  const attempts = wild && wild.expiresAt > now ? throwCount(state) : 0
  // Quick Balls are reserved for their opening bonus. Never include Master Balls.
  const choices: Ball[] = ['ball', 'greatBall', 'ultraBall']
  if (!attempts) choices.unshift('quickBall')
  const inventory = ballInventory(state.items)
  const stock = choices.filter(ball => inventory[ball] > 0)
  if (!stock.length) return { status: 'empty' } as const
  if (!wild || wild.expiresAt <= now) return { status: 'waiting' } as const
  if (wild.manual) return { status: 'manual' } as const
  if (attempts >= settings.maxThrows) return { status: 'limit' } as const
  const level = wild.level ?? 1, reference = partyReferenceLevel(state)
  const rare = state.dex[wild.speciesId] !== 'caught' || wild.shiny || level > reference ||
    speciesIndex(catalog).byId.get(wild.speciesId)?.special ||
    activeEvent(wild.expiresAt - ENCOUNTER_MS)?.featured.includes(wild.speciesId)
  const chance = (ball: Ball) => captureChance(wild.captureRate, ball, 1, attempts > 0, level, reference)
  const ball = settings.preferRare && rare
    ? stock.reduce((best, next) => chance(next) > chance(best) ? next : best)
    : stock[0]
  return { status: 'ready', ball } as const
}
