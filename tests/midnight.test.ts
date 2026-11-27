import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockHost, mountWorker } from 'orca/testing'
import * as main from '../src/worker.ts'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { readCatalog } from '../src/host/catalog.ts'
import { device, fakeGoogle } from './save-fixtures.mjs'

const midnight = new Date(2026, 10, 28).getTime()
const start = midnight - 51_306 // minute poll lands at 00:00:08.694
const saveKey = 'pokemon.save.v1'

async function fixture(pending: boolean) {
  const pc = device(fakeGoogle())
  const initial = createGame(start)
  const game = transition(initial, { type: 'starter', speciesId: 4 }, await readCatalog(), start, () => 0)
  game.items = { ball: 15, greatBall: 2, ultraBall: 1, quickBall: 1, masterBall: 0 }
  game.dailyStats = { date: '2026-11-27', encounters: 4, catches: 1 }
  game.pickups = { date: '2026-11-27', count: 1 }
  game.dex[155] = 'seen'
  game.encounter = { id: 'wild-15', speciesId: 155, captureRate: 45, expiresAt: midnight + 334_428, hasThrown: true }
  game.nextId = 16
  game.lastResult = { kind: 'missed', message: '빠져나왔어요.', at: start-100, ball: 'ball', chance: 0.45, timing: 1 }
  if (pending) game.research!.tasks[0].progress = game.research!.tasks[0].target
  await pc.save.seed(initial)
  await pc.save.write(game, initial)
  pc.save.dispose()
  return { game, host: mockHost({ storage: Object.fromEntries(pc.host.data), secrets: Object.fromEntries(pc.host.secret),
    results: { 'agent.listSessions': { sessions: [], truncated: false } } }) }
}

for (const pending of [false, true]) {
  test('local midnight commits the signed daily rollover once, pending reward ' + pending, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start })
    const { game, host } = await fixture(pending)
    const worker = await mountWorker(main, { host })
    t.after(() => worker.deactivate())
    // Do not call game.get to trigger the rollover: observe the timer's durable write first.
    await t.waitFor(() => assert.ok(host.callsOf('agent.listSessions').length))
    const raw = () => host.data().storage[saveKey]
    const writes = host.callsOf('storage.set').length
    t.mock.timers.tick(midnight + 15 - start)
    await t.waitFor(() => assert.equal(JSON.parse(String(raw())).data.game.research.date, '2026-11-28'))
    const durable = raw()
    t.mock.timers.tick(8694 - 15)
    await t.waitFor(() => assert.equal(host.callsOf('agent.listSessions').length, 2))
    const view = (await worker.request('game.get')).state
    const rolled = JSON.parse(String(durable)).data.game
    assert.deepEqual(rolled.encounter, game.encounter)
    assert.deepEqual(rolled.items, game.items)
    assert.deepEqual(rolled.dailyStats, { date: '2026-11-28', encounters: 0, catches: 0 })
    assert.deepEqual(rolled.pickups, { date: '2026-11-28', count: 0 })
    assert.equal(rolled.research.tasks.length, 3)
    assert.equal(rolled.journal?.filter((e: {kind:string}) => e.kind === 'research.auto').length ?? 0, Number(pending))
    assert.ok(validateGame(rolled))
    assert.equal(raw(), durable)
    assert.equal(host.callsOf('storage.set').length, writes+1)
    assert.deepEqual(worker.logs, [])
    await worker.deactivate()
    const reopened = await mountWorker(main, { host })
    try { assert.deepEqual((await reopened.request('game.get')).state.research, view.research) }
    finally { await reopened.deactivate() }
  })
}

test('a temporary storage outage at midnight keeps the signed save and recovers on the next poll', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start })
  const { host } = await fixture(true)
  const worker = await mountWorker(main, { host })
  t.after(() => worker.deactivate())
  await t.waitFor(() => assert.equal(host.callsOf('agent.listSessions').length, 1))
  const before = host.data().storage[saveKey]
  host.respond('storage.get', ({ key }: {key:string}) => {
    if (key === saveKey && Date.now() < midnight+9000) throw Error('sensitive-host-detail')
    return { value: host.data().storage[key] ?? null }
  })
  t.mock.timers.tick(midnight+15-start)
  await t.waitFor(() => assert.equal(worker.logs.length, 1))
  t.mock.timers.tick(8694-15)
  await t.waitFor(() => assert.equal(worker.logs.length, 2))
  assert.equal(host.data().storage[saveKey], before)
  for (const line of worker.logs) {
    assert.match(line, /포켓몬 진행을 갱신하지 못했습니다/)
    assert.doesNotMatch(line, /sensitive-host-detail/)
  }
  t.mock.timers.tick(60_000)
  await t.waitFor(() => assert.equal(JSON.parse(String(host.data().storage[saveKey])).data.game.research.date, '2026-11-28'))
  assert.equal(worker.logs.length, 2)
  assert.equal(host.callsOf('storage.set').length, 1)
})

test('midnight logging distinguishes a failed save read from a failed agent poll without host details', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start })
  const { host } = await fixture(false)
  const worker = await mountWorker(main, { host })
  t.after(() => worker.deactivate())
  await t.waitFor(() => assert.equal(host.callsOf('agent.listSessions').length, 1))
  const failure = (code: string) => Object.assign(Error('private-path'), { code })
  host.respond('storage.get', ({ key }: {key:string}) => {
    if (key === saveKey && Date.now() === midnight+15) throw failure('EBUSY')
    return { value: host.data().storage[key] ?? null }
  })
  host.respond('agent.listSessions', () => { throw failure('timeout') })
  t.mock.timers.tick(midnight+15-start)
  await t.waitFor(() => assert.match(worker.logs[0] ?? '', /시간 경계 진행 조회.*EBUSY/))
  // The real audit contains one successful save between the two warnings.
  t.mock.timers.tick(875-15)
  await worker.request('game.get')
  assert.equal(JSON.parse(String(host.data().storage[saveKey])).data.game.research.date, '2026-11-28')
  t.mock.timers.tick(8694-875)
  await t.waitFor(() => assert.match(worker.logs[1] ?? '', /에이전트 사용량 조회.*timeout/))
  assert.doesNotMatch(worker.logs.join(' '), /private-path/)
  assert.equal(JSON.parse(String(host.data().storage[saveKey])).data.game.research.date, '2026-11-28')
})
