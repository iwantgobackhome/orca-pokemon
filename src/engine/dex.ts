import type { GameState, Pokemon } from './types.ts'

export function registerCaught(state: GameState, { speciesId, shiny }: Pick<Pokemon, 'speciesId' | 'shiny'>) {
  state.dex[speciesId] = 'caught'
  if (shiny) (state.shinyDex ??= {})[speciesId] = 'caught'
}
