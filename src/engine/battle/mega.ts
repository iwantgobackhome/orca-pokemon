import data from '../../../data/megas.json' with { type: 'json' }
import type { GameState, MegaStone, Species, StatSpread } from '../types.ts'
import type { BattleState } from './types.ts'

type MegaForm = (typeof data)[number] & { stone: MegaStone; stats: StatSpread }
const forms = data as MegaForm[]
const bySpecies = new Map<number, MegaForm[]>()
for (const form of forms) {
  const existing = bySpecies.get(form.speciesId)
  if (existing) existing.push(form)
  else bySpecies.set(form.speciesId, [form])
}

export function megaForm(speciesId: number, stone: unknown) {
  return bySpecies.get(speciesId)?.find(form => form.stone === stone)
}

export function battleSpecies(base: Species, stone: unknown): Species {
  const form = stone ? megaForm(base.id, stone) : undefined
  return form ? { ...base, name: form.name, types: form.types, stats: form.stats } : base
}

export function availableMegas(battle: BattleState, box?: GameState['box'], keyStone?: GameState['keyStone']) {
  if (!keyStone || battle.auto || battle.opponent.mode === 'friend' || !['turn','intro'].includes(battle.phase) ||
      battle.ally.members.some(member => member.mega)) return []
  const active = battle.ally.members[battle.ally.active]
  const owner = active.uid ? box?.[active.uid] : undefined
  const stones = owner?.megaStones
  if (!active.hp || owner?.speciesId !== active.speciesId || !stones) return []
  return (bySpecies.get(active.speciesId) ?? []).filter(form => stones.includes(form.stone))
}
