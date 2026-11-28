import { EGG_TOKENS, MAX_LEVEL, nextLevelExp, STARTERS, validId } from './progression.ts'
import { validAutoCatch } from './auto-catch.ts'
import { TOKENS_PER_ROLL, TOOL_TYPES, validThrowTiming } from './odds.ts'
import { isBall, MAX_DAY_TOKENS } from './shop.ts'
import { isTimeOfDay, isWeather, validWeatherSettings } from './environment.ts'
import type { GameState, Species, WeeklyStats } from './types.ts'
import { journalKinds } from './types.ts'
import { JOURNAL_LIMIT } from './journal.ts'
import { validResearchDefinition } from './research.ts'
import { DAILY_PICKUPS } from './friendship.ts'
import { DAILY_GAUGE_CAP, TOKENS_PER_GAUGE } from './battle/gauge.ts'
import { gymIds, leagueRunIds, lockReason, prizeFor } from './battle/opponents.ts'
import { MAX_KO_EXP } from './battle/experience.ts'
import { attackCategory, statsFor, validIvs } from './stats.ts'
import { oldHpMultiplier } from './battle/stats.ts'
import type { LeagueProgress, Opponent, Team, TrainerDay } from './battle/types.ts'
import { BATTLE_LOG_LIMIT, GUARDS_PER_BATTLE } from './battle/types.ts'
import { hasWeeklyActivity, isoWeek, WEEKLY_HISTORY_LIMIT, weeklyCounters } from './weekly.ts'
import bundledDex from '../../data/pokedex.json' with { type: 'json' }
import buddyLines from '../../data/buddy-lines.json' with { type: 'json' }

const pokedex = bundledDex as Species[]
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
    (!Object.hasOwn(value, 'ivs') || validIvs(value.ivs)) &&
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

const difficulties = ['easy', 'normal', 'hard']

function validLeague(value: unknown): value is LeagueProgress {
  if (!record(value) || !integer(value.badges, 0, gymIds.length) || !integer(value.eliteWins, 0, 4) ||
      !integer(value.clears) || (value.badges < 8 && (value.eliteWins > 0 || value.clears > 0))) return false
  if (!value.clears) return !Object.hasOwn(value, 'lastClearWeek')
  const week = value.lastClearWeek
  return typeof week === 'string' && /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(week) && week <= isoWeek(week.slice(0, 4) + '-12-28')
}

function validBattleStats(member: Record<string, unknown>, species: Species, level: number) {
  const oldHp = (at: number) => Math.floor((30 + 2 * at) * oldHpMultiplier(species))
  if (Object.hasOwn(member, 'multiplier')) {
    return member.multiplier === oldHpMultiplier(species) && member.maxHp === oldHp(level) &&
      !['stats', 'ivs', 'category', 'legacyHpLevel'].some(key => Object.hasOwn(member, key))
  }
  if (!validIvs(member.ivs) || !Array.isArray(member.stats) || member.stats.length !== 6 ||
      member.category !== attackCategory(species)) return false
  const stats = statsFor(species, level, member.ivs), saved = member.stats
  if (!stats.every((n, i) => n === saved[i])) return false
  if (!Object.hasOwn(member, 'legacyHpLevel')) return member.maxHp === stats[0]
  const at = member.legacyHpLevel
  return integer(at, 1, level) && member.maxHp === oldHp(at) + stats[0] - statsFor(species, at, member.ivs)[0]
}

function validTeam(value: unknown, box: Record<string, unknown>, ally: boolean): value is Team {
  if (!record(value) || !Array.isArray(value.members) || value.members.length !== 3 ||
      !integer(value.active, 0, value.members.length - 1) || !integer(value.gauge, 0, 100) || typeof value.endured !== 'boolean' ||
      (Object.hasOwn(value, 'guardsLeft') && !integer(value.guardsLeft, 0, GUARDS_PER_BATTLE))) return false
  const participants = new Set<string>()
  for (const member of value.members) {
    if (!record(member) || !speciesId(member.speciesId) || !integer(member.level, 1, MAX_LEVEL) ||
        !integer(member.friendship, 0, 255) || !validShiny(member)) return false
    const species = pokedex[member.speciesId - 1], hp = member.maxHp
    const types = member.types
    if (member.name !== species.name || !integer(hp, 1) || !validBattleStats(member, species, member.level) ||
        !integer(member.hp, 0, hp) || !Array.isArray(types) ||
        types.length !== species.types.length || !species.types.every((t, i) => t === types[i])) return false
    if (ally) {
      if (typeof member.uid !== 'string' || !Object.hasOwn(box, member.uid) || participants.has(member.uid)) return false
      if ((Object.hasOwn(member, 'earnedExp') && !integer(member.earnedExp, 0, 3 * MAX_KO_EXP + 10)) ||
          (Object.hasOwn(member, 'levelsGained') && !integer(member.levelsGained, 0, member.level - 1))) return false
      participants.add(member.uid)
    } else if (Object.hasOwn(member, 'uid')) return false
  }
  return value.members[value.active].hp > 0 || value.members.every(member => member.hp === 0)
}

function shortText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
}

function validOpponent(opponent: unknown, day: string): opponent is Omit<Opponent, 'party'> {
  if (!record(opponent) || !shortText(opponent.id) || !shortText(opponent.name) || !shortText(opponent.className) ||
      !shortText(opponent.title) || !shortText(opponent.theme) || !caughtTypes.has(opponent.theme) ||
      !record(opponent.lines) || !shortText(opponent.lines.greeting) || !shortText(opponent.lines.victory) ||
      !shortText(opponent.lines.defeat) || (Object.hasOwn(opponent, 'badge') && !shortText(opponent.badge))) return false
  if (opponent.mode === 'trainer') return typeof opponent.difficulty === 'string' && difficulties.includes(opponent.difficulty) &&
    opponent.id === 'trainer/' + day + '/' + opponent.difficulty
  if (opponent.mode === 'gym') return gymIds.includes(opponent.id)
  if (opponent.mode === 'elite') return leagueRunIds.slice(0, 4).includes(opponent.id)
  return opponent.mode === 'champion' && opponent.id === leagueRunIds[4]
}

function validTrainerDay(daily: unknown): daily is TrainerDay {
  return record(daily) && validDate(daily.date) && record(daily.results) &&
    (!Object.hasOwn(daily, 'kos') || integer(daily.kos, 0, 9)) &&
    Object.entries(daily.results).every(([key, result]) => difficulties.includes(key) &&
      (result === 'won' || result === 'lost' || result === 'exhausted'))
}

function validBattleFields(state: Record<string, unknown>, box: Record<string, unknown>, nextId: number) {
  const credit = state.battleGaugeCredit, daily = state.trainerDay, league = state.league
  if ((Object.hasOwn(state, 'battleGauge') && !integer(state.battleGauge, 0, 100)) ||
      (Object.hasOwn(state, 'battleGaugeCredit') && (!record(credit) || !validDate(credit.date) ||
        !integer(credit.earned, 0, DAILY_GAUGE_CAP) || !integer(credit.tokens, 0, TOKENS_PER_GAUGE - 1))) ||
      (Object.hasOwn(state, 'trainerDay') && !validTrainerDay(daily)) ||
      (Object.hasOwn(state, 'league') && !validLeague(league))) return false
  if (!Object.hasOwn(state, 'battle')) return true
  const battle = state.battle
  if (!record(battle) || !shortText(battle.id) || !/^battle-[1-9]\d*$/.test(battle.id) ||
      !integer(Number(battle.id.slice(7)), 1, nextId - 1) || !validDate(battle.startedDay) ||
      !validOpponent(battle.opponent, battle.startedDay) || !integer(battle.rng, 0, 0xffffffff) ||
      !integer(battle.seq) || typeof battle.auto !== 'boolean' || !shortText(battle.lastLine) ||
      (battle.toolType !== null && (typeof battle.toolType !== 'string' || !caughtTypes.has(battle.toolType))) ||
      !validTeam(battle.ally, box, true) || !validTeam(battle.foe, box, false)) return false
  const allyAlive = battle.ally.members.some(member => member.hp > 0)
  const foeAlive = battle.foe.members.some(member => member.hp > 0)
  if (Object.hasOwn(battle, 'log') && (!Array.isArray(battle.log) || battle.log.length > BATTLE_LOG_LIMIT ||
      !battle.log.every(shortText))) return false
  if (Object.hasOwn(battle, 'reward')) {
    const r = battle.reward, won = battle.phase === 'won'
    if ((!won && battle.phase !== 'lost') || !record(r) || !integer(r.friendshipPerMember, 1, 2)) return false
    if (['totalExp','levelsGained','coinsLost'].some(key => Object.hasOwn(r, key))) {
      const cap = prizeFor(battle.opponent), members = battle.ally.members
      if (!integer(r.coins, 0, won ? cap : 0) || !integer(r.coinsLost, 0, won ? 0 : cap) ||
          !integer(r.expPerMember, 0, won ? 10 : 0) || r.friendshipPerMember !== (won ? 2 : 1) ||
          r.totalExp !== members.reduce((sum, p) => sum + (p.earnedExp ?? 0), 0) ||
          r.levelsGained !== members.reduce((sum, p) => sum + (p.levelsGained ?? 0), 0)) return false
    } else if (!integer(r.coins, 0, 100) || !integer(r.expPerMember, 1, 210)) return false
  }
  if (battle.phase === 'won') return allyAlive && !foeAlive
  if (battle.phase === 'lost') return !allyAlive && foeAlive
  const progress = { trainerDay: daily as TrainerDay | undefined, league: league as LeagueProgress | undefined }
  if (!allyAlive || !foeAlive || battle.ally.gauge !== state.battleGauge || lockReason(progress, battle.opponent, battle.startedDay)) return false
  if (battle.phase === 'intro') return [...battle.ally.members, ...battle.foe.members].every(member => member.hp === member.maxHp)
  return battle.phase === 'turn'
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
      (Object.hasOwn(value, 'settings') && (!record(value.settings) || Object.keys(value.settings).some(k => k !== 'weather' && k !== 'autoCatch') ||
        (Object.hasOwn(value.settings, 'autoCatch') && !validAutoCatch(value.settings.autoCatch)) ||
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
  if (!record(box) || !validDex(dex) || !ids(party) || party.length > 6 || !Array.isArray(eggs) || eggs.length > 3 ||
      !validBattleFields(value, box, nextId)) return false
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
      (Object.hasOwn(encounter, 'level') && !integer(encounter.level, 1, MAX_LEVEL)) ||
      (Object.hasOwn(encounter, 'weather') && !isWeather(encounter.weather)) ||
      (Object.hasOwn(encounter, 'timeOfDay') && !isTimeOfDay(encounter.timeOfDay)) ||
      (Object.hasOwn(encounter, 'hasThrown') && typeof encounter.hasThrown !== 'boolean') ||
      (Object.hasOwn(encounter, 'manual') && typeof encounter.manual !== 'boolean') ||
      (Object.hasOwn(encounter, 'throws') && !integer(encounter.throws)) ||
      !dex[encounter.speciesId] || !integer(encounter.expiresAt) || !integer(encounter.captureRate, 0, 255) || !validForm(encounter) ||
      (encounter.speciesId === 774 && encounter.captureRate !== (encounter.form === '코어의 모습' ? 255 : 30)))) return false
  return true
}
