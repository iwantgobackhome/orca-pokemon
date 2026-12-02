import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame, transition } from '../src/engine/index.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { deskSnapshot } from '../src/host/desk.ts'
import { projection } from '../desk/bridge/view.mjs'

const catalog = await readCatalog()
const now = new Date(2026, 10, 28, 23, 59, 59).getTime()
const tomorrow = new Date(2026, 10, 29).getTime()
const starter = () => transition(createGame(now), { type: 'starter', speciesId: 7 }, catalog, now, () => 0)

test('the desk and panel count token usage beyond the wallet cap and roll over on local midnight', () => {
  let game = starter()
  const poll = (total: number, at = now) => {
    game = transition(game, { type: 'tokens', sessions: [{ id: 'session', total }] }, catalog, at, () => 0.8)
  }
  function check(at: number, tokens: number, credited: number, earned: number, capped: boolean) {
    const snapshotForDesk = deskSnapshot(game, catalog, [], at)
    const desk = snapshotForDesk.today
    const wire = projection()(snapshotForDesk, at).today
    const panel = snapshot(game, catalog, { status: 'local' }, 1, at).state.today
    assert.equal(desk.tokens, tokens)
    assert.equal(panel.tokens, tokens)
    assert.equal(desk.dayTokens, credited)
    assert.equal(desk.earnedToday, earned)
    assert.equal(desk.coins, panel.coins)
    assert.equal(desk.capReached, capped)
    assert.equal(panel.capReached, capped)
    assert.equal(desk.dailyCap, 1500)
    assert.equal(wire.cap, desk.dailyCap)
    assert.equal(wire.coins, earned)
    assert.equal(desk.maxDayTokens, 3_600_000)
    return desk
  }
  poll(0)
  poll(1_100_999)
  check(now, 1_100_000, 1_100_999, 500, false)
  poll(5_301_789)
  const saturday = check(now, 5_301_000, 3_600_000, 1500, true)
  assert.deepEqual([saturday.date, saturday.weekday], ['2026-11-28', '토'])
  const before = structuredClone(game)
  const sunday = check(tomorrow, 0, 0, 0, false)
  assert.deepEqual([sunday.date, sunday.weekday, sunday.balance], ['2026-11-29', '일', 1500])
  assert.deepEqual(game, before)
  poll(5_302_011, tomorrow) // 789 carried tokens plus 222 newly observed tokens make one usage unit.
  check(tomorrow, 1_000, 222, 0, false)
})

test('the desk shows the same next encounter hint as the field', () => {
  const game = starter()
  const read = (at: number) => deskSnapshot(game, catalog, [], at).today.nextEncounter
  assert.equal(read(now), null)
  game.gauge = { tokens: 9_800, rolls: 0, toolMark: 0 }
  game.cooldownUntil = now + 650
  assert.deepEqual(read(now), { kind: 'cooldown', remainingMs: 650 })
  assert.deepEqual(read(now + 650), { kind: 'tokens', current: 9_800, target: 100_000 })
  game.encounter = { id: 'wild-3', speciesId: 1, captureRate: 45, expiresAt: now + 100 }
  assert.equal(read(now), null)
  assert.deepEqual(read(now + 100), { kind: 'cooldown', remainingMs: 550 })
})

test('the desk projects today’s rewards and the latest three Korean journal lines without modifying the save', () => {
  const game = starter()
  game.dailyStats = { date: '2026-11-28', catches: 9, encounters: 15 }
  game.journal = [
    { at: now - 3, kind: 'weekly' }, { at: now - 2, kind: 'encounter', speciesId: 1 },
    { at: now - 1, kind: 'caught', speciesId: 1, shiny: true }, { at: now, kind: 'research' },
  ]
  for (const task of game.research!.tasks) {
    task.progress = task.target
    task.claimed = true
  }
  const before = structuredClone(game)
  const view = deskSnapshot(game, catalog, [], now)
  const panel = snapshot(game, catalog, { status: 'local' }, 1, now).state
  assert.equal(view.today.catches, 9)
  assert.deepEqual(view.today.news, ['리서치 과제를 달성했어요', '✦ 이상해씨를 잡았어요', '이상해씨가 나타났어요'])
  assert.deepEqual(view.research, panel.research.tasks.map(({ title, progress, target, claimed, reward }) =>
    ({ title, progress, target, claimed, reward })))
  assert.deepEqual(view.today.researchBonus, { available: true, claimed: false, reward: { balls: { greatBall: 1, ultraBall: 1 } } })
  const next = deskSnapshot(game, catalog, [], tomorrow)
  assert.equal(next.today.catches, 0)
  assert.equal(next.today.researchBonus, null)
  assert.deepEqual(next.research, [])
  assert.deepEqual(next.today.news, view.today.news)
  assert.deepEqual(game, before)
  const empty = deskSnapshot(createGame(now), catalog, [], now)
  assert.deepEqual(empty.today.news, [])
  assert.equal(empty.today.nextEncounter, null)
  assert.equal(empty.today.researchBonus, null)
})
