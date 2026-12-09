import type { Ball, Encounter, GameResult, GameState, Species, Weather, TimeOfDay } from './types.ts'
import { encounterEnvironment, environmentTables, timeSlotTypes, WEATHER_TYPES } from './environment.ts'
import { typeWeights } from './tools.ts'
export { TOOL_TYPES, toolGroup, typeWeights } from './tools.ts'
import { activeEvent, calendarGuests, seasonAt } from './season.ts'
import { speciesIndex, wildStageAt, wildNodeAt } from './evolution.ts'
import { timeOfDay } from './environment.ts'
import { toolBaseline } from './tools.ts'
import type { ReceiptContext } from './receipt-types.ts'
import { formOf, regionalOdds } from './regional.ts'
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

function speciesWeight(species: Species, weights: Map<string, number>, bugBoost = false): number {
  return species.types.reduce((sum, type) => sum + (weights.get(type) ?? 1) * (bugBoost && type === 'bug' ? 3 : 1), 0) / species.types.length
}

export function encounterWeight(species: Species, weights: Map<string, number>, environmentFactor = 1, bugBoost = false) {
  // With no tools or environment bonuses, every eligible species has unit weight.
  return Math.min(4, speciesWeight(species, weights, bugBoost) * environmentFactor)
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
  if (state.starterId === null) return Object.fromEntries(catalog.map(s => [s.id, 0]))
  const { weights, order } = contextOdds(receiptContext(state, now), catalog, now, level, active)
  return Object.fromEntries(catalog.map((s,i) => [s.id, weights[order[i]]]))
}

export function receiptContext(state: GameState, now: number): ReceiptContext {
  return { recent: [...state.recentTools], baseline: { ...toolBaseline(state) }, reference: partyReferenceLevel(state),
    offset: -new Date(now).getTimezoneOffset(), weather: encounterEnvironment(state, now).weather, ambush: ambushChance(state),
    unlocked: herdUnlocked(state), coordinates: !!state.anonymous?.coordinates, big: (state.bigTaskBoostUntil ?? 0) > now,
    bug: state.bugBoostUntil > now, streak: (state.successStreak ?? 0) >= 5 }
}

type RegionalWeight = { group: number; chance: number }
type RegionalRow = { index: number; base: number; choices: Record<string, RegionalWeight[]> }
type WeightClass = { base: number; special: boolean; boost: number }
type DrawPlan = { order: Uint16Array; ordinary: Uint16Array; special: Uint16Array; classes: WeightClass[]; guests: number }
// Class 0 is excluded and class 1 is a fixed-share special guest. Other
// classes share one raw weight and one denominator. Row order is retained.
function makePlan(catalog: Species[], groupByRow: Uint16Array, featured: readonly number[], low: boolean): DrawPlan {
  const order = new Uint16Array(catalog.length), ordinary: number[] = [], special: number[] = []
  const classes: WeightClass[] = [], ids = new Map<number,number>(), spotlight = new Set(featured)
  let guests = 0
  for (let i = 0; i < catalog.length; i++) {
    const row = catalog[i], highlighted = spotlight.has(row.id)
    if (low && !row.special && paradox.has(row.id)) continue // class 0 has zero weight
    if (highlighted && row.special) { order[i] = 1; guests++; continue }
    const key = groupByRow[i]*4 + Number(!!row.special)*2 + Number(highlighted)
    let id = ids.get(key)
    if (id === undefined) {
      id = 2 + classes.length
      classes.push({ base:groupByRow[i], special:!!row.special, boost:highlighted ? 3 : 1 })
      ids.set(key,id)
    }
    order[i] = id
    if (row.special) special.push(id)
    else ordinary.push(id)
  }
  return { order, ordinary:Uint16Array.from(ordinary), special:Uint16Array.from(special), classes, guests }
}
type Traits = { typeNames: string[]; typesByGroup: number[][]; regional: RegionalRow[]
  plan: (featured: readonly number[], low:boolean) => DrawPlan; environment: ReturnType<typeof environmentTables> }
const calendarKeys = new Set(calendarGuests.map(ids => ids.join(',')))
const traitIndexes = new WeakMap<Species[], Traits>()
export function staticTraits(catalog: Species[]) {
  const cached = traitIndexes.get(catalog)
  if (cached) return cached
  const groups: Species[] = [], ids = new Map<string, number>()
  function group(row: Species) {
    const key = JSON.stringify([row.types, !!(row.legendary || row.mythical || row.sublegendary)])
    let i = ids.get(key)
    if (i === undefined) { i = groups.length; ids.set(key, i); groups.push(row) }
    return i
  }
  const groupByRow = new Uint16Array(catalog.length), regional: RegionalRow[] = []
  for (const [i,species] of catalog.entries()) {
    groupByRow[i] = group(species)
    if (!species.regionalForms?.length) continue
    const formGroups = new Map(species.regionalForms.map(f => [f.name, group(formOf(species, f.name))]))
    const choices: Record<string, RegionalWeight[]> = {}
    for (const weather of Object.keys(WEATHER_TYPES) as Weather[]) {
      for (const time of ['dawn','day','dusk','night'] as TimeOfDay[]) {
        choices[weather+'/'+time] = regionalOdds(species,weather,time).map(r => ({ group:formGroups.get(r.form.name)!, chance:r.chance }))
      }
    }
    regional.push({index:i,base:groupByRow[i],choices})
  }
  const typeNames = [...new Set(groups.flatMap(s => s.types))]
  const typesByGroup = groups.map(s => s.types.map(t => typeNames.indexOf(t)))
  regional.forEach((row,j) => { groupByRow[row.index] = groups.length+j })
  const plans = new Map<string, [DrawPlan, DrawPlan]>()
  function plan(featured: readonly number[], low: boolean) {
    const key = featured.join(',')
    let pair = plans.get(key)
    if (!pair) {
      if (!calendarKeys.has(key)) return makePlan(catalog,groupByRow,featured,low)
      pair = [makePlan(catalog,groupByRow,featured,false), makePlan(catalog,groupByRow,featured,true)]
      plans.set(key,pair)
    }
    return pair[low ? 1 : 0]
  }
  const traits = { typeNames, typesByGroup, regional, plan, environment: environmentTables(groups) }
  traitIndexes.set(catalog, traits)
  return traits
}

type DrawTable = { weights: Float64Array; order: Uint16Array; total: number }
function orderedSum(order: Uint16Array, weights: Float64Array) {
  let total = 0
  for (let i=0; i<order.length; i++) total += weights[order[i]]
  return total
}
export type OddsCache = Map<string, DrawTable>
function contextOdds(c: ReceiptContext, catalog: Species[], now: number, level: number,
    active: ReturnType<typeof activeEvent>, cache?: OddsCache): DrawTable {
  const wall = now + c.offset * 60000
  const env = {weather:c.weather, timeOfDay:timeOfDay(wall,true)}
  const slot = timeSlotTypes(wall,true), season = seasonAt(wall,true), featured = active?.featured ?? []
  const key = cache && JSON.stringify([c.recent,c.baseline,env,slot,season,active?.event.id,featured,level >= PARADOX_LEVEL,c.unlocked,c.coordinates,c.ambush,c.big,c.bug])
  if (key && cache?.has(key)) return cache.get(key)!
  const weights = typeWeights({ recentTools:c.recent,toolBaseline:c.baseline })
  const traits = staticTraits(catalog)
  const environment = traits.environment(env.weather, slot, season, c.big, active?.event)
  const typeValues = traits.typeNames.map(t => (weights.get(t) ?? 1) * (c.bug && t === 'bug' ? 3 : 1))
  const values = new Float64Array(traits.typesByGroup.length + traits.regional.length)
  for (let i = 0; i < traits.typesByGroup.length; i++) {
    const types = traits.typesByGroup[i]
    let sum = 0
    for (let j = 0; j < types.length; j++) sum += typeValues[types[j]]
    values[i] = Math.min(4, sum / types.length * environment(i))
  }
  const regionKey = env.weather+'/'+env.timeOfDay
  for (let j=0; j<traits.regional.length; j++) {
    const row = traits.regional[j], base = values[row.base]
    let adjusted = base
    for (const option of row.choices[regionKey]) adjusted += option.chance * (values[option.group] - base)
    values[traits.typesByGroup.length+j] = adjusted
  }
  const plan = traits.plan(featured,level < PARADOX_LEVEL)
  const classWeights = new Float64Array(plan.classes.length+2)
  for (let i=0; i<plan.classes.length; i++) {
    const group = plan.classes[i]
    classWeights[i+2] = group.boost * values[group.base]
  }
  // Reuse identical probabilities. Still add each row in its original order:
  // multiplying a group by its count would change floating-point boundaries.
  const ordinary = orderedSum(plan.ordinary,classWeights), special = orderedSum(plan.special,classWeights)
  const featuredSpecialCount = plan.guests
  // Event guests have their own share from the first roll and never draw from the unlocked 1% pool.
  const unlocked = c.unlocked && special > 0
  const eventShare = featuredSpecialCount ? (ordinary || unlocked ? FEATURED_SPECIAL_SHARE : 1) : 0
  const herdShare = c.coordinates && c.unlocked && !featured.length && ordinary > 0 ? ANONYMOUS.specialShare : 0.01
  const specialShare = unlocked ? (ordinary ? herdShare : 1 - eventShare) : 0
  const ordinaryShare = 1 - eventShare - specialShare
  const wildChance = ENCOUNTER_CHANCE * (1 - c.ambush)
  classWeights[1] = plan.guests ? wildChance * (eventShare / plan.guests) : 0
  for (let i=0; i<plan.classes.length; i++) {
    const raw = classWeights[i+2]
    const probability = plan.classes[i].special ? specialShare * raw / special : ordinary ? ordinaryShare * raw / ordinary : 0
    classWeights[i+2] = wildChance * probability
  }
  const result = { weights:classWeights, order:plan.order, total:orderedSum(plan.order,classWeights) }
  if (key) cache?.set(key, result)
  return result
}

function maxWildLevel(reference: number) {
  return Math.min(100, Math.floor(reference) + 5)
}

function specialLevel(species: Species, reference: number) {
  return Math.min(100, Math.max(paradox.has(species.id) ? PARADOX_LEVEL : 40, Math.ceil(reference + 10)))
}

export function minimumWildLevel(species: Species, catalog: Species[], reference: number) {
  const index = speciesIndex(catalog)
  const stageLevel = Math.min(index.stagesFor(species.id).at(-1)!.minLevel,
    ...(species.regionalForms ?? []).map(form => index.stagesFor(species.id, form.name).at(-1)!.minLevel))
  const minimum = species.special ? specialLevel(species, reference) : paradox.has(species.id) ? PARADOX_LEVEL : 1
  return Math.max(stageLevel, minimum)
}

export function drawWildPokemon(state: GameState, catalog: Species[], now: number, rng: () => number, active = activeEvent(now)) {
  return drawWildFromContext(receiptContext(state, now), catalog, now, rng, active)
}
export function drawWildFromContext(c: ReceiptContext, catalog: Species[], now: number, rng: () => number,
    active: ReturnType<typeof activeEvent>, cache?: OddsCache) {
  const reference = c.reference
  let level = 1 + Math.floor(rng() ** 1.5 * maxWildLevel(reference))
  const table = contextOdds(c, catalog, now, level, active, cache)
  const source = pickWeighted(catalog, (_,i) => table.weights[table.order[i]], table.total, rng)
  if (!source) return
  const env = { weather:c.weather,timeOfDay:timeOfDay(now+c.offset*60000,true) }
  let form: string | undefined
  if (source.regionalForms?.length) {
    let roll = rng()
    for (const option of regionalOdds(source, env.weather, env.timeOfDay)) {
      roll -= option.chance
      if (roll < 0) { form = option.form.name; break }
    }
  }
  const stages = speciesIndex(catalog).stagesFor(source.id, form)
  if (source.special) level = specialLevel(source, reference)
  // Keep the event's advertised guest and its full spotlight weight.
  if (active?.featured.includes(source.id)) level = Math.max(level, stages.at(-1)!.minLevel)
  const node = wildNodeAt(stages, level)
  return { species: node.species, level, ...(node.form && { form: node.form }) }
}

// Integrate the very same draw over level bands for the Pokédex. A species can
// receive weight from any later stage on its own branch. Level L has CDF (L/max)^(2/3).
export function eligibleEncounterOdds(state: GameState, catalog: Species[], now: number, active = activeEvent(now)): Record<number, number> {
  const odds: Record<number, number> = Object.fromEntries(catalog.map(s => [s.id, 0]))
  const reference = partyReferenceLevel(state), max = maxWildLevel(reference)
  const cdf = (level: number) => (Math.min(max, level) / max) ** (2 / 3)
  const { stagesFor } = speciesIndex(catalog)
  const env = encounterEnvironment(state, now)
  for (const [low, high] of [[1, Math.min(max, PARADOX_LEVEL - 1)], [PARADOX_LEVEL, max]]) {
    if (low > high) continue
    const table = encounterDrawOdds(state, catalog, now, low, active)
    const mass = cdf(high) - cdf(low - 1)
    for (const source of catalog) {
      if (active?.featured.includes(source.id)) {
        odds[source.id] += table[source.id] * mass
        continue
      }
      const regions = regionalOdds(source, env.weather, env.timeOfDay)
      const paths = [{ form: undefined, chance: 1 - regions.reduce((sum, r) => sum + r.chance, 0) }, ...regions]
      for (const {form, chance} of paths) {
        const stages = stagesFor(source.id, form?.name)
        if (source.special) {
          const species = wildStageAt(stages, specialLevel(source, reference))
          odds[species.id] += chance * table[source.id] * mass
          continue
        }
        for (const [i, stage] of stages.entries()) {
          const first = Math.max(low, stage.minLevel), last = Math.min(high, (stages[i + 1]?.minLevel ?? 101) - 1)
          if (first <= last) odds[stage.species.id] += chance * table[source.id] * (cdf(last) - cdf(first - 1))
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
  return pickWeighted(catalog, s => weights[s.id], catalog.reduce((sum,s)=>sum+weights[s.id],0), rng)
}
function pickWeighted(catalog: Species[], weightAt: (s:Species,i:number)=>number, total:number, rng:()=>number) {
  if (total <= 0) return undefined
  let target = rng() * total
  let last: Species | undefined
  for (let i = 0; i < catalog.length; i++) {
    const species = catalog[i], weight = weightAt(species,i)
    if (weight <= 0) continue
    last = species
    target -= weight
    if (target < 0) return species
  }
  return last // Floating-point rounding at the last boundary.
}

const eggPools = new WeakMap<Species[], Species[]>()
export function prepareEggPool(catalog: Species[]) {
  const cached = eggPools.get(catalog)
  if (cached) return cached
  const { familyById } = speciesIndex(catalog)
  const groups: Record<number, string[]> = eggGroups
  const fertile = new Set(catalog.filter(s => groups[s.id]?.some(group => group !== 'no-eggs' && group !== 'ditto'))
    .map(s => familyById.get(s.id)))
  const pool = catalog.filter(s => !s.special && s.baseStage !== false && fertile.has(s.id) && familyById.get(s.id) === s.id)
  eggPools.set(catalog,pool)
  return pool
}
export function eggPool(catalog: Species[]) { return [...prepareEggPool(catalog)] }

export function eggSpecies(state: GameState, catalog: Species[], now: number, rng: () => number) {
  return drawEggSpecies(catalog,state.recentTools,toolBaseline(state),state.bugBoostUntil > now,rng)
}
export function drawEggSpecies(catalog: Species[], recent: ReceiptContext['recent'], baseline: ReceiptContext['baseline'], bug: boolean, rng: () => number) {
  const pool = prepareEggPool(catalog)
  const weights = typeWeights({recentTools:recent,toolBaseline:baseline})
  const table = Object.fromEntries(pool.map(species => [
    species.id, speciesWeight(species, weights, bug),
  ]))
  return drawSpecies(pool, table, rng)
}
