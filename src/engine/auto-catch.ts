import { captureChance, ENCOUNTER_MS, encounterHasThrown, partyReferenceLevel } from './odds.ts'
import { activeEvent } from './season.ts'
import { ballInventory, SHOP_PRICES } from './shop.ts'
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
  if (!settings?.enabled) return { status: 'off' } as const
  const inventory = ballInventory(state.items)
  const choices: Ball[] = ['ball', 'greatBall', 'ultraBall']
  const stock = choices.filter(ball => inventory[ball] > 0)
  const wild = state.encounter
  if (!wild || wild.expiresAt <= now) {
    return { status: stock.length || inventory.quickBall > 0 ? 'waiting' : 'empty' } as const
  }
  if (speciesIndex(catalog).byId.get(wild.speciesId)?.special) {
    return { status: wild.manual ? 'manual' : 'held' } as const
  }
  const attempts = throwCount(state)
  const level = wild.level ?? 1, reference = partyReferenceLevel(state)
  const rare = state.dex[wild.speciesId] !== 'caught' || wild.shiny || level > reference ||
    activeEvent(wild.expiresAt - ENCOUNTER_MS)?.featured.includes(wild.speciesId)
  if (rare && attempts === 0 && inventory.quickBall > 0) stock.unshift('quickBall')
  if (!stock.length) return { status: 'empty' } as const
  if (wild.manual) return { status: 'manual' } as const
  if (attempts >= settings.maxThrows) return { status: 'limit' } as const
  const chance = (ball: Ball) => captureChance(wild.captureRate, ball, 1, attempts > 0, level, reference)
  if (settings.preferRare && rare) stock.sort((a, b) => chance(b) - chance(a) || SHOP_PRICES[a] - SHOP_PRICES[b])
  return { status: 'ready', ball: stock[0] } as const
}
