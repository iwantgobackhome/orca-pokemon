import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, eligibleEncounterOdds, transition, validateGame } from '../src/engine/index.ts'
import { activeEvent, events, previewDate, seasonState } from '../src/engine/season.ts'
import { drawSpecies, ENCOUNTER_CHANCE, SHINY_ODDS } from '../src/engine/odds.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { playerAction } from '../src/host/requests.ts'
import { fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const catalog = await readCatalog()
const at = (year, month, day, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime()
const christmas = at(2026, 12, 26, 23, 59), after = at(2026, 12, 27)
const step = (state, event, now = christmas, rng = () => .9) => transition(state, event, catalog, now, rng)
const start = now => step(createGame(now), { type: 'starter', speciesId: 1 }, now, () => 0)
const view = (state, now) => snapshot(state, catalog, { status: 'local' }, 1, now)

test('local seasons and Christmas switch at midnight, including the entire last day', () => {
  for (const [month, season] of [[1,'winter'],[2,'winter'],[3,'spring'],[5,'spring'],[6,'summer'],[8,'summer'],[9,'autumn'],[11,'autumn'],[12,'winter']])
    assert.equal(seasonState(at(2026, month, 1)).season, season)
  for (const [time, eventId, remaining] of [[at(2026,12,17,23,59),null], [at(2026,12,18),'christmas',8],
    [christmas,'christmas',0], [after,null]]) {
    assert.deepEqual(seasonState(time), { season: 'winter', eventId })
    assert.equal(activeEvent(time)?.daysRemaining, remaining)
  }
  assert.equal(previewDate(at(2024,2,29,23,59), '2026-12-26'), christmas)
  for (const invalid of ['2026-02-29', '2026-13-01', '12/25']) assert.throws(() => previewDate(christmas, invalid))
})

test('the new year spans two calendar years, and the higher priority event wins independent of array order', () => {
  for (const [time, remaining] of [[at(2026,12,31),3],[at(2027,1,1),2],[at(2027,1,3,23,59),0]]) {
    assert.deepEqual(seasonState(time), { season: 'winter', eventId: 'new-year' })
    assert.equal(activeEvent(time).daysRemaining, remaining)
  }
  for (const time of [at(2026,12,30,23,59), at(2027,1,4)]) assert.equal(activeEvent(time), null)
  const holiday = events.find(event => event.id === 'christmas')
  const lower = { ...holiday, id: 'winter-walk', priority: holiday.priority - 1, period: { start: '12-01', end: '02-28' } }
  for (const defs of [[lower,holiday],[holiday,lower]]) assert.equal(activeEvent(christmas, defs).event.id, 'christmas')
  const once = { ...lower, period:undefined, dates:{ 2026:{ start:'12-31', end:'01-03' } } }
  assert.equal(activeEvent(at(2026,1,1), [once]), null)
  assert.equal(activeEvent(at(2027,1,1), [once]).daysRemaining, 2)
})

test('each Korean lunar holiday covers its eve, holiday and following day for the five listed years', () => {
  const dates = [
    [2026,2,17,9,25], [2027,2,7,9,15], [2028,1,27,10,3], [2029,2,13,9,22], [2030,2,3,9,12],
  ]
  for (const [year, sm, sd, cm, cd] of dates) {
    for (const [id, month, day] of [['seollal',sm,sd],['chuseok',cm,cd]]) {
      for (const delta of [-2, -1, 0, 1, 2]) {
        const active = activeEvent(at(year, month, day + delta))
        if (Math.abs(delta) === 2) assert.equal(active, null)
        else {
          assert.equal(active.event.id, id)
          assert.equal(active.daysRemaining, 1 - delta)
        }
      }
    }
  }
  for (const year of [2025, 2031]) assert.equal(activeEvent(at(year, 2, 17)), null)
})

test('every festival names catalogued featured Pokémon, a field theme, a companion line and a boost', () => {
  const festivals = [
    ['christmas',12,25,[225,234]], ['new-year',1,1,[77]], ['seollal',2,17,[77]], ['cherry-blossom',4,1,[420,421]],
    ['summer-sea',8,31,[131,183]], ['halloween',10,31,[710,711,92,778]], ['chuseok',9,25,[488,35,36]], ['chilseok',8,19,[385]],
  ]
  assert.deepEqual(new Set(events.map(e => e.id)), new Set(festivals.map(([id]) => id)))
  for (const [id, month, day, ids] of festivals) {
    const now = at(2026, month, day), s = start(now)
    const model = view(s, now).state, env = model.environment
    assert.equal(env.eventId, id)
    assert.deepEqual(activeEvent(now).featured, ids)
    assert.deepEqual(env.event.featured, ids.map(id => catalog.find(row => row.id === id).name))
    assert.ok(env.event.background)
    assert.equal(model.buddyView.reaction.key, 'event.' + id)
    assert.match(model.buddyView.reaction.text, /이상해씨/)
    assert.ok(env.boosts.find(b => b.kind === 'event').label.includes(env.event.name))
    s.lastResult = { kind: 'caught', message: '잡았어요.', at: now }
    assert.equal(view(s, now).state.buddyView.reaction.key, 'caught')
  }
})

test('New Year uses the incoming zodiac year on December 31 and Seollal uses the same six-year table', () => {
  for (const [year, month, day, ids] of [
    [2026,2,17,[77]], [2027,2,7,[179,831]], [2028,1,27,[56,190]],
    [2029,2,13,[255]], [2030,2,3,[58,506]], [2031,1,23,[498]],
  ]) {
    for (const [id, time] of [['new-year',at(year-1,12,31)], ['new-year',at(year,1,3,23,59)], ['seollal',at(year,month,day)]]) {
      const active = activeEvent(time)
      assert.equal(active.event.id, id)
      assert.deepEqual(active.featured, ids)
      for (const featured of active.featured) assert.equal(catalog.find(s => s.id === featured)?.special, false)
    }
  }
  assert.deepEqual(activeEvent(at(2031,12,31)).featured, [])
})

test('Chilseok takes priority over summer sea for seven local days around lunar 7/7', () => {
  // Lunar 7/1 plus six days in the KASI 2026–2030 conversion table:
  // https://astro.kasi.re.kr/resources/file/compressed.tracemonkey-pldi-09.pdf
  for (const [year, day] of [[2026,19],[2027,8],[2028,26],[2029,16],[2030,5]]) {
    assert.equal(activeEvent(at(year,8,day-3)-1).event.id, 'summer-sea')
    for (let offset = -3; offset <= 3; offset++) {
      const active = activeEvent(at(year,8,day+offset))
      assert.equal(active.event.id, 'chilseok')
      assert.equal(active.daysRemaining, 3 - offset)
    }
    assert.equal(activeEvent(at(year,8,day+4)-1, [...events].reverse()).event.id, 'chilseok')
    assert.equal(activeEvent(at(year,8,day+4)).event.id, 'summer-sea')
  }
  assert.equal(activeEvent(at(2031,8,24)).event.id, 'summer-sea')
})

test('ordinary featured species get three times the same-type weight, even at the environment cap', () => {
  const delibird = catalog.find(s => s.id === 225)
  const control = { ...delibird, id: 1 }
  for (const [day, weather, ratio] of [[17,'snow',1], [18,'fog',3], [18,'snow',3], [27,'snow',1]]) {
    const now = at(2026,12,day,22), s = start(now)
    s.settings = { weather: { mode: 'real' } }
    s.realWeather = { at:now, kind:weather }
    const odds = eligibleEncounterOdds(s, [delibird,control], now)
    assert.ok(Math.abs(odds[225] / odds[1] - ratio) < 1e-12)
  }
})

test('featured specials receive exactly 2% of encounters, separate from the 500th-opportunity pool', t => {
  let seed = 385
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  for (const [now, guest] of [[at(2026,8,19),385], [at(2026,9,25),488]]) {
    const s = start(now)
    s.counters.tools = 497
    s.bigTaskBoostUntil = now + 1000
    for (const rolls of [1, 2]) {
      s.gauge = { tokens:0, toolMark:497, rolls }
      const odds = eligibleEncounterOdds(s, catalog, now)
      const pool = catalog.filter(s => s.special && s.id !== guest)
      const share = pool.reduce((sum, s) => sum + odds[s.id], 0) / ENCOUNTER_CHANCE
      assert.ok(Math.abs(share - (rolls === 2 ? .01 : 0)) < 1e-12)
      assert.ok(Math.abs(Object.values(odds).reduce((sum, p) => sum + p, 0) - ENCOUNTER_CHANCE) < 1e-12)
      assert.equal(odds[guest], .02 * ENCOUNTER_CHANCE)
    }
    const sample = catalog.filter(s => [1,150,guest].includes(s.id))
    const odds = eligibleEncounterOdds(s, sample, now), trials = 100_000
    let hits = 0
    for (let i = 0; i < trials; i++) if (drawSpecies(sample, odds, rng).id === guest) hits++
    t.diagnostic(catalog[guest-1].name + ' ' + hits + ' / ' + trials)
    assert.ok(Math.abs(hits / trials - .02) < .0015)
  }
})

test('an event encounter keeps capture rate 45 across midnight and uses normal shiny and streak rolls', () => {
  for (const [month, lastDay, guest] of [[8,22,385], [9,26,488]]) {
    const midnight = at(2026,month,lastDay+1)
    const pool = [catalog[guest-1], catalog[0]]
    for (const [now, tools, streak, roll, shiny, rate] of [
      [midnight-1,0,0,SHINY_ODDS,false,45], [midnight-1,0,0,SHINY_ODDS/2,true,45],
      [midnight-1,499,5,SHINY_ODDS,true,45], [midnight,499,0,.9,false,catalog[guest-1].captureRate],
    ]) {
      const s = start(now)
      s.counters.tools = tools
      s.successStreak = streak
      const rolls = [0,0,0,roll] // Successful tool roll, level, first species in the pool, shiny roll.
      const met = transition(s, {type:'tool',name:'read'}, pool, now, () => rolls.shift() ?? .9)
      assert.equal(met.encounter.speciesId, guest)
      assert.equal(!!met.encounter.shiny, shiny)
      assert.equal(met.encounter.captureRate, rate)
      assert.equal(validateGame(met), true)
      const caught = step(met, {type:'throw',encounterId:met.encounter.id,ball:'ball',timing:1}, midnight, () => .1)
      assert.equal(met.encounter.level, 40)
      assert.equal(caught.lastResult.chance, (.05 + .003 * rate) * .755 * .85)
      assert.equal(caught.dex[guest], rate === 45 ? 'caught' : 'seen')
    }
  }
})

test('ice receives season and event weights once per species, with a single four-times cap after all bonuses', () => {
  const s = start(christmas)
  s.settings = { weather: { mode: 'real' } }
  const rows = [['ice','ice'], ['fighting']].map((types, i) => ({ ...catalog[i], types, evolvesTo: [] }))
  s.recentTools = ['web']
  for (const [day, hour, weather, factor] of [[17,12,'fog',1.2],[18,12,'fog',1.92],[18,22,'fog',2.88],[18,22,'snow',4]]) {
    const now = at(2026,12,day,hour)
    s.realWeather = { kind: weather, at: now }
    const odds = eligibleEncounterOdds(s, rows, now)
    assert.ok(Math.abs(odds[1] / odds[2] - 2 * factor) < 1e-9)
    assert.ok(Math.abs(odds[1] + odds[2] - .04) < 1e-12)
  }
})

test('catching Jirachi completes the Chilseok psychic research and awards two Great Balls', () => {
  const now = at(2026,8,19)
  const pool = [catalog[384], catalog[0]]
  const met = transition(start(now), { type:'tool', name:'read' }, pool, now, () => 0)
  assert.equal(met.encounter.speciesId, 385)
  const caught = step(met, { type:'throw', encounterId:met.encounter.id, ball:'ball', timing:1 }, now, () => 0)
  const task = caught.research.tasks.find(t => t.kind === 'chilseokPsychic')
  assert.equal(task.progress, 1)
  const claimed = step(caught, { type:'research.claim', id:task.id }, now)
  assert.equal(claimed.items.greatBall, caught.items.greatBall + 2)
  assert.ok(validateGame(claimed))
})

test('a Christmas catch completes the daily research, including collection after the holiday', () => {
  const s = start(christmas), task = s.research.tasks.find(t => t.kind === 'christmasIce')
  assert.ok(task)
  assert.equal(s.research.tasks.length, 3)
  assert.equal(validateGame(s), true)
  for (const invalid of [{ params:{ type:'fire' } }, { target:2 }, { kind:'unknown' }]) {
    const copy = structuredClone(s)
    Object.assign(copy.research.tasks.find(t => t.id === task.id), invalid)
    assert.equal(validateGame(copy), false)
  }
  const species = catalog.find(row => row.types.includes('ice') && !row.special)
  s.encounter = { id:'wild-'+s.nextId++, speciesId:species.id, captureRate:species.captureRate, expiresAt:after+10000, hasThrown:false }
  s.dex[species.id] = 'seen'
  const caught = step(s, { type:'throw', encounterId:s.encounter.id, ball:'ball', timing:1 }, christmas, () => 0)
  assert.equal(caught.research.tasks.find(t => t.id === task.id).progress, 1)
  const claimed = step(caught, { type:'research.claim', id:task.id })
  assert.equal(claimed.items.ultraBall, (caught.items.ultraBall ?? 0) + 1)
  assert.deepEqual(step(claimed, { type:'research.claim', id:task.id }).items, claimed.items)
  const next = step(caught, { type:'tick' }, after)
  assert.equal(next.items.ultraBall, claimed.items.ultraBall)
  assert.ok(next.research.tasks.every(t => t.kind !== task.kind))
  assert.ok(validateGame(next))
})

test('Christmas purchases validate the active offer, funds, inventory space and replay sequence before charging', () => {
  const s = start(christmas)
  s.wallet = { balance:100, purchaseSeq:4, date:s.daily.date, dayTokens:0 }
  const offer = view(s, christmas).shop.product
  const order = playerAction({ type:'buy', product:offer.id, expectedPurchaseSeq:4 })
  assert.throws(() => playerAction({ ...order, ball:'ball' }))
  const purchased = step(s, order)
  assert.equal(purchased.wallet.balance, 40)
  assert.equal(purchased.wallet.purchaseSeq, 5)
  assert.equal(purchased.items.ball, s.items.ball + 2)
  assert.equal(purchased.items.greatBall, s.items.greatBall + 1)
  assert.equal(view(s, after).shop.product, undefined)
  for (const [before, request, now] of [[purchased,order,christmas],[s,order,after],
    [s,{...order,product:'unknown'},christmas],[{...s,wallet:{...s.wallet,balance:59}},order,christmas],
    [{...s,items:{...s.items,greatBall:Number.MAX_SAFE_INTEGER}},order,christmas]]) {
    const rejected = step(before, request, now)
    assert.equal(rejected.lastResult.kind, 'invalid')
    assert.deepEqual(rejected.wallet, before.wallet)
    assert.deepEqual(rejected.items, before.items)
  }
})

test('an original signed v1 save opens during Christmas, and its new research survives a signed reload', async t => {
  const pc = legacyDevice(fakeGoogle())
  t.after(() => pc.save.dispose())
  const old = await pc.save.load(), copy = structuredClone(old)
  assert.equal(old.research, undefined)
  assert.equal(view(old, christmas).state.environment.eventId, 'christmas')
  assert.deepEqual(old, copy)
  const updated = step(old, { type:'tick' })
  assert.ok(updated.research.tasks.some(task => task.kind === 'christmasIce'))
  await pc.save.write(updated, old)
  assert.deepEqual(await pc.save.load(), updated)
})
