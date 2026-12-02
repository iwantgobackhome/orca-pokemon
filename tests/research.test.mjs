import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame, EGG_TOKENS, researchTitle, transition, validateGame, walletView } from '../src/engine/index.ts'
import { encounterEnvironment, gameWeather, HOUR_MS, REAL_WEATHER_MAX_AGE } from '../src/engine/environment.ts'
import { generateResearch } from '../src/engine/research.ts'
import { MAX_LEVEL } from '../src/engine/progression.ts'
import { localDay, MAX_DAY_TOKENS } from '../src/engine/shop.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { playerAction } from '../src/host/requests.ts'
import { gameSession } from '../src/host/game.ts'
import { fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const now = new Date(2026, 10, 27, 12).getTime(), date = localDay(now)
const catalog = await readCatalog()
const rows = [catalog[0], catalog[1], catalog[3]]
const step = (s, event, at = now, rng = () => 0) => transition(s, event, rows, at, rng)
const start = () => step(createGame(now), {type: 'starter', speciesId: 1})
const claim = (s, id, at = now) => step(s, playerAction({type: 'research.claim', id}), at)
const view = (s, at = now) => snapshot(s, catalog, {status:'local', message:'로컬', lastSyncedAt:null}, 1, at).state.research
const tick = {type: 'tick'}, tool = {type: 'tool', name: 'Read'}
const success = id => ({type: 'done', id, outcome: 'success'})
const tokens = total => ({type: 'tokens', sessions: [{id:'session', total}]})
const target = kind => ({encounter: 3, success: 2})[kind] ?? 1
const task = (kind, params = {}) => ({id:date + '/' + kind, kind, params, target:target(kind), progress:0, claimed:false})
const board = (...tasks) => ({...start(), research:{date, tasks, bonusClaimed:false}})
const progress = s => s.research.tasks.map(t => t.progress)
function ready(s) {
  for (const t of s.research.tasks) t.progress = t.target
  return s
}
function meet(s, at = now) {
  const wild = step(s, tool, at)
  assert.ok(wild.encounter)
  return wild
}
const toss = (s, ball, rng = () => 0, at = now) =>
  step(s, {type:'throw', encounterId:s.encounter.id, ball, timing:1}, at, rng)
function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

test('generation is deterministic, mixes easy and medium, and exposes every kind with eligible resources', () => {
  const s = meet(start())
  s.candies = {1:1}
  s.box[s.buddy].level = 16
  const kinds = new Set(), easy = new Set(['encounter', 'success', 'newDex'])
  const rng = seeded(2384), replay = seeded(2384)
  for (let i = 0; i < 300; i++) {
    const generated = generateResearch(s, rows, date, now, rng)
    assert.deepEqual(generated, generateResearch(s, rows, date, now, replay))
    assert.ok(validateGame({...s, research:generated}))
    const tasks = generated.tasks
    assert.equal(new Set(tasks.map(t => t.kind)).size, 3)
    assert.ok(tasks.some(t => easy.has(t.kind)) && tasks.some(t => !easy.has(t.kind)))
    for (const t of tasks) {
      kinds.add(t.kind)
      assert.equal(t.id, date + '/' + t.kind)
      assert.match(researchTitle(t), /[가-힣]/)
      assert.doesNotMatch(researchTitle(t), /undefined/)
      if (t.kind === 'catchBall') assert.ok(['ball', 'quickBall'].includes(t.params.ball))
      if (t.kind === 'catchType') assert.ok(rows.some(row => row.types.includes(t.params.type)))
    }
  }
  assert.deepEqual(kinds, new Set(['encounter','success','newDex','catchType','catchBall','quickFirst','catchWeather','catchTime','useCandy','evolve']))
})

function generatedTargets(s, at) {
  const weather = new Set(), time = new Set(), rng = seeded(4039)
  for (let i = 0; i < 300; i++) {
    for (const t of generateResearch(s, rows, localDay(at), at, rng).tasks) {
      if (t.kind === 'catchWeather') weather.add(t.params.weather)
      if (t.kind === 'catchTime') time.add(t.params.timeOfDay)
    }
  }
  return {weather, time}
}

test('06:00 and 23:30 research draws cover precisely the weather and time slots left before local midnight', () => {
  const s = start()
  for (const [hour, minute, slots] of [[4,30,['night','dawn','day','dusk']], [6,0,['dawn','day','dusk','night']],
    [17,30,['dusk','night']], [23,30,['night']]]) {
    const at = new Date(2026, 10, 27, hour, minute).getTime()
    const expected = new Set(Array.from({length:24-hour}, (_, i) => gameWeather(new Date(2026, 10, 27, hour+i).getTime())))
    assert.deepEqual(generatedTargets(s, at), {weather:expected, time:new Set(slots)})
  }
})

test('real-weather research uses only the current reading, including a reading that opens a new day', () => {
  const at = new Date(2026, 10, 28, 23, 30).getTime()
  const s = step(start(), {type:'weather.set', mode:'real'})
  const weather = gameWeather(at) === 'windy' ? 'snow' : 'windy'
  const refreshed = step(s, {type:'weather', kind:weather, at}, at)
  assert.deepEqual(encounterEnvironment(refreshed, at), {weather, weatherSource:'real', timeOfDay:'night'})
  assert.equal(refreshed.research.tasks.find(t => t.kind === 'catchWeather').params.weather, weather)
  assert.deepEqual(generatedTargets(refreshed, at).weather, new Set([weather]))
  const fallback = new Set([gameWeather(at)])
  assert.deepEqual(generatedTargets(s, at).weather, fallback)
  assert.deepEqual(generatedTargets({...s, realWeather:{kind:weather, at:at-REAL_WEATHER_MAX_AGE-1}}, at).weather, fallback)
  assert.match(researchTitle(task('catchWeather', {weather:'windy'})), /강풍/)
})

test('generation omits exhausted dex, unaffordable balls, unusable candy and unavailable evolutions', () => {
  const s = start(), rng = seeded(125)
  s.items = {ball:0, greatBall:0, ultraBall:0, quickBall:0, masterBall:1}
  s.dex = Object.fromEntries(rows.map(row => [row.id, 'caught']))
  s.candies = {1:1}
  Object.assign(s.box[s.buddy], {speciesId:3, level:MAX_LEVEL})
  const generate = () => generateResearch(s, rows, date, now, rng).tasks
  const unavailable = new Set(['newDex', 'catchBall', 'quickFirst', 'useCandy', 'evolve'])
  for (let i = 0; i < 100; i++) assert.ok(generate().every(t => !unavailable.has(t.kind)))
  s.wallet = {balance:35, purchaseSeq:0, date, dayTokens:0}
  const balls = new Set()
  for (let i = 0; i < 100; i++) for (const t of generate()) {
    if (t.kind === 'catchBall') balls.add(t.params.ball)
    assert.notEqual(t.kind, 'quickFirst')
  }
  assert.deepEqual(balls, new Set(['ball', 'greatBall']))
})

test('every generated kind can be completed and pays its displayed reward through player actions', () => {
  const base = start(), rng = seeded(9409), checked = new Set()
  base.box[base.buddy].level = 16
  base.candies = {1:1}
  const rewards = {encounter:{coins:30}, success:{coins:45}, newDex:{coins:45}, catchType:{coins:60},
    catchBall:{balls:{ball:2}}, quickFirst:{coins:90}, catchWeather:{balls:{greatBall:1}},
    catchTime:{coins:60}, useCandy:{balls:{greatBall:1}}, evolve:{balls:{ultraBall:1}}}
  for (let i = 0; i < 100 && checked.size < 10; i++) {
    const generated = generateResearch(base, rows, date, now, rng)
    for (const t of generated.tasks.filter(t => !checked.has(t.kind))) {
      let s = {...base, research:generated}
      let at = now
      if (t.kind === 'success') s = step(step(s, success('first')), success('second'))
      else if (t.kind === 'useCandy') s = step(s, {type:'candy', uid:s.buddy, expectedCount:1})
      else if (t.kind === 'evolve') s = step(s, {type:'evolve', uid:s.buddy, to:2})
      else if (t.kind === 'encounter') {
        for (let n = 0; n < t.target; n++) {
          at = now + n * 180000
          s = toss(meet(s, at), 'ball', () => 0, at)
        }
      } else {
        while (localDay(at) === date) {
          const env = encounterEnvironment(s, at)
          if ((!t.params.weather || env.weather === t.params.weather) &&
              (!t.params.timeOfDay || env.timeOfDay === t.params.timeOfDay)) break
          at += HOUR_MS
        }
        assert.equal(localDay(at), date)
        const draws = [0, 0, t.kind === 'newDex' || t.params.type === 'fire' ? .999 : 0, .99]
        s = step(s, tool, at, () => draws.shift())
        s = toss(s, t.kind === 'quickFirst' ? 'quickBall' : t.params.ball ?? 'ball', () => 0, at)
      }
      const shown = view(s).tasks.find(row => row.id === t.id)
      assert.ok(shown.done && !shown.claimed, t.kind)
      assert.deepEqual(shown.reward, rewards[t.kind])
      const paid = claim(s, t.id, at)
      assert.equal(paid.wallet?.balance ?? 0, (s.wallet?.balance ?? 0) + (shown.reward.coins ?? 0))
      for (const [ball, count] of Object.entries(s.items)) {
        assert.equal(paid.items[ball], count + (shown.reward.balls?.[ball] ?? 0))
      }
      assert.ok(validateGame(paid) && view(paid).tasks.find(row => row.id === t.id).claimed)
      checked.add(t.kind)
    }
  }
  assert.deepEqual(checked, new Set(Object.keys(rewards)))
})

test('encounters from tools and token polls count once, including first discovery but not catching the same entry', () => {
  let s = board(task('encounter'), task('newDex'), task('success'))
  const encounter = (s, at) => step(s, tool, at, () => .02)
  s = encounter(s, now)
  assert.deepEqual(progress(s), [1,0,0]) // The starter is already registered.
  s = step(s, tool)
  assert.deepEqual(progress(s), [1,0,0])
  s = toss(s, 'ball')
  s = step(s, tokens(0))
  const rolls = [0,0,.99,.99]
  s = step(s, tokens(100000), now + 180000, () => rolls.shift())
  assert.equal(s.encounter.speciesId, 4)
  assert.deepEqual(progress(s), [2,1,0])
  assert.equal(s.lastResult.kind, 'research')
  assert.match(s.lastResult.message, /야생 포켓몬.*리서치 완료/)
  s = toss(s, 'ball', () => 0, now + 180000)
  assert.deepEqual(progress(s), [2,1,0])
  s = encounter(s, now + 360000)
  assert.deepEqual(progress(s), [3,1,0])
  assert.equal(s.lastResult.kind, 'research')
  assert.ok(validateGame(s))
})

test('only a successful throw matches the species types, chosen ball and first Quick Ball', () => {
  const s = board(task('catchType', {type:'poison'}), task('catchBall', {ball:'quickBall'}), task('quickFirst'))
  const wild = meet(s)
  const miss = toss(wild, 'ball', () => .99)
  assert.deepEqual(progress(miss), [0,0,0])
  const stale = step(wild, {type:'throw', encounterId:'old', ball:'quickBall', timing:1})
  assert.deepEqual(progress(stale), [0,0,0])
  const retry = toss(miss, 'quickBall')
  assert.deepEqual(progress(retry), [1,1,0])
  const caught = toss(wild, 'quickBall')
  assert.deepEqual(progress(caught), [1,1,1])
  assert.equal(caught.lastResult.kind, 'research')
  assert.equal(caught.lastResult.ball, 'quickBall')
  assert.match(caught.lastResult.message, /잡았어요.*독 타입.*퀵볼.*첫 투구/)
  assert.ok(validateGame(caught))
  const legacy = structuredClone(miss)
  delete legacy.encounter.hasThrown
  assert.deepEqual(progress(toss(legacy, 'quickBall')), [1,1,0])
})

test('weather and time use the encounter stamp and treat missing old stamps as unknown', () => {
  const s = board(task('catchWeather', {weather:'rain'}), task('catchTime', {timeOfDay:'dawn'}), task('success'))
  const real = step(s, {type:'weather.set', mode:'real'})
  const snow = step(real, {type:'weather', kind:'snow', at:now})
  assert.deepEqual(progress(toss(meet(snow), 'ball')), [0,0,0])
  const old = meet(s)
  delete old.encounter.weather
  delete old.encounter.timeOfDay
  assert.deepEqual(progress(toss(old, 'ball')), [0,0,0])
  const dawn = new Date(2026, 10, 27, 7, 59).getTime()
  const rain = step(real, {type:'weather', kind:'rain', at:dawn}, dawn)
  const wild = meet(rain, dawn)
  const day = dawn + 60_000
  const changed = step(wild, {type:'weather', kind:'snow', at:day}, day)
  assert.deepEqual(encounterEnvironment(changed, day), {weather:'snow', weatherSource:'real', timeOfDay:'day'})
  assert.deepEqual(progress(toss(changed, 'ball', () => 0, day)), [1,1,0])
})

test('distinct successful tasks count, alongside hatch, candy, manual and automatic evolution effects', () => {
  const s = board(task('success'), task('useCandy'), task('evolve'))
  let done = step(s, {type:'done', id:'bad', outcome:'failure'})
  done = step(done, {type:'done', id:'cancel', outcome:'cancelled'})
  done = step(done, success('first'))
  assert.deepEqual(progress(step(done, success('first'))), [1,0,0])
  done = step(done, success('second'))
  assert.deepEqual(progress(done), [2,0,0])
  assert.equal(done.lastResult.kind, 'research')
  done.candies = {1:1}
  done.box[done.buddy].level = 16
  const candy = {type:'candy', uid:done.buddy, expectedCount:1}
  assert.deepEqual(progress(step(done, {...candy, expectedCount:2})), [2,0,0])
  const auto = step(done, candy)
  assert.deepEqual(progress(auto), [2,1,1])
  assert.equal(auto.box[done.buddy].speciesId, 2)
  assert.match(auto.lastResult.message, /사탕.*진화.*리서치 완료/)
  assert.deepEqual(progress(step(done, {type:'evolve', uid:done.buddy, to:4})), [2,0,0])
  done.research.tasks[1] = task('newDex')
  assert.deepEqual(progress(step(done, {type:'evolve', uid:done.buddy, to:2})), [2,1,1])
  const baseline = step(done, tokens(0))
  Object.assign(baseline.eggs[0], {speciesId:4, tokens:EGG_TOKENS-1})
  const hatch = step(baseline, tokens(1))
  assert.deepEqual(progress(hatch), [2,1,0])
  assert.match(hatch.lastResult.message, /알에서 태어났어요.*리서치 완료/)
})

test('local midnight refreshes idle and duplicate events, never reopening a rewarded day on clock rollback', () => {
  const tomorrow = new Date(2026, 10, 28).getTime(), future = localDay(tomorrow)
  let s = ready(board(task('success'), task('catchBall', {ball:'ball'}), task('encounter')))
  for (const t of s.research.tasks) s = claim(s, t.id)
  s = claim(s, 'bonus')
  s.rewardedDone.push('old')
  const old = structuredClone(s)
  const events = [tick, success('old'), {type:'tokens', sessions:[]}]
  for (const event of events) {
    const next = step(s, event, tomorrow)
    assert.equal(next.research.date, future)
    assert.ok(next.research.tasks.every(t => t.id.startsWith(future) && t.progress === 0 && !t.claimed))
    assert.deepEqual(next.items, s.items)
    assert.deepEqual(next.wallet, s.wallet)
    const rolled = step(next, success('earlier-clock'), now, () => assert.fail('regenerated old day'))
    assert.deepEqual(rolled.research, next.research)
    for (const id of [old.research.tasks[0].id, next.research.tasks[0].id, 'bonus']) {
      const denied = claim(rolled, id)
      assert.equal(denied.lastResult.kind, 'invalid')
      assert.deepEqual(denied.items, rolled.items)
      assert.deepEqual(denied.wallet, rolled.wallet)
      assert.deepEqual(denied.research, next.research)
    }
    assert.deepEqual(step(rolled, tick, tomorrow).research, next.research)
  }
  assert.deepEqual(s, old)
})

test('claim and bonus are idempotent, bypass the token cap, and use exactly the advertised reward', async () => {
  let s = board(task('success'), task('catchBall', {ball:'ball'}), task('quickFirst'))
  s.wallet = {balance:500, date, dayTokens:MAX_DAY_TOKENS, laterTokensPerCoin:2500, purchaseSeq:2}
  assert.match(claim(s, s.research.tasks[0].id).lastResult.message, /아직 완료/)
  assert.match(claim(s, 'bonus').lastResult.message, /세 개/)
  const session = gameSession({load:async () => s, write:async next => { s=next }}, rows, () => {}, () => now)
  ready(s)
  const before = view(s)
  assert.deepEqual(Object.keys(before).sort(), ['bonus','date','tasks'])
  assert.deepEqual(before.tasks[0], {...task('success'), title:'작업 2회 성공하기', done:true, progress:2, reward:{coins:45}})
  assert.deepEqual(before.bonus, {reward:{balls:{greatBall:1, ultraBall:1}}, claimed:false, available:false})
  const first = playerAction({type:'research.claim', id:before.tasks[0].id})
  const [granted, repeated] = await Promise.all([session.action(first), session.action(first)])
  assert.equal(granted.wallet.balance, 545)
  assert.match(repeated.lastResult.message, /이미 받은/)
  assert.equal(s.wallet.balance, 545)
  for (const t of before.tasks.slice(1)) s = claim(s, t.id)
  assert.deepEqual(s.wallet, {balance:635, date, dayTokens:MAX_DAY_TOKENS, laterTokensPerCoin:2500, purchaseSeq:2})
  assert.equal(walletView(s, now).earnedToday, 1500)
  assert.equal(s.items.ball, 7)
  assert.equal(view(s).bonus.available, true)
  const full = structuredClone(s)
  full.items.ultraBall = Number.MAX_SAFE_INTEGER
  const deferred = claim(full, 'bonus')
  assert.equal(deferred.lastResult.kind, 'invalid')
  assert.deepEqual(deferred.items, full.items)
  assert.ok(!deferred.research.bonusClaimed)
  const bonus = claim(s, 'bonus')
  assert.deepEqual(bonus.items, {...s.items, greatBall:1, ultraBall:1})
  assert.deepEqual(view(bonus).bonus, {...before.bonus, claimed:true})
  const twice = claim(bonus, 'bonus')
  assert.match(twice.lastResult.message, /이미 받은/)
  assert.deepEqual({...twice, lastResult:bonus.lastResult}, bonus)
  assert.ok(validateGame(twice))
})

test('rollover pays only unclaimed completed tasks and pays an earned bonus once, including after an absence or clock rollback', () => {
  const future = new Date(2026, 10, 29).getTime()
  const prepare = () => board(task('success'), task('catchBall', {ball:'ball'}), task('quickFirst'))
  for (const [completed, claimed, bonusClaimed] of [[1, 0, false], [2, 1, false], [3, 0, false], [3, 2, false],
    [3, 3, false], [3, 3, true], [0, 0, false]]) {
    let s = prepare()
    s.box[s.buddy].friendship = 255
    for (const t of s.research.tasks.slice(0, completed)) t.progress = t.target
    for (const t of s.research.tasks.slice(0, claimed)) s = claim(s, t.id)
    if (bonusClaimed) s = claim(s, 'bonus')
    const startCoins = s.wallet?.balance ?? 0
    const next = step(s, tick, future)
    const extraCoins = (completed >= 1 && claimed < 1 ? 45 : 0) + (completed >= 3 && claimed < 3 ? 90 : 0)
    const bonus = completed === 3 && !bonusClaimed
    assert.equal(next.wallet?.balance ?? 0, startCoins + extraCoins)
    assert.deepEqual(next.items, { ...s.items, ball: s.items.ball + (completed >= 2 && claimed < 2 ? 2 : 0),
      greatBall: s.items.greatBall + Number(bonus), ultraBall: s.items.ultraBall + Number(bonus) })
    if (completed > claimed || bonus) {
      assert.equal(next.lastResult.kind, 'research.auto')
      assert.equal(!!next.lastResult.researchBonus, bonus)
      assert.ok(next.lastResult.message.includes(date))
      assert.match(next.lastResult.message, /자동/)
    } else assert.deepEqual(next.lastResult, s.lastResult)
    assert.equal(next.research.date, localDay(future))
    assert.ok(next.research.tasks.every(t => !t.claimed && t.progress === 0))
    const rolled = step(next, tick, now)
    const stale = claim(rolled, s.research.tasks[0].id)
    const returned = step(stale, tick, future)
    assert.deepEqual(returned.items, next.items)
    assert.deepEqual(returned.wallet, next.wallet)
    assert.deepEqual(returned.research, next.research)
    assert.ok(validateGame(returned))
  }
})

test('auto-grant retains a full-inventory board and retries the whole reward when space is available', () => {
  const tomorrow = new Date(2026, 10, 28).getTime()
  const s = ready(board(task('success'), task('catchBall', {ball:'ball'}), task('quickFirst')))
  s.items.ultraBall = Number.MAX_SAFE_INTEGER
  const full = step(s, tick, tomorrow)
  assert.equal(full.lastResult.kind, 'invalid')
  assert.equal(full.wallet, undefined)
  assert.deepEqual(full.items, s.items)
  assert.deepEqual(full.research, s.research)
  full.items.ultraBall--
  const paid = step(full, tick, tomorrow)
  assert.equal(paid.lastResult.kind, 'research.auto')
  assert.equal(paid.wallet.balance, 135)
  assert.deepEqual(paid.items, { ...s.items, ball: s.items.ball + 2, greatBall: s.items.greatBall + 1 })
  assert.ok(validateGame(paid))
})

test('the first tool of a new day pays outstanding research and still records the new encounter', () => {
  const s = board(task('quickFirst'), task('encounter'), task('success'))
  s.research.tasks[0].progress = 1
  const next = step(s, tool, new Date(2026, 10, 28).getTime())
  assert.equal(next.lastResult.kind, 'research.auto')
  assert.match(next.lastResult.message, /90P.*야생 포켓몬/)
  assert.equal(next.wallet.balance, 90)
  assert.ok(next.encounter && next.research.tasks.some(t => t.kind === 'encounter' && t.progress === 1))
  assert.ok(validateGame(next))
})

test('strict player input and saved research reject malformed and inconsistent claims', () => {
  for (const input of [{}, {id:null}, {id:23}, {id:''}, {id:'x'.repeat(161)}, {id:'a\nb'}, {id:'__proto__'},
    {id:'bonus', coins:500}, {id:'bonus', reward:{}}, {id:'bonus', expectedCount:1}]) {
    assert.throws(() => playerAction({type:'research.claim', ...input}), {code:'invalid_params'})
  }
  const s = board(task('catchTime', {timeOfDay:'night'}), task('catchType', {type:'grass'}), task('quickFirst'))
  assert.ok(validateGame(s))
  for (const bad of [null, undefined, [], {}, {...s.research, date:'2026-02-30'}, {...s.research, bonusClaimed:true},
    {...s.research, bonusClaimed:1}, {...s.research, tasks:[]}, {...s.research, tasks:Array(3).fill(s.research.tasks[0])}]) {
    assert.equal(validateGame({...s, research:bad}), false)
  }
  for (const invalid of [{kind:'bogus'}, {kind:'constructor'}, {id:'bonus'}, {target:0}, {target:Infinity},
    {progress:-1}, {progress:.5}, {progress:2}, {claimed:true}, {claimed:1}, {params:{timeOfDay:'midnight'}},
    {params:{timeOfDay:'night', coins:1000}}, {params:{timeOfDay:1}}, {params:[]},
    task('catchType',{type:'bogus'}), task('catchBall',{ball:'masterBall'}), task('catchWeather',{weather:'storm'})]) {
    const copy = structuredClone(s)
    Object.assign(copy.research.tasks[0], invalid)
    assert.equal(validateGame(copy), false, JSON.stringify(invalid))
  }
})

test('a signed pre-research save round-trips and a first research wallet credit retains legacy token baselines', async t => {
  const pc = legacyDevice(fakeGoogle())
  t.after(() => pc.save.dispose())
  const old = await pc.save.load()
  assert.ok(validateGame(old))
  assert.equal(Object.hasOwn(old, 'research'), false)
  const bytes = JSON.stringify(old)
  let s = step(old, tick)
  assert.ok(validateGame(s) && s.research.tasks.length === 3)
  assert.equal(JSON.stringify(old), bytes)
  const work = s.research.tasks.find(t => t.kind === 'success')
  s = step(step(s, success('1')), success('2'))
  s = claim(s, work.id)
  assert.equal(s.wallet.balance, 45)
  assert.deepEqual(s.tokenBaseline['session-1'], [20470000])
  s = step(s, {type:'tokens', sessions:[{id:'session-1', total:20490000}]})
  assert.equal(s.wallet.balance, 45)
  s = step(s, {type:'tokens', sessions:[{id:'session-1', total:20500000}]})
  assert.equal(s.wallet.balance, 55)
  await pc.save.write(s, old)
  assert.deepEqual(await pc.save.load(), s)
})
