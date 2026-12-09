import assert from 'node:assert/strict'
import test from 'node:test'
import dex from '../data/pokedex.json' with { type: 'json' }
import { createGame, diagnoseGame, evolutionOptions, receiveTradedPokemon, sendTradedPokemon,
  tradeEvolution, validateGame } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { beginChallenge } from '../src/engine/battle/challenge.ts'
import { localDay } from '../src/engine/shop.ts'
import { snapshot as panelSnapshot } from '../src/host/catalog.ts'
import { legacyDevice } from './save-fixtures.mjs'
import { applyCommittedTrade, outgoingUid, teamMember, tradeOffer } from '../src/multiplayer/trades.ts'

const now = 1700049700000
const partner = { trainer: '이슬', speciesId: 7 }
const snapshot = { speciesId: 64, level: 1, exp: 9, ivs: [0, 31, 4, 18, 13, 6], caughtAt: now - 1000,
  ball: 'greatBall', shiny: true }
function player(...others) {
  const game = createGame(now)
  game.starterId = 1
  for (const speciesId of [1, ...others]) addPokemon(game, speciesId, 5, now, undefined, undefined, () => .5)
  return game
}

test('a later trusted cap can settle the confirmed receipt without changing the incoming snapshot', () => {
  const game = player(64), uid = game.party[1], p = game.box[uid]
  p.receipt = 'YQ.' + 'a'.repeat(64)
  const frozen = structuredClone(tradeOffer(game, uid))
  p.ivs[0] = 31
  p.capMask = 1
  assert.equal(outgoingUid(game, frozen, dex), uid)
  assert.notEqual(frozen.ivs[0], 31)
  p.ivs[1] = 30
  assert.throws(() => outgoingUid(game, frozen, dex))
})

test('bound stones travel with the confirmed offer through trade evolution and legacy peers omit the field', () => {
  const left = player(64), right = player(25)
  const uid = left.party[1], otherUid = right.party[1]
  left.box[uid].megaStones = ['mega']
  const offer = tradeOffer(left,uid), legacy = tradeOffer(right,otherUid)
  assert.notEqual(offer.megaStones,left.box[uid].megaStones)
  assert.deepEqual(offer.megaStones,['mega'])
  assert.deepEqual(teamMember(left,uid).megaStones,['mega'])
  assert.ok(!('megaStones' in legacy))
  const exchange = (state,sent,received) => applyCommittedTrade(state,{status:'committed',tradeId:'stone-trade',
    offers:{ally:sent,foe:received},received:{...received,origin:{trainer:'단풍',tradedAt:now}}},dex)
  const afterLeft = exchange(left,offer,legacy), afterRight = exchange(right,legacy,offer)
  const receiver = afterRight.box['p-'+right.nextId]
  assert.equal(receiver.speciesId,65)
  assert.deepEqual(receiver.megaStones,['mega'])
  assert.notEqual(receiver.megaStones,offer.megaStones)
  assert.ok(!('megaStones' in afterLeft.box['p-'+left.nextId]))
  assert.equal(afterRight.keyStone,undefined)
  assert.equal(validateGame(afterRight),true)
  assert.equal(exchange(afterRight,legacy,offer),afterRight)
  for (const malformed of [undefined,null,'mega',['x'],['mega','mega'],['mega','x'],[null],Array(1)]) {
    assert.equal(receiveTradedPokemon(right,{...offer,megaStones:malformed},partner,'invalid',now,dex),null)
  }
  // A relay or outdated snapshot that dropped a stone must not consume its owner.
  const {megaStones,...stripped} = offer
  assert.throws(()=>outgoingUid(left,stripped))
  const dual = player(4)
  dual.box[dual.party[1]].megaStones=['y','x']
  assert.deepEqual(tradeOffer(dual,dual.party[1]).megaStones,['y','x'])
  for (const [id, stones, form] of [[359,['z','mega']], [26,['x','y']], [978,['mega'],'늘어진모습'], [670,['mega'],'영원의꽃']]) {
    const source = player(id), member = source.box[source.party[1]]
    member.megaStones = stones
    if (form) member.form = form
    const offered = tradeOffer(source,member.uid)
    const received = receiveTradedPokemon(right,offered,partner,'new-mega',now,dex)
    assert.deepEqual(received.box['p-'+right.nextId].megaStones,stones)
    assert.equal(received.box['p-'+right.nextId].form,form)
    assert.equal(validateGame(received),true)
  }
})

test('Lv.1 Kadabra evolves once on receipt, gets a local UID, and registers both shiny dex entries', () => {
  const game = player()
  game.dex[64] = 'seen'
  game.shinyDex = { 64: 'seen' }
  const offered = { ...snapshot, uid: game.buddy, friendship: 240, partyExpRemainder: 8,
    origin: { trainer: '이전', tradedAt: 1 } }
  const before = structuredClone(game)
  const state = receiveTradedPokemon(game, offered, partner, 'trade-A', now, dex)
  assert.deepEqual(game, before)
  assert.equal(offered.speciesId, 64)
  const uid = 'p-' + before.nextId
  assert.equal(state.nextId, before.nextId + 1)
  assert.deepEqual(state.box[uid], { ...snapshot, exp: 8, speciesId: 65, uid, friendship: 70, partyExpRemainder: 0,
    origin: { trainer: '이슬', tradedAt: now } })
  assert.notEqual(state.box[uid].ivs, offered.ivs)
  assert.deepEqual(state.party, before.party)
  assert.equal(state.buddy, before.buddy)
  assert.deepEqual(state.dex, { 1: 'caught', 64: 'caught', 65: 'caught' })
  assert.deepEqual(state.shinyDex, { 64: 'caught', 65: 'caught' })
  assert.deepEqual(state.multiplayer, { appliedTrades: ['trade-A'], levelRule: 'free' })
  assert.equal(validateGame(state), true)
})

test('box and party snapshots retain the sender and trade date after immediate evolution', () => {
  const before = player()
  const trainer = '<b>봄</b> & "별"'
  const uid = 'p-' + before.nextId
  const received = receiveTradedPokemon(before, snapshot, { ...partner, trainer }, 'trade-view', now, dex)
  for (const party of [before.party, [...before.party, uid]]) {
    const { state } = panelSnapshot({ ...received, party }, dex, { status:'local', message:'', lastSyncedAt:null }, 1, now)
    assert.equal(state.box[uid].speciesId, 65)
    assert.deepEqual(state.box[uid].origin, { trainer, tradedAt: now })
    assert.notEqual(state.box[uid].origin, received.box[uid].origin)
    assert.ok(!Object.hasOwn(state.box[state.buddy], 'origin'))
  }
})

test('each side of a Karrablast and Shelmet exchange requires the other offered species', () => {
  for (const [incoming, outgoing, expected] of [[588, 616, 589], [616, 588, 617], [588, 7, 588], [616, 616, 616]]) {
    const game = player(outgoing)
    const afterSend = sendTradedPokemon(game, game.party[1])
    const state = receiveTradedPokemon(afterSend, { ...snapshot, speciesId: incoming }, { ...partner, speciesId: outgoing },
      'pair', now, dex)
    const member = state.box['p-' + afterSend.nextId]
    assert.equal(member.speciesId, expected)
    assert.equal(state.dex[incoming], 'caught')
    assert.equal(state.dex[expected], 'caught')
    assert.equal(validateGame(state), true)
  }
})

test('trade preview excludes item and level branches and uses the receipt seed for forks regardless of catalog order', () => {
  assert.equal(tradeEvolution(123, 1, dex), 212)
  assert.equal(tradeEvolution(366, 1, dex), null)
  assert.equal(tradeEvolution(79, 1, dex), 199)
  assert.equal(tradeEvolution(61, 1, dex), 186)
  assert.equal(tradeEvolution(1, 1, dex), null)
  const clamperl = { ...dex[365], evolvesTo: [...dex[365].evolvesTo].reverse() }
  const choices = new Set()
  for (const tradeId of ['swap-a', 'swap-b']) {
    const chosen = tradeEvolution(366, 1, [clamperl, dex[367], dex[366]], tradeId)
    choices.add(chosen)
    const game = player(64)
    const received = receiveTradedPokemon(game, { ...snapshot, speciesId: 366 }, partner, tradeId, now, dex)
    assert.equal(received.box['p-' + game.nextId].speciesId, chosen)
  }
  assert.deepEqual(choices, new Set([367, 368]))
  const game = player(64)
  const kadabra = game.box[game.party[1]]
  kadabra.level = 20
  kadabra.friendship = 79
  assert.deepEqual(evolutionOptions(game, kadabra.uid, dex), [])
  kadabra.friendship++
  assert.deepEqual(evolutionOptions(game, kadabra.uid, dex), [65])
  const received = receiveTradedPokemon(game, { ...snapshot, speciesId: 137 }, partner, 'porygon', now, dex)
  assert.equal(received.box['p-' + game.nextId].speciesId, 233)
  assert.equal(received.dex[474], undefined)
})

test('receipt preserves forms on ordinary trades and carries only a matching form through evolution', () => {
  const game = player()
  const form = '코어의 모습'
  const minior = receiveTradedPokemon(game, { ...snapshot, speciesId: 774, form }, partner, 'minior', now, dex)
  const uid = 'p-' + game.nextId
  assert.equal(minior.box[uid].form, form)
  assert.equal(validateGame(minior), true)
  const source = { ...dex[63], forms: [{ name: form, captureRate: 30 }] }
  for (const name of [form, '다른 모습']) {
    const target = { ...dex[64], forms: [{ name, captureRate: 45 }] }
    const state = receiveTradedPokemon(game, { ...snapshot, form }, partner, 'form', now, [source, target, dex[6]])
    assert.equal(state.box[uid].speciesId, target.id)
    assert.equal(state.box[uid].form, name === form ? form : undefined)
  }
})

test('a receipt keeps the last 200 distinct IDs across reloads and preserves the chosen battle level rule', () => {
  const game = player()
  const ids = Array.from({ length: 200 }, (_, i) => 'trade-' + i)
  game.multiplayer = { levelRule: 'fifty', appliedTrades: ids }
  const state = receiveTradedPokemon(game, snapshot, partner, 'trade-200', now, dex)
  assert.deepEqual(state.multiplayer, { levelRule: 'fifty', appliedTrades: [...ids.slice(1), 'trade-200'] })
  assert.equal(game.multiplayer.appliedTrades.length, 200)
  const saved = JSON.stringify(state)
  const reloaded = JSON.parse(saved)
  for (const id of ['trade-1', 'trade-200']) {
    assert.equal(receiveTradedPokemon(reloaded, snapshot, partner, id, now, dex), null)
  }
  assert.equal(JSON.stringify(reloaded), saved)
  assert.equal(validateGame(reloaded), true)
})

test('sending removes a boxed or party member and protects the buddy, last party member, encrypted and battle rosters', () => {
  const game = player(7, 25, 4)
  const [buddy, squirtle, pikachu, charmander] = game.party
  game.party.pop()
  const before = structuredClone(game)
  for (const uid of [squirtle, charmander]) {
    const sent = sendTradedPokemon(game, uid)
    assert.equal(Object.hasOwn(sent.box, uid), false)
    assert.deepEqual(sent.party, game.party.filter(p => p !== uid))
    assert.deepEqual(sent.dex, before.dex)
    assert.equal(validateGame(sent), true)
  }
  assert.deepEqual(game, before)
  assert.equal(sendTradedPokemon(game, buddy), null)
  assert.equal(sendTradedPokemon(game, 'missing'), null)
  assert.equal(sendTradedPokemon({ ...game, party: [squirtle] }, squirtle), null)
  const battle = beginChallenge(game, 'trainer/' + localDay(now) + '/easy', dex, now, 7)
  assert.ok(battle.battle)
  assert.equal(sendTradedPokemon(battle, pikachu), null)
  assert.equal(validateGame(sendTradedPokemon(battle, charmander)), true)
  game.box[squirtle].encrypted = { takenAt: now }
  assert.equal(sendTradedPokemon(game, squirtle), null)
})

test('pre-multiplayer v1 saves still validate and malformed trade metadata is diagnosed', () => {
  const old = JSON.parse(legacyDevice({}).host.data.get('pokemon.save.v1')).data.game
  assert.equal(validateGame(old), true)
  const state = receiveTradedPokemon(old, snapshot, partner, 'legacy', now, dex)
  assert.equal(validateGame(state), true)
  assert.equal(state.expVersion, 2)
  assert.equal(state.box[old.buddy].exp, 394)
  assert.equal(state.box['p-' + old.nextId].exp, 8)
  const uid = 'p-' + old.nextId
  for (const [value, path] of [[null, 'origin'], [{ trainer: '', tradedAt: now }, 'origin.trainer'],
    [{ trainer: '이슬', tradedAt: -1 }, 'origin.tradedAt']]) {
    const bad = structuredClone(state)
    bad.box[uid].origin = value
    assert.equal(diagnoseGame(bad), 'game.box.' + uid + '.' + path)
  }
  assert.equal(diagnoseGame({ ...old, multiplayer: null }), 'game.multiplayer')
  assert.equal(diagnoseGame({ ...old, multiplayer: { levelRule: '25', appliedTrades: [] } }), 'game.multiplayer.levelRule')
  for (const appliedTrades of [undefined, [''], ['a', 'a'], [3], Array(1), Array.from({ length: 201 }, (_, i) => String(i))]) {
    assert.equal(diagnoseGame({ ...old, multiplayer: { levelRule: 'free', appliedTrades } }), 'game.multiplayer.appliedTrades')
  }
})

test('invalid receipts leave both inventory and applied IDs untouched', () => {
  const game = player()
  const before = structuredClone(game)
  for (const invalid of [{ speciesId: 1026 }, { level: 0 }, { exp: 10 }, { form: 'wrong' }, { ivs: [32] }]) {
    assert.equal(receiveTradedPokemon(game, { ...snapshot, ...invalid }, partner, 'retry', now, dex), null)
  }
  assert.equal(receiveTradedPokemon(game, snapshot, partner, '', now, dex), null)
  assert.deepEqual(game, before)
})
