import assert from 'node:assert/strict'
import { speciesIndex } from '../src/engine/evolution.ts'
import { encounterDrawOdds, partyReferenceLevel } from '../src/engine/odds.ts'

// Pick the midpoint of the requested level and source-species intervals.
export function encounterRolls(state, catalog, id, now, { level, form = 0, regional = .99, shiny = .99 } = {}) {
  const species = catalog[id - 1]
  const max = Math.min(100, Math.floor(partyReferenceLevel(state)) + 5)
  level ??= speciesIndex(catalog).wildStages.get(id).at(-1).minLevel
  assert.ok(level <= max, `fixture needs Lv. ${level} for #${id}, maximum is ${max}`)
  const weights = encounterDrawOdds(state, catalog, now, level)
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0)
  const before = catalog.slice(0, id - 1).reduce((sum, row) => sum + weights[row.id], 0)
  assert.ok(weights[id] > 0)
  return [0, ((level - .5) / max) ** (2 / 3), (before + weights[id] / 2) / total,
    ...(species.regionalForms?.length ? [regional] : []), ...(species.forms?.length ? [form] : []), shiny]
}
