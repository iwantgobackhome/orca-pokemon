import { randomInt } from 'node:crypto'
import art from '../../data/trainer-art.json' with { type: 'json' }
import trainers from '../../data/trainers.json' with { type: 'json' }
import type { Dialogue } from '../engine/battle/types.ts'
import { object } from '../save/format.ts'

export type TrainerLook = { job: keyof typeof art.jobs, variant: 0 | 1 | 2 }
export type TrainerLines = Dialogue
export function validLook(look: unknown): look is TrainerLook {
  return object(look) && typeof look.job === 'string' && Object.hasOwn(art.jobs, look.job) &&
    (look.variant === 0 || look.variant === 1 || look.variant === 2)
}
export function validLines(lines: unknown): lines is TrainerLines {
  if (!object(lines)) return false
  return [lines.greeting, lines.victory, lines.defeat].every(s => typeof s === 'string' && [...s].length >= 1 && [...s].length <= 30)
}
export function defaultAppearance() {
  const job = trainers.jobs[randomInt(trainers.jobs.length)]
  const look = { job: job.id, variant: randomInt(3) }
  if (!validLook(look) || !validLines(job.lines)) throw new Error('기본 트레이너 모습과 대사를 확인할 수 없습니다.')
  return { look, lines: job.lines }
}
