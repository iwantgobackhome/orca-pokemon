import type { Ball, Encounter, GameResult, GameState, Species } from './types.ts'
import { encounterEnvironment, environmentMultiplier } from './environment.ts'
import { activeEvent, seasonAt } from './season.ts'
import { speciesIndex, wildStageAt } from './evolution.ts'
import eggGroups from '../../data/egg-groups.json' with { type: 'json' }
import { ANONYMOUS, ambushChance } from './battle/anonymous.ts'

export const ENCOUNTER_CHANCE = 0.04
const FEATURED_SPECIAL_SHARE = 0.02
export const FEATURED_CAPTURE_RATE = 45
export const SHINY_ODDS = 1 / 512
// A failed throw can end the encounter. Special-herd species are rare enough that losing one hurts more.
export const FLEE_CHANCE = 0.3
export const SPECIAL_FLEE_CHANCE = 0.1
export const fleeChance = (species: Pick<Species, 'special'> | undefined) => species?.special ? SPECIAL_FLEE_CHANCE : FLEE_CHANCE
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

export function partyReferenceLevel(state: Pick<GameState, 'party' | 'box'>) {
  const levels = state.party.map(uid => state.box[uid].level).sort((a, b) => b - a).slice(0, 3)
  return levels.length ? levels.reduce((sum, level) => sum + level, 0) / levels.length : 1
}

export function captureChance(rate: number, ball: Ball, timing: number, hasThrown = false, level = 1, reference = level): number {
  if (ball === 'masterBall') return 1
  const bonus = Number.isFinite(timing) ? Math.min(1.5, Math.max(1, timing)) : 1
  const multiplier = ball === 'quickBall' && hasThrown ? 1 : ballMultipliers[ball]
  const levelMod = Math.max(0.4, Math.min(1, 1 - 0.007 * (level - 5)))
  const gapMod = level >= reference + 10 ? 0.85 : 1
  return Math.min(0.95, (0.05 + 0.003 * rate) * multiplier * bonus) * levelMod * gapMod
}

// Before a form is revealed, each listed form has the same selection probability.
export function speciesCaptureChance(species: Pick<Species, 'captureRate' | 'forms'>, ball: Ball, timing = 1, hasThrown = false, level = 1, reference = level): number {
  const chance = (rate: number) => captureChance(rate, ball, timing, hasThrown, level, reference)
  if (!species.forms?.length) return chance(species.captureRate)
  const total = species.forms.reduce((sum, form) => sum + chance(form.captureRate), 0)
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

const PARADOX_LEVEL = 50
const herdUnlocked = (state: GameState) => state.counters.tools + (state.gauge?.rolls ?? 0) + 1 >= 500
export function coordinatesApply(state: GameState, catalog: Species[], active: ReturnType<typeof activeEvent>) {
  return !!state.anonymous?.coordinates && herdUnlocked(state) && !active?.featured.length &&
    catalog.some(row => row.special) && catalog.some(row => !row.special)
}
const paradox = new Set([984,985,986,987,988,989,990,991,992,993,994,995,1005,1006,1007,1008,1009,1010,1020,1021,1022,1023])

// At low levels, drawing directly from the eligible ordinary species is equivalent
// to rerolling a Paradox pick, without consuming the special or event shares.
export function encounterDrawOdds(state: GameState, catalog: Species[], now: number, level: number, active = activeEvent(now)): Record<number, number> {
  const table: Record<number, number> = {}
  const weights = typeWeights(state)
  const env = encounterEnvironment(state, now)
  const season = seasonAt(now), featured = active?.featured ?? []
  const bigTask = (state.bigTaskBoostUntil ?? 0) > now
  let ordinary = 0
  let special = 0
  let featuredSpecialCount = 0
  for (const species of catalog) {
    if (!species.special && paradox.has(species.id) && level < PARADOX_LEVEL) {
      table[species.id] = 0
      continue
    }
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
  // Event guests have their own share from the first roll and never draw from the unlocked 1% pool.
  const unlocked = herdUnlocked(state) && special > 0
  const eventShare = featuredSpecialCount ? (ordinary || unlocked ? FEATURED_SPECIAL_SHARE : 1) : 0
  const herdShare = coordinatesApply(state, catalog, active) ? ANONYMOUS.specialShare : 0.01
  const specialShare = unlocked ? (ordinary ? herdShare : 1 - eventShare) : 0
  const ordinaryShare = 1 - eventShare - specialShare
  const wildChance = ENCOUNTER_CHANCE * (1 - ambushChance(state))
  for (const species of catalog) {
    let probability: number
    if (species.special && featured.includes(species.id)) probability = eventShare / featuredSpecialCount
    else if (species.special) probability = specialShare * table[species.id] / special
    else probability = ordinary ? ordinaryShare * table[species.id] / ordinary : 0
    table[species.id] = state.starterId === null ? 0 : wildChance * probability
  }
  return table
}

function maxWildLevel(reference: number) {
  return Math.min(100, Math.floor(reference) + 5)
}

function specialLevel(species: Species, reference: number) {
  return Math.min(100, Math.max(paradox.has(species.id) ? PARADOX_LEVEL : 40, Math.ceil(reference + 10)))
}

export function minimumWildLevel(species: Species, catalog: Species[], reference: number) {
  const stageLevel = speciesIndex(catalog).wildStages.get(species.id)!.at(-1)!.minLevel
  const minimum = species.special ? specialLevel(species, reference) : paradox.has(species.id) ? PARADOX_LEVEL : 1
  return Math.max(stageLevel, minimum)
}

export function drawWildPokemon(state: GameState, catalog: Species[], now: number, rng: () => number, active = activeEvent(now)) {
  const reference = partyReferenceLevel(state)
  let level = 1 + Math.floor(rng() ** 1.5 * maxWildLevel(reference))
  const source = drawSpecies(catalog, encounterDrawOdds(state, catalog, now, level, active), rng)
  if (!source) return
  const stages = speciesIndex(catalog).wildStages.get(source.id)!
  if (source.special) level = specialLevel(source, reference)
  // Keep the event's advertised guest and its full spotlight weight.
  if (active?.featured.includes(source.id)) level = Math.max(level, stages.at(-1)!.minLevel)
  const species = wildStageAt(stages, level)
  return { species, level }
}

// Integrate the very same draw over level bands for the Pokédex. A species can
// receive weight from any later stage on its own branch. Level L has CDF (L/max)^(2/3).
export function eligibleEncounterOdds(state: GameState, catalog: Species[], now: number, active = activeEvent(now)): Record<number, number> {
  const odds: Record<number, number> = Object.fromEntries(catalog.map(s => [s.id, 0]))
  const reference = partyReferenceLevel(state), max = maxWildLevel(reference)
  const cdf = (level: number) => (Math.min(max, level) / max) ** (2 / 3)
  const { wildStages } = speciesIndex(catalog)
  for (const [low, high] of [[1, Math.min(max, PARADOX_LEVEL - 1)], [PARADOX_LEVEL, max]]) {
    if (low > high) continue
    const table = encounterDrawOdds(state, catalog, now, low, active)
    const mass = cdf(high) - cdf(low - 1)
    for (const source of catalog) {
      const stages = wildStages.get(source.id)!
      if (active?.featured.includes(source.id)) {
        odds[source.id] += table[source.id] * mass
      } else if (source.special) {
        const species = wildStageAt(stages, specialLevel(source, reference))
        odds[species.id] += table[source.id] * mass
      } else {
        for (const [i, stage] of stages.entries()) {
          const first = Math.max(low, stage.minLevel), last = Math.min(high, (stages[i + 1]?.minLevel ?? 101) - 1)
          if (first <= last) odds[stage.species.id] += table[source.id] * (cdf(last) - cdf(first - 1))
        }
      }
    }
  }
  return odds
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

export function eggPool(catalog: Species[]) {
  const { familyById } = speciesIndex(catalog)
  const groups: Record<number, string[]> = eggGroups
  const fertile = new Set(catalog.filter(s => groups[s.id]?.some(group => group !== 'no-eggs' && group !== 'ditto'))
    .map(s => familyById.get(s.id)))
  return catalog.filter(s => !s.special && s.baseStage !== false && fertile.has(s.id) && familyById.get(s.id) === s.id)
}

export function eggSpecies(state: GameState, catalog: Species[], now: number, rng: () => number) {
  const pool = eggPool(catalog)
  const weights = typeWeights(state)
  const table = Object.fromEntries(pool.map(species => [
    species.id, speciesWeight(species, weights, state.bugBoostUntil > now),
  ]))
  return drawSpecies(pool, table, rng)
}
