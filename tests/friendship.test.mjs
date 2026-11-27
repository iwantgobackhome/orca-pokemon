import assert from 'node:assert/strict'
import { test } from 'node:test'
import lines from '../data/buddy-lines.json' with { type: 'json' }
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { friendshipTier } from '../src/engine/friendship.ts'
import { addPokemon, FRIENDSHIP_MS } from '../src/engine/progression.ts'
import { buddyReaction } from '../src/engine/reactions.ts'
import { BIG_TASK_TOOLS, HOUR_MS } from '../src/engine/environment.ts'
import { TOKENS_PER_ROLL } from '../src/engine/odds.ts'
import { WORK_GAP } from '../src/engine/work-activity.ts'
import { localDay } from '../src/engine/shop.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const now = new Date(2026, 10, 27, 12).getTime()
const catalog = await readCatalog()
const tiers = [[0, '처음 만난 사이', 70], [70, '알아가는 중', 100], [100, '친한 사이', 150],
  [150, '단짝', 220], [220, '최고의 파트너', null]]
const noRoll = () => assert.fail('unexpected RNG call')
const step = (s, event, at = now, rng = noRoll) => transition(s, event, catalog, at, rng)
const view = (s, at = now) => snapshot(s, catalog, { status: 'local', message: '로컬', lastSyncedAt: null }, 1, at).state
const done = (id, outcome = 'success') => ({ type: 'done', id, outcome })
const tick = { type: 'tick' }
function partner(friendship) {
  const s = step(createGame(now), { type: 'starter', speciesId: 1 }, now, () => 0)
  s.box[s.buddy].friendship = friendship
  return s
}
function draw(...values) {
  return () => {
    assert.ok(values.length, 'unexpected RNG call')
    return values.shift()
  }
}

test('tiers cover both ends of each interval and only a crossing announces a new tier', () => {
  for (const [min, name, next] of tiers) {
    for (const value of [min, next === null ? 255 : next - 1]) assert.deepEqual(friendshipTier(value), { name, min, next })
    if (!min) continue
    const prior = partner(min - 1)
    const grown = step(prior, done('one'), now, () => .99)
    assert.equal(grown.lastResult.kind, 'friendship')
    assert.ok(grown.lastResult.message.includes(name))
    assert.equal(prior.box[prior.buddy].friendship, min - 1)
    assert.strictEqual(step(grown, done('one')), grown)
    const again = step(grown, done('two'), now, () => .99)
    assert.notEqual(again.lastResult.kind, 'friendship')
    const timed = step(prior, tick, now + FRIENDSHIP_MS)
    assert.equal(timed.lastResult.kind, 'friendship')
    assert.ok(timed.lastResult.message.includes(name))
    assert.strictEqual(step(timed, tick, now + FRIENDSHIP_MS), timed)
  }
  const prior = partner(99)
  addPokemon(prior, 4, 1, now)
  prior.box[prior.party[1]].friendship = 220
  const swapped = step(prior, { type: 'buddy', uid: prior.party[1] })
  assert.equal(swapped.lastResult.kind, 'buddy')
  assert.equal(step(swapped, { type: 'buddy', uid: prior.party[0] }).lastResult.kind, 'buddy')
})

test('pickup needs an eligible buddy and a unique successful completion, with exact chance and item cutoffs', () => {
  const base = partner(150)
  for (const event of [done('bad', 'failure'), done('cancel', 'cancellation'), done('unknown', 'superseded'), tick]) {
    assert.equal(step(base, event).pickups, undefined)
  }
  assert.equal(step(createGame(now), done('no-buddy')).pickups, undefined)
  assert.equal(step(partner(149), done('below')).pickups, undefined)
  const miss = step(base, done('threshold'), now, draw(.1))
  assert.equal(miss.pickups, undefined)
  for (const [roll, ball] of [[0, 'ball'], [.69999, 'ball'], [.7, 'greatBall'], [.94999, 'greatBall'], [.95, 'ultraBall'], [.99999, 'ultraBall']]) {
    const picked = step(base, done('just-below'), now, draw(.09999, roll))
    assert.equal(picked.lastResult.kind, 'pickup')
    assert.deepEqual(picked.pickups, { date: localDay(now), count: 1 })
    assert.deepEqual(picked.items, { ...miss.items, [ball]: miss.items[ball] + 1 })
    assert.strictEqual(step(picked, done('just-below')), picked)
    assert.ok(validateGame(picked))
  }
  const crossed = step(partner(219), done('tier-and-pickup'), now, draw(0, .95))
  assert.equal(crossed.lastResult.kind, 'friendship')
  assert.match(crossed.lastResult.message, /최고의 파트너.*하이퍼볼/)
  assert.equal(crossed.items.ultraBall, 1)
})

test('three pickups are shared between buddies and reset at local midnight without reopening a past day', () => {
  const midnight = new Date(2026, 10, 28).getTime()
  let s = partner(220)
  addPokemon(s, 7, 1, now)
  s.box[s.party[1]].friendship = 255
  s = step(s, done('a'), now, () => 0)
  s = step(s, { type: 'buddy', uid: s.party[1] })
  s = step(step(s, done('b'), now, () => 0), done('c'), now, () => 0)
  assert.equal(view(s, midnight - 1).buddyView.pickupsToday, 3)
  const capped = step(s, done('capped'), midnight - 1)
  assert.equal(capped.items.ball, s.items.ball + 1)
  assert.equal(view(capped, midnight).buddyView.pickupsToday, 0)
  const opened = step(capped, tick, midnight, () => 0)
  assert.deepEqual(opened.pickups, { date: localDay(midnight), count: 0 })
  const tomorrow = step(opened, done('tomorrow'), midnight, () => 0)
  assert.deepEqual(tomorrow.pickups, { date: localDay(midnight), count: 1 })
  const rolled = step(tomorrow, done('moved-back'), midnight - 1)
  assert.deepEqual(rolled.pickups, tomorrow.pickups)
  assert.equal(view(rolled, midnight).buddyView.pickupsToday, 1)
})

const ordinary = { name: '이브이', types: ['normal'], shiny: false, tier: '단짝' }
const context = { buddy: ordinary, lastResult: null, timeOfDay: 'day', weather: 'clear', successStreak: 0, bigTask: false, now }
test('every reaction and tier has short, friendly Korean lines, including for the longest species name', () => {
  const name = catalog.reduce((longest, row) => row.name.length > longest.length ? row.name : longest, '')
  for (const [key, groups] of Object.entries(lines)) {
    assert.deepEqual(Object.keys(groups).sort(), tiers.map(([, tier]) => tier).sort(), key)
    for (const [tier, choices] of Object.entries(groups)) {
      const minimum = key.startsWith('dev.') ? 4 : key.startsWith('idle.dev.') ? 2 : ['단짝', '최고의 파트너'].includes(tier) ? 3 : 2
      assert.ok(choices.length >= minimum, key + ' / ' + tier)
      assert.equal(new Set(choices).size, choices.length)
      for (const choice of choices) {
        assert.match(choice, /\{name\}/)
        const line = choice.replace('{name}', name)
        assert.match(line, /[가-힣]/)
        assert.doesNotMatch(line, /왜 안|심심해|버렸|야근|아직도|빨리|안\s*쉬|[{}]/)
        assert.ok([...line].length <= 40, line)
      }
    }
  }
  const developerLines = Object.entries(lines).filter(([key]) => key.startsWith('dev.')).flatMap(([, groups]) => Object.values(groups).flat())
  assert.ok(developerLines.length >= 300)
  assert.equal(new Set(developerLines).size, developerLines.length)
  const types = [...new Set(catalog.flatMap(row => row.types))].sort()
  assert.deepEqual(Object.keys(lines).filter(k => k.startsWith('idle.dev.')).map(k => k.slice(9)).sort(), types)
})

test('reactions select every event and ambient key deterministically and return to the environment after an event', () => {
  const reached = new Set()
  function check(input, key) {
    const actual = buddyReaction(input)
    assert.equal(actual.key, key)
    assert.ok(actual.text.includes(input.buddy.name))
    assert.ok(lines[key][input.buddy.tier].some(line => actual.text === line.replace('{name}', input.buddy.name)))
    assert.deepEqual(buddyReaction(structuredClone(input)), actual)
    assert.deepEqual(buddyReaction({ ...input, now: input.now + 10 }), actual)
    reached.add(key)
  }
  for (const kind of ['caught', 'fled', 'missed', 'research', 'evolved', 'hatch', 'pickup', 'friendship', 'failure']) {
    check({ ...context, lastResult: { kind, message: kind, at: now } }, kind)
  }
  check({ ...context, lastResult: { kind: 'expired', message: '떠났어요.' } }, 'fled')
  check({ ...context, lastResult: { kind: 'caught', shiny: true, message: '잡았어요!' } }, 'shinyCaught')
  check({ ...context, lastResult: { kind: 'encounter', shiny: true, message: '반짝!' } }, 'shinyEncounter')
  check({ ...context, lastResult: { kind: 'egg', at: now, message: '알' } }, 'dev.newBranch')
  check({ ...context, lastResult: { kind: 'success', at: now, message: '완료' } }, 'dev.success')
  check({ ...context, successStreak: 3, lastResult: { kind: 'success', at: now, message: '완료' } }, 'dev.streak3')
  check({ ...context, recentTools: Array(3).fill('shell'), activity: { lastToolAt: now }, lastResult: { kind: 'success', at: now, message: '완료' } }, 'dev.test')
  check({ ...context, lastResult: { kind: 'research', shiny: true, ball: 'ball', message: '잡았어요!' } }, 'shinyCaught')
  for (const kind of ['research.claim', 'research.auto']) {
    for (const bonus of [false, true]) check({ ...context, lastResult: { kind, message: '받았어요.', researchBonus: bonus } }, bonus ? 'researchBonus' : 'research')
  }
  check({ ...context, successStreak: 5 }, 'successStreak')
  check({ ...context, bigTask: true }, 'bigTask')
  for (const weather of ['rain', 'snow']) check({ ...context, weather }, weather)
  check({ ...context, timeOfDay: 'night' }, 'night')
  check({ ...context, lastResult: { kind: 'failure', at: now - 600_000, message: '쉬어요.' } }, 'idle')
  for (const type of ['fire', 'water', 'grass', 'electric', 'ghost', 'dragon']) {
    check({ ...context, buddy: { ...ordinary, types: ['normal', type] } }, 'idle.' + type)
  }
  check({ ...context, buddy: { ...ordinary, shiny: true } }, 'idle.shiny')
  for (const kind of ['firstToolOfDay', 'idleReturn', 'thinking', 'tokenMilestone']) {
    check({ ...context, activity: { startedAt: now, lastAt: now, notice: { kind, at: now } } }, 'dev.' + kind)
  }
  const saturday = new Date(2026, 10, 28, 22).getTime()
  for (const type of new Set(catalog.flatMap(s => s.types))) {
    for (const group of ['read', 'write', 'web', 'agent', 'shell']) {
      for (let i = 0; i < 60; i++) {
        const at = saturday + i * 60_000
        const input = { ...context, now: at, timeOfDay: 'night', recentTools: [group, group, group], buddy: { ...ordinary, types: [type] },
          activity: { startedAt: saturday - 2 * HOUR_MS, lastAt: at, lastToolAt: at } }
        const key = buddyReaction(input).key
        if (!reached.has(key)) check(input, key)
      }
    }
  }
  assert.deepEqual(reached, new Set(Object.keys(lines)))
  assert.equal(buddyReaction({ ...context, buddy: null }), null)
})

test('snapshot shows the current buddy and exposes an individual tier for each party or boxed Pokémon', () => {
  assert.equal(view(createGame(now)).buddyView, null)
  let s = partner(150)
  addPokemon(s, 4, 1, now)
  addPokemon(s, 7, 1, now)
  s.box[s.party[1]].friendship = 255
  s.box[s.party.pop()].friendship = 30
  s = step(s, done('pickup'), now, draw(0, .78))
  const shown = view(s)
  assert.deepEqual(shown.buddyView, {
    tier: { name: '단짝', min: 150, next: 220 },
    reaction: buddyReaction({ ...context, buddy: { ...ordinary, name: '이상해씨', types: ['grass', 'poison'] }, lastResult: s.lastResult }),
    pickupsToday: 1,
  })
  for (const member of Object.values(s.box)) assert.deepEqual(shown.box[member.uid].friendshipTier, friendshipTier(member.friendship))
  assert.deepEqual(view(s, now + 100).buddyView, shown.buddyView)
  s = step(s, done('failed', 'failure'))
  assert.equal(view(s).buddyView.reaction.key, 'failure')
  s = step(s, done('another-success'), now, draw(.2))
  assert.notEqual(view(s).buddyView.reaction.key, 'failure')
  assert.deepEqual(Object.keys(shown.buddyView.reaction).sort(), ['key', 'text'])
})

const quiet = () => .99
const tool = (state, name, at) => step(state, { type: 'tool', name }, at, quiet)
const poll = (state, total, at) => step(state, { type: 'tokens', sessions: [{ id: 'session', total }] }, at, quiet)
const reaction = (state, at) => view(state, at).buddyView.reaction

test('live tools greet once per day, time out after a break, and keep their inputs out of the signed activity summary', () => {
  let s = tool(partner(110), 'read', now)
  assert.equal(reaction(s, now).key, 'dev.firstToolOfDay')
  assert.deepEqual(s.workActivity, { startedAt: now, lastAt: now, lastToolAt: now, notice: { kind: 'firstToolOfDay', at: now } })
  s = tool(s, 'an-unrecognized-private-tool', now + 60_000)
  assert.equal(s.recentTools.at(-1), 'other')
  assert.doesNotMatch(JSON.stringify(s), /an-unrecognized-private-tool/)
  assert.equal(s.workActivity.notice, undefined)
  const resumed = tool(s, 'write', s.workActivity.lastAt + HOUR_MS / 2)
  assert.equal(reaction(resumed, resumed.workActivity.lastAt).key, 'dev.idleReturn')
  assert.equal(resumed.workActivity.startedAt, resumed.workActivity.lastAt)
  const tomorrow = new Date(2026, 10, 28, 8).getTime()
  const first = tool(resumed, 'write', tomorrow)
  assert.equal(first.workActivity.notice.kind, 'firstToolOfDay')
  assert.equal(tool(first, 'shell', tomorrow - HOUR_MS).workActivity.lastToolAt, tomorrow)
  assert.equal(Object.hasOwn(view(first, tomorrow), 'workActivity'), false)
})

test('only positive token deltas keep a session active, and bursts and daily milestones describe the latest poll', () => {
  let s = poll(partner(110), 5_000_000, now)
  s.eggs = []
  assert.equal(s.workActivity, undefined)
  s = poll(s, 5_099_999, now + 1)
  assert.equal(s.workActivity.notice, undefined)
  s = poll(s, 5_100_000, now + 2)
  assert.equal(reaction(s, now + 2).key, 'dev.tokenMilestone')
  s = poll(s, 5_100_000, now + 3)
  assert.equal(s.workActivity.notice, undefined)
  assert.equal(s.workActivity.lastAt, now + 2)
  s = poll(s, 5_100_000 + TOKENS_PER_ROLL, now + 4)
  assert.equal(reaction(s, now + 4).key, 'dev.thinking')
  const withTool = tool(s, 'Read', now + 5)
  const burstAgain = poll(withTool, 5_300_000, now + 6)
  const afterBreak = tool(burstAgain, 'Read', now + 6 + WORK_GAP)
  assert.ok(validateGame(afterBreak))
  assert.notEqual(afterBreak.workActivity.notice?.kind, 'thinking')
  const signed = JSON.stringify(s), again = poll(s, 5_100_000 + TOKENS_PER_ROLL, now + 5)
  assert.equal(again.workActivity.notice, undefined)
  assert.deepEqual(again.gauge, s.gauge)
  assert.equal(JSON.stringify(s), signed)
  s = poll(again, 5_999_999, now + 6)
  assert.equal(s.workActivity.notice.kind, 'thinking')
  s = poll(s, 6_000_000, now + 7)
  assert.equal(s.workActivity.notice.kind, 'tokenMilestone')
  s = poll(s, 1, now + 8)
  assert.equal(s.workActivity.notice, undefined)
  assert.equal(s.workActivity.lastAt, now + 7)
})

test('only observed work spans count toward refactoring and a two-hour session; passive time, stale tools and a break cannot qualify', () => {
  let s = partner(110)
  for (let i = 0; i <= 12; i++) s = tool(s, 'Edit', now + i * 10 * 60_000)
  const end = now + 2 * HOUR_MS
  assert.deepEqual(s.workActivity, { startedAt: now, lastAt: end, lastToolAt: end })
  const keys = (start, work, groups, timeOfDay = 'day') => Array.from({ length: 60 }, (_, minute) => {
    const at = start + minute * 60_000
    return buddyReaction({ ...context, timeOfDay, now: at, recentTools: groups,
      activity: { ...work, startedAt: work.startedAt + minute * 60_000, lastAt: work.lastAt + minute * 60_000,
        lastToolAt: work.lastToolAt + minute * 60_000 } }).key
  })
  const ambient = keys(end, s.workActivity, s.recentTools)
  for (const key of ['dev.write', 'dev.refactor', 'dev.longSession', 'idle.dev.normal']) assert.ok(ambient.includes(key), key)
  assert.equal(ambient.filter(k => k !== 'idle').length, 20)
  assert.ok(!keys(end, { ...s.workActivity, startedAt: now + 1 }, s.recentTools).includes('dev.longSession'))
  assert.ok(!keys(end, { ...s.workActivity, startedAt: end - HOUR_MS / 2 + 1 }, s.recentTools).includes('dev.refactor'))
  assert.ok(!keys(end, s.workActivity, ['read','read','read','web','web','web']).includes('dev.read'))
  assert.ok(!keys(end, s.workActivity, ['read','read']).includes('dev.read'))
  assert.ok(!keys(end, s.workActivity, ['read','read','read','other','other','other','other']).includes('dev.read'))
  assert.ok(!keys(end, { ...s.workActivity, lastToolAt: end - 600_000 }, s.recentTools, 'night').includes('dev.lateNight'))
  const idle = step(s, tick, end + HOUR_MS, quiet)
  assert.deepEqual(idle.workActivity, s.workActivity)
  const resumed = tool(s, 'read', end + WORK_GAP)
  assert.equal(resumed.workActivity.startedAt, end + WORK_GAP)
  assert.equal(resumed.workActivity.notice, undefined)
})

test('a success keeps the tool mix at completion, while game events take precedence over developer cues', () => {
  let s = partner(110)
  for (const task of s.research.tasks) task.progress = task.target
  for (let i = 0; i < 3; i++) s = tool(s, 'Bash', now)
  s = step(s, done('shell'), now, quiet)
  assert.equal(reaction(s, now).key, 'dev.test')
  for (let i = 0; i < 4; i++) s = tool(s, 'Edit', now)
  assert.equal(reaction(s, now).key, 'dev.test')
  s = step(s, done('write'), now, quiet)
  assert.equal(reaction(s, now).key, 'dev.success')
  s = step(s, done('third'), now, quiet)
  assert.equal(reaction(s, now).key, 'dev.streak3')
  s = step(s, { type: 'workspace', id: 'workspace-1' }, now, quiet)
  assert.equal(reaction(s, now).key, 'dev.newBranch')
  for (let i = 0; i < BIG_TASK_TOOLS; i++) s = tool(s, 'Bash', now)
  s = step(s, done('big'), now, quiet)
  assert.equal(reaction(s, now).key, 'bigTask')
  const layered = { ...context, bigTask: true, successStreak: 3, recentTools: s.recentTools,
    activity: { ...s.workActivity, notice: { kind: 'thinking', at: now } } }
  for (const kind of ['caught','evolved','research','failure']) {
    assert.equal(buddyReaction({ ...layered, lastResult: { kind, at: now, message: kind } }).key, kind)
  }
})

test('consecutive occurrences rotate on a collision, while rereads and signed reloads keep the chosen line', async t => {
  const pc = legacyDevice(fakeGoogle())
  t.after(() => pc.save.dispose())
  let s = await pc.save.load()
  assert.equal(s.workActivity, undefined)
  const original = structuredClone(s), at = s.buddySince
  reaction(s, at)
  assert.deepEqual(s, original)
  let last = null
  for (let i = 0; i < 8; i++) {
    s = step(s, done('failure-' + i, 'failure'), at, quiet)
    const shown = reaction(s, at)
    assert.equal(shown.key, 'failure')
    assert.notEqual(shown.text, last)
    assert.deepEqual(reaction(structuredClone(s), at + 20), shown)
    last = shown.text
  }
  s = tool(s, 'Read', at)
  assert.ok(validateGame(s))
  await pc.save.write(s, original)
  assert.deepEqual(await pc.save.load(), s)
  assert.deepEqual(reaction(await pc.save.load(), at), reaction(s, at))
  const activity = { startedAt: 1, lastAt: 10 }
  for (const invalid of [null, {}, { ...activity, private: true }, { ...activity, startedAt: 11 }, { ...activity, lastToolAt: 11 },
    { ...activity, notice: { at: 0, kind: 'thinking' } }, { ...activity, notice: { at: 5, kind: 'unknown' } },
    { ...activity, notice: { at: 5, kind: 'thinking', index: -1 } }]) assert.equal(validateGame({ ...s, workActivity: invalid }), false)
  for (const cue of [null, {key: '__proto__', index: 0}, {key: 'failure', index: 999}, {key: 'failure', index: 0, extra: 1}]) {
    assert.equal(validateGame({ ...s, lastResult: { ...s.lastResult, buddyCue: cue } }), false)
  }
})

test('optional pickup saves validate strictly and a signed pre-friendship-tier game round-trips', async t => {
  const pc = legacyDevice(fakeGoogle())
  t.after(() => pc.save.dispose())
  const old = await pc.save.load(), bytes = JSON.stringify(old)
  assert.ok(validateGame(old))
  assert.equal(Object.hasOwn(old, 'pickups'), false)
  assert.equal(view(old, old.buddySince).buddyView.pickupsToday, 0)
  assert.equal(view(old, old.buddySince).buddyView.tier.name, '알아가는 중')
  for (const bad of [null, undefined, [], {}, { date: '2026-02-30', count: 0 }, { date: localDay(now), count: 1, name: 'private' },
    ...[-1, 4, .1, 2 ** 53, '2'].map(count => ({ date: localDay(now), count }))]) {
    assert.equal(validateGame({ ...old, pickups: bad }), false)
  }
  assert.equal(JSON.stringify(old), bytes)
  const next = step(old, done('new-success'), now, () => 0)
  assert.deepEqual(next.pickups, { date: localDay(now), count: 1 })
  await pc.save.write(next, old)
  assert.deepEqual(await pc.save.load(), next)
})
