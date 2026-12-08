import { formOf } from '../regional.ts'
import dex from '../../../data/pokedex.json' with { type: 'json' }
import { randomStream, seedFor } from '../battle/random.ts'
import { typeEffectiveness } from '../battle/rules.ts'
import { localDay } from '../shop.ts'
import type { GameState, Pokemon, Species } from '../types.ts'
import type { IsekaiMapId, Risk } from './contract.ts'

type MapSpec = {
  id: IsekaiMapId; name: string; difficulty: 'beginner' | 'mid' | 'hard'; floors: number
  types: string[]; gimmick: 'brush' | 'pool' | 'rockfall' | 'ice' | 'lava'; segments: string[]
  entryLevel: number; baseChance: number
}
export const maps: Record<IsekaiMapId, MapSpec> = {
  forest: { id: 'forest', name: '의존성 숲', difficulty: 'beginner', floors: 6, types: ['grass','bug','normal'],
    gimmick: 'brush', segments: ['node_modules','src','lib','packages','tree','root'], entryLevel: 8, baseChance: .80 },
  coast: { id: 'coast', name: '스트림 해안', difficulty: 'beginner', floors: 6, types: ['water','flying'],
    gimmick: 'pool', segments: ['stream','buffer','pipe','channel','socket','flow'], entryLevel: 8, baseChance: .78 },
  cavern: { id: 'cavern', name: '레거시 동굴', difficulty: 'mid', floors: 10, types: ['rock','ground','steel'],
    gimmick: 'rockfall', segments: ['legacy','core','archive','v1','vendor','kernel'], entryLevel: 24, baseChance: .55 },
  snowfield: { id: 'snowfield', name: '캐시 설원', difficulty: 'mid', floors: 10, types: ['ice','ghost'],
    gimmick: 'ice', segments: ['cache','cold','store','snapshot','page','swap'], entryLevel: 24, baseChance: .55 },
  volcano: { id: 'volcano', name: '오버클럭 화산', difficulty: 'hard', floors: 15, types: ['fire','dragon'],
    gimmick: 'lava', segments: ['clock','boost','thermal','bus','circuit','core'], entryLevel: 42, baseChance: .35 },
}

export const catalog = dex as Species[]
export const speciesById = new Map(catalog.map(p => [p.id, p]))
const pools = new Map(Object.values(maps).map(map => [map.id, catalog.filter(p => p.types.some(t => map.types.includes(t)))]))

export function nextDestination(state: GameState, uid: string, now: number): IsekaiMapId {
  const member = state.box[uid]
  const last = member.footprints?.at(-1)
  if (last?.outcome === 'faint') return last.mapId
  const day = localDay(now)
  // A first trip and a retry use special pools. Hold the actual departure
  // destination on recall even after the pool or the trainee's types change.
  if (last?.outcome === 'recall' && localDay(last.startedAt) === day) return last.mapId
  const first = !state.isekai?.runs.length && !Object.values(state.box).some(p => p.footprints?.length)
  const types = formOf(speciesById.get(member.speciesId)!, member.form).types
  const choices = Object.values(maps).filter(map => !first || map.difficulty === 'beginner')
    .map(map => ({ id: map.id, weight: 1 + map.types.filter(t => types.includes(t)).length }))
  const draw = randomStream(seedFor(JSON.stringify([uid, day]))).next()
  let roll = draw * choices.reduce((sum, map) => sum + map.weight, 0)
  for (const map of choices) {
    roll -= map.weight
    if (roll < 0) return map.id
  }
  return choices.at(-1)!.id
}

export function floorPath(mapId: IsekaiMapId, seed: number, floor: number): string {
  const words = maps[mapId].segments
  const draw = randomStream(seedFor(mapId + '/' + seed + '/path')).next
  let path = '~/' + mapId
  for (let i = 1; i < floor; i++) path += '/' + words[Math.floor(draw() * words.length)]
  return path
}

export function encounterFor(mapId: IsekaiMapId, floor: number, draw: () => number, boss: boolean) {
  const pool = pools.get(mapId)!
  let species = pool[Math.floor(draw() * pool.length)]
  if (boss) {
    const rival = pool[Math.floor(draw() * pool.length)]
    if (rival.baseExp > species.baseExp) species = rival
  }
  const level = maps[mapId].entryLevel + floor - 1 + (boss ? 4 : 0)
  return { species, level }
}

export function clearChance(pokemon: Pick<Pokemon, 'level' | 'speciesId' | 'form'>, mapId: IsekaiMapId, attempt: number) {
  const map = maps[mapId], species = formOf(speciesById.get(pokemon.speciesId)!, pokemon.form)
  const offense = map.types.reduce((sum, t) => sum + Math.max(...species.types.map(a => typeEffectiveness(a, [t]))), 0) / map.types.length
  const defense = map.types.reduce((sum, t) => sum + typeEffectiveness(t, species.types), 0) / map.types.length
  const level = .035 * Math.tanh((pokemon.level - map.entryLevel) / 22)
  const matchup = .025 * Math.tanh(offense - defense)
  return Math.min(1, map.baseChance + level + matchup + .15 * attempt)
}

export function risk(pokemon: Pick<Pokemon, 'speciesId' | 'level' | 'footprints'>, mapId: IsekaiMapId, attempt?: number): Risk {
  const retries = attempt ?? pokemon.footprints?.filter(f => f.mapId === mapId && f.outcome === 'faint').length ?? 0
  const chance = clearChance(pokemon, mapId, retries)
  return chance >= .78 ? 'easy' : chance >= .54 ? 'fair' : 'risky'
}
