// Run with Node 24+. The same rosters and battle seeds can be used on either engine revision.
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import dex from '../data/pokedex.json' with { type: 'json' }
import megas from '../data/megas.json' with { type: 'json' }
import { applyAction, startBattle, toBattleView } from '../src/engine/battle/combat.ts'
import { candidates, createAmbush, generateTrainers, leagueOpponents, legendOpponents } from '../src/engine/battle/opponents.ts'
import { anonymousOpponent } from '../src/engine/battle/anonymous.ts'
import { addPokemon, createGame } from '../src/engine/progression.ts'
import { randomStream, seedFor } from '../src/engine/battle/random.ts'
import { finalLegend } from '../src/engine/battle/legends.ts'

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

function fight(ally, opponent, seed, gauge = 0, tiers, weather, opening) {
  const hall = opponent.mode === 'hall'
  let state = startBattle({id:'sim', ally, opponent, seed, gauge, weather, ...(hall && {levelRule:'fifty'})}, dex)
  if (hall) state.hall = {account:'challenger', owner:opponent.id, version:1,
    attempt:'00000000-0000-4000-8000-000000000000', stones:opponent.party.map(p => p.megaStones)}
  if (opening) {
    const {owner, stone} = opening
    const view = toBattleView(state,dex,owner)
    const form = stone && view.megaOptions?.find(f => f.stone === stone)
    if (stone && !form) throw new Error('Unavailable Mega lead: ' + ally[0].speciesId)
    const hints = form ? form.moveHints : view.moveHints
    const [moveType] = Object.entries(hints).sort((a,b) => b[1]-a[1])[0]
    const result = applyAction(state,{type:'attack',moveType,...(stone && {mega:stone})},dex,owner.box,tiers,owner.keyStone)
    if (result.state === state || !!stone !== result.events.some(e => e.kind === 'mega' && e.side === 'ally')) {
      throw new Error('Invalid opening for ' + opponent.id)
    }
    state = result.state
    if (state.phase === 'turn') state = applyAction(state,{type:'setAuto',enabled:true},dex,owner.box,tiers).state
  }
  let switches = 0, replacements = 0
  const signature = opponent.signatureMega
  let deployedSignature = !!signature && opponent.party[0].speciesId === signature, usedMega = false
  while (state.phase === 'intro' || state.phase === 'turn') {
    if (state.seq >= 500) throw new Error(opponent.id + ' exceeded the turn cap, seed ' + seed)
    const result = applyAction(state, {type:'auto'}, dex, undefined, tiers)
    state = result.state
    for (const event of result.events) {
      if (signature && event.side === 'foe') {
        if (event.kind === 'mega') usedMega = true
        // A simultaneous last KO can send out a reserve after its opponent is already gone.
        if (event.kind === 'switch' && event.incoming.speciesId === signature &&
            (event.line.endsWith(' 교대!') || state.ally.members.some(p => p.hp))) deployedSignature = true
      }
      if (event.kind !== 'switch') continue
      if (event.line.endsWith(' 교대!')) switches++
      else replacements++
    }
  }
  return {won: state.phase === 'won', gauge: state.ally.gauge, turns: state.seq, switches, replacements,
    deployedSignature, unusedSignature:deployedSignature && !usedMega}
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
  const boss = finalLegend()
  for (const {name, party} of legendTeams) {
    record(name === 'A' ? boss.id : boss.id + '/' + name, fight(party, boss, legendSeed))
  }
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

const megaLeads = [[6,'x'],[6,'y'],[150,'y'],[384,'mega'],[94,'mega'],[448,'mega'],
  [115,'mega'],[282,'mega'],[445,'mega'],[376,'mega'],[15,'mega'],[531,'mega']]

function megaParty(party, id, stone) {
  const ids = party.map(p => p.speciesId)
  const duplicate = ids.indexOf(id)
  if (duplicate > 0) ids[duplicate] = ids[0]
  ids[0] = id
  const owner = createGame(0)
  owner.keyStone = {unlockedAt:0}
  const team = party.map((p,i) => {
    const member = addPokemon(owner,ids[i],p.level,0,undefined,false,()=>0)
    Object.assign(member,{ivs:p.ivs,friendship:p.friendship})
    return member
  })
  if (stone) team[0].megaStones = [stone]
  return {team,owner,stone}
}

function pairedLegendBenchmark(seeds, signatures) {
  const days = Array.from({length:35},(_,i) => legendOpponents(day(i),signatures))
  const results = {}
  // Keep the published A–D trios. B promotes Rayquaza; C has no eligible species.
  const picks = [[150,'y'],[384,'mega'],[644,undefined],[445,'mega']]
  for (let i=0; i<seeds; i++) for (const [j,{name,party}] of legendTeams.entries()) {
    const {team,owner,stone} = megaParty(party,...picks[j])
    for (let week=0; week<5; week++) for (const foe of days[week*7+i%7]) {
      const {signatureMega,...unpowered} = foe
      const key = foe.id+'/'+name, seed = seedFor('mega/battle/'+key+'/'+i)
      const play = (opponent, useStone) => fight(team,opponent,seed,0,undefined,undefined,{owner,stone:useStone}).won
      const off = play(unpowered), on = play(unpowered,stone)
      const row = results[key] ??= {pairs:0,off:0,on:0,gained:0,lost:0,...(signatures && {both:0,foeGained:0,foeLost:0})}
      row.pairs++
      row.off += Number(off)
      row.on += Number(on)
      row.gained += Number(!off && on)
      row.lost += Number(off && !on)
      if (signatures) {
        const both = play(foe,stone)
        row.both += Number(both)
        row.foeGained += Number(!on && both)
        row.foeLost += Number(on && !both)
      }
    }
  }
  return results
}

export function megaBenchmark(seeds = 70, legendOnly = false) {
  if (!Number.isSafeInteger(seeds) || seeds < 1) throw new RangeError('Expected a positive seed count')
  if (legendOnly) return {seeds,legend:pairedLegendBenchmark(seeds,true)}
  const matchups = {}, forms = {}
  function tally(group,key,off,on) {
    const row = group[key] ??= {pairs:0, off:0, on:0, gained:0, lost:0}
    row.pairs++
    row.off += Number(off)
    row.on += Number(on)
    row.gained += Number(!off && on)
    row.lost += Number(off && !on)
  }
  function pair(roster,opponent,seed,gauges=[0,0]) {
    return gauges.map((gauge,i) => fight(roster.team,opponent,seed,gauge,undefined,undefined,
      {owner:roster.owner,stone:i ? roster.stone : undefined}))
  }
  for (let i=0; i<seeds; i++) {
    const teamSeed = seedFor('mega/party/'+i)
    for (const [id,stone] of megaLeads) {
      const name = megas.find(f => f.speciesId===id && f.stone===stone).name
      const elite = megaParty(sampleTeam(75,teamSeed),id,stone)
      const gauges = [0,0], alive = [true,true]
      for (const foe of [...trainers[i%35],...league]) {
        const run = foe.mode==='elite' || foe.mode==='champion'
        const level = foe.mode==='gym' ? foe.party[1].level : 30
        const roster = run ? elite : megaParty(sampleTeam(level,teamSeed),id,stone)
        const key = foe.difficulty ?? foe.id, seed = seedFor('mega/battle/'+key+'/'+i)
        const result = pair(roster,foe,seed)
        tally(matchups,key,result[0].won,result[1].won)
        tally(forms,name,result[0].won,result[1].won)
        if (run) for (let side=0; side<2; side++) {
          if (!alive[side]) continue
          const leg = gauges[side] ? fight(roster.team,foe,seed,gauges[side],undefined,undefined,
            {owner:roster.owner,stone:side ? stone : undefined}) : result[side]
          gauges[side] = leg.gauge
          alive[side] = leg.won
        }
      }
      tally(matchups,'league-run',...alive)
    }
  }
  return {seeds,matchups,forms,legend:pairedLegendBenchmark(seeds,false)}
}

// Run this same driver on each engine revision. Each bit records a defender win
// for one seed, so a comparison can distinguish flips from unchanged outcomes.
function megaTimingBenchmark(seeds) {
  if (!Number.isSafeInteger(seeds) || seeds < 1) throw new RangeError('Expected a positive seed count')
  const halls = [
    [[6,['x','y']], [9,['mega']], [3,['mega']]],
    [[130,['mega']], [448,['mega','z']], [445,['mega','z']]],
    [[150,['x','y']], [359,['mega','z']], [302,['mega']]],
    [[94,['mega']], [475,['mega']], [310,['mega']]]
  ].map((members, i) => ({...neutral, id:'hall-'+(i+1), mode:'hall',
    party:members.map(([speciesId,megaStones]) => ({speciesId, megaStones, level:50, friendship:255, ivs:Array(6).fill(31)}))}))
  const rows = new Map()
  function play(i, label, ally, opponent) {
    const seed = seedFor('mega-timing/' + label + '/' + i)
    const row = rows.get(label) ?? {wins:0, deployed:0, unused:0, bits:Buffer.alloc(Math.ceil(seeds / 8))}
    const result = fight(ally, opponent, seed)
    row.deployed += Number(result.deployedSignature)
    row.unused += Number(result.unusedSignature)
    if (!result.won) {
      row.wins++
      row.bits[i >> 3] |= 1 << (i % 8)
    }
    rows.set(label, row)
  }
  for (let i = 0; i < seeds; i++) {
    for (const opponent of [...Array.from({length:5}, (_, w) => legends[w * 7 + i % 7]).flat(), finalLegend()]) {
      for (const {name,party} of legendTeams) play(i, opponent.id + '/' + name, party, opponent)
    }
    for (const hall of halls) {
      for (const {name,party} of legendTeams) play(i, hall.id + '/' + name, party, hall)
      play(i, hall.id + '/sample', sampleTeam(50, seedFor('mega-timing/hall-party/'+i)), hall)
    }
  }
  return {seeds, rows:Object.fromEntries(Array.from(rows, ([key,{bits,...counts}]) => [key,{...counts,bits:bits.toString('base64')}]))}
}

function compareMegaTiming(before, after) {
  const {seeds} = before, keys = Object.keys(before.rows)
  if (seeds < 2 || after.seeds !== seeds || keys.length !== Object.keys(after.rows).length || keys.some(k => !after.rows[k]))
    throw new Error('Expected identical fixtures and at least two paired seeds')
  const groups = new Map()
  for (const key of keys) {
    const old = Buffer.from(before.rows[key].bits,'base64'), next = Buffer.from(after.rows[key].bits,'base64')
    const id = key.split('/')[0]
    for (const label of [id, id.startsWith('hall-') ? 'hall' : 'legends', 'all']) {
      const row = groups.get(label) ?? {trials:0,before:0,after:0,gained:0,lost:0,changes:Array(seeds).fill(0)}
      row.trials += seeds
      row.before += before.rows[key].wins
      row.after += after.rows[key].wins
      for (let i = 0; i < seeds; i++) {
        const bit = 1 << (i % 8)
        const change = Number(!!(next[i >> 3] & bit)) - Number(!!(old[i >> 3] & bit))
        row.gained += Number(change > 0)
        row.lost += Number(change < 0)
        row.changes[i] += change
      }
      groups.set(label,row)
    }
  }
  return Object.fromEntries(Array.from(groups, ([key,{changes,...row}]) => {
    const delta = (row.after - row.before) / row.trials, fixtures = row.trials / seeds
    const variance = changes.reduce((sum,v) => sum + (v / fixtures - delta) ** 2, 0) / (seeds - 1)
    const half = 1.96 * Math.sqrt(variance / seeds)
    return [key,{...row, delta, lower95:delta-half, upper95:delta+half}]
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (['--mega','--mega-legends'].includes(process.argv[2])) {
    console.log(JSON.stringify(megaBenchmark(Number(process.argv[3] ?? 70),process.argv[2] === '--mega-legends'), null, 2))
  } else if (process.argv[2] === '--mega-timing') {
    console.log(JSON.stringify(megaTimingBenchmark(Number(process.argv[3] ?? 1000)), null, 2))
  } else if (process.argv[2] === '--compare-mega-timing') {
    const [before, after] = process.argv.slice(3).map(path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')))
    console.log(JSON.stringify(compareMegaTiming(before,after), null, 2))
  } else if (process.argv[2] === '--head-to-head') {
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
