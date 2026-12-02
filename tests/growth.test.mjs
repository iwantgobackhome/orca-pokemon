import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { changeSpecies } from '../src/engine/evolution.ts'
import { legacyNextLevelExp, migrateExp, nextLevelExp, totalExp } from '../src/engine/growth.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'
import { receiveTradedPokemon } from '../src/engine/trade.ts'
import { validateGame } from '../src/engine/validate.ts'
import { koExp, MAX_KO_EXP } from '../src/engine/battle/experience.ts'
import { tradeOffer } from '../src/multiplayer/trades.ts'
import { gameSession } from '../src/host/game.ts'
import { fakeFirestore } from './firestore-fixture.mjs'
import { device, legacyDevice } from './save-fixtures.mjs'

test('six growth tables match the national EXP totals and piecewise boundaries', () => {
  const levels = [1,2,15,16,36,37,50,51,68,69,98,99,100]
  const cases = {
    slow: [0,10,4218,5120,58320,63316,156250,165813,393040,410636,1176490,1212873,1250000],
    'medium-fast': [0,8,3375,4096,46656,50653,125000,132651,314432,328509,941192,970299,1000000],
    fast: [0,6,2700,3276,37324,40522,100000,106120,251545,262807,752953,776239,800000],
    'medium-slow': [0,9,2035,2535,40007,43808,117360,125126,314618,329555,995030,1027103,1059860],
    erratic: [0,15,5737,6881,59719,63822,125000,131324,257834,267406,583539,591882,600000],
    fluctuating: [0,4,1957,2457,46656,50653,142500,151222,415050,433631,1524731,1571884,1640000],
  }
  for (const [rate, expected] of Object.entries(cases)) {
    assert.deepEqual(levels.map(l => totalExp(l, rate)), expected)
    const id = dex.find(p => p.growthRate === rate).id
    for (let l = 1; l < 100; l++) assert.equal(nextLevelExp(l,id), totalExp(l+1,rate)-totalExp(l,rate))
    assert.equal(nextLevelExp(100,id),0)
  }
})

test('a signed pre-growth save migrates once on open, preserving level and the nearest valid EXP', async t => {
  const env = fakeFirestore(), pc = legacyDevice(env)
  t.after(() => pc.save.dispose())
  const original = await pc.save.load(), originalBytes = JSON.stringify(original)
  assert.ok(validateGame(original))
  const open = save => gameSession(save,dex,()=>{},()=>original.buddySince).open()
  const migrated = await open(pc.save)
  assert.equal(migrated.expVersion,2)
  assert.equal(migrated.box['p-1'].exp,394)
  for (const [uid,p] of Object.entries(original.box)) {
    const n = migrated.box[uid]
    assert.equal(n.level,p.level)
    assert.ok(Math.abs(n.exp / nextLevelExp(n.level,n.speciesId) - p.exp / legacyNextLevelExp(p.level)) <= 1 / nextLevelExp(n.level,n.speciesId))
  }
  assert.ok(validateGame(migrated))
  assert.strictEqual(migrateExp(migrated),migrated)
  const signed = pc.host.data.get('pokemon.save.v1')
  const restarted = device(env,pc.host)
  t.after(() => restarted.save.dispose())
  assert.deepEqual(await open(restarted.save),migrated)
  assert.equal(pc.host.data.get('pokemon.save.v1'),signed)
  assert.equal(JSON.stringify(original),originalBytes)
  assert.equal(validateGame({...original,expVersion:3}),false)
  assert.equal(validateGame({...original,expVersion:2}),false)
  const cap = structuredClone(original)
  Object.assign(cap.box['p-1'],{level:100,exp:0})
  assert.equal(migrateExp(cap).box['p-1'].exp,0)
})

test('trainer KO uses the defeated base yield, individual receiver level, and 1.5 after the scaled award', () => {
  assert.deepEqual([10,20,30].map(l => koExp(100,20,l,true)),[1048,601,381])
  assert.equal(koExp(200,20,20,true),1201)
  assert.equal(koExp(100,20,30,false),190)
  assert.equal(koExp(100,20,30,false,5),38)
  assert.equal(MAX_KO_EXP,koExp(608,100,1,true))
})

test('a modern offer fits an existing relay and a pre-upgrade snapshot delivers at the correct progress', () => {
  const s = createGame(0)
  s.starterId = 1
  addPokemon(s,1,5,0)
  const p = addPokemon(s,285,75,0)
  const needed = nextLevelExp(75,p.speciesId)
  p.exp = needed - 1
  const offer = tradeOffer(s,p.uid)
  const oldThreshold = legacyNextLevelExp(75)
  assert.equal(offer.exp,oldThreshold - 1)
  for (const exp of [offer.exp,Math.floor(oldThreshold / 2),0]) {
    const received = receiveTradedPokemon(s,{...offer,exp},{trainer:'친구',speciesId:1},'trade-1',1,dex)
    const member = received.box['p-'+s.nextId]
    assert.equal(member.level,75)
    assert.ok(Math.abs(member.exp / needed - exp / oldThreshold) <= 1 / needed)
    assert.ok(validateGame(received))
  }
  p.level = 100
  p.exp = 0
  assert.equal(tradeOffer(s,p.uid).exp,0)
})

test('Dipplin and Hydrapple carry progress across changes of growth group', () => {
  const game = createGame(0)
  game.starterId = 1
  addPokemon(game,1,5,0)
  const p = addPokemon(game,840,50,0)
  p.exp = nextLevelExp(50,840)-1
  for (const id of [1011,1019]) {
    const before = p.exp / nextLevelExp(p.level,p.speciesId)
    changeSpecies(game,p,dex[id-1],1)
    assert.ok(Math.abs(before-p.exp/nextLevelExp(50,id)) <= 1 / nextLevelExp(50,id))
    assert.ok(validateGame(game))
  }
})
