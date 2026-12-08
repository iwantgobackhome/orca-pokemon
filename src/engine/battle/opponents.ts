import trainers from '../../../data/trainers.json' with { type: 'json' }
import anonymous from '../../../data/anonymous.json' with { type: 'json' }
import { AMBUSH_TIERS, ANONYMOUS, anonymousOpponent, encryptedMembers } from './anonymous.ts'
import { opponentIvs, allyIvs } from './stats.ts'
import league from '../../../data/league.json' with { type: 'json' }
import { allLegendsDefeated, finalLegend, finalLegendId, legendOpponents } from './legends.ts'
export { legendOpponents, weeklyLegends } from './legends.ts'
import trainerSpecies from '../../../data/trainer-species.json' with { type: 'json' }
import { speciesIndex } from '../evolution.ts'
import { isTraining } from '../isekai/lock.ts'
import { localDay } from '../shop.ts'
import { isoWeek } from '../weekly.ts'
import type { GameState, Species } from '../types.ts'
import { randomStream, seedFor } from './random.ts'
import type { Ambush, Difficulty, LeagueProgress, Opponent } from './types.ts'

const difficulties = ['easy', 'normal', 'hard'] as const
export const TRAINER_OFFSET = { easy: -3, normal: 0, hard: 2 } as const
export const TRAINER_PRIZE = { easy: 50, normal: 100, hard: 160 } as const
export const HALL_PRIZE = 120
const TRAINER_LOSS_CAP = { easy: 30, normal: 60, hard: 100 } as const
const leagueRoster = league as Opponent[]
export const gymIds = Object.freeze(leagueRoster.filter(row => row.mode === 'gym').map(row => row.id))
export const leagueRunIds = Object.freeze(leagueRoster.filter(row => row.mode !== 'gym').map(row => row.id))
const minLevels = new Map(trainerSpecies.minLevel.flatMap(({ level, speciesIds }) => speciesIds.map(id => [id, level] as const)))
const pools = new WeakMap<Species[], Map<number, Species[]>>()

export function prizeFor(opponent: Omit<Opponent, 'party'>): number {
  if (opponent.mode === 'hall') return HALL_PRIZE
  if (opponent.mode === 'friend') return 0
  if (opponent.mode === 'anonymous') return AMBUSH_TIERS[opponent.tier ?? 'high'].prize
  if (opponent.mode === 'legend') return opponent.id === finalLegendId ? 1000 : 300
  if (opponent.mode === 'trainer') return TRAINER_PRIZE[opponent.difficulty!]
  if (opponent.mode === 'gym') return 80 + 20 * gymIds.indexOf(opponent.id)
  return opponent.mode === 'elite' ? 200 : 300
}

export function lossCapFor(opponent: Omit<Opponent, 'party'>) {
  if (opponent.mode === 'hall') return 0
  if (opponent.mode === 'friend') return 0
  if (opponent.mode === 'anonymous') return ANONYMOUS.lossCap
  if (opponent.mode === 'legend') return 300
  if (opponent.mode === 'trainer') return TRAINER_LOSS_CAP[opponent.difficulty!]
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
    // NPC rosters keep one representative rule per species pair, as before regional variants.
    const routes = (species.evolvesTo ?? []).filter((r, i, rules) => rules.findIndex(other => other.to === r.to) === i)
    const children = routes.filter(rule => rule.level <= level && rule.friendship <= friendship)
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

export function createAmbush(game: GameState, catalog: Species[], now: number, roll: () => number) {
  const locked = encryptedMembers(game.box)
  const drawTier = roll()
  const tier = locked.length ? (drawTier < 0.70 ? 'mid' : 'high')
    : drawTier < 0.50 ? 'low' : drawTier < 0.85 ? 'mid' : 'high'
  const rules = AMBUSH_TIERS[tier]
  const levels = game.party.map(uid => game.box[uid].level).sort((a, b) => a - b).slice(-ANONYMOUS.teamSize)
  const slots = levels.map(level => Math.max(1, Math.min(100, level + rules.levelOffset)))
  const pools = slots.map(level => candidates(catalog, level))
  const agents = anonymous.agents.map((_, i) => i).filter(i =>
    pools.every(pool => pool.some(row => row.types.includes(anonymous.types[i % anonymous.types.length]))))
  if (!agents.length) return false
  const agent = draw(agents, roll)
  const ambush: Ambush = { id: 'ambush-' + game.nextId++, expiresAt: now + ANONYMOUS.duration, agent, tier, party: [] }
  const opponent = anonymousOpponent(ambush)
  const chosen = new Set<number>()
  const backups = slots.map((level, i) => {
    const pool = pools[i].filter(row => row.types.includes(opponent.theme))
    const unique = pool.filter(row => !chosen.has(row.id))
    const speciesId = draw(unique.length ? unique : pool, roll).id
    chosen.add(speciesId)
    return { speciesId, level, ivs: opponentIvs(opponent, i) }
  })
  const progress = game.anonymous ??= { wins: 0, losses: 0 }
  const captives = locked.map(({ encrypted, ...p }) => ({ ...p, ivs: allyIvs(p) }))
  progress.ambush = { ...ambush, party: [...captives, ...backups.slice(captives.length)],
    ...(captives.length > 0 && { reserves: backups.slice(0, captives.length) }) }
  game.cooldownUntil = ambush.expiresAt
  game.lastResult = { kind: 'ambush', message: '어나니머스가 나타났다! ' + rules.label + ' ' + opponent.name + '의 습격이에요.' }
  return true
}

export function replaceRansomedMember(ambush: Ambush, uid: string, catalog: Species[]) {
  const slot = ambush.party.findIndex(p => p.uid === uid)
  if (slot < 0) return
  let replacement = ambush.reserves?.splice(slot, 1)[0]
  if (!replacement) {
    // Invitations saved with just the visible team still need a fixed substitute.
    const opponent = anonymousOpponent(ambush), level = ambush.party[slot].level
    const pool = candidates(catalog, level).filter(row => row.types.includes(opponent.theme))
    const roll = randomStream(seedFor(opponent.id + '/reserve/' + uid)).next
    replacement = { speciesId: draw(pool, roll).id, level, ivs: opponentIvs(opponent, slot) }
  }
  ambush.party.splice(slot, 1)
  ambush.party.push(replacement)
  if (!ambush.reserves?.length) delete ambush.reserves
}

export function leagueProgress(game: Pick<GameState, 'league'>): LeagueProgress {
  return { badges: 0, eliteWins: 0, clears: 0, ...game.league }
}

export type Challenge = Opponent & { available: boolean; reason: string; silhouette?: boolean; defeated?: boolean }

export function lockReason(game: Pick<GameState, 'trainerDay' | 'league' | 'legend'>, opponent: Omit<Opponent, 'party'>, day: string): string {
  if (opponent.mode === 'anonymous' || opponent.mode === 'friend' || opponent.mode === 'hall') return ''
  if (opponent.mode === 'trainer') {
    const record = game.trainerDay
    if (record && record.date > day) return '현지 날짜를 확인해 주세요.'
    const result = record?.date === day ? record.results[opponent.difficulty as Difficulty] : undefined
    return result === 'won' ? '오늘 이미 이겼어요.' : result === 'exhausted' ? '오늘의 재도전을 마쳤어요.' : ''
  }
  const progress = leagueProgress(game)
  if (opponent.mode === 'legend') {
    if (opponent.id === finalLegendId && !allLegendsDefeated(game.legend?.defeated ?? []))
      return '전설의 트레이너 10명을 모두 이기면 도전할 수 있어요.'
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

export function battleParty(game: GameState): string[] {
  return game.party.filter(uid => !game.box[uid].encrypted && !isTraining(game, uid))
}

export const leaguePartyLock = '리그 도전 중에는 파티를 바꿀 수 없어요. 리그를 포기하면 다시 바꿀 수 있어요.'
export const isLeagueRun = (mode: Opponent['mode']) => mode === 'elite' || mode === 'champion'

export function listChallenges(game: GameState, catalog: Species[], now: number, uids?: string[]): Challenge[] {
  const day = localDay(now)
  const eligible = battleParty(game)
  const selected = uids ?? eligible.slice(0, 3)
  const chosen = selected.filter(uid => eligible.includes(uid)).map(uid => game.box[uid])
  const partyReady = chosen.length === 3 && selected.length === 3 && new Set(selected).size === 3
  const active = game.battle?.phase === 'intro' || game.battle?.phase === 'turn'
  const partyReason = active ? '진행 중인 배틀을 먼저 마쳐 주세요.' : partyReady ? '' : '출전 가능한 파티원 3마리를 골라 주세요.'
  const trainers = generateTrainers(day, chosen.map(member => member.level), catalog)
  const ambush = game.anonymous?.ambush
  const invitations = ambush && now < ambush.expiresAt ? [anonymousOpponent(ambush)] : []
  const regular = [...invitations, ...trainers, ...leagueOpponents(game.league?.clears)].map(row => {
    let reason = partyReason || lockReason(game, row, day)
    const roster = game.league?.roster
    if (roster && isLeagueRun(row.mode)) {
      if (eligible.filter(uid => roster.includes(uid)).length < 3) reason = '출전 가능한 리그 멤버가 3마리 미만이에요. 리그를 포기해 주세요.'
      else if (uids?.some(uid => !roster.includes(uid))) reason = '리그 명단에서 출전할 3마리를 골라 주세요.'
    }
    return { ...row, available: !reason, reason }
  })
  return [...regular, ...[...legendOpponents(day), finalLegend()].map(row => {
    const hidden = row.id === finalLegendId && !allLegendsDefeated(game.legend?.defeated ?? [])
    const silhouette = hidden || leagueProgress(game).clears < 1
    const reason = lockReason(game, row, day) || partyReason
    return { ...row, ...(hidden && { name: '???', title: '숨겨진 도전자', lines: { greeting: '…', victory: '…', defeat: '…' } }),
      party: silhouette ? [] : row.party, silhouette,
      defeated: (row.id === finalLegendId ? game.legend?.finalDefeated : game.legend?.defeated.includes(row.id)) ?? false,
      available: !reason, reason }
  })]
}
