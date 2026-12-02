import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { statsFor } from '../src/engine/stats.ts'
import { aiTier } from '../src/engine/battle/ai.ts'
import { hostageInBattle } from '../src/engine/battle/anonymous.ts'
import { lossCapFor } from '../src/engine/battle/opponents.ts'
import { randomStream } from '../src/engine/battle/random.ts'
import { applyAction, applyReplacement, applyTurn, creditBattleGauge, playBattleAction, prizeFor,
  replacementSlot, startBattle, toBattleView } from '../src/engine/battle/index.ts'

const mon = (level = 30) => ({ speciesId: 52, level, friendship: 0, ivs: [3,5,7,11,13,17] })
const attack = { type: 'attack', moveType: 'normal' }, guard = { type: 'guard' }
const attacks = { ally: attack, foe: attack }
const external = { externalReplacements: true }
function match(ally = [mon()], party = [mon()], options = {}) {
  const opponent = { id: 'friend-1', mode: 'friend', name: 'Blue', title: 'Friendly', className: 'Trainer',
    theme: 'normal', lines: { greeting: 'Hello!', victory: 'Thanks!', defeat: 'Good game!' }, party }
  return startBattle({ id: 'match', seed: 5, ally, opponent, ...options }, dex)
}

test('friend battles use both snapshots and recalculate every fighter at the selected level', () => {
  const teams = { ally: [mon(1), {...mon(64),speciesId:1}, mon(100)],
    foe: [mon(100), {...mon(2),speciesId:4,ivs:[0,31,0,31,0,31],friendship:255,shiny:true}, mon(55)] }
  const original = structuredClone(teams)
  for (const rule of [undefined, 'free', 'fifty']) {
    const state = match(teams.ally, teams.foe, { gauge: 100, recentTools: ['web'], levelRule: rule })
    assert.equal(state.toolType, null)
    for (const side of ['ally','foe']) {
      const team = state[side]
      assert.deepEqual([team.gauge, team.guardsLeft], [0, 2])
      for (const [i, fighter] of team.members.entries()) {
        const snapshot = teams[side][i], level = rule === 'fifty' ? 50 : snapshot.level
        assert.deepEqual([fighter.level,fighter.friendship,fighter.shiny,fighter.ivs], [level,snapshot.friendship,snapshot.shiny,snapshot.ivs])
        assert.notEqual(fighter.ivs, snapshot.ivs)
        assert.deepEqual(fighter.stats, statsFor(dex.find(p => p.id === snapshot.speciesId), level, snapshot.ivs))
        assert.deepEqual([fighter.hp,fighter.maxHp], [fighter.stats[0],fighter.stats[0]])
      }
    }
  }
  assert.deepEqual(teams, original)
})

test('both turn entry points restore missing friend stats from snapshots without reading the box', () => {
  const base = match([{...mon(),uid:'a'}], [{...mon(),uid:'b',ivs:[31,30,29,28,27,26]}], { levelRule:'fifty' })
  const old = structuredClone(base)
  for (const side of ['ally','foe']) delete old[side].members[0].stats
  const box = new Proxy({}, { get() { assert.fail('accessed local box') } })
  const results = [applyTurn(old, attacks, dex), applyAction(old, {type:'auto'}, dex, box)]
  for (const { state } of results) {
    for (const side of ['ally','foe']) {
      assert.deepEqual(state[side].members[0].stats, base[side].members[0].stats)
      assert.deepEqual(state[side].members[0].ivs, base[side].members[0].ivs)
      assert.equal(old[side].members[0].stats, undefined)
    }
  }
})

test('explicit moves on both sides consume only resolution rolls and reject illegal turns atomically', () => {
  const base = match([mon(),mon()], [mon(),mon()])
  const original = structuredClone(base)
  const rng = randomStream(base.rng)
  const first = rng.next() < 0.5 ? 'ally' : 'foe'
  const guards = applyTurn(base, { ally: guard, foe: guard })
  assert.deepEqual(guards.events.map(e => e.kind), ['guard','guard'])
  assert.equal(guards.events[0].side, first)
  assert.equal(guards.state.rng, rng.cursor())
  assert.deepEqual(base, original)
  const spent = applyTurn(guards.state, { ally: guard, foe: guard }).state
  for (const side of ['ally','foe']) {
    for (const invalid of [guard, {type:'ultimate'}, {type:'switch',slot:4}, {type:'attack',moveType:'fire'}, {type:'auto'}]) {
      const result = applyTurn(spent, { ...attacks, [side]:invalid })
      assert.equal(result.state, spent)
      assert.deepEqual(result.events, [])
    }
  }
  const switched = applyTurn(base, { ally: guard, foe: {type:'switch',slot:1} })
  assert.deepEqual(switched.events.map(e => [e.kind,e.side]), [['switch','foe'],['guard','ally']])
  assert.equal(switched.state.rng, base.rng)
})

test('guard heals immediately even without an incoming attack, capped at the missing HP', () => {
  const b = match()
  Object.assign(b.ally.members[0], {hp:10,maxHp:67})
  Object.assign(b.foe.members[0], {hp:65,maxHp:67})
  const both = applyTurn(b, {ally:guard,foe:guard})
  for (const [side,heal,hp] of [['ally',16,26], ['foe',2,67]]) {
    assert.deepEqual(both.events.find(e => e.side === side), {kind:'guard',side,heal,hp,line:'나옹의 방어! HP +'+heal})
    assert.equal(both.state[side].members[0].hp,hp)
    assert.equal(both.state[side].gauge,15)
    assert.equal(both.state[side].guardsLeft,1)
  }
  const full = applyTurn(both.state, {ally:attack,foe:guard})
  assert.deepEqual(full.events[0], {kind:'guard',side:'foe',heal:0,hp:67,line:'나옹의 방어!'})
  assert.equal(full.events[1].damage,0)
  Object.assign(b.ally.members[0], {hp:1,maxHp:3})
  b.foe.gauge = 100
  const small = applyTurn(b, {ally:guard,foe:{type:'ultimate'}})
  assert.deepEqual(small.events[0], {kind:'guard',side:'ally',heal:1,hp:2,line:'나옹의 방어! HP +1'})
  assert.deepEqual([small.events[1].kind,small.events[1].damage,small.state.ally.members[0].hp], ['ultimate',2,0])
})

test('either player chooses a reserve after a KO, and a single surviving reserve enters immediately', () => {
  for (const side of ['ally','foe']) {
    const other = side === 'ally' ? 'foe' : 'ally'
    const weak = [mon(1),mon(25),mon(30)], strong = [mon(100)]
    const battle = match(side === 'ally' ? weak : strong, side === 'foe' ? weak : strong)
    const automatic = applyTurn(battle, attacks)
    assert.ok(automatic.events.some(e => e.kind === 'switch' && e.side === side))
    const { state: pending, events } = applyTurn(battle, attacks, dex, undefined, external)
    assert.deepEqual(events.map(e => e.kind), ['attack','faint'])
    assert.deepEqual([pending.phase,pending[side].active,pending[side].members[0].hp], ['turn',0,0])
    assert.equal(applyTurn(pending, attacks).state, pending)
    assert.equal(applyAction(pending, {type:'auto'}).state, pending)
    for (const slot of [0,1.5,-1,3]) assert.equal(applyReplacement(pending, side, slot).state, pending)
    assert.equal(applyReplacement(pending, other, 0).state, pending)
    assert.ok([1,2].includes(replacementSlot(pending, side, true, dex)))
    const { state: next, events: entry } = applyReplacement(pending, side, 2)
    assert.deepEqual(entry.map(e => [e.kind,e.side]), [['switch',side]])
    assert.deepEqual([next[side].active,next[side].switchedOutOn[0],next[other].seen], [2,pending.turns,[0,2]])
    assert.deepEqual([next.rng,next.turns,next.seq,next[side].gauge,next[side].guardsLeft],
      [pending.rng,pending.turns,pending.seq + 1,pending[side].gauge,pending[side].guardsLeft])
    assert.equal(next.lastLine, entry[0].line)
    assert.deepEqual(next.log, [...pending.log, next.lastLine])
    assert.equal(pending[side].active, 0)
    assert.equal(applyReplacement(next, side, 1).state, next)
    const last = applyTurn(next, attacks, dex, undefined, external)
    assert.deepEqual(last.events.map(e => e.kind), ['attack','faint','switch'])
    assert.equal(last.state[side].active, 1)
    const end = applyTurn(last.state, attacks, dex, undefined, external)
    assert.equal(end.state.phase, side === 'ally' ? 'lost' : 'won')
    assert.equal(applyReplacement(end.state, side, 0).state, end.state)
  }
})

test('friend KOs and results leave local rewards, league progress, hostages and coding gauge independent', () => {
  for (const won of [false,true]) {
    const battle = match([mon(won ? 100 : 1)], [{ ...mon(won ? 1 : 100),uid:'visitor' }])
    battle.foe.guardsLeft = 0
    const game = { battle, box:{}, buddy:'local', battleGauge:50, wallet:{balance:100}, recentTools:['web'] }
    const before = structuredClone(game)
    assert.equal(prizeFor(battle.opponent), 0)
    assert.equal(lossCapFor(battle.opponent), 0)
    assert.deepEqual(['ally','foe'].map(side => aiTier(battle.opponent, side)), ['standard','standard'])
    assert.equal(toBattleView(battle, dex).foe.hostage, undefined)
    assert.equal(hostageInBattle(game, 'visitor'), false)
    const coding = creditBattleGauge(game, {type:'tool'}, 0)
    assert.equal(coding.battleGauge, 52)
    assert.equal(coding.battle, battle)
    const result = playBattleAction(game, battle.id, battle.seq, attack, dex, 0)
    assert.deepEqual(result.events.map(e => e.kind), ['attack','faint',won ? 'won' : 'lost'])
    assert.equal(result.reward, undefined)
    assert.deepEqual(result.state, { ...before, battle:result.state.battle })
    assert.deepEqual(game, before)
  }
})
