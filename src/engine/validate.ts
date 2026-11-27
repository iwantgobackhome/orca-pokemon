import { EGG_TOKENS, MAX_LEVEL, nextLevelExp, STARTERS, validId } from './progression.ts'
import { TOKENS_PER_ROLL, TOOL_TYPES, validThrowTiming } from './odds.ts'
import { isBall, MAX_DAY_TOKENS } from './shop.ts'
import { isTimeOfDay, isWeather, validWeatherSettings } from './environment.ts'
import type { GameState, WeeklyStats } from './types.ts'
import { journalKinds } from './types.ts'
import { JOURNAL_LIMIT } from './journal.ts'
import { validResearchDefinition } from './research.ts'
import { DAILY_PICKUPS } from './friendship.ts'
import { hasWeeklyActivity, isoWeek, WEEKLY_HISTORY_LIMIT, weeklyCounters } from './weekly.ts'
import pokedex from '../../data/pokedex.json' with { type: 'json' }
import buddyLines from '../../data/buddy-lines.json' with { type: 'json' }

const candyFamilies = new Set(pokedex.filter(species => species.baseStage).map(species => String(species.id)))
const caughtTypes = new Set(pokedex.flatMap(species => species.types))
const weeklyFields = new Set<string>(['week', 'tools', ...weeklyCounters, 'activeDays', 'topTypes', 'bestCatch'])

function record(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function speciesId(value: unknown): value is number {
  return integer(value, 1, 1025)
}

function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(validId) && new Set(value).size === value.length
}

function validForm(value: Record<string, unknown>): boolean {
  if (value.speciesId === 774) return value.form === '유성의 모습' || value.form === '코어의 모습'
  return value.form === undefined
}

function validShiny(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'shiny') || typeof value.shiny === 'boolean'
}

function validDex(value: unknown): value is GameState['dex'] {
  return record(value) && Object.entries(value).every(([key, mark]) => speciesId(Number(key)) &&
    key === String(Number(key)) && (mark === 'seen' || mark === 'caught'))
}

function validMember(value: unknown, uid: string) {
  return record(value) && value.uid === uid && speciesId(value.speciesId) && validForm(value) && validShiny(value) &&
    integer(value.level, 1, MAX_LEVEL) && integer(value.exp, 0, value.level === MAX_LEVEL ? 0 : nextLevelExp(value.level) - 1) &&
    integer(value.friendship, 0, 255) && integer(value.partyExpRemainder, 0, 9) && integer(value.caughtAt)
}

function validWorkActivity(value: unknown) {
  if (!record(value) || !integer(value.startedAt) || !integer(value.lastAt, value.startedAt) ||
      Object.keys(value).some(k => !['startedAt', 'lastAt', 'lastToolAt', 'notice'].includes(k)) ||
      (Object.hasOwn(value, 'lastToolAt') && !integer(value.lastToolAt, 0, value.lastAt))) return false
  if (!Object.hasOwn(value, 'notice')) return true
  const notice = value.notice
  return record(notice) && typeof notice.kind === 'string' && ['firstToolOfDay', 'idleReturn', 'thinking', 'tokenMilestone'].includes(notice.kind) &&
    integer(notice.at, value.startedAt, value.lastAt) && Object.keys(notice).every(k => ['kind', 'at', 'index'].includes(k)) &&
    (!Object.hasOwn(notice, 'index') || integer(notice.index, 0, 3))
}

function validBuddyCue(value: unknown) {
  if (!record(value) || Object.keys(value).some(k => k !== 'key' && k !== 'index') ||
      typeof value.key !== 'string' || !Object.hasOwn(buddyLines, value.key)) return false
  const groups = buddyLines[value.key as keyof typeof buddyLines]
  return integer(value.index, 0, Math.max(...Object.values(groups).map(group => group.length)) - 1)
}

function validResult(value: unknown) {
  if (value === null) return true
  if (!record(value) || !validId(value.kind) || typeof value.message !== 'string' || !value.message.length || !validShiny(value) ||
      (Object.hasOwn(value, 'at') && !integer(value.at)) ||
      (Object.hasOwn(value, 'researchBonus') && typeof value.researchBonus !== 'boolean') ||
      (Object.hasOwn(value, 'buddyCue') && !validBuddyCue(value.buddyCue))) return false
  const hasRoll = ['ball', 'chance', 'timing'].some(k => Object.hasOwn(value, k))
  if (hasRoll || ['caught', 'fled', 'missed'].includes(value.kind)) {
    if (value.ball === 'masterBall') {
      return value.kind !== 'fled' && value.kind !== 'missed' && value.chance === 1 && validThrowTiming(value.timing)
    }
    return typeof value.chance === 'number' && value.chance >= 0 && value.chance <= 0.95 &&
      validThrowTiming(value.timing) && isBall(value.ball)
  }
  return true
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = new Date(value + 'T00:00:00Z')
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
}

function validJournal(value: unknown) {
  if (!Array.isArray(value) || value.length > JOURNAL_LIMIT) return false
  for (const entry of value) {
    if (!record(entry) || !integer(entry.at, 0, 8_640_000_000_000_000) ||
        !journalKinds.some(kind => kind === entry.kind) || !validShiny(entry) ||
        (Object.hasOwn(entry, 'speciesId') && !speciesId(entry.speciesId)) ||
        Object.keys(entry).some(k => !['at', 'kind', 'speciesId', 'shiny'].includes(k))) return false
  }
  return true
}

function validWeek(value: unknown): value is WeeklyStats {
  if (!record(value) || Object.keys(value).some(k => !weeklyFields.has(k))) return false
  const {week, catches, shinies, tools, topTypes, activeDays} = value
  if (typeof week !== 'string' || !/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(week) ||
      week > isoWeek(week.slice(0, 4) + '-12-28') || !weeklyCounters.every(k => integer(value[k])) ||
      !integer(catches) || !integer(shinies, 0, catches) ||
      !record(tools) || !Object.entries(tools).every(([k, n]) => Object.hasOwn(TOOL_TYPES, k) && integer(n)) ||
      !record(topTypes) || !Object.entries(topTypes).every(([k, n]) => caughtTypes.has(k) && integer(n, 0, catches)) ||
      !Array.isArray(activeDays) || activeDays.length > 7 || new Set(activeDays).size !== activeDays.length ||
      !activeDays.every(d => validDate(d) && isoWeek(d) === week)) return false
  if (!Object.hasOwn(value, 'bestCatch')) return true
  const best = value.bestCatch
  return catches > 0 && record(best) && Object.keys(best).every(k => ['speciesId', 'shiny', 'score'].includes(k)) &&
    speciesId(best.speciesId) && typeof best.shiny === 'boolean' && (!best.shiny || shinies > 0) &&
    integer(best.score, best.shiny ? 1024 : 0, (best.shiny ? 1024 : 0) + 767)
}

function validWeeklyStats(state: Record<string, unknown>) {
  const current = state.weekly
  if (Object.hasOwn(state, 'weekly') && !validWeek(current)) return false
  if (!Object.hasOwn(state, 'weeklyHistory')) return true
  const history = state.weeklyHistory
  if (!Array.isArray(history) || history.length > WEEKLY_HISTORY_LIMIT) return false
  let previous = ''
  for (const entry of history) {
    if (!validWeek(entry) || !hasWeeklyActivity(entry) || entry.week <= previous) return false
    previous = entry.week
  }
  return !previous || (record(current) && typeof current.week === 'string' && previous < current.week)
}

function validWallet(value: unknown) {
  return record(value) && integer(value.balance) && integer(value.purchaseSeq) &&
    integer(value.dayTokens, 0, MAX_DAY_TOKENS) && validDate(value.date)
}

function validResearch(value: unknown) {
  if (!record(value) || !validDate(value.date) || typeof value.bonusClaimed !== 'boolean' ||
      !Array.isArray(value.tasks) || value.tasks.length !== 3) return false
  const kinds = new Set<string>()
  for (const task of value.tasks) {
    if (!record(task) || typeof task.kind !== 'string' || kinds.has(task.kind) || task.id !== value.date + '/' + task.kind ||
        !record(task.params) || !validResearchDefinition(task.kind, task.params, task.target) ||
        !integer(task.target, 1) || !integer(task.progress, 0, task.target) || typeof task.claimed !== 'boolean' ||
        (task.claimed && task.progress !== task.target) || (value.bonusClaimed && !task.claimed)) return false
    kinds.add(task.kind)
  }
  return true
}

function validBaseline(value: unknown, hasWallet: boolean) {
  if (integer(value)) return true
  return hasWallet && Array.isArray(value) && integer(value[0]) &&
    (value.length === 1 || (value.length === 2 && integer(value[1]) && value[1] > value[0]))
}

export function validateGame(value: unknown): value is GameState {
  if (!record(value) || value.version !== 1 || !integer(value.nextId, 1) || !validWeeklyStats(value) ||
      !integer(value.buddySince) || !integer(value.cooldownUntil) || !integer(value.bugBoostUntil) ||
      !integer(value.tokenRemainder, 0, 999) || !record(value.daily) || typeof value.daily.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.daily.date) || !integer(value.daily.rawExp) ||
      (Object.hasOwn(value, 'journal') && !validJournal(value.journal)) ||
      (Object.hasOwn(value, 'dailyStats') && (!record(value.dailyStats) || !validDate(value.dailyStats.date) ||
        !integer(value.dailyStats.catches) || !integer(value.dailyStats.encounters) ||
        Object.keys(value.dailyStats).some(k => !['date', 'catches', 'encounters'].includes(k)))) ||
      !record(value.counters) || !integer(value.counters.tools) || !integer(value.counters.successes) || !integer(value.counters.failures) ||
      !record(value.items) || !integer(value.items.ball) || !integer(value.items.greatBall) ||
      (Object.hasOwn(value.items, 'ultraBall') && !integer(value.items.ultraBall)) ||
      (Object.hasOwn(value.items, 'quickBall') && !integer(value.items.quickBall)) ||
      (Object.hasOwn(value.items, 'masterBall') && !integer(value.items.masterBall)) ||
      (Object.hasOwn(value, 'wallet') && !validWallet(value.wallet)) ||
      (Object.hasOwn(value, 'workActivity') && !validWorkActivity(value.workActivity)) ||
      (Object.hasOwn(value, 'pickups') && (!record(value.pickups) || !validDate(value.pickups.date) ||
        !integer(value.pickups.count, 0, DAILY_PICKUPS) || Object.keys(value.pickups).some(k => k !== 'date' && k !== 'count'))) ||
      (Object.hasOwn(value, 'research') && !validResearch(value.research)) ||
      (Object.hasOwn(value, 'settings') && (!record(value.settings) || Object.keys(value.settings).some(k => k !== 'weather') ||
        (Object.hasOwn(value.settings, 'weather') && !validWeatherSettings(value.settings.weather)))) ||
      (Object.hasOwn(value, 'realWeather') && (!record(value.realWeather) || Object.keys(value.realWeather).some(k => k !== 'kind' && k !== 'at') ||
        !isWeather(value.realWeather.kind) || !integer(value.realWeather.at))) ||
      (Object.hasOwn(value, 'bigTaskBoostUntil') && !integer(value.bigTaskBoostUntil)) ||
      (Object.hasOwn(value, 'successStreak') && !integer(value.successStreak)) ||
      (Object.hasOwn(value, 'toolsSinceCompletion') && !integer(value.toolsSinceCompletion, 0, value.counters.tools)) ||
      (Object.hasOwn(value, 'gauge') && (!record(value.gauge) || !integer(value.gauge.tokens, 0, TOKENS_PER_ROLL - 1) ||
        !integer(value.gauge.toolMark, 0, Number(value.counters?.tools ?? -1)) || !integer(value.gauge.rolls))) ||
      !record(value.tokenBaseline) || !Object.entries(value.tokenBaseline).every(([key, baseline]) =>
        validId(key) && validBaseline(baseline, Object.hasOwn(value, 'wallet'))) ||
      !ids(value.rewardedDone) || !ids(value.visitedWorkspaces) || !Array.isArray(value.recentTools) || value.recentTools.length > 20 ||
      !value.recentTools.every(t => typeof t === 'string' && Object.hasOwn(TOOL_TYPES, t)) || !validResult(value.lastResult)) return false

  const { box, party, buddy, dex, encounter, eggs, starterId, nextId } = value
  if (!record(box) || !validDex(dex) || !ids(party) || party.length > 6 || !Array.isArray(eggs) || eggs.length > 3) return false
  if (Object.hasOwn(value, 'candies') && (!record(value.candies) ||
      !Object.entries(value.candies).every(([key, count]) => candyFamilies.has(key) && integer(count)))) return false
  if (Object.hasOwn(value, 'shinyDex') && !validDex(value.shinyDex)) return false
  const issuedId = (key: unknown, prefix: string) => {
    if (typeof key !== 'string' || !key.startsWith(prefix)) return false
    const index = Number(key.slice(prefix.length))
    return integer(index, 1, nextId - 1) && key === prefix + index
  }
  if (!Object.entries(box).every(([uid, member]) => issuedId(uid, 'p-') && validMember(member, uid) &&
      record(member) && dex[String(member.speciesId)] === 'caught')) return false
  if (!party.every(uid => Object.hasOwn(box, uid))) return false
  if (starterId === null) {
    if (buddy !== null || Object.keys(box).length || eggs.length || encounter !== null || Object.keys(dex).length) return false
  } else if (!integer(starterId) || !STARTERS.includes(starterId) || dex[starterId] !== 'caught' ||
      typeof buddy !== 'string' || !party.includes(buddy)) return false

  if (!eggs.every(egg => record(egg) && issuedId(egg.id, 'egg-') && speciesId(egg.speciesId) &&
      integer(egg.tokens, 0, EGG_TOKENS - 1) && validForm(egg)) ||
      new Set(eggs.map(egg => egg.id)).size !== eggs.length) return false
  if (encounter !== null && (!record(encounter) || !issuedId(encounter.id, 'wild-') || !speciesId(encounter.speciesId) ||
      !validShiny(encounter) ||
      (Object.hasOwn(encounter, 'weather') && !isWeather(encounter.weather)) ||
      (Object.hasOwn(encounter, 'timeOfDay') && !isTimeOfDay(encounter.timeOfDay)) ||
      (Object.hasOwn(encounter, 'hasThrown') && typeof encounter.hasThrown !== 'boolean') ||
      !dex[encounter.speciesId] || !integer(encounter.expiresAt) || !integer(encounter.captureRate, 0, 255) || !validForm(encounter) ||
      (encounter.speciesId === 774 && encounter.captureRate !== (encounter.form === '코어의 모습' ? 255 : 30)))) return false
  return true
}
