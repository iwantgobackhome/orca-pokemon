import type { Ball, Encounter, GameResult, GameState, Species } from './types.ts'
import { encounterEnvironment, environmentMultiplier } from './environment.ts'
import { activeEvent, seasonAt } from './season.ts'

export const ENCOUNTER_CHANCE = 0.04
const FEATURED_SPECIAL_SHARE = 0.02
export const FEATURED_CAPTURE_RATE = 45
export const SHINY_ODDS = 1 / 512
export const COOLDOWN_MS = 180_000
export const ENCOUNTER_MS = 600_000
// Agents without tool hooks (Orca's chat UI) earn encounter rolls from tokens instead.
// One roll per this many tokens roughly matches one Claude Code tool call.
export const TOKENS_PER_ROLL = 100_000
export const MAX_TOKEN_ROLLS = 10
export const TOOL_TYPES = {
  shell: ['fire', 'electric', 'fighting'],
  write: ['steel', 'ground', 'rock'],
  read: ['grass', 'psychic', 'bug'],
  web: ['water', 'flying', 'ice'],
  agent: ['ghost', 'dark', 'dragon'],
  other: [],
}

export function toolGroup(name: string): keyof typeof TOOL_TYPES {
  const normalized = name.toLowerCase()
  const segments = normalized.split(/__|[./:]/)
  const tool = segments.at(-1) ?? ''
  if (segments.includes('web') || /^(websearch|webfetch|web_search|web_fetch|web_run|fetch|browse)$/.test(tool)) return 'web'
  if (/^(bash|shell|powershell|exec|exec_command|run_command|terminal)$/.test(tool)) return 'shell'
  if (/^(edit|write|write_file|edit_file|replace|apply_patch|notebookedit|multiedit)$/.test(tool)) return 'write'
  if (/^(read|read_file|grep|glob|find|list_files|list_directory|search_files)$/.test(tool)) return 'read'
  if (/^(task|agent|spawn_agent|wait_agent|send_message|followup_task)$/.test(tool)) return 'agent'
  return 'other'
}

const ballMultipliers: Record<Exclude<Ball, 'masterBall'>, number> = { ball: 1, greatBall: 1.5, ultraBall: 2, quickBall: 3 }

export function validThrowTiming(value: unknown): value is number {
  return typeof value === 'number' && value >= 1 && value <= 1.5
}

export function encounterHasThrown(wild: Encounter, lastResult: GameResult | null): boolean {
  // In older saves 'encounter' proves the encounter is fresh. A miss, or a later
  // result that obscures the throw history, uses retry odds.
  return wild.hasThrown ?? (lastResult?.kind !== 'encounter')
}

export function captureChance(rate: number, ball: Ball, timing: number, hasThrown = false): number {
  if (ball === 'masterBall') return 1
  const bonus = Number.isFinite(timing) ? Math.min(1.5, Math.max(1, timing)) : 1
  const multiplier = ball === 'quickBall' && hasThrown ? 1 : ballMultipliers[ball]
  return Math.min(0.95, (0.05 + 0.003 * rate) * multiplier * bonus)
}

// Before a form is revealed, each listed form has the same selection probability.
export function speciesCaptureChance(species: Pick<Species, 'captureRate' | 'forms'>, ball: Ball, timing = 1, hasThrown = false): number {
  if (!species.forms?.length) return captureChance(species.captureRate, ball, timing, hasThrown)
  const total = species.forms.reduce((sum, form) => sum + captureChance(form.captureRate, ball, timing, hasThrown), 0)
  return total / species.forms.length
}

export function pickForm(species: Species, rng: () => number) {
  if (species.forms?.length) return species.forms[Math.floor(rng() * species.forms.length)]
  return undefined
}

export function typeWeights(state: Pick<GameState, 'recentTools'>) {
  const weights = new Map<string, number>()
  for (const group of state.recentTools) {
    for (const type of TOOL_TYPES[group as keyof typeof TOOL_TYPES]) {
      weights.set(type, (weights.get(type) ?? 1) + 1)
    }
  }
  return weights
}

function speciesWeight(species: Species, weights: Map<string, number>, bugBoost = false): number {
  return species.types.reduce((sum, type) => sum + (weights.get(type) ?? 1) * (bugBoost && type === 'bug' ? 3 : 1), 0) / species.types.length
}

// Unconditional per tool call. A call uses the PRECEDING 20 names and only then
// records its own group. This makes the displayed odds exact for any next name.
export function eligibleEncounterOdds(state: GameState, catalog: Species[], now: number, active = activeEvent(now)): Record<number, number> {
  const table: Record<number, number> = {}
  const weights = typeWeights(state)
  const env = encounterEnvironment(state, now)
  const season = seasonAt(now), featured = active?.featured ?? []
  const bigTask = (state.bigTaskBoostUntil ?? 0) > now
  let ordinary = 0
  let special = 0
  let featuredSpecialCount = 0
  for (const species of catalog) {
    const isFeatured = featured.includes(species.id)
    if (isFeatured && species.special) {
      featuredSpecialCount++
      continue
    }
    const base = speciesWeight(species, weights)
    const adjusted = state.bugBoostUntil > now ? speciesWeight(species, weights, true) : base
    const capped = Math.min(4 * base, adjusted * environmentMultiplier(species, env.weather, env.timeOfDay, bigTask, season, active?.event))
    // Apply the spotlight after the environment cap so featured species always get the full 3×.
    const weight = isFeatured ? 3 * capped : capped
    table[species.id] = weight
    if (species.special) special += weight
    else ordinary += weight
  }
  const chances = state.counters.tools + (state.gauge?.rolls ?? 0)
  // Event guests have their own share from the first roll and never draw from the unlocked 1% pool.
  const unlocked = chances + 1 >= 500 && special > 0
  const eventShare = featuredSpecialCount ? (ordinary || unlocked ? FEATURED_SPECIAL_SHARE : 1) : 0
  const specialShare = unlocked ? (ordinary ? 0.01 : 1 - eventShare) : 0
  const ordinaryShare = 1 - eventShare - specialShare
  for (const species of catalog) {
    let probability: number
    if (species.special && featured.includes(species.id)) probability = eventShare / featuredSpecialCount
    else if (species.special) probability = specialShare * table[species.id] / special
    else probability = ordinaryShare * table[species.id] / ordinary
    table[species.id] = state.starterId === null ? 0 : ENCOUNTER_CHANCE * probability
  }
  return table
}

export function canEncounter(state: GameState, now: number) {
  return state.starterId !== null && now >= state.cooldownUntil && (!state.encounter || now >= state.encounter.expiresAt)
}

export function encounterOdds(state: GameState, catalog: Species[], now: number): Record<number, number> {
  if (canEncounter(state, now)) return eligibleEncounterOdds(state, catalog, now)
  return Object.fromEntries(catalog.map(species => [species.id, 0]))
}

// Input units can be probabilities or arbitrary positive weights.
export function drawSpecies(catalog: Species[], weights: Record<number, number>, rng: () => number): Species | undefined {
  const total = catalog.reduce((sum, s) => sum + weights[s.id], 0)
  if (total <= 0) return undefined
  let target = rng() * total
  let last: Species | undefined
  for (const species of catalog) {
    const weight = weights[species.id]
    if (weight <= 0) continue
    last = species
    target -= weight
    if (target < 0) return species
  }
  return last // Floating-point rounding at the last boundary.
}

export function eggSpecies(state: GameState, catalog: Species[], now: number, rng: () => number) {
  const pool = catalog.filter(species => !species.special && species.baseStage !== false)
  const weights = typeWeights(state)
  const table = Object.fromEntries(pool.map(species => [
    species.id, speciesWeight(species, weights, state.bugBoostUntil > now) * (species.captureRate <= 45 ? 2 : 1),
  ]))
  return drawSpecies(pool, table, rng)
}
