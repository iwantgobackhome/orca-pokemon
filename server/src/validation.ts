import type { Ball, StatSpread } from '../../src/engine/types'
import { maxExperience, speciesById, validTradeStones } from './engine-adapter'
import { integer, object, RelayError, requireValue, type Member, type Move, type Offer } from './protocol'

function member(value: unknown, trade: boolean): Member {
  requireValue(object(value), 'invalid_snapshot')
  const keys = ['speciesId', 'level', 'form', 'shiny', 'ivs', 'friendship']
  if (trade) keys.push('exp', 'caughtAt', 'ball', 'sourceUid', 'megaStones')
  requireValue(Object.keys(value).every(k => keys.includes(k)), 'invalid_snapshot')
  const { speciesId, level, friendship = trade ? 70 : undefined, ivs, form, shiny } = value
  requireValue(integer(speciesId, 1) && integer(level, 1, 100) && integer(friendship, 0, 255) &&
    Array.isArray(ivs) && ivs.length === 6 && ivs.every(iv => integer(iv, 0, 31)), 'invalid_snapshot')
  const species = speciesById.get(speciesId)
  requireValue(species && (form === undefined || typeof form === 'string' && species.forms?.some(f => f.name === form)) &&
    (shiny === undefined || typeof shiny === 'boolean'), 'invalid_snapshot')
  return { speciesId, level, friendship, ivs: ivs as StatSpread, ...(typeof form === 'string' && { form }),
    ...(shiny !== undefined && { shiny }) }
}
export function team(value: unknown): Member[] {
  requireValue(Array.isArray(value) && value.length === 3, 'invalid_team')
  return value.map(v => member(v, false))
}
export function offer(value: unknown): Offer {
  const base = member(value, true)
  requireValue(object(value) && integer(value.exp, 0, maxExperience(base.level)) && integer(value.caughtAt, 0) &&
    (value.ball === undefined || typeof value.ball === 'string' &&
      ['ball', 'greatBall', 'ultraBall', 'quickBall', 'masterBall'].includes(value.ball)), 'invalid_offer')
  const { sourceUid } = value
  requireValue(sourceUid === undefined || typeof sourceUid === 'string' && /^p-[0-9]+$/.test(sourceUid) && sourceUid.length <= 32, 'invalid_offer')
  const snapshot: Offer = { ...base, ...(sourceUid && { sourceUid }), exp: value.exp,
    ...(value.ball !== undefined && { ball: value.ball as Ball }), caughtAt: value.caughtAt }
  if ('megaStones' in value) {
    requireValue(validTradeStones(base.speciesId, value.megaStones, base.form), 'invalid_offer')
    snapshot.megaStones = [...value.megaStones]
  }
  return snapshot
}
export function move(value: unknown): Move {
  requireValue(object(value), 'invalid_move')
  if (value.type === 'guard' || value.type === 'ultimate') return { type: value.type }
  if (value.type === 'switch' && integer(value.slot, 0, 2)) return { type: 'switch', slot: value.slot }
  if (value.type === 'attack' && typeof value.moveType === 'string') return { type: 'attack', moveType: value.moveType }
  throw new RelayError('invalid_move')
}
