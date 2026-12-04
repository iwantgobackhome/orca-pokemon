import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, EGG_TOKENS, transition, validateGame, weeklyReport } from '../src/engine/index.ts'
import { localDay } from '../src/engine/shop.ts'
import { bestCatchScore, isoWeek } from '../src/engine/weekly.ts'
import { toolBaseline } from '../src/engine/tools.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { device, fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const catalog = await readCatalog()
const monday = new Date(2026, 11, 28, 12).getTime()
const sunday = new Date(2027, 0, 3, 23, 59).getTime()
const nextMonday = new Date(2027, 0, 4).getTime()
const tick = {type: 'tick'}, status = {status: 'local', message: '로컬', lastSyncedAt: null}
const step = (s, event, at = monday, rng = () => .99) => transition(s, event, catalog, at, rng)
const start = (at = monday) => step(createGame(at), {type: 'starter', speciesId: 7}, at, () => 0)
const done = (id, outcome) => ({type: 'done', id, outcome})
const tool = name => ({type: 'tool', name})
const poll = total => ({type: 'tokens', sessions: [{id: 'session', total}]})
const toss = s => ({type: 'throw', encounterId: s.encounter.id, ball: 'ball', timing: 1})
const view = (s, at = monday) => snapshot(s, catalog, status, 1, at).state.weeklyReport

test('weekly counts committed tool, completion, encounter and capture effects without action data', () => {
  let s = start()
  assert.deepEqual(s.weekly.activeDays, [])
  for (const name of ['bash', 'apply_patch', 'read_file', 'web.run', 'spawn_agent', 'private/prompt/or/path'])
    s = step(s, tool(name))
  s = step(s, done('completed', 'success'))
  s = step(s, done('completed', 'failure'))
  s = step(s, done('failed', 'failure'))
  s = step(s, done('ignored', 'unknown'))
  s = step(s, tool('read'), monday, () => 0)
  assert.equal(s.encounter.speciesId, 1)
  const attempt = toss(s)
  s = step(s, attempt) // missed
  assert.equal(s.weekly.catches, 0)
  s = step(s, attempt, monday, () => 0)
  s = step(s, attempt) // stale
  const nextDay = new Date(2026, 11, 29, 12).getTime()
  s = step(s, done('canceled', 'cancellation'), nextDay)
  s = step(s, done('canceled', 'success'), nextDay)
  const {current, previous, history} = view(s, nextDay)
  assert.deepEqual(s.weekly.tools, {shell:1, write:1, read:2, web:1, agent:1, other:1})
  assert.deepEqual(current.totals, {tools:7, successes:1, failures:1, encounters:1, catches:1,
    shinies:1, newDex:2, researchClaimed:0, activeDays:2})
  assert.deepEqual(current.activeDays, ['2026-12-28', '2026-12-29'])
  assert.deepEqual(current.topTool, {group:'read', title:'탐색가', count:2})
  assert.deepEqual(current.topTypes, [{type:'grass', count:1}, {type:'poison', count:1}])
  assert.deepEqual(current.bestCatch, {speciesId:1, name:'이상해씨', shiny:true, score:1234})
  assert.doesNotMatch(JSON.stringify([s.weekly, current]), /private|prompt|path|bash|apply_patch|spawn_agent|completed/)
  assert.equal(current.delta, null)
  assert.equal(previous, null)
  assert.deepEqual(history, [])
  assert.ok(validateGame(s))
})

test('a token encounter, hatching and evolution count each new species, only a catch marks the day', () => {
  let s = step(start(), poll(0))
  s.eggs[0].speciesId = 4
  s.eggs[0].tokens = EGG_TOKENS - 100_000
  s.box[s.buddy].level = 16 // next growth evolves Squirtle
  s = step(s, poll(100_000), monday, () => 0)
  assert.ok(s.shinyDex[4] === 'caught' && s.encounter.shiny && s.box[s.buddy].speciesId === 8)
  assert.deepEqual([s.weekly.newDex, s.weekly.encounters, s.weekly.catches, s.weekly.shinies], [4, 1, 0, 0])
  assert.deepEqual(s.weekly.tools, {})
  assert.deepEqual(s.weekly.activeDays, [])
  s = step(s, toss(s), monday, () => 0)
  assert.deepEqual([s.weekly.newDex, s.weekly.catches, s.weekly.shinies, ...s.weekly.activeDays], [4, 1, 1, localDay(monday)])
})

test('counts direct successful research claims including the bonus exactly once', () => {
  let s = start()
  const claim = id => { s = step(s, {type:'research.claim', id}) }
  claim('bonus')
  claim(s.research.tasks.find(t => !t.progress).id)
  assert.equal(s.weekly.researchClaimed, 0)
  for (const t of s.research.tasks) t.progress = t.target
  for (const {id} of [...s.research.tasks, {id:'bonus'}]) {
    claim(id)
    claim(id)
  }
  assert.equal(s.weekly.researchClaimed, 4)
  assert.deepEqual(s.weekly.activeDays, [])
  assert.ok(validateGame(s))
})

test('a plain success result counts once, including when the same completion is replayed after rollover', () => {
  const event = done('same-turn', 'success')
  const first = step(start(sunday), event, sunday)
  assert.equal(first.lastResult.kind, 'success')
  assert.equal(first.weekly.successes, 1)
  assert.strictEqual(step(first, event, sunday), first)
  const next = step(first, event, nextMonday)
  assert.equal(next.lastResult.kind, 'weekly')
  assert.equal(next.weeklyHistory[0].successes, 1)
  assert.equal(next.weekly.successes, 0)
  assert.equal(next.counters.successes, 1)
  const second = step(next, done('new-turn', 'success'), nextMonday)
  assert.equal(second.lastResult.kind, 'success')
  assert.equal(second.weekly.successes, 1)
  assert.equal(step(second, tool('read'), nextMonday).weekly.successes, 1)
})

test('a shiny catch on Monday completes research and preserves the throw in the weekly notice and snapshot', () => {
  const wild = step(start(sunday), tool('read'), sunday, () => 0)
  assert.ok(wild.encounter.shiny)
  const before = snapshot(wild, catalog, status, 1.2, sunday)
  // The Monday board draws encounter, catchBall and success, with an ordinary Ball as the target.
  const rolls = [0, .65, 0, 0, 0, ...Array(6).fill(.5)]
  const after = step(wild, { ...toss(wild), timing: 1.2 }, nextMonday, () => rolls.shift())
  assert.equal(rolls.length, 0)
  assert.equal(after.research.tasks.find(t => t.kind === 'catchBall').progress, 1)
  assert.equal(after.weekly.catches, 1)
  assert.equal(after.weekly.shinies, 1)
  assert.equal(after.weeklyHistory[0].encounters, 1)
  const shown = snapshot(after, catalog, status, 1.2, nextMonday).state
  for (const result of [after.lastResult, shown.lastResult]) {
    assert.equal(result.kind, 'weekly')
    assert.equal(result.ball, 'ball')
    assert.equal(result.chance, before.capture.ball)
    assert.equal(result.timing, 1.2)
    assert.equal(result.shiny, true)
    for (const notice of [/잡았어요! 이상해씨/, /리서치 완료! 몬스터볼/, /2026-W53 주간 리포트가 도착/]) assert.match(result.message, notice)
  }
  assert.ok(validateGame(after))
  assert.equal(validateGame({ ...after, lastResult: { ...after.lastResult, chance: 2 } }), false)
  const nextWeek = step(wild, tick, nextMonday)
  assert.equal(nextWeek.lastResult.kind, 'weekly')
  assert.equal(nextWeek.lastResult.ball, undefined)
})

test('local Sunday 23:59 to Monday 00:00 crosses the ISO year once even if the clock rolls back', () => {
  const s = step(start(sunday), done('report-fail', 'failure'), sunday)
  assert.equal(isoWeek('2025-12-29'), '2026-W01')
  assert.equal(s.weekly.week, '2026-W53')
  // A snapshot can also be requested before the first tick has persisted the rollover.
  const before = structuredClone(s)
  assert.equal(view(s, nextMonday).previous.week, '2026-W53')
  assert.deepEqual(s, before)
  const mondayState = step(s, done('report-ok', 'success'), nextMonday)
  assert.equal(mondayState.lastResult.kind, 'weekly')
  assert.deepEqual(mondayState.weeklyHistory, [s.weekly])
  const {current, previous, history} = view(mondayState, nextMonday)
  assert.deepEqual(history, [{week:'2026-W53', successes:0, catches:0}])
  assert.equal(previous.totals.failures, 1)
  assert.equal(current.week, '2027-W01')
  assert.deepEqual(current.delta, {tools:0, successes:1, failures:-1, encounters:0, catches:0, shinies:0,
    newDex:-1, researchClaimed:0, activeDays:0})
  const backwards = step(mondayState, tool('read'), sunday)
  assert.deepEqual(backwards.weeklyHistory, mondayState.weeklyHistory)
  assert.deepEqual(backwards.weekly, mondayState.weekly)
  assert.deepEqual(view(backwards, sunday), view(mondayState, nextMonday))
  assert.strictEqual(step(backwards, tick, nextMonday), backwards)
  assert.ok(validateGame(backwards))
})

test('absence archives the last active week, skips empty weeks and keeps eight completed reports', () => {
  let s = start(monday)
  const jan = day => new Date(2027, 0, day, 12).getTime()
  s = step(s, tick, jan(18))
  assert.equal(s.lastResult.kind, 'weekly')
  assert.deepEqual(s.weeklyHistory.map(w => w.week), ['2026-W53'])
  assert.equal(view(s, jan(18)).previous, null)
  assert.equal(view(s, jan(18)).current.delta, null)
  s = step(s, {type:'buddy', uid:s.buddy}, jan(18))
  s = step(s, tick, jan(25))
  assert.equal(s.lastResult.kind, 'buddy')
  assert.equal(s.weeklyHistory.length, 1)
  const played = []
  for (let i = 0; i < 10; i++) {
    const at = jan(25 + i * 7)
    s = step(s, tool('bash'), at)
    played.push(s.weekly.week)
  }
  s = step(s, tick, jan(25 + 10 * 7))
  assert.deepEqual(s.weeklyHistory.map(w => w.week), played.slice(-8))
  assert.deepEqual(view(s, jan(25 + 10 * 7)).history.map(w => w.week), played.slice(-8))
  assert.ok(validateGame(s))
})

test('best catch orders shiny, rarity, then the actual form capture rate and keeps the first tie', () => {
  const score = (flags, shiny, rate) => bestCatchScore({...catalog[0], ...flags}, shiny, rate)
  assert.ok(score({}, true, 255) > score({legendary:true}, false, 0))
  assert.equal(score({legendary:true}, false, 255), score({mythical:true}, false, 255))
  assert.ok(score({mythical:true}, false, 255) > score({sublegendary:true}, false, 0))
  assert.ok(score({sublegendary:true}, false, 255) > score({}, false, 0))
  let s = start()
  function catchForm(speciesId, captureRate, form) {
    s.encounter = {id:'wild-' + s.nextId++, speciesId, captureRate, expiresAt:monday + 60_000,
      hasThrown:false, ...(form && {form})}
    s.dex[speciesId] ??= 'seen'
    s = step(s, toss(s), monday, () => 0)
    assert.ok(validateGame(s))
  }
  catchForm(774, 255, '코어의 모습')
  assert.equal(s.weekly.bestCatch.score, 0)
  catchForm(774, 30, '유성의 모습')
  assert.equal(s.weekly.bestCatch.score, 225)
  catchForm(1, 45)
  catchForm(4, 45)
  assert.equal(s.weekly.bestCatch.speciesId, 774)
  assert.deepEqual(view(s).current.topTypes, [{type:'flying',count:2}, {type:'rock',count:2}, {type:'fire',count:1}])
  s = start()
  catchForm(1, 45)
  catchForm(4, 45)
  assert.equal(s.weekly.bestCatch.speciesId, 1)
  for (const [group, title] of Object.entries({shell:'터미널 마법사', write:'코드 장인', read:'탐색가',
    web:'웹 서퍼', agent:'팀 리더', other:'만능 트레이너'})) {
    assert.deepEqual(weeklyReport({...s.weekly, tools:{[group]:3}}, catalog).topTool, {group, title, count:3})
  }
  assert.equal(weeklyReport({...s.weekly, tools:{write:1, shell:1}}, catalog).topTool.group, 'shell')
})

test('signed v1 migrates from the first new event and round-trips the archived week', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env)
  const legacy = await pc.save.load()
  assert.equal(legacy.weekly, undefined)
  assert.equal(legacy.toolBaseline, undefined)
  assert.ok(validateGame(legacy))
  assert.equal(view(legacy, sunday).current.totals.tools, 0)
  const played = step(legacy, tool('bash'), sunday)
  assert.equal(played.toolBaseline.shell, 1 / 6 + (1 - 1 / 6) * 2 / 501)
  assert.equal(legacy.toolBaseline, undefined)
  assert.equal(played.weekly.newDex, 0)
  assert.equal(view(played, sunday).current.totals.tools, 1)
  await pc.save.write(played, legacy)
  const archived = step(played, tick, nextMonday)
  await pc.save.write(archived, played)
  assert.deepEqual(await device(env, pc.host).save.load(), archived)
  assert.strictEqual(step(createGame(sunday), tick, nextMonday).weekly, undefined)
})

test('both archived and current tool counts seed a legacy baseline once; each call updates its 500-tool EMA', () => {
  let legacy = step(start(sunday), tool('read'), sunday)
  legacy = step(legacy, tool('bash'), nextMonday)
  delete legacy.toolBaseline
  assert.ok(validateGame(legacy))
  assert.deepEqual(toolBaseline(legacy), { shell: .5, read: .5, write: 0, web: 0, agent: 0, other: 0 })
  let state = legacy
  for (let i = 0; i < 500; i++) state = step(state, tool('bash'), nextMonday)
  const expectedRead = .5 * (1 - 2 / 501) ** 500
  assert.ok(Math.abs(state.toolBaseline.read - expectedRead) < 1e-12)
  assert.ok(Math.abs(state.toolBaseline.shell - (1 - expectedRead)) < 1e-12)
  assert.ok(validateGame(state))
  assert.equal(legacy.toolBaseline, undefined)
})

test('saved tool shares require exactly six finite nonnegative numbers totaling one', () => {
  const s = start(), valid = s.toolBaseline
  const { web, ...missing } = valid
  for (const invalid of [null, undefined, [], {}, missing, { ...valid, extra: 0 }, { ...valid, read: 0 },
    ...[NaN, Infinity, -.1, 1.01, '0.2'].map(read => ({ ...valid, read }))]) {
    assert.equal(validateGame({ ...s, toolBaseline: invalid }), false)
  }
})

test('weekly validation rejects malformed counters, unknown fields, dates and out-of-order history', () => {
  const s = step(step(start(sunday), tool('read'), sunday), tick, nextMonday)
  const w = s.weekly, past = s.weeklyHistory[0]
  for (const patch of [
    {week:'2025-W53'}, {week:'2027-W00'}, {week:'2027-W1'}, {tools:{bash:1}}, {tools:{read:-1}},
    {prompt:'private'}, {newDex:Infinity}, {successes:.5}, {researchClaimed:'1'}, {shinies:1},
    {activeDays:['2027-01-04','2027-01-04']}, {activeDays:['2027-01-03']}, {activeDays:['2027-02-30']},
    {topTypes:{private:1}}, {catches:1, bestCatch:{speciesId:0, shiny:false, score:0}},
    {catches:1, bestCatch:{speciesId:1, shiny:false, score:1024}},
  ]) assert.equal(validateGame({...s, weekly:{...w, ...patch}}), false, JSON.stringify(patch))
  for (const history of [null, {}, [w], [past, past], Array(9).fill(past), [{...w, week:'2026-W52'}]])
    assert.equal(validateGame({...s, weeklyHistory:history}), false, JSON.stringify(history))
  assert.ok(validateGame(s))
})
