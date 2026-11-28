import type { BattlePhase, BattleState } from '../../src/engine/battle/types.ts'

export function trainerSnapshot(opponent: BattleState['opponent'], phase: BattlePhase): {
  id: string; variant?: number; pose: 'idle' | 'lose'; challengeLine: string; resultLine: string
} | null
