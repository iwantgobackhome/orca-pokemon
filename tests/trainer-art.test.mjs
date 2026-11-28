import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import dex from '../data/pokedex.json' with { type: 'json' }
import trainers from '../data/trainers.json' with { type: 'json' }
import league from '../data/league.json' with { type: 'json' }
import manifest from '../data/trainer-art.json' with { type: 'json' }
import { beginChallenge, listChallenges } from '../src/engine/battle/index.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'

const panel = new URL('../panel/', import.meta.url)
const script = readFileSync(new URL('trainer-art.js', panel), 'utf8')
const sandbox = {}
runInNewContext(script, sandbox)
const { trainerArtUrl } = sandbox

function checkPng(path) {
  const data = readFileSync(new URL(path, panel))
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path)
  assert.equal(data.subarray(12, 16).toString(), 'IHDR', path)
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [64, 96], path)
  assert.deepEqual([...data.subarray(24, 26)], [8, 6], path) // Eight-bit RGBA
}

test('all daily jobs resolve all three named variants and both shipped poses', () => {
  assert.deepEqual(manifest.size, [64, 96])
  assert.deepEqual(Object.values(manifest.jobs).map(j => j.className).sort(),
    trainers.jobs.map(j => j.name).sort())
  for (const job of Object.values(manifest.jobs)) {
    const expected = new Set(job.variants.map(v => '../' + manifest.base + job.files.idle.replace('{variant}', v)))
    const actual = new Set()
    for (const name of trainers.names) {
      const row = { mode: 'trainer', id: 'trainer/2026-11-28/easy', name, className: job.className }
      const idle = trainerArtUrl(row)
      actual.add(idle)
      assert.equal(trainerArtUrl({ ...row, id: 'trainer/2026-12-20/hard' }), idle)
      assert.equal(trainerArtUrl(row, 'lose'), idle)
      assert.equal(trainerArtUrl(row, 'throw'), idle.replace('-idle.png', '-throw.png'))
    }
    assert.equal(expected.size, 3)
    assert.deepEqual(actual, expected)
    for (const v of job.variants) {
      for (const pattern of Object.values(job.files)) checkPng('../' + manifest.base + pattern.replace('{variant}', v))
    }
  }
})

test('every league id resolves its own idle, throw and lose cels', () => {
  assert.deepEqual(Object.keys(manifest.league).sort(), league.map(row => row.id).sort())
  for (const row of league) {
    const entry = manifest.league[row.id]
    assert.equal(entry.name, row.name)
    for (const pose of ['idle', 'throw', 'lose']) {
      const path = trainerArtUrl(row, pose)
      assert.equal(path, '../' + manifest.base + entry.files[pose])
      checkPng(path)
    }
    assert.equal(trainerArtUrl(row, 'missing-pose'), trainerArtUrl(row))
  }
})

test('the challenge list, active battle and restored opponent use the same sprite', () => {
  const now = new Date(2026, 10, 28, 12).getTime()
  const game = createGame(now)
  for (const speciesId of [1, 4, 7]) addPokemon(game, speciesId, 30, now)
  for (const row of listChallenges(game, dex, now)) {
    checkPng(trainerArtUrl(row))
    if (!row.available) continue
    const battle = beginChallenge(game, row.id, dex, now, 1).battle
    const restored = JSON.parse(JSON.stringify(battle.opponent))
    for (const pose of ['idle', 'throw', 'lose']) {
      assert.equal(trainerArtUrl(restored, pose), trainerArtUrl(row, pose))
    }
  }
  for (const row of [null, {}, { className: 'constructor' }, { id: '../../panel/index.html' }]) {
    assert.equal(trainerArtUrl(row), '')
  }
})
