import trainers from '../../../data/trainers.json' with { type: 'json' }
import league from '../../../data/league.json' with { type: 'json' }
import legends from '../../../data/legends.json' with { type: 'json' }
import trainerSpecies from '../../../data/trainer-species.json' with { type: 'json' }
import { speciesIndex } from '../evolution.ts'
import { localDay } from '../shop.ts'
import { isoWeek } from '../weekly.ts'
import type { GameState, Species } from '../types.ts'
import { randomStream, seedFor } from './random.ts'
import type { Difficulty, LeagueProgress, Opponent } from './types.ts'

const difficulties = ['easy', 'normal', 'hard'] as const
export const TRAINER_OFFSET = { easy: -3, normal: 0, hard: 3 } as const
export const TRAINER_PRIZE = { easy: 30, normal: 60, hard: 100 } as const
const leagueRoster = league as Opponent[]
export const gymIds = Object.freeze(leagueRoster.filter(row => row.mode === 'gym').map(row => row.id))
export const leagueRunIds = Object.freeze(leagueRoster.filter(row => row.mode !== 'gym').map(row => row.id))
const minLevels = new Map(trainerSpecies.minLevel.flatMap(({ level, speciesIds }) => speciesIds.map(id => [id, level] as const)))
const pools = new WeakMap<Species[], Map<number, Species[]>>()

export function prizeFor(opponent: Omit<Opponent, 'party'>): number {
  if (opponent.mode === 'legend') return 300
  if (opponent.mode === 'trainer') return TRAINER_PRIZE[opponent.difficulty!]
  if (opponent.mode === 'gym') return 40 + 10 * gymIds.indexOf(opponent.id)
  return opponent.mode === 'elite' ? 140 : 200
}

function draw<T>(pool: T[], roll: () => number): T {
  return pool.splice(Math.floor(roll() * pool.length), 1)[0]
}

// Follow all eligible branches from family roots, keeping only stages a
// trainer at this level would still have. Friendship-only edges use the
// trainer's growing bond, so level-one teams don't skip straight to Espeon.
export function candidates(catalog: Species[], level: number): readonly Species[] {
  let levels = pools.get(catalog)
  if (!levels) pools.set(catalog, levels = new Map())
  const cached = levels.get(level)
  if (cached) return cached
  const { byId, familyById } = speciesIndex(catalog)
  const friendship = Math.min(255, 70 + 3 * level)
  const seen = new Set<number>(), pool: Species[] = []
  function visit(species: Species) {
    if (seen.has(species.id) || species.special || level < (minLevels.get(species.id) ?? 1)) return
    seen.add(species.id)
    const children = (species.evolvesTo ?? []).filter(rule => rule.level <= level && rule.friendship <= friendship)
      .map(rule => byId.get(rule.to)).filter((child): child is Species => !!child && !child.special && level >= (minLevels.get(child.id) ?? 1))
    if (!children.length) pool.push(species)
    else children.forEach(visit)
  }
  for (const species of catalog) if (familyById.get(species.id) === species.id) visit(species)
  levels.set(level, pool)
  return pool
}

export function generateTrainers(day: string, levels: readonly number[], catalog: Species[]): Opponent[] {
  const roll = randomStream(seedFor(day)).next
  const jobs = [...trainers.jobs], names = [...trainers.names]
  const sorted = [...levels].sort((a, b) => a - b)
  return difficulties.map(difficulty => {
    const id = 'trainer/' + day + '/' + difficulty
    const job = draw(jobs, roll), name = draw(names, roll)
    const slots = [0, 1, 2].map(i => Math.max(1, Math.min(100, (sorted[i] ?? sorted.at(-1) ?? 1) + TRAINER_OFFSET[difficulty])))
    const eligible = slots.map(level => candidates(catalog, level))
    const available = job.types.filter(type => eligible.every(pool => pool.some(row => row.types.includes(type))))
    if (!available.length) throw new RangeError('도감에 트레이너의 선호 타입이 없어요.')
    const partyRoll = randomStream(seedFor(id)).next
    const theme = draw(available, partyRoll)
    const chosen = new Set<number>()
    const party = slots.map((level, i) => {
      const pool = eligible[i].filter(row => row.types.includes(theme))
      const unique = pool.filter(row => !chosen.has(row.id))
      const speciesId = draw(unique.length ? unique : pool, partyRoll).id
      chosen.add(speciesId)
      return { speciesId, level }
    })
    return { id, mode: 'trainer', title: '오늘의 트레이너', difficulty, className: job.name, name, theme, party, lines: { ...job.lines } }
  })
}

export function leagueOpponents(clears = 0): Opponent[] {
  return leagueRoster.map(row => ({ ...row, lines: { ...row.lines },
    party: row.party.map(member => ({ ...member, level: Math.min(100, member.level + 5 * clears) })) }))
}

export function leagueProgress(game: Pick<GameState, 'league'>): LeagueProgress {
  return { badges: 0, eliteWins: 0, clears: 0, ...game.league }
}

// ISO week 1 opens pair 0. Restart at pair 0 each ISO year, including across December/January.
export function weeklyLegends(week: string) {
  const pair = (Number(week.slice(6)) - 1) % 5
  return legends.filter(row => row.pair === pair)
}

export function legendOpponents(day: string): Opponent[] {
  return weeklyLegends(isoWeek(day)).map(({ id, name, title, className, theme, lines, ace, pool }) => {
    const roll = randomStream(seedFor(day + '/' + id)).next
    const candidates = [...pool]
    const party = [ace, draw(candidates, roll), draw(candidates, roll)].map(speciesId => ({ speciesId, level: 100, friendship: 255 }))
    return { id, mode: 'legend', name, title, className, theme, lines: { ...lines }, party }
  })
}

export type Challenge = Opponent & { available: boolean; reason: string; silhouette?: boolean; defeated?: boolean }

export function lockReason(game: Pick<GameState, 'trainerDay' | 'league' | 'legend'>, opponent: Omit<Opponent, 'party'>, day: string): string {
  if (opponent.mode === 'trainer') {
    const record = game.trainerDay
    if (record && record.date > day) return '현지 날짜를 확인해 주세요.'
    const result = record?.date === day ? record.results[opponent.difficulty as Difficulty] : undefined
    return result === 'won' ? '오늘 이미 이겼어요.' : result === 'exhausted' ? '오늘의 재도전을 마쳤어요.' : ''
  }
  const progress = leagueProgress(game)
  if (opponent.mode === 'legend') {
    if (progress.clears < 1) return '리그를 클리어하면 도전할 수 있어요.'
    const week = isoWeek(day)
    if (game.legend && game.legend.week > week) return '현지 날짜를 확인해 주세요.'
    return game.legend?.week === week && game.legend.beaten.includes(opponent.id) ? '이번 주에 이미 이겼어요.' : ''
  }
  if (opponent.mode === 'gym') return gymIds.indexOf(opponent.id) <= progress.badges ? '' : '앞 체육관의 배지가 필요해요.'
  if (progress.badges < 8) return '배지 8개가 필요해요.'
  if (progress.lastClearWeek && progress.lastClearWeek >= isoWeek(day)) return '다음 주에 다시 도전할 수 있어요.'
  return opponent.id === leagueRunIds[progress.eliteWins] ? '' : '5연전의 다음 상대부터 도전해 주세요.'
}

export function listChallenges(game: GameState, catalog: Species[], now: number, uids = game.party.slice(0, 3)): Challenge[] {
  const day = localDay(now)
  const chosen = uids.filter(uid => game.party.includes(uid)).map(uid => game.box[uid])
  const partyReady = chosen.length === 3 && uids.length === 3 && new Set(uids).size === 3
  const active = game.battle?.phase === 'intro' || game.battle?.phase === 'turn'
  const partyReason = active ? '진행 중인 배틀을 먼저 마쳐 주세요.' : partyReady ? '' : '파티에서 3마리를 골라 주세요.'
  const trainers = generateTrainers(day, chosen.map(member => member.level), catalog)
  const regular = [...trainers, ...leagueOpponents(game.league?.clears)].map(row => {
    const reason = partyReason || lockReason(game, row, day)
    return { ...row, available: !reason, reason }
  })
  const silhouette = leagueProgress(game).clears < 1
  return [...regular, ...legendOpponents(day).map(row => {
    const reason = lockReason(game, row, day) || partyReason
    return { ...row, party: silhouette ? [] : row.party, silhouette, defeated: game.legend?.defeated.includes(row.id) ?? false,
      available: !reason, reason }
  })]
}
