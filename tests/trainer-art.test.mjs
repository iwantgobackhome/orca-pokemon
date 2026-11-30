import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import dex from '../data/pokedex.json' with { type: 'json' }
import trainers from '../data/trainers.json' with { type: 'json' }
import league from '../data/league.json' with { type: 'json' }
import legends from '../data/legends.json' with { type: 'json' }
import anonymous from '../data/anonymous.json' with { type: 'json' }
import { trainerFrames, trainerSnapshot } from '../desk/bridge/trainer-art.mjs'
import manifest from '../data/trainer-art.json' with { type: 'json' }
import { beginChallenge, listChallenges } from '../src/engine/battle/index.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'

const panel = new URL('../panel/', import.meta.url)
const script = readFileSync(new URL('trainer-art.js', panel), 'utf8')
const sandbox = {}
runInNewContext(script, sandbox)
const { trainerArtUrl } = sandbox

test('friend portraits and the profile picker honor all 108 chosen looks', () => {
  assert.equal(sandbox.trainerJobs.size, 36)
  for (const [job, entry] of Object.entries(manifest.jobs)) {
    assert.equal(sandbox.trainerJobs.get(job), entry.className)
    for (const variant of entry.variants) {
      const row = { id: 'gym-port', mode: 'friend', name: '나무', look: { job, variant } }
      for (const pose of ['idle', 'throw']) assert.equal(trainerArtUrl(row, pose),
        '../' + manifest.base + entry.files[pose].replace('{variant}', variant))
    }
  }
})

function checkPng(path) {
  const data = readFileSync(new URL(path, panel))
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path)
  assert.equal(data.subarray(12, 16).toString(), 'IHDR', path)
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], manifest.size, path)
  assert.deepEqual([...data.subarray(24, 26)], [8, 6], path) // Eight-bit RGBA
}

test('all daily jobs resolve all three named variants and both shipped poses', () => {
  assert.deepEqual(manifest.size, [128, 192])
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

test('each anonymous agent keeps the same masked variant and all three poses on the panel and desk', () => {
  const variants=new Set()
  for (const agent of anonymous.agents) {
    const row={...agent,className:anonymous.className,id:'anonymous/ambush-3',mode:'anonymous'}
    const t=trainerSnapshot(row,'won'), frames=trainerFrames(t)
    variants.add(t.variant)
    for(const [i,pose] of ['idle','throw','lose'].entries()){
      assert.equal(frames[pose==='lose'?'result':pose],285+t.variant*3+i)
      const path=trainerArtUrl(row,pose)
      assert.equal(path,'../sprites/trainers/anonymous/v'+t.variant+'-'+pose+'.png')
      checkPng(path)
    }
  }
  assert.equal(variants.size,3)
})

test('every league and legend id resolves its own idle, throw and lose cels', () => {
  for (const [roster, group] of [[league,manifest.league],[legends,manifest.legends]]) {
    assert.deepEqual(Object.keys(group).sort(), roster.map(row => row.id).sort())
  }
  for (const row of [...league,...legends]) {
    const entry = manifest.league[row.id] ?? manifest.legends[row.id]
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

test('restored pre-roster job titles retain portraits and an unnamed trainer hashes its id', () => {
  for (const [previous, current] of [
    ['테스트 장인', 'QA 엔지니어'], ['픽셀 디자이너', '인터페이스 디자이너'],
    ['로그 수집가', 'SRE / 온콜 엔지니어'], ['문서 작가', '테크 블로거'],
  ]) {
    const saved = { mode: 'trainer', id: 'trainer/2026-11-25/normal', name: '노을', className: previous }
    assert.equal(trainerArtUrl(saved, 'throw'), trainerArtUrl({ ...saved, className: current }, 'throw'))
    checkPng(trainerArtUrl(saved, 'throw'))
  }
  const unnamed = { id: 'trainer/2026-11-25/easy', className: '프론트엔드 개발자' }
  const first = trainerArtUrl(unnamed)
  assert.equal(first, trainerArtUrl({ ...unnamed }))
  assert.equal(first, trainerArtUrl({ ...unnamed, name: unnamed.id }))
})
