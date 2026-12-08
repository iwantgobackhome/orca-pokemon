import { regionalForm } from '../regional.ts'
import { addExp } from '../progression.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { GameState, MegaStone, Pokemon } from '../types.ts'
import type { Footprint, IsekaiRun, Moment } from './contract.ts'
import { catalog, floorPath, maps } from './maps.ts'
import { megaById, megaForm } from '../battle/mega.ts'

// Walk toward reachable evolutions. A Slowpoke can still become a Slowbro,
// whereas an already evolved Slowking cannot collect that branch's stone.
const parents = new Map<number, number>()
for (const p of catalog) for (const edge of p.evolvesTo ?? []) parents.set(edge.to, p.id)
const reachable = new Map<number, MegaStone[]>()
for (const form of megaById.values()) {
  // Flabébé evolves into an ordinary Floette. Eternal Flower must be encountered directly.
  if (form.speciesId === 670) continue
  for (let id: number | undefined = form.speciesId; id !== undefined; id = parents.get(id)) {
    const stones = reachable.get(id) ?? []
    if (!stones.includes(form.stone)) stones.push(form.stone)
    reachable.set(id, stones)
  }
}

export function trainingStones(speciesId: number, form?: unknown): MegaStone[] {
  if (regionalForm(catalog[speciesId - 1], form)) return []
  if (speciesId === 670) return megaForm(speciesId, 'mega', form) ? ['mega'] : []
  return reachable.get(speciesId) ?? []
}

export function trainingStoneReward(member: Pokemon): MegaStone | 'choice' | 'held' | 'none' {
  const eligible = trainingStones(member.speciesId, member.form)
  if (!eligible.length) return 'none'
  const missing = eligible.filter(stone => !member.megaStones?.includes(stone))
  return missing.length > 1 ? 'choice' : missing[0] ?? 'held'
}

function grant(state: GameState, member: Pokemon, footprint: Footprint | undefined, stone: MegaStone, now: number) {
  const stones = member.megaStones ??= []
  if (!stones.includes(stone)) stones.push(stone)
  if (footprint) footprint.stone = stone
  state.keyStone ??= { unlockedAt: now }
}

// Two slots can clear on the same tool event. Each unpaid claim survives
// recalls and history rotation; the panel sees one claimant at a time.
export function refreshChoice(state: GameState) {
  if (!state.isekai || state.isekai.pendingChoice) return
  const member = Object.values(state.box).find(p => p.pendingMegaClears)
  if (member) state.isekai.pendingChoice = { uid: member.uid, options: [...trainingStones(member.speciesId, member.form)] }
}

export function chooseStone(state: GameState, uid: string, stone: MegaStone, now: number) {
  const pending = state.isekai?.pendingChoice, member = state.box[uid]
  if (!member || !pending || pending.uid !== uid || !pending.options.includes(stone)) return false
  const choices = trainingStones(member.speciesId, member.form)
  if (choices.length !== 2 || !choices.includes(stone)) return false
  const history = member.footprints?.filter(f => f.outcome === 'clear' && !f.stone) ?? []
  const claims = member.pendingMegaClears ?? 1
  // Footprints are chronological; a missing first record has aged out.
  const first = history.length >= claims ? history[0] : undefined
  grant(state, member, first, stone, now)
  if (claims === 2) grant(state, member, history[first ? 1 : 0], choices.find(option => option !== stone)!, now)
  delete member.pendingMegaClears
  delete state.isekai!.pendingChoice
  refreshChoice(state)
  return true
}

export function finish(state: GameState, run: IsekaiRun, outcome: Footprint['outcome'], floor: number, moments: Moment[], now: number) {
  const training = state.isekai!, member = state.box[run.uid]
  const endedAt = Math.max(now, run.startedAt)
  const path = floorPath(run.mapId, run.seed, floor)
  const message = path + ({ clear: ' 최심부 탐험 완료', faint: '에서 쓰러져 귀환', recall: '에서 수련을 마치고 귀환' })[outcome]
  const archive: Footprint = { mapId: run.mapId, seed: run.seed, startedAt: run.startedAt, endedAt,
    outcome, floor, turns: run.turns, inputs: run.inputs, ...(run.launch && { launch: run.launch }),
    moments: [...moments.slice(-29), { turn: run.turns, floor, kind: outcome, text: message }] }
  member.footprints = [...(member.footprints ?? []).slice(-9), archive]
  training.runs = training.runs.filter(r => r.uid !== run.uid)
  if (outcome === 'faint') {
    const key = run.uid + ':' + run.mapId
    training.attempts[key] = Math.min(Number.MAX_SAFE_INTEGER, (training.attempts[key] ?? 0) + 1)
  }
  if (outcome === 'clear') {
    const wallet = ensureWallet(state, localDay(endedAt))
    wallet.balance = Math.min(Number.MAX_SAFE_INTEGER, wallet.balance + maps[run.mapId].floors * 5)
    addExp(member, maps[run.mapId].floors * 12)
    const reward = trainingStoneReward(member)
    if (reward === 'choice') {
      member.pendingMegaClears = member.pendingMegaClears ? 2 : 1
      refreshChoice(state)
    } else if (reward !== 'held' && reward !== 'none') grant(state, member, archive, reward, endedAt)
  }
  state.lastResult = { kind: 'isekai.' + outcome, message }
}
