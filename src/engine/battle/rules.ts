// Each attacking type lists super-effective, resisted and normally immune defenders.
const chart: Record<string, [string[], string[], string[]]> = {
  normal: [[], ['rock', 'steel'], ['ghost']],
  fighting: [['normal', 'rock', 'steel', 'ice', 'dark'], ['flying', 'poison', 'bug', 'psychic', 'fairy'], ['ghost']],
  flying: [['fighting', 'bug', 'grass'], ['rock', 'steel', 'electric'], []],
  poison: [['grass', 'fairy'], ['poison', 'ground', 'rock', 'ghost'], ['steel']],
  ground: [['poison', 'rock', 'steel', 'fire', 'electric'], ['bug', 'grass'], ['flying']],
  rock: [['flying', 'bug', 'fire', 'ice'], ['fighting', 'ground', 'steel'], []],
  bug: [['grass', 'psychic', 'dark'], ['fighting', 'flying', 'poison', 'ghost', 'steel', 'fire', 'fairy'], []],
  ghost: [['ghost', 'psychic'], ['dark'], ['normal']],
  steel: [['rock', 'ice', 'fairy'], ['steel', 'fire', 'water', 'electric'], []],
  fire: [['bug', 'steel', 'grass', 'ice'], ['rock', 'fire', 'water', 'dragon'], []],
  water: [['ground', 'rock', 'fire'], ['water', 'grass', 'dragon'], []],
  grass: [['ground', 'rock', 'water'], ['flying', 'poison', 'bug', 'steel', 'fire', 'grass', 'dragon'], []],
  electric: [['flying', 'water'], ['grass', 'electric', 'dragon'], ['ground']],
  psychic: [['fighting', 'poison'], ['steel', 'psychic'], ['dark']],
  ice: [['flying', 'ground', 'grass', 'dragon'], ['steel', 'fire', 'water', 'ice'], []],
  dragon: [['dragon'], ['steel'], ['fairy']],
  dark: [['ghost', 'psychic'], ['fighting', 'dark', 'fairy'], []],
  fairy: [['fighting', 'dragon', 'dark'], ['poison', 'steel', 'fire'], []],
}

export function typeEffectiveness(attack: string, defending: readonly string[], ultimate = false): number {
  const [strong, resisted, immune] = chart[attack]
  if (!ultimate && defending.some(type => immune.includes(type))) return 0
  const stages = defending.reduce((total, type) =>
    total + (strong.includes(type) ? 1 : resisted.includes(type) ? -1 : 0), 0)
  // 8/5 per weakness; combine stages first so a weakness and a resistance cancel exactly.
  return stages > 0 ? 8 ** stages / 5 ** stages : 0.625 ** -stages
}

export const MOVE_POWER = 50
export const ULTIMATE_MULTIPLIER = 1.7
export const RESONANCE_MULTIPLIER = 1.2
export function guardHeal(hp: number, maxHp: number): number {
  return Math.min(maxHp - hp, Math.max(1, Math.floor(maxHp / 4)))
}

export function damageFor(level: number, attack: number, defense: number, effectiveness: number,
  variance: number, critical = false, guarded = false, ultimate = false, stab = 1.5, critMultiplier = 1.5, resonant = false): number {
  if ((guarded && !ultimate) || effectiveness === 0) return 0
  const scaled = Math.floor(Math.floor(2 * level / 5 + 2) * MOVE_POWER * attack / defense)
  const base = Math.floor(scaled / 50) + 2
  const power = ultimate ? ULTIMATE_MULTIPLIER * (resonant ? RESONANCE_MULTIPLIER : 1) : 1
  const damage = Math.floor(base * stab * effectiveness * variance * (critical ? critMultiplier : 1) * power)
  return Math.max(1, guarded ? Math.floor(damage / 2) : damage)
}

export function criticalChance(friendship: number): number {
  return 0.1 + 0.1 * friendship / 255
}

export function endureChance(friendship: number): number {
  return friendship < 150 ? 0 : 0.2 * friendship / 255
}
