import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { mockHost, mountWorker } from 'orca/testing'
import type { PluginEvents } from 'orca/worker'
import { completionEvents } from '../src/host/events.ts'
import * as workerModule from '../src/worker.ts'

type Status = PluginEvents['agent.status.changed']
type Lead = NonNullable<Status['mainAgent']>
const epoch = 1700000000000
function row(state: Lead['state'], at: number, options: {
  pane?: string, session?: string, overall?: Status['state'], outcome?: Lead['outcome'], received?: number,
} = {}): Status {
  return {
    workspaceId: null, paneKey: options.pane ?? 'one', state: options.overall ?? state,
    receivedAt: epoch + (options.received ?? at), sessionId: options.session,
    mainAgent: { state, stateStartedAt: epoch + at, outcome: options.outcome },
  }
}

test('mounted worker observes lead work across waits, child holds and restatements, once per saved turn', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch })
  const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  let worker = await mountWorker(workerModule, { host })
  t.after(() => worker.deactivate())
  const emit = (event: Status) => worker.emit('agent.status.changed', event)
  const successes = async () => (await worker.request('game.get')).state.counters.successes
  await emit(row('working', 0, { pane: 'before-starter' }))
  await emit(row('done', 1, { pane: 'before-starter' }))
  await worker.request('game.action', { type: 'starter', speciesId: 1 })
  await emit(row('done', 1, { pane: 'before-starter', received: 2 }))

  await emit(row('done', 1))
  await emit(row('working', 2, { overall: 'waiting' }))
  await emit(row('working', 2, { received: 3, session: 'linked' }))
  await emit(row('waiting', 4))
  await emit(row('blocked', 5, { session: 'linked' }))
  await emit(row('done', 6, { overall: 'working' }))
  t.mock.timers.tick(6000)
  assert.equal(await successes(), 0)
  const allDone = row('done', 6, { received: 7, session: 'linked' })
  await Promise.all([emit(allDone), emit(allDone)])
  assert.equal(await successes(), 0)
  t.mock.timers.tick(6000)
  assert.equal(await successes(), 1)
  assert.equal((await worker.request('game.get')).state.items.ball, 6)

  // A delayed explicit success and a worker restart both use the existing saved id.
  const explicit = row('done', 6, { received: 8, outcome: 'success' })
  await emit(explicit)
  const next = Date.now() - epoch
  await emit(row('working', next))
  await emit(row('done', next + 1))
  await worker.deactivate()
  worker = await mountWorker(workerModule, { host })
  await emit(explicit)
  await emit(row('done', next + 1))
  t.mock.timers.tick(6000)
  assert.equal(await successes(), 1)
})

test('only fresh ordered lead work can arm an outcome-less completion', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch })
  const paid: string[] = []
  const tracker = completionEvents(event => paid.push(event.id))
  t.after(() => tracker.dispose())
  const emit = (event: Status) => assert.equal(tracker.observe(event), null)
  emit(row('working', -5))
  emit(row('done', -2))
  emit(row('done', 1))
  emit(row('working', 0, { received: 2 })) // older lead clock in a newer envelope
  emit(row('done', 3))
  emit(row('working', 5, { received: 10 }))
  emit(row('done', 9, { received: 9 })) // older envelope
  emit(row('done', 4, { received: 11 }))
  emit(row('done', 5, { received: 12 })) // ambiguous state change within a single stamp
  emit(row('working', 13, { session: 'before' }))
  emit(row('waiting', 14))
  emit(row('done', 15, { session: 'after' }))
  emit(row('working', 16, { pane: 'other' }))
  emit(row('done', 17))
  emit({ ...row('working', 18), mainAgent: undefined })
  emit(row('done', 19, { overall: 'working' })) // children keep a resting lead busy
  emit(row('done', 19, { received: 20 }))
  emit(row('working', 21))
  emit({ ...row('done', 22), mainAgent: undefined })
  emit(row('done', 23))
  emit(row('working', 24))
  emit(row('done', 20, { received: 27 }))
  emit(row('done', 25, { received: 26 })) // newer lead clock but superseded receipt
  t.mock.timers.tick(6000)
  assert.deepEqual(paid, [])
})

test('late verdicts override provisional inference and excluded verdicts survive missing outcomes', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch })
  const inferred: string[] = []
  const tracker = completionEvents(event => inferred.push(event.id))
  t.after(() => tracker.dispose())
  const emit = tracker.observe
  for (const outcome of ['unconfirmed', 'interruption', 'cancellation', 'superseded'] as const) {
    const pane = outcome
    emit(row('working', 1, { pane }))
    emit(row('done', 2, { pane }))
    t.mock.timers.tick(4999)
    const observed = emit(row('done', 2, { pane, outcome, received: 3 }))
    assert.equal(observed?.outcome, outcome === 'cancellation' ? 'cancellation' : undefined)
    assert.deepEqual(emit(row('done', 2, { pane, received: 4 })), observed)
    assert.equal(emit(row('done', 2, { pane, outcome: 'success', received: 5 })), null)
  }
  emit(row('working', 1))
  emit(row('done', 2, { overall: 'working', outcome: 'failure' }))
  assert.equal(emit(row('done', 2, { received: 3 }))?.outcome, 'failure')
  emit(row('working', 4))
  emit(row('done', 5))
  assert.equal(emit(row('done', 5, { outcome: 'failure', received: 6 }))?.outcome, 'failure')
  emit(row('working', 7))
  emit(row('done', 8))
  emit(row('working', 9))
  assert.equal(emit(row('done', 8, { outcome: 'interruption' })), null)
  emit(row('done', 10))
  emit(row('working', 11))
  emit(row('done', 12))
  emit(row('done', 13)) // restamped done supplies no new work
  t.mock.timers.tick(6000)
  const id = (at: number) => createHash('sha256').update(JSON.stringify(['done', 'one', epoch + at])).digest('hex')
  assert.deepEqual(inferred, [id(10), id(12)])
})

test('evicted evidence cannot rearm a replay or revive an excluded outcome', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch })
  const inferred: string[] = []
  const tracker = completionEvents(event => inferred.push(event.id))
  t.after(() => tracker.dispose())
  const emit = tracker.observe
  for (let i = 1; i <= 300; i++) {
    emit(row('working', i, { pane: 'pane' + i }))
    emit(row('done', i, { pane: 'excluded' + i, outcome: 'unconfirmed' }))
  }
  emit(row('working', 1, { pane: 'pane1', received: 301 }))
  emit(row('done', 302, { pane: 'pane1' }))
  assert.equal(emit(row('done', 1, { pane: 'excluded1', outcome: 'success' })), null)
  emit(row('done', 303, { pane: 'pane300' }))
  t.mock.timers.tick(6000)
  assert.equal(inferred.length, 1)
})

test('mounted worker accepts delayed explicit verdicts for distinct turns and remembers excluded stamps', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch })
  const host = mockHost({ results: { 'agent.listSessions': { sessions: [], truncated: false } } })
  const worker = await mountWorker(workerModule, { host })
  t.after(() => worker.deactivate())
  const emit = (event: Status) => worker.emit('agent.status.changed', event)
  await worker.request('game.action', { type: 'starter', speciesId: 1 })
  await emit(row('done', 1, { outcome: 'cancellation', session: 'old' }))
  await emit(row('working', 10, { session: 'new' }))
  for (const outcome of ['success', 'failure'] as const) {
    const prior = row('done', outcome === 'success' ? 5 : 6, { outcome, session: 'old' })
    await emit(prior)
    await emit(prior)
  }
  await emit(row('done', 1, { outcome: 'success', received: 11, session: 'old' }))
  await emit(row('done', 12, { session: 'new' }))
  t.mock.timers.tick(6000)
  const { state } = await worker.request('game.get')
  assert.deepEqual(state.counters, { tools: 0, successes: 2, failures: 1 })
})
