import { randomInt } from 'node:crypto'
import trainers from '../../data/trainers.json' with { type: 'json' }
import { validLook, validLines } from './look.ts'
export { validLook, validLines, type TrainerLook, type TrainerLines } from './look.ts'
export function defaultAppearance() {
  const job = trainers.jobs[randomInt(trainers.jobs.length)]
  const look = { job: job.id, variant: randomInt(3) }
  if (!validLook(look) || !validLines(job.lines)) throw new Error('기본 트레이너 모습과 대사를 확인할 수 없습니다.')
  return { look, lines: job.lines }
}
