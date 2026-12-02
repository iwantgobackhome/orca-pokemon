import type { GameState } from '../types.ts'

export function isTraining(state: GameState, uid: string): boolean {
  return state.isekai?.runs.some(run => run.uid === uid) ?? false
}
