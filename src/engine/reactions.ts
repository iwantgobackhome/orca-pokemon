import { formOf } from './regional.ts'
import lines from '../../data/buddy-lines.json' with { type: 'json' }
import roster from '../../data/anonymous.json' with { type: 'json' }
import { seedFor } from './battle/random.ts'
import { tollLine } from './battle/anonymous.ts'
import { BIG_TASK_TOOLS, encounterEnvironment, HOUR_MS, SHINY_STREAK, toolsSinceCompletion } from './environment.ts'
import { speciesIndex } from './evolution.ts'
import { friendshipTier } from './friendship.ts'
import type { GameResult, GameState, Species, TimeOfDay, Weather, WorkActivity } from './types.ts'
import { NOTICE_LIFETIME, WORK_GAP } from './work-activity.ts'
import type { SeasonalEvent } from './season.ts'

type ReactionKey = keyof typeof lines
type Buddy = { encryptedUid?: string; name: string; types: string[]; shiny: boolean; tier: ReturnType<typeof friendshipTier>['name'] }
type Input = {
  buddy: Buddy | null
  lastResult: GameResult | null
  weather: Weather
  timeOfDay: TimeOfDay
  bigTask: boolean
  successStreak: number
  recentTools?: string[]
  activity?: WorkActivity
  now: number
}

const toolKeys: Partial<Record<string, ReactionKey>> = {
  shell: 'dev.shell', write: 'dev.write', read: 'dev.read', web: 'dev.web', agent: 'dev.agent',
}
const typeKeys: Partial<Record<string, ReactionKey>> = {
  fire: 'idle.fire', water: 'idle.water', grass: 'idle.grass', electric: 'idle.electric', ghost: 'idle.ghost', dragon: 'idle.dragon',
}

function fresh(at: number | undefined, now: number, duration: number) {
  return at !== undefined && at <= now && now - at < duration
}

function dominantTool(input: Input) {
  if (!fresh(input.activity?.lastToolAt, input.now, 10 * 60_000)) return
  const counts = new Map<string, number>()
  for (const group of input.recentTools ?? []) counts.set(group, (counts.get(group) ?? 0) + 1)
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1])
  if (first && first[1] >= 3 && first[1] > (second?.[1] ?? 0)) return toolKeys[first[0]]
}

function eventKey(input: Input): ReactionKey | null {
  const result = input.lastResult
  if (!result || (result.at !== undefined && !fresh(result.at, input.now, 10 * 60_000))) return null
  if (result.buddyCue) return result.buddyCue.key as ReactionKey
  switch (result.kind) {
    case 'caught': return result.shiny ? 'shinyCaught' : 'caught'
    case 'encounter': return result.shiny ? 'shinyEncounter' : null
    case 'egg': return 'dev.newBranch'
    case 'success':
      if (input.bigTask) return 'bigTask'
      if (input.successStreak >= SHINY_STREAK) return 'successStreak'
      if (input.successStreak === 3) return 'dev.streak3'
      return dominantTool(input) === 'dev.shell' ? 'dev.test' : 'dev.success'
    case 'expired': return 'fled'
    case 'fled': case 'missed': case 'hatch': case 'evolved': case 'friendship': case 'pickup': case 'failure':
      return result.kind
    case 'research': case 'research.claim': case 'research.auto':
      if (result.shiny && result.ball) return 'shinyCaught'
      return result.researchBonus ? 'researchBonus' : 'research'
    default: return null
  }
}

function workKey(input: Input, buddy: Buddy): ReactionKey | null {
  const work = input.activity
  if (!work || !fresh(work.lastAt, input.now, WORK_GAP)) return null
  const minute = Math.floor(input.now / 60_000)
  // Rotate eligible subjects on one of every three minutes. All tabs and reloads
  // see the same slot, independent of how often the panel requests a snapshot.
  if (minute % 3 !== 0) return null
  const turn = Math.floor(minute / 3)
  const type = buddy.types[Math.floor(turn / 4) % buddy.types.length]
  const typeKey = `idle.dev.${type}` as ReactionKey
  if (turn % 4 === 0 && Object.hasOwn(lines, typeKey)) return typeKey
  const group = dominantTool(input), subjects: ReactionKey[] = []
  if (group) subjects.push(group)
  const duration = work.lastAt - work.startedAt
  if (duration >= 2 * HOUR_MS) subjects.push('dev.longSession')
  if (duration >= HOUR_MS / 2 && group === 'dev.write') subjects.push('dev.refactor')
  if (input.timeOfDay === 'night' && fresh(work.lastToolAt, input.now, 10 * 60_000)) subjects.push('dev.lateNight')
  const weekday = new Date(input.now).getDay()
  if (weekday === 0 || weekday === 6) subjects.push('dev.weekend')
  const contextTurn = turn - Math.floor(turn / 4) - 1
  return subjects.length ? subjects[contextTurn % subjects.length] : null
}

function ambientKey(input: Input, buddy: Buddy): ReactionKey {
  const work = workKey(input, buddy)
  if (work) return work
  if (input.bigTask) return 'bigTask'
  if (input.successStreak >= SHINY_STREAK) return 'successStreak'
  if (input.weather === 'snow' || input.weather === 'rain') return input.weather
  if (input.timeOfDay === 'night') return 'night'
  if (buddy.shiny) return 'idle.shiny'
  for (const type of buddy.types) {
    if (Object.hasOwn(typeKeys, type)) return typeKeys[type]!
  }
  return 'idle'
}

function pick(input: Input, explicitKey = eventKey(input)) {
  const buddy = input.buddy
  if (!buddy) return null
  const notice = input.activity?.notice
  const workNotice = !explicitKey && notice && fresh(notice.at, input.now, NOTICE_LIFETIME) ? notice : undefined
  const key = explicitKey ?? (workNotice ? `dev.${workNotice.kind}` as ReactionKey : ambientKey(input, buddy))
  const choices = lines[key][buddy.tier]
  const at = explicitKey ? input.lastResult?.at : workNotice?.at
  const seed = [buddy.name, key, explicitKey ? input.lastResult?.message : '', at].join('|')
  let hash = 2166136261
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  // Advance one choice each hour for quiet ambient lines. Pin an event to its
  // own hour so a snapshot crossing the hour cannot reroll the same occasion.
  const saved = explicitKey ? input.lastResult?.buddyCue?.index : workNotice?.index
  const index = (saved ?? ((hash >>> 0) + Math.floor((at ?? input.now) / HOUR_MS))) % choices.length
  return { key, index, text: choices[index].replace('{name}', buddy.name) }
}

export function buddyReaction(input: Input, event?: SeasonalEvent): { key: string; text: string } | null {
  if (input.buddy?.encryptedUid) {
    const index = (seedFor(input.buddy.encryptedUid) + Math.floor(input.now / HOUR_MS)) % roster.noise.length
    return { key: 'encrypted', text: roster.noise[index] }
  }
  if (input.buddy && input.lastResult?.ambushToll !== undefined && fresh(input.lastResult.at, input.now, 10 * 60_000))
    return { key: 'ambush.expired', text: input.buddy.name + ' “' + tollLine(input.lastResult.ambushToll) + '”' }
  const selected = pick(input)
  if (event && input.buddy && selected && (['idle', 'night', 'rain', 'snow'].includes(selected.key) ||
      (selected.key.startsWith('idle.') && !selected.key.startsWith('idle.dev.')))) {
    const line = event.lines[Math.floor(input.now / HOUR_MS) % event.lines.length]
    return { key: 'event.' + event.id, text: line.replace('{name}', input.buddy.name) }
  }
  return selected && { key: selected.key, text: selected.text }
}

export function reactionInput(state: GameState, species: Species, now: number, env = encounterEnvironment(state, now)): Input & {buddy: Buddy} {
  const member = state.box[state.buddy!]
  const { name, types } = formOf(species, member.form)
  return { buddy: { ...(member.encrypted && { encryptedUid: member.uid }), name, types, shiny: member.shiny ?? false, tier: friendshipTier(member.friendship).name },
    lastResult: state.lastResult, ...env, bigTask: (state.bigTaskBoostUntil ?? 0) > now, successStreak: state.successStreak ?? 0,
    recentTools: state.recentTools, activity: state.workActivity, now }
}

// Resolve a new occasion once in the reducer. Reading a snapshot never advances
// speech or changes a signed save. Store only a line index on collisions and a
// frozen cue when speech depends on the tool history or a secondary evolution.
export function rememberBuddyReaction(previous: GameState, state: GameState, catalog: Species[], now: number,
    { headline, newNotice, evolved }: { headline: boolean; newNotice: boolean; evolved: boolean }) {
  const species = state.buddy && speciesIndex(catalog).byId.get(state.box[state.buddy].speciesId)
  if (!species) return
  const input = reactionInput(state, species, now)
  if (headline && state.lastResult?.kind === 'success') input.bigTask = toolsSinceCompletion(previous) >= BIG_TASK_TOOLS
  let event = eventKey(input)
  if (evolved && (!event || event.startsWith('dev.') || event === 'bigTask' || event === 'successStreak')) event = 'evolved'
  if (event ? !headline : !newNotice) return
  const candidate = pick(input, event)!
  const oldSpecies = previous.buddy && speciesIndex(catalog).byId.get(previous.box[previous.buddy].speciesId)
  let old = oldSpecies ? pick(reactionInput(previous, oldSpecies, now)) : null
  // A player can come back after the prior cue expired without ever seeing
  // the ambient bubble. Also compare the most recent recorded occasion.
  const lastAt = Math.max(previous.lastResult?.at ?? -1, previous.workActivity?.notice?.at ?? -1)
  if (oldSpecies && old?.key !== candidate.key && lastAt >= 0 && lastAt < now) {
    old = pick(reactionInput(previous, oldSpecies, lastAt))
  }
  const repeated = candidate.text === old?.text
  const index = repeated ? (candidate.index + 1) % lines[candidate.key][input.buddy.tier].length : candidate.index
  if (event && (repeated || state.lastResult?.kind === 'success' || (event === 'evolved' && evolved && state.lastResult?.kind !== 'evolved'))) {
    state.lastResult!.buddyCue = { key: event, index }
  } else if (!event && repeated && state.workActivity?.notice) {
    state.workActivity.notice.index = index
  }
}
