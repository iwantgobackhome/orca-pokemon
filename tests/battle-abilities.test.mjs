import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { abilityHit, changeStage, stageMultiplier } from '../src/engine/battle/abilities.ts'
import { aiMove, applyReplacement, applyTurn, startBattle, toBattleView } from '../src/engine/battle/combat.ts'
import { damageFor } from '../src/engine/battle/rules.ts'

const attack = moveType => ({type:'attack', moveType})
const swap = slot => ({type:'switch',slot})
const guard = {type:'guard'}
function match(ally, foe) {
  const team = ids => ids.map(speciesId => ({speciesId, level:50, ivs:Array(6).fill(15)}))
  return startBattle({id:'abilities', seed:90, ally:team(ally), opponent:{id:'practice', mode:'friend',
    name:'상대', title:'대전', className:'트레이너', theme:'normal', lines:{greeting:'시작',victory:'승리',defeat:'패배'},
    party:team(foe)}}, dex)
}
const turn = (state, ally, foe) => applyTurn(state, {ally,foe})
const fighter = (ability, hp = 120) => ({ability, hp, maxHp:120, level:50})
function hit(actor, defender, type, effectiveness = 1, physical = false, critical = false) {
  return abilityHit(actor, defender, physical, 80, 65, type, effectiveness, 1, critical, false, false)
}
const expected = (factor = 1, attackStat = 80) => damageFor(50, attackStat, 65, factor, 1)

for (const [key, id, type, attacker, heals] of [
  ['levitate',92,'ground',27,false], ['water-absorb',60,'water',7,true], ['storm-drain',345,'water',7,true],
  ['volt-absorb',135,'electric',25,true], ['lightning-rod',25,'electric',25,true],
  ['flash-fire',37,'fire',4,false], ['sap-sipper',203,'grass',1,true], ['earth-eater',968,'ground',27,true],
  ['dry-skin',46,'water',7,true],
]) test(key+' blocks its type, with one absorption per stay and no activation on an ultimate', () => {
  let b = match([attacker],[id,52])
  const target = b.foe.members[0], reply = attack(target.types[0]), move = attack(type)
  b.ally.members[0].hp = b.ally.members[0].maxHp = 1000 // Keep the attacker on the field for the whole sequence.
  target.hp = Math.ceil(target.maxHp / 2)
  const heal = heals ? Math.floor(target.maxHp / 4) : 0
  assert.equal(toBattleView(b,dex).moveHints[type],0)
  const result = turn(b,move,reply)
  const event = result.events.find(e => e.kind === 'attack' && e.side === 'ally')
  assert.deepEqual([event.damage,event.effectiveness],[0,0])
  assert.ok(result.events.some(e => e.kind === 'ability' && e.side === 'foe' && e.ability === key))
  b = result.state
  assert.equal(b.foe.members[0].hp,target.hp + heal)
  assert.equal(!!b.foe.members[0].absorbUsed,heals)
  if (key === 'flash-fire') assert.equal(b.foe.members[0].flashFire,true)
  b = turn(b,move,reply).state
  assert.equal(b.foe.members[0].hp,target.hp + heal)
  b = turn(b,guard,swap(1)).state
  assert.equal(b.foe.members[0].absorbUsed,undefined)
  assert.equal(b.foe.members[0].flashFire,undefined)
  b = turn(b,guard,swap(0)).state
  b.ally.gauge = 100
  b.ally.members[0].stats[5] = 999
  const ultimate = turn(b,{type:'ultimate'},reply)
  const shot = ultimate.events.find(e => e.kind === 'ultimate')
  assert.ok(shot.damage > 0)
  assert.equal(shot.effectiveness,1)
  assert.equal(ultimate.state.foe.members[0].absorbUsed,undefined)
  assert.equal(ultimate.state.foe.members[0].flashFire,undefined)
})

for (const [key,type] of [['blaze','fire'],['torrent','water'],['overgrow','grass'],['swarm','bug']]) {
  test(key+' boosts only matching attacks at or below one third HP', () => {
    const target = fighter()
    assert.equal(hit(fighter(key,40),target,type).damage,expected(1.5))
    assert.equal(hit(fighter(key,39),target,type).offense,true)
    assert.equal(hit(fighter(key,41),target,type).damage,expected())
    assert.equal(hit(fighter(key,40),target,'normal').damage,expected())
  })
}
for (const [key,type,eff,factor] of [
  ['thick-fat','fire',1,.5],['thick-fat','ice',1,.5],['heatproof','fire',1,.5],
  ['solid-rock','water',1.6,.75],['filter','ground',2.56,.75],
  ['multiscale','rock',1,.5],['shadow-shield','dark',1,.5],['dry-skin','fire',1,1.25],
]) test(key+' applies its '+type+' damage modifier', () => {
  assert.equal(hit(fighter(),fighter(key),type,eff).damage,expected(eff * factor))
  assert.equal(hit(fighter(),fighter(key,119),'normal').damage,expected())
})
test('offensive modifiers use the correct damage term', () => {
  const actor = key => fighter(key), target = fighter()
  assert.equal(hit(actor('adaptability'),target,'normal').damage,damageFor(50,80,65,1,1,false,false,false,2))
  assert.equal(hit(actor('tinted-lens'),target,'bug',.625).damage,expected(1.25))
  assert.equal(hit(actor('tinted-lens'),target,'bug',1.6).damage,expected(1.6))
  assert.equal(hit(actor('tinted-lens'),target,'bug',0).damage,0)
  for (const key of ['huge-power','pure-power']) {
    assert.equal(hit(actor(key),target,'normal',1,true).damage,expected(1,160))
    assert.equal(hit(actor(key),target,'normal').damage,expected())
  }
  assert.equal(hit(actor('sniper'),target,'normal',1,false,true).damage,damageFor(50,80,65,1,1,true,false,false,1.5,2.25))
  assert.equal(hit(actor('sniper'),target,'normal').damage,expected())
  assert.equal(hit({...actor('flash-fire'),flashFire:true},target,'fire').damage,expected(1.5))
  assert.equal(hit(actor('flash-fire'),target,'fire').damage,expected())
})
test('Scrappy removes the ghost immunity while keeping the second defending type', () => {
  const b = match([115],[92])
  // Gastly is ghost/poison. Both Scrappy attack types can hit, and poison still resists fighting.
  b.ally.members[0].types.push('fighting')
  assert.deepEqual(toBattleView(b,dex).moveHints,{normal:1,fighting:.625})
  assert.ok(turn(b,attack('fighting'),attack('ghost')).events.some(e=>e.ability==='scrappy'))
})
test('Sturdy survives a lethal hit at full HP independently of the team friendship endure', () => {
  const b = match([7],[74])
  b.ally.members[0].stats[3] = 9999
  b.ally.members[0].stats[5] = 999
  for (const alreadyEndured of [true,false]) {
    b.foe.endured = alreadyEndured
    const r = turn(b,attack('water'),attack('rock'))
    assert.equal(r.state.foe.members[0].hp,1)
    assert.equal(r.state.foe.endured,alreadyEndured)
    assert.ok(r.events.some(e=>e.ability==='sturdy'))
    assert.equal(turn(r.state,attack('water'),attack('rock')).state.phase,'won')
  }
})
test('Intimidate affects physical attacks on both opening leads and on later entries, with bounded stages', () => {
  const b = match([130,23],[23,52])
  assert.deepEqual([b.ally.members[0].attackStage,b.foe.members[0].attackStage],[-1,-1])
  const r = turn(b,guard,guard)
  assert.equal(r.events.filter(e=>e.ability==='intimidate').length,2)
  const next = turn(r.state,swap(1),guard)
  assert.equal(next.state.foe.members[0].attackStage,-2)
  assert.equal(next.state.ally.members[0].attackStage,undefined)
  const weakened = {...fighter(),attackStage:-2}, target = fighter()
  assert.equal(hit(weakened,target,'normal',1,true).damage,expected(1,40))
  assert.equal(hit(weakened,target,'normal').damage,expected())
  assert.deepEqual([changeStage(-6,-1),changeStage(6,1),stageMultiplier(-6),stageMultiplier(6)],[-6,6,.25,4])
})
test('Regenerator heals on voluntary withdrawal and leaves a fainted fighter at zero', () => {
  const b = match([79,52],[52])
  b.ally.members[0].hp = 1
  const r = turn(b,swap(1),guard)
  const event = r.events.find(e=>e.ability==='regenerator')
  assert.equal(event.heal,Math.floor(b.ally.members[0].maxHp / 3))
  assert.equal(r.state.ally.members[0].hp,1 + event.heal)
  b.phase = 'turn'
  b.ally.members[0].hp = 0
  const replace = applyReplacement(b,'ally',1)
  assert.equal(replace.state.ally.members[0].hp,0)
  assert.ok(!replace.events.some(e=>e.ability==='regenerator'))
})
test('Speed Boost changes turn order only after a full turn on field and resets on withdrawal', () => {
  const b = match([193,52],[52])
  b.ally.members[0].stats[5] = 80
  b.foe.members[0].stats[5] = 100
  const r = turn(b,attack('bug'),attack('normal'))
  assert.equal(r.events[0].side,'foe')
  assert.equal(r.state.ally.members[0].speedStage,1)
  assert.ok(r.events.some(e=>e.ability==='speed-boost'))
  assert.equal(turn(r.state,attack('bug'),attack('normal')).events[0].side,'ally')
  const away = turn(r.state,swap(1),guard).state
  assert.equal(away.ally.members[0].speedStage,undefined)
  assert.equal(turn(away,swap(0),guard).state.ally.members[0].speedStage,undefined)
})
test('the AI compares staged speed when choosing between a guard and a finishing blow', () => {
  const b = match([193],[52]), actor = b.ally.members[0]
  actor.hp = b.foe.members[0].hp = 1
  actor.stats[5] = 90
  assert.deepEqual(aiMove(b,'ally',.5),guard)
  actor.speedStage = 1
  assert.equal(aiMove(b,'ally',.5).type,'attack')
})
test('Moxie rewards a KO, persists against the replacement, then clears on switch', () => {
  const b = match([127,52],[52,52])
  b.foe.members[0].hp = 1
  const r = turn(b,attack('bug'),attack('normal'))
  assert.equal(r.state.ally.members[0].attackStage,1)
  assert.ok(r.events.some(e=>e.ability==='moxie'))
  assert.equal(turn(r.state,swap(1),guard).state.ally.members[0].attackStage,undefined)
})
test('legacy fighters resolve public abilities before preview, AI and the first resumed turn', () => {
  const b = match([130],[171])
  for (const team of [b.ally,b.foe]) {
    delete team.members[0].ability
    delete team.members[0].attackStage
  }
  const view = toBattleView(b,dex)
  assert.deepEqual([view.ally.ability,view.ally.abilityName,view.foe.abilityName],['intimidate','위협','축전'])
  const both = match([171],[135])
  for (const tier of ['basic','standard','expert','master']) for (const roll of [0,.1,.9]) {
    assert.deepEqual(aiMove(both,'ally',roll,dex,tier),attack('water'))
  }
  const r = turn(b,guard,guard)
  assert.equal(r.state.foe.members[0].attackStage,-1)
  assert.equal(r.state.foe.members[0].ability,'volt-absorb')
  assert.equal(turn(r.state,guard,guard).state.foe.members[0].attackStage,-1)
})
