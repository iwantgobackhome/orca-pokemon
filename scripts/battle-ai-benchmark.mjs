// Run with Node 24+. The same rosters and battle seeds can be used on either engine revision.
import { pathToFileURL } from 'node:url'
import dex from '../data/pokedex.json' with { type: 'json' }
import { applyAction, startBattle } from '../src/engine/battle/combat.ts'
import { candidates, createAmbush, generateTrainers, leagueOpponents, legendOpponents } from '../src/engine/battle/opponents.ts'
import { anonymousOpponent } from '../src/engine/battle/anonymous.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'
import { randomStream, seedFor } from '../src/engine/battle/random.ts'

const totals = new Map()
const count = 1000
const day = offset => new Date(Date.UTC(2025, 11, 29 + offset)).toISOString().slice(0, 10)
const trainers = Array.from({length: 35}, (_, i) => generateTrainers(day(i), [30,30,30], dex))
const legends = Array.from({length: 35}, (_, i) => legendOpponents(day(i)))
const league = leagueOpponents()
const legendTeams = Object.entries({
  A: [150, 382, 483],
  B: [383, 384, 888],
  C: [644, 250, 792],
  D: [445, 376, 130]
}).map(([name, ids]) => ({
  name, party: ids.map(speciesId => ({speciesId, level:100, ivs:Array(6).fill(31), friendship:255}))
}))
const neutral = { ...trainers[0][1], party: Array(3).fill({speciesId:52, level:30, ivs:Array(6).fill(15)}) }

function sampleTeam(level, seed) {
  const roll = randomStream(seed).next
  const pool = [...candidates(dex, level)]
  return Array.from({length:3}, () => ({
    speciesId: pool.splice(Math.floor(roll() * pool.length), 1)[0].id, level, friendship:70,
    ivs: Array.from({length:6}, () => Math.floor(roll() * 32))
  }))
}

function fight(ally, opponent, seed, gauge = 0, tiers, weather) {
  let state = startBattle({id:'sim', ally, opponent, seed, gauge, weather}, dex)
  let switches = 0, replacements = 0
  while (state.phase === 'intro' || state.phase === 'turn') {
    if (state.seq >= 500) throw new Error(opponent.id + ' exceeded the turn cap, seed ' + seed)
    const result = applyAction(state, {type:'auto'}, dex, undefined, tiers)
    state = result.state
    for (const event of result.events) {
      if (event.kind !== 'switch') continue
      if (event.line.endsWith(' 교대!')) switches++
      else replacements++
    }
  }
  return {won: state.phase === 'won', gauge: state.ally.gauge, turns: state.seq, switches, replacements}
}

function record(label, result, battles = 1) {
  const row = totals.get(label) ?? {trials:0, wins:0, battles:0, turns:0, switches:0, replacements:0, maxTurns:0}
  row.trials++
  row.wins += Number(result.won)
  row.battles += battles
  for (const key of ['turns','switches','replacements']) row[key] += result[key]
  row.maxTurns = Math.max(row.maxTurns, result.turns)
  totals.set(label, row)
}

function recordBalanceSeed(i) {
  record('neutral', fight(neutral.party, neutral, i))
  const teamSeed = seedFor('team/' + i)
  const trainerTeam = sampleTeam(30, teamSeed)
  for (const trainer of trainers[i % trainers.length]) record(trainer.difficulty, fight(trainerTeam, trainer, i))
  for (const gym of league.filter(row => row.mode === 'gym')) {
    record(gym.id, fight(sampleTeam(gym.party[1].level, teamSeed), gym, i))
  }
  const eliteTeam = sampleTeam(75, teamSeed)
  const run = {won:true, turns:0, switches:0, replacements:0}
  let gauge = 0, entered = 0
  for (const opponent of league.filter(row => row.mode !== 'gym')) {
    const seed = seedFor(opponent.id + '/' + i)
    const standalone = fight(eliteTeam, opponent, seed)
    record(opponent.id, standalone)
    if (!run.won) continue
    const leg = gauge === 0 ? standalone : fight(eliteTeam, opponent, seed, gauge)
    gauge = leg.gauge
    run.won = leg.won
    entered++
    for (const key of ['turns','switches','replacements']) run[key] += leg[key]
  }
  record('league-run', run, entered)
  const legendSeed = seedFor('legend-simulation/' + i)
  for (let pair = 0; pair < 5; pair++) {
    for (const legend of legends[pair * 7 + i % 7]) {
      for (const {name, party} of legendTeams) {
        // Keep the reference team's original result key for cross-revision comparisons.
        const label = name === 'A' ? legend.id : legend.id + '/' + name
        record(label, fight(party, legend, legendSeed))
      }
    }
  }
}

function benchmarkAmbush(base, i, tier, draw) {
  const game = { ...base, nextId:base.nextId + i }
  const first = [draw], roll = randomStream(seedFor('anonymous/roster/' + i)).next
  createAmbush(game, dex, 0, () => first.pop() ?? roll())
  const opponent = anonymousOpponent(game.anonymous.ambush)
  if (opponent.tier !== tier) throw new Error('Unexpected simulated tier: ' + opponent.tier)
  return opponent
}

function wilson95(wins, trials) {
  const rate = wins / trials, z = 1.96
  const weight = z ** 2 / trials
  const center = (rate + weight / 2) / (1 + weight)
  const margin = z * Math.sqrt((rate * (1 - rate) + weight / 4) / trials) / (1 + weight)
  return {rate, lower95:center - margin, upper95:center + margin}
}

function anonymousBenchmark() {
  const base = createGame(0)
  const ivRoll = randomStream(seedFor('anonymous/party')).next
  const party = [2,5,8].map(id => addPokemon(base, id, 30, 0, undefined, false, ivRoll))
  // Without captives, invitations only use the player's slot levels to generate the opponent.
  const level60 = structuredClone(base)
  for (const member of Object.values(level60.box)) member.level = 60
  for (let i = 0; i < count; i++) {
    const teamSeed = seedFor('anonymous/team/' + i), battleSeed = seedFor('anonymous/battle/' + i)
    const team30 = sampleTeam(30, teamSeed), team60 = sampleTeam(60, teamSeed)
    for (const [tier, draw] of [['low',0.25], ['mid',0.65], ['high',0.95]]) {
      const foe30 = benchmarkAmbush(base, i, tier, draw)
      record(tier, fight(party, foe30, battleSeed))
      record('sample30/' + tier, fight(team30, foe30, battleSeed))
      record('sample60/' + tier, fight(team60, benchmarkAmbush(level60, i, tier, draw), battleSeed))
    }
    for (const trainer of trainers[i % trainers.length]) {
      if (trainer.difficulty !== 'easy') record('sample30/trainer/' + trainer.difficulty, fight(team30, trainer, battleSeed))
    }
  }
  const results = Object.fromEntries(Array.from(totals, ([label, row]) => [label, {...row, ...wilson95(row.wins, row.trials)}]))
  return {party:party.map(({speciesId,level,ivs}) => ({speciesId,level,ivs})), results}
}

// Each fixture/seed is one observation. Keep the parties, side-specific rules, and PRNG
// identical on the return leg and exchange controllers (including KO replacements).
function* fixtures(i, namespace) {
  for (let week = 0; week < 5; week++) {
    for (const opponent of legends[week * 7 + i % 7]) {
      for (const {name, party} of legendTeams) {
        yield {group:'legend', id:opponent.id + '/' + name, party, opponent}
      }
    }
  }
  for (const opponent of league.filter(row => row.mode !== 'gym')) {
    const party = sampleTeam(75, seedFor(namespace + '/party/' + opponent.id + '/' + i))
    yield {group:'league', id:opponent.id, party, opponent:{...opponent,
      party:opponent.party.map(member => ({...member, level:75}))}}
  }
}

function interval(rows) {
  let pairs = 0, wins = 0, variance = 0, turns = 0, maxTurns = 0
  for (const {n, sum, sumSquares, turnSum, longest} of rows) {
    turns += turnSum
    maxTurns = Math.max(maxTurns, longest)
    pairs += n
    wins += 2 * sum
    // n times the within-fixture sample variance of the paired win fraction (0, 1/2, 1).
    variance += (n * sumSquares - sum * sum) / (n - 1)
  }
  const rate = wins / (2 * pairs), halfWidth = 1.96 * Math.sqrt(variance) / pairs
  return {battles:2 * pairs, wins, rate, lower95:Math.max(0, rate - halfWidth), upper95:Math.min(1, rate + halfWidth),
    meanTurns:turns / (2 * pairs), maxTurns}
}

export function roundRobin(seeds = 1000, namespace = 'tier-mirror') {
  if (!Number.isSafeInteger(seeds) || seeds < 2) throw new RangeError('At least two mirrored seeds per fixture are required.')
  const results = {}
  for (const [higher, lower] of [['expert','standard'], ['master','expert'], ['master','standard']]) {
    const rows = new Map()
    for (let i = 0; i < seeds; i++) {
      for (const {group, id, party, opponent} of fixtures(i, namespace)) {
        const seed = seedFor(namespace + '/battle/' + id + '/' + i)
        const home = fight(party, opponent, seed, 0, {ally:higher, foe:lower})
        const away = fight(party, opponent, seed, 0, {ally:lower, foe:higher})
        const fraction = (Number(home.won) + Number(!away.won)) / 2
        const row = rows.get(id) ?? {group, n:0, sum:0, sumSquares:0, turnSum:0, longest:0}
        row.turnSum += home.turns + away.turns
        row.longest = Math.max(row.longest, home.turns, away.turns)
        row.n++
        row.sum += fraction
        row.sumSquares += fraction * fraction
        rows.set(id, row)
      }
    }
    const all = [...rows.values()]
    results[higher + '/' + lower] = {all:interval(all), legend:interval(all.filter(row => row.group === 'legend')),
      league:interval(all.filter(row => row.group === 'league'))}
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--head-to-head') {
    console.log(JSON.stringify(roundRobin(Number(process.argv[3] ?? 1000), process.argv[4]), null, 2))
  } else if (process.argv[2] === '--forms') {
    const party = ids => ids.map(speciesId => ({speciesId, level:50, ivs:Array(6).fill(15), friendship:70}))
    const tiers = {ally:'standard', foe:'standard'}
    for (const id of [681,774,555,746,778,875,964,351,1024]) {
      const own = party([id,26,59])
      const opponents = [[55,76,65],[18,20,22],[80,68,76],[28,38,87]].map(party)
      for (let seed = 0; seed < 200; seed++) {
        const rivals = opponents[seed % 4]
        const weather = ['clear','rain','snow','cloudy'][Math.floor(seed / 4) % 4]
        record(id, fight(own, {...neutral,party:rivals}, seed, 0, tiers, weather))
        const away = fight(rivals, {...neutral,party:own}, seed, 0, tiers, weather)
        record(id, {...away, won:!away.won})
      }
    }
    console.log(JSON.stringify(Object.fromEntries(totals), null, 2))
  } else if (process.argv[2] === '--anonymous') {
    console.log(JSON.stringify(anonymousBenchmark(), null, 2))
  } else {
    for (let i = 0; i < count; i++) recordBalanceSeed(i)
    console.log(JSON.stringify(Object.fromEntries(totals), null, 2))
  }
}
