import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { abilityHit, afterIntimidate, attackType, changeStage, effectiveSpeed, effectivenessFor, stageMultiplier, statusImmune } from '../src/engine/battle/abilities.ts'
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
  ['volt-absorb',135,'electric',25,true], ['lightning-rod',522,'electric',25,true],
  ['flash-fire',37,'fire',4,false], ['sap-sipper',626,'grass',1,true], ['earth-eater',968,'ground',27,true],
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
  const b = match([531,52],[52])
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
  const b = match([667,52],[52,52])
  b.foe.members[0].hp = 1
  const r = turn(b,attack('fire'),attack('normal'))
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

const strike = (key, defender, type, physical=true, extras={}) => {
  const {status, critical=false, guarded=false, ultimate=false, arena={}, original=type} = extras
  return abilityHit({...fighter(key),status},defender,physical,80,65,type,1,1,critical,guarded,ultimate,false,arena,original)
}
for (const [key,type,physical,factor,options] of [
  ['technician','normal',true,1.5],['iron-fist','ice',true,1.2],['iron-fist','water',true,1],
  ['sharpness','dark',true,1.5],['sharpness','fire',true,1],['tough-claws','bug',true,1.3],
  ['tough-claws','ground',true,1],['fire-mane','fire',false,1.5],['fire-mane','normal',true,1],
  ['mega-sol','water',false,.5],['mega-sol','fire',false,1.5],['dragonize','dragon',true,1.2,{original:'normal'}],
  ['dragonize','dragon',true,1],['fairy-aura','fairy',false,4/3],['flare-boost','fire',false,1.5,{status:'burn'}],
  ['toxic-boost','normal',true,1.5,{status:'poison'}],
]) test(key+' handles '+type+' damage ×'+factor,()=>{
  assert.equal(strike(key,fighter(),type,physical,options).damage,expected(factor))
})
for (const key of ['shell-armor','battle-armor']) test(key+' prevents criticals except against Mold Breaker',()=>{
  assert.equal(strike(undefined,fighter(key),'normal',true,{critical:true}).critical,false)
  assert.equal(strike('mold-breaker',fighter(key),'normal',true,{critical:true}).critical,true)
})
for (const [key,type,physical,factor] of [['aura-guard','water',true,.5],['aura-guard','water',false,1],
  ['fluffy','water',true,.5],['fluffy','fire',false,2],['fairy-aura','fairy',false,4/3]]) {
  test(key+' on target changes '+type+' by '+factor,()=>assert.equal(strike(undefined,fighter(key),type,physical).damage,expected(factor)))
}
for (const [key,ratio] of [['piercing-drill',.25],['unseen-fist',1]]) test(key+' pierces guard on contact only',()=>{
  assert.equal(strike(key,fighter(),'water',true,{guarded:true}).damage,Math.floor(expected()*ratio))
  assert.equal(strike(key,fighter(),'ground',true,{guarded:true}).damage,0)
})
test('Eelevate and Bulletproof immunities, ultimate piercing and Mold Breaker predictions',()=>{
  for (const [key,type,physical] of [['eelevate','ground',true],['bulletproof','ghost',false]]) {
    assert.equal(effectivenessFor(type,['water'],false,undefined,key,physical),0)
    assert.equal(effectivenessFor(type,['water'],true,undefined,key,physical),1)
    assert.equal(effectivenessFor(type,['water'],false,'mold-breaker',key,physical),1)
  }
  assert.equal(effectivenessFor('ghost',['water'],false,undefined,'bulletproof',true),1)
})
test('Dragonize and Mega Sol expose a legal normal move and execute its actual type',()=>{
  for (const [key,type] of [['mega-sol','fire'],['dragonize','dragon']]) {
    const b=match([7],[1]); b.ally.members[0].ability=key
    assert.equal(attackType('normal',key),type)
    assert.ok(Object.hasOwn(toBattleView(b,dex).moveHints,'normal'))
    assert.equal(turn(b,attack('normal'),attack('grass')).events.find(e=>e.kind==='attack' && e.side==='ally').moveType,type)
  }
})
test('AI, ultimate preview and execution pick the ability-boosted second type on a neutral matchup',()=>{
  const b=match([667],[52])
  Object.assign(b.ally.members[0],{ability:'fire-mane',types:['normal','fire']})
  b.ally.gauge=100
  const view=toBattleView(b,dex)
  assert.equal(view.ultimateHint.moveType,'fire')
  const r=turn(b,{type:'ultimate'},ordinary)
  assert.equal(r.events.find(e=>e.kind==='ultimate').moveType,'fire')
  b.ally.gauge=0
  assert.deepEqual(aiMove(b,'ally',.7),attack('fire'))
})
for (const [key,expected] of [
  ...['clear-body','white-smoke','inner-focus','own-tempo','oblivious','hyper-cutter'].map(key=>[key,{}]),
  ['contrary',{attackStage:1}],['defiant',{attackStage:1}],['rattled',{attackStage:-1,speedStage:1}],
  ['simple',{attackStage:-2}],['competitive',{attackStage:-1,spAttackStage:2}],
]) test(key+' handles opposing Intimidate on entry',()=>assert.deepEqual(afterIntimidate({ability:key}),expected))
for (const [key,weather] of [['swift-swim','rain'],['chlorophyll','clear'],['slush-rush','snow']]) {
  test(key+' doubles speed only in its weather',()=>{
    assert.equal(effectiveSpeed(100,fighter(key),{weather}),200)
    assert.equal(effectiveSpeed(100,fighter(key)),100)
  })
}
for (const [key,status,arena] of [['water-veil','burn',{}],['thermal-exchange','burn',{}],['immunity','poison',{}],
  ['limber','paralysis',{}],['leaf-guard','burn',{weather:'clear'}]]) {
  test(key+' blocks '+status,()=>assert.ok(statusImmune(fighter(key),status,arena)))
}
test('Guts ignores burn and Marvel Scale boosts defense while Quick Feet overrides paralysis speed',()=>{
  assert.equal(strike('guts',fighter(),'normal',true,{status:'burn'}).damage,expected(1,120))
  assert.equal(strike(undefined,{...fighter('marvel-scale'),status:'burn'},'normal').damage,damageFor(50,80,97.5,1,1))
  assert.equal(effectiveSpeed(100,{...fighter('quick-feet'),status:'paralysis'}),150)
})
// Inject abilities independently of slot selection so Mega-only abilities also exercise the real turn path.
function arenaMatch(actorKey, targetKey, type='normal') {
  const b=match([52,52],[52,52])
  const actor=b.ally.members[0], target=b.foe.members[0]
  Object.assign(actor,{ability:actorKey,types:[type],hp:500,maxHp:500})
  Object.assign(target,{ability:targetKey,types:['normal'],hp:500,maxHp:500})
  actor.stats[5]=999
  return b
}
const ordinary=attack('normal')
for (const [key,type,stages] of [
  ['weak-armor','normal',{defenseStage:-1,speedStage:2}],['water-compaction','water',{defenseStage:2}],
  ['justified','dark',{attackStage:1}],['rattled','bug',{speedStage:1}],['thermal-exchange','fire',{attackStage:1}],
  ['berserk','normal',{spAttackStage:1}],
]) test(key+' reacts to a damaging hit but never to a blocked move',()=>{
  const b=arenaMatch('pickup',key,type); b.foe.members[0].hp=251
  const next=turn(b,attack(type),ordinary)
  for(const [stat,value] of Object.entries(stages)) assert.equal(next.state.foe.members[0][stat],value)
  assert.ok(next.events.some(e=>e.ability===key))
  assert.ok(!turn(b,attack(type),guard).events.some(e=>e.ability===key))
})
for(const [key,status] of [['spicy-spray','burn'],['static','paralysis'],['flame-body','burn'],['poison-point','poison']]) {
  test(key+' inflicts '+status+' and Synchronize reflects it',()=>{
    const b=arenaMatch('synchronize',key)
    let activated=false, missed=false
    for(let rng=0;rng<40;rng++) {
      const r=turn({...b,rng},ordinary,ordinary)
      if (!r.state.ally.members[0].status) { missed=true; continue }
      assert.equal(r.state.ally.members[0].status,status)
      assert.equal(r.state.foe.members[0].status,status)
      activated=true
    }
    assert.ok(activated); assert.equal(missed,key!=='spicy-spray')
  })
}
for(const key of ['rough-skin','iron-barbs','innards-out']) test(key+' deals indirect damage and Magic Guard blocks it',()=>{
  for(const actorKey of ['pickup','magic-guard']) {
    const b=arenaMatch(actorKey,key)
    b.foe.members[0].hp=1
    const r=turn(b,ordinary,ordinary)
    assert.equal(r.state.ally.members[0].hp,500-(actorKey==='magic-guard' ? 0 : key==='innards-out' ? 1 : 62))
  }
})
for(const key of ['innards-out','rough-skin']) test(key+' resolves a last-slot double knockout symmetrically',()=>{
  for(const side of ['ally','foe']) {
    const b=match([52],[52]), target=side==='ally' ? b.foe : b.ally
    for(const team of [b.ally,b.foe]) team.members[0].hp=1
    target.members[0].ability=key
    b[side].members[0].stats[5]=999
    const r=turn(b,ordinary,ordinary)
    assert.equal(r.events.filter(e=>e.kind==='faint').length,2)
    assert.equal(r.state.phase,(side==='ally') === (key==='innards-out') ? 'won' : 'lost')
  }
})
for (const key of ['eelevate','beast-boost']) test(key+' raises the highest non-HP stat on a KO',()=>{
  const b=arenaMatch(key,'pickup'); b.foe.members[0].hp=1
  assert.equal(turn(b,ordinary,ordinary).state.ally.members[0].speedStage,1)
})
for (const [key,weather,status,hp] of [['rain-dish','rain',undefined,281],['ice-body','snow',undefined,281],['poison-heal',undefined,'poison',312],
  ['hydration','rain','burn',250],['shed-skin',undefined,'burn',250]]) {
  test(key+' applies recovery at end of turn',()=>{
    const b=arenaMatch(key,'pickup'); b.weather=weather
    Object.assign(b.ally.members[0],{status,hp:125})
    for(let rng=0;rng<64;rng++) {
      const r=turn({...b,rng},guard,guard)
      if(!r.events.some(e=>e.ability===key)) continue
      assert.equal(r.state.ally.members[0].hp,hp)
      if(key==='hydration'||key==='shed-skin') assert.equal(r.state.ally.members[0].status,undefined)
      return
    }
    assert.fail('no recovery')
  })
}
test('Natural Cure clears status on withdrawal, while other fighters retain it',()=>{
  const b=arenaMatch('natural-cure','pickup'); b.ally.members[0].status='poison'
  assert.equal(turn(b,swap(1),guard).state.ally.members[0].status,undefined)
})
test('Trace copies an entry ability once, and restores Trace on withdrawal',()=>{
  const b=match([137,52],[23])
  assert.equal(b.ally.members[0].ability,'intimidate')
  const r=turn(b,guard,guard)
  assert.equal(r.state.foe.members[0].attackStage,-1)
  assert.ok(r.events.some(e=>e.ability==='trace'))
  assert.equal(turn(r.state,swap(1),guard).state.ally.members[0].ability,'trace')
})
test('Protean retains its first defensive type and the original move choices until withdrawal',()=>{
  const b=arenaMatch('protean','pickup'); b.ally.members[0].types=['normal','fighting']
  const r=turn(b,attack('fighting'),ordinary), view=toBattleView(r.state,dex)
  assert.deepEqual(view.ally.types,['fighting'])
  assert.deepEqual(Object.keys(view.moveHints),['normal','fighting'])
  assert.equal(turn(r.state,ordinary,ordinary).state.ally.members[0].proteanType,'fighting')
  assert.equal(hit({...fighter('protean'),proteanType:'fighting'},fighter(),'normal').damage,damageFor(50,80,65,1,1,false,false,false,1))
  assert.equal(turn(r.state,swap(1),guard).state.ally.members[0].proteanType,undefined)
})
for(const [key,field] of [['snow-warning','snowTurns'],['electric-surge','electricTurns']]) test(key+' creates a five-turn field on entry',()=>{
  const b=arenaMatch(key,'pickup')
  let r=turn(b,guard,guard)
  assert.equal(r.state[field],4); assert.ok(r.events.some(e=>e.ability===key))
  for(let i=0;i<4;i++) r=turn(r.state,ordinary,ordinary)
  assert.equal(r.state[field],undefined)
  if(key==='electric-surge') assert.equal(strike('pickup',fighter(),'electric',false,{arena:{electric:true}}).damage,expected(1.3))
})
test('Special Order raises special attack once per entry and Super Luck increases observed criticals',()=>{
  const b=arenaMatch('special-order','pickup')
  const r=turn(b,guard,guard)
  assert.equal(r.state.ally.members[0].spAttackStage,1)
  assert.equal(turn(r.state,guard,guard).state.ally.members[0].spAttackStage,1)
  const lucky=arenaMatch('super-luck','pickup'), normal=arenaMatch('pickup','pickup')
  function crits(b) { return Array.from({length:256},(_,rng)=>turn({...b,rng},ordinary,ordinary).events.find(e=>e.kind==='attack').critical).filter(Boolean).length }
  assert.ok(crits(lucky)>crits(normal))
})
