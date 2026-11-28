import type { Species } from '../types.ts'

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

export function typeEffectiveness(attack: string, defending: readonly string[]): number {
  const [strong, resisted, immune] = chart[attack]
  const factor = defending.reduce((total, type) => total *
    (strong.includes(type) ? 1.1 : resisted.includes(type) ? 0.95 : immune.includes(type) ? 0.5 : 1), 1)
  return Math.max(0.4, Math.min(1.21, factor))
}

export function stageMult(species: Species): number {
  if (species.legendary || species.mythical) return 1.3
  if (species.sublegendary) return 1.25
  if (!species.evolvesTo?.length) return 1.2
  return species.baseStage === false ? 1.1 : 1
}

export function maxHp(level: number, multiplier: number): number {
  return Math.floor((30 + 2 * level) * multiplier)
}

export function levelFactor(level: number, targetLevel: number): number {
  return Math.max(0.6, Math.min(1.6, 1 + (level - targetLevel) / 100))
}

export function firstMoveChance(level: number, targetLevel: number): number {
  return Math.max(0.1, Math.min(0.9, 0.5 + (level - targetLevel) / 100))
}

export function damageFor(level: number, multiplier: number, targetLevel: number, effectiveness: number,
  variance: number, critical = false, guarded = false, ultimate = false): number {
  // Express one hit in the target level's HP units. The attacker's level
  // advantage then enters damage once, and each species keeps its own stage bonus.
  const base = 0.3 * maxHp(targetLevel, 1) * multiplier * effectiveness * levelFactor(level, targetLevel)
  return Math.max(1, Math.floor(base * variance * (critical ? 1.5 : 1) * (guarded ? 0.5 : 1) * (ultimate ? 1.7 : 1)))
}

export function criticalChance(friendship: number): number {
  return 0.1 + 0.1 * friendship / 255
}

export function endureChance(friendship: number): number {
  return friendship < 150 ? 0 : 0.2 * friendship / 255
}
