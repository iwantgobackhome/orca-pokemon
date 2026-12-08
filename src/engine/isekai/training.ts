import { TOKENS_PER_ROLL } from '../odds.ts'
import { validId } from '../progression.ts'
import { legacyIvs } from '../stats.ts'
import type { GameEvent, GameState } from '../types.ts'
import { WORK_GAP } from '../work-activity.ts'
import { maps, nextDestination } from './maps.ts'
import type { IsekaiInput, IsekaiRun } from './contract.ts'
import { chooseStone, refreshChoice } from './rewards.ts'
import { advance, recall } from './sim.ts'

export type TrainingEvent = Extract<GameEvent, { type: `isekai.${string}` }>
export const TURN_LIMIT = 32
export const turnsPerTool = (attempt: number) => 1 + 3 * Math.min(6, attempt)
// The normal balance profile earns 1.5M tokens in 75 calls, the heavy profile
// 3M in 150. Both give five calls' worth of movement per 100k encounter roll.
export const TOKENS_PER_TRAINING_TOOL = TOKENS_PER_ROLL / 5
const invalid = (state: GameState, message: string) => { state.lastResult = { kind: 'invalid', message } }

export function trainingEvent(state: GameState, event: TrainingEvent, now: number, rng: () => number) {
  if (!state.starterId) return
  if (event.type === 'isekai.guideSeen') {
    if (!validId(event.id)) return
    const training = state.isekai ??= { runs: [], attempts: {} }
    const seen = training.guideSeen ??= []
    if (!seen.includes(event.id)) seen.push(event.id)
    return
  }
  if (event.type === 'isekai.recall') {
    if (!recall(state, event.uid, now)) invalid(state, '수련 중인 포켓몬을 골라 주세요.')
    return
  }
  if (event.type === 'isekai.choose') {
    refreshChoice(state)
    if (!chooseStone(state, event.uid, event.stone, now)) invalid(state, '선택을 기다리는 메가스톤을 확인해 주세요.')
    else state.lastResult = { kind: 'isekai.stone', message: '메가스톤' + (event.stone === 'mega' ? '' : ' ' + event.stone.toUpperCase()) + ' 획득!' }
    return
  }
  const { uid } = event
  const proto = Object.getPrototypeOf(event)
  if (event.type !== 'isekai.send' || (proto !== Object.prototype && proto !== null) ||
      !Object.hasOwn(event, 'type') || !Object.hasOwn(event, 'uid') ||
      !validId(uid) || Reflect.ownKeys(event).some(k => k !== 'type' && k !== 'uid' && k !== 'mapId')) {
    return invalid(state, '수련을 보낼 개체를 확인해 주세요.')
  }
  const battle = state.battle
  if (state.league?.roster?.includes(uid)) return invalid(state, '리그 명단에 있는 포켓몬은 리그가 끝나면 수련을 떠날 수 있어요.')
  const fighting = battle && (battle.phase === 'intro' || battle.phase === 'turn') &&
    [battle.ally, battle.foe].some(team => team.members.some(p => p.uid === uid))
  if (!Object.hasOwn(state.box, uid) || state.box[uid].encrypted || state.buddy === uid ||
      fighting || state.isekai?.runs.some(r => r.uid === uid)) {
    invalid(state, '지금 수련을 떠날 수 있는 포켓몬을 골라 주세요.')
    return
  }
  const training = state.isekai ??= { runs: [], attempts: {} }
  if (training.runs.length >= 2) return invalid(state, '두 수련 슬롯이 모두 사용 중이에요.')
  const mapId = nextDestination(state, uid, now)
  const attempt = training.attempts[uid + ':' + mapId] ?? 0, member = state.box[uid]
  const rested = !state.workActivity || now - state.workActivity.lastAt >= WORK_GAP
  training.runs.push({ uid, mapId, seed: Math.floor(rng() * 0x100000000) >>> 0, attempt, startedAt: now,
    launch: { level: member.level, speciesId: member.speciesId, ...(member.form && { form: member.form }), ivs: [...(member.ivs ?? legacyIvs(member))], attempt },
    turns: 0, budget: 0, focus: 0, inputs: [], resting: rested })
  state.party = state.party.filter(id => id !== uid)
  state.lastResult = { kind: 'isekai.send', message: maps[mapId].name + '에서 수련을 시작했어요.' }
}

export function needsTrainingTick(state: GameState, now: number) {
  return state.isekai?.runs.some(r => !r.resting && (r.budget > 0 || now - (state.workActivity?.lastAt ?? r.startedAt) >= WORK_GAP))
}

// Full charge after ten encounter-roll equivalents. Keep sub-percent progress
// (small token polls are common) and coalesce consecutive polls on one turn.
function charge(run: IsekaiRun, tokens: number) {
  const amount = Math.min(100 - run.focus, tokens / (TOKENS_PER_ROLL / 10))
  if (amount <= 0) return
  const last = run.inputs.at(-1)
  if (last?.turn === run.turns && last.kind === 'focus' && last.amount !== undefined) {
    run.inputs[run.inputs.length - 1] = { ...last, amount: Math.min(100, last.amount + amount) }
  } else run.inputs.push({ turn: run.turns, kind: 'focus', amount })
}

export function trainingSignal(state: GameState, kind: 'tool' | 'tokens' | 'tick' | 'success' | 'failure', now: number, tokens = 0, tokenOnly = false) {
  if (!state.isekai?.runs.length) return
  if (kind === 'success' || kind === 'failure') {
    const work = state.workActivity ??= { startedAt: now, lastAt: now }
    if (now - work.lastAt >= WORK_GAP) work.startedAt = now
    work.lastAt = Math.max(work.lastAt, now)
  }
  for (const run of [...state.isekai.runs]) {
    if (kind === 'tick' || (kind === 'tokens' && tokens === 0)) {
      if (now - (state.workActivity?.lastAt ?? run.startedAt) >= WORK_GAP) run.resting = true
      if (run.resting || !run.budget) continue
    } else run.resting = false
    let calls = kind === 'tool' ? 1 : 0
    if (kind === 'tokens') {
      charge(run, tokens)
      if (tokenOnly && tokens > 0) {
        // Keep each trainee's partial credit across polls and signed restores.
        // Add just the remainder so even a maximal token delta stays exact.
        const partial = (run.tokenRemainder ?? 0) + tokens % TOKENS_PER_TRAINING_TOOL
        calls = Math.floor(tokens / TOKENS_PER_TRAINING_TOOL) + Math.floor(partial / TOKENS_PER_TRAINING_TOOL)
        run.tokenRemainder = partial % TOKENS_PER_TRAINING_TOOL
      }
    } else if (kind === 'success' || kind === 'failure') {
      const input: IsekaiInput = { turn: run.turns, kind }
      run.inputs.push(input)
    }
    run.budget = Math.min(Number.MAX_SAFE_INTEGER, run.budget + calls * turnsPerTool(run.attempt))
    const spend = Math.min(TURN_LIMIT, run.budget)
    run.budget -= spend
    advance(state, run.uid, spend, now)
  }
}
