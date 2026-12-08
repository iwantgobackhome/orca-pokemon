import type { MegaStone, StatSpread } from '../types.ts'

export type IsekaiMapId = 'forest' | 'coast' | 'cavern' | 'snowfield' | 'volcano'
export type Risk = 'easy' | 'fair' | 'risky'
export type IsekaiInput = { turn: number; kind: 'success' | 'failure' } | { turn: number; kind: 'focus'; amount?: number }
export type IsekaiLaunch = { speciesId: number; form?: string; level: number; ivs: StatSpread; attempt: number }
export type IsekaiRun = {
  launch?: IsekaiLaunch
  uid: string
  mapId: IsekaiMapId
  seed: number
  startedAt: number
  attempt: number
  turns: number
  budget: number
  tokenRemainder?: number
  focus: number
  inputs: IsekaiInput[]
  resting: boolean
}
export type IsekaiState = {
  runs: IsekaiRun[]
  attempts: Record<string, number>
  guideSeen?: string[]
  pendingChoice?: { uid: string; options: MegaStone[] }
}
export type Moment = {
  turn: number
  floor: number
  kind: 'enter' | 'battle' | 'treasure' | 'crisis' | 'boss' | 'clear' | 'faint' | 'recall'
  speciesId?: number
  text: string
}
export type Footprint = {
  launch?: IsekaiLaunch
  mapId: IsekaiMapId
  seed: number
  startedAt: number
  endedAt: number
  outcome: 'clear' | 'faint' | 'recall'
  floor: number
  turns: number
  inputs: IsekaiInput[]
  moments: Moment[]
  stone?: MegaStone
}
export type Tile = 0 | 1 | 2 | 3 | 4
export type FloorView = { mapId: IsekaiMapId; floor: number; w: number; h: number; tiles: Tile[] }
export type Frame = {
  turn: number
  floor: number
  pos: [number, number]
  facing: 'up' | 'down' | 'left' | 'right'
  hp: number
  maxHp: number
  focus: number
  enemies: { id: string; speciesId: number; pos: [number, number]; hp: number; maxHp: number }[]
  items: { pos: [number, number]; kind: 'treasure' | 'stairs' }[]
  revealed: number[]
  moment?: Moment
}
