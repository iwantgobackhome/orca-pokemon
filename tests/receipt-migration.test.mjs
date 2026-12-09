import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { freezeSaves } from '../server/scripts/freeze-receipts.mjs'
import { canonical, digest } from '../src/save/format.ts'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import dex from '../data/pokedex.json' with { type: 'json' }

const old = '2026-01-01T00:00:00.000Z',
  cutoff = '2026-01-02T00:00:00.000Z'
test('freezes consistent inline and chunked rosters and excludes documents created after release', async () => {
  const game = transition(createGame(1), { type: 'starter', speciesId: 1 }, dex, 5, () => 0.5)
  const bytes = deflateRawSync(canonical(game)),
    encoded = bytes.toString('base64'),
    checksum = digest(game)
  const hash = (s) => createHash('sha256').update(s).digest('hex')
  const root = 'projects/demo/databases/(default)/documents/saves/'
  const val = (stringValue) => ({ stringValue })
  const make = (id, extra) => ({
    name: root + id,
    createTime: old,
    updateTime: old,
    fields: {
      format: val('orca-pokemon/save/v1'),
      digest: val(checksum),
      deviceId: val('pc'),
      size: { integerValue: String(bytes.length) },
      savedAt: { integerValue: '5' },
      ...extra
    }
  })
  const a = make('a', { layout: val('inline'), payload: val(encoded) })
  const parts = [encoded.slice(0, 32), encoded.slice(32)]
  const b = make('b', { layout: val('chunks'), chunks: { arrayValue: { values: parts.map((p) => val(hash(p))) } } })
  const calls = []
  const read = async (url, query) => {
    if (!query)
      return url.includes('pageToken=next')
        ? { documents: [b, { ...a, name: root + 'later', createTime: cutoff }] }
        : { documents: [a], nextPageToken: 'next' }
    if (query.documents[0].endsWith('/chunks/0')) {
      assert.equal(query.readTime, old)
      return parts
        .map((p, index) => ({
          found: {
            name: b.name + '/chunks/' + index,
            fields: { index: { integerValue: String(index) }, hash: val(hash(p)), data: val(p) }
          }
        }))
        .reverse()
    }
    return [{ found: query.documents[0] === a.name ? a : b, readTime: old }]
  }
  const admin = async (op, data) => {
    calls.push([op, data])
    return {}
  }
  assert.deepEqual(await freezeSaves({ project: 'demo', cutoff, read, admin }), {
    accounts: 2,
    members: 2,
    sealed: true
  })
  assert.deepEqual(
    calls.map(([op]) => op),
    ['begin', 'page', 'page', 'seal']
  )
  assert.deepEqual(calls[1][1].rows, calls[2][1].rows)
  assert.equal(calls[1][1].rows[0].birth.speciesId, 1)
  assert.ok(validateGame(game))
  parts[1] += 'x'
  await assert.rejects(freezeSaves({ project: 'demo', cutoff, read, admin }))
  assert.equal(calls.at(-1)[0], 'page')
})
