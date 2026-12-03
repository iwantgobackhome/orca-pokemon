import assert from 'node:assert/strict'
import test from 'node:test'
import catalog from '../data/pokedex.json' with { type: 'json' }
import { diagnoseGame, transition, validateGame } from '../src/engine/index.ts'
import { guidePageCounts } from '../src/engine/guides.ts'
import { snapshot } from '../src/host/catalog.ts'
import { trainingImage } from '../src/host/isekai.ts'
import { playerAction } from '../src/host/requests.ts'
import { legacyDevice } from './save-fixtures.mjs'

test('signed pre-guide saves start with no seen guides and persist each valid guide once', async () => {
  const { save } = legacyDevice({})
  const old = await save.load()
  assert.ok(!Object.hasOwn(old, 'guides'))
  assert.ok(validateGame(old))
  assert.deepEqual(snapshot(old, catalog, { status: 'local' }).state.guides, { seen: [] })
  const mark = (state, id) => transition(state, { type: 'guide.seen', id }, catalog, old.buddySince, () => .5)
  let state = old
  for (const id of Object.keys(guidePageCounts)) {
    assert.deepEqual(playerAction({ type: 'guide.seen', id }), { type: 'guide.seen', id })
    state = mark(state, id)
    assert.equal(mark(state, id), state)
    assert.ok(validateGame(state))
  }
  await save.write(state, old)
  assert.deepEqual((await save.load()).guides.seen, Object.keys(guidePageCounts))
  for (const id of ['unknown', 'constructor', '', 0]) {
    assert.throws(() => playerAction({ type: 'guide.seen', id }), { code: 'invalid_params' })
    assert.equal(mark(state, id).lastResult.kind, 'invalid')
  }
  for (const guides of [null, {}, {seen: ['battle','battle']}, {seen: ['unknown']}, {seen: Object.keys(guidePageCounts).concat('dex')}, {seen: [], extra: true}])
    assert.equal(diagnoseGame({ ...state, guides }), 'game.guides.seen')
})

test('every guide illustration fits the host response and only declared pages can be read', async () => {
  for (const [id, count] of Object.entries(guidePageCounts)) {
    for (let page = 1; page <= count; page++) {
      const { data, parts } = await trainingImage({}, {kind: 'feature-guide', id, page})
      assert.equal(parts, 1)
      assert.equal(Buffer.from(data, 'base64').toString('ascii', 8, 12), 'WEBP')
    }
    for (const page of [0,count+1]) await assert.rejects(trainingImage({}, {kind: 'feature-guide', id, page}), {code: 'invalid_params'})
  }
  await assert.rejects(trainingImage({}, {kind: 'feature-guide', id: '../x', page: 1}), {code: 'invalid_params'})
})
