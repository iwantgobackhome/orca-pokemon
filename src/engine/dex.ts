import type { GameState, Pokemon } from './types.ts'

export function registerForm(state: GameState, id: number, form: string | undefined, status: 'seen' | 'caught') {
  if (!form) return
  const marks = ((state.dexForms ??= {})[id] ??= {})
  if (status === 'caught' || !marks[form]) marks[form] = status
}

export function registerCaught(state: GameState, { speciesId, shiny, form }: Pick<Pokemon, 'speciesId' | 'shiny' | 'form'>) {
  state.dex[speciesId] = 'caught'
  registerForm(state, speciesId, form, 'caught')
  if (shiny) (state.shinyDex ??= {})[speciesId] = 'caught'
}
