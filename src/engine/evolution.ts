import type { GameState, Pokemon, Species } from './types.ts'
import { recordJournal } from './journal.ts'
import { registerCaught } from './dex.ts'

type WildStage = { species: Species; minLevel: number }
type SpeciesIndex = {
  byId: Map<number, Species>
  familyById: Map<number, number>
  wildStages: Map<number, WildStage[]>
}

// Catalogs are immutable for a game session. Baby species can have a higher ID
// than their descendants, so derive family roots from edges, not national order.
const indexes = new WeakMap<Species[], SpeciesIndex>()

export function speciesIndex(catalog: Species[]): SpeciesIndex {
  const cached = indexes.get(catalog)
  if (cached) return cached
  const byId = new Map(catalog.map(species => [species.id, species]))
  const descendants = new Set(catalog.flatMap(species => (species.evolvesTo ?? []).map(rule => rule.to)))
  const familyById = new Map<number, number>()
  const wildStages: SpeciesIndex['wildStages'] = new Map()
  function visit(species: Species, path: WildStage[]) {
    if (familyById.has(species.id)) return
    familyById.set(species.id, path[0].species.id)
    wildStages.set(species.id, path)
    for (const rule of species.evolvesTo ?? []) {
      const child = byId.get(rule.to)
      if (!child) continue
      // The catalog encodes item, trade and other non-level methods as 20/80.
      const threshold = rule.level === 20 && rule.friendship === 80 ? 30 :
        rule.friendship > 0 ? Math.max(20, rule.level) : rule.level
      visit(child, [...path, { species: child, minLevel: Math.max(path.at(-1)!.minLevel, threshold) }])
    }
  }
  for (const species of catalog) {
    if (!descendants.has(species.id)) visit(species, [{ species, minLevel: 1 }])
  }
  const index = { byId, familyById, wildStages }
  indexes.set(catalog, index)
  return index
}

export function wildStageAt(stages: WildStage[], level: number): Species {
  for (let i = stages.length - 1; i > 0; i--) {
    if (stages[i].minLevel <= level) return stages[i].species
  }
  return stages[0].species
}

function eligible(member: Pokemon, rule: { level: number; friendship: number }) {
  return !member.encrypted && member.level >= rule.level && member.friendship >= rule.friendship
}

export function evolutionOptions(state: GameState, uid: string, catalog: Species[]): number[] {
  if (!Object.hasOwn(state.box, uid)) return []
  const member = state.box[uid]
  const { byId } = speciesIndex(catalog)
  const rules = byId.get(member.speciesId)?.evolvesTo ?? []
  return [...new Set(rules.filter(rule => byId.has(rule.to) && eligible(member, rule)).map(rule => rule.to))]
}

/** The lowest eligible national number wins a fork, including Clamperl's two trade evolutions. */
export function tradeEvolution(speciesId: number, partnerSpeciesId: number, catalog: Species[]): number | null {
  const { byId } = speciesIndex(catalog)
  let target: number | null = null
  for (const rule of byId.get(speciesId)?.evolvesTo ?? []) {
    if (rule.trade && (rule.tradeWith === undefined || rule.tradeWith === partnerSpeciesId) &&
        byId.has(rule.to) && (target === null || rule.to < target)) target = rule.to
  }
  return target
}

export function changeSpecies(state: GameState, member: Pokemon, target: Species, now: number) {
  member.speciesId = target.id
  if (!target.forms?.some(form => form.name === member.form)) delete member.form
  registerCaught(state, member)
  recordJournal(state, now, 'evolved', member)
}

export function evolve(state: GameState, uid: string, to: number, catalog: Species[], now: number) {
  const target = speciesIndex(catalog).byId.get(to)
  if (!target || !evolutionOptions(state, uid, catalog).includes(to)) {
    state.lastResult = { kind: 'invalid', message: '지금은 이 포켓몬으로 진화할 수 없어요.' }
    return
  }
  changeSpecies(state, state.box[uid], target, now)
  state.lastResult = { kind: 'evolved', message: '진화했어요! ' + target.name }
}

export function autoEvolve(state: GameState, member: Pokemon, catalog: Species[], now: number): string[] {
  const { byId } = speciesIndex(catalog)
  let species = byId.get(member.speciesId)
  const path: string[] = []
  const visited = new Set<number>()
  while (species?.evolvesTo?.length && !visited.has(species.id)) {
    visited.add(species.id)
    const rules = species.evolvesTo
    const target = byId.get(rules[0].to)
    if (!target || visited.has(target.id) || rules.some(rule => rule.to !== target.id) ||
        !rules.some(rule => eligible(member, rule))) break
    if (!path.length) path.push(species.name)
    changeSpecies(state, member, target, now)
    path.push(target.name)
    species = target
  }
  return path
}
