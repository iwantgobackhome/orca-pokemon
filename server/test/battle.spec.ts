import { describe, expect, it } from 'vitest'
import { MatchController, newMatch, GRACE, MATCH, REPLACE, TURN } from '../src/match'
import { engine, hpWinner } from '../src/engine-adapter'
import { randomStream } from '../../src/engine/battle/random'
import { damageFor } from '../../src/engine/battle/rules'
import type { Side, Wire } from '../src/protocol'
import { team, players, fake } from './fixtures'

function setup(start = true, adapter = fake) {
  const m = newMatch(0), messages: [Side, Wire][] = []
  const c = new MatchController(m, adapter, 'r', players, 'fifty', (s, w) => messages.push([s, w]))
  if (start) for (const side of ['ally', 'foe'] as const) c.action(side, { type: 'team', team }, 0)
  const act = (side: Side, t: number) => c.action(side, { type: 'battle.move', seq: m.battle!.seq, move: { type: 'guard' } }, t)
  return { m, c, messages, act }
}
describe('battle deadlines on the server clock', () => {
  it('projects battle forms, incoming art and the same weatherless Forecast to both peers', () => {
    const {m,c,messages}=setup(false,engine)
    const register=(side: Side, ids: number[])=>c.action(side,{type:'team',team:team.map((p,i)=>({...p,speciesId:ids[i]}))},0)
    register('ally',[681,351,964])
    register('foe',[351,1024,778])
    expect(messages.at(-1)?.[1]).toMatchObject({view:{ally:{types:['normal']}}})
    c.action('ally',{type:'battle.move',seq:0,move:{type:'attack',moveType:'steel'}},1)
    c.action('foe',{type:'battle.move',seq:0,move:{type:'switch',slot:1}},2)
    for(const [side,frame] of messages.slice(-2)){
      const blade=side==='ally'?'ally':'foe', turtle=side==='ally'?'foe':'ally'
      expect(frame.view).toMatchObject({[blade]:{battleForm:10026},[turtle]:{battleForm:10276}})
      expect(frame.events).toContainEqual(expect.objectContaining({kind:'form',side:blade,incoming:expect.objectContaining({battleForm:10026})}))
    }
    expect(m.battle!.weather).toBeUndefined()
  })
  it('gives both trainers 60 seconds to register, ending before a late team can play', () => {
    const { m, c } = setup(false)
    c.action('ally', { type: 'team', team }, 100)
    c.advance(GRACE - 1)
    expect(m.end).toBeNull()
    c.advance(GRACE)
    expect(m.end).toEqual({ winner: 'ally', reason: 'timeout', at: GRACE })
    expect(() => c.action('foe', { type: 'team', team }, GRACE)).toThrow()
  })
  it('sends both perspectives and the last-ten-seconds warning, then marks the missing move', () => {
    const { m, c, messages, act } = setup()
    expect(m.battle!.ally.members[0]).toMatchObject({ level: 50, ivs: team[0].ivs })
    expect(m.battle!.foe.gauge).toBe(0)
    expect(messages.at(-1)?.[1]).toMatchObject({ type: 'battle.start', view: { opponentName: 'Alice', guardsLeft: 2,
      ally:{ability:'overgrow',abilityName:'심록'}, foe:{ability:'overgrow',abilityName:'심록'} } })
    expect(messages.at(-1)?.[1]).toMatchObject({ active: 0, members: team.map(p => ({ speciesId: p.speciesId, level: 50 })) })
    act('ally', 10)
    c.advance(19_999)
    expect(m.warned).toBe(false)
    c.advance(20_000)
    expect(messages.at(-1)?.[1]).toMatchObject({ warning: true, deadline: TURN })
    c.advance(TURN)
    expect(m.timeouts).toEqual({ ally: 0, foe: 1 })
    expect(messages.at(-2)?.[1].events).toContainEqual({ kind: 'timeout', side: 'foe' })
    expect(messages.at(-1)?.[1].events).toContainEqual({ kind: 'timeout', side: 'ally' })
    expect(m.deadline).toBe(2 * TURN)
    expect(() => c.action('ally', { type: 'battle.move', seq: 0, move: { type: 'guard' } }, TURN)).toThrow('invalid_seq')
  })
  it('sends the guard heal and resulting HP from each trainer’s perspective', () => {
    const { m, act, messages } = setup(true, engine)
    const fighter = m.battle!.ally.members[0]
    fighter.hp = 1
    const heal = Math.floor(fighter.maxHp / 4)
    act('ally', 1)
    act('foe', 2)
    for (const [recipient, frame] of messages.slice(-2)) {
      const side = recipient === 'ally' ? 'ally' : 'foe'
      expect(frame).toMatchObject({ type: 'battle.turn', view: { [side]: { hp: 1 + heal } } })
      expect(frame.events).toContainEqual({ kind: 'guard', side, heal, hp: 1 + heal, line: fighter.name + '의 방어! HP +' + heal })
    }
  })
  it.each(['ally','foe'] as const)('resolves a guarded %s ultimate without coding resonance on the relay', attacker => {
    const { m, c, messages } = setup(true, engine)
    const b = m.battle!, defender = attacker === 'ally' ? 'foe' : 'ally'
    expect(b.toolType).toBeNull()
    for (const [,frame] of messages.slice(-2)) {
      expect(frame).toMatchObject({view:{ultimateHint:{moveType:'poison',effectiveness:1,resonant:false}}})
    }
    b[attacker].gauge = 100
    b.rng = 73
    const roll = randomStream(b.rng).next
    const actor = b[attacker].members[0], target = b[defender].members[0]
    const crit = roll() < .1 + .1 * actor.friendship / 255
    const variance = (85 + Math.floor(roll()*16))/100
    const full = damageFor(actor.level,actor.stats![3],target.stats![4],1,variance,crit,false,true)
    c.action(attacker,{type:'battle.move',seq:0,move:{type:'ultimate'}},1)
    c.action(defender,{type:'battle.move',seq:0,move:{type:'guard'}},2)
    for (const [recipient,frame] of messages.slice(-2)) {
      expect(frame.events).toContainEqual(expect.objectContaining({kind:'ultimate',moveType:'poison',
        side:recipient===attacker ? 'ally' : 'foe',damage:Math.floor(full/2),effectiveness:1}))
    }
  })
  it('resets the streak on manual action, and forfeits on the third consecutive missed turn', () => {
    const { m, c, act } = setup()
    for (let i = 0; i < 2; i++) { act('ally', i * TURN); c.advance((i + 1) * TURN) }
    act('foe', 2 * TURN)
    act('ally', 2 * TURN)
    expect(m.timeouts.foe).toBe(0)
    for (let i = 2; i < 5; i++) { act('ally', i * TURN); c.advance((i + 1) * TURN) }
    expect(m.end).toMatchObject({ winner: 'ally', reason: 'timeout' })
  })
  it('auto battles during grace and permits same-session reconnect up to the deadline', () => {
    const { m, c, act } = setup()
    m.grace.foe = GRACE + 5
    act('ally', 10); c.advance(TURN)
    expect(m.timeouts.foe).toBe(0)
    expect(m.battle!.seq).toBe(1)
    m.grace.foe = null
    act('foe', TURN + 1); act('ally', TURN + 1)
    c.advance(GRACE + 5)
    expect(m.end).toBeNull()
    c.action('ally', { type: 'battle.auto', enabled: true }, GRACE + 5)
    m.grace.foe = 2 * GRACE + 5
    c.advance(2 * GRACE + 5)
    expect(m.end).toMatchObject({ winner: 'ally', reason: 'disconnect' })
  })
  it.each(['ally', null] as const)('judges total remaining HP at 15 minutes, winner %s', winner => {
    const { m, c } = setup()
    for (const side of ['ally', 'foe'] as const) c.action(side, { type: 'battle.auto', enabled: true }, 0)
    if (winner) m.battle!.foe.members[1].hp--
    c.advance(MATCH - 1)
    expect(m.end).toBeNull()
    expect(m.timeouts).toEqual({ ally: 0, foe: 0 })
    c.advance(MATCH)
    expect(m.end).toEqual({ winner, reason: 'time', at: MATCH })
  })
  it('compares exact fractions even for different max HP and member order', () => {
    const { m } = setup()
    const b = m.battle!
    for (const s of ['ally', 'foe'] as const) {
      const values = s === 'ally' ? [[1, 2], [1, 3], [1, 6]] : [[2, 12], [1, 2], [2, 6]]
      b[s].members.forEach((mon, i) => { [mon.hp, mon.maxHp] = values[i] })
    }
    expect(hpWinner(b)).toBeNull()
  })
  it.each(['manual', 'timeout', 'only reserve'])('handles replacement by %s', mode => {
    const { m, c, act, messages } = setup(true, { ...fake, applyTurn(...args) {
      const step = fake.applyTurn(...args)
      step.state.foe.members[0].hp = 0
      if (mode === 'only reserve') step.state.foe.members[1].hp = 0
      return step
    } })
    act('ally', 1); act('foe', 2)
    if (mode === 'only reserve') {
      expect(m.phase).toBe('turn')
      expect(m.battle!.foe.active).toBe(2)
      return
    }
    c.advance(2 + REPLACE - 1)
    expect(m.phase).toBe('replace')
    expect(messages.at(-1)?.[1].replacementSlots).toEqual([1, 2])
    if (mode === 'manual') c.action('foe', { type: 'battle.replace', slot: 1 }, REPLACE)
    else c.advance(2 + REPLACE)
    expect(m.battle!.foe.active).toBe(mode === 'manual' ? 1 : 2)
    expect(m.phase).toBe('turn')
  })
})
