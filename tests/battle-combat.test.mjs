import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { aiMove, applyAction, criticalChance, damageFor, dominantToolType, endureChance, firstMoveChance, levelFactor,
  maxHp, stageMult, startBattle, toBattleView, typeEffectiveness } from '../src/engine/battle/index.ts'

const mon = (speciesId, level = 30, friendship = 0) => ({ speciesId, level, friendship })
function match(ally = [mon(52)], party = [mon(52)], options = {}) {
  const opponent = { id: 'test', mode: 'trainer', title: '연습 경기', name: '물오리', className: '인턴', theme: 'normal',
    lines: { greeting: '준비됐어요!', victory: '해냈어요!', defeat: '멋진 경기였어요!' }, party }
  return startBattle({ id: 'battle-1', opponent, ally, seed: 3, ...options }, dex)
}
const attack = { type: 'attack', moveType: 'normal' }

test('18 offensive rows, including double resistances and softened immunities', () => {
  const sample = { normal: ['ghost', 0.5], fire: ['ice', 1.1], water: ['fire', 1.1], grass: ['ground', 1.1],
    fighting: ['normal', 1.1], rock: ['flying', 1.1], psychic: ['dark', 0.5], ghost: ['psychic', 1.1],
    dragon: ['fairy', 0.5], fairy: ['poison', 0.95], electric: ['ground', 0.5], ice: ['ice', 0.95],
    poison: ['steel', 0.5], bug: ['dark', 1.1], ground: ['flying', 0.5], steel: ['ice', 1.1],
    dark: ['steel', 1], flying: ['rock', 0.95] }
  assert.equal(Object.keys(sample).length, 18)
  for (const [type, [target, value]] of Object.entries(sample)) assert.equal(typeEffectiveness(type, [target]), value)
  assert.equal(typeEffectiveness('fire', ['grass', 'steel']), 1.21)
  assert.equal(typeEffectiveness('fire', ['fire', 'water']), 0.95 ** 2)
  assert.equal(typeEffectiveness('electric', ['ground', 'flying']), 0.55)
})

test('growth, capped level factor, damage stacking and friendship endpoints', () => {
  for (const [id, mult] of [[1, 1], [2, 1.1], [3, 1.2], [115, 1.2], [144, 1.25], [150, 1.3], [151, 1.3]]) {
    assert.equal(stageMult(dex[id - 1]), mult)
  }
  assert.equal(maxHp(10, 1.1), 55)
  assert.equal(levelFactor(100, 1), 1.6)
  assert.equal(levelFactor(1, 100), 0.6)
  assert.equal(levelFactor(20, 15), 1.05)
  assert.equal(firstMoveChance(30, 30), 0.5)
  assert.equal(firstMoveChance(35, 30), 0.55)
  assert.equal(firstMoveChance(30, 35), 0.45)
  assert.equal(firstMoveChance(100, 1), 0.9)
  assert.equal(firstMoveChance(1, 100), 0.1)
  const base = 0.3 * 60 * 1.1 * 1.1 * 1.05
  assert.equal(damageFor(20, 1.1, 15, 1.1, 1), Math.floor(base))
  assert.equal(damageFor(20, 1.1, 15, 1.1, 1.4, true, true, true), Math.floor(base * 1.4 * 1.5 * 0.5 * 1.7))
  assert.equal(damageFor(1, 1, 1, 0.4, 0.6, false, true), 1)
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
    'foeRemaining','gauge','guardsLeft','foeGuardsLeft','lastLine','phase','auto','seq'].sort())
  assert.deepEqual(view.ally, { speciesId: 52, name: '나옹', level: 30, hp: 90, maxHp: 90, types: ['normal'], shiny: true })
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
    b[side].members[b[side].active].hp = 1
    b[side].guardsLeft = 1
    assert.equal(aiMove(b, side, 0).type, 'guard')
    b[side].guardsLeft = 0
    assert.equal(aiMove(b, side, 0).type, 'attack')
  }
})

test('speed, full-turn guard, switches, knockouts and automatic replacement', () => {
  const b = match([mon(52, 20), mon(52, 31)], [mon(52, 30)], { seed: 5 })
  const open = applyAction(b, attack), guard = applyAction(b, { type: 'guard' })
  assert.equal(open.events[0].side, 'foe')
  assert.equal(guard.events[0].damage, Math.floor(open.events[0].damage / 2))
  assert.equal(guard.state.ally.gauge, 15)
  assert.equal(guard.state.foe.gauge, 5)
  const slow = applyAction(b, { type: 'switch', slot: 1 })
  assert.equal(slow.state.ally.active, 1)
  assert.ok(slow.state.ally.members[0].hp < b.ally.members[0].hp)
  assert.equal(slow.state.ally.members[1].hp, b.ally.members[1].hp)
  const fast = applyAction({ ...slow.state, rng: 0 }, { type: 'switch', slot: 0 })
  assert.equal(fast.events[0].kind, 'switch')
  assert.ok(fast.state.ally.members[0].hp < slow.state.ally.members[0].hp)
  b.ally.members[0].hp = 1
  const ko = applyAction(b, attack)
  assert.deepEqual(ko.events.map(e => e.kind), ['attack', 'faint', 'switch'])
  assert.equal(ko.state.ally.active, 1)
  assert.equal(toBattleView(ko.state, dex).allyRemaining, 1)
})

test('critical hits, one endurance per side, and AI guard probability at low HP', () => {
  const b = match([mon(52, 30, 255)], [mon(52, 40)])
  b.ally.members[0].hp = 1
  assert.equal(aiMove(b, 'ally', 0.29).type, 'guard')
  assert.equal(aiMove(b, 'ally', 0.30).type, 'attack')
  const notLow = match()
  notLow.ally.members[0].hp = 0.3 * notLow.ally.members[0].maxHp
  assert.equal(aiMove(notLow, 'ally', 0).type, 'attack')
  let critical = 0, endured = 0
  for (let rng = 0; rng < 2000; rng++) {
    const result = applyAction({ ...b, rng }, { type: 'guard' })
    if (result.events.find(e => e.side === 'foe' && e.kind === 'attack').critical) critical++
    if (!result.events.some(e => e.kind === 'endure')) continue
    endured++
    assert.equal(result.state.ally.members[0].hp, 1)
    assert.equal(applyAction(result.state, { type: 'guard' }).state.phase, 'lost')
  }
  assert.ok(critical > 160 && critical < 240, String(critical))
  assert.ok(endured > 340 && endured < 460, String(endured))
})

test('AI uses best own type, charged ultimate takes priority, and tool mapping follows encounter weights', () => {
  assert.equal(dominantToolType(['other']), null)
  assert.equal(dominantToolType(['shell', 'read', 'read', 'other']), 'grass')
  const b = match([mon(6)], [mon(1)], { gauge: 100, recentTools: ['web', 'web', 'read'] })
  b.ally.members[0].hp = 1
  assert.equal(aiMove(b, 'ally', 0).type, 'ultimate')
  b.ally.members[0].hp = b.ally.members[0].maxHp
  const result = applyAction(b, { type: 'ultimate' })
  assert.equal(result.events.find(e => e.kind === 'ultimate').moveType, 'water')
  assert.equal(result.state.ally.gauge, 5)
  b.toolType = null
  assert.equal(applyAction(b, { type: 'ultimate' }).events.find(e => e.kind === 'ultimate').moveType, 'fire')
  b.ally.gauge = 0
  b.foe.gauge = 100
  assert.equal(applyAction(b, { type: 'guard' }).events.find(e => e.kind === 'ultimate').side, 'foe')
  assert.equal(aiMove(match([mon(1)], [mon(35)]), 'ally', 1).moveType, 'poison')
})

test('AI balance over 4,096 common seeds per matchup', async t => {
  const count = 4096
  const scenarios = [
    { label: 'neutral 1v1', size: 1, ally: mon(52), foe: mon(52), min: 45, max: 55 },
    { label: 'neutral 3v3', ally: mon(52), foe: mon(52), min: 45, max: 55 },
    { label: 'type advantage 3v3', ally: mon(7), foe: mon(4), min: 70, max: 85 },
    { label: 'level +5 neutral 3v3', ally: mon(52, 35), foe: mon(52), min: 62, max: 78 },
    { label: 'level -5 with type advantage 3v3', ally: mon(7), foe: mon(4, 35), min: 40, max: 60 },
    { label: 'level +20 neutral 3v3', ally: mon(52, 50), foe: mon(52), min: 95, max: 100 },
    { label: 'initial gauge 100 neutral 3v3', ally: mon(52), foe: mon(52), gauge: 100, min: 58, max: 70 },
  ]
  for (const { label, size = 3, ally, foe, gauge = 0, min, max } of scenarios) {
    await t.test(label, t => {
      const base = match(Array(size).fill(ally), Array(size).fill(foe), { gauge })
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
        assert.ok(meanTurns >= 3 && meanTurns <= 5, 'individual turns ' + meanTurns)
      } else assert.ok(meanTurns <= 15, 'team turns ' + meanTurns)
    })
  }
})
