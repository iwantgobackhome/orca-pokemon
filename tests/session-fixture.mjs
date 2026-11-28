import { readFile } from 'node:fs/promises'
import { createGame, transition } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'

export const incidentTime = Date.parse('2026-11-28T18:11:14.452Z')

// The optional input is a read-only backup. Only its game is copied into each
// test host, which signs its own records with its own in-memory key.
export async function replayGame(catalog) {
  if (process.env.POKEMON_REPLAY_BACKUP) {
    const storage = JSON.parse(await readFile(process.env.POKEMON_REPLAY_BACKUP, 'utf8'))
    return JSON.parse(storage['pokemon.save.v1']).data.game
  }
  const game = transition(createGame(incidentTime), {type:'starter', speciesId:4}, catalog, incidentTime, () => .5)
  addPokemon(game, 7, 25, incidentTime)
  addPokemon(game, 25, 25, incidentTime)
  game.settings = { weather:{mode:'real', city:{name:'서울', lat:37.566, lon:126.9784}},
    autoCatch:{enabled:true, preferRare:true, maxThrows:5} }
  game.realWeather = { kind:'clear', at:incidentTime - 1_000 }
  return game
}

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
