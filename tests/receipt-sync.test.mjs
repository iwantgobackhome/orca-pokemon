import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame } from '../src/engine/progression.ts'
import { receiptSync } from '../src/multiplayer/receipt-sync.ts'
import { slotOf, dayOf } from '../src/engine/receipt-types.ts'

test('issuance splits at five, resumes after a lost second response, and skips empty queues', async () => {
  const at = Date.now(),
    game = createGame(at),
    sizes = [],
    tag = 'eA.' + 'a'.repeat(64)
  let state = game,
    failed = false
  state.starterId = 1
  state.legacyReceiptsFor = 'A'
  for (let i = 0; i < 12; i++) {
    const uid = 'p-' + i
    state.box[uid] = { uid, pendingBirth: { source: { owner: 'A', index: i }, birth: {}, caughtAt: at } }
  }
  const session = {
    open: async () => structuredClone(state),
    multiplayerWrite: async (_owner, _signal, change) => {
      state = change(structuredClone(state))
    }
  }
  const provider = { uid: () => 'A', idToken: async () => 'test' }
  const client = receiptSync(
    provider,
    async () => 'pc',
    dex,
    {},
    () => 'A',
    () => true,
    {
      baseUrl: 'https://local.test',
      fetch: async (url, init) => {
        assert.equal(new URL(url).pathname, '/receipts/issue')
        assert.equal(init.headers['X-Device-Id'], 'pc')
        const { entries } = JSON.parse(init.body)
        sizes.push(entries.length)
        if (entries[0].source.index === 5 && !failed) {
          failed = true
          throw Error('offline')
        }
        return Response.json({ results: entries.map(() => ({ receipt: tag })) })
      }
    }
  )
  await assert.rejects(client.flush(session), /offline/)
  assert.equal(Object.values(state.box).filter((p) => p.receipt).length, 5)
  await client.flush(session)
  await client.flush(session)
  assert.deepEqual(sizes, [5, 5, 5, 2])
  assert.ok(Object.values(state.box).every((p) => p.receipt === tag && !p.pendingBirth))
  client.close()
})

test('cached grants survive offline restart only for their account; expiry gives the original reducer RNG', async () => {
  let owner = 'A',
    value
  const at = Date.now(),
    catalog = dex,
    hex = 'b'.repeat(64)
  const storage = {
    get: async () => value,
    set: async (_key, v) => {
      value = v
    }
  }
  const provider = { uid: () => owner, idToken: async () => 'test' }
  let online = true,
    requests = 0
  const make = () =>
    receiptSync(
      provider,
      async () => 'pc',
      catalog,
      storage,
      () => owner,
      () => online,
      {
        baseUrl: 'https://local.test',
        fetch: async (url) => {
          requests++
          return Response.json(
            new URL(url).pathname.endsWith('seeds')
              ? {
                  owner,
                  firstSlot: slotOf(at),
                  slots: Array(20).fill(hex),
                  starter: hex,
                  firstEgg: hex,
                  day: dayOf(at)
                }
              : { day: dayOf(at), eggs: Array(10).fill(hex) }
          )
        }
      }
    )
  const first = make()
  await Promise.all([first.refresh(), first.refresh()])
  await first.refresh()
  assert.equal(requests, 2)
  first.close()
  online = false
  const next = make()
  await next.restore()
  assert.equal(next.seedBook().owner, 'A')
  const { transitionWithEvents } = await import('../src/engine/index.ts')
  const run = (now, book) =>
    transitionWithEvents(createGame(now), { type: 'starter', speciesId: 7 }, catalog, now, () => 0.25, book).state
  const expired = at + 21 * 180000
  assert.deepEqual(run(expired, next.seedBook()), run(expired, undefined))
  owner = 'B'
  assert.equal(next.seedBook(), undefined)
  next.close()
})
