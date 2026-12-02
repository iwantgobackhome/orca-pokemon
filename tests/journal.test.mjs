import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, EGG_TOKENS, journalText, transition, validateGame } from '../src/engine/index.ts'
import { COOLDOWN_MS, ENCOUNTER_MS } from '../src/engine/odds.ts'
import { localDay, MAX_DAY_TOKENS } from '../src/engine/shop.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { device, fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const catalog = await readCatalog()
const noon = new Date(2026, 10, 27, 12).getTime()
const step = (s, event, at = noon, rng = () => 0) => transition(s, event, catalog, at, rng)
const start = (at = noon) => step(createGame(at), {type:'starter', speciesId:7}, at)
const tool = {type:'tool', name:'private-input-or-path'}
const tick = {type:'tick'}
const poll = total => ({type:'tokens', sessions:[{id:'local', total}]})
const toss = s => ({type:'throw', encounterId:s.encounter.id, ball:'ball', timing:1})
const view = (s, at = noon) => snapshot(s, catalog, {status:'local'}, 1, at).state

test('retries are quiet and the departed species survives expiry, replacement and the latest headline', () => {
  let s = step(start(), tool)
  const wild = s.encounter, attempt = toss(s)
  assert.deepEqual(s.journal[0], {at:noon, kind:'encounter', speciesId:wild.speciesId, shiny:true})
  s = step(s, attempt, noon, () => .99)
  assert.equal(s.journal.length, 1)
  const rolls = [.99, .01]
  s = step(s, attempt, noon, () => rolls.shift())
  assert.deepEqual(s.journal.at(-1), {at:noon, kind:'fled', speciesId:wild.speciesId, shiny:true})
  assert.deepEqual(step(s, attempt).journal, s.journal)
  s = step(s, tool, noon + COOLDOWN_MS)
  const departed = s.encounter
  const later = departed.expiresAt + 120_000
  s = step(s, tool, later)
  const expired = s.journal.find(e => e.kind === 'expired')
  assert.deepEqual(expired, {at:departed.expiresAt, kind:'expired', speciesId:departed.speciesId, shiny:true})
  assert.ok(s.encounter.id !== departed.id && s.journal.at(-2).kind === 'encounter')
  assert.match(journalText(expired, catalog), /10분이 지나 ✦ 이상해씨가 떠났어요/)
  assert.strictEqual(step(s, tick, later), s)
  assert.doesNotMatch(JSON.stringify(s.journal), /private|path|message|text|wild-/)
  assert.ok(validateGame(s))
})

test('capped history keeps the newest 20 commits and presents ten independently of daily counts', () => {
  let state = start()
  for (let i = 0; i < 24; i++) {
    const at = noon + i * ENCOUNTER_MS
    state = step(state, tool, at)
    state = step(state, tick, at + ENCOUNTER_MS)
  }
  assert.equal(state.journal.length, 20)
  assert.equal(state.journal[0].at, noon + 14 * ENCOUNTER_MS)
  const panel = view(state)
  assert.equal(panel.journal.length, 10)
  assert.deepEqual(panel.journal.map(({text,...entry})=>entry), state.journal.slice(-10).reverse())
  assert.deepEqual(panel.today, {catches:0, encounters:24, coins:0, coinsCap:1500, capReached:false, tokens:0})
  assert.ok(validateGame(state))
})

test('midnight catch, two research completions and weekly report have stable order and use the new day', () => {
  const sunday = new Date(2026, 10, 22, 23, 59).getTime(), monday = sunday + 60_000
  let s = step(start(sunday), tool, sunday)
  s = step(s, poll(0), sunday)
  s = step(s, poll(123_456), sunday)
  // The board can already be current on a returning save while the week awaits archival.
  s.research = start(monday).research
  s.research.tasks = ['catchBall','catchType','encounter'].map(kind=>({
    id:localDay(monday)+'/'+kind, kind, target:kind==='encounter' ? 3 : 1, progress:0, claimed:false,
    params:kind==='catchBall' ? {ball:'ball'} : kind==='catchType' ? {type:'grass'} : {},
  }))
  assert.deepEqual(view(s,sunday).today, {catches:0, encounters:1, coins:109, coinsCap:1500, capReached:false, tokens:123000})
  assert.equal(view(s,monday).today.tokens, 0)
  s = step(s, toss(s), monday)
  assert.deepEqual(s.journal.slice(-6).map(e=>e.achievementId ?? e.kind), ['caught','research','research','weekly','shiny-1','weeks-2'])
  assert.deepEqual(s.dailyStats, {date:localDay(monday), catches:1, encounters:0})
  const next = step(s, tick, monday + 86_400_000)
  assert.equal(next.journal.findLast(e=>e.kind==='research.auto').at, monday + 86_400_000)
  assert.deepEqual(view(next,monday + 86_400_000).today, {catches:0, encounters:0, coins:0, coinsCap:1500, capReached:false, tokens:0})
  assert.ok(next.wallet.balance > s.wallet.balance)
  const capped = step(next,poll(10_000_000),monday + 86_400_000)
  assert.equal(view(capped,monday + 86_400_000).today.coins, 1500)
  assert.equal(capped.wallet.dayTokens, MAX_DAY_TOKENS)
  // The 456-token remainder from Sunday's poll completes a unit in the new day.
  assert.equal(view(capped,monday + 86_400_000).today.tokens, 9_877_000)
  assert.equal(view(capped,monday + 86_400_000).today.capReached, true)
  const back = step(capped,tick,sunday)
  assert.deepEqual(back.dailyStats, {date:localDay(sunday), catches:0, encounters:0})
  assert.ok(validateGame(back))
})

test('each hatch, evolution stage, tier up and pickup records its own species', () => {
  let s = step(start(), poll(0))
  s = step(s, {type:'workspace', id:'elsewhere'})
  for (const [i,egg] of s.eggs.entries()) {
    egg.speciesId = [172,25][i]
    egg.tokens = EGG_TOKENS - 100_000
  }
  s.box[s.buddy].level = 36
  s = step(s, poll(100_000))
  assert.deepEqual(s.journal.filter(e=>e.kind==='hatch').map(e=>[e.speciesId,e.shiny]), [[172,true],[25,true]])
  assert.deepEqual(s.journal.filter(e=>e.kind==='evolved').map(e=>e.speciesId), [8,9])
  assert.deepEqual(s.journal.slice(0,3).map(e=>e.kind), ['hatch','hatch','encounter'])
  s.box[s.buddy].friendship = 219
  const done = {type:'done', id:'completed', outcome:'success'}
  s = step(s, done)
  assert.deepEqual(s.journal.slice(-2).map(e=>[e.kind,e.speciesId]), [['friendship',9],['pickup',9]])
  assert.strictEqual(step(s, done), s)
  assert.equal(journalText({kind:'hatch',speciesId:172},catalog), '알에서 피츄가 태어났어요')
  assert.ok(validateGame(s))
})

test('old signed saves round trip unchanged and new optional fields reject malformed data', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env)
  const old = await pc.save.load(), raw = JSON.stringify(old)
  assert.ok(validateGame(old) && !Object.hasOwn(old,'journal') && !Object.hasOwn(old,'dailyStats'))
  assert.deepEqual(view(old).journal, [])
  assert.equal(JSON.stringify(old), raw)
  await pc.save.write(old, old)
  assert.equal(JSON.stringify(await device(env, pc.host).save.load()), raw)
  const entry = {kind:'caught',at:noon,speciesId:54}
  for (const journal of [null, {}, [null], Array(21).fill(entry), [{...entry,at:-1}], [{...entry,kind:'tool'}],
    [{...entry,shiny:1}], [{...entry,speciesId:1026}], [{...entry,path:'private'}], [{...entry,text:'cached'}]])
    assert.equal(validateGame({...old,journal}), false)
  const stats = {date:localDay(noon), catches:0, encounters:0}
  for (const dailyStats of [null, [], {...stats,date:'2026-02-30'}, {...stats,catches:-1}, {...stats,encounters:1.2}, {...stats,tokens:0}])
    assert.equal(validateGame({...old,dailyStats}), false)
  const next = step(old,tool)
  await pc.save.write(next,old)
  assert.deepEqual(await device(env, pc.host).save.load(),next)
})
