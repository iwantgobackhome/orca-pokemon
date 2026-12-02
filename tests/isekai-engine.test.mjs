import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import dex from '../data/pokedex.json' with { type: 'json' }
import { advance, candyFor, createGame, diagnoseGame, floorPath, floorView, frames, maps, replay, risk,
  sendTradedPokemon, transition } from '../src/engine/index.ts'
import { randomStream } from '../src/engine/battle/random.ts'
import { layout, route } from '../src/engine/isekai/dungeon.ts'
import { clearChance, encounterFor } from '../src/engine/isekai/maps.ts'
import { finish } from '../src/engine/isekai/rewards.ts'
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
function send(state, uid, mapId = 'forest', seed = 0) {
  trainingEvent(state, { type: 'isekai.send', uid, mapId }, now, () => seed / 2**32)
  return state.isekai.runs.find(r => r.uid === uid)
}
function guaranteed(state, uid, mapId = 'forest') {
  state.isekai ??= { runs: [], attempts: {} }
  state.isekai.attempts[uid + ':' + mapId] = 5
  const run = send(state, uid, mapId)
  advance(state, uid, 2000, now + 2000)
  assert.equal(state.box[uid].footprints.at(-1).outcome, 'clear')
  return run
}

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
  const leave = (s, uid) => act(s, { type: 'isekai.send', mapId: 'cavern', uid })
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
  state = act(state, { type: 'isekai.send', uid, mapId: 'forest' })
  const event = (e, at = now) => { state = act(state, e, at); return state.isekai.runs[0] }
  const tokens = total => event({ type: 'tokens', sessions: [{ id: 's', total }] })
  assert.equal(tokens(10_000).focus, 0)
  assert.equal(tokens(110_000).focus, 10)
  assert.equal(tokens(310_000).focus, 30)
  assert.deepEqual(tokens(310_000).inputs, [{ turn: 0, kind: 'focus', amount: 30 }])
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

test('signed mid-run restore, different chunk sizes and cold replay reproduce combat, fog, focus and KO experience', async () => {
  const state = roster(), uid = state.party[1], run = send(state, uid, 'volcano', 123)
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
  const run = send(state, uid, 'volcano')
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
  send(state, uid, 'volcano')
  for (let i = 0; i < 11 && state.isekai.runs.length; i++) {
    trainingSignal(state, 'failure', now + i)
    trainingSignal(state, 'tool', now + i)
  }
  assert.equal(state.box[uid].footprints[0].outcome, 'clear')
  const calls = [483,168,168,168,168,168].reduce((sum, turns, a) => sum + Math.ceil(turns / turnsPerTool(a)), 0)
  assert.equal(calls, 590)
  assert.equal(Math.ceil(calls / 45), 14)
})

test('all 46 XY/ORAS mega species and reachable juveniles earn stones, including both queued X/Y choices', () => {
  const source = readFileSync(new URL('../data/source/pokemon.csv', import.meta.url), 'utf8')
  const forms = source.split(/\r?\n/).slice(1).map(row => row.split(',')).filter(([id, name]) =>
    Number(id) <= 10090 && /-mega(?:-[xy])?$/.test(name))
  assert.equal(forms.length, 48)
  const ids = new Set(forms.map(row => +row[2]))
  assert.equal(ids.size, 46)
  // Exercise the payout for every catalog species, including unreachable branches.
  const eligible = id => ids.has(id) || dex[id-1].evolvesTo.some(e => eligible(e.to))
  for (const { id } of dex) {
    const state = roster([id]), uid = state.party[1], run = send(state, uid)
    finish(state, run, 'clear', 6, [], now + 5)
    const member = state.box[uid]
    if ([4,5,6,150].includes(id)) assert.equal(state.isekai.pendingChoice.uid, uid)
    else assert.equal(!!member.megaStones?.includes('mega'), eligible(id), String(id))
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
  assert.equal(state.box[a].footprints[0].stone, 'x')
  assert.equal(state.isekai.pendingChoice.uid, b)
  choose(b, 'y', now + 3000)
  guaranteed(state, a)
  assert.deepEqual(state.box[a].megaStones, ['x','y'])
  assert.equal(state.box[a].footprints.at(-1).stone, 'y')
  assert.deepEqual(state.keyStone, { unlockedAt: now + 2000 })
  assert.equal(diagnoseGame(state), null)
})

test('faint preserves KO growth, increments the matching retry and bounds signed history', () => {
  const state = roster(), uid = state.party[1]
  let record
  for (let seed = 0; seed < 50; seed++) {
    send(state, uid, 'volcano', seed)
    advance(state, uid, 2000, now + 2000)
    record = state.box[uid].footprints.at(-1)
    if (record.outcome === 'faint') break
  }
  assert.equal(record.outcome, 'faint')
  assert.equal(replay(record).at(-1).hp, 0)
  assert.equal(state.isekai.attempts[uid + ':volcano'], 1)
  const level = state.box[uid].level, exp = state.box[uid].exp
  assert.ok(level > 12 || exp > 0)
  assert.equal(send(state, uid, 'volcano').attempt, 1)
  for (let i = 0; i < 12; i++) {
    trainingEvent(state, { type: 'isekai.recall', uid }, now + i, () => 0)
    if (i < 11) send(state, uid, 'forest', i + 1)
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
