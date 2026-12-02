// Node 24. --samples=N selects journeys per cohort/profile; --levels also
// prints level strata for regular departures on the normal coding profile.
import assert from 'node:assert/strict'
import megas from '../data/megas.json' with { type: 'json' }
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { autoEvolve } from '../src/engine/evolution.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'
import { catalog, clearChance, maps, nextDestination } from '../src/engine/isekai/maps.ts'
import { trainingEvent, trainingSignal, turnsPerTool } from '../src/engine/isekai/training.ts'

const samples = Number(process.argv.find(arg => arg.startsWith('--samples='))?.slice(10) ?? 1200)
if (!Number.isSafeInteger(samples) || samples < 1) throw new RangeError('표본 수는 양의 정수여야 합니다.')
// weekly.tools counts actual hooks, and 30 hooks is a big task. A normal
// profile models five tasks averaging 15 hooks. Tokens charge focus.
const profiles = {
  light: { tools: 45, tokens: 600_000, done: 3 },
  normal: { tools: 75, tokens: 1_500_000, done: 5 },
  heavy: { tools: 150, tokens: 3_000_000, done: 10 },
}
const levels = [1,10,30,50,75,100]
const targets = new Set(megas.map(form => form.speciesId))
const eligible = id => targets.has(id) || catalog[id-1].evolvesTo.some(e => eligible(e.to))
const species = catalog.filter(p => eligible(p.id))
const levelOneChance = p => clearChance({ speciesId: p.id, level: 1 }, 'volcano', 0)
const weakest = species.reduce((a,b) => levelOneChance(a) <= levelOneChance(b) ? a : b)
const scenarios = { first: '첫 파견', regular: '기존 수련 이력', weakest: '최약 상성 화산' }

function expedition(scenario, sample, profile) {
  const weak = scenario === 'weakest'
  const speciesId = weak ? weakest.id : species[sample % species.length].id
  const level = weak ? 1 : levels[(sample + Math.floor(sample / species.length)) % levels.length]
  const date = new Date(2026, 0, 1 + Math.floor(sample / 32), 9)
  const start = date.getTime()
  const draw = randomStream(seedFor('isekai/destination/' + scenario + '/' + sample)).next
  const state = createGame(start)
  state.starterId = 7
  addPokemon(state, 7, 5, start, undefined, undefined, () => .5)
  if (scenario !== 'first') {
    // A separate trainee's actual recall opens the full pool without granting a stone.
    const prior = addPokemon(state, 25, 5, start, undefined, undefined, () => .5)
    trainingEvent(state, { type: 'isekai.send', uid: prior.uid }, start, () => .5)
    trainingEvent(state, { type: 'isekai.recall', uid: prior.uid }, start, () => .5)
  }
  state.nextId = 3 + sample % 32
  const member = addPokemon(state, speciesId, level, start, undefined, undefined, weak ? () => 0 : draw)
  const uid = member.uid
  if (weak && nextDestination(state, uid, start) !== 'volcano') return null

  let calls = 0, attempts = 0, firstCalls = 0, firstWon = false, mapId
  let dayStart = start
  while (!member.megaStones?.length) {
    trainingEvent(state, { type: 'isekai.send', uid }, dayStart + calls % profile.tools * 60_000, draw)
    const run = state.isekai.runs[0]
    mapId ??= run.mapId
    assert.equal(run.mapId, mapId)
    assert.equal(run.attempt, attempts++)
    while (state.isekai.runs.length) {
      const slot = calls % profile.tools, now = dayStart + slot * 60_000
      if (Math.floor((slot + 1) * 3 * profile.done / profile.tools) > Math.floor(slot * 3 * profile.done / profile.tools))
        trainingSignal(state, 'tokens', now, profile.tokens / (3 * profile.done))
      if (Math.floor((slot + 1) * profile.done / profile.tools) > Math.floor(slot * profile.done / profile.tools))
        trainingSignal(state, draw() < 1/6 ? 'failure' : 'success', now)
      const beforeExp = member.exp
      trainingSignal(state, 'tool', now)
      if (!state.isekai.runs.length && (member.level > run.launch.level || member.exp > beforeExp))
        autoEvolve(state, member, catalog, now)
      calls++
      if (calls % profile.tools === 0) {
        const tomorrow = new Date(dayStart)
        tomorrow.setDate(tomorrow.getDate() + 1)
        dayStart = tomorrow.getTime()
      }
      assert.ok(calls <= 590, '재도전을 포함한 최장 호출 상한 초과')
    }
    const record = member.footprints.at(-1)
    if (attempts === 1) { firstCalls = calls; firstWon = record.outcome === 'clear' }
    if (state.isekai.pendingChoice) trainingEvent(state, { type:'isekai.choose', uid, stone:'x' }, record.endedAt, draw)
  }
  return { mapId, level, firstWon, firstDays: firstCalls / profile.tools, stoneDay: Math.ceil(calls / profile.tools) }
}

const empty = () => ({ count: 0, wins: 0, days: 0, stone: 0, longest: 0 })
function record(row, run) {
  row.count++
  row.wins += Number(run.firstWon)
  row.days += run.firstDays
  row.stone += run.stoneDay
  row.longest = Math.max(row.longest, run.stoneDay)
}
function result(row) {
  return [row.count,(100 * row.wins / row.count).toFixed(1) + '%',(row.days / row.count).toFixed(2),
    (row.stone / row.count).toFixed(2),row.longest]
}
function table(title, rows) {
  const header = [title,'코딩량','표본','첫 성공률','시도당 활동일','첫 스톤 평균 일차','실측 최장 일차']
  console.log('| ' + header.join(' | ') + ' |')
  console.log('|---|---|---:|---:|---:|---:|---:|')
  for (const row of rows) console.log('| ' + row.join(' | ') + ' |')
}

console.log('일일 도구·토큰·완료', profiles, '완료 실패·취소 1/6')
console.log('메가 계통', species.length, '종, 레벨', levels.join('/'), '최약 상성', weakest.id, weakest.name, weakest.types)
const summary = [], byMap = [], byLevel = []
for (const [label,profile] of Object.entries(profiles)) {
  for (const scenario of Object.keys(scenarios)) {
    const all = empty(), mapRows = new Map(), levelRows = new Map()
    for (let sample = 0; all.count < samples; sample++) {
      const run = expedition(scenario, sample, profile)
      if (!run) continue
      record(all, run)
      if (!mapRows.has(run.mapId)) mapRows.set(run.mapId, empty())
      record(mapRows.get(run.mapId), run)
      const group = run.mapId + ' Lv.' + run.level
      if (!levelRows.has(group)) levelRows.set(group, empty())
      record(levelRows.get(group), run)
    }
    summary.push([scenarios[scenario],label,...result(all)])
    if (scenario === 'regular') {
      for (const map of Object.values(maps)) {
        if (mapRows.has(map.id)) byMap.push([map.name,label,...result(mapRows.get(map.id))])
      }
      if (label === 'normal') for (const [group,row] of levelRows) byLevel.push([group,label,...result(row)])
    }
  }
}
table('출발 조건', summary)
table('기존 수련 이력의 배정 맵', byMap)
if (process.argv.includes('--levels')) table('맵·레벨', byLevel)

// Bounds include a bug, wild encounter and portal every floor, plus the boss.
// The coast adds at most two detour steps. Retry paths need at most seven steps.
function maxCalls(map, maxSteps, retries) {
  for (const p of catalog) assert.equal(clearChance({ speciesId: p.id, level: 1 }, map.id, retries), 1)
  const first = map.floors * (maxSteps + 1 + 6) + 3, retry = map.floors * (7 + 1 + 3) + 3
  return Array.from({ length: retries + 1 }, (_,a) => Math.ceil((a ? retry : first) / turnsPerTool(a)))
    .reduce((a,b) => a + b)
}
const limits = Object.values(maps).map(map => ({ difficulty: map.difficulty,
  calls: maxCalls(map, map.id === 'coast' ? 27 : 25, map.difficulty === 'beginner' ? 2 : map.difficulty === 'mid' ? 4 : 5) }))
for (const [name, limit] of [['첫 파견',Math.max(...limits.filter(m => m.difficulty === 'beginner').map(m => m.calls))],
    ['전체 맵',Math.max(...limits.map(m => m.calls))]]) {
  console.log(name, '보장 호출 상한', limit, '활동일', Object.fromEntries(
    Object.entries(profiles).map(([label,p]) => [label, Math.ceil(limit / p.tools)])))
}
