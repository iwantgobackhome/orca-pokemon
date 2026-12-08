import art from '../../data/trainer-art.json' with { type: 'json' }
import type { Dialogue } from '../engine/battle/types.ts'

export type TrainerLook = { job: keyof typeof art.jobs, variant: 0 | 1 | 2 }
export type TrainerLines = Dialogue
export function validLook(value: unknown): value is TrainerLook {
  if (!value || typeof value !== 'object' || !('job' in value) || !('variant' in value)) return false
  return typeof value.job === 'string' && Object.hasOwn(art.jobs, value.job) && [0,1,2].includes(value.variant as number)
}
