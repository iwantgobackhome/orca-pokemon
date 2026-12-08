import { expect, it } from 'vitest'
import { offer as parseOffer, team as parseTeam } from '../src/validation'
import { offer, team } from './fixtures'

it('accepts bound stones from the whole evolution line and preserves the offered order', () => {
  for (const [speciesId, megaStones] of [
    [4, ['y', 'x']], [6, ['x']], [150, ['y']], [384, ['mega']], [900, ['mega']], [25, []],
    [26, ['x','y']], [443, ['z','mega']], [359, ['z']], [447, ['mega','z']],
  ] as const) {
    expect(parseOffer({ ...offer, speciesId, megaStones }).megaStones).toEqual(megaStones)
  }
  expect(parseOffer(offer)).not.toHaveProperty('megaStones')
})

it('binds regional forms to the species in trade and battle snapshots', () => {
  const form = '가라르의 모습'
  expect(parseOffer({ ...offer, speciesId:52, form }).form).toBe(form)
  expect(parseTeam([{ ...team[0], speciesId:52, form }, ...team.slice(1)])[0].form).toBe(form)
  expect(() => parseOffer({ ...offer, speciesId:1, form })).toThrow('invalid_snapshot')
})

it('rejects malformed stones, duplicate keys and stones from a different family', () => {
  for (const megaStones of [null, undefined, 'x', {}, [0], ['X'], ['mega'], ['x', 'x'], ['mega', 'x'],
    ['x', 'y', 'mega'], Array(1)]) {
    expect(() => parseOffer({ ...offer, speciesId: 4, megaStones })).toThrow('invalid_offer')
  }
  expect(() => parseOffer({ ...offer, speciesId: 25, megaStones: ['mega'] })).toThrow('invalid_offer')
  expect(parseTeam([{ ...team[0], megaStones: ['mega'] }, ...team.slice(1)])[0].megaStones).toEqual(['mega'])
  expect(() => parseTeam([{ ...team[0], megaStones: ['z'] }, ...team.slice(1)])).toThrow('invalid_snapshot')
})
