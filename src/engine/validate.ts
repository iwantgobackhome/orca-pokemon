import { regionalForm, validAppearance } from './regional.ts'
import { EGG_TOKENS, MAX_LEVEL, nextLevelExp, STARTERS, validId } from './progression.ts'
import { legacyNextLevelExp } from './growth.ts'
import { autoCatchIssue } from './auto-catch.ts'
import { TOKENS_PER_ROLL, validThrowTiming } from './odds.ts'
import { TOOL_TYPES, toolGroups } from './tools.ts'
import { TOKENS_PER_TRAINING_TOOL } from './isekai/training.ts'
import { COIN_RULES, isBall, isConsumable, LEGACY_MAX_DAY_TOKENS, MAX_DAY_TOKENS } from './shop.ts'
import { isTimeOfDay, isWeather, validWeatherSettings } from './environment.ts'
import type { GameState, Species, WeeklyStats } from './types.ts'
import { guidePageCounts, isGuideId } from './guides.ts'
import { APPLIED_TRADE_LIMIT, isMegaStone, journalKinds } from './types.ts'
import { trainingStones } from './isekai/rewards.ts'
import { JOURNAL_LIMIT } from './journal.ts'
import { achievementById } from './achievements.ts'
import { validResearchDefinition } from './research.ts'
import { DAILY_PICKUPS } from './friendship.ts'
import { DAILY_GAUGE_CAP, TOKENS_PER_GAUGE } from './battle/gauge.ts'
import { gymIds, isLeagueRun, leagueRunIds, lockReason, lossCapFor, prizeFor, weeklyLegends } from './battle/opponents.ts'
import { allLegendsDefeated, finalLegendId, validLegendTrio } from './battle/legends.ts'
import { ANONYMOUS, AMBUSH_TIERS, AMBUSH_TOLL_CAP, encryptedMembers, validAmbushTier } from './battle/anonymous.ts'
import agents from '../../data/anonymous.json' with { type: 'json' }
import { DAILY_KO_COUNT_CAP, MAX_KO_EXP } from './battle/experience.ts'
import { attackCategory, statsFor, validIvs } from './stats.ts'
import { speciesIndex } from './evolution.ts'
import { oldHpMultiplier } from './battle/stats.ts'
import { validSource, validPending } from './receipts.ts'
import { validReceipt, validMask } from './receipt-types.ts'
import { ARCEUS_ID, arceusTypePool } from './battle/matchup.ts'
import type { LeagueProgress, LegendProgress, Opponent, Team, TrainerDay } from './battle/types.ts'
import { BATTLE_LOG_LIMIT, GUARDS_PER_BATTLE } from './battle/types.ts'
import { canTrace, legacyAbility, speciesAbility, stageKeys } from './battle/abilities.ts'
import { battleSpecies, megaForm, validBoundStones } from './battle/mega.ts'
import { HALL_PRIZE, hallUid, validHallAttempt, validHallParty } from './battle/hall.ts'
import { validLook } from '../multiplayer/look.ts'
import { formData, formSpecies } from './battle/forms.ts'
import { hasWeeklyActivity, isoWeek, WEEKLY_HISTORY_LIMIT, weeklyCounters } from './weekly.ts'
import bundledDex from '../../data/pokedex.json' with { type: 'json' }
import buddyLines from '../../data/buddy-lines.json' with { type: 'json' }
import legends from '../../data/legends.json' with { type: 'json' }

const pokedex = bundledDex as Species[]
const candyFamilies = new Set(pokedex.filter(species => species.baseStage).map(species => String(species.id)))
const caughtTypes = new Set(pokedex.flatMap(species => species.types))
const legendIds = new Set(legends.filter(row => row.pair !== undefined).map(row => row.id))
const weeklyFields = new Set<string>(['week', 'tools', ...weeklyCounters, 'activeDays', 'topTypes', 'bestCatch'])
const MAX_DATE_MS = 8_640_000_000_000_000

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

function issuedId(key: unknown, prefix: string, nextId: number): key is string {
  if (typeof key !== 'string' || !key.startsWith(prefix)) return false
  const index = Number(key.slice(prefix.length))
  return integer(index, 1, nextId - 1) && key === prefix + index
}

function ids(value: unknown, limit = Infinity): value is string[] {
  if (!Array.isArray(value) || value.length > limit) return false
  const seen = new Set<string>()
  for (const id of value) {
    if (!validId(id) || seen.has(id)) return false
    seen.add(id)
  }
  return true
}

function validForm(value: Record<string, unknown>, species = pokedex[Number(value.speciesId) - 1]): boolean {
  // Only Minior already required a form in older signed saves.
  if (value.form === undefined) return species?.id !== 774
  return !!species && validAppearance(species, value.form)
}

function validShiny(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'shiny') || typeof value.shiny === 'boolean'
}

function validDex(value: unknown): value is GameState['dex'] {
  return record(value) && Object.entries(value).every(([key, mark]) => speciesId(Number(key)) &&
    key === String(Number(key)) && (mark === 'seen' || mark === 'caught'))
}

function hasOnly(value: unknown, keys: string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).every(key => keys.includes(key))
}

function validList(value: unknown, valid: (entry: unknown) => boolean, limit = Infinity): boolean {
  if (!Array.isArray(value) || value.length > limit) return false
  for (const entry of value) if (!valid(entry)) return false
  return true
}

function isekaiMap(value: unknown) {
  return value === 'forest' || value === 'coast' || value === 'cavern' || value === 'snowfield' || value === 'volcano'
}


function validInput(value: unknown) {
  if (!hasOnly(value, ['turn', 'kind', 'amount']) || !integer(value.turn)) return false
  if (value.kind === 'focus') return !('amount' in value) ||
    (typeof value.amount === 'number' && value.amount > 0 && value.amount <= 100)
  return !('amount' in value) && (value.kind === 'success' || value.kind === 'failure')
}

function validLaunch(value: unknown) {
  return hasOnly(value, ['speciesId', 'level', 'ivs', 'attempt', 'form']) && speciesId(value.speciesId) &&
    (!('form' in value) || validAppearance(pokedex[value.speciesId - 1], value.form)) &&
    integer(value.level, 1, MAX_LEVEL) && validIvs(value.ivs) && integer(value.attempt)
}

function validMoment(value: unknown) {
  return hasOnly(value, ['turn', 'floor', 'kind', 'speciesId', 'text']) && integer(value.turn) && integer(value.floor, 1) &&
    typeof value.kind === 'string' && ['enter', 'battle', 'treasure', 'crisis', 'boss', 'clear', 'faint', 'recall'].includes(value.kind) &&
    (!('speciesId' in value) || speciesId(value.speciesId)) && shortText(value.text)
}

function validFootprint(value: unknown) {
  return hasOnly(value, ['mapId', 'seed', 'startedAt', 'endedAt', 'outcome', 'floor', 'turns', 'inputs', 'moments', 'stone', 'launch']) &&
    (!('launch' in value) || validLaunch(value.launch)) &&
    isekaiMap(value.mapId) && integer(value.seed) && integer(value.startedAt, 0, MAX_DATE_MS) &&
    integer(value.endedAt, value.startedAt, MAX_DATE_MS) && integer(value.floor, 1) && integer(value.turns) &&
    (value.outcome === 'clear' || value.outcome === 'faint' || value.outcome === 'recall') &&
    validList(value.inputs, validInput) && validList(value.moments, validMoment, 30) && (!('stone' in value) || isMegaStone(value.stone))
}

// The caller has already checked the box, party and battle shapes.
function isekaiIssue(value: unknown, box: GameState['box'], party: string[], battle: GameState['battle']) {
  if (!hasOnly(value, ['runs', 'attempts', 'guideSeen', 'pendingChoice'])) return 'isekai'
  if (!Array.isArray(value.runs) || value.runs.length > 2) return 'isekai.runs'
  const activeBattle = battle?.phase === 'intro' || battle?.phase === 'turn' ? battle : null
  const seen = new Set<string>()
  for (const [i, run] of value.runs.entries()) {
    const path = 'isekai.runs[' + i + ']'
    if (!hasOnly(run, ['uid', 'mapId', 'seed', 'startedAt', 'attempt', 'turns', 'budget', 'tokenRemainder', 'focus', 'inputs', 'resting', 'launch'])) return path
    if ('launch' in run && !validLaunch(run.launch)) return path + '.launch'
    const uid = run.uid
    if (typeof uid !== 'string' || !Object.hasOwn(box, uid) || box[uid].encrypted || party.includes(uid) || seen.has(uid) ||
        activeBattle?.ally.members.some(member => member.uid === uid)) return path + '.uid'
    seen.add(uid)
    if (!isekaiMap(run.mapId)) return path + '.mapId'
    for (const key of ['seed', 'attempt', 'turns', 'budget']) if (!integer(run[key])) return path + '.' + key
    if ('tokenRemainder' in run && !integer(run.tokenRemainder, 0, TOKENS_PER_TRAINING_TOOL - 1)) return path + '.tokenRemainder'
    if (!integer(run.startedAt, 0, MAX_DATE_MS)) return path + '.startedAt'
    if (typeof run.focus !== 'number' || !(run.focus >= 0 && run.focus <= 100)) return path + '.focus'
    if (!validList(run.inputs, validInput)) return path + '.inputs'
    if (typeof run.resting !== 'boolean') return path + '.resting'
  }
  if (!record(value.attempts) || !Object.entries(value.attempts).every(([key, count]) => {
    const [uid, mapId, extra] = key.split(':')
    return extra === undefined && Object.hasOwn(box, uid) && isekaiMap(mapId) && integer(count)
  })) return 'isekai.attempts'
  if ('guideSeen' in value && !ids(value.guideSeen)) return 'isekai.guideSeen'
  if ('pendingChoice' in value) {
    const choice = value.pendingChoice
    if (!hasOnly(choice, ['uid', 'options']) || typeof choice.uid !== 'string' || !Object.hasOwn(box, choice.uid) ||
        !ids(choice.options, 2) || choice.options.length !== 2 || !choice.options.every(isMegaStone)) return 'isekai.pendingChoice'
    const member = (box as GameState['box'])[choice.uid]
    if (!choice.options.every(stone => trainingStones(member.speciesId, member.form).includes(stone))) return 'isekai.pendingChoice'
  }
  return null
}

export function pokemonFieldIssue(value: Record<string, unknown>, uid: string, species?: Species, legacyExp = false) {
  if (value.uid !== uid) return 'uid'
  if ('receipt' in value && !validReceipt(value.receipt)) return 'receipt'
  if ('capMask' in value && !validMask(value.capMask)) return 'capMask'
  if ('pendingBirth' in value && (!validPending(value.pendingBirth) || 'receipt' in value || value.pendingBirth.caughtAt !== value.caughtAt)) return 'pendingBirth'
  if (Object.hasOwn(value, 'battleForm')) return 'battleForm'
  if (!speciesId(value.speciesId)) return 'speciesId'
  if (!validForm(value, species)) return 'form'
  if (!validShiny(value)) return 'shiny'
  if ('megaStones' in value && !validBoundStones(value.speciesId, value.megaStones, value.form)) return 'megaStones'
  if ('footprints' in value && !validList(value.footprints, validFootprint, 10)) return 'footprints'
  if ('pendingMegaClears' in value && (!integer(value.pendingMegaClears, 1, 2) ||
      trainingStones(value.speciesId, value.form).length !== 2 || (Array.isArray(value.megaStones) && value.megaStones.length))) return 'pendingMegaClears'
  if (Object.hasOwn(value, 'ball') && !isBall(value.ball)) return 'ball'
  if (Object.hasOwn(value, 'ivs') && !validIvs(value.ivs)) return 'ivs'
  if (!integer(value.level, 1, MAX_LEVEL)) return 'level'
  const needed = legacyExp ? legacyNextLevelExp(value.level) : nextLevelExp(value.level, value.speciesId)
  if (!integer(value.exp, 0, value.level === MAX_LEVEL ? 0 : needed - 1)) return 'exp'
  if (!integer(value.friendship, 0, 255)) return 'friendship'
  if (!integer(value.partyExpRemainder, 0, 9)) return 'partyExpRemainder'
  if ('encrypted' in value && (!record(value.encrypted) || !integer(value.encrypted.takenAt) || Object.keys(value.encrypted).length !== 1)) return 'encrypted'
  if (Object.hasOwn(value, 'origin')) {
    const origin = value.origin
    if (!record(origin)) return 'origin'
    if (!shortText(origin.trainer) || !origin.trainer.trim()) return 'origin.trainer'
    if (!integer(origin.tradedAt, 0, MAX_DATE_MS)) return 'origin.tradedAt'
  }
  if (!integer(value.caughtAt)) return 'caughtAt'
  return null
}

function workIssue(value: unknown) {
  if (!record(value) || Object.keys(value).some(k => !['startedAt', 'lastAt', 'lastToolAt', 'notice'].includes(k))) return 'workActivity'
  if (!integer(value.startedAt)) return 'workActivity.startedAt'
  if (!integer(value.lastAt, value.startedAt)) return 'workActivity.lastAt'
  if (Object.hasOwn(value, 'lastToolAt') && !integer(value.lastToolAt, 0, value.lastAt)) return 'workActivity.lastToolAt'
  if (!Object.hasOwn(value, 'notice')) return null
  const notice = value.notice
  if (!record(notice) || Object.keys(notice).some(k => !['kind', 'at', 'index'].includes(k))) return 'workActivity.notice'
  if (typeof notice.kind !== 'string' || !['firstToolOfDay', 'idleReturn', 'thinking', 'tokenMilestone'].includes(notice.kind)) return 'workActivity.notice.kind'
  if (!integer(notice.at, value.startedAt, value.lastAt)) return 'workActivity.notice.at'
  if (Object.hasOwn(notice, 'index') && !integer(notice.index, 0, 3)) return 'workActivity.notice.index'
  return null
}

function validBuddyCue(value: unknown) {
  if (!record(value) || Object.keys(value).some(k => k !== 'key' && k !== 'index') ||
      typeof value.key !== 'string' || !Object.hasOwn(buddyLines, value.key)) return false
  const groups = buddyLines[value.key as keyof typeof buddyLines]
  return integer(value.index, 0, Math.max(...Object.values(groups).map(group => group.length)) - 1)
}

function resultIssue(value: unknown) {
  if (value === null) return null
  if (!record(value)) return 'lastResult'
  if (!validId(value.kind)) return 'lastResult.kind'
  if (Object.hasOwn(value, 'ambushToll') && !integer(value.ambushToll, 0, AMBUSH_TOLL_CAP)) return 'lastResult.ambushToll'
  if (typeof value.message !== 'string' || !value.message.length) return 'lastResult.message'
  if (!validShiny(value)) return 'lastResult.shiny'
  if (Object.hasOwn(value, 'at') && !integer(value.at)) return 'lastResult.at'
  if (Object.hasOwn(value, 'researchBonus') && typeof value.researchBonus !== 'boolean') return 'lastResult.researchBonus'
  if (Object.hasOwn(value, 'buddyCue') && !validBuddyCue(value.buddyCue)) return 'lastResult.buddyCue'
  const hasRoll = ['ball', 'chance', 'timing'].some(k => Object.hasOwn(value, k))
  if (hasRoll || ['caught', 'fled', 'missed'].includes(value.kind)) {
    if (!isBall(value.ball)) return 'lastResult.ball'
    if (!validThrowTiming(value.timing)) return 'lastResult.timing'
    if (value.ball === 'masterBall') {
      if (value.kind === 'fled' || value.kind === 'missed') return 'lastResult.kind'
      if (value.chance !== 1) return 'lastResult.chance'
    } else if (!(typeof value.chance === 'number' && value.chance >= 0 && value.chance <= 0.95)) return 'lastResult.chance'
  }
  return null
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const day = new Date(value + 'T00:00:00Z')
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
}

function validJournal(value: unknown) {
  if (!Array.isArray(value) || value.length > JOURNAL_LIMIT) return false
  for (const entry of value) {
    if (!record(entry) || !integer(entry.at, 0, MAX_DATE_MS) ||
        !journalKinds.some(kind => kind === entry.kind) || !validShiny(entry) || ('form' in entry && !validForm(entry)) ||
        (Object.hasOwn(entry, 'speciesId') && !speciesId(entry.speciesId)) ||
        ((entry.kind === 'encrypted' || entry.kind === 'decrypted') && !speciesId(entry.speciesId)) ||
        (Object.hasOwn(entry,'keyPrice') && (entry.kind !== 'decrypted' || !integer(entry.keyPrice,1,
          (ANONYMOUS.baseRansom + MAX_LEVEL * ANONYMOUS.perLevel) * ANONYMOUS.maxMultiplier * ANONYMOUS.shinyMultiplier))) ||
        (entry.kind === 'ambush.expired' ? !integer(entry.toll, 0, AMBUSH_TOLL_CAP) : Object.hasOwn(entry, 'toll')) ||
        (entry.kind === 'achievement' ? typeof entry.achievementId !== 'string' || !achievementById.has(entry.achievementId) : Object.hasOwn(entry, 'achievementId')) ||
        (entry.kind === 'achievement.claim' ? !integer(entry.claimCount, 1, achievementById.size) : Object.hasOwn(entry, 'claimCount')) ||
        Object.keys(entry).some(k => !['at', 'kind', 'speciesId', 'form', 'shiny', 'toll', 'keyPrice', 'achievementId', 'claimCount'].includes(k))) return false
  }
  return true
}

function validIsoWeek(week: unknown): week is string {
  return typeof week === 'string' && /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(week) &&
    week <= isoWeek(week.slice(0, 4) + '-12-28')
}

function validToolBaseline(value: unknown) {
  if (!record(value) || Object.keys(value).length !== toolGroups.length) return false
  let sum = 0
  for (const group of toolGroups) {
    const share = value[group]
    if (typeof share !== 'number' || !Number.isFinite(share) || share < 0 || share > 1) return false
    sum += share
  }
  return Math.abs(sum - 1) < 1e-9
}

function validWeek(value: unknown): value is WeeklyStats {
  if (!record(value) || Object.keys(value).some(k => !weeklyFields.has(k))) return false
  const {week, catches, shinies, tools, topTypes, activeDays} = value
  if (!validIsoWeek(week) || !weeklyCounters.every(k => integer(value[k])) ||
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

function weeklyIssue(state: Record<string, unknown>) {
  const current = state.weekly
  if (Object.hasOwn(state, 'weekly') && !validWeek(current)) return 'weekly'
  if (!Object.hasOwn(state, 'weeklyHistory')) return null
  const history = state.weeklyHistory
  if (!Array.isArray(history) || history.length > WEEKLY_HISTORY_LIMIT) return 'weeklyHistory'
  let previous = ''
  for (const [index, entry] of history.entries()) {
    if (!validWeek(entry) || !hasWeeklyActivity(entry) || entry.week <= previous) return 'weeklyHistory[' + index + ']'
    previous = entry.week
  }
  return !previous || (record(current) && typeof current.week === 'string' && previous < current.week) ? null : 'weekly.week'
}

function walletIssue(value: unknown) {
  if (!record(value)) return 'wallet'
  if (!integer(value.balance)) return 'wallet.balance'
  if (!integer(value.purchaseSeq)) return 'wallet.purchaseSeq'
  if (Object.hasOwn(value, 'dailySilverCaps')) {
    const daily = value.dailySilverCaps
    if (!hasOnly(daily, ['date', 'count']) || !validDate(daily.date) || !integer(daily.count, 0, 1))
      return 'wallet.dailySilverCaps'
  }
  const legacy = !Object.hasOwn(value, 'laterTokensPerCoin')
  if (!legacy && value.laterTokensPerCoin !== COIN_RULES.laterTokensPerCoin) return 'wallet.laterTokensPerCoin'
  if (!integer(value.dayTokens, 0, legacy ? LEGACY_MAX_DAY_TOKENS : MAX_DAY_TOKENS)) return 'wallet.dayTokens'
  return validDate(value.date) ? null : 'wallet.date'
}

function researchIssue(value: unknown) {
  if (!record(value)) return 'research'
  if (!validDate(value.date)) return 'research.date'
  if (typeof value.bonusClaimed !== 'boolean') return 'research.bonusClaimed'
  if (!Array.isArray(value.tasks) || value.tasks.length !== 3) return 'research.tasks'
  const kinds = new Set<string>()
  for (const [i, task] of value.tasks.entries()) {
    const path = 'research.tasks[' + i + ']'
    if (!record(task)) return path
    if (typeof task.kind !== 'string' || kinds.has(task.kind)) return path + '.kind'
    if (task.id !== value.date + '/' + task.kind) return path + '.id'
    if (!integer(task.target, 1)) return path + '.target'
    if (!record(task.params) || !validResearchDefinition(task.kind, task.params, task.target)) return path + '.params'
    if (!integer(task.progress, 0, task.target)) return path + '.progress'
    if (typeof task.claimed !== 'boolean' || (task.claimed && task.progress !== task.target) ||
        (value.bonusClaimed && !task.claimed)) return path + '.claimed'
    kinds.add(task.kind)
  }
  return null
}

function validBaseline(value: unknown, hasWallet: boolean) {
  if (integer(value)) return true
  return hasWallet && Array.isArray(value) && integer(value[0]) &&
    (value.length === 1 || (value.length === 2 && integer(value[1]) && value[1] > value[0]))
}

const difficulties = ['easy', 'normal', 'hard']

function validLeague(value: unknown, party: unknown): value is LeagueProgress {
  if (!record(value) || !integer(value.badges, 0, gymIds.length) || !integer(value.eliteWins, 0, 4) ||
      !integer(value.clears) || (value.badges < 8 && (value.eliteWins > 0 || value.clears > 0))) return false
  if ('roster' in value && (value.badges !== 8 || !Array.isArray(value.roster) || value.roster.length < 3 ||
      value.roster.length > 6 || new Set(value.roster).size !== value.roster.length || !Array.isArray(party) ||
      !value.roster.every(uid => typeof uid === 'string' && party.includes(uid)))) return false
  if (!value.clears) return !Object.hasOwn(value, 'lastClearWeek')
  return validIsoWeek(value.lastClearWeek)
}

function validLegend(value: unknown): value is LegendProgress {
  if (!record(value) || Object.keys(value).some(k => !['week', 'beaten', 'defeated', 'finalDefeated'].includes(k)) ||
      !validIsoWeek(value.week)) return false
  const { beaten, defeated } = value
  const pair = weeklyLegends(value.week)
  return Array.isArray(defeated) && defeated.length <= legendIds.size && new Set(defeated).size === defeated.length &&
    defeated.every(id => legendIds.has(id)) && (!('finalDefeated' in value) || (value.finalDefeated === true && allLegendsDefeated(defeated))) &&
    Array.isArray(beaten) && beaten.length <= pair.length + 1 && new Set(beaten).size === beaten.length &&
    beaten.every(id => id === finalLegendId ? value.finalDefeated === true : defeated.includes(id) && pair.some(row => row.id === id))
}

function fighterStatsIssue(member: Record<string, unknown>, species: Species, level: number) {
  // A resumed pre-stat battle keeps its original HP offset through every evolution.
  let origin = species
  if (Object.hasOwn(member, 'legacyHpSpeciesId')) {
    const stage = speciesIndex(pokedex).wildStages.get(species.id)?.find(s => s.species.id === member.legacyHpSpeciesId)
    if (!stage || stage.species.id === species.id || !Object.hasOwn(member, 'legacyHpLevel')) return 'legacyHpSpeciesId'
    origin = stage.species
  }
  const oldHp = (at: number) => Math.floor((30 + 2 * at) * oldHpMultiplier(origin))
  if (Object.hasOwn(member, 'multiplier')) {
    if (member.multiplier !== oldHpMultiplier(species)) return 'multiplier'
    if (member.maxHp !== oldHp(level)) return 'maxHp'
    return ['stats', 'ivs', 'category', 'legacyHpLevel'].find(key => Object.hasOwn(member, key)) ?? null
  }
  if (!validIvs(member.ivs)) return 'ivs'
  const current = formSpecies(species, member.battleForm as number | undefined)
  if (member.category !== attackCategory(current)) return 'category'
  const saved = member.stats, stats = statsFor(current, level, member.ivs)
  if (!Array.isArray(saved) || saved.length !== 6 || !stats.every((n, i) => n === saved[i])) return 'stats'
  if (!Object.hasOwn(member, 'legacyHpLevel')) return member.maxHp === stats[0] ? null : 'maxHp'
  const at = member.legacyHpLevel
  if (!integer(at, 1, level)) return 'legacyHpLevel'
  return member.maxHp === oldHp(at) + stats[0] - statsFor(origin, at, member.ivs)[0] ? null : 'maxHp'
}

// Pending invitations and their reserves retain the IVs rolled when the raid was issued.
const previousAmbushIvRanges = { low: [5,25], mid: [10,31], high: [16,31] } as const

function anonymousIssue(value: unknown, box: Record<string, unknown>, nextId: number) {
  if (!record(value) || !integer(value.wins) || !integer(value.losses) || 'hostages' in value ||
      ('coordinates' in value && !integer(value.coordinates, 0, ANONYMOUS.coordinates))) return 'anonymous'
  if (!Object.hasOwn(value, 'ambush')) return null
  const a = value.ambush
  if (!record(a) || !issuedId(a.id, 'ambush-', nextId) || !integer(a.expiresAt) ||
      !integer(a.agent, 0, agents.agents.length - 1) || !Array.isArray(a.party) ||
      !integer(a.party.length, 1, ANONYMOUS.teamSize)) return 'anonymous.ambush'
  const theme = agents.types[a.agent % agents.types.length]
  const tier = 'tier' in a ? a.tier : 'high'
  if (!validAmbushTier(tier)) return 'anonymous.ambush.tier'
  const ivRanges = [AMBUSH_TIERS[tier].ivRange, previousAmbushIvRanges[tier]]
  const validAgentIvs = (ivs: unknown) => validIvs(ivs) && ivRanges.some(([min, max]) => ivs.every(iv => iv >= min && iv <= max))
  const validAgent = (p: unknown) => record(p) && speciesId(p.speciesId) && pokedex[p.speciesId - 1].types.includes(theme) &&
    integer(p.level, 1, MAX_LEVEL) && validShiny(p) && validForm(p) && !Object.hasOwn(p, 'uid') &&
    (!Object.hasOwn(p, 'friendship') || integer(p.friendship, 0, 255)) && (!Object.hasOwn(p, 'ivs') ||
    validAgentIvs(p.ivs))
  const captives = encryptedMembers(box as GameState['box'])
  if (a.party.length < captives.length || !a.party.every((p, i) => {
    const h = captives[i]
    if (!h) return validAgent(p)
    return record(p) && ['uid','speciesId','level','form','shiny','friendship'].every(key => p[key] === h[key as keyof typeof h]) &&
      validIvs(p.ivs) && (!h.ivs || (validIvs(h.ivs) && h.ivs.every((iv, j) => iv === (p.ivs as number[])[j])))
  })) return 'anonymous.ambush.party'
  if (Object.hasOwn(a, 'reserves')) {
    if (!Array.isArray(a.reserves) || a.reserves.length !== captives.length || !a.reserves.every(validAgent)) return 'anonymous.ambush.reserves'
  }
  return null
}

function teamIssue(value: unknown, box: Record<string, unknown>, side: 'ally' | 'foe',
    battle: Record<string, unknown>, anonymous?: GameState['anonymous']) {
  const path = 'battle.' + side
  if (!record(value)) return path
  if (!Array.isArray(value.members) || !integer(value.members.length, side === 'foe' && anonymous ? 1 : 3, 3)) return path + '.members'
  if (!integer(value.active, 0, value.members.length - 1)) return path + '.active'
  if (!integer(value.gauge, 0, 100)) return path + '.gauge'
  if (typeof value.endured !== 'boolean') return path + '.endured'
  if (Object.hasOwn(value, 'guardsLeft') && !integer(value.guardsLeft, 0, GUARDS_PER_BATTLE)) return path + '.guardsLeft'
  if (Object.hasOwn(value, 'publicCharge') && !integer(value.publicCharge, 0, value.gauge)) return path + '.publicCharge'
  const participants = new Set<string>()
  for (const [i, member] of value.members.entries()) {
    const p = path + '.members[' + i + ']'
    if (!record(member)) return p
    if (!speciesId(member.speciesId)) return p + '.speciesId'
    const form = 'mega' in member ? megaForm(member.speciesId, member.mega, member.form) : undefined
    if ('mega' in member && (!form || battle.phase !== 'turn' || 'multiplier' in member)) return p + '.mega'
    if (form && side === 'foe' && (!record(battle.opponent) || (battle.opponent.mode === 'hall' ?
        !record(battle.hall) || !Array.isArray(battle.hall.stones) || !battle.hall.stones[i]?.includes(form.stone) :
        battle.opponent.mode !== 'legend' || battle.opponent.signatureMega !== member.speciesId || form.stone !== 'mega'))) return p + '.mega'
    const expectedAbility = speciesAbility(member.speciesId, form?.stone, member.form)
    if ('traced' in member && (member.traced !== true || expectedAbility !== 'trace' || typeof member.ability !== 'string' || !canTrace(member.ability))) return p + '.traced'
    if (!member.traced && (form || 'ability' in member) && member.ability !== expectedAbility &&
        (regionalForm(pokedex[member.speciesId - 1], member.form) || member.ability !== legacyAbility(member.speciesId, form?.stone, member.form))) return p + '.ability'
    if ('proteanType' in member && (member.ability !== 'protean' || !Array.isArray(member.types) || !member.types.includes(member.proteanType))) return p + '.proteanType'
    if ('status' in member && !['burn','poison','paralysis'].includes(String(member.status))) return p + '.status'
    for (const key of stageKeys) {
      if (key in member && !integer(member[key], -6, 6)) return p + '.' + key
    }
    for (const key of ['flashFire','absorbUsed']) {
      if (key in member && typeof member[key] !== 'boolean') return p + '.' + key
    }
    if (!integer(member.level, 1, MAX_LEVEL)) return p + '.level'
    if (!integer(member.friendship, 0, 255)) return p + '.friendship'
    if (!validShiny(member)) return p + '.shiny'
    if ('form' in member && !validForm(member)) return p + '.form'
    const species = battleSpecies(pokedex[member.speciesId - 1], member.mega, member.form), hp = member.maxHp, types = member.types
    if ('battleForm' in member && (!integer(member.battleForm) || !formData(species.id, member.battleForm))) return p + '.battleForm'
    if (member.battleForm === 10178 && member.form !== '가라르의 모습' ||
        member.battleForm === 10017 && member.form === '가라르의 모습') return p + '.battleForm'
    if (member.name !== species.name) return p + '.name'
    if (!integer(hp, 1)) return p + '.maxHp'
    const stats = fighterStatsIssue(member, species, member.level)
    if (stats) return p + '.' + stats
    if (!integer(member.hp, 0, hp)) return p + '.hp'
    const expectedTypes = formSpecies(species, member.battleForm as number | undefined).types
    if (!Array.isArray(types) || types.length !== expectedTypes.length || !expectedTypes.every((t, i) => t === types[i])) return p + '.types'
    if (side === 'ally') {
      if (typeof member.uid !== 'string' || !Object.hasOwn(box, member.uid) || participants.has(member.uid)) return p + '.uid'
      if ((box as GameState['box'])[member.uid].encrypted &&
          !(anonymous && battle.phase === 'lost' && record(battle.reward) && battle.reward.stolen === member.uid)) return p + '.uid'
      if (Object.hasOwn(member, 'earnedExp') && !integer(member.earnedExp, 0, 3 * MAX_KO_EXP)) return p + '.earnedExp'
      if (Object.hasOwn(member, 'levelsGained') && !integer(member.levelsGained, 0, member.level - 1)) return p + '.levelsGained'
      participants.add(member.uid)
    } else if (Object.hasOwn(member, 'uid')) {
      const uid = member.uid
      if (!anonymous || typeof uid !== 'string' || !Object.hasOwn(box, uid) || participants.has(uid)) return p + '.uid'
      const captive = (box as GameState['box'])[uid]
      if (battle.phase === 'turn' || battle.phase === 'intro') {
        if (!captive?.encrypted || captive.speciesId !== member.speciesId || captive.level !== member.level || captive.form !== member.form ||
            captive.shiny !== member.shiny || captive.friendship !== member.friendship || !validIvs(member.ivs) ||
            captive.ivs?.some((iv, j) => iv !== (member.ivs as number[])[j])) return p + '.uid'
      }
      participants.add(uid)
    }
  }
  // All roster types now match the catalog. The derived pool enforces known names,
  // normal first, unique teammate types in order, and at most five entries.
  const members = value.members as Team['members']
  for (const [i, member] of members.entries()) {
    if (!Object.hasOwn(member, 'typePool') && !Object.hasOwn(member, 'activeType')) continue
    const p = path + '.members[' + i + ']'
    const pool = member.typePool
    if (member.speciesId !== ARCEUS_ID || !Array.isArray(pool)) return p + '.typePool'
    const expected = arceusTypePool(members, i)
    if (pool.length !== expected.length || !expected.every((type, index) => pool[index] === type)) return p + '.typePool'
    if (typeof member.activeType !== 'string' || !pool.includes(member.activeType)) return p + '.activeType'
  }
  if (members[value.active].hp > 0 || members.every(member => member.hp === 0)) return null
  if (side === 'ally' && battle.phase === 'turn' && battle.auto === false && members.filter(member => member.hp > 0).length > 1) return null
  return path + '.active'
}

function shortText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
}

function validOpponent(opponent: unknown, day: string, nextId: number): opponent is Omit<Opponent, 'party'> {
  if (!record(opponent) || !shortText(opponent.id) || !shortText(opponent.name) || !shortText(opponent.className) ||
      !shortText(opponent.title) || !shortText(opponent.theme) || !caughtTypes.has(opponent.theme) ||
      !record(opponent.lines) || !shortText(opponent.lines.greeting) || !shortText(opponent.lines.victory) ||
      !shortText(opponent.lines.defeat) || (Object.hasOwn(opponent, 'badge') && !shortText(opponent.badge))) return false
  if ('tier' in opponent && (opponent.mode !== 'anonymous' || !validAmbushTier(opponent.tier))) return false
  if ('signatureMega' in opponent && (opponent.mode !== 'legend' || !speciesId(opponent.signatureMega))) return false
  if (opponent.mode === 'hall') return hallUid(opponent.id) && validLook(opponent.look)
  if (opponent.mode === 'trainer') return typeof opponent.difficulty === 'string' && difficulties.includes(opponent.difficulty) &&
    opponent.id === 'trainer/' + day + '/' + opponent.difficulty
  if (opponent.mode === 'gym') return gymIds.includes(opponent.id)
  if (opponent.mode === 'anonymous') {
    const index = agents.agents.findIndex(a => a.name === opponent.name)
    const lines = agents.agents[index]?.lines
    return issuedId(opponent.id, 'anonymous/ambush-', nextId) && opponent.title === agents.title && opponent.className === agents.className &&
      opponent.theme === agents.types[index % agents.types.length] && !!lines &&
      opponent.lines.greeting === lines.greeting && opponent.lines.victory === lines.victory && opponent.lines.defeat === lines.defeat
  }
  if (opponent.mode === 'legend') return opponent.id === finalLegendId || weeklyLegends(isoWeek(day)).some(row => row.id === opponent.id)
  if (opponent.mode === 'elite') return leagueRunIds.slice(0, 4).includes(opponent.id)
  return opponent.mode === 'champion' && opponent.id === leagueRunIds[4]
}

function validTrainerDay(daily: unknown): daily is TrainerDay {
  return record(daily) && validDate(daily.date) && record(daily.results) &&
    (!Object.hasOwn(daily, 'kos') || integer(daily.kos, 0, DAILY_KO_COUNT_CAP)) &&
    Object.entries(daily.results).every(([key, result]) => difficulties.includes(key) &&
      (result === 'won' || result === 'lost' || result === 'exhausted'))
}

function battleIssue(state: Record<string, unknown>, box: Record<string, unknown>, nextId: number) {
  const credit = state.battleGaugeCredit, daily = state.trainerDay, league = state.league
  if (Object.hasOwn(state, 'battleGauge') && !integer(state.battleGauge, 0, 100)) return 'battleGauge'
  if (Object.hasOwn(state, 'battleGaugeCredit')) {
    if (!record(credit)) return 'battleGaugeCredit'
    if (!validDate(credit.date)) return 'battleGaugeCredit.date'
    if (!integer(credit.earned, 0, DAILY_GAUGE_CAP)) return 'battleGaugeCredit.earned'
    if (!integer(credit.tokens, 0, TOKENS_PER_GAUGE - 1)) return 'battleGaugeCredit.tokens'
  }
  if (Object.hasOwn(state, 'trainerDay') && !validTrainerDay(daily)) return 'trainerDay'
  if (Object.hasOwn(state, 'league') && !validLeague(league, state.party)) return 'league'
  if ('hall' in state) {
    const h = state.hall
    if (!hasOnly(h, ['candidate','pending','seen'])) return 'hall'
    if ('candidate' in h && (!hasOnly(h.candidate,['account','clears','party','keyStone','proofs']) ||
        !hallUid(h.candidate.account) || !integer(h.candidate.clears,1) || h.candidate.clears !== (league as LeagueProgress)?.clears ||
        typeof h.candidate.keyStone !== 'boolean' || !validHallParty(h.candidate.party) ||
        'proofs' in h.candidate && (!Array.isArray(h.candidate.proofs) || h.candidate.proofs.length!==h.candidate.party.length ||
          !h.candidate.proofs.every(p=>hasOnly(p,['uid','caughtAt','receipt','capMask']) && typeof p.uid==='string' && /^p-[0-9]+$/.test(p.uid) && integer(p.caughtAt) && (p.receipt===undefined || validReceipt(p.receipt)) && (p.capMask===undefined || validMask(p.capMask)))))) return 'hall.candidate'
    if ('pending' in h && (!Array.isArray(h.pending) || !h.pending.every(p => validHallAttempt(p) &&
        'won' in p && typeof p.won === 'boolean') || new Set(h.pending.map(p => p.attempt)).size !== h.pending.length)) return 'hall.pending'
    if ('seen' in h && (!hasOnly(h.seen,['account','seq']) || !hallUid(h.seen.account) || !integer(h.seen.seq))) return 'hall.seen'
  }
  if (Object.hasOwn(state, 'legend') && (!validLegend(state.legend) || !(league as LeagueProgress | undefined)?.clears)) return 'legend'
  if (!Object.hasOwn(state, 'battle')) return null
  const battle = state.battle
  if (!record(battle)) return 'battle'
  if ('weather' in battle && !isWeather(battle.weather)) return 'battle.weather'
  for (const key of ['snowTurns','electricTurns']) if (key in battle && !integer(battle[key],1,5)) return 'battle.' + key
  if (!shortText(battle.id) || !/^battle-[1-9]\d*$/.test(battle.id) || !integer(Number(battle.id.slice(7)), 1, nextId - 1)) return 'battle.id'
  if (!validDate(battle.startedDay)) return 'battle.startedDay'
  if (!validOpponent(battle.opponent, battle.startedDay, nextId)) return 'battle.opponent'
  const hall = battle.opponent.mode === 'hall'
  const hallState = record(battle.hall) ? battle.hall : null
  if (hall) {
    if (!hallState) return 'battle.hall'
    const stones = hallState.stones
    if (!validHallAttempt(hallState) || hallState.owner !== battle.opponent.id ||
        !Array.isArray(stones) || stones.length !== 3 || !record(battle.foe) || !Array.isArray(battle.foe.members) ||
        battle.foe.members.length !== 3 || !battle.foe.members.every((p,i) => record(p) && speciesId(p.speciesId) &&
          (p.form === undefined || validForm(p)) && validBoundStones(p.speciesId, stones[i], p.form))) return 'battle.hall'
  }
  if (!hall && 'hall' in battle) return 'battle.hall'
  const anonymous = battle.opponent.mode === 'anonymous' ? state.anonymous as GameState['anonymous'] : undefined
  if (battle.opponent.mode === 'anonymous' && !anonymous) return 'anonymous'
  if (!integer(battle.rng, 0, 0xffffffff)) return 'battle.rng'
  if (!integer(battle.seq)) return 'battle.seq'
  if (Object.hasOwn(battle, 'turns') && !integer(battle.turns, 0, battle.seq)) return 'battle.turns'
  if (typeof battle.auto !== 'boolean') return 'battle.auto'
  if (!shortText(battle.lastLine)) return 'battle.lastLine'
  if (battle.toolType !== null && (typeof battle.toolType !== 'string' || !caughtTypes.has(battle.toolType))) return 'battle.toolType'
  for (const side of ['ally', 'foe'] as const) {
    const issue = teamIssue(battle[side], box, side, battle, anonymous)
    if (issue) return issue
  }
  const ally = battle.ally as Team, foe = battle.foe as Team
  if (hallState) {
    if (foe.members.filter(p => p.mega).length > 1) return 'battle.hall'
    if ('registeredLevels' in hallState) {
      const levels = hallState.registeredLevels
      if (!Array.isArray(levels) || levels.length !== foe.members.length ||
          foe.members.some((p,i) => p.level !== levels[i])) return 'battle.hall'
    } else if ([...foe.members,...ally.members].some(p => p.level !== 50)) return 'battle.hall'
  }
  const transformed = ally.members.filter(member => member.mega)
  if (transformed.length > 1 || transformed.some(member => {
    const owner = (box as GameState['box'])[member.uid!]
    return !state.keyStone || owner.speciesId !== member.speciesId || owner.form !== member.form || !owner.megaStones?.includes(member.mega!)
  })) return 'battle.ally.members'
  const captives = foe.members.flatMap(p => p.uid ? [p.uid] : [])
  if (anonymous && captives.some(uid => ally.members.some(p => p.uid === uid))) return 'battle.foe.members'
  if (anonymous && (battle.phase === 'intro' || battle.phase === 'turn')) {
    const locked = encryptedMembers(box as GameState['box'])
    if (captives.length !== locked.length || locked.some((p,i) => p.uid !== foe.members[i]?.uid)) return 'battle.foe.members'
  }
  for (const side of ['ally', 'foe'] as const) {
    const team = side === 'ally' ? ally : foe, opposing = side === 'ally' ? foe : ally
    const path = 'battle.' + side
    if (Object.hasOwn(team, 'seen')) {
      const seen = team.seen
      if (!Array.isArray(seen) || seen.length > opposing.members.length || (battle.phase === 'intro' && seen.length !== 1) ||
          !seen.includes(opposing.active) || new Set(seen).size !== seen.length ||
          ![...seen].every(slot => integer(slot, 0, opposing.members.length - 1)) ||
          opposing.members.some((member, i) => member.hp < member.maxHp && !seen.includes(i))) return path + '.seen'
    }
    if (Object.hasOwn(team, 'switchedOutOn') && (!Array.isArray(team.switchedOutOn) ||
        team.switchedOutOn.length !== team.members.length ||
        ![...team.switchedOutOn].every(turn => integer(turn, 0, (battle.turns ?? battle.seq) as number)))) return path + '.switchedOutOn'
    if (Object.hasOwn(team, 'heldTurns') && (team.gauge !== 100 || !integer(team.heldTurns, 0, 2))) return path + '.heldTurns'
  }
  if (battle.opponent.mode === 'legend') {
    const id = battle.opponent.id
    if (id === finalLegendId && !allLegendsDefeated((state.legend as LegendProgress | undefined)?.defeated ?? [])) return 'battle.opponent'
    if (!validLegendTrio(battle.startedDay, id, battle.opponent.signatureMega, foe.members.map(m => m.speciesId)) ||
        !foe.members.every(member => member.level === 100 &&
        member.ivs?.every(iv => iv === 31) && (member.speciesId !== ARCEUS_ID || member.typePool))) return 'battle.foe.members'
  }
  const allyAlive = ally.members.some(member => member.hp > 0)
  const foeAlive = foe.members.some(member => member.hp > 0)
  if (Object.hasOwn(battle, 'log') && (!Array.isArray(battle.log) || battle.log.length > BATTLE_LOG_LIMIT ||
      !battle.log.every(shortText))) return 'battle.log'
  if (Object.hasOwn(battle, 'reward')) {
    const r = battle.reward, won = battle.phase === 'won'
    if ((!won && battle.phase !== 'lost') || !record(r)) return 'battle.reward'
    if (hall) {
      if (!hasOnly(r,['coins','friendshipPerMember']) || r.friendshipPerMember !== 0 || !integer(r.coins,0,won ? HALL_PRIZE : 0)) return 'battle.reward'
    } else if (!integer(r.friendshipPerMember,1,2)) return 'battle.reward'
    else if (anonymous || ['totalExp','levelsGained','coinsLost'].some(key => Object.hasOwn(r, key))) {
      const cap = prizeFor(battle.opponent), members = ally.members
      // Completed battles from the previous release can still carry their paid bonus.
      const oldBonusCap = won ? Math.floor(legacyNextLevelExp(Math.max(...foe.members.map(p => p.level))) / 10) : 0
      if (!integer(r.coins, 0, won ? cap : 0) || !integer(r.coinsLost, 0, won ? 0 : lossCapFor(battle.opponent)) ||
          ('expPerMember' in r && !integer(r.expPerMember, 0, oldBonusCap)) || r.friendshipPerMember !== (won ? 2 : 1) ||
          r.totalExp !== members.reduce((sum, p) => sum + (p.earnedExp ?? 0), 0) ||
          r.levelsGained !== members.reduce((sum, p) => sum + (p.levelsGained ?? 0), 0)) return 'battle.reward'
    } else if (!integer(r.coins, 0, 100) || !integer(r.expPerMember, 1, 210)) return 'battle.reward'
    if (anonymous) {
      if (won ? (!ids(r.rescued) || r.rescued.length !== captives.length || !captives.every(uid => (r.rescued as string[]).includes(uid) &&
          Object.hasOwn(box, uid)) || 'coin' in r || 'stolen' in r) :
          ((r.coin !== 'heads' && r.coin !== 'tails') || 'rescued' in r || ('stolen' in r && (r.coin !== 'heads' ||
          !ally.members.some(p => p.uid === r.stolen))))) return 'battle.reward'
    } else if ('coin' in r || 'stolen' in r || 'rescued' in r) return 'battle.reward'
  }
  if (anonymous && (battle.phase === 'lost' || battle.phase === 'won') && !battle.reward) return 'battle.reward'
  // Contact recoil and Innards Out can exhaust both teams on the finishing strike.
  if (battle.phase === 'won') return !foeAlive ? null : 'battle.phase'
  if (battle.phase === 'lost') return !allyAlive ? null : 'battle.phase'
  const progress = { trainerDay: daily as TrainerDay | undefined, league: league as LeagueProgress | undefined,
    legend: state.legend as LegendProgress | undefined }
  const roster = progress.league?.roster
  if (roster && isLeagueRun(battle.opponent.mode) && ally.members.some(p => !roster.includes(p.uid!))) return 'battle.ally.members'
  // A KO after midnight rolls the daily counter forward while this invitation is still in play.
  if (battle.opponent.mode === 'trainer' && battle.phase === 'turn' && progress.trainerDay?.kos &&
      progress.trainerDay.date > battle.startedDay && !Object.keys(progress.trainerDay.results).length &&
      foe.members.some(member => !member.hp)) progress.trainerDay = undefined
  if (!hall && ally.gauge !== state.battleGauge) return 'battle.ally.gauge'
  if (!allyAlive || !foeAlive || lockReason(progress, battle.opponent, battle.startedDay)) return 'battle.phase'
  if (battle.phase === 'intro') return [...ally.members, ...foe.members].every(member => member.hp === member.maxHp) ? null : 'battle.phase'
  return battle.phase === 'turn' ? null : 'battle.phase'
}

// Only schema names, array indices and checked Pokémon IDs may appear in a diagnostic.
// Session IDs, arbitrary object keys and values must never reach the worker log.
function gameFieldIssue(value: unknown): string | null {
  if (!record(value)) return ''
  if (value.version !== 1) return 'version'
  if (Object.hasOwn(value, 'expVersion') && value.expVersion !== 2) return 'expVersion'
  if (!integer(value.nextId, 1)) return 'nextId'
  if ('keyStone' in value && (!hasOnly(value.keyStone, ['unlockedAt']) || !integer(value.keyStone.unlockedAt, 0, MAX_DATE_MS))) return 'keyStone'
  if (Object.hasOwn(value, 'achievements')) {
    const a = value.achievements
    if (!record(a) || !record(a.unlocked) || Object.keys(a).some(k => !['unlocked', 'selected', 'claimed'].includes(k))) return 'achievements'
    if (Object.entries(a.unlocked).some(([id, at]) => !achievementById.has(id) || !integer(at, 0, MAX_DATE_MS))) return 'achievements.unlocked'
    if (a.selected !== null && (typeof a.selected !== 'string' || !Object.hasOwn(a.unlocked, a.selected))) return 'achievements.selected'
    if (Object.hasOwn(a, 'claimed')) {
      if (!record(a.claimed)) return 'achievements.claimed'
      for (const [id, at] of Object.entries(a.claimed)) {
        const unlockedAt = a.unlocked[id]
        if (!Object.hasOwn(a.unlocked, id) || typeof unlockedAt !== 'number' || !integer(at, unlockedAt, MAX_DATE_MS)) return 'achievements.claimed'
      }
    }
  }
  if (Object.hasOwn(value, 'multiplayer')) {
    const mp = value.multiplayer
    if (!record(mp)) return 'multiplayer'
    if (mp.levelRule !== 'free' && mp.levelRule !== 'fifty') return 'multiplayer.levelRule'
    if (!ids(mp.appliedTrades, APPLIED_TRADE_LIMIT)) return 'multiplayer.appliedTrades'
  }
  const weekly = weeklyIssue(value)
  if (weekly) return weekly
  for (const key of ['buddySince', 'cooldownUntil', 'bugBoostUntil']) if (!integer(value[key])) return key
  if (!integer(value.tokenRemainder, 0, 999)) return 'tokenRemainder'
  if (!record(value.daily)) return 'daily'
  if (typeof value.daily.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.daily.date)) return 'daily.date'
  if (!integer(value.daily.rawExp)) return 'daily.rawExp'
  if (Object.hasOwn(value, 'journal') && !validJournal(value.journal)) return 'journal'
  if (Object.hasOwn(value, 'dailyStats')) {
    const stats = value.dailyStats
    if (!record(stats) || Object.keys(stats).some(k => !['date', 'catches', 'encounters'].includes(k))) return 'dailyStats'
    if (!validDate(stats.date)) return 'dailyStats.date'
    for (const key of ['catches', 'encounters']) if (!integer(stats[key])) return 'dailyStats.' + key
  }
  if (!record(value.counters)) return 'counters'
  for (const key of ['tools', 'successes', 'failures']) if (!integer(value.counters[key])) return 'counters.' + key
  if (!record(value.items)) return 'items'
  if (Object.hasOwn(value, 'consumables') && (!record(value.consumables) ||
      !Object.entries(value.consumables).every(([key, count]) => isConsumable(key) && integer(count)))) return 'consumables'
  for (const key of ['ball', 'greatBall']) if (!integer(value.items[key])) return 'items.' + key
  for (const key of ['ultraBall', 'quickBall', 'masterBall']) {
    if (Object.hasOwn(value.items, key) && !integer(value.items[key])) return 'items.' + key
  }
  if (Object.hasOwn(value, 'guides')) {
    if (!hasOnly(value.guides, ['seen']) || !ids(value.guides.seen, Object.keys(guidePageCounts).length) ||
        !value.guides.seen.every(isGuideId)) return 'guides.seen'
  }
  if (Object.hasOwn(value, 'wallet')) {
    const issue = walletIssue(value.wallet)
    if (issue) return issue
  }
  if (Object.hasOwn(value, 'workActivity')) {
    const issue = workIssue(value.workActivity)
    if (issue) return issue
  }
  if (Object.hasOwn(value, 'pickups')) {
    const p = value.pickups
    if (!record(p) || Object.keys(p).some(k => k !== 'date' && k !== 'count')) return 'pickups'
    if (!validDate(p.date)) return 'pickups.date'
    if (!integer(p.count, 0, DAILY_PICKUPS)) return 'pickups.count'
  }
  if (Object.hasOwn(value, 'research')) {
    const issue = researchIssue(value.research)
    if (issue) return issue
  }
  if (Object.hasOwn(value, 'settings')) {
    const settings = value.settings
    if (!record(settings)) return 'settings'
    // Independent preferences added by a newer worker survive older reducers.
    // Validate the sections this worker understands and project only those to the panel.
    if (Object.hasOwn(settings, 'autoCatch')) {
      const issue = autoCatchIssue(settings.autoCatch)
      if (issue !== null) return 'settings.autoCatch' + issue
    }
    if (Object.hasOwn(settings, 'weather') && !validWeatherSettings(settings.weather)) return 'settings.weather'
  }
  if (Object.hasOwn(value, 'realWeather')) {
    const w = value.realWeather
    if (!record(w) || Object.keys(w).some(k => k !== 'kind' && k !== 'at')) return 'realWeather'
    if (!isWeather(w.kind)) return 'realWeather.kind'
    if (!integer(w.at)) return 'realWeather.at'
  }
  for (const key of ['bigTaskBoostUntil', 'successStreak', 'bestSuccessStreak']) {
    if (Object.hasOwn(value, key) && !integer(value[key])) return key
  }
  const tools = Number(value.counters.tools)
  if (Object.hasOwn(value, 'toolsSinceCompletion') && !integer(value.toolsSinceCompletion, 0, tools)) return 'toolsSinceCompletion'
  if (Object.hasOwn(value, 'gauge')) {
    const gauge = value.gauge
    if (!record(gauge)) return 'gauge'
    if (!integer(gauge.tokens, 0, TOKENS_PER_ROLL - 1)) return 'gauge.tokens'
    if (!integer(gauge.toolMark, 0, tools)) return 'gauge.toolMark'
    if (!integer(gauge.rolls)) return 'gauge.rolls'
  }
  if (!record(value.tokenBaseline) || !Object.entries(value.tokenBaseline).every(([key, baseline]) =>
    validId(key) && validBaseline(baseline, Object.hasOwn(value, 'wallet')))) return 'tokenBaseline'
  if (!ids(value.rewardedDone)) return 'rewardedDone'
  if (!ids(value.visitedWorkspaces)) return 'visitedWorkspaces'
  if (!Array.isArray(value.recentTools) || value.recentTools.length > 20 ||
      !value.recentTools.every(t => typeof t === 'string' && Object.hasOwn(TOOL_TYPES, t))) return 'recentTools'
  if (Object.hasOwn(value, 'toolBaseline') && !validToolBaseline(value.toolBaseline)) return 'toolBaseline'
  const lastResult = resultIssue(value.lastResult)
  if (lastResult) return lastResult

  if ('receiptCursor' in value) {
    const c=value.receiptCursor
    if (!hasOnly(c,['owner','slot','attempts','day','eggs']) || !hallUid(c.owner) || !integer(c.slot) || !integer(c.attempts,0,0xffffffff) || !integer(c.day) || !integer(c.eggs,0,10)) return 'receiptCursor'
  }
  if ('legacyReceiptsFor' in value && !hallUid(value.legacyReceiptsFor)) return 'legacyReceiptsFor'
  const { box, party, buddy, dex, encounter, eggs, starterId, nextId } = value
  if (!record(box)) return 'box'
  if (!validDex(dex)) return 'dex'
  if ('dexForms' in value && (!record(value.dexForms) || !Object.entries(value.dexForms).every(([id, marks]) =>
    Object.hasOwn(dex, id) && record(marks) && Object.entries(marks).every(([form, status]) =>
      validAppearance(pokedex[Number(id) - 1], form) && (status === 'seen' || status === 'caught' && dex[id] === 'caught'))))) return 'dexForms'
  if (!ids(party) || party.length > 6) return 'party'
  if (!Array.isArray(eggs) || eggs.length > 3) return 'eggs'
  for (const [uid, member] of Object.entries(box)) {
    if (!issuedId(uid, 'p-', nextId)) return 'box'
    if (!record(member)) return 'box.' + uid
    const issue = pokemonFieldIssue(member, uid, undefined, value.expVersion !== 2)
    if (issue) return 'box.' + uid + '.' + issue
    if (dex[String(member.speciesId)] !== 'caught') return 'dex.' + member.speciesId
  }
  const locked = encryptedMembers(box as GameState['box'])
  if (locked.length > ANONYMOUS.maxHostages || (locked.length && !value.anonymous)) return 'box.encrypted'
  if (Object.hasOwn(value, 'anonymous')) {
    const issue = anonymousIssue(value.anonymous, box, nextId)
    if (issue) return issue
    const progress = value.anonymous as NonNullable<GameState['anonymous']>
    const a = progress.ambush
    if (a && (encounter !== null || value.cooldownUntil !== a.expiresAt)) return 'anonymous.ambush'
  }
  const battle = battleIssue(value, box, nextId)
  if (battle) return battle
  if ('isekai' in value) {
    const issue = isekaiIssue(value.isekai, box as GameState['box'], party, value.battle as GameState['battle'])
    if (issue) return issue
  }
  if (Object.hasOwn(value, 'candies') && (!record(value.candies) ||
      !Object.entries(value.candies).every(([key, count]) => candyFamilies.has(key) && integer(count)))) return 'candies'
  if (Object.hasOwn(value, 'shinyDex') && !validDex(value.shinyDex)) return 'shinyDex'
  if (!party.every(uid => Object.hasOwn(box, uid))) return 'party'
  if (starterId === null) {
    if (buddy !== null) return 'buddy'
    if (Object.keys(box).length) return 'box'
    if (eggs.length) return 'eggs'
    if (encounter !== null) return 'encounter'
    if (Object.keys(dex).length) return 'dex'
  } else {
    if (!integer(starterId) || !STARTERS.includes(starterId)) return 'starterId'
    if (dex[starterId] !== 'caught') return 'dex.' + starterId
    if (typeof buddy !== 'string' || !party.includes(buddy)) return 'buddy'
  }
  const eggIds = new Set()
  for (const [i, egg] of eggs.entries()) {
    if (!record(egg)) return 'eggs[' + i + ']'
    if (!issuedId(egg.id, 'egg-', nextId) || eggIds.has(egg.id)) return 'eggs[' + i + '].id'
    eggIds.add(egg.id)
    if (!speciesId(egg.speciesId)) return 'eggs[' + i + '].speciesId'
    if (!integer(egg.tokens, 0, EGG_TOKENS - 1)) return 'eggs[' + i + '].tokens'
    if ('source' in egg && (!validSource(egg.source) || !['egg','firstEgg'].includes(egg.source.kind))) return 'eggs['+i+'].source'
    if (!validForm(egg)) return 'eggs[' + i + '].form'
  }
  if (encounter === null) return null
  if (!record(encounter)) return 'encounter'
  if ('source' in encounter && (!validSource(encounter.source) || encounter.source.kind !== 'wild')) return 'encounter.source'
  if (!issuedId(encounter.id, 'wild-', nextId)) return 'encounter.id'
  if (!speciesId(encounter.speciesId) || !dex[encounter.speciesId]) return 'encounter.speciesId'
  if (!validShiny(encounter)) return 'encounter.shiny'
  if (Object.hasOwn(encounter, 'level') && !integer(encounter.level, 1, MAX_LEVEL)) return 'encounter.level'
  if (Object.hasOwn(encounter, 'weather') && !isWeather(encounter.weather)) return 'encounter.weather'
  if (Object.hasOwn(encounter, 'timeOfDay') && !isTimeOfDay(encounter.timeOfDay)) return 'encounter.timeOfDay'
  for (const key of ['hasThrown', 'manual']) {
    if (Object.hasOwn(encounter, key) && typeof encounter[key] !== 'boolean') return 'encounter.' + key
  }
  if (Object.hasOwn(encounter, 'throws') && !integer(encounter.throws)) return 'encounter.throws'
  if (!integer(encounter.expiresAt)) return 'encounter.expiresAt'
  if (!validForm(encounter)) return 'encounter.form'
  if (!integer(encounter.captureRate, 0, 255) ||
      (encounter.speciesId === 774 && encounter.captureRate !== (encounter.form === '코어의 모습' ? 255 : 30))) return 'encounter.captureRate'
  return null
}

export function migrateLegacyHostages(value: GameState): GameState
export function migrateLegacyHostages(value: unknown): unknown
export function migrateLegacyHostages(value: unknown): unknown {
  if (!record(value) || !record(value.box) || !record(value.anonymous) || !Array.isArray(value.anonymous.hostages)) return value
  const {hostages, ...progress} = value.anonymous
  const box = { ...value.box }
  if (hostages.length > ANONYMOUS.maxHostages || Object.values(box).some(p => record(p) && 'encrypted' in p)) return value
  for (const h of hostages) {
    if (!record(h) || !record(h.pokemon) || typeof h.pokemon.uid !== 'string' || !integer(h.takenAt) ||
        !issuedId(h.pokemon.uid, 'p-', Number(value.nextId)) || Object.hasOwn(box,h.pokemon.uid)) return value
    box[h.pokemon.uid] = { ...h.pokemon, encrypted: {takenAt:h.takenAt} }
  }
  return { ...value, box, anonymous:progress }
}

export function diagnoseGame(value: unknown): string | null {
  const field = gameFieldIssue(value)
  return field === null ? null : field ? 'game.' + field : 'game'
}

export function validateGame(value: unknown): value is GameState {
  return gameFieldIssue(value) === null
}
