import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import forms from '../data/megas.json' with { type: 'json' }
import dex from '../data/pokedex.json' with { type: 'json' }
import abilities from '../data/abilities.json' with { type: 'json' }
import { createGame, diagnoseGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { statsFor } from '../src/engine/stats.ts'
import { beginChallenge, gymIds, playBattleAction, startBattle, toBattleView } from '../src/engine/battle/index.ts'
import { syncBattleLevel } from '../src/engine/battle/experience.ts'
import { applyTurn } from '../src/engine/battle/combat.ts'
import { playerAction, battleMove } from '../src/host/requests.ts'
import { device } from './save-fixtures.mjs'
import { deskBattleFeed } from '../src/host/desk.ts'
import { battleAllyRole, projection, spriteKey } from '../desk/bridge/view.mjs'

const now = Date.UTC(2026, 11, 2, 3)
function battle(id = 6, stones = ['x','y'], appearance) {
  const state = createGame(now)
  state.starterId = 4
  state.dex[4] = 'caught'
  const allies = [id,3,9].map(species => addPokemon(state, species, 50, now, undefined, false, () => .5))
  if (appearance) allies[0].form = appearance
  state.keyStone = { unlockedAt: now }
  allies[0].megaStones = stones
  allies[1].megaStones = ['mega']
  const result = beginChallenge(state, gymIds[0], dex, now, 14)
  assert.ok(result.battle)
  return result
}
const act = (state, action) => playBattleAction(state, state.battle.id, state.battle.seq, action, dex, now)
const view = state => toBattleView(state.battle, dex, state)

test('a Mega action and enemy Stance Change share a turn and survive save validation', () => {
  const g = battle(), previous = g.battle
  const opponent = {...previous.opponent,party:[681,681,681].map(speciesId=>({speciesId,level:50}))}
  g.battle = {...startBattle({id:previous.id,ally:previous.ally.members,opponent,seed:14},dex),startedDay:previous.startedDay}
  const {state,events} = act(g,{type:'guard',mega:'x'})
  assert.deepEqual(events.filter(e=>e.kind==='mega' || e.kind==='form').map(e=>[e.side,e.kind]),
    [['ally','mega'],['foe','form']])
  const {ally,foe} = view(state)
  assert.deepEqual([ally.speciesId,ally.mega,foe.speciesId,foe.battleForm],[6,'x',681,10026])
  assert.equal(diagnoseGame(state),null)
})

test('PokeDesk projects Mega Charizard X with its own rear art during the event and on reconnect', () => {
  const start = battle()
  const desk = deskBattleFeed(dex)
  const {state,events} = act(start,{type:'guard',mega:'x'})
  desk.publish(state,start,false,events)
  const read = () => projection()(desk.snapshot(state,[]),now).battle
  const live = read()
  const form = live.turn.events.find(event => event.kind === 'form')
  assert.equal(form.side,'ally')
  assert.match(form.line,/메가리자몽X/)
  const expected = ['메가리자몽X',spriteKey({speciesId:10034-8500},battleAllyRole),spriteKey({speciesId:6},battleAllyRole)]
  desk.publish(state,undefined,true)
  for (const fighter of [form.incoming,live.ally,read().ally]) {
    assert.deepEqual([fighter.name,fighter.art,fighter.baseArt],expected)
  }
})

test('the catalog retains the 48 Generation VI forms and includes every Z-A and DLC ID', () => {
  const ids = Array.from({ length: 58 }, (_, i) => 10033+i).filter(id => id !== 10061 && (id <= 10076 || id === 10079 || id >= 10087))
  assert.deepEqual(forms.map(f => f.pokemonId).sort((a,b) => a-b), [...ids,...Array.from({length:49},(_,i)=>10278+i)])
  assert.equal(new Set(forms.map(f => f.speciesId)).size, 87)
  assert.equal(new Set(forms.map(f => [f.speciesId,f.stone,f.form].join('-'))).size, 97)
  const types = new Set(dex.flatMap(s => s.types))
  for (const f of forms) {
    assert.ok(([6,26,150].includes(f.speciesId) ? ['x','y'] :
      [359,445,448].includes(f.speciesId) ? ['mega','z'] : ['mega']).includes(f.stone))
    assert.equal(f.name, '메가'+dex[f.speciesId-1].name+(f.stone==='mega' ? '' : f.stone.toUpperCase())+(f.form ? '('+f.form+')' : ''))
    assert.equal(f.stats.length, 6)
    assert.equal(f.stats[0], ({10296:74,10301:216})[f.pokemonId] ?? dex[f.speciesId-1].stats[0])
    assert.ok(f.stats.every(s => Number.isInteger(s) && s > 0 && s <= 255))
    assert.ok(f.types.length && f.types.length <= 2 && f.types.every(t => types.has(t)))
    assert.ok(f.ability === null || Object.hasOwn(abilities.names, f.ability))
  }
})

test('README lists every Mega species by generation in catalog order', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const header = '| 세대 | 메가진화할 수 있는 포켓몬 |'
  const table = readme.slice(readme.indexOf(header)).split(/\n\s*\n/)[0]
  const listed = [...table.matchAll(/^\| (\d) \| (.+) \|$/gm)]
  const expected = new Map()
  for (const f of forms) {
    const s = dex[f.speciesId-1]
    const stones = forms.filter(row=>row.speciesId===s.id).map(row=>row.stone)
    const label = s.name+(stones.includes('x') ? '(X·Y)' : stones.includes('z') ? '(일반·Z)' : '')
    const names = expected.get(s.generation) ?? []
    if (!names.includes(label)) names.push(label)
    expected.set(s.generation, names)
  }
  assert.deepEqual(listed.map(([, gen, names]) => [Number(gen), names.split(', ')]), [...expected])
})

test('Z stones and individual appearances select the same form in combat, art and signed saves', () => {
  for (const [id,stone,appearance,number] of [
    [359,'z',undefined,10307], [445,'z',undefined,10309], [448,'z',undefined,10310],
    [26,'x',undefined,10304], [26,'y',undefined,10305], [670,'mega','영원의꽃',10296], [718,'mega',undefined,10301],
    [678,'mega',undefined,10314], [678,'mega','암컷',10326], [801,'mega','500년 전의 색',10318],
    [978,'mega',undefined,10322], [978,'mega','늘어진모습',10323], [978,'mega','뻗은모습',10324],
  ]) {
    const g = battle(id,[stone],appearance), form = forms.find(f=>f.pokemonId===number)
    assert.deepEqual(view(g).megaOptions.map(f=>f.name), [form.name])
    const result = act(g,playerAction({type:'battle.act',id:g.battle.id,seq:g.battle.seq,action:{type:'guard',mega:stone}}).action)
    assert.equal(result.events.find(e => e.kind === 'mega').incoming.ability, form.ability ?? undefined)
    assert.equal(view(result.state).ally.name,form.name)
    assert.equal(view(result.state).ally.megaArtId,number)
    assert.equal(diagnoseGame(result.state),null,form.name)
  }
  assert.equal(view(battle(670,['mega'])).megaOptions,undefined)
  assert.equal(view(battle(670,['mega'],'빨간 꽃')).megaOptions,undefined)
})

test('Mega Scovillain burns its attacker, including after resuming a legacy battle without a Mega ability', () => {
  const g = battle(952,['mega']), previous = g.battle
  const opponent = {...previous.opponent,party:[143,143,143].map(speciesId => ({speciesId,level:50}))}
  g.battle = {...startBattle({id:previous.id,ally:previous.ally.members,opponent,seed:14},dex),startedDay:previous.startedDay}
  const {state,events} = act(g,{type:'guard',mega:'mega'})
  assert.equal(events.find(e => e.kind === 'mega').incoming.ability,'spicy-spray')
  assert.equal(state.battle.foe.members[0].status,undefined)
  const legacy = structuredClone(state)
  delete legacy.battle.ally.members[0].ability
  assert.equal(diagnoseGame(legacy),null)
  for (const saved of [state,legacy]) {
    const hit = applyTurn(saved.battle,{ally:{type:'attack',moveType:'grass'},foe:{type:'attack',moveType:'normal'}},dex)
    assert.equal(hit.state.ally.members[0].ability,'spicy-spray')
    assert.equal(hit.state.foe.members[0].status,'burn')
    assert.ok(hit.events.some(e => e.side === 'ally' && e.kind === 'ability' && e.ability === 'spicy-spray'))
    assert.equal(diagnoseGame({...saved,battle:hit.state,battleGauge:hit.state.ally.gauge}),null)
  }
  legacy.battle.ally.members[0].ability = 'flash-fire'
  assert.match(diagnoseGame(legacy),/\.ability$/)
})

test('key, active species, held stone, battle mode and manual action gate both offer and execution', () => {
  for (const change of [
    g => delete g.keyStone, g => delete g.box[g.buddy].megaStones, g => g.box[g.buddy].megaStones=['mega'],
    g => g.battle.auto=true, g => g.battle.opponent.mode='friend', g => g.battle.ally.members[0].hp=0,
  ]) {
    const g = battle()
    change(g)
    assert.equal(view(g).megaOptions, undefined)
    assert.equal(act(g, {type:'attack',moveType:'fire',mega:'x'}).state, g)
  }
  const baby = battle(4, ['x'])
  assert.equal(view(baby).megaOptions, undefined)
  assert.equal(act(baby,{type:'attack',moveType:'fire',mega:'x'}).state, baby)
  for (const [id,stones] of [[6,['y']], [150,['x','y']], [384,['mega']]]) {
    const g = battle(id,stones)
    assert.deepEqual(view(g).megaOptions.map(f => f.stone),stones)
    const result = act(g,{type:'guard',mega:stones.at(-1)})
    assert.equal(result.events.find(e=>e.kind==='mega').incoming.mega, stones.at(-1))
    assert.ok(!result.state.battle.foe.members.some(f=>f.mega))
  }
  const g = battle()
  assert.equal(act(g,{type:'attack',moveType:'flying',mega:'x'}).state,g)
  assert.equal(act(g,{type:'switch',slot:1,mega:'x'}).state,g)
  assert.equal(act(g,{type:'ultimate',mega:'x'}).state,g)
  assert.ok(!act(g,{type:'auto'}).events.some(e=>e.kind==='mega'))
})

test('form, current HP, new stats, attack category and ability take effect before the selected move', async () => {
  for (const [id, stone, move, ability, category] of [
    [6,'x','dragon','tough-claws','physical'], [6,'y','flying',undefined,'special'], [3,'mega','grass','thick-fat','special'],
    [310,'mega','electric','intimidate','special'],
  ]) {
    const g = battle(id,[stone])
    const original = structuredClone(g.box[g.buddy])
    const before = g.battle.ally.members[0]
    before.hp -= 7
    const option = view(g).megaOptions[0]
    assert.ok(Object.hasOwn(option.moveHints, move))
    const selected = playerAction({type:'battle.act',id:g.battle.id,seq:g.battle.seq,action:{type:'attack',moveType:move,mega:stone}})
    const {state,events} = act(g,selected.action)
    const transformed = events.findIndex(e=>e.kind==='mega')
    assert.ok(transformed >= 0 && transformed < events.findIndex(e=>['attack','guard','switch','ultimate'].includes(e.kind)))
    assert.ok(events.some(e=>e.side==='ally' && e.kind==='attack' && e.moveType===move))
    const incoming = events[transformed].incoming
    assert.deepEqual([incoming.mega,incoming.hp,incoming.maxHp,incoming.ability],[stone,before.hp,before.maxHp,ability])
    assert.deepEqual([view(state).ally.name,view(state).ally.types],[option.name,option.types])
    const actor = state.battle.ally.members[0]
    const form = forms.find(f => f.speciesId===id && f.stone===stone)
    assert.deepEqual(actor.stats,statsFor(form,actor.level,actor.ivs))
    assert.equal(actor.category,category)
    assert.equal(view(state).megaOptions,undefined)
    assert.equal(act(state,{type:'guard',mega:stone}).state,state)
    assert.equal(before.mega,undefined)
    assert.equal(state.box[g.buddy].speciesId,original.speciesId)
    assert.deepEqual(state.box[g.buddy].megaStones,original.megaStones)
    assert.ok(!('mega' in state.box[g.buddy]))
    assert.deepEqual(g.box[g.buddy],original)
    assert.equal(diagnoseGame(state),null)
    const pc = device({})
    await pc.save.write(state)
    assert.equal(view(await device({},pc.host).save.load()).ally.mega,stone)
    pc.save.dispose()
    const tampered = structuredClone(state)
    tampered.battle.ally.members[0].stats[1]++
    assert.match(diagnoseGame(tampered),/stats/)
    if (id===310) assert.ok(events.some(e=>e.kind==='ability' && e.ability==='intimidate'))
  }
  assert.deepEqual(battleMove({type:'guard',mega:'x'}),{type:'guard',mega:'x'})
  assert.throws(()=>battleMove({type:'switch',slot:1,mega:'x'}))
})

test('switching, leveling and resuming preserve the form through this battle only', () => {
  const start = battle()
  let g = act(start,{type:'guard',mega:'x'}).state
  const actor = g.battle.ally.members[0], member = g.box[g.buddy]
  member.level++
  syncBattleLevel(actor,member,dex[5])
  assert.deepEqual(actor.stats,statsFor(forms.find(f=>f.speciesId===6 && f.stone==='x'),51,actor.ivs))
  g = act(g,{type:'switch',slot:1}).state
  assert.equal(view(g).megaOptions,undefined)
  assert.equal(act(g,{type:'guard',mega:'mega'}).state,g)
  g = act(g,{type:'switch',slot:0}).state
  assert.equal(view(g).ally.mega,'x')
  assert.equal(view(g).ally.ability,'tough-claws')
  assert.equal(diagnoseGame(g),null)
  const saved = structuredClone(g)
  delete saved.keyStone
  assert.match(diagnoseGame(saved),/battle\.ally/)
  for (let i=0; i<100 && !['won','lost'].includes(g.battle.phase); i++) g=act(g,{type:'auto'}).state
  assert.ok(['won','lost'].includes(g.battle.phase))
  assert.equal(view(g).megaOptions,undefined)
  assert.equal(g.battle.ally.members[0].name,dex[5].name)
  assert.deepEqual(g.battle.ally.members[0].types,dex[5].types)
  assert.equal(g.battle.ally.members[0].ability,'blaze')
  assert.deepEqual(g.battle.ally.members[0].stats,statsFor(dex[5],member.level,g.battle.ally.members[0].ivs))
  assert.equal(diagnoseGame(g),null)
})
