import roster from '../../../data/legends.json' with { type: 'json' }
import { typeNames } from '../environment.ts'
import { speciesIndex } from '../evolution.ts'
import { isoWeek } from '../weekly.ts'
import { megaForm } from './mega.ts'
import { randomStream, seedFor } from './random.ts'
import { typeEffectiveness } from './rules.ts'
import { battleDex } from './stats.ts'
import type { Opponent } from './types.ts'

const rotation = roster.filter(row => row.pair !== undefined) as (typeof roster[number] & {
  pair: number; ace: number; mega: number; pool: number[]
})[]
const final = roster.find(row => row.party)!
export const finalLegendId = final.id
export const allLegendsDefeated = (ids: readonly string[]) => rotation.every(row => ids.includes(row.id))
const members = (ids: number[]) => ids.map(speciesId => ({ speciesId, level: 100, friendship: 255 }))

export function finalLegend(): Opponent {
  const { id, name, title, className, theme, lines, party } = final
  return { id, name, title, className, theme, lines: { ...lines }, mode: 'legend', party: members(party!) }
}

// ISO week 1 starts pair 0 again at each ISO year boundary.
export function weeklyLegends(week: string) {
  return rotation.filter(row => row.pair === (Number(week.slice(6)) - 1) % 5)
}

const byId = speciesIndex(battleDex).byId
const attacks = Object.keys(typeNames)
function types(id: number, mega?: number) {
  return (id === mega && megaForm(id, 'mega')?.types) || byId.get(id)!.types
}

// Rank uncovered attacks by number of weak teammates, then by combined weakness.
// Among equally severe attacks prefer a recruit who covers the most of them.
export function coveringReserves(ace: number, partner: number, mega: number, pool: number[]) {
  const threats = attacks.map(attack => {
    const factors = [ace, partner].map(id => typeEffectiveness(attack, types(id, mega)))
    const weak = factors.filter(f => f > 1).length
    return { attack, rank: weak && factors.every(f => f >= 1) ? weak * 10 + factors[0] * factors[1] : 0 }
  })
  const highest = Math.max(...threats.map(t => t.rank))
  if (!highest) return pool
  const priority = threats.filter(t => t.rank === highest)
  const scores = pool.map(id => priority.filter(t => typeEffectiveness(t.attack, types(id)) < 1).length)
  const best = Math.max(...scores)
  if (!best) throw new RangeError('전설 팀에 약점을 보완할 후보가 없어요: ' + [ace, partner].join('/'))
  return pool.filter((_, i) => scores[i] === best)
}

// These are the original signed daily draw inputs, including pre-Mega battles.
const original: Record<string, [number, number, number[]]> = {
  'legend-torvalds': [382,130,[484,646,395,245,378,490,1009]],
  'legend-hopper': [649,212,[795,794,637,145,988,994,596]],
  'legend-turing': [493,376,[150,800,151,386,376,380,786]],
  'legend-carmack': [487,94,[643,646,146,244,806,1020,1004]],
  'legend-hinton': [792,65,[1008,791,644,474,898,1006,480]],
  'legend-lovelace': [716,719,[488,648,719,785,787,1006,905]],
  'legend-zuckerberg': [384,384,[249,717,250,718,890,381,641]],
  'legend-satoshi': [491,359,[720,802,893,717,798,1003,992]],
  'legend-gates': [801,306,[894,385,809,243,807,483,642]],
  'legend-ritchie': [493,115,[486,379,483,485,383,888,798]],
}

function dailyTrio(day: string, id: string, ace: number, mega: number | undefined, pool: number[], cover: boolean, partners?: number[]) {
  const roll = randomStream(seedFor(day + '/' + id)).next
  const choices = pool.filter(id => id !== mega)
  const draw = (ids: number[]) => ids.splice(Math.floor(roll() * ids.length), 1)[0]
  const partner = mega !== undefined && ace !== mega ? mega : draw(partners ? [...partners] : choices)
  const reserves = cover && mega !== undefined ? coveringReserves(ace, partner, mega, choices.filter(id => id !== partner)) : choices
  return [ace, partner, draw(reserves)]
}

export function legendOpponents(day: string, signatures = true): Opponent[] {
  return weeklyLegends(isoWeek(day)).map(({ id, name, title, className, theme, lines, ace, pool, mega, partners }) => {
    const trio = signatures ? dailyTrio(day, id, ace, mega, pool, true, partners)
      : dailyTrio(day, id, original[id][0], undefined, original[id][2], false)
    return { id, mode: 'legend', name, title, className, theme, lines: { ...lines }, party: members(trio),
      ...(signatures && { signatureMega: mega }) }
  })
}

export function validLegendTrio(day: string, id: string, mega: number | undefined, ids: number[]) {
  const matches = (party: number[]) => ids.length === party.length && ids.every((id, i) => id === party[i])
  if (id === finalLegendId) return mega === undefined && matches(final.party!)
  const row = weeklyLegends(isoWeek(day)).find(r => r.id === id)
  if (!row) return false
  if (mega === row.mega && matches(dailyTrio(day, id, row.ace, mega, row.pool, true, row.partners))) return true
  const [ace, oldMega, pool] = original[id]
  return (mega === undefined || mega === oldMega) && matches(dailyTrio(day, id, ace, mega, pool, false))
}
