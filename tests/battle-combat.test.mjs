import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { randomStream } from '../src/engine/battle/random.ts'
import { aiMove, applyAction, applyTurn, criticalChance, damageFor, dominantToolType, endureChance,
  startBattle, toBattleView, typeEffectiveness } from '../src/engine/battle/index.ts'

const mon = (speciesId, level = 30, friendship = 0) => ({ speciesId, level, friendship, ivs: Array(6).fill(15) })
function match(ally = [mon(52)], party = [mon(52)], options = {}) {
  const opponent = { id: 'test', mode: 'trainer', title: '연습 경기', name: '물오리', className: '인턴', theme: 'normal',
    lines: { greeting: '준비됐어요!', victory: '해냈어요!', defeat: '멋진 경기였어요!' }, party }
  return startBattle({ id: 'battle-1', opponent, ally, seed: 3, ...options }, dex)
}
const attack = { type: 'attack', moveType: 'normal' }

test('18 offensive rows, including double resistances and immunities on either defending type', () => {
  const sample = { normal: ['ghost', 0], fire: ['ice', 1.6], water: ['fire', 1.6], grass: ['ground', 1.6],
    fighting: ['normal', 1.6], rock: ['flying', 1.6], psychic: ['dark', 0], ghost: ['psychic', 1.6],
    dragon: ['fairy', 0], fairy: ['poison', 0.625], electric: ['ground', 0], ice: ['ice', 0.625],
    poison: ['steel', 0], bug: ['dark', 1.6], ground: ['flying', 0], steel: ['ice', 1.6],
    dark: ['steel', 1], flying: ['rock', 0.625] }
  assert.equal(Object.keys(sample).length, 18)
  for (const [type, [target, value]] of Object.entries(sample)) assert.equal(typeEffectiveness(type, [target]), value)
  assert.equal(typeEffectiveness('fire', ['grass','steel']), 2.56)
  assert.equal(typeEffectiveness('fire', ['fire','water']), 0.390625)
  assert.equal(typeEffectiveness('electric', ['ground','flying']), 0)
  assert.equal(typeEffectiveness('poison', ['ground','steel']), 0)
  assert.equal(typeEffectiveness('electric', ['ground','flying'], true), 1.6)
  assert.equal(typeEffectiveness('poison', ['ground','steel'], true), 0.625)
  assert.equal(typeEffectiveness('fire', ['grass','water']), 1)
})

test('damage floors, STAB, variance, critical, guard, ultimate and friendship endpoints', () => {
  // Lv. 32, A=67, D=81, Power=50: floor(14*50*67/81)=579, floor(579/50)+2=13.
  assert.equal(damageFor(32, 67, 81, 1, 1), 19)
  assert.equal(damageFor(32, 67, 81, 1.6, .85, true, false, true), 67)
  assert.equal(damageFor(1, 1, 100, .390625, .85), 1)
  assert.equal(damageFor(32, 67, 81, 0, 1, true), 0)
  assert.equal(damageFor(32, 67, 81, 1.6, .85, true, true, true), 33)
  assert.equal(damageFor(32, 67, 81, 1, 1, false, false, true, 1.5, 1.5, true), 39)
  assert.equal(damageFor(1, 1, 100, .390625, .85, false, true, true), 1)
  assert.equal(damageFor(32, 67, 81, 0, 1, true, true, true), 0)
  assert.equal(criticalChance(0), 0.1)
  assert.equal(criticalChance(255), 0.2)
  assert.equal(endureChance(70), 0)
  assert.equal(endureChance(255), 0.2)
})

test('BattleView has the exact display contract, and seeded actions neither mutate nor depend on external RNG', () => {
  const b = match([{ ...mon(52), shiny: true }, mon(4)], [mon(7)])
  const snapshot = structuredClone(b)
  const view = toBattleView(b, dex)
  assert.deepEqual(Object.keys(view).sort(), ['id','mode','title','opponentName','opponentClass','ally','foe','allyRemaining',
    'foeRemaining','gauge','guardsLeft','foeGuardsLeft','lastLine','phase','auto','seq','moveHints','ultimateHint'].sort())
  assert.deepEqual(view.moveHints, {normal:1})
  assert.deepEqual(view.ally, { speciesId: 52, name: '나옹', level: 30, hp: 68, maxHp: 68, types: ['normal'], shiny: true, ability:'technician', abilityName:'테크니션' })
  assert.equal(view.allyRemaining, 2)
  assert.ok(!Object.hasOwn(view.foe, 'shiny'))
  view.ally.types.pop()
  const first = applyAction(b, attack)
  assert.deepEqual(b, snapshot)
  assert.deepEqual(first, applyAction(snapshot, attack))
  assert.notEqual(b.rng, first.state.rng)
  assert.equal(first.state.seq, 1)
  const toggled = applyAction(b, { type: 'setAuto', enabled: true }).state
  assert.deepEqual([toggled.seq, toggled.auto, toggled.rng, toggled.ally.gauge], [1, true, b.rng, 0])
  for (const move of [{ type: 'switch', slot: 3 }, { type: 'switch', slot: 0 }, { type: 'attack', moveType: 'fire' }, { type: 'ultimate' }]) {
    assert.equal(applyAction(b, move).state, b)
  }
})

test('physical and special moves use their respective offensive and defensive stats', () => {
  for (const [id, moveType, offense, defense] of [[68,'fighting',1,2], [65,'psychic',3,4]]) {
    const b = match([mon(id,50)], [mon(113,50)], {seed:73})
    b.foe.guardsLeft = 0 // Measure the unguarded hit.
    const actor = b.ally.members[0], target = b.foe.members[0]
    const rng = randomStream(73).next
    rng() // Foe AI decision. The attacker is faster in both cases.
    const critical = rng() < .1, variance = (85 + Math.floor(rng() * 16)) / 100
    const hit = applyAction(b,{type:'attack',moveType}).events[0]
    assert.equal(hit.side,'ally')
    assert.equal(hit.critical,critical)
    assert.equal(hit.damage,Math.min(target.hp,damageFor(50,actor.stats[offense],target.stats[defense],hit.effectiveness,variance,critical)))
    assert.equal(hit.effectiveness,moveType === 'fighting' ? 1.6 : 1)
  }
})

test('a lower-level fast species moves first on every seed and ties can go either way', () => {
  const fast = match([mon(52,20)],[mon(79,35)]), tied = match()
  const first = new Set()
  for (let rng=0; rng<128; rng++) {
    assert.equal(applyAction({...fast,rng},attack).events[0].side,'ally')
    first.add(applyAction({...tied,rng},attack).events[0].side)
  }
  assert.deepEqual(first,new Set(['ally','foe']))
})

test('each side has two shared guards across switches, including legacy battles and AI choices', () => {
  let b = match([mon(52, 60), mon(52, 60)], [mon(52, 10)])
  delete b.ally.guardsLeft
  delete b.foe.guardsLeft
  assert.equal(toBattleView(b, dex).guardsLeft, 2)
  b = applyAction(b, {type:'guard'}).state
  assert.equal(b.ally.guardsLeft, 1)
  b = applyAction(b, {type:'switch', slot:1}).state
  b = applyAction(b, {type:'guard'}).state
  assert.equal(toBattleView(b, dex).guardsLeft, 0)
  assert.strictEqual(applyAction(b, {type:'guard'}).state, b)
  for (const side of ['foe','ally']) {
    const weak = [mon(52,10)], strong = [mon(52,60)]
    const duel = side === 'ally' ? match(weak,strong) : match(strong,weak)
    duel[side].members[0].hp = 1
    duel[side].guardsLeft = 1
    assert.equal(aiMove(duel, side, 0).type, 'guard')
    duel[side].guardsLeft = 0
    assert.equal(aiMove(duel, side, 0).type, 'attack')
  }
})

test('switch and guard beat speed, guard blocks fully, knockouts and automatic replacement', () => {
  const b = match([mon(52, 20), mon(52, 31)], [mon(52, 30)], { seed: 5 })
  const open = applyAction(b, attack), guard = applyAction(b, { type: 'guard' })
  assert.equal(open.events[0].side, 'foe')
  // The slower ally guards before the faster foe's hit, which is fully blocked.
  assert.deepEqual(guard.events.map(e => [e.kind, e.side]), [['guard', 'ally'], ['attack', 'foe']])
  assert.equal(guard.events[1].damage, 0)
  assert.equal(guard.state.ally.members[0].hp, b.ally.members[0].hp)
  assert.equal(guard.state.ally.gauge, 15)
  assert.equal(guard.state.foe.gauge, 5)
  // A slower switch still goes first, so the incoming battler takes the hit.
  const slow = applyAction(b, { type: 'switch', slot: 1 })
  assert.equal(slow.events[0].kind, 'switch')
  assert.equal(slow.state.ally.active, 1)
  assert.equal(slow.state.ally.members[0].hp, b.ally.members[0].hp)
  assert.ok(slow.state.ally.members[1].hp < b.ally.members[1].hp)
  const back = applyAction({ ...slow.state, rng: 0 }, { type: 'switch', slot: 0 })
  assert.equal(back.events[0].kind, 'switch')
  assert.equal(back.state.ally.members[1].hp, slow.state.ally.members[1].hp)
  assert.ok(back.state.ally.members[0].hp < slow.state.ally.members[0].hp)
  b.ally.members[0].hp = 1
  const ko = applyAction(b, attack)
  assert.deepEqual(ko.events.map(e => e.kind), ['attack', 'faint', 'switch'])
  assert.equal(ko.state.ally.active, 1)
  assert.equal(toBattleView(ko.state, dex).allyRemaining, 1)
})

test('critical hits, one endurance per side, and AI guard probability at low HP', () => {
  const b = match([mon(52, 30, 255)], [mon(52, 40)])
  b.ally.members[0].hp = 1
  const notLow = match()
  notLow.opponent.difficulty = 'easy'
  notLow.foe.members[0].hp = 1
  assert.equal(aiMove(notLow, 'foe', 0.29).type, 'guard')
  assert.equal(aiMove(notLow, 'foe', 0.30).type, 'attack')
  notLow.foe.members[0].hp = notLow.foe.members[0].maxHp
  assert.equal(aiMove(notLow, 'foe', 0).type, 'attack')
  let critical = 0, endured = 0
  for (let rng = 0; rng < 2000; rng++) {
    const guarded = applyAction({ ...b, rng }, { type: 'guard' })
    assert.equal(guarded.state.ally.members[0].hp, 1 + Math.floor(b.ally.members[0].maxHp / 4))
    assert.ok(!guarded.events.some(e => e.kind === 'endure' || e.kind === 'faint'))
    const result = applyAction({ ...b, rng }, attack)
    if (result.events.find(e => e.side === 'foe' && e.kind === 'attack').critical) critical++
    if (!result.events.some(e => e.kind === 'endure')) continue
    endured++
    assert.equal(result.state.ally.members[0].hp, 1)
    assert.equal(applyAction(result.state, attack).state.phase, 'lost')
  }
  assert.ok(critical > 160 && critical < 240, String(critical))
  assert.ok(endured > 340 && endured < 460, String(endured))
})

test('AI uses best own type, charged ultimate takes priority, and tool mapping follows encounter weights', () => {
  assert.equal(dominantToolType(['other']), 'normal')
  const baseline = { shell: .75, read: 0, web: .25, write: 0, agent: 0, other: 0 }
  assert.equal(dominantToolType(['shell', 'shell', 'shell', 'web'], baseline), null)
  assert.equal(dominantToolType(['shell', 'shell', 'shell', 'read'], baseline), 'grass')
  assert.equal(dominantToolType(['read', 'shell']), 'grass')
  assert.equal(dominantToolType(['shell', 'read', 'read', 'other']), 'grass')
  const b = match([mon(6)], [mon(1)], { gauge: 100, recentTools: ['web', 'web', 'read'] })
  b.ally.members[0].hp = 1
  assert.equal(aiMove(b, 'ally', 0).type, 'ultimate')
  b.ally.members[0].hp = b.ally.members[0].maxHp
  const result = applyAction(b, { type: 'ultimate' })
  assert.equal(result.events.find(e => e.kind === 'ultimate').moveType, 'fire')
  assert.equal(result.state.ally.gauge, 5)
  b.toolType = null
  assert.equal(applyAction(b, { type: 'ultimate' }).events.find(e => e.kind === 'ultimate').moveType, 'fire')
  b.ally.gauge = 0
  b.foe.gauge = 100
  assert.equal(applyAction(b, { type: 'guard' }).events.find(e => e.kind === 'ultimate').side, 'foe')
  assert.equal(aiMove(match([mon(1)], [mon(35)]), 'ally', 1).moveType, 'poison')
})

test('ultimates compare own types with resonance, keep type order on ties and retarget after switches', () => {
  const b = match([mon(1)], [mon(35),mon(7)], {gauge:100,recentTools:['read']})
  const hint = state => toBattleView(state,dex).ultimateHint
  assert.deepEqual(hint(b),{moveType:'poison',effectiveness:1.6,resonant:false})
  const switched = applyTurn(b,{ally:{type:'ultimate'},foe:{type:'switch',slot:1}})
  assert.equal(switched.events.find(e=>e.kind==='ultimate').moveType,'grass')
  const tie = match([mon(1)], [mon(52)], {gauge:100})
  assert.deepEqual(hint(tie),{moveType:'grass',effectiveness:1,resonant:false})
  tie.toolType = 'poison'
  assert.deepEqual(hint(tie),{moveType:'poison',effectiveness:1,resonant:true})
  // Judgment still prefers normal on a tied matchup, even if another pool entry could resonate.
  const judgment = match([mon(493),mon(4)], [mon(52)], {gauge:100,recentTools:['shell']})
  assert.deepEqual(hint(judgment),{moveType:'normal',effectiveness:1,resonant:false})
})

test('resonance multiplies ally ultimate power before rounding, and guard halves the resulting hit', () => {
  const b = match([mon(4)], [mon(113)], {seed:73,gauge:100,recentTools:['shell']})
  const actor = b.ally.members[0], target = b.foe.members[0]
  const roll = randomStream(73).next, crit = roll()<.1, variance = (85+Math.floor(roll()*16))/100
  const base = damageFor(30,actor.stats[3],target.stats[4],1,variance,crit,false,true)
  const boosted = damageFor(30,actor.stats[3],target.stats[4],1,variance,crit,false,true,1.5,1.5,true)
  assert.ok(boosted>base)
  function shot(state,foe) { return applyTurn(state,{ally:{type:'ultimate'},foe}).events.find(e=>e.kind==='ultimate') }
  assert.equal(shot({...b,toolType:null},attack).damage,base)
  assert.equal(shot(b,attack).damage,boosted)
  const guarded=shot(b,{type:'guard'})
  assert.equal(guarded.damage,Math.floor(boosted/2))
  assert.match(guarded.line,new RegExp('방어를 뚫었다! HP −'+guarded.damage+'$'))
  const reverse = match([mon(113)], [mon(4)], {seed:73,recentTools:['shell']})
  reverse.foe.gauge=100
  const foe = applyTurn(reverse,{ally:attack,foe:{type:'ultimate'}})
  assert.equal(foe.events.find(e=>e.kind==='ultimate').damage,base)
})

test('mutual immunity at 1 HP never consumes endure and both gauges charge until an ultimate can hit', () => {
  let b = match([mon(52,30,255)], [mon(200,30,255)])
  for (const team of [b.ally,b.foe]) {
    team.members[0].hp = 1
    team.guardsLeft = 0
  }
  assert.equal(toBattleView(b,dex).moveHints.normal,0)
  for (let turn=1; turn<=20; turn++) {
    const {state,events} = applyAction(b,{type:'auto'})
    assert.equal(events.length,2)
    for (const hit of events) {
      assert.deepEqual([hit.kind,hit.damage,hit.effectiveness,hit.critical],['attack',0,0,false])
      assert.match(hit.line,/효과가 없어요/)
    }
    for (const team of [state.ally,state.foe]) assert.deepEqual([team.gauge,team.publicCharge,team.endured,team.members[0].hp],[5*turn,5*turn,false,1])
    b = state
  }
  const charged = applyAction(b,{type:'auto'})
  assert.equal(charged.events[0].kind,'ultimate')
  assert.equal(charged.events[0].effectiveness,1)
  assert.equal(charged.state[charged.events[0].side].publicCharge,5)
  b = charged.state
  while (b.phase==='turn' && b.seq<65) b = applyAction(b,{type:'auto'}).state
  assert.ok(['won','lost'].includes(b.phase))
  assert.equal(aiMove(match([mon(203)],[mon(200)]),'ally',1).moveType,'psychic')
})

test('Arceus pools follow teammate order, deduplicate both sides and survive a teammate fainting', () => {
  const b = match([mon(6),mon(493),mon(130)], [mon(493),mon(94),mon(6)])
  const allyPool = ['normal','fire','flying','water'], foePool = ['normal','ghost','poison','fire','flying']
  assert.deepEqual(b.ally.members[1].typePool,allyPool)
  assert.deepEqual(b.foe.members[0].typePool,foePool)
  assert.equal(b.foe.members[0].activeType,'normal')
  assert.deepEqual(match([mon(493)]).ally.members[0].typePool,['normal'])
  b.ally.members[0].hp = 1
  const {state:pending,events} = applyAction(b,{type:'attack',moveType:'fire'})
  assert.ok(events.some(e=>e.kind==='faint' && e.side==='ally'))
  assert.deepEqual(toBattleView(pending,dex).replacementChoices[0].typePool,allyPool)
  const {state,events:[{incoming}]} = applyAction(pending,{type:'replace',slot:1})
  assert.deepEqual(incoming.typePool,allyPool)
  assert.equal(incoming.activeType,'normal')
  const view = toBattleView(state,dex)
  assert.deepEqual(view.ally.typePool,allyPool)
  assert.deepEqual(view.foe.typePool,foePool)
  view.ally.typePool.pop()
  assert.deepEqual(state.ally.members[1].typePool,allyPool)
})

test('manual and AI Judgment use the best pool type and only emit shifts on a change', () => {
  const b = match([mon(493),mon(6),mon(92)], [mon(465,50)])
  b.turns = b.seq = 50 // Isolate Judgment from voluntary switching.
  assert.deepEqual(toBattleView(b,dex).ally.bestAttack,{moveType:'fire',effectiveness:1.6})
  assert.equal(aiMove(b,'ally',1).moveType,'fire')
  assert.equal(applyAction(b,{type:'attack',moveType:'water'}).state,b)
  const {state,events} = applyAction(b,{type:'attack',moveType:'ghost'})
  assert.deepEqual(events.filter(e=>e.kind==='shift'),[
    {kind:'shift',side:'ally',type:'fire',line:'아르세우스, 불꽃 타입으로 변했어요!'}])
  assert.deepEqual(events.slice(0,2).map(e=>[e.kind,e.side]),[['shift','ally'],['attack','ally']])
  assert.equal(events[1].moveType,'fire')
  assert.equal(state.ally.members[0].activeType,'fire')
  assert.deepEqual(toBattleView(state,dex).ally.types,['fire'])
  assert.ok(!applyAction(state,attack).events.some(e=>e.kind==='shift'))
})

test('both Arceus choose attacks against the best reactive response, with normal first on ties', () => {
  const b = match([mon(493,40),mon(68),mon(4)], [mon(493),mon(200),mon(7)])
  const view = toBattleView(b,dex)
  assert.deepEqual(view.moveHints,{normal:0,fighting:0,fire:.625})
  assert.deepEqual(view.ally.bestAttack,{moveType:'fire',effectiveness:.625})
  assert.deepEqual(view.foe.bestAttack,{moveType:'normal',effectiveness:1})
  assert.equal(aiMove(b,'foe',1).moveType,'normal')
  const legacy = structuredClone(b)
  for (const team of [legacy.ally,legacy.foe]) {
    delete team.members[0].typePool
    delete team.members[0].activeType
  }
  assert.deepEqual(toBattleView(legacy,dex),view)
  assert.equal(aiMove(legacy,'ally',1).moveType,'fire')
  assert.deepEqual(applyAction(legacy,{type:'attack',moveType:'fighting'}),applyAction(b,attack))
  assert.ok(!Object.hasOwn(legacy.ally.members[0],'typePool'))
  const {events} = applyAction(b,attack)
  assert.deepEqual(events.map(e=>[e.kind,e.side,e.type ?? e.moveType]),[
    ['shift','ally','fire'],['shift','foe','water'],['attack','ally','fire'],
    ['shift','foe','normal'],['shift','ally','normal'],['attack','foe','normal']])
  assert.deepEqual(events.filter(e=>e.kind==='attack').map(e=>e.effectiveness),[.625,1])
})

test('defending Arceus picks a single immune type on either side, and reconsiders it for ultimates', () => {
  for (const side of ['ally','foe']) {
    const arceus = [mon(493),mon(200),mon(185)], opponent = [mon(143,45)]
    const b = side==='ally' ? match(arceus,opponent) : match(opponent,arceus)
    const attacker = side==='ally' ? 'foe' : 'ally'
    const normalHit = applyAction(b,attack)
    const hit = normalHit.events.find(e=>e.kind==='attack' && e.side===attacker)
    assert.deepEqual([hit.effectiveness,hit.damage],[0,0])
    assert.deepEqual(normalHit.events[normalHit.events.indexOf(hit)-1],
      {kind:'shift',side,type:'ghost',line:'아르세우스, 고스트 타입으로 변했어요!'})
    assert.equal(normalHit.state[side].members[0].hp,b[side].members[0].hp)
    const next = normalHit.state
    next[attacker].gauge = 100
    const {events} = applyAction(next,attacker==='ally' ? {type:'ultimate'} : attack)
    const ultimate = events.find(e=>e.kind==='ultimate')
    assert.equal(ultimate.effectiveness,.625)
    assert.ok(ultimate.damage>0)
    assert.equal(events[events.indexOf(ultimate)-1].type,'rock')
  }
})

test('Arceus ultimates select for immunity-neutralized matchups even with a tool type available', () => {
  const b = match([mon(493),mon(68)], [mon(442)], {gauge:100,recentTools:['web']})
  assert.deepEqual(toBattleView(b,dex).ally.bestAttack,{moveType:'normal',effectiveness:0})
  const hit = applyAction(b,{type:'ultimate'}).events.find(e=>e.kind==='ultimate')
  assert.deepEqual([hit.moveType,hit.effectiveness],['fighting',1.6])
  assert.ok(hit.damage>0)
})

test('trainer Arceus chooses again after a priority switch changes its target', () => {
  const b = match([mon(7),mon(46)], [mon(493),mon(4)])
  assert.equal(aiMove(b,'foe',1).moveType,'normal')
  const {events} = applyAction(b,{type:'switch',slot:1})
  assert.deepEqual(events.slice(0,3).map(e=>e.kind),['switch','shift','attack'])
  assert.deepEqual([events[2].side,events[2].moveType,events[2].effectiveness],['foe','fire',2.56])
})

test('AI balance over 4,096 common seeds per matchup', async t => {
  const count = 4096
  const scenarios = [
    { label: 'neutral 1v1', size: 1, ally: mon(52), foe: mon(52), min: 45, max: 55 },
    { label: 'neutral 3v3', ally: mon(52), foe: mon(52), min: 45, max: 55 },
    // Three identical counters resist every reply, and higher-level clones
    // win every speed check. Mixed-roster targets are tested separately.
    { label: 'type advantage 3v3', ally: mon(7), foe: mon(4), min: 70, max: 100 },
    { label: 'level +5 neutral 3v3', ally: mon(52, 35), foe: mon(52), min: 75, max: 100 },
    { label: 'level +10 neutral 3v3', ally: mon(52, 40), foe: mon(52), min: 90, max: 100 },
    // Both starters gain pinch boosts. The faster Charmander can finish before Torrent fires.
    { label: 'level -5 with type advantage 3v3', ally: mon(7), foe: mon(4, 35), min: 83, max: 100 },
    { label: 'level +20 neutral 3v3', ally: mon(52, 50), foe: mon(52), min: 95, max: 100 },
    // Technician boosts normal moves only. Also retain the original gauge control with Pickup.
    { label: 'initial gauge 100 neutral 3v3', ally: mon(52), foe: mon(52), gauge: 100, min: 49, max: 60 },
    { label: 'gauge 100 without Technician', ally:mon(52), foe:mon(52), gauge:100, ability:'pickup', min:55, max:70 },
  ]
  for (const { label, size = 3, ally, foe, gauge = 0, ability, min, max } of scenarios) {
    await t.test(label, t => {
      const base = match(Array(size).fill(ally), Array(size).fill(foe), { gauge })
      if (ability) for (const team of [base.ally,base.foe]) for (const member of team.members) member.ability=ability
      let wins = 0, turns = 0
      for (let rng = 0; rng < count; rng++) {
        let b = { ...base, rng }
        while (b.phase === 'intro' || b.phase === 'turn') {
          b = applyAction(b, { type: 'auto' }).state
          assert.ok(b.seq < 100)
        }
        turns += b.seq
        wins += Number(b.phase === 'won')
      }
      const winRate = 100 * wins / count, meanTurns = turns / count
      t.diagnostic(label + ' mean turns=' + meanTurns.toFixed(3) + ' ally wins=' + wins + '/' + count + ' (' + winRate.toFixed(2) + '%)')
      assert.ok(winRate >= min && winRate <= max, 'win rate ' + winRate + ' outside ' + min + '–' + max + '%')
      if (size === 1) {
        // Either Technician Meowth finishes with its second ordinary attack.
        assert.ok(meanTurns >= 2 && meanTurns <= 3, 'individual turns ' + meanTurns)
      } else assert.ok(meanTurns <= 15, 'team turns ' + meanTurns)
    })
  }
})
