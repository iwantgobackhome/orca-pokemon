import { addExp } from '../progression.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { GameState, MegaStone, Pokemon } from '../types.ts'
import type { Footprint, IsekaiRun, Moment } from './contract.ts'
import { catalog, floorPath, maps } from './maps.ts'

// XY/ORAS form rows 10033–10090 in data/source/pokemon.csv (46 distinct species).
const megaSpecies = new Set([3,6,9,15,18,65,80,94,115,127,130,142,150,181,208,212,214,229,248,
  254,257,260,282,302,303,306,308,310,319,323,334,354,359,362,373,376,380,381,384,428,445,448,460,475,531,719])
// Walk toward reachable evolutions. A Slowpoke can still become a Slowbro,
// whereas an already evolved Slowking cannot collect that branch's stone.
const parents = new Map<number, number>()
for (const p of catalog) for (const edge of p.evolvesTo ?? []) parents.set(edge.to, p.id)
const eligible = new Set(megaSpecies)
for (const id of eligible) {
  const parent = parents.get(id)
  if (parent !== undefined) eligible.add(parent)
}

function xyLine(member: Pokemon) {
  return [4,5,6,150].includes(member.speciesId)
}

export function trainingStoneReward(member: Pokemon): MegaStone | 'choice' | 'held' | 'none' {
  if (!eligible.has(member.speciesId)) return 'none'
  const stones = member.megaStones
  if (!xyLine(member)) return stones?.includes('mega') ? 'held' : 'mega'
  if (!stones?.length) return 'choice'
  if (stones.includes('x')) return stones.includes('y') ? 'held' : 'y'
  return stones.includes('y') ? 'x' : 'none'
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
  if (member) state.isekai.pendingChoice = { uid: member.uid, options: ['x','y'] }
}

export function chooseStone(state: GameState, uid: string, stone: MegaStone, now: number) {
  const pending = state.isekai?.pendingChoice, member = state.box[uid]
  if (!member || !pending || pending.uid !== uid || !pending.options.includes(stone) || !xyLine(member)) return false
  const history = member.footprints?.filter(f => f.outcome === 'clear' && !f.stone) ?? []
  const claims = member.pendingMegaClears ?? 1
  // Footprints are chronological; a missing first record has aged out.
  const first = history.length >= claims ? history[0] : undefined
  grant(state, member, first, stone, now)
  if (claims === 2) grant(state, member, history[first ? 1 : 0], stone === 'x' ? 'y' : 'x', now)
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
