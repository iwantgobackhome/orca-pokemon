import type { StatSpread, ToolBaseline, ToolGroup, Weather } from './types.ts'

export type ReceiptContext = {
  recent: ToolGroup[]
  baseline: ToolBaseline
  weather: Weather
  offset: number
  reference: number
  ambush: number
  unlocked: boolean
  coordinates: boolean
  big: boolean
  bug: boolean
  streak: boolean
}
export type Source = {
  owner: string
  kind: 'wild' | 'starter' | 'firstEgg' | 'egg'
  at: number
  seed: string
  slotSeed?: string
  index: number
  context: ReceiptContext
  choice?: number
}
export type Birth = { speciesId: number; form?: string; shiny: boolean; ivs: StatSpread; level: number }
export type PendingBirth = { source: Source; birth: Birth; caughtAt: number }
export type SeedBook = {
  owner: string
  firstSlot: number
  slots: string[]
  starter: string
  firstEgg: string
  day: number
  eggs: string[]
}
export type Proof = { receipt?: string; capMask?: number }
export const issueBatchLimit = 2
export const slotMs = 180000
export const dayMs = 86400000
export const slotOf = (at: number) => Math.floor(at / slotMs)
export const dayOf = (at: number) => Math.floor(at / dayMs)
export const validSeed = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
export const validReceipt = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 2048 && /^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(v)
export const validMask = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 63
