import { isBall, maps, validThrowTiming, type GameEvent } from '../engine/index.ts'
import { validAutoCatch } from '../engine/auto-catch.ts'
import { isConsumable } from '../engine/shop.ts'
import { isGuideId } from '../engine/guides.ts'
import { achievementById } from '../engine/achievements.ts'
import { validCityName, validWeatherSettings } from '../engine/environment.ts'
import type { BattleAction } from '../engine/battle/types.ts'
import { isMegaStone } from '../engine/types.ts'

export function invalidRequest(): never {
  throw Object.assign(new Error('요청 값을 확인해 주세요.'), { code: 'invalid_params' })
}

export function fields(value: unknown, allowed: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) invalidRequest()
  return value as Record<string, unknown>
}

export function boundedInt(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalidRequest()
  return value
}

export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 160 ||
      Object.hasOwn(Object.prototype, value) || /[\u0000-\u001f\u007f]/u.test(value)) invalidRequest()
  return value
}

export const speciesId = (value: unknown) => boundedInt(value, 1, 1025)

export function battleMove(input: unknown): BattleAction {
  if (input && typeof input === 'object' && Object.hasOwn(input, 'mega')) {
    const { mega, ...base } = fields(input, ['type','moveType','mega'])
    const move = battleMove(base)
    if (!isMegaStone(mega) || (move.type !== 'attack' && move.type !== 'ultimate' && move.type !== 'guard')) invalidRequest()
    return { ...move, mega }
  }
  const { type } = fields(input, ['type','moveType','slot','enabled'])
  switch (type) {
    case 'attack': return { type, moveType: identifier(fields(input, ['type','moveType']).moveType) }
    case 'switch': case 'replace': return { type, slot: boundedInt(fields(input, ['type','slot']).slot, 0, 2) }
    case 'setAuto': {
      const { enabled } = fields(input, ['type','enabled'])
      if (typeof enabled !== 'boolean') invalidRequest()
      return { type, enabled }
    }
    case 'auto': case 'guard': case 'ultimate':
      fields(input, ['type'])
      return { type }
    default: return invalidRequest()
  }
}

export type BattleStartRequest = Omit<Extract<GameEvent, {type:'battle.start'}>, 'seed'>
export type RecallRequest = Extract<GameEvent, {type:'isekai.recall'}> & { expectedRun?: string }
export const trainingGuides = ['intro', 'first-stone', 'first-faint', 'first-choice'] as const

export function playerAction(input: unknown): GameEvent | BattleStartRequest | RecallRequest {
  const { type, product } = fields(input, ['type','speciesId','uid','uids','encounterId','ball','timing','to','toForm','expectedCount','expectedPurchaseSeq','id','product','item','stat','opponentId','seq','action','expectedThrows','settings','mapId','stone','expectedRun'])
  switch (type) {
    case 'isekai.send': {
      const { uid, mapId } = fields(input, ['type','uid','mapId'])
      // Accept a previous panel's known map id, but only the engine assigns a destination.
      if (mapId !== undefined && (typeof mapId !== 'string' || !Object.hasOwn(maps,mapId))) invalidRequest()
      return { type, uid: identifier(uid) }
    }
    case 'isekai.recall': {
      const { uid, expectedRun } = fields(input, ['type','uid','expectedRun'])
      if (expectedRun !== undefined && (typeof expectedRun !== 'string' || !/^[0-9a-f]{24}$/.test(expectedRun))) invalidRequest()
      return { type, uid: identifier(uid), ...(expectedRun && { expectedRun }) }
    }
    case 'isekai.choose': {
      const { uid, stone } = fields(input, ['type','uid','stone'])
      if (!isMegaStone(stone)) invalidRequest()
      return { type, uid: identifier(uid), stone }
    }
    case 'guide.seen': {
      const { id } = fields(input, ['type','id'])
      if (!isGuideId(id)) return invalidRequest()
      return { type, id }
    }
    case 'isekai.guideSeen': {
      const { id } = fields(input, ['type','id'])
      if (!trainingGuides.some(guide => guide === id)) invalidRequest()
      return { type, id: identifier(id) }
    }
    case 'title.select': {
      const { id } = fields(input, ['type', 'id'])
      return { type, id: id === null ? null : identifier(id) }
    }
    case 'achievement.claim': {
      const id = identifier(fields(input, ['type','id']).id)
      if (!achievementById.has(id)) return invalidRequest()
      return { type, id }
    }
    case 'achievement.claimAll':
    case 'league.forfeit':
      fields(input, ['type'])
      return { type }
    case 'battle.start': {
      const { opponentId, uids } = fields(input, ['type','opponentId','uids'])
      if (uids !== undefined && (!Array.isArray(uids) || uids.length !== 3 || new Set(uids).size !== 3)) invalidRequest()
      return { type, opponentId: identifier(opponentId), ...(uids && { uids: uids.map(identifier) }) }
    }
    case 'battle.act': {
      const { id, seq, action } = fields(input, ['type','id','seq','action'])
      return { type, id: identifier(id), seq: boundedInt(seq, 0, Number.MAX_SAFE_INTEGER), action: battleMove(action) }
    }
    case 'battle.dismiss': return { type, id: identifier(fields(input, ['type','id']).id) }
    case 'anonymous.ransom': {
      const { uid, expectedPurchaseSeq } = fields(input, ['type','uid','expectedPurchaseSeq'])
      return { type, uid: identifier(uid), expectedPurchaseSeq: boundedInt(expectedPurchaseSeq, 0, Number.MAX_SAFE_INTEGER) }
    }
    case 'starter': {
      const { speciesId: id } = fields(input, ['type', 'speciesId'])
      return { type, speciesId: speciesId(id) }
    }
    case 'throw': {
      const { encounterId, ball, timing, expectedThrows } = fields(input, ['type','encounterId','ball','timing','expectedThrows'])
      if (!isBall(ball)) invalidRequest()
      if (!validThrowTiming(timing)) invalidRequest()
      return { type, encounterId: identifier(encounterId), ball, timing,
        ...(expectedThrows !== undefined && { expectedThrows: boundedInt(expectedThrows, 0, Number.MAX_SAFE_INTEGER) }) }
    }
    case 'catch.manual': return { type, encounterId: identifier(fields(input, ['type','encounterId']).encounterId) }
    case 'catch.settings': {
      const { settings } = fields(input, ['type','settings'])
      if (!validAutoCatch(settings)) invalidRequest()
      return { type, settings }
    }
    case 'buddy':
      return { type, uid: identifier(fields(input, ['type','uid']).uid) }
    case 'research.claim':
      return { type, id: identifier(fields(input, ['type','id']).id) }
    case 'buy': {
      if (product !== undefined) {
        const { expectedPurchaseSeq } = fields(input, ['type','product','expectedPurchaseSeq'])
        return { type, product: identifier(product), expectedPurchaseSeq: boundedInt(expectedPurchaseSeq, 0, Number.MAX_SAFE_INTEGER) }
      }
      const { ball, expectedPurchaseSeq } = fields(input, ['type','ball','expectedPurchaseSeq'])
      if (!isBall(ball)) invalidRequest()
      return { type, ball, expectedPurchaseSeq: boundedInt(expectedPurchaseSeq, 0, Number.MAX_SAFE_INTEGER) }
    }
    case 'candy': {
      const { uid, expectedCount } = fields(input, ['type','uid','expectedCount'])
      return { type, uid: identifier(uid), expectedCount: boundedInt(expectedCount, 0, Number.MAX_SAFE_INTEGER) }
    }
    case 'item.use': {
      const { item, uid, stat, expectedCount } = fields(input, ['type','item','uid','stat','expectedCount'])
      if (!isConsumable(item) || (item !== 'silverCap' && stat !== undefined)) invalidRequest()
      return { type, item, uid: identifier(uid), expectedCount: boundedInt(expectedCount, 1, Number.MAX_SAFE_INTEGER),
        ...(item === 'silverCap' && { stat: boundedInt(stat, 0, 5) }) }
    }
    case 'party': {
      const { uids } = fields(input, ['type','uids'])
      if (!Array.isArray(uids) || uids.length > 6 || new Set(uids).size !== uids.length) invalidRequest()
      return { type, uids: uids.map(identifier) }
    }
    case 'evolve': {
      const { uid, to, toForm } = fields(input, ['type','uid','to','toForm'])
      if (toForm !== undefined && (typeof toForm !== 'string' || !toForm.length || toForm.length > 32)) return invalidRequest()
      return { type, uid: identifier(uid), to: speciesId(to), ...(toForm && { toForm }) }
    }
    default: return invalidRequest()
  }
}

export function pageQuery(input: unknown) {
  const {query = '', type = '', generation = 0, offset = 0, limit = 40} =
    fields(input ?? {}, ['query','type','generation','offset','limit'])
  if (typeof query !== 'string' || query.length > 120 || typeof type !== 'string' || type.length > 24) invalidRequest()
  return { query: query.trim().toLowerCase(), type, generation: boundedInt(generation, 0, 9),
    offset: boundedInt(offset, 0, 1000000), limit: boundedInt(limit, 1, 100) }
}

export function weatherSearchQuery(input: unknown) {
  const { query } = fields(input, ['query'])
  if (!validCityName(query)) invalidRequest()
  return query.trim()
}

export function weatherSetParams(input: unknown) {
  if (!validWeatherSettings(input)) invalidRequest()
  const { mode, city } = input
  return { mode, ...(city && { city: { name: city.name.trim(), lat: city.lat, lon: city.lon } }) }
}

function spriteId(params: Record<string, unknown>) {
  const hasId = Object.hasOwn(params, 'id')
  if (hasId === Object.hasOwn(params, 'speciesId')) invalidRequest()
  return speciesId(hasId ? params.id : params.speciesId)
}

export function spriteQuery(input: unknown) {
  return spriteId(fields(input, ['id', 'speciesId']))
}

export function formArtQuery(input: unknown) {
  const p = fields(input, ['id','form','shiny','facing','still'])
  const form = p.form
  if (!(typeof form === 'number' && Number.isSafeInteger(form) || isMegaStone(form)) || typeof p.shiny !== 'boolean' ||
      typeof p.still !== 'boolean' || (p.facing !== 'back' && p.facing !== 'front')) return invalidRequest()
  return {id:speciesId(p.id), form, shiny:p.shiny, facing:p.facing, still:p.still}
}

export function dexSpriteQuery(input: unknown) {
  const params = fields(input, ['id', 'speciesId', 'shiny', 'artId'])
  if ('artId' in params && (typeof params.artId !== 'number' || !Number.isSafeInteger(params.artId))) invalidRequest()
  if (Object.hasOwn(params, 'shiny') && typeof params.shiny !== 'boolean') invalidRequest()
  return { id: spriteId(params), shiny: params.shiny === true, ...(typeof params.artId === 'number' && { artId: params.artId }) }
}

export function allyBackQuery(input: unknown) {
  const {still = false,...sprite} = fields(input,['id','speciesId','shiny','still'])
  if (typeof still !== 'boolean') invalidRequest()
  return {...dexSpriteQuery(sprite),still}
}

export function conflictChoice(input: unknown) {
  const { token, choice, head } = fields(input, ['token','choice','head'])
  if (choice === 'local' && head === undefined) return { token: identifier(token), choice } as const
  if (choice === 'cloud') return { token: identifier(token), choice, head: identifier(head) } as const
  return invalidRequest()
}
