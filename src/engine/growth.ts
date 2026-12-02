import dex from '../../data/pokedex.json' with { type: 'json' }
import type { GameState, GrowthRate } from './types.ts'

export const MAX_LEVEL = 100

export function totalExp(level: number, rate: GrowthRate): number {
  if (level === 1) return 0
  const cube = level ** 3
  switch (rate) {
    case 'slow': return Math.floor(5 * cube / 4)
    case 'medium-fast': return cube
    case 'fast': return Math.floor(4 * cube / 5)
    case 'medium-slow': return Math.floor(6 * cube / 5) - 15 * level ** 2 + 100 * level - 140
    case 'erratic':
      if (level <= 50) return Math.floor(cube * (100 - level) / 50)
      if (level <= 68) return Math.floor(cube * (150 - level) / 100)
      if (level <= 98) return Math.floor(cube * Math.floor((1911 - 10 * level) / 3) / 500)
      return Math.floor(cube * (160 - level) / 100)
    case 'fluctuating':
      if (level <= 15) return Math.floor(cube * (24 + Math.floor((level + 1) / 3)) / 50)
      if (level <= 36) return Math.floor(cube * (14 + level) / 50)
      return Math.floor(cube * (32 + Math.floor(level / 2)) / 50)
  }
}

export function nextLevelExp(level: number, speciesId: number): number {
  if (level === MAX_LEVEL) return 0
  const rate = dex[speciesId - 1].growthRate as GrowthRate
  return totalExp(level + 1, rate) - totalExp(level, rate)
}

export function legacyNextLevelExp(level: number): number {
  return Math.floor(10 * level ** 1.6)
}

// Trade snapshots use the original relay scale, including pending offers from older clients.
export function rescaleExp(exp: number, from: number, to: number): number {
  if (!from || !to) return 0
  return Math.min(to - 1, Math.round(exp * to / from))
}

export function migrateExp(game: GameState): GameState {
  if (game.expVersion === 2) return game
  const box = Object.fromEntries(Object.entries(game.box).map(([uid, member]) => {
    const exp = rescaleExp(member.exp, legacyNextLevelExp(member.level), nextLevelExp(member.level, member.speciesId))
    return [uid, { ...member, exp }]
  }))
  return { ...game, expVersion: 2, box }
}
