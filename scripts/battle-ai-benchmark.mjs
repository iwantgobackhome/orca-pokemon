// Run with Node 24+. The same rosters and battle seeds can be used on either engine revision.
import dex from '../data/pokedex.json' with { type: 'json' }
import { applyAction, startBattle } from '../src/engine/battle/combat.ts'
import { candidates, generateTrainers, leagueOpponents, legendOpponents } from '../src/engine/battle/opponents.ts'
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

function fight(ally, opponent, seed, gauge = 0) {
  let state = startBattle({id:'sim', ally, opponent, seed, gauge}, dex)
  let switches = 0, replacements = 0
  while (state.phase === 'intro' || state.phase === 'turn') {
    if (state.seq >= 500) throw new Error(opponent.id + ' exceeded the turn cap, seed ' + seed)
    const result = applyAction(state, {type:'auto'}, dex)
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

for (let i = 0; i < count; i++) {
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
console.log(JSON.stringify(Object.fromEntries(totals), null, 2))
