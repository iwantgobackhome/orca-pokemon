import assert from 'node:assert/strict'
import test from 'node:test'
import { aiMove, aiTier } from '../src/engine/battle/ai.ts'
import { applyAction, startBattle, toBattleView } from '../src/engine/battle/combat.ts'
import { randomStream } from '../src/engine/battle/random.ts'
import { battleDex } from '../src/engine/battle/stats.ts'
import { roundRobin } from '../scripts/battle-ai-benchmark.mjs'

const mon = speciesId => ({speciesId, level:40, ivs:Array(6).fill(15)})
function match(ally, foes, mode = 'elite', difficulty = 'normal') {
  return startBattle({id:'test', seed:3, ally:ally.map(mon),
    opponent:{id:'test', mode, difficulty, name:'연습 상대', title:'연습', theme:'water', className:'트레이너',
      party:foes.map(mon), lines:{greeting:'시작', victory:'승리', defeat:'패배'}}}, battleDex)
}
const auto = {type:'auto'}
const choose = (b, side = 'foe') => aiMove(b, side, 0.5)

test('difficulty and mode map to one tier, and player auto always uses standard', () => {
  for (const [mode,difficulty,expected] of [
    ['trainer','easy','basic'], ['trainer','normal','standard'], ['trainer','hard','standard'],
    ['trainer',undefined,'standard'], ['gym',undefined,'standard'], ['elite',undefined,'expert'],
    ['champion',undefined,'expert'], ['legend',undefined,'master']
  ]) {
    assert.equal(aiTier({mode,difficulty},'foe'), expected)
    assert.equal(aiTier({mode,difficulty},'ally'), 'standard')
  }
})

test('easy picks a uniform own type on 20% of attacks, including attacks after the low-HP guard roll', () => {
  const b = match([35], [1,9], 'trainer', 'easy') // Grass is neutral, poison super effective.
  for (const low of [false,true]) {
    if (low) b.foe.members[0].hp = 1
    const counts = {guard:0, grass:0, poison:0}
    for (let i = 0; i < 10000; i++) {
      const move = aiMove(b, 'foe', (i + 0.5) / 10000)
      counts[move.moveType ?? move.type]++
    }
    // Half of the random picks happen to be the best move.
    assert.deepEqual(counts, low ? {guard:3000, grass:700, poison:6300} : {guard:0, grass:1000, poison:9000})
  }
})

test('replacement is free, reveals the slot, and follows the controller of the fainted side', () => {
  for (const [side,mode,action,expected,tiers] of [
    ['foe','gym','attack',2], ['foe','trainer','attack',1], ['foe','legend','auto',1],
    ['ally','legend','auto',2],
    ['ally','gym','auto',1,{ally:'master',foe:'standard'}], ['foe','legend','auto',2,{ally:'master',foe:'standard'}]
  ]) {
    const roster = [4,31,3], opponents = [3,6]
    const b = side === 'ally' ? match(roster,opponents,mode,'easy') : match(opponents,roster,mode,'easy')
    // Standard chooses Venusaur against the active Venusaur. Master also considers Charizard.
    b[side].seen = [0,1]
    b.turns = b.seq = 50
    b[side].members[0].hp = 1
    b[side].guardsLeft = 0
    const move = action === 'auto' ? auto : {type:'attack',moveType:b.ally.members[0].types[0]}
    const r = applyAction(b, move, battleDex, undefined, tiers)
    assert.deepEqual(r.events.slice(-2).map(e => e.kind), ['faint','switch'])
    assert.equal(r.state[side].active, expected)
    assert.equal(r.state[side].members[expected].hp, b[side].members[expected].hp)
    assert.deepEqual(r.state[side === 'ally' ? 'foe' : 'ally'].seen, [0,expected])
  }
})

test('manual solo KOs wait for a choice in every mode; enabling auto picks the standard AI reserve', () => {
  for (const mode of ['trainer','gym','elite','champion','legend','anonymous']) {
    const b = match([4,31,3],[3,6],mode)
    b.turns = b.seq = 50
    b.ally.members[0].hp = 1
    b.ally.guardsLeft = 0
    b.ally.members[1].shiny = true
    const attack = {type:'attack',moveType:'fire'}
    const {state:pending, events} = applyAction(b,attack)
    assert.deepEqual(events.slice(-1).map(e => [e.kind,e.side]), [['faint','ally']], mode)
    assert.equal(pending.ally.active, 0)
    const choices = toBattleView(pending,battleDex).replacementChoices
    assert.deepEqual(choices.map(p => p.slot),[1,2])
    for (const {slot,...preview} of choices) {
      const entry = applyAction(pending,{type:'replace',slot})
      assert.deepEqual(preview,entry.events[0].incoming)
      assert.equal(toBattleView(entry.state,battleDex).replacementChoices,undefined)
    }
    const toggled = applyAction(pending,{type:'setAuto',enabled:true})
    assert.deepEqual(toggled.events.map(e => [e.kind,e.side]), [['switch','ally']])
    assert.deepEqual([toggled.state.auto,toggled.state.ally.active,toggled.state.turns,toggled.state.rng,toggled.state.seq],
      [true,2,pending.turns,pending.rng,pending.seq+1])
    assert.equal(pending.auto,false)
    const enabled = applyAction({...b,auto:true},attack)
    assert.equal(enabled.state.ally.active,2)
    assert.deepEqual(enabled.events,[...events,...toggled.events])
  }
})

test('standard rescues a losing matchup; expert can improve an even exchange and rejects a lethal entry hit', () => {
  const b = match([9],[9,3],'gym')
  assert.equal(choose(b).type, 'attack')
  b.opponent.mode = 'elite'
  assert.deepEqual(choose(b), {type:'switch',slot:1})
  b.foe.members[1].hp = 1
  assert.equal(choose(b).type, 'attack')
  assert.equal(choose(match([9],[9,9])).type, 'attack')
  for (const mode of ['gym','elite']) assert.deepEqual(choose(match([9],[4,6,3],mode)), {type:'switch',slot:2})
})

test('standard ranks actual rounded damage, including a tie between two different resistances', () => {
  const b = startBattle({id:'rounding', seed:3, ally:[{...mon(169),level:100}],
    opponent:{...match([169],[1]).opponent, mode:'trainer', difficulty:'normal', party:[{...mon(1),level:1}]}},battleDex)
  b.foe.guardsLeft = 0
  // Against poison/flying, grass is doubly resisted and poison singly resisted.
  // Both estimates round to 1 HP, so standard keeps the first attack (grass).
  assert.deepEqual(choose(b),{type:'attack',moveType:'grass'})
  b.opponent.difficulty = 'easy'
  assert.deepEqual(choose(b),{type:'attack',moveType:'poison'})
})

test('the next turn blocks all switches, the second blocks returning, and UI revisions do not count as turns', () => {
  const b = match([9,46],[6,3])
  const r = applyAction(b,{type:'switch',slot:1})
  assert.deepEqual(r.events.map(e => e.kind), ['switch','switch'])
  assert.deepEqual(r.state.foe.switchedOutOn, [1,0])
  assert.deepEqual(r.state.ally.seen, [0,1])
  assert.deepEqual(r.state.foe.seen, [0,1])
  const switched = applyAction(r.state,{type:'setAuto',enabled:true}).state
  assert.equal(switched.seq,2)
  assert.equal(switched.turns,1)
  for (const turns of [1,2]) assert.equal(choose({...switched,turns}).type,'attack')
  assert.deepEqual(choose({...switched,turns:3}),{type:'switch',slot:0})
  const freshBench = match([9],[4,6,3])
  freshBench.turns = 8
  freshBench.foe.switchedOutOn = [0,8,0]
  assert.notEqual(choose(freshBench).type, 'switch') // Slot 2 was never sent out.
})

test('after 30 turns only an imminent KO permits a switch; after 50 even a rescue is disabled', () => {
  const b = match([9],[9,3])
  b.turns = 29
  assert.equal(choose(b).type,'switch')
  b.turns = 30
  assert.equal(choose(b).type,'attack')
  b.foe.members[0].hp = 1
  for (const turns of [30,49]) assert.deepEqual(choose({...b,turns}), {type:'switch',slot:1})
  assert.notEqual(choose({...b,turns:50}).type,'switch')
  b.foe.members[1].hp = 1
  assert.notEqual(choose(b).type,'switch')
})

test('master accounts for a revealed counter, cannot inspect a hidden reserve or use private opponent stats', () => {
  const b = match([9,6],[4,3,130],'legend')
  const alternative = match([9,200],[4,3,130],'legend')
  assert.deepEqual(choose(b), {type:'switch',slot:1})
  for (const roll of [0,0.1,0.5,0.99]) assert.deepEqual(aiMove(b,'foe',roll), aiMove(alternative,'foe',roll))
  b.foe.seen.push(1)
  assert.deepEqual(choose(b), {type:'switch',slot:2})
  for (const member of b.ally.members) {
    for (const field of ['ivs','stats','category','friendship']) Object.defineProperty(member,field,{
      get() { throw new Error('Read hidden ' + field) }
    })
  }
  assert.deepEqual(choose(b), {type:'switch',slot:2})
  b.foe.seen = [0]
  Object.defineProperty(b.ally.members, 1, {get() { throw new Error('Read unseen slot') }})
  assert.deepEqual(choose(b), {type:'switch',slot:1})
})

test('master prices a revealed response for staying too, and can still take a strong immediate matchup', () => {
  // Venusaur can stay in the mirror. A revealed Charizard makes leaving for Alakazam worthwhile.
  const mirror = match([3,6],[3,65],'legend')
  assert.equal(choose(mirror).type, 'attack')
  mirror.foe.seen.push(1)
  assert.deepEqual(choose(mirror), {type:'switch',slot:1})
  // With only Blastoise as the alternative, Charizard on the bench does not outweigh
  // Venusaur's advantage against the active Blastoise. The old worst-case rule passed it up.
  const water = match([9,6],[4,3,9],'legend')
  water.foe.seen.push(1)
  assert.deepEqual(choose(water), {type:'switch',slot:1})
})

test('higher tiers win a majority on a fixed mirrored sample of the benchmark fixtures', () => {
  const results = roundRobin(12, 'tier-regression')
  for (const [pair, {all}] of Object.entries(results)) {
    assert.equal(all.battles, 1080)
    assert.ok(all.rate > 0.5, pair + ' won ' + all.wins + '/' + all.battles)
  }
})

test('player auto chooses against the active foe and immediately spends a neutral charge', () => {
  const b = match([4,3,9],[9,6],'legend')
  b.ally.seen.push(1)
  assert.deepEqual(choose(b,'ally'), {type:'switch',slot:1})
  const neutral = match([113],[113],'legend')
  neutral.ally.gauge = neutral.foe.gauge = 100
  assert.equal(choose(neutral,'ally').type, 'ultimate')
  assert.equal(choose(neutral).type, 'attack')
})

test('guard beats lethal speed; expert can guard into a useful ultimate and hold a neutral charge for only two turns', () => {
  const lethal = match([6],[1],'gym')
  lethal.foe.members[0].hp = 1
  const defended = applyAction(lethal,{type:'attack',moveType:'fire'})
  assert.deepEqual(defended.events.map(e=>[e.side,e.kind]), [['foe','guard'],['ally','attack']])
  assert.equal(defended.events[1].damage,0)
  const charging = match([4],[7])
  charging.foe.gauge = 85
  assert.equal(choose(charging).type,'guard')
  const ready = applyAction(charging,{type:'attack',moveType:'fire'}).state
  assert.equal(ready.foe.gauge,100)
  assert.equal(choose(ready).type,'ultimate')
  let held = match([113],[113])
  held.foe.gauge = 100
  for (let used = 1; used <= 2; used++) {
    assert.equal(choose(held).type,'attack')
    held = applyAction(held,{type:'guard'}).state
    assert.equal(held.foe.heldTurns,used)
  }
  assert.equal(choose(held).type,'ultimate')
  const fired = applyAction(held,{type:'attack',moveType:'normal'}).state
  assert.equal(fired.foe.gauge,5)
  assert.equal(fired.foe.heldTurns,undefined)
  const immune = match([200],[52])
  immune.foe.gauge = 100
  assert.equal(choose(immune).type,'ultimate')
  const ko = match([113],[113])
  ko.ally.members[0].hp = 1
  ko.foe.gauge = 100
  assert.equal(choose(ko).type,'ultimate')
})

test('all tiers can guard to catch up in the damage race without spending a forecast roll', () => {
  const b = match([52],[52])
  // Isolate the 31-damage guard threshold from Meowth's passive move boost.
  for (const team of [b.ally,b.foe]) team.members[0].ability = 'pickup'
  // Both Meowth deal an estimated 31. At 44 HP a guard restores 22 and buys a third hit.
  b.foe.members[0].hp = 44
  b.ally.members[0].hp = 63
  const original = structuredClone(b)
  for (const tier of ['basic','standard','expert','master']) {
    assert.deepEqual(aiMove(b,'foe',0.29,battleDex,tier), {type:'guard'})
    assert.deepEqual(b,original)
    const even = structuredClone(b)
    even.ally.members[0].hp = 62 // Already within two hits.
    assert.equal(aiMove(even,'foe',0.29,battleDex,tier).type,'attack')
    const short = structuredClone(b)
    short.foe.members[0].hp = 35 // Healing to 57 still leaves a two-hit KO.
    assert.equal(aiMove(short,'foe',0.29,battleDex,tier).type,'attack')
  }
  assert.equal(aiMove(b,'foe',0.30,battleDex,'basic').type,'attack')
})

test('expert spends a charged ultimate for a second-type weakness and for a resonance-only KO', () => {
  const weak = match([35],[1])
  weak.foe.gauge = 100
  const move = choose(weak)
  assert.deepEqual(move,{type:'ultimate'})
  const hit = applyAction(weak,{type:'attack',moveType:'fairy'}).events.find(e=>e.kind==='ultimate')
  assert.deepEqual([hit.moveType,hit.effectiveness],['poison',1.6])
  const neutral = match([52],[52])
  neutral.ally.gauge = 100
  neutral.foe.members[0].hp = 56 // A neutral ultimate forecasts 54 HP, or 65 with resonance.
  const expert = () => aiMove(neutral,'ally',.5,battleDex,'expert')
  assert.equal(expert().type,'attack')
  neutral.toolType='normal'
  assert.equal(expert().type,'ultimate')
})

test('AI discounts guard healing against a publicly charged ultimate without inspecting the opposing gauge', () => {
  const b = match([52],[52])
  for (const team of [b.ally,b.foe]) team.members[0].ability = 'pickup'
  b.foe.members[0].hp=44
  b.ally.members[0].hp=63
  Object.defineProperty(b.ally,'gauge',{get(){throw Error('private opposing gauge')}})
  for (const tier of ['basic','standard','expert','master']) {
    const decide = () => aiMove(b,'foe',.29,battleDex,tier).type
    b.ally.publicCharge=95
    assert.equal(decide(),'guard')
    b.ally.publicCharge=100
    assert.equal(decide(),'attack')
  }
})

test('auto vs each tier terminates and serialized replays reproduce every event and saved cursor', t => {
  const pool = [3,6,9,25,26,31,46,52,65,68,76,94,113,130,143,149,200,212,282,493]
  for (const [mode,difficulty] of [['trainer','easy'],['gym'],['elite'],['legend']]) {
    let longest = 0
    for (let seed = 0; seed < 256; seed++) {
      const roll = randomStream(seed).next
      const party = () => Array.from({length:3}, () => pool[Math.floor(roll() * pool.length)])
      let b = match(party(),party(),mode,difficulty)
      b.rng = seed
      // At seed 134, Chansey faces two Misdreavus and needs multiple charged ultimates.
      const turnLimit = seed === 134 ? 185 : 120
      while (b.phase === 'intro' || b.phase === 'turn') {
        const restored = seed < 8 ? JSON.parse(JSON.stringify(b)) : null
        const result = applyAction(b,auto)
        if (restored) {
          aiMove(restored,'foe',0.4)
          aiMove(restored,'ally',0.7)
          assert.deepEqual(applyAction(restored,auto),result)
        }
        b = result.state
        assert.ok(b.turns < turnLimit, mode + ' seed ' + seed)
      }
      longest = Math.max(longest,b.turns)
    }
    t.diagnostic(mode + ' longest of 256 battles: ' + longest)
  }
})
