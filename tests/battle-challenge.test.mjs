import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import trainers from '../data/trainers.json' with { type: 'json' }
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { localDay, MAX_DAY_TOKENS } from '../src/engine/shop.ts'
import { beginChallenge, creditBattleGauge, DAILY_GAUGE_CAP, dismissBattle, generateTrainers, gymIds,
  leagueOpponents, leagueRunIds, listChallenges, playBattleAction } from '../src/engine/battle/index.ts'
import { device, fakeGoogle, legacyDevice } from './save-fixtures.mjs'

const at = new Date(2026, 10, 28, 12).getTime(), day = localDay(at)
const nextDay = new Date(2026, 10, 29, 12).getTime(), nextWeek = new Date(2026, 10, 30, 0).getTime()
const trainer = (difficulty, date = day) => 'trainer/' + date + '/' + difficulty
function player(level = 30) {
  const game = createGame(at)
  game.starterId = 1
  for (const id of [1, 52, 7, 4]) addPokemon(game, id, level, at)
  return game
}
function act(game, move, now = at) {
  return playBattleAction(game, game.battle.id, game.battle.seq, move, dex, now)
}
// Play out the last weak opponent with the real turn reducer. A faster
// opponent can still knock out the lead and force a replacement first.
function lastTurn(game, win, now = at) {
  const b = structuredClone(game.battle)
  const side = win ? b.foe : b.ally
  for (const member of side.members) member.hp = 0
  side.active = 2
  side.members[2].hp = 1
  side.endured = true
  b.phase = 'turn'
  let result = { state: { ...game, battle: b } }
  while (result.state.battle.phase === 'turn') {
    const team = result.state.battle.ally
    result = act(result.state, win ? { type: 'attack', moveType: team.members[team.active].types[0] } : { type: 'guard' }, now)
    assert.ok(result.state.battle.seq < b.seq + 20)
  }
  assert.equal(result.state.battle.phase, win ? 'won' : 'lost')
  assert.equal(validateGame(result.state), true)
  return result
}
function finish(game, id, win, now = at) {
  const started = beginChallenge(game, id, dex, now, 42)
  assert.notEqual(started, game)
  return lastTurn(started, win, now).state
}

test('daily generator uses distinct jobs and names, preferred types and reachable evolution stages', () => {
  assert.ok(new Set(trainers.names).size >= 40)
  assert.ok(new Set(trainers.jobs.map(j => j.name)).size >= 24)
  for (const job of trainers.jobs) {
    assert.ok(job.types.length >= 1 && job.types.length <= 3)
    assert.ok(['greeting', 'victory', 'defeat'].every(k => job.lines[k]?.length))
  }
  const generated = generateTrainers(day, [12, 15, 18], dex)
  assert.deepEqual(generated, generateTrainers(day, [12, 15, 18], dex))
  assert.deepEqual(generated.map(row => row.party[0].level), [12, 15, 19])
  assert.deepEqual(generateTrainers(day, [1, 1, 1], dex).map(row => row.party[0].level), [1, 1, 5])
  assert.deepEqual(generateTrainers(day, [100, 100, 100], dex).map(row => row.party[0].level), [97, 100, 100])
  const variety = new Set(), jobs = new Set()
  const incoming = new Map()
  for (const species of dex) for (const rule of species.evolvesTo) {
    const edges = incoming.get(rule.to) ?? []
    edges.push(rule)
    incoming.set(rule.to, edges)
  }
  for (let n = 1; n <= 31; n++) {
    const date = '2026-12-' + String(n).padStart(2, '0')
    const lineup = generateTrainers(date, [n, n + 1, n + 2], dex)
    assert.equal(new Set(lineup.map(row => row.name)).size, 3)
    assert.equal(new Set(lineup.map(row => row.className)).size, 3)
    for (const row of lineup) {
      variety.add(row.name + row.className)
      jobs.add(row.className)
      assert.ok(trainers.jobs.find(j => j.name === row.className).types.includes(row.theme))
      assert.equal(row.party.length, 3)
      for (const { speciesId, level } of row.party) {
        const species = dex[speciesId - 1], eligible = rule => rule.level <= level && rule.friendship <= 70 + 3 * level
        assert.ok(species.types.includes(row.theme))
        assert.equal(species.special, false)
        assert.ok(species.baseStage || incoming.get(speciesId).some(eligible))
        assert.ok(!species.evolvesTo.some(eligible))
      }
    }
  }
  assert.ok(variety.size > 75 && jobs.size >= 22)
})

test('work gauge uses tool hooks and independent token high-water deltas without changing rolls', () => {
  let g = player()
  const snapshot = structuredClone(g)
  const event = (type, props) => { g = transition(g, { type, ...props }, dex, at, () => 0.99) }
  const tokens = total => event('tokens', { sessions: [{ id: 's', total }] })
  tokens(100)
  assert.equal(g.battleGauge ?? 0, 0)
  tokens(6099)
  tokens(10100)
  assert.equal(g.battleGauge, 1)
  tokens(10100)
  tokens(500)
  tokens(10100)
  assert.equal(g.battleGauge, 1)
  event('tool', { name: 'Read' })
  assert.equal(g.battleGauge, 3)
  g.wallet.dayTokens = MAX_DAY_TOKENS
  tokens(20100)
  assert.equal(g.battleGauge, 4)
  g = beginChallenge(g, trainer('normal'), dex, at, 0)
  const before = g.battle
  event('tool', { name: 'Read' })
  assert.equal(g.battle.ally.gauge, 6)
  assert.equal(g.battle.toolType, 'grass')
  assert.equal(g.battle.seq, before.seq + 1)
  assert.equal(before.ally.gauge, 4)
  g = act(g, { type: 'guard' }).state
  assert.equal(g.battleGauge, 21)
  assert.equal(g.battleGaugeCredit.earned, 6)
  assert.equal(validateGame(g), true)
  assert.ok(!Object.hasOwn(snapshot, 'battleGauge'))
})

test('daily work cap, overflow, cross-midnight token fractions and clock rollback', () => {
  let g = player()
  g = creditBattleGauge(g, { type: 'tokens', amount: 9999 }, at)
  let tomorrow = creditBattleGauge(g, { type: 'tokens', amount: 1 }, nextDay)
  assert.deepEqual(tomorrow.battleGaugeCredit, { date: localDay(nextDay), earned: 1, tokens: 0 })
  assert.equal(creditBattleGauge(tomorrow, { type: 'tool' }, at), tomorrow)
  g = creditBattleGauge(g, { type: 'tokens', amount: Number.MAX_SAFE_INTEGER }, at)
  assert.equal(g.battleGauge, 100)
  assert.equal(g.battleGaugeCredit.earned, DAILY_GAUGE_CAP)
  g = beginChallenge(g, trainer('easy'), dex, at, 4)
  g = act(g, { type: 'ultimate' }).state
  assert.equal(g.battleGauge, 5)
  assert.equal(creditBattleGauge(g, { type: 'tool' }, at).battleGauge, 5)
  tomorrow = creditBattleGauge(g, { type: 'tool' }, nextDay)
  assert.equal(tomorrow.battleGauge, 7)
  assert.equal(tomorrow.battleGaugeCredit.earned, 2)
})

test('three daily invitations, one rematch per loss, independent wallet and party rewards', () => {
  let g = player()
  const nonparticipant = g.box[g.party[3]]
  g.wallet = { date: day, balance: 17, purchaseSeq: 1, dayTokens: MAX_DAY_TOKENS }
  const easy = trainer('easy'), normal = trainer('normal'), hard = trainer('hard')
  assert.equal(beginChallenge(g, easy, dex, at, 1, g.party.slice(0, 2)), g)
  assert.equal(beginChallenge(g, easy, dex, at, 1, [g.buddy, g.buddy, g.buddy]), g)
  const started = beginChallenge(g, easy, dex, at, 1)
  assert.equal(beginChallenge(started, normal, dex, at, 2), started)
  const lost = lastTurn(started, false)
  assert.deepEqual(lost.state.items, g.items)
  assert.deepEqual(lost.state.wallet, g.wallet)
  assert.equal(lost.reward.coins, 0)
  for (const uid of g.party.slice(0, 3)) {
    assert.equal(lost.state.box[uid].friendship, g.box[uid].friendship + 1)
    assert.equal(lost.state.box[uid].exp, g.box[uid].exp + lost.reward.expPerMember)
  }
  g = finish(lost.state, easy, true)
  assert.equal(g.trainerDay.results.easy, 'won')
  assert.equal(g.wallet.balance, 47)
  assert.equal(beginChallenge(g, easy, dex, at, 1), g)
  g = finish(g, normal, true)
  g = finish(g, hard, true)
  assert.equal(g.wallet.balance, 207)
  assert.equal(g.wallet.dayTokens, MAX_DAY_TOKENS)
  assert.deepEqual(g.box[g.party[3]], nonparticipant)
  assert.equal(listChallenges(g, dex, at).filter(o => o.mode === 'trainer' && o.available).length, 0)
  assert.equal(listChallenges(g, dex, nextDay).filter(o => o.mode === 'trainer' && o.available).length, 3)
  const before = g
  assert.equal(act(g, { type: 'auto' }).state, before)
  assert.equal(playBattleAction(g, started.battle.id, 0, { type: 'auto' }, dex, at).state, before)
  g = dismissBattle(g, g.battle.id)
  assert.ok(!Object.hasOwn(g, 'battle'))
  assert.equal(g.battleGauge, before.battleGauge)
})

test('second loss exhausts only that invitation, and a midnight finish belongs to its starting day', () => {
  let g = finish(player(), trainer('easy'), false)
  const retry = beginChallenge(g, trainer('easy'), dex, at, 1)
  g = lastTurn(retry, false, nextDay).state
  assert.deepEqual(g.trainerDay, { date: day, results: { easy: 'exhausted' } })
  assert.equal(beginChallenge(g, trainer('easy'), dex, at, 2), g)
  assert.notEqual(beginChallenge(g, trainer('normal'), dex, at, 2), g)
  g = finish(g, trainer('easy', localDay(nextDay)), true, nextDay)
  assert.equal(beginChallenge(g, trainer('hard'), dex, at, 2), g)
})

test('gym order and repeats, five-fight progression saved between opponents, champion loss resets the run', () => {
  const roster = leagueOpponents()
  assert.deepEqual(roster.map(o => Math.max(...o.party.map(m => m.level))), [15,22,29,36,43,50,57,64,70,72,74,76,80])
  for (const o of roster) {
    assert.equal(o.party.length, 3)
    assert.ok(o.badge && o.className && Object.values(o.lines).every(Boolean))
    assert.ok(o.party.every(member => dex[member.speciesId - 1].types.includes(o.theme)))
  }
  let g = player(75)
  assert.equal(beginChallenge(g, gymIds[1], dex, at, 1), g)
  assert.equal(beginChallenge(g, leagueRunIds[0], dex, at, 1), g)
  for (const id of gymIds) g = finish(g, id, true)
  g = finish(g, gymIds[0], true)
  assert.equal(g.league.badges, 8)
  assert.equal(beginChallenge(g, leagueRunIds[2], dex, at, 1), g)
  for (const [i, id] of leagueRunIds.slice(0, 4).entries()) {
    g = finish(g, id, true)
    assert.equal(g.league.eliteWins, i + 1)
    g = JSON.parse(JSON.stringify(g))
    assert.equal(validateGame(g), true)
  }
  g = finish(g, leagueRunIds[4], false)
  assert.deepEqual(g.league, { badges: 8, eliteWins: 0, clears: 0 })
  assert.equal(beginChallenge(g, leagueRunIds[4], dex, at, 1), g)
  for (const id of leagueRunIds) g = finish(g, id, true)
  assert.deepEqual(g.league, { badges: 8, eliteWins: 0, clears: 1, lastClearWeek: '2026-W48' })
  assert.equal(beginChallenge(g, leagueRunIds[0], dex, nextDay, 1), g)
  assert.ok(listChallenges(g, dex, nextDay).find(o => o.id === gymIds[0]).available)
  const weekly = beginChallenge(g, leagueRunIds[0], dex, nextWeek, 1)
  assert.equal(weekly.battle.foe.members[2].level, 75)
  for (const id of leagueRunIds) g = finish(g, id, true, nextWeek)
  assert.equal(g.league.clears, 2)
  assert.ok(leagueOpponents(2).every((o, i) => o.party[2].level === roster[i].party[2].level + 10))
  assert.ok(leagueOpponents(50).every(o => o.party.every(member => member.level === 100)))
})

test('old and active signed saves round-trip, resume exact outcomes and reject inconsistent battle payloads', async () => {
  const env = fakeGoogle(), pc = legacyDevice(env)
  const original = await pc.save.load()
  assert.ok(!Object.hasOwn(original, 'battleGauge'))
  let g = finish(original, gymIds[0], true)
  g = finish(g, trainer('normal'), false)
  g = creditBattleGauge(g, { type: 'tokens', amount: 12345 }, at)
  g = beginChallenge(g, trainer('easy'), dex, at, 0)
  g = act(g, { type: 'setAuto', enabled: true }).state
  g = act(g, { type: 'auto' }).state
  await pc.save.write(g, original)
  const restored = await device(env, pc.host).save.load()
  assert.deepEqual(restored, g)
  assert.deepEqual(act(restored, { type: 'auto' }), act(g, { type: 'auto' }))
  const beforePanel = structuredClone(g)
  delete beforePanel.battle.log
  assert.ok(validateGame(beforePanel))
  assert.equal(act(beforePanel, {type:'guard'}).state.battle.log[0], beforePanel.battle.lastLine)
  for (const mutate of [
    x => { x.battle.ally.active = 3 }, x => { x.battle.foe.members[1].hp = -1 },
    x => { x.battle.ally.members[0].multiplier = 0 }, x => { x.battle.ally.members[0].types.push('rock') },
    x => { x.battleGauge = 101 }, x => { x.battleGauge = 42 }, x => { x.battle.rng = 2 ** 32 },
    x => { x.battle.phase = 'won' }, x => { x.battle.ally.members[1].uid = x.battle.ally.members[0].uid },
    x => { x.battle.log = Array(256).fill('기록') }, x => { x.battle.log = [null] },
    x => { x.battle.reward = {coins:30, expPerMember:20, friendshipPerMember:2} },
    x => { x.battle.opponent.id = trainer('hard') }, x => { x.battleGaugeCredit = { date: day, earned: 101, tokens: 0 } },
    x => { x.league = { badges: 3, eliteWins: 1, clears: 0 } }, x => { x.league = { badges: 8, eliteWins: 5, clears: 1 } },
    x => { x.trainerDay = { date: day, results: { easy: 'unknown' } } },
  ]) {
    const bad = structuredClone(g)
    mutate(bad)
    assert.equal(validateGame(bad), false)
  }
})

test('the existing game reducer starts, advances, rewards and dismisses an entire 3v3 battle', () => {
  const send = (state, event) => transition(state, event, dex, at, () => 0.99)
  const g = player(70), frozen = structuredClone(g)
  const uids = [g.party[2], g.party[1], g.party[0]]
  let game = send(g, { type: 'battle.start', opponentId: gymIds[0], seed: 0, uids })
  assert.deepEqual(game.battle.ally.members.map(member => member.uid), uids)
  const id = game.battle.id
  while (game.battle.phase !== 'won') {
    const event = { type: 'battle.act', id, seq: game.battle.seq, action: { type: 'auto' } }
    game = send(game, event)
    assert.deepEqual(send(game, event), game)
    assert.ok(validateGame(game) && game.battle.seq < 30)
  }
  assert.match(game.lastResult.message, /경험치/)
  assert.equal(game.league.badges, 1)
  assert.equal(game.battle.foe.members.filter(member => member.hp > 0).length, 0)
  const next = send(game, { type: 'battle.dismiss', id })
  assert.ok(!next.battle && validateGame(next))
  assert.deepEqual(g, frozen)
})
