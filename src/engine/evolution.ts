import { seedFor } from './battle/random.ts'
import type { GameState, Pokemon, Species } from './types.ts'
import { formOf, regionalForm } from './regional.ts'
import { recordJournal } from './journal.ts'
import { nextLevelExp, rescaleExp } from './growth.ts'
import { registerCaught } from './dex.ts'
import { isTraining } from './isekai/lock.ts'

type WildStage = { species: Species; minLevel: number; form?: string }
const stageKey = (id: number, form?: string) => id + '/' + (form ?? '')
type SpeciesIndex = {
  byId: Map<number, Species>
  familyById: Map<number, number>
  wildStages: Map<number, WildStage[]>
  stagesFor(id: number, form?: string): WildStage[]
}

// Catalogs are immutable for a game session. Baby species can have a higher ID
// than their descendants, so derive family roots from edges, not national order.
const indexes = new WeakMap<Species[], SpeciesIndex>()

export function speciesIndex(catalog: Species[]): SpeciesIndex {
  const cached = indexes.get(catalog)
  if (cached) return cached
  const byId = new Map(catalog.map(species => [species.id, species]))
  const descendants = new Set(catalog.flatMap(species => (species.evolvesTo ?? []).map(rule => stageKey(rule.to, rule.toForm))))
  const familyById = new Map<number, number>()
  const wildStages: SpeciesIndex['wildStages'] = new Map()
  const paths = new Map<string, WildStage[]>()
  const parents = new Map(catalog.flatMap(s => (s.evolvesTo ?? []).map(r => [r.to, s.id] as const)))
  function visit(species: Species, path: WildStage[], form?: string) {
    const key = stageKey(species.id, form)
    if (paths.has(key)) return
    paths.set(key, path)
    if (!form) wildStages.set(species.id, path)
    for (const rule of species.evolvesTo ?? []) {
      const child = byId.get(rule.to)
      if (!child || rule.fromForm !== form) continue
      // The catalog encodes item, trade and other non-level methods as 20/80.
      const threshold = rule.level === 20 && rule.friendship === 80 ? 30 :
        rule.friendship > 0 ? Math.max(20, rule.level) : rule.level
      visit(child, [...path, { species: child, minLevel: Math.max(path.at(-1)!.minLevel, threshold),
        ...(rule.toForm && { form: rule.toForm }) }], rule.toForm)
    }
  }
  for (const species of catalog) {
    let root = species.id
    const ancestors = new Set<number>()
    while (parents.has(root) && !ancestors.has(root)) {
      ancestors.add(root)
      root = parents.get(root)!
    }
    familyById.set(species.id, root)
    for (const form of [undefined, ...(species.regionalForms ?? []).map(f => f.name)]) {
      if (!descendants.has(stageKey(species.id, form))) visit(species, [{ species, minLevel: 1, ...(form && { form }) }], form)
    }
  }
  const index = { byId, familyById, wildStages, stagesFor: (id: number, form?: string) =>
    paths.get(stageKey(id, form)) ?? wildStages.get(id)! }
  indexes.set(catalog, index)
  return index
}

export function wildStageAt(stages: WildStage[], level: number): Species {
  return wildNodeAt(stages, level).species
}

export function wildNodeAt(stages: WildStage[], level: number): WildStage {
  for (let i = stages.length - 1; i > 0; i--) {
    if (stages[i].minLevel <= level) return stages[i]
  }
  return stages[0]
}

export const eternalFlower = { speciesId: 670, form: '영원의꽃' } as const

function eligible(member: Pokemon, rule: { level: number; friendship: number }) {
  return !member.encrypted && !(member.speciesId === eternalFlower.speciesId && member.form === eternalFlower.form) &&
    member.level >= rule.level && member.friendship >= rule.friendship
}

export function evolutionRules(species: Species, form?: string) {
  const before = regionalForm(species, form)?.name
  return (species.evolvesTo ?? []).filter(rule => rule.fromForm === before)
}

/** Reachability from the last verified permanent form, including branch and regional edges. */
export function descendsFrom(catalog: Species[], from: [number,string|null], to: Pick<Pokemon,'speciesId'|'form'>) {
  const index = speciesIndex(catalog).byId, seen = new Set<string>()
  function visit(id: number, form?: string): boolean {
    if (id === to.speciesId && form === to.form) return true
    const species = index.get(id), key = stageKey(id, form)
    if (!species || seen.has(key) || id === eternalFlower.speciesId && form === eternalFlower.form) return false
    seen.add(key)
    return evolutionRules(species, form).some(rule => {
      const target = index.get(rule.to)
      return !!target && visit(rule.to, rule.toForm ?? (target.forms?.some(f => f.name === form) ? form : undefined))
    })
  }
  return visit(from[0], from[1] ?? undefined)
}

export function evolutionChoices(state: GameState, uid: string, catalog: Species[]) {
  if (!Object.hasOwn(state.box, uid) || isTraining(state, uid)) return []
  const member = state.box[uid]
  const { byId } = speciesIndex(catalog)
  const source = byId.get(member.speciesId)
  return source ? evolutionRules(source, member.form).filter(rule => byId.has(rule.to) && eligible(member, rule)) : []
}

export function evolutionOptions(state: GameState, uid: string, catalog: Species[]): number[] {
  return [...new Set(evolutionChoices(state, uid, catalog).map(rule => rule.to))]
}

export function tradeEvolutionTargets(speciesId: number, partnerSpeciesId: number, catalog: Species[], form?: string): number[] {
  const { byId } = speciesIndex(catalog)
  const species = byId.get(speciesId)
  const rules = species ? evolutionRules(species, form) : []
  return [...new Set(rules.filter(rule => rule.trade && (rule.tradeWith === undefined || rule.tradeWith === partnerSpeciesId) &&
    byId.has(rule.to)).map(rule => rule.to))].sort((a, b) => a - b)
}

export function chooseTradeEvolution(targets: number[], tradeId?: string | null): number | null {
  if (targets.length <= 1) return targets[0] ?? null
  return tradeId ? targets[seedFor(tradeId) % targets.length] : null
}

export function tradeEvolution(speciesId: number, partnerSpeciesId: number, catalog: Species[], tradeId?: string, form?: string): number | null {
  return chooseTradeEvolution(tradeEvolutionTargets(speciesId, partnerSpeciesId, catalog, form), tradeId)
}

export function changeSpecies(state: GameState, member: Pokemon, target: Species, now: number, toForm?: string) {
  // Dipplin and its adjacent stages have different growth rates in the catalog.
  member.exp = rescaleExp(member.exp, nextLevelExp(member.level, member.speciesId), nextLevelExp(member.level, target.id))
  member.speciesId = target.id
  if (toForm) member.form = toForm
  else if (!target.forms?.some(form => form.name === member.form)) delete member.form
  registerCaught(state, member)
  recordJournal(state, now, 'evolved', member)
}

export function evolve(state: GameState, uid: string, to: number, catalog: Species[], now: number, toForm?: string) {
  const target = speciesIndex(catalog).byId.get(to)
  if (!target || !evolutionChoices(state, uid, catalog).some(r => r.to === to && r.toForm === toForm)) {
    state.lastResult = { kind: 'invalid', message: '지금은 이 포켓몬으로 진화할 수 없어요.' }
    return
  }
  changeSpecies(state, state.box[uid], target, now, toForm)
  state.lastResult = { kind: 'evolved', message: '진화했어요! ' + formOf(target, toForm).name }
}

export function autoEvolve(state: GameState, member: Pokemon, catalog: Species[], now: number,
    onStage?: (target: Species) => void): string[] {
  if (isTraining(state, member.uid)) return []
  const { byId } = speciesIndex(catalog)
  let species = byId.get(member.speciesId)
  const path: string[] = []
  const visited = new Set<number>()
  while (species?.evolvesTo?.length && !visited.has(species.id)) {
    visited.add(species.id)
    const rules = evolutionRules(species, member.form)
    if (!rules.length) break
    const target = byId.get(rules[0].to)
    if (!target || visited.has(target.id) || rules.some(rule => rule.to !== target.id || rule.toForm !== rules[0].toForm) ||
        !rules.some(rule => eligible(member, rule))) break
    if (!path.length) path.push(formOf(species, member.form).name)
    changeSpecies(state, member, target, now, rules[0].toForm)
    const effective = formOf(target, member.form)
    onStage?.(target)
    path.push(effective.name)
    species = target
  }
  return path
}
