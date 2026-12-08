import { formOf, regionNames } from '../engine/regional.ts'
import { eternalFlower, evolutionRules, speciesIndex } from '../engine/evolution.ts'
import { finalConsonant } from '../engine/journal.ts'
import type { GameState, Species } from '../engine/types.ts'

type DexEvolutionNode = {
  speciesId: number
  form?: string
  seen: 'seen' | 'caught' | null
  name: string | null
  artId?: number
  excludedForm?: string
  branches: { conditions: string[]; originalItem?: string; target: DexEvolutionNode }[]
}

type DexEvolution = DexEvolutionNode & { regionalLineages?: { label: string | null; root: DexEvolutionNode }[] }

function hasSeenRegionalForm(node: DexEvolutionNode): boolean {
  return !!node.form || node.branches.some(({target}) => hasSeenRegionalForm(target))
}

export function dexEvolution(game: GameState, catalog: Species[], speciesId: number): DexEvolution {
  const { byId, familyById, stagesFor } = speciesIndex(catalog)
  function visit(species: Species, form?: string): DexEvolutionNode {
    const seen = (form ? game.dexForms?.[species.id]?.[form] : game.dex[species.id]) ?? null
    const branches: DexEvolutionNode['branches'] = []
    for (const rule of evolutionRules(species, form)) {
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
      branches.push({ conditions, ...(rule.originalItem && { originalItem: rule.originalItem }), target: visit(target, rule.toForm) })
    }
    return { speciesId: species.id, seen, name: seen ? formOf(species, form).name : null, branches,
      ...(seen && form && { form, artId: formOf(species, form).artId }),
      ...(seen && species.id === eternalFlower.speciesId && { excludedForm: eternalFlower.form }) }
  }
  const rootId = familyById.get(speciesId)!
  const root = visit(byId.get(rootId)!)
  const regionalLineages = catalog.filter(s => familyById.get(s.id) === rootId).flatMap(s =>
    (s.regionalForms ?? []).filter(f => stagesFor(s.id, f.name).length === 1).map(f => {
      const node = visit(s, f.name)
      const breed = f.name.split(' · ')[1]
      const label = hasSeenRegionalForm(node) ? [regionNames[f.region], breed].filter(Boolean).join(' · ') : null
      return { label, root: node }
    }))
  return regionalLineages.length ? { ...root, regionalLineages } : root
}
