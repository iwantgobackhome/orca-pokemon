// Run with Node 24. --samples=N selects the number of independent expeditions
// per map/profile; each expedition keeps its member and retries until a stone.
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { createGame } from '../src/engine/progression.ts'
import { maps } from '../src/engine/isekai/maps.ts'
import { trainingEvent, trainingSignal, turnsPerTool } from '../src/engine/isekai/training.ts'

const samples = Number(process.argv.find(arg => arg.startsWith('--samples='))?.slice(10) ?? 1200)
if (!Number.isSafeInteger(samples) || samples < 1) throw new RangeError('표본 수는 양의 정수여야 합니다.')
// weekly.tools counts actual hooks; weekly.successes/failures count credited
// completions. 30 tools is a big task, and odds.ts treats 100k tokens as one
// fallback roll. Profiles model a mix of short tasks and longer sessions.
const profiles = {
  light: { tools: 45, tokens: 600_000, done: 3 },
  normal: { tools: 75, tokens: 1_500_000, done: 5 },
  heavy: { tools: 150, tokens: 3_000_000, done: 10 },
}
const members = [1,65,179,255,443,531]
const levels = [1,10,30,50,75,100]
const uid = 'p-2'
function expedition(mapId, sample, profile) {
  const state = createGame(0)
  state.starterId = 7
  const draw = randomStream(seedFor('isekai/v1/' + mapId + '/' + sample)).next
  const speciesId = members[sample % members.length]
  const level = levels[(sample + Math.floor(sample / members.length)) % levels.length]
  const ivs = Array.from({ length: 6 }, () => Math.floor(draw() * 32))
  const member = state.box[uid] = { uid, speciesId, level, ivs, exp: 0, caughtAt: 0, friendship: 70, partyExpRemainder: 0 }
  let calls = 0, firstCalls = 0, attempts = 0, firstWon = false
  while (!member.megaStones?.length) {
    trainingEvent(state, { type: 'isekai.send', uid, mapId }, calls, draw)
    attempts++
    while (state.isekai.runs.length) {
      const slot = calls++ % profile.tools
      // Poll three times per completion. Failure/cancellation is one in six.
      if (Math.floor((slot + 1) * 3 * profile.done / profile.tools) > Math.floor(slot * 3 * profile.done / profile.tools))
        trainingSignal(state, 'tokens', calls, profile.tokens / (3 * profile.done))
      if (Math.floor((slot + 1) * profile.done / profile.tools) > Math.floor(slot * profile.done / profile.tools))
        trainingSignal(state, draw() < 1/6 ? 'failure' : 'success', calls)
      trainingSignal(state, 'tool', calls)
      if (calls > 3000) throw new Error('포털에 도달하지 못했습니다.')
    }
    if (attempts === 1) {
      firstCalls = calls
      firstWon = member.footprints.at(-1).outcome === 'clear'
    }
  }
  return { firstWon, firstDays: firstCalls / profile.tools, stoneDays: Math.ceil(calls / profile.tools), level }
}

console.log('일일 가정 (도구 / 토큰 / 완료)', profiles)
console.log('표본', samples, '종', members.join('/'), '레벨', levels.join('/'), '완료 실패·취소 1/6')
console.log('| 맵 | 코딩량 | 1회 성공률 | 1회 평균 활동일 | 첫 스톤 평균 일차 | 최장 일차 |')
console.log('|---|---|---:|---:|---:|---:|')
const byLevel = []
for (const [mapId,map] of Object.entries(maps)) {
  for (const [label,profile] of Object.entries(profiles)) {
    let wins = 0, days = 0, firstStone = 0, longest = 0
    const buckets = new Map(levels.map(l => [l, { n: 0, wins: 0, days: 0 }]))
    for (let i = 0; i < samples; i++) {
      const r = expedition(mapId, i, profile)
      wins += Number(r.firstWon); days += r.firstDays; firstStone += r.stoneDays
      longest = Math.max(longest, r.stoneDays)
      const row = buckets.get(r.level)
      row.n++
      row.wins += Number(r.firstWon)
      row.days += r.firstDays
    }
    console.log('| ' + [map.name,label,(100 * wins / samples).toFixed(1) + '%',(days / samples).toFixed(2),
      (firstStone / samples).toFixed(2),longest].join(' | ') + ' |')
    if (label === 'normal') for (const [level, row] of buckets) {
      if (row.n) byLevel.push([map.name, level, row.n, (100 * row.wins / row.n).toFixed(1) + '%', (row.days / row.n).toFixed(2)])
    }
  }
}
if (process.argv.includes('--levels')) {
  console.log('| 보통 코딩량 | 레벨 | 표본 | 1회 성공률 | 1회 평균 활동일 |')
  console.log('|---|---:|---:|---:|---:|')
  for (const row of byLevel) console.log('| ' + row.join(' | ') + ' |')
}
// Volcano rooms are at most 9 + 7 + 9 steps apart in exploration order.
// Each floor has one portal turn, at most one wild and one bug (3 hits each).
// On retry the straight service passage (<=7 steps) avoids the wild room.
// The boss adds <=3 turns per attempt; the fifth retry always endures.
const floors = maps.volcano.floors, first = floors * (25 + 1 + 6) + 3, retry = floors * (7 + 1 + 3) + 3
const maxCalls = Array.from({ length: 6 }, (_, a) => Math.ceil((a ? retry : first) / turnsPerTool(a))).reduce((a,b) => a+b)
console.log('화산 재도전 포함 도구 호출 상한', maxCalls, '회, 활동일 상한', Object.fromEntries(
  Object.entries(profiles).map(([label, profile]) => [label, Math.ceil(maxCalls / profile.tools)])))
