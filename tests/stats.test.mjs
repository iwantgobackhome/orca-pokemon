import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { attackCategory, ivRating, statsFor } from '../src/engine/stats.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { device, fakeGoogle } from './save-fixtures.mjs'

const dex = await readCatalog(), at = new Date(2026, 3, 7, 12).getTime()
const step = (state, event, rng) => transition(state, event, dex, at, rng)
const starter = () => step(createGame(at), { type: 'starter', speciesId: 1 }, () => 0)
const tick = { type: 'tick' }

test('EV-free neutral stats at levels 1, 50 and 100 and species attack categories', () => {
  const bulbasaur = dex[0], pikachu = dex[24], machamp = dex[67], mew = dex[150]
  assert.deepEqual(statsFor(bulbasaur, 50, Array(6).fill(31)), [120, 69, 69, 85, 85, 65])
  assert.deepEqual(statsFor(bulbasaur, 1, Array(6).fill(0)), [11, 5, 5, 6, 6, 5])
  assert.deepEqual(statsFor(pikachu, 100, [0, 1, 2, 3, 4, 5]), [180, 116, 87, 108, 109, 190])
  assert.deepEqual([bulbasaur, machamp, mew].map(attackCategory), ['special', 'physical', 'physical'])
})

test('appraisal compares the exact sum with the star thresholds before rounding the percentage', () => {
  for (const [sum, stars, percent] of [[0,0,0], [92,0,49], [93,1,50], [123,1,66], [124,2,67],
    [154,2,83], [155,3,83], [185,3,99], [186,3,100]]) {
    const ivs = Array.from({length:6}, (_, i) => Math.max(0, Math.min(31, sum - 31*i)))
    assert.deepEqual(ivRating(ivs), {stars, percent})
  }
})

test('starter and special catches use the game RNG for six fixed IVs regardless of color', () => {
  const s = starter()
  assert.deepEqual(s.box[s.buddy].ivs, Array(6).fill(0))
  for (const id of [25, 150, 385, 488]) for (const shiny of [false, true]) {
    const before = structuredClone(s)
    before.encounter = { id:'wild', speciesId:id, captureRate:45, expiresAt:at+1, shiny }
    before.items.masterBall = 1
    const rolls = [0, .125, .25, .5, .75, .9999]
    const after = step(before, { type:'throw', encounterId:'wild', ball:'masterBall', timing:1 }, () => rolls.shift())
    assert.equal(rolls.length, 0)
    const member = after.box[after.party.at(-1)]
    assert.deepEqual(member.ivs, id === 25 ? [0,4,8,16,24,31] : [10,12,15,21,26,31])
    assert.equal(member.shiny, shiny)
    assert.ok(validateGame(after))
  }
})

test('loading an old signed save persists missing IVs once, before evolution, without game RNG', async t => {
  const google = fakeGoogle(), pc = device(google)
  t.after(() => pc.save.dispose())
  const old = starter(), first = old.buddy
  addPokemon(old, 1, 16, at)
  addPokemon(old, 385, 10, at)
  const [ , second, special] = old.party
  old.party = [first]
  delete old.box[first].ivs
  delete old.box[special].ivs
  old.box[second].ivs = [31, 0, 1, 30, 15, 9]
  assert.ok(validateGame(old))
  await pc.save.write(old)
  const unused = () => assert.fail('migration consumed game RNG')
  const expected = step(structuredClone(old), tick, unused)
  const session = gameSession(pc.save, dex, () => {}, () => at, unused)
  const migrated = await session.get()
  assert.deepEqual(migrated, expected)
  assert.deepEqual(migrated.box[second], old.box[second])
  assert.ok(migrated.box[special].ivs.every(n => n >= 10 && n <= 31))
  assert.ok(!('ivs' in old.box[first]))
  const key = 'pokemon.save.v1', signed = pc.host.data.get(key)
  const restarted = device(google, pc.host)
  t.after(() => restarted.save.dispose())
  assert.deepEqual(await restarted.save.load(), migrated)
  assert.deepEqual(await gameSession(restarted.save, dex, () => {}, () => at, unused).get(), migrated)
  assert.equal(pc.host.data.get(key), signed)

  const view = snapshot(migrated, dex, {status:'local', message:'', lastSyncedAt:null}, 1, at).state.box
  for (const member of Object.values(migrated.box)) {
    assert.deepEqual(view[member.uid].stats, statsFor(dex[member.speciesId - 1], member.level, member.ivs))
    assert.deepEqual(view[member.uid].ivRating, ivRating(member.ivs))
  }
  const envelope = JSON.parse(signed)
  envelope.data.game.box[first].ivs[0] ^= 1
  pc.host.data.set(key, JSON.stringify(envelope))
  await assert.rejects(restarted.save.load(), /서명/)
})

test('legacy IVs use all identity fields, survive evolution and validate only complete integer spreads', () => {
  const s = starter(), member = s.box[s.buddy]
  member.level = 16
  delete member.ivs
  const original = step(s, tick).box[member.uid].ivs
  for (const patch of [{uid:'p-2'}, {speciesId:4}, {caughtAt:at+1}]) {
    const other = {...member, ...patch}
    const copy = {...s, box:{[other.uid]:other}, buddy:other.uid, party:[other.uid]}
    assert.notDeepEqual(step(copy, tick).box[other.uid].ivs, original)
  }
  const evolved = step(s, {type:'evolve', uid:member.uid, to:2})
  assert.equal(evolved.box[member.uid].speciesId, 2)
  assert.deepEqual(evolved.box[member.uid].ivs, original)
  for (const ivs of [undefined, null, '0', [], [0,0,0,0,0], Array(7).fill(0), Array(6),
    ...[-1, 32, .5, NaN, Infinity, '0'].map(n => [0,0,0,0,0,n])]) {
    assert.equal(validateGame({...s, box:{[member.uid]:{...member, ivs}}}), false)
  }
})
