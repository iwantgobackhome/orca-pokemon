import { createHash } from 'node:crypto'
import type { GameState } from '../engine/index.ts'
import { diagnoseGame, migrateLegacyHostages, validateGame } from '../engine/validate.ts'
import { migrateExp } from '../engine/growth.ts'
import { awardAchievements } from '../engine/achievements.ts'

export type { GameState }
export type Validate = (value: unknown) => boolean
export const digestPattern = /^[0-9a-f]{64}$/
export const maxBytes = 4 * 1024 * 1024

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Orca may deserialize an object in a different property order on the next run.
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!object(item)) return item
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
  })
}

export function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex')
}

export class SaveError extends Error {}

function migrateSavedGame(value: GameState): GameState
function migrateSavedGame(value: unknown): unknown
function migrateSavedGame(value: unknown): unknown {
  let game = migrateLegacyHostages(value)
  if (object(game) && object(game.league) && object(game.box) && game.league.badges === 8) {
    const { roster, ...league } = game.league
    const box = game.box
    if (Array.isArray(roster) && roster.length >= 3 && roster.length <= 6 && new Set(roster).size === roster.length &&
        roster.every(uid => typeof uid === 'string' && /^p-\d+$/.test(uid)) && roster.some(uid => !Object.hasOwn(box, uid))) {
      const repaired: Record<string,unknown> = { ...game, league: { ...league, eliteWins: 0 } }
      const missing = roster.filter(uid => !Object.hasOwn(box, uid))
      if (Array.isArray(game.party)) {
        const party = game.party.filter(uid => !missing.includes(uid))
        repaired.party = party
        if (missing.includes(game.buddy)) repaired.buddy = party[0]
      }
      if (object(game.battle) && object(game.battle.opponent) && ['elite','champion'].includes(String(game.battle.opponent.mode)))
        delete repaired.battle
      game = repaired
    }
  }
  if (!object(game) || !object(game.consumables)) return game
  // A signed shop-preview save can contain a retired inventory entry.
  const { goldCap, ...consumables } = game.consumables
  if (typeof goldCap !== 'number' || !Number.isSafeInteger(goldCap) || goldCap < 0) return game
  return { ...game, consumables }
}

// Verify the signed v1 record in its original shape before deriving new fields.
export function upgradeGame(game: GameState, now: number): GameState {
  const migrated = migrateSavedGame(game)
  if (!validateGame(migrated)) throw new GameValidationError(game)
  return awardAchievements(migrateExp(migrated), now, 'restore')
}

export class GameValidationError extends SaveError {
  constructor(value: unknown, options?: ErrorOptions) {
    super('게임 데이터 형식을 확인할 수 없습니다. (' + (diagnoseGame(value) ?? 'game') + ')' +
      (options ? ' 로컬 저장을 다시 읽지 못했습니다. 저장소와 서명을 확인하세요.' : ''), options)
  }
}

export function message(error: unknown, fallback: string): string {
  return error instanceof SaveError ? error.message : fallback
}

export function checkGame(value: unknown, validate: Validate): asserts value is GameState {
  if (!validate(value)) {
    const migrated = migrateSavedGame(value)
    if (migrated === value || !validate(migrated)) throw new GameValidationError(value)
  }
  if (Buffer.byteLength(canonical(value)) > maxBytes - 65536) {
    throw new SaveError('저장 데이터가 한 번에 처리할 수 있는 크기를 넘었습니다.')
  }
}
