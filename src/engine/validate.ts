import { EGG_TOKENS, MAX_LEVEL, nextLevelExp, STARTERS, validId } from './progression.ts'
import { isBall, TOOL_TYPES, validThrowTiming } from './odds.ts'
import type { GameState } from './types.ts'
import pokedex from '../../data/pokedex.json' with { type: 'json' }

const candyFamilies = new Set(pokedex.filter(species => species.baseStage).map(species => String(species.id)))

function record(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function speciesId(value: unknown): value is number {
  return integer(value, 1, 1025)
}

function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(validId) && new Set(value).size === value.length
}

function validForm(value: Record<string, unknown>): boolean {
  if (value.speciesId === 774) return value.form === '유성의 모습' || value.form === '코어의 모습'
  return value.form === undefined
}

function validMember(value: unknown, uid: string) {
  return record(value) && value.uid === uid && speciesId(value.speciesId) && validForm(value) &&
    integer(value.level, 1, MAX_LEVEL) && integer(value.exp, 0, value.level === MAX_LEVEL ? 0 : nextLevelExp(value.level) - 1) &&
    integer(value.friendship, 0, 255) && integer(value.partyExpRemainder, 0, 9) && integer(value.caughtAt)
}

function validResult(value: unknown) {
  if (value === null) return true
  if (!record(value) || !validId(value.kind) || typeof value.message !== 'string' || !value.message.length) return false
  if (['caught', 'fled', 'missed'].includes(value.kind)) {
    return typeof value.chance === 'number' && value.chance >= 0 && value.chance <= 0.95 &&
      validThrowTiming(value.timing) && isBall(value.ball)
  }
  return true
}

export function validateGame(value: unknown): value is GameState {
  if (!record(value) || value.version !== 1 || !integer(value.nextId, 1) ||
      !integer(value.buddySince) || !integer(value.cooldownUntil) || !integer(value.bugBoostUntil) ||
      !integer(value.tokenRemainder, 0, 999) || !record(value.daily) || typeof value.daily.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.daily.date) || !integer(value.daily.rawExp) ||
      !record(value.counters) || !integer(value.counters.tools) || !integer(value.counters.successes) || !integer(value.counters.failures) ||
      !record(value.items) || !integer(value.items.ball) || !integer(value.items.greatBall) ||
      (Object.hasOwn(value.items, 'ultraBall') && !integer(value.items.ultraBall)) ||
      (Object.hasOwn(value.items, 'quickBall') && !integer(value.items.quickBall)) ||
      !record(value.tokenBaseline) || !Object.entries(value.tokenBaseline).every(([key, total]) => validId(key) && integer(total)) ||
      !ids(value.rewardedDone) || !ids(value.visitedWorkspaces) || !Array.isArray(value.recentTools) || value.recentTools.length > 20 ||
      !value.recentTools.every(t => typeof t === 'string' && Object.hasOwn(TOOL_TYPES, t)) || !validResult(value.lastResult)) return false

  const { box, party, buddy, dex, encounter, eggs, starterId, nextId } = value
  if (!record(box) || !record(dex) || !ids(party) || party.length > 6 || !Array.isArray(eggs) || eggs.length > 3) return false
  if (Object.hasOwn(value, 'candies') && (!record(value.candies) ||
      !Object.entries(value.candies).every(([key, count]) => candyFamilies.has(key) && integer(count)))) return false
  if (!Object.entries(dex).every(([key, mark]) => speciesId(Number(key)) && key === String(Number(key)) &&
    (mark === 'seen' || mark === 'caught'))) return false
  const issuedId = (key: unknown, prefix: string) => {
    if (typeof key !== 'string' || !key.startsWith(prefix)) return false
    const index = Number(key.slice(prefix.length))
    return integer(index, 1, nextId - 1) && key === prefix + index
  }
  if (!Object.entries(box).every(([uid, member]) => issuedId(uid, 'p-') && validMember(member, uid) &&
      record(member) && dex[String(member.speciesId)] === 'caught')) return false
  if (!party.every(uid => Object.hasOwn(box, uid))) return false
  if (starterId === null) {
    if (buddy !== null || Object.keys(box).length || eggs.length || encounter !== null || Object.keys(dex).length) return false
  } else if (!integer(starterId) || !STARTERS.includes(starterId) || dex[starterId] !== 'caught' ||
      typeof buddy !== 'string' || !party.includes(buddy)) return false

  if (!eggs.every(egg => record(egg) && issuedId(egg.id, 'egg-') && speciesId(egg.speciesId) &&
      integer(egg.tokens, 0, EGG_TOKENS - 1) && validForm(egg)) ||
      new Set(eggs.map(egg => egg.id)).size !== eggs.length) return false
  if (encounter !== null && (!record(encounter) || !issuedId(encounter.id, 'wild-') || !speciesId(encounter.speciesId) ||
      (Object.hasOwn(encounter, 'hasThrown') && typeof encounter.hasThrown !== 'boolean') ||
      !dex[encounter.speciesId] || !integer(encounter.expiresAt) || !integer(encounter.captureRate, 0, 255) || !validForm(encounter) ||
      (encounter.speciesId === 774 && encounter.captureRate !== (encounter.form === '코어의 모습' ? 255 : 30)))) return false
  return true
}
