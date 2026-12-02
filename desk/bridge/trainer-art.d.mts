import type { BattlePhase, Opponent } from '../../src/engine/battle/types.ts'
import type { Trainer } from '../../src/multiplayer/protocol.ts'

export function trainerSnapshot(opponent: Pick<Opponent, 'id' | 'mode' | 'name' | 'className' | 'lines' | 'tier'> & Partial<Pick<Trainer, 'look'>>, phase: BattlePhase | 'draw'): {
  id: string; variant?: number; pose: 'idle' | 'lose'; challengeLine: string; resultLine: string
} | null
