import art from '../../data/trainer-art.json' with { type: 'json' }
import trainers from '../../data/trainers.json' with { type: 'json' }
import { integer, object, type Player } from './protocol'

type Job = keyof typeof art.jobs
type Lines = { greeting: string; victory: string; defeat: string }
export type Appearance = { look: { job: Job; variant: number }; lines: Lines }
const defaults = new Map(trainers.jobs.map(j => [j.id, j.lines]))
export function appearance(look: unknown, lines: unknown): Appearance {
  const valid = object(look) && typeof look.job === 'string' && Object.hasOwn(art.jobs, look.job) && integer(look.variant, 0, 2)
  const job = valid ? look.job as Job : 'frontend'
  const fallback = defaults.get(job)!
  const line = (key: keyof Lines) => {
    const value = object(lines) ? lines[key] : null
    return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= 30 ? value : fallback[key]
  }
  return { look: { job, variant: valid ? Number(look.variant) : 0 },
    lines: { greeting: line('greeting'), victory: line('victory'), defeat: line('defeat') } }
}
export function opponent(player: Player) {
  const { look, lines } = appearance(player.look, player.lines)
  return { id: player.uid, name: player.name, mode: 'friend' as const, className: art.jobs[look.job].className,
    look, lines, title: '친구 배틀', theme: '' }
}
