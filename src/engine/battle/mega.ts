import { formOf, regionalForm } from '../regional.ts'
import data from '../../../data/megas.json' with { type: 'json' }
import type { GameState, MegaStone, Species, StatSpread } from '../types.ts'
import { speciesIndex } from '../evolution.ts'
import { attackCategory, statsFor } from '../stats.ts'
import { battleDex } from './stats.ts'
import type { BattleState, Battler, Side } from './types.ts'

type MegaForm = (typeof data)[number] & { stone: MegaStone; stats: StatSpread }
const forms = data as MegaForm[]
const bySpecies = new Map<number, MegaForm[]>()
for (const form of forms) {
  const existing = bySpecies.get(form.speciesId)
  if (existing) existing.push(form)
  else bySpecies.set(form.speciesId, [form])
}

export function megaForm(speciesId: number, stone: unknown, individual?: unknown) {
  const variants = bySpecies.get(speciesId)
  if (!variants || regionalForm(battleDex[speciesId - 1], individual)) return undefined
  // Legacy individuals have the first catalog appearance. An unmarked Floette is an ordinary flower.
  const appearance = individual ?? (speciesId === 670 ? undefined : variants[0].form)
  return variants.find(form => form.stone === stone && (!form.form || form.form === appearance))
}

export function battleSpecies(base: Species, stone: unknown, individual?: unknown): Species {
  const form = stone ? megaForm(base.id, stone, individual) : undefined
  return form ? { ...base, name: form.name, types: form.types, stats: form.stats } : individual ? formOf(base, individual) : base
}

// Combat and AI previews preserve the same HP fraction and legacy HP offset.
export function megaStats(fighter: Pick<Battler,'level'|'ivs'|'stats'|'hp'|'maxHp'>, species: Species) {
  const stats = statsFor(species, fighter.level, fighter.ivs!)
  const maxHp = fighter.maxHp + stats[0] - fighter.stats![0]
  const hp = fighter.hp && Math.max(1, Math.round(fighter.hp * maxHp / fighter.maxHp))
  return {stats, maxHp, hp, types:[...species.types], category:attackCategory(species)}
}

export function availableMegas(battle: BattleState, box?: GameState['box'], keyStone?: GameState['keyStone'], side: Side = 'ally') {
  const team = battle[side]
  if (battle.auto || !['turn','intro'].includes(battle.phase) || team.members.some(member => member.mega)) return []
  const active = team.members[team.active]
  const owner = active.uid ? box?.[active.uid] : undefined
  const stones = battle.opponent.mode === 'friend' ? team.friendMega?.keyStone && team.friendMega.stones[team.active] :
    keyStone && owner?.speciesId === active.speciesId && owner.form === active.form && owner.megaStones
  if (!active.hp || !stones) return []
  return (bySpecies.get(active.speciesId) ?? []).filter(form =>
    stones.includes(form.stone) && megaForm(active.speciesId, form.stone, active.form) === form)
}

export const megaById = new Map(forms.map(form => [form.pokemonId, form]))

// A pre-evolution can carry stones onto a sibling branch (e.g. Scyther to Kleavor).
const familyById = speciesIndex(battleDex).familyById
const familyStones = new Map<number, Set<MegaStone>>()
for (const form of forms) {
  const family = familyById.get(form.speciesId)!
  const stones = familyStones.get(family) ?? new Set<MegaStone>()
  stones.add(form.stone)
  familyStones.set(family, stones)
}

export function validBoundStones(id: number, value: unknown, appearance?: unknown): value is MegaStone[] {
  if (!Array.isArray(value) || value.length > 2 || new Set(value).size !== value.length) return false
  const family = familyById.get(id)
  if (family === undefined) return false
  if (family === 669 && value.length && !megaForm(id, 'mega', appearance)) return false
  return [...value].every(stone => familyStones.get(family)?.has(stone))
}

export function megaArtId(id: number, stone: unknown, appearance?: string) {
  const number = megaForm(id, stone, appearance)?.pokemonId
  return number && number >= 10278 ? number : undefined
}
