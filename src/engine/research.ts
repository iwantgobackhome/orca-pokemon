import { formOf } from './regional.ts'
import { evolutionOptions, speciesIndex } from './evolution.ts'
import { recordJournal } from './journal.ts'
import { encounterEnvironment, gameWeather, HOUR_MS, isTimeOfDay, isWeather, TIME_NAMES, timeOfDay, WEATHER_NAMES } from './environment.ts'
import { encounterHasThrown } from './odds.ts'
import { candyFor } from './progression.ts'
import { ballInventory, ballNames, ensureWallet, SHOP_PRICES } from './shop.ts'
import { activeEvent, events } from './season.ts'
import type { Ball, GameEvent, GameResult, GameState, ResearchTask, Species, TimeOfDay, Weather } from './types.ts'

type Reward = { coins?: number; balls?: Partial<Record<Ball, number>> }
const rules = {
  encounter: { target: 3, reward: { coins: 30 } },
  success: { target: 2, reward: { coins: 45 } },
  newDex: { target: 1, reward: { coins: 45 } },
  catchWeather: { target: 1, reward: { balls: { greatBall: 1 } } },
  catchTime: { target: 1, reward: { coins: 60 } },
  catchType: { target: 1, reward: { coins: 60 } },
  catchBall: { target: 1, reward: { balls: { ball: 2 } } },
  quickFirst: { target: 1, reward: { coins: 90 } },
  useCandy: { target: 1, reward: { balls: { greatBall: 1 } } },
  evolve: { target: 1, reward: { balls: { ultraBall: 1 } } },
} satisfies Record<string, { target: number; reward: Reward }>
type Kind = keyof typeof rules
const eventTasks = new Map(events.flatMap(({ research }) => research ? [[research.kind, research] as const] : []))
function ruleFor(kind: string): { target: number; reward: Reward } | undefined {
  return Object.hasOwn(rules, kind) ? rules[kind as Kind] : eventTasks.get(kind)
}
const bonusReward = { balls: { greatBall: 1, ultraBall: 1 } }
const typeNames: Record<string, string> = { normal: '노말', fire: '불꽃', water: '물', electric: '전기', grass: '풀', ice: '얼음',
  fighting: '격투', poison: '독', ground: '땅', flying: '비행', psychic: '에스퍼', bug: '벌레', rock: '바위', ghost: '고스트',
  dragon: '드래곤', dark: '악', steel: '강철', fairy: '페어리' }
const researchBalls: Ball[] = ['ball', 'greatBall', 'ultraBall', 'quickBall']

function pick<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)]
}

function remainingDayChoices<T>(now: number, valueAt: (at: number) => T): T[] {
  const midnight = new Date(now).setHours(24, 0, 0, 0)
  const choices = new Set<T>()
  for (let at = now; at < midnight; at += HOUR_MS) choices.add(valueAt(at))
  return [...choices]
}

export function researchWeatherChoice(state: GameState, now: number, rng: () => number): Weather {
  const env = encounterEnvironment(state, now)
  return env.weatherSource === 'real' ? env.weather : pick(remainingDayChoices(now, gameWeather), rng)
}

export function generateResearch(state: GameState, catalog: Species[], date: string, now: number, rng: () => number) {
  const ordinary = catalog.filter(s => !s.special)
  const seasonal = activeEvent(now)?.event.research
  const eventTask = seasonal && ordinary.some(s => s.types.includes(seasonal.type)) ? seasonal : undefined
  const types = [...new Set(ordinary.flatMap(s => s.types))].filter(t => Object.hasOwn(typeNames, t) && t !== eventTask?.type)
  const inventory = ballInventory(state.items)
  const balls = researchBalls.filter(b => inventory[b] > 0 || (state.wallet?.balance ?? 0) >= SHOP_PRICES[b])
  const easy: Kind[] = ['encounter', 'success']
  if (ordinary.some(s => !state.dex[s.id])) easy.push('newDex')
  const medium: Kind[] = ['catchWeather', 'catchTime']
  if (types.length) medium.push('catchType')
  if (balls.length) medium.push('catchBall')
  if (balls.includes('quickBall')) medium.push('quickFirst')
  const members = Object.keys(state.box)
  if (members.some(uid => {
    const candy = candyFor(state, uid, catalog)
    return candy && candy.count > 0 && candy.expGain > 0
  })) medium.push('useCandy')
  if (members.some(uid => evolutionOptions(state, uid, catalog).length > 0)) medium.push('evolve')

  const kinds = [pick(easy, rng), pick(medium, rng)]
  if (!eventTask) kinds.push(pick([...easy, ...medium].filter(k => !kinds.includes(k)), rng))
  const tasks = kinds.map((kind): ResearchTask => {
    const params: ResearchTask['params'] = {}
    if (kind === 'catchType') params.type = pick(types, rng)
    if (kind === 'catchBall') params.ball = pick(balls, rng)
    if (kind === 'catchWeather') params.weather = researchWeatherChoice(state, now, rng)
    if (kind === 'catchTime') params.timeOfDay = pick(remainingDayChoices(now, timeOfDay), rng)
    return { id: date + '/' + kind, kind, params, target: rules[kind].target, progress: 0, claimed: false }
  })
  if (eventTask) tasks.push({ id: date + '/' + eventTask.kind, kind: eventTask.kind, params: {},
    target: eventTask.target, progress: 0, claimed: false })
  return { date, tasks, bonusClaimed: false }
}

export function researchTitle({ kind, params, target }: ResearchTask): string {
  switch (kind) {
    case 'encounter': return '야생 포켓몬 ' + target + '마리 만나기'
    case 'success': return '작업 ' + target + '회 성공하기'
    case 'newDex': return '도감에 새 포켓몬 ' + target + '종 등록하기'
    case 'catchType': return typeNames[params.type] + ' 타입 포켓몬 ' + target + '마리 잡기'
    case 'catchBall': return ballNames[params.ball as Ball] + '로 포켓몬 ' + target + '마리 잡기'
    case 'quickFirst': return '첫 투구에 퀵볼로 포켓몬 잡기'
    case 'catchWeather': return '날씨가 ‘' + WEATHER_NAMES[params.weather as Weather] + '’일 때 만난 포켓몬 잡기'
    case 'catchTime': return TIME_NAMES[params.timeOfDay as TimeOfDay] + '에 만난 포켓몬 잡기'
    case 'useCandy': return '포켓몬에게 계열 사탕 1개 주기'
    case 'evolve': return '포켓몬 1마리 진화시키기'
    default: return eventTasks.get(kind)?.title ?? '일일 리서치'
  }
}

export function validResearchDefinition(kind: string, params: Record<string, unknown>, target: unknown): boolean {
  const rule = ruleFor(kind)
  if (!rule || target !== rule.target) return false
  const keys = Object.keys(params)
  switch (kind) {
    case 'catchType': return keys.length === 1 && typeof params.type === 'string' && Object.hasOwn(typeNames, params.type)
    case 'catchBall': return keys.length === 1 && researchBalls.includes(params.ball as Ball)
    case 'catchWeather': return keys.length === 1 && isWeather(params.weather)
    case 'catchTime': return keys.length === 1 && isTimeOfDay(params.timeOfDay)
    default: return keys.length === 0
  }
}

// Read committed effects of this transition. A failed, stale or duplicate action never counts.
export function trackResearch(previous: GameState, state: GameState, event: GameEvent, catalog: Species[],
    result: GameResult | null, evolved: boolean, now: number): GameResult | null {
  const wild = previous.encounter
  const caught = event.type === 'throw' && result?.kind === 'caught' && wild ? wild : null
  const caughtSpecies = caught && speciesIndex(catalog).byId.get(caught.speciesId)
  const caughtTypes = caughtSpecies && formOf(caughtSpecies, caught?.form).types
  const met = !!state.encounter && state.encounter.id !== wild?.id
  const titles: string[] = []
  for (const task of state.research!.tasks) {
    if (task.progress >= task.target) continue
    let count: number | boolean = false
    switch (task.kind) {
      case 'encounter': count = met; break
      case 'success': count = state.counters.successes > previous.counters.successes; break
      case 'newDex':
        if (met || evolved || result?.kind === 'starter' || result?.kind === 'hatch' || caught)
          count = Object.keys(state.dex).length - Object.keys(previous.dex).length
        break
      case 'catchType': count = !!caughtTypes?.includes(String(task.params.type)); break
      case 'catchBall': count = !!caught && result?.ball === task.params.ball; break
      case 'quickFirst': count = !!caught && result?.ball === 'quickBall' && !encounterHasThrown(caught, previous.lastResult); break
      case 'catchWeather': count = !!caught && caught.weather === task.params.weather; break
      case 'catchTime': count = !!caught && caught.timeOfDay === task.params.timeOfDay; break
      case 'useCandy': count = result?.kind === 'candy'; break
      case 'evolve': count = evolved; break
      default: {
        const seasonal = eventTasks.get(task.kind)
        count = !!seasonal && !!caughtTypes?.includes(seasonal.type)
      }
    }
    if (!count) continue
    task.progress = Math.min(task.target, task.progress + Number(count))
    if (task.progress === task.target) {
      titles.push(researchTitle(task))
      recordJournal(state, now, 'research')
    }
  }
  return titles.length ? { kind: 'research', message: '리서치 완료! ' + titles.join(' · ') } : null
}

const rewardFull = '보상을 보관할 공간이 부족해요. 포켓머니나 볼을 사용한 뒤 다시 받아 주세요.'

function grantReward(state: GameState, reward: Reward, date: string): boolean {
  const inventory = ballInventory(state.items)
  const balls = Object.entries(reward.balls ?? {}) as [Ball, number][]
  if ((state.wallet?.balance ?? 0) > Number.MAX_SAFE_INTEGER - (reward.coins ?? 0) ||
      balls.some(([ball, count]) => inventory[ball] > Number.MAX_SAFE_INTEGER - count)) return false
  if (reward.coins) {
    ensureWallet(state, date).balance += reward.coins
  }
  for (const [ball, count] of balls) state.items[ball] = inventory[ball] + count
  return true
}

function allClaimed(tasks: ResearchTask[]): boolean {
  return tasks.length === 3 && tasks.every(task => task.claimed)
}

export function rolloverResearch(state: GameState, catalog: Species[], today: string, now: number, rng: () => number): GameResult | null {
  const board = state.research
  const pending = board?.tasks.filter(task => !task.claimed && task.progress === task.target) ?? []
  const bonus = !!board && !board.bonusClaimed && board.tasks.every(task => task.progress === task.target)
  let notice: GameResult | null = null
  if (board && (pending.length || bonus)) {
    const rewards: Reward[] = pending.map(task => ruleFor(task.kind)!.reward)
    if (bonus) rewards.push(bonusReward)
    const balls: Partial<Record<Ball, number>> = {}
    let coins = 0
    for (const reward of rewards) {
      coins += reward.coins ?? 0
      for (const [ball, count] of Object.entries(reward.balls ?? {}) as [Ball, number][]) {
        balls[ball] = (balls[ball] ?? 0) + count
      }
    }
    // Keep the old board intact if a full inventory needs room; the next transition can retry.
    if (!grantReward(state, { coins, balls }, today)) return { kind: 'invalid', message: rewardFull }
    const items = (Object.entries(balls) as [Ball, number][]).map(([ball, count]) => ballNames[ball] + ' ' + count + '개')
    if (coins) items.unshift(coins + 'P')
    const earned = bonus ? (pending.length ? '보상과 보너스를' : '보너스를') : '보상을'
    notice = { kind: 'research.auto', message: board.date + ' 리서치 ' + earned +
      ' 자동으로 받았어요. ' + items.join(' · '), ...(bonus && { researchBonus: true }) }
  }
  state.research = generateResearch(state, catalog, today, now, rng)
  return notice
}

export function claimResearch(state: GameState, id: string, today: string) {
  const research = state.research
  const reject = (message: string) => {
    state.lastResult = { kind: 'invalid', message }
  }
  if (!research) return reject('첫 포켓몬을 고르면 오늘의 리서치가 열려요.')
  if (research.date !== today) return reject(research.date + ' 리서치는 해당 날짜에 받을 수 있어요.')
  if (id === 'bonus') {
    if (research.bonusClaimed) return reject('이미 받은 리서치 보상이에요.')
    if (!allClaimed(research.tasks)) return reject('리서치 보상 세 개를 모두 받으면 보너스가 열려요.')
    if (!grantReward(state, bonusReward, today)) return reject(rewardFull)
    research.bonusClaimed = true
    state.lastResult = { kind: 'research.claim', researchBonus: true, message: '리서치 보너스로 슈퍼볼과 하이퍼볼을 1개씩 받았어요.' }
  } else {
    const task = research.tasks.find(t => t.id === id)
    if (!task) return reject('오늘의 리서치를 확인해 주세요.')
    if (task.claimed) return reject('이미 받은 리서치 보상이에요.')
    if (task.progress < task.target) return reject('아직 완료하지 않은 리서치예요.')
    if (!grantReward(state, ruleFor(task.kind)!.reward, today)) return reject(rewardFull)
    task.claimed = true
    state.lastResult = { kind: 'research.claim', message: '리서치 보상을 받았어요. ' + researchTitle(task) }
  }
}

export function researchSnapshot(research: GameState['research'], today: string) {
  const tasks = (research?.tasks ?? []).map(task => ({
    id: task.id, kind: task.kind, params: { ...task.params }, title: researchTitle(task),
    target: task.target, progress: task.progress, done: task.progress === task.target, claimed: task.claimed,
    reward: structuredClone(ruleFor(task.kind)!.reward),
  }))
  return { date: research?.date ?? today, tasks, bonus: { reward: structuredClone(bonusReward), claimed: research?.bonusClaimed ?? false,
    available: !!research && research.date === today && !research.bonusClaimed && allClaimed(research.tasks) } }
}
