import { formOf } from '../regional.ts'
import { koExp } from '../battle/experience.ts'
import { randomStream, seedFor } from '../battle/random.ts'
import { typeEffectiveness } from '../battle/rules.ts'
import { addExp } from '../progression.ts'
import { statsFor } from '../stats.ts'
import type { GameState, Species } from '../types.ts'
import type { FloorView, Footprint, Frame, IsekaiInput, IsekaiLaunch, IsekaiRun, Moment } from './contract.ts'
import { layout, route, type Layout } from './dungeon.ts'
import { clearChance, encounterFor, floorPath, maps, speciesById } from './maps.ts'
import { finish } from './rewards.ts'

export { floorView } from './dungeon.ts'
type RecordOfRun = Pick<IsekaiRun, 'seed' | 'mapId' | 'launch' | 'inputs' | 'turns'>
const defaultLaunch: IsekaiLaunch = { speciesId: 1, level: 10, ivs: [15,15,15,15,15,15], attempt: 0 }
type Foe = { id: string; species: Species; level: number; tile: number; boss: boolean; hp: number; maxHp: number; attacked: boolean }
type Simulation = {
  launch: IsekaiLaunch; species: Species; hp: number; maxHp: number; power: number; focus: number; wear: number
  turn: number; floor: number; tile: number; facing: Frame['facing']; layout: Layout; path: number[]; target: number
  visible: Set<number>; portalKnown: boolean; treasure?: number; crisis: boolean; foes: Foe[]
  moments: Moment[]; exp: number; outcome?: 'clear' | 'faint'; inputCount: number
}
const point = (view: FloorView, tile: number): [number, number] => [tile % view.w, Math.floor(tile / view.w)]
function notice(s: Simulation, kind: Moment['kind'], text: string, speciesId?: number) {
  s.moments.push({ turn: s.turn, floor: s.floor, kind, text, ...(speciesId && { speciesId }) })
  if (s.moments.length > 30) s.moments.shift()
}
function reveal(s: Simulation) {
  const { view } = s.layout, [x, y] = point(view, s.tile)
  const radius = maps[view.mapId].gimmick === 'brush' && view.tiles[s.tile] === 2 ? 1 : 2
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    if (x + dx >= 0 && x + dx < view.w && y + dy >= 0 && y + dy < view.h && Math.abs(dx) + Math.abs(dy) <= radius)
      s.visible.add((y + dy) * view.w + x + dx)
  }
}
function spawn(s: Simulation, run: RecordOfRun, label: string, tile: number, boss = false) {
  const id = s.floor + '-' + label
  const draw = randomStream(seedFor([run.seed, run.mapId, id].join('/'))).next
  const { species, level } = encounterFor(run.mapId, s.floor, draw, boss)
  const maxHp = statsFor(species, level, defaultLaunch.ivs)[0]
  s.foes.push({ id, species, level, tile, boss, hp: maxHp, maxHp, attacked: false })
}
function enter(s: Simulation, run: RecordOfRun) {
  const { rooms, portal } = s.layout
  s.tile = rooms[0]
  s.visible = new Set()
  s.foes = []
  s.path = []
  s.portalKnown = s.launch.attempt > 0
  s.target = s.portalKnown ? 3 : 1
  s.crisis = false
  delete s.treasure
  s.hp = Math.min(s.maxHp, s.hp + Math.ceil(s.maxHp / 3))
  spawn(s, run, 'wild', rooms[1 + (s.floor % 2)])
  if (s.floor === maps[run.mapId].floors) spawn(s, run, 'boss', portal, true)
  if (s.portalKnown) s.visible.add(portal)
  reveal(s)
  notice(s, 'enter', floorPath(run.mapId, run.seed, s.floor) + ' 진입')
}
function start(run: RecordOfRun): Simulation {
  const launch = run.launch ?? defaultLaunch, species = formOf(speciesById.get(launch.speciesId)!, launch.form)
  const stats = statsFor(species, launch.level, launch.ivs)
  const s: Simulation = { launch, species, hp: stats[0], maxHp: stats[0], power: Math.max(stats[1], stats[3]),
    focus: 0, wear: 0, turn: 0, floor: 1, tile: 0, facing: 'down', layout: layout(run, 1), path: [], target: 1,
    visible: new Set(), portalKnown: false, crisis: false, foes: [], moments: [], exp: 0, inputCount: 0 }
  enter(s, run)
  return s
}
function applyInputs(s: Simulation, run: RecordOfRun) {
  while (s.inputCount < run.inputs.length && run.inputs[s.inputCount].turn <= s.turn) {
    const input = run.inputs[s.inputCount++]
    const draw = randomStream(seedFor([run.seed, s.turn, input.kind, s.inputCount].join('/'))).next
    if (input.kind === 'focus') {
      s.focus = Math.min(100, s.focus + (input.amount ?? 100))
    } else if (input.kind === 'success') {
      if (!s.portalKnown && draw() < .5) {
        s.visible.add(s.layout.portal)
        s.portalKnown = true
        s.target = 3
        s.path = []
        notice(s, 'treasure', '작업 완료! 포털 위치를 발견했다.')
      } else {
        s.treasure = s.tile
        notice(s, 'treasure', '작업 완료! 회복 데이터가 나타났다.')
      }
    } else if (!s.crisis) {
      s.crisis = true
      if (s.focus === 100) {
        s.focus = 0
        notice(s, 'crisis', '버그 발생! 집중으로 함정을 피했다.')
      } else if (draw() < .5) {
        s.hp = Math.max(1, s.hp - Math.ceil(s.maxHp * .08))
        notice(s, 'crisis', '버그 발생! 데이터 함정을 밟았다.')
      } else {
        spawn(s, run, 'bug', s.tile)
        notice(s, 'crisis', '버그 발생! 통로에 강적이 나타났다.', s.foes.at(-1)!.species.id)
      }
    }
  }
}

function fight(s: Simulation, foe: Foe, run: RecordOfRun) {
  const focus = s.focus >= 100
  if (focus) s.focus = 0
  const match = Math.max(...s.species.types.map(t => typeEffectiveness(t, foe.species.types)))
  const fraction = Math.max(.34, Math.min(.75, .38 + .13 * match + .07 * Math.tanh(s.power / foe.maxHp - 1)))
  const first = !foe.attacked
  foe.attacked = true
  if (first) notice(s, foe.boss ? 'boss' : 'battle', (foe.boss ? '최심부 보스 ' : '야생 ') + foe.species.name + ' 등장', foe.species.id)
  if (foe.boss && first) {
    // The boss opens with an overload. Its strength is rolled only once per
    // seed; the expedition's remaining health and a charged dodge matter.
    const pressure = randomStream(seedFor(run.seed + '/' + run.mapId + '/overload')).next()
    const chance = clearChance(s.launch, run.mapId, s.launch.attempt)
    const condition = .025 * (s.hp / s.maxHp - 1) + (focus ? .015 : 0)
    s.hp = chance >= 1 || pressure < chance + condition ? Math.max(1, Math.floor(s.hp * .65)) : 0
    if (s.hp === 0) return
  }
  foe.hp = Math.max(0, foe.hp - Math.ceil(foe.maxHp * fraction * (focus ? 2.2 : 1)))
  if (!foe.hp) {
    s.exp += Math.max(1, Math.ceil(koExp(foe.species.baseExp, foe.level, s.launch.level, true) / 10))
    s.foes = s.foes.filter(f => f !== foe)
    if (!first) notice(s, 'battle', foe.species.name + ' 격퇴' + (focus ? ' · 집중 공격' : ''), foe.species.id)
  } else if (!foe.boss) {
    const hit = Math.max(...foe.species.types.map(t => typeEffectiveness(t, s.species.types)))
    const strength = foe.id.endsWith('-bug') ? .07 : .045
    const endured = clearChance(s.launch, run.mapId, s.launch.attempt) >= 1
    s.hp = Math.max(endured ? 1 : 0, s.hp - Math.ceil(s.maxHp * strength * Math.min(2, hit)))
  }
}
function move(s: Simulation, tile: number) {
  const delta = tile - s.tile
  s.facing = delta === 1 ? 'right' : delta === -1 ? 'left' : delta > 0 ? 'down' : 'up'
  s.tile = tile
  reveal(s)
}
function step(s: Simulation, run: RecordOfRun) {
  s.turn++
  if (s.treasure === s.tile) {
    s.hp = Math.min(s.maxHp, s.hp + Math.ceil(s.maxHp / 5))
    delete s.treasure
  }
  const foe = s.foes.find(f => f.tile === s.tile)
  if (foe) fight(s, foe, run)
  else if (s.tile === s.layout.portal) {
    if (s.floor === maps[run.mapId].floors) s.outcome = 'clear'
    else {
      s.layout = layout(run, ++s.floor)
      enter(s, run)
    }
  } else {
    const goal = s.layout.rooms[s.target]
    if (!s.path.length) s.path = route(s.layout.view, s.tile, goal)
    move(s, s.path.shift()!)
    if (s.layout.view.tiles[s.tile] === 2) {
      const gimmick = maps[run.mapId].gimmick
      if (gimmick === 'ice' && s.path.length) move(s, s.path.shift()!)
      else if (gimmick === 'lava' || (gimmick === 'rockfall' && s.turn % 3 === 0)) {
        // Carry chip damage between tiles so a 12-HP recruit does not lose a
        // full twelfth of its health for each 1.2% terrain hit.
        s.wear += s.maxHp * .012
        s.hp = Math.max(1, s.hp - Math.floor(s.wear))
        s.wear %= 1
      }
    }
    if (s.tile === goal && s.target < 3) s.target++
  }
  if (s.hp === 0) s.outcome = 'faint'
  if (s.outcome) notice(s, s.outcome, floorPath(run.mapId, run.seed, s.floor) + (s.outcome === 'clear' ? ' 최심부 탐험 완료' : '에서 쓰러져 귀환'))
}
function snapshot(s: Simulation): Frame {
  const view = s.layout.view, moment = s.moments.at(-1)
  const items: Frame['items'] = []
  if (s.visible.has(s.layout.portal)) items.push({ pos: point(view, s.layout.portal), kind: 'stairs' })
  if (s.treasure !== undefined) items.push({ pos: point(view, s.treasure), kind: 'treasure' })
  return { turn: s.turn, floor: s.floor, pos: point(view, s.tile), facing: s.facing, hp: s.hp, maxHp: s.maxHp, focus: s.focus,
    enemies: s.foes.filter(f => s.visible.has(f.tile)).map(f => ({ id: f.id, speciesId: f.species.id, pos: point(view, f.tile), hp: f.hp, maxHp: f.maxHp })),
    items, revealed: [...s.visible], ...(moment?.turn === s.turn && { moment: { ...moment } }) }
}

/** Inclusive turn numbers; turn zero is the entrance before the first move. */
export function frames(run: RecordOfRun, fromTurn: number, toTurn: number): Frame[] {
  const end = Math.min(Math.floor(toTurn), run.turns)
  if (end < 0 || end < fromTurn || !Number.isFinite(end)) return []
  const s = start(run), result = []
  while (true) {
    applyInputs(s, run)
    if (s.turn >= fromTurn) result.push(snapshot(s))
    if (s.turn >= end || s.outcome) break
    step(s, run)
  }
  return result
}
export function replay(footprint: Footprint): Frame[] {
  const result = frames(footprint, 0, footprint.turns)
  const last = result.at(-1)
  if (last && footprint.outcome === 'recall') last.moment = { turn: last.turn, floor: last.floor, kind: 'recall',
    text: floorPath(footprint.mapId, footprint.seed, last.floor) + '에서 수련을 마치고 귀환' }
  return result
}

// Save transitions clone game state. Cache only derived cursors and check the
// consumed input prefix before reuse, including divergent saves/rebased writes.
const cursors = new Map<string, { sim: Simulation; inputs: IsekaiInput[] }>()
function resume(run: IsekaiRun) {
  const key = JSON.stringify([run.uid, run.mapId, run.seed, run.startedAt, run.launch])
  const old = cursors.get(key)
  const reusable = old && old.sim.turn <= run.turns && old.inputs.every((p, i) => {
    const q = run.inputs[i]
    return q?.turn === p.turn && q.kind === p.kind && (p.kind !== 'focus' || (q.kind === 'focus' && p.amount === q.amount))
  }) && !(run.inputs[old.inputs.length]?.turn < old.sim.turn)
  const cursor = reusable ? old : { sim: start(run), inputs: [] }
  cursors.delete(key)
  cursors.set(key, cursor)
  if (cursors.size > 4) cursors.delete(cursors.keys().next().value!)
  const s = cursor.sim
  while (s.turn < run.turns && !s.outcome) { applyInputs(s, run); step(s, run) }
  applyInputs(s, run)
  for (let i = cursor.inputs.length; i < s.inputCount; i++) cursor.inputs.push({ ...run.inputs[i] })
  return cursor
}

/** The bounded journal can contain several moments on the same turn. */
export function recentMoments(run: IsekaiRun): Moment[] {
  return resume(run).sim.moments.map(moment => ({ ...moment }))
}

export function advance(state: GameState, uid: string, turns: number, now?: number): void {
  const run = state.isekai?.runs.find(r => r.uid === uid)
  if (!run || !Number.isSafeInteger(turns) || turns < 0) return
  const cursor = resume(run), s = cursor.sim, before = s.exp
  for (let i = 0; i < turns && !s.outcome; i++) { step(s, run); applyInputs(s, run) }
  run.turns = s.turn
  run.focus = s.focus
  for (let i = cursor.inputs.length; i < s.inputCount; i++) cursor.inputs.push({ ...run.inputs[i] })
  if (s.exp > before) addExp(state.box[uid], s.exp - before)
  if (s.outcome) finish(state, run, s.outcome, s.floor, s.moments.slice(0, -1), now ?? run.startedAt)
}
export function recall(state: GameState, uid: string, now: number): boolean {
  const run = state.isekai?.runs.find(r => r.uid === uid)
  if (!run) return false
  const s = resume(run).sim
  finish(state, run, 'recall', s.floor, s.moments, now)
  return true
}
