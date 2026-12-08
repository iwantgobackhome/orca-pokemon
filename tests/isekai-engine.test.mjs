import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import dex from '../data/pokedex.json' with { type: 'json' }
import { advance, candyFor, createGame, diagnoseGame, floorPath, floorView, frames, maps, nextDestination, replay, risk,
  sendTradedPokemon, transition } from '../src/engine/index.ts'
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { layout, route } from '../src/engine/isekai/dungeon.ts'
import { clearChance, encounterFor } from '../src/engine/isekai/maps.ts'
import { finish, trainingStoneReward } from '../src/engine/isekai/rewards.ts'
import { recentMoments } from '../src/engine/isekai/sim.ts'
import { trainingEvent, trainingSignal, TURN_LIMIT, turnsPerTool } from '../src/engine/isekai/training.ts'
import { addPokemon, nextLevelExp } from '../src/engine/progression.ts'
import { WORK_GAP } from '../src/engine/work-activity.ts'
import { tradeOffer } from '../src/multiplayer/trades.ts'
import { device } from './save-fixtures.mjs'

const now = Date.UTC(2026, 11, 2, 3)
const act = (state, event, at = now) => transition(state, event, dex, at, () => .5)
function roster(ids = [1,4,7,25,150]) {
  const state = act(createGame(now), { type: 'starter', speciesId: 7 })
  for (const id of ids) addPokemon(state, id, 12, now, undefined, undefined, () => .4)
  return state
}
const day = 86_400_000
function visit(mapId, outcome = 'recall', at = now - day) {
  return { mapId, outcome, seed: 9, startedAt: at, endedAt: at, floor: 1, turns: 0, inputs: [], moments: [] }
}
function send(state, uid, seed = 0, at = now) {
  trainingEvent(state, { type: 'isekai.send', uid }, at, () => seed / 2**32)
  return state.isekai.runs.find(r => r.uid === uid)
}
function regularDayFor(state, uid, mapId) {
  state.box[state.buddy].footprints = [visit('forest', 'recall', now - 366 * day)]
  for (let i = 0; i < 365; i++) {
    const at = now - i * day
    if (nextDestination(state, uid, at) === mapId) return at
  }
  assert.fail('destination unavailable: ' + mapId)
}
function guaranteed(state, uid) {
  const mapId = nextDestination(state, uid, now)
  state.isekai ??= { runs: [], attempts: {} }
  state.isekai.attempts[uid + ':' + mapId] = 5
  const run = send(state, uid)
  advance(state, uid, 2000, now + 2000)
  assert.equal(state.box[uid].footprints.at(-1).outcome, 'clear')
  return run
}

test('the live journal preserves same-turn floor entries and discoveries without changing the run', () => {
  const state = roster(), run = send(state, state.party[1])
  trainingSignal(state, 'success', now)
  const original = structuredClone(run)
  const journal = recentMoments(run)
  assert.deepEqual(journal.map(m => [m.turn,m.kind]), [[0,'enter'], [0,'treasure']])
  assert.equal(frames(run,0,0)[0].moment.kind,'treasure')
  journal[0].text = 'edited'
  assert.notEqual(recentMoments(run)[0].text, 'edited')
  assert.deepEqual(run,original)
})

test('first and subsequent departures use shared-type weights, including every unshared map', () => {
  const state = roster([130,4]), [,uid,other] = state.party // Gyarados is water/flying.
  state.isekai = { runs: [], attempts: {}, guideSeen: ['intro'] }
  const original = structuredClone(state)
  function frequencies() {
    const counts = Object.fromEntries(Object.keys(maps).map(id => [id, 0]))
    for (let i = 0; i < 4000; i++) counts[nextDestination(state, uid, now + day * i)]++
    return counts
  }
  const first = frequencies()
  assert.ok(Math.abs(first.coast / 4000 - 3/4) < .03)
  assert.equal(first.forest + first.coast, 4000)
  assert.deepEqual(state, original)
  send(state, other)
  const regular = frequencies()
  for (const [id,n] of Object.entries(regular)) assert.ok(Math.abs(n / 4000 - (id === 'coast' ? 3 : 1)/7) < .03)
  trainingEvent(state, { type: 'isekai.recall', uid: other }, now, () => 0)
  assert.deepEqual(frequencies(), regular)
})

test('the latest faint pins its own map across days, and clearing releases the retry destination', () => {
  const state = roster(), uid = state.party[1]
  const at = regularDayFor(state, uid, 'snowfield')
  state.box[uid].footprints = [visit('volcano', 'clear', at - 2 * day), visit('volcano', 'faint', at - day)]
  state.isekai = { runs: [], attempts: { [uid + ':volcano']: 1 } }
  assert.equal(nextDestination(state, uid, at), 'volcano')
  assert.equal(nextDestination(state, uid, at + 20 * day), 'volcano')
  const run = send(state, uid, 5, at)
  assert.equal(run.attempt, 1)
  finish(state, run, 'clear', 15, [], at)
  assert.equal(nextDestination(state, uid, at), 'snowfield')
})

test('recalling cannot reroll a first departure or a retry on the departure day, even across save restore', async () => {
  for (const retry of [false,true]) {
    const state = roster(), [,uid,other] = state.party
    const at = regularDayFor(state, uid, 'snowfield')
    delete state.box[state.buddy].footprints
    if (retry) state.box[uid].footprints = [visit('volcano', 'faint', at - day)]
    const assigned = send(state, uid, 99, at).mapId
    if (retry) assert.equal(assigned, 'volcano')
    else assert.ok(['forest','coast'].includes(assigned))
    send(state, other, 5, at)
    trainingEvent(state, { type: 'isekai.recall', uid }, at + 1, () => 0)
    const pc = device({})
    await pc.save.write(state)
    const restored = await pc.save.load()
    assert.equal(send(restored, uid, 1000, at + 2).mapId, assigned)
    trainingEvent(restored, { type: 'isekai.recall', uid }, at + 3, () => 0)
    const later = new Set(Array.from({length: 64}, (_,i) => nextDestination(restored, uid, at + (i+1) * day)))
    assert.equal(later.size, 5)
  }
})

test('send accepts only the uid and an ignored legacy mapId; invalid requests leave the slot free', () => {
  const state = roster(), uid = state.party[1]
  const expected = act(state, { type: 'isekai.send', uid })
  for (const mapId of ['volcano','coast','not-a-map',null]) {
    assert.deepEqual(act(state, { type: 'isekai.send', uid, mapId }), expected)
  }
  for (const extra of [{seed: 8}, {attempt: 5}, {force: false, mapId: 'forest'}, {uid: 2}, {uid: null},
      {uid: ''}, {uid:'__proto__'}]) {
    const result = act(state, { type: 'isekai.send', uid, ...extra })
    assert.equal(result.isekai, undefined)
    assert.equal(result.lastResult.kind, 'invalid')
  }
  assert.equal(act(state, { type:'isekai.send' }).lastResult.kind, 'invalid')
  trainingEvent(state, { type:'isekai.unknown', uid }, now, () => 0)
  assert.equal(state.isekai, undefined)
})

test('five consecutive volcano defeats of a level-one Scizor still yield its first stone within fourteen light days', () => {
  const state = roster([212]), uid = state.party[1], member = state.box[uid]
  member.level = 1
  member.ivs.fill(0)
  const start = regularDayFor(state, uid, 'volcano')
  // Force a near-maximum boss opening on every run to exercise the whole
  // retry chain, including a destination decision on each new local day.
  let seed = 0
  while (randomStream(seedFor(seed + '/volcano/overload')).next() < .999) seed++
  let calls = 0
  for (let attempt = 0; attempt <= 5; attempt++) {
    const run = send(state, uid, seed, start + Math.floor(calls / 45) * day)
    assert.equal(run.mapId, 'volcano')
    assert.equal(run.attempt, attempt)
    while (state.isekai.runs.length) {
      trainingSignal(state, 'tool', start + Math.floor(calls / 45) * day + calls % 45 * 60_000)
      assert.ok(++calls <= 590)
    }
    assert.equal(member.footprints.at(-1).outcome, attempt < 5 ? 'faint' : 'clear')
  }
  assert.deepEqual(member.megaStones, ['mega'])
  assert.ok(Math.ceil(calls / 45) <= 14)
})

test('seeded rooms connect to all destinations without traversing walls or water; paths share their prefix', () => {
  for (const map of Object.values(maps)) {
    for (let seed = 0; seed < 12; seed++) {
      const run = { mapId: map.id, seed }
      for (let floor = 1; floor <= map.floors; floor++) {
        const { view, rooms, portal } = layout(run, floor)
        assert.deepEqual(floorView(run, floor), view)
        assert.equal(view.tiles.filter(t => t === 3).length, 1)
        assert.ok(view.tiles.includes(map.id === 'coast' ? 4 : 2))
        assert.equal(view.tiles[portal], 3)
        for (const [i, from] of rooms.entries()) {
          const to = rooms[(i + 1) % rooms.length], path = route(view, from, to)
          assert.equal(path.at(-1), to)
          assert.ok(path.every(t => [1,2,3].includes(view.tiles[t])))
        }
        if (map.id === 'volcano') {
          const distance = (a,b) => route(view, rooms[a], rooms[b]).length
          assert.ok(distance(0,1) + distance(1,2) + distance(2,3) <= 25)
          assert.ok(distance(0,3) <= 7)
        }
        const name = floorPath(map.id, seed, floor)
        if (floor > 1) assert.ok(name.startsWith(floorPath(map.id, seed, floor - 1) + '/'))
        const foe = encounterFor(map.id, floor, randomStream(seed).next, floor === map.floors)
        assert.ok(foe.species.types.some(t => map.types.includes(t)))
        assert.ok(foe.level >= map.entryLevel + floor - 1)
      }
    }
  }
  assert.notDeepEqual(floorView({ mapId: 'forest', seed: 1 }, 1), floorView({ mapId: 'forest', seed: 2 }, 1))
})

test('departure enforces slots, active battle, buddy, encryption and existing use locks', () => {
  const state = roster(), [buddy, a, b, c, d] = state.party
  const leave = (s, uid) => act(s, { type: 'isekai.send', uid })
  assert.equal(leave(state, buddy).isekai, undefined)
  assert.equal(leave(state, 'missing').isekai, undefined)
  const encrypted = structuredClone(state)
  encrypted.box[c].encrypted = { takenAt: now }
  assert.equal(leave(encrypted, c).isekai, undefined)
  const battling = act(state, { type: 'battle.start', opponentId: 'gym-spout', seed: 17, uids: [buddy,a,b] })
  assert.equal(battling.battle.phase, 'intro')
  assert.equal(leave(battling, a).isekai, undefined)
  let next = leave(leave(state, a), b)
  assert.deepEqual(next.party, state.party.filter(id => id !== a && id !== b))
  assert.equal(leave(leave(next, c), a).isekai.runs.length, 2)
  assert.equal(candyFor(next, a, dex), null)
  assert.equal(sendTradedPokemon(next, a), null)
  assert.deepEqual(act(next, { type: 'party', uids: [a,d] }).party, next.party)
  next = act(act(next, { type: 'isekai.guideSeen', id: 'intro' }), { type: 'isekai.guideSeen', id: 'intro' })
  assert.deepEqual(next.isekai.guideSeen, ['intro'])
  next = act(next, { type: 'isekai.recall', uid: a })
  assert.equal(next.box[a].footprints[0].outcome, 'recall')
  assert.deepEqual(act(next, { type: 'party', uids: [buddy,a] }).party, [buddy,a])
  assert.equal(diagnoseGame(next), null)
})

test('work signals apply at their exact boundary, deduplicate completions and polls, and respect camp and burst limits', () => {
  let state = roster(), uid = state.party[1]
  state = act(state, { type: 'isekai.send', uid })
  const event = (e, at = now) => { state = act(state, e, at); return state.isekai.runs[0] }
  const tokens = total => event({ type: 'tokens', sessions: [{ id: 's', total }] })
  assert.equal(tokens(10_000).focus, 0)
  assert.equal(tokens(15_000).focus, .5)
  assert.equal(tokens(25_000).focus, 1.5)
  assert.deepEqual(tokens(25_000).inputs, [{ turn: 0, kind: 'focus', amount: 1.5 }])
  const r = event({ type: 'tool', name: 'shell' })
  assert.equal(r.turns, 1)
  const done = { type: 'done', id: 'finish-1', outcome: 'cancel' }
  event(done)
  const after = event(done)
  assert.deepEqual(after.inputs.at(-1), { turn: 1, kind: 'failure' })
  assert.equal(after.inputs.length, 2)
  assert.match(frames(after, 1, 1)[0].moment.text, /버그 발생/)
  event({ type: 'done', id: 'finish-2', outcome: 'success' })
  assert.equal(tokens(30_000_000).focus, 100)
  assert.equal(event({ type: 'tick' }, now + WORK_GAP - 1).resting, false)
  assert.equal(event({ type: 'tick' }, now + WORK_GAP).resting, true)
  state.isekai.runs[0].budget = 85
  assert.equal(event({ type: 'tick' }, now + WORK_GAP + 1).turns, 1)
  const active = event({ type: 'tool', name: 'read' }, now + WORK_GAP + 2)
  assert.equal(active.resting, false)
  assert.equal(active.turns, 1 + TURN_LIMIT)
  assert.equal(active.budget, 86 - TURN_LIMIT)
  assert.equal(diagnoseGame(state), null)
})

test('token-only training matches a normal 75-call day and its signed footprint replays the observed frames', async () => {
  const base = roster(), uid = base.party[1]
  base.box[uid].footprints = [visit('volcano', 'faint')]
  const poll = (s, total, at) => act(s, { type: 'tokens', sessions: [{ id: 'coding', total }] }, at)
  let chat = poll(act(base, { type: 'isekai.send', uid }), 800_000, now), terminal = structuredClone(chat)
  const observed = []
  for (let i = 1; i <= 15; i++) {
    const at = now + i * 5 * 60_000, total = 800_000 + i * 100_000
    for (let call = 0; call < 5; call++) terminal = act(terminal, { type: 'tool', name: 'read' }, at - (4 - call) * 60_000)
    terminal = poll(terminal, total, at)
    chat = poll(chat, total, at)
    const run = chat.isekai.runs[0]
    assert.equal(run.turns, 5 * i)
    assert.equal(run.turns, terminal.isekai.runs[0].turns)
    assert.equal(run.focus, frames(run, run.turns, run.turns)[0].focus)
    // The next poll can apply focus at the current boundary.
    observed.push(...frames(run, observed.length, run.turns - 1))
  }
  assert.equal(chat.counters.tools, 0)
  assert.equal(terminal.counters.tools, 75)
  const run = chat.isekai.runs[0]
  observed.push(...frames(run, run.turns, run.turns))
  const ended = act(chat, { type: 'isekai.recall', uid }, now + 76 * 60_000)
  const pc = device({})
  await pc.save.write(ended)
  const restored = await device({}, pc.host).save.load()
  const record = restored.box[uid].footprints.at(-1)
  assert.equal(record.outcome, 'recall')
  observed.at(-1).moment = record.moments.at(-1)
  assert.deepEqual(replay(record), observed)
})

test('partial token credit survives a mixed interval and signed restore, and belongs to each active trainee', async () => {
  const base = roster(), [, first, second] = base.party
  const mapId = nextDestination(base, first, now)
  base.isekai = { runs: [], attempts: { [first + ':' + mapId]: 1 } }
  let state = act(base, { type: 'isekai.send', uid: first })
  const poll = total => { state = act(state, { type: 'tokens', sessions: [{ id: 's', total }] }) }
  const tool = () => { state = act(state, { type: 'tool', name: 'read' }) }
  const turns = () => state.isekai.runs.map(r => r.turns)
  poll(0)
  poll(19_999)
  state = act(state, { type: 'isekai.send', uid: second })
  tool()
  poll(99_999)
  assert.deepEqual(turns(), [4, 1])
  assert.deepEqual(state.isekai.runs.map(r => r.inputs.at(-1).amount), [8, 8])
  const pc = device({})
  await pc.save.write(state)
  state = await device({}, pc.host).save.load()
  poll(100_000)
  assert.deepEqual(turns(), [8, 1])
  tool()
  poll(100_000) // A zero-delta poll still closes this tool's interval.
  poll(120_000)
  assert.deepEqual(turns(), [16, 3])
  poll(1) // Reset establishes the new baseline.
  assert.deepEqual(turns(), [16, 3])
  assert.equal(diagnoseGame(state), null)
})

test('small token polls keep camp awake, silence rests at WORK_GAP, and a token burst resumes within the tick limit', () => {
  const base = roster(), uid = base.party[1]
  let state = act(base, { type: 'isekai.send', uid })
  const event = (e, at) => { state = act(state, e, at); return state.isekai.runs[0] }
  const poll = (total, at) => event({ type: 'tokens', sessions: [{ id: 's', total }] }, at)
  assert.equal(poll(1_000_000, now).resting, true)
  for (let i = 1; i <= 4; i++) {
    const at = now + i * (WORK_GAP - 1)
    const run = poll(1_000_000 + i, at)
    assert.equal(run.turns, 0)
    assert.equal(run.resting, false)
    assert.equal(event({ type: 'tick' }, at + WORK_GAP - 2).resting, false)
  }
  const restAt = now + 4 * (WORK_GAP - 1) + WORK_GAP
  assert.equal(poll(1_000_004, restAt).resting, true)
  const active = poll(2_000_004, restAt + 1)
  assert.equal(active.resting, false)
  assert.equal(active.turns, TURN_LIMIT)
  assert.equal(active.budget, 50 - TURN_LIMIT)
  assert.equal(event({ type: 'tick' }, restAt + 2).turns, 50)
})

test('signed mid-run restore, different chunk sizes and cold replay reproduce combat, fog, focus and KO experience', async () => {
  const state = roster(), uid = state.party[1], run = send(state, uid, 123, regularDayFor(state, uid, 'volcano'))
  const inputs = [{ turn: 0, kind: 'focus', amount: 23.45 }, { turn: 4, kind: 'success' },
    { turn: 12, kind: 'failure' }, { turn: 16, kind: 'focus', amount: 90 }, { turn: 25, kind: 'success' }]
  run.inputs = inputs.slice(0,3)
  advance(state, uid, 15, now + 15)
  const before = frames(run, 0, 15)
  const pc = device({})
  await pc.save.write(state)
  const restored = await device({}, pc.host).save.load()
  assert.deepEqual(restored, state)
  for (const s of [state,restored]) s.isekai.runs[0].inputs = structuredClone(inputs)
  advance(state, uid, 2000, now + 2000)
  for (let i = 0; restored.isekai.runs.length; i++) advance(restored, uid, 1 + (i % 7), now + 2000)
  assert.deepEqual(restored, state)
  const record = state.box[uid].footprints[0], movie = replay(record)
  assert.deepEqual(movie.slice(0,16), before)
  assert.deepEqual(movie, frames(run, 0, run.turns))
  assert.equal(movie[0].focus, 23.45)
  assert.equal(movie.at(-1).moment.kind, record.outcome)
  assert.equal(record.launch.level, 12)
  assert.ok(state.box[uid].level > 12 || state.box[uid].exp > 0)
  assert.ok(movie.some(f => f.enemies.length))
  assert.ok(movie.some(f => f.revealed.length > movie[0].revealed.length))
  assert.ok(record.moments.length <= 30)
  await pc.save.write(state, await pc.save.load())
  assert.deepEqual(await pc.save.load(), state)
  assert.equal(diagnoseGame(state), null)
})

test('a rebased save with different inputs at a previously visited turn resumes independently', () => {
  const state = roster(), uid = state.party[1], run = send(state, uid)
  advance(state, uid, 8)
  const saved = structuredClone(state)
  run.inputs.push({ turn: 8, kind: 'focus', amount: 30 })
  advance(state, uid, 0)
  const other = saved.isekai.runs[0]
  other.inputs.push({ turn: 8, kind: 'failure' })
  advance(saved, uid, 2)
  assert.equal(other.focus, frames(other, 10, 10)[0].focus)
  assert.notDeepEqual(frames(run, 8, 8), frames(other, 8, 8))
})

test('training level-ups become eligible for automatic evolution on return', () => {
  let state = roster([4]), uid = state.party[1]
  // Start one experience point below the level-16 evolution threshold.
  state.box[uid].level = 15
  state.box[uid].exp = nextLevelExp(15, 4) - 1
  const run = send(state, uid)
  while (state.box[uid].level < 16 && run.turns < 100) advance(state, uid, 1)
  assert.equal(state.box[uid].speciesId, 4)
  assert.ok(state.box[uid].level >= 16)
  state = act(state, { type: 'isekai.recall', uid })
  assert.equal(state.box[uid].speciesId, 5)
  assert.equal(state.box[uid].footprints[0].launch.speciesId, 4)
  assert.equal(diagnoseGame(state), null)
})

test('retry protection reaches certainty for every species and the hardest route stays inside fourteen light days', () => {
  for (const species of dex) {
    const p = { speciesId: species.id, level: 1 }
    const base = clearChance(p, 'volcano', 0)
    assert.ok(Math.abs(clearChance(p, 'volcano', 1) - base - .15) < 1e-12)
    assert.equal(clearChance(p, 'volcano', 5), 1)
  }
  const state = roster([10]), uid = state.party[1]
  state.box[uid].level = 1
  state.box[uid].ivs = [0,0,0,0,0,0]
  state.isekai = { runs: [], attempts: { [uid + ':volcano']: 5 } }
  send(state, uid, 0, regularDayFor(state, uid, 'volcano'))
  for (let i = 0; i < 11 && state.isekai.runs.length; i++) {
    trainingSignal(state, 'failure', now + i)
    trainingSignal(state, 'tool', now + i)
  }
  assert.equal(state.box[uid].footprints[0].outcome, 'clear')
  const calls = [483,168,168,168,168,168].reduce((sum, turns, a) => sum + Math.ceil(turns / turnsPerTool(a)), 0)
  assert.equal(calls, 590)
  assert.equal(Math.ceil(calls / 45), 14)
})

test('all Mega families earn the correct clear reward, including queued two-stone choices', () => {
  const source = readFileSync(new URL('../data/source/pokemon.csv', import.meta.url), 'utf8')
  const forms = source.split(/\r?\n/).slice(1).map(row => row.split(',')).filter(([id, name]) =>
    /-mega(?:-[xyz])?$/.test(name))
  assert.equal(forms.length, 97)
  const ids = new Set(forms.map(row => +row[2]))
  assert.equal(ids.size, 87)
  ids.delete(670) // The legacy appearance is an ordinary Floette.
  // Exercise the payout for every catalog species, including unreachable branches.
  const eligible = id => ids.has(id) || dex[id-1].evolvesTo.some(e => eligible(e.to))
  for (const { id } of dex) {
    const state = roster([id]), uid = state.party[1], run = send(state, uid)
    const expected = [4,5,6,25,26,150,172,359,443,444,445,447,448].includes(id) ? 'choice' : eligible(id) ? 'mega' : 'none'
    assert.equal(trainingStoneReward(state.box[uid]), expected, String(id))
    finish(state, run, 'clear', 6, [], now + 5)
    const member = state.box[uid]
    if (expected === 'choice') assert.equal(state.isekai.pendingChoice.uid, uid)
    else assert.equal(!!member.megaStones?.includes('mega'), eligible(id), String(id))
    if (expected === 'mega') assert.equal(trainingStoneReward(member), 'held')
    assert.equal(!!state.keyStone, !!member.megaStones?.length)
    assert.equal(state.wallet.balance, 30)
    assert.equal(member.footprints.length, 1)
  }
  let state = roster([4,150]), [,a,b] = state.party
  guaranteed(state, a)
  guaranteed(state, b)
  assert.equal(state.keyStone, undefined)
  assert.equal(state.isekai.pendingChoice.uid, a)
  const choose = (uid, stone, at) => { state = act(state, { type: 'isekai.choose', uid, stone }, at) }
  choose(b, 'y', now + 1999)
  assert.equal(state.box[b].megaStones, undefined)
  choose(a, 'x', now + 2000)
  assert.deepEqual(state.box[a].megaStones, ['x'])
  assert.equal(trainingStoneReward(state.box[a]), 'y')
  assert.equal(state.box[a].footprints[0].stone, 'x')
  assert.equal(state.isekai.pendingChoice.uid, b)
  choose(b, 'y', now + 3000)
  assert.equal(trainingStoneReward(state.box[b]), 'x')
  guaranteed(state, a)
  assert.deepEqual(state.box[a].megaStones, ['x','y'])
  assert.equal(trainingStoneReward(state.box[a]), 'held')
  assert.equal(state.box[a].footprints.at(-1).stone, 'y')
  assert.deepEqual(state.keyStone, { unlockedAt: now + 2000 })
  assert.equal(diagnoseGame(state), null)
})

test('Raichu chooses X/Y and Absol chooses regular/Z, with the other stone on the second clear', () => {
  for (const [id, options] of [[26,['x','y']], [359,['mega','z']]]) {
    const state = roster([id]), uid = state.party[1]
    guaranteed(state,uid)
    assert.deepEqual(state.isekai.pendingChoice,{uid,options})
    const chosen = act(state,{type:'isekai.choose',uid,stone:options[1]},now+2000)
    guaranteed(chosen,uid)
    assert.deepEqual(chosen.box[uid].megaStones,[options[1],options[0]])
    assert.equal(diagnoseGame(chosen),null)
  }
  assert.equal(trainingStoneReward({speciesId:670,form:'영원의꽃'}),'mega')
})

test('faint preserves KO growth, increments the matching retry and bounds signed history', () => {
  const state = roster(), uid = state.party[1]
  const departure = regularDayFor(state, uid, 'volcano')
  let record
  for (let seed = 0; seed < 50; seed++) {
    send(state, uid, seed, departure)
    advance(state, uid, 2000, now + 2000)
    record = state.box[uid].footprints.at(-1)
    if (record.outcome === 'faint') break
  }
  assert.equal(record.outcome, 'faint')
  assert.equal(replay(record).at(-1).hp, 0)
  assert.equal(state.isekai.attempts[uid + ':volcano'], 1)
  const level = state.box[uid].level, exp = state.box[uid].exp
  assert.ok(level > 12 || exp > 0)
  assert.equal(send(state, uid).attempt, 1)
  for (let i = 0; i < 12; i++) {
    trainingEvent(state, { type: 'isekai.recall', uid }, now + i, () => 0)
    if (i < 11) send(state, uid, i + 1)
  }
  assert.equal(state.box[uid].footprints.length, 10)
  assert.equal(state.box[uid].footprints[0].seed, 2)
  assert.equal(state.box[uid].footprints[9].seed, 11)
  assert.equal(state.box[uid].exp, exp)
  assert.equal(state.box[uid].level, level)
  assert.equal(diagnoseGame(state), null)
  assert.equal(risk(state.box[uid], 'volcano'), 'risky')
  assert.equal(risk(state.box[uid], 'volcano', 4), 'easy')
})

test('unclaimed X/Y rewards survive ten recalls, simultaneous claimants, and signed restore', async () => {
  let state = roster([4,150]), [,a,b] = state.party
  guaranteed(state, a)
  guaranteed(state, b)
  guaranteed(state, b)
  for (let i = 0; i < 11; i++) {
    send(state, b)
    trainingEvent(state, { type: 'isekai.recall', uid: b }, now + i, () => 0)
  }
  assert.equal(state.box[b].pendingMegaClears, 2)
  assert.ok(state.box[b].footprints.every(f => f.outcome === 'recall'))
  assert.equal(sendTradedPokemon(state, b), null)
  assert.throws(() => tradeOffer(state, b), { code: 'POKEMON_UNAVAILABLE' })
  const pc = device({})
  await pc.save.write(state)
  state = await pc.save.load()
  state = act(state, { type: 'isekai.choose', uid: a, stone: 'y' })
  assert.equal(state.isekai.pendingChoice.uid, b)
  state = act(state, { type: 'isekai.choose', uid: b, stone: 'x' })
  assert.deepEqual(state.box[b].megaStones, ['x','y'])
  assert.equal(state.box[b].pendingMegaClears, undefined)
  assert.equal(state.isekai.pendingChoice, undefined)
  assert.ok(sendTradedPokemon(state, b))
  assert.equal(diagnoseGame(state), null)
})

test('optional launch and focus records validate strictly; initial contract records replay deterministically', () => {
  const state = roster(), uid = state.party[1], run = send(state, uid)
  assert.equal(diagnoseGame(state), null)
  for (const change of [{ level: 0 },{ speciesId: 1100 },{ ivs: [99,0,0,0,0,0] },{ attempt: -1 },{ hp: 30 }]) {
    const s = structuredClone(state)
    Object.assign(s.isekai.runs[0].launch, change)
    assert.match(diagnoseGame(s), /launch/)
  }
  for (const input of [{ kind: 'focus', amount: 0 },{ kind: 'success', amount: 5 },{ kind: 'focus', amount: Infinity }]) {
    const s = structuredClone(state)
    s.isekai.runs[0].inputs.push({ turn: 0, ...input })
    assert.match(diagnoseGame(s), /inputs/)
  }
  for (const value of [0, 3, 1.5, '1', null]) {
    const s = structuredClone(state)
    s.box[s.party[1]].pendingMegaClears = value
    assert.match(diagnoseGame(s), /pendingMegaClears/)
  }
  delete run.launch
  run.inputs = [{ turn: 0, kind: 'focus' }]
  advance(state, uid, 5)
  assert.equal(frames(run, 0, 0)[0].focus, 100)
  const next = act(state, { type: 'isekai.recall', uid })
  assert.equal(diagnoseGame(next), null)
  const movie = replay(next.box[uid].footprints[0])
  assert.deepEqual(movie.slice(0,5), frames(run, 0, 4))
  assert.equal(movie.at(-1).moment.kind, 'recall')
})
