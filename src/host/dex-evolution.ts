import { eternalFlower, speciesIndex } from '../engine/evolution.ts'
import { finalConsonant } from '../engine/journal.ts'
import type { GameState, Species } from '../engine/types.ts'

type DexEvolutionNode = {
  speciesId: number
  form?: string
  seen: 'seen' | 'caught' | null
  name: string | null
  excludedForm?: string
  branches: { conditions: string[]; originalItem?: string; target: DexEvolutionNode }[]
}

export function dexEvolution(game: GameState, catalog: Species[], speciesId: number): DexEvolutionNode {
  const { byId, familyById } = speciesIndex(catalog)
  function visit(species: Species): DexEvolutionNode {
    const seen = game.dex[species.id] ?? null
    const branches: DexEvolutionNode['branches'] = []
    for (const rule of species.evolvesTo ?? []) {
      const target = byId.get(rule.to)
      if (!target) continue
      const growth = []
      if (rule.level > 1 || !rule.friendship) growth.push('Lv. ' + rule.level)
      if (rule.friendship) growth.push('친밀도 ' + rule.friendship)
      const conditions = [growth.join(' · ')]
      if (rule.trade) {
        const partner = rule.tradeWith && game.dex[rule.tradeWith] && byId.get(rule.tradeWith)?.name
        conditions.push(partner ? partner + (finalConsonant(partner) ? '과' : '와') + ' 교환' :
          rule.tradeWith ? '???와 교환' : '교환')
      }
      branches.push({ conditions, ...(rule.originalItem && { originalItem: rule.originalItem }), target: visit(target) })
    }
    return { speciesId: species.id, seen, name: seen ? species.name : null, branches,
      ...(seen && species.id === eternalFlower.speciesId && { excludedForm: eternalFlower.form }) }
  }
  return visit(byId.get(familyById.get(speciesId)!)!)
}
