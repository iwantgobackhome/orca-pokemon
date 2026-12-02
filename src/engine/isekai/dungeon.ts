import { randomStream, seedFor } from '../battle/random.ts'
import type { FloorView, IsekaiMapId, Tile } from './contract.ts'
import { maps } from './maps.ts'

export type FloorKey = { seed: number; mapId: IsekaiMapId }
export type Layout = { view: FloorView; rooms: number[]; portal: number }

export function layout(run: FloorKey, floor: number): Layout {
  if (!Number.isInteger(floor) || floor < 1 || floor > maps[run.mapId].floors) throw new RangeError('수련 층 범위를 확인해 주세요.')
  const draw = randomStream(seedFor([run.seed, run.mapId, floor, 'tiles'].join('/'))).next
  const w = 15, h = 12, tiles = Array<Tile>(w * h).fill(0)
  const flipX = draw() < .5, flipY = draw() < .5
  const ix = (x: number, y: number) => (flipY ? h - 1 - y : y) * w + (flipX ? w - 1 - x : x)
  const left = 2 + Math.floor(draw() * 2), right = 10 + Math.floor(draw() * 2)
  const top = 2 + Math.floor(draw() * 2), bottom = 8 + Math.floor(draw() * 2)
  const points = [[left,top],[right,top],[right,bottom],[left,bottom]]
  const rooms = points.map(([x, y]) => ix(x, y))
  for (const [x,y] of points) {
    const half = draw() < .5 ? 1 : 2
    for (let dy = -1; dy <= 1; dy++) for (let dx = -half; dx <= half; dx++) tiles[ix(x + dx, y + dy)] = 1
  }
  // A service passage also joins the entrance to the portal. Discovering the
  // exit early (or remembering it on a retry) makes this route available.
  for (let x = left; x <= right; x++) tiles[ix(x, top)] = tiles[ix(x, bottom)] = 1
  for (let y = top; y <= bottom; y++) tiles[ix(left, y)] = tiles[ix(right, y)] = 1
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] !== 1 || rooms.includes(i)) continue
    if (run.mapId !== 'coast' && draw() < .19) tiles[i] = 2
  }
  if (run.mapId === 'coast') {
    const y = draw() < .5 ? top : bottom, x = left + 2 + Math.floor(draw() * 3)
    tiles[ix(x, y)] = 4
    for (let dx = -1; dx <= 1; dx++) tiles[ix(x + dx, y - 1)] = 1
  } else tiles[ix(left + 1, top)] = 2
  const portal = rooms[3]
  tiles[portal] = 3
  return { view: { mapId: run.mapId, floor, w, h, tiles }, rooms, portal }
}

export function floorView(run: FloorKey, floor: number): FloorView {
  return layout(run, floor).view
}

// Compute a route once for each destination, following traversable tile edges.
export function route(view: FloorView, start: number, goal: number): number[] {
  const parent = new Int16Array(view.tiles.length).fill(-1), queue = [start]
  parent[start] = start
  for (let i = 0; i < queue.length && parent[goal] < 0; i++) {
    const at = queue[i]
    for (const next of [at - view.w, at + view.w, at - 1, at + 1]) {
      if (Math.abs(at % view.w - next % view.w) > 1 || parent[next] !== -1 || !view.tiles[next] || view.tiles[next] === 4) continue
      parent[next] = at
      queue.push(next)
    }
  }
  if (parent[goal] < 0) throw new Error('포털로 이어지는 통로가 없습니다.')
  const path = []
  for (let at = goal; at !== start; at = parent[at]) path.push(at)
  return path.reverse()
}
