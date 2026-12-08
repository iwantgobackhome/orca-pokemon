import type { Consumable, GameState, GameEvent } from './types.ts'
import { activeEvent } from './season.ts'
import { ballNames, consumableCatalog, localDay } from './shop.ts'
import pokedex from '../../data/pokedex.json' with { type: 'json' }
import { appendJournal } from './journal.ts'

const caught = (dex: GameState['dex']) => Object.values(dex).filter(mark => mark === 'caught').length
function seasonalCatch(state: GameState, recoverHistory = false) {
  if (state.journal?.some(e => e.kind === 'caught' && e.speciesId && activeEvent(e.at)?.featured.includes(e.speciesId))) return 1
  if (recoverHistory) {
    // A locally thrown ball and an unevolved species identify the original catch, even after the journal rolls off.
    const featuredByDay = new Map<string, number[]>()
    for (const member of Object.values(state.box)) {
      if (!member.ball || member.origin || !pokedex[member.speciesId - 1]?.baseStage) continue
      const day = localDay(member.caughtAt)
      let featured = featuredByDay.get(day)
      if (!featured) {
        featured = activeEvent(member.caughtAt)?.featured ?? []
        featuredByDay.set(day, featured)
      }
      if (featured.includes(member.speciesId)) return 1
    }
  }
  return 0
}
const progress = {
  dex: (s: GameState) => caught(s.dex),
  shiny: (s: GameState) => caught(s.shinyDex ?? {}),
  kanto: (s: GameState) => {
    let count = 0
    for (let id = 1; id <= 151; id++) if (s.dex[id] === 'caught') count++
    return count
  },
  seasonal: seasonalCatch,
  badges: (s: GameState) => s.league?.badges ?? 0,
  champion: (s: GameState) => s.league?.clears ?? 0,
  legends: (s: GameState) => s.legend?.defeated.length ?? 0,
  minimax: (s: GameState) => Number(s.legend?.finalDefeated ?? false),
  anonymous: (s: GameState) => s.anonymous?.wins ?? 0,
  tools: (s: GameState) => s.counters.tools,
  successes: (s: GameState) => s.counters.successes,
  streak: (s: GameState) => Math.max(s.bestSuccessStreak ?? 0, s.successStreak ?? 0),
  weeks: (s: GameState) => (s.weeklyHistory ?? []).filter(w => w.activeDays.length > 0).length + Number(!!s.weekly?.activeDays.length),
  days: (s: GameState) => Math.max(s.weekly?.activeDays.length ?? 0, ...(s.weeklyHistory ?? []).map(w => w.activeDays.length)),
}
type Metric = keyof typeof progress
type Category = '수집' | '배틀' | '코딩' | '꾸준함'
export type TitleTier = 'bronze' | 'silver' | 'gold' | 'rainbow'
type RewardItem = Consumable | 'masterBall'
function rewardName(item: RewardItem) {
  return item === 'masterBall' ? ballNames[item] : consumableCatalog[item].name
}
function reward(item: RewardItem, count: number) {
  return { item, name: rewardName(item), count }
}
const tierRewards = {
  bronze: [reward('rareCandy', 1)],
  silver: [reward('rareCandy', 3)],
  gold: [reward('silverCap', 1)],
  rainbow: [reward('silverCap', 2), reward('masterBall', 1)],
} satisfies Record<TitleTier, ReturnType<typeof reward>[]>

// Each series advances bronze → silver → gold, with rainbow reserved for its final milestone.
function seriesTier(metric: Metric, index: number, length: number): TitleTier {
  if (length === 1) return ['kanto', 'champion', 'minimax'].includes(metric) ? 'rainbow' : 'gold'
  if (index === length - 1) return 'rainbow'
  return index === 0 ? 'bronze' : index === 1 ? 'silver' : 'gold'
}
function series(category: Category, metric: Metric, description: (target: number) => string, rows: [number, string, string][]) {
  return rows.map(([target, name, title], index) => {
    const tier = seriesTier(metric, index, rows.length)
    return { id: metric + '-' + target, category, metric, target, name, title, description: description(target), tier, reward: tierRewards[tier] }
  })
}
export const achievements = [
  ...series('수집', 'dex', n => '도감에 포획한 포켓몬 ' + n + '종 등록', [
    [100, '백 번째 도감 기록', '도감 연구원'], [300, '세 권의 관찰 일지', '도감 편집자'],
    [500, '오백 종의 발자취', '포켓몬 박물학자'], [1025, '전국도감 완성', '전국도감 박사'],
  ]),
  ...series('수집', 'shiny', n => '이로치 도감에 포획한 포켓몬 ' + n + '종 등록', [
    [1, '첫 번째 반짝임', '별빛 목격자'], [10, '열 빛깔 컬렉션', '별빛 수집가'],
  ]),
  ...series('수집', 'kanto', () => '관동 도감 1번부터 151번까지 모두 포획 등록', [[151, '관동 도감 완성', '관동 박사']]),
  ...series('수집', 'seasonal', () => '시즌 이벤트 기간에 그 이벤트의 주인공 포켓몬 포획', [[1, '축제의 주인공', '축제 기록가']]),
  ...series('배틀', 'badges', n => '체육관 배지 ' + n + '개 획득', [
    [1, '첫 배지', '체육관 도전자'], [4, '배지 케이스의 절반', '체육관 순례자'], [8, '여덟 개의 증표', '리그 도전자'],
  ]),
  ...series('배틀', 'champion', () => '리그에서 챔피언에게 승리', [[1, '명예의 전당', '리그 챔피언']]),
  ...series('배틀', 'legends', n => '서로 다른 전설의 트레이너 ' + n + '명 격파', [
    [1, '전설과의 첫 승부', '전설의 도전자'], [3, '전설을 넘어서', '전설의 맞수'],
  ]),
  ...series('배틀', 'anonymous', n => '어나니머스 습격에서 ' + n + '회 승리', [
    [1, '첫 방어 성공', '화이트 해커'], [10, '철통 방어', '보안 책임자'],
  ]),
  ...series('배틀', 'minimax', () => '숨겨진 도전자에게 첫 승리', [[1, '마지막 수를 읽다', '게임 이론가']]),
  ...series('코딩', 'tools', n => '코딩 도구 ' + n.toLocaleString('ko-KR') + '회 사용', [
    [100, '손에 익은 도구', '도구 탐험가'], [1000, '천 번의 호출', '자동화 장인'],
    [10000, '만 번의 호출', '터미널 마스터'],
  ]),
  ...series('코딩', 'successes', n => '에이전트 작업 ' + n + '회 성공', [
    [10, '작은 릴리스', '주니어 개발자'], [100, '백 번의 완료', '릴리스 엔지니어'], [500, '쌓여 가는 변경 이력', '코드 마이스터'],
  ]),
  ...series('코딩', 'streak', n => '연속 작업 성공 기록 ' + n + '회 달성', [
    [3, '초록불 세 개', '그린 빌더'], [5, '끊김 없는 빌드', '빌드 장인'], [10, '연속 배포', '배포 전문가'],
  ]),
  ...series('꾸준함', 'weeks', n => '주간 리포트에 활동한 주 ' + n + '개 기록', [
    [2, '다음 주에도 함께', '단골 트레이너'], [4, '네 주의 일지', '주간 기록가'], [8, '여덟 주의 모험', '베테랑 트레이너'],
  ]),
  ...series('꾸준함', 'days', n => '한 주에 ' + n + '일 활동', [
    [3, '사흘의 발자국', '산책 친구'], [5, '부지런한 한 주', '성실한 동행자'], [7, '빈칸 없는 일주일', '개근 트레이너'],
  ]),
]
export const achievementById = new Map(achievements.map(a => [a.id, a]))
const tierByTitle = new Map(achievements.map(a => [a.title, a.tier]))
export function titleTier(title: string | undefined | null): TitleTier | null {
  return tierByTitle.get(title ?? '') ?? null
}

function measure(state: GameState, recoverHistory = false) {
  const counts: Partial<Record<Metric, number>> = {}
  return (metric: Metric) => counts[metric] ??= progress[metric](state, recoverHistory)
}
export function selectedTitle(state: GameState) {
  return achievementById.get(state.achievements?.selected ?? '')?.title
}
export function achievementView(state: GameState) {
  const count = measure(state)
  return achievements.map(({ metric, ...row }) => {
    const unlockedAt = state.achievements?.unlocked[row.id] ?? null
    const claimedAt = state.achievements?.claimed?.[row.id] ?? null
    return { ...row, unlockedAt, claimedAt, current: unlockedAt === null ? Math.min(count(metric), row.target) : row.target }
  })
}

export function claimAchievementRewards(state: GameState, event: Extract<GameEvent, { type: 'achievement.claim' | 'achievement.claimAll' }>, at: number): GameState {
  const owned = state.achievements
  const invalid = (message: string) => ({ ...state, lastResult: { kind: 'invalid', message } })
  let available
  if (event.type === 'achievement.claim') {
    const a = achievementById.get(event.id)
    if (!a || !owned || !Object.hasOwn(owned.unlocked, a.id)) return invalid('업적을 달성하면 보상을 받을 수 있어요.')
    if (Object.hasOwn(owned.claimed ?? {}, a.id)) return invalid('이미 받은 업적 보상이에요.')
    available = [a]
  } else {
    if (!owned) return invalid('받을 수 있는 업적 보상이 없어요.')
    available = achievements.filter(a => Object.hasOwn(owned.unlocked, a.id) && !Object.hasOwn(owned.claimed ?? {}, a.id))
  }
  if (!available.length) return invalid('받을 수 있는 업적 보상이 없어요.')

  const totals = new Map<RewardItem, number>()
  for (const a of available) {
    for (const { item, count } of a.reward) totals.set(item, (totals.get(item) ?? 0) + count)
  }
  for (const [item, count] of totals) {
    const stock = item === 'masterBall' ? state.items.masterBall : state.consumables?.[item]
    if (!Number.isSafeInteger((stock ?? 0) + count)) return invalid('보관할 수 있는 수량을 초과했어요.')
  }
  const next = structuredClone(state)
  const claimed = next.achievements!.claimed ??= {}
  for (const a of available) claimed[a.id] = Math.max(at, owned.unlocked[a.id])
  const received = []
  for (const [item, count] of totals) {
    if (item === 'masterBall') next.items[item] = (next.items[item] ?? 0) + count
    else (next.consumables ??= {})[item] = (next.consumables[item] ?? 0) + count
    received.push(rewardName(item) + ' ' + count + '개')
  }
  next.lastResult = { kind: 'achievement.claim', at, message: '업적 보상을 받았어요. ' + received.join(' · ') }
  appendJournal(next, { kind: 'achievement.claim', at, claimCount: available.length })
  return next
}

// No-op checks retain the input reference, including at startup and during idle ticks.
export function awardAchievements(state: GameState, at: number, scope: 'all' | 'activity' | 'restore' = 'all'): GameState {
  if (state.starterId === null) return state
  const count = measure(state, scope === 'restore')
  const unlocked = state.achievements?.unlocked ?? {}
  const earned = achievements.filter(a => (scope !== 'activity' || a.category !== '수집') &&
    !Object.hasOwn(unlocked, a.id) && count(a.metric) >= a.target)
  const best = count('streak')
  if (!earned.length && best === (state.bestSuccessStreak ?? 0)) return state
  const next = { ...state }
  if (best > (state.bestSuccessStreak ?? 0)) next.bestSuccessStreak = best
  if (earned.length) {
    next.achievements = { selected: null, ...state.achievements, unlocked: { ...unlocked } }
    next.journal = [...(state.journal ?? [])]
    for (const a of earned) {
      next.achievements.unlocked[a.id] = at
      appendJournal(next, { kind: 'achievement', at, achievementId: a.id })
    }
  }
  return next
}
