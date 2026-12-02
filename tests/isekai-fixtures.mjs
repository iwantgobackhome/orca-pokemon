// Regenerate with node tests/isekai-fixtures.mjs. The final three floors of
// each route provide 198 consecutive Frame snapshots for the standalone preview.
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const maps = {
  forest: [6, 1, 10, ['node_modules', 'lib', 'root']],
  coast: [6, 7, 98, ['stream', 'buffer', 'delta']],
  cavern: [10, 25, 74, ['legacy', 'archive', 'core']],
  snowfield: [10, 133, 220, ['cache', 'cold', 'store']],
  volcano: [15, 4, 218, ['clock', 'thermal', 'core']]
}
const width = 25, height = 16, steps = 66
const stops = [[3, 9], [6, 9], [6, 5], [10, 5], [10, 7], [8, 7], [8, 10],
  [13, 10], [13, 7], [17, 7], [17, 4], [20, 4], [20, 8], [16, 8], [16, 11], [21, 11]]
function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function buildFloor(mapId, floor, seed) {
  const rand = randomSource(seed), tiles = Array(width * height).fill(0)
  const mirror = floor % 2 === 0
  const points = stops.map(([x, y]) => [x, mirror ? height - 1 - y : y])
  const route = [points[0]]
  for (const [tx, ty] of points.slice(1)) {
    let [x, y] = route.at(-1)
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x); y += Math.sign(ty - y)
      route.push([x, y])
    }
  }
  // Irregular rooms meet at narrow traces. Vary their edges per floor and seed.
  for (const [cx, cy] of points) {
    const rx = 2 + Math.floor(rand() * 2), ry = 1 + Math.floor(rand() * 3)
    for (let y = Math.max(1, cy - ry); y < Math.min(height - 1, cy + ry + 1); y++) {
      for (let x = Math.max(1, cx - rx); x < Math.min(width - 1, cx + rx + 1); x++) {
        if (Math.abs(cx - x) === rx && Math.abs(cy - y) === ry) continue
        const v = rand()
        tiles[y * width + x] = v < .07 ? 0 : v < .2 ? 2 : v < .24 ? 4 : 1
      }
    }
  }
  for (const [x, y] of route) tiles[y * width + x] = 1
  const [ex, ey] = route.at(-1)
  tiles[ey * width + ex] = 3
  return { layout: { mapId, floor, w: width, h: height, tiles }, route }
}
function reveal(layout, pos, known) {
  for (let y = Math.max(0, pos[1] - 5); y < Math.min(height, pos[1] + 6); y++) {
    for (let x = Math.max(0, pos[0] - 5); x < Math.min(width, pos[0] + 6); x++) {
      const dx = x - pos[0], dy = y - pos[1], n = Math.max(Math.abs(dx), Math.abs(dy))
      if (dx * dx + dy * dy > 27) continue
      let blocked = false
      for (let i = 1; i < n; i++) {
        const kind = layout.tiles[Math.round(pos[1] + dy * i / n) * width + Math.round(pos[0] + dx * i / n)]
        if (kind === 0 || (kind === 2 && layout.mapId === 'forest')) { blocked = true; break }
      }
      if (!blocked) known.add(y * width + x)
    }
  }
  return [...known].sort((a, b) => a - b)
}
function direction([x, y], [nx, ny], last) {
  if (nx !== x) return nx > x ? 'right' : 'left'
  if (ny !== y) return ny > y ? 'down' : 'up'
  return last
}
function encounterPosition(layout, route, index) {
  const [x, y] = route[Math.min(route.length - 1, index + 2)]
  const candidates = [[x + 1, y], [x - 1, y], [x, y - 1], [x, y + 1]]
  return candidates.find(([cx, cy]) => layout.tiles[cy * width + cx] === 1 &&
    !route.slice(index, index + 9).some(([rx, ry]) => rx === cx && ry === cy)) || route[index + 2]
}
export function generateFixtures() {
  return Object.fromEntries(Object.entries(maps).map(([mapId, [depth, speciesId, wild, segments]], m) => {
    const floors = [], frames = []
    let hp = 96
    for (let level = 0; level < 3; level++) {
      const floor = depth - 2 + level
      const { layout, route } = buildFloor(mapId, floor, 7309 + 97 * m + floor)
      floors.push(layout)
      const path = '~/' + mapId + '/' + segments.slice(0, level + 1).join('/')
      const events = new Map([
        [0, ['enter', path + '에 진입했다.']], [12, ['treasure', '회로 틈에서 데이터 조각을 발견했다.']],
        [23, ['battle', '야생 포켓몬이 신호를 따라 다가왔다.']], [38, ['crisis', '불안정한 타일에서 오류 신호가 번졌다.']],
        [52, level === 2 ? ['boss', '최심부의 수문장이 나타났다.'] : ['treasure', '다음 층의 포털을 찾아냈다.']]
      ])
      if (level === 2) events.set(steps - 1, ['clear', '최심부에서 데이터 결정을 발견했다.'])
      let facing = 'right', enemyPos
      const discovered = new Set()
      for (let t = 0; t < steps; t++) {
        const index = Math.floor(t * (route.length - 1) / (steps - 1))
        const pos = route[index], turn = level * steps + t + 1
        if (t) facing = direction(frames.at(-1).pos, pos, facing)
        if (t === 23 || t === 37 || t === 52) enemyPos = encounterPosition(layout, route, index)
        const seenEnemy = (t >= 23 && t < 31) || (t >= 37 && t < 46) || (level === 2 && t >= 52 && t < 61)
        const event = events.get(t)
        if (t === 26 || t === 39) hp -= 5
        const treasurePos = route[Math.floor(route.length * .23)]
        const items = [{ pos: route.at(-1), kind: 'stairs' }]
        if (t < 13) items.push({ pos: treasurePos, kind: 'treasure' })
        frames.push({ turn, floor, pos, facing, hp, maxHp: 96, focus: (turn * 3) % 101,
          enemies: seenEnemy ? [{ id: 'wild-' + floor + '-' + (t < 31 ? 1 : t < 46 ? 2 : 3),
            speciesId: wild, pos: enemyPos, hp: (t < 31 ? t >= 27 : t < 46 ? t >= 40 : t >= 57) ? 11 : 18, maxHp: 18 }] : [],
          items, revealed: reveal(layout, pos, discovered),
          ...(event && { moment: { turn, floor, kind: event[0], text: event[1],
            ...(event[0] === 'battle' || event[0] === 'boss' ? { speciesId: wild } : {}) } }) })
      }
    }
    return [mapId, { speciesId, floors, frames }]
  }))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = generateFixtures()
  const entries = Object.entries(fixture).map(([map, { speciesId, floors, frames }]) =>
    JSON.stringify(map) + ':{"speciesId":' + speciesId + ',"floors":[' + floors.map(f => JSON.stringify(f)).join(',\n') +
    '],"frames":[\n' + frames.map(f => JSON.stringify(f)).join(',\n') + '\n]}')
  await writeFile(new URL('./preview/isekai-fixtures.json', import.meta.url), '{\n' + entries.join(',\n') + '\n}\n')
}
