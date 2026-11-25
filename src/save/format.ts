import { createHash } from 'node:crypto'
import type { GameState } from '../engine/index.ts'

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

export function message(error: unknown, fallback: string): string {
  return error instanceof SaveError ? error.message : fallback
}

export function checkGame(value: unknown, validate: Validate): asserts value is GameState {
  if (!validate(value)) throw new SaveError('게임 데이터 형식을 확인할 수 없습니다.')
  if (Buffer.byteLength(canonical(value)) > maxBytes - 65536) {
    throw new SaveError('저장 데이터가 한 번에 처리할 수 있는 크기를 넘었습니다.')
  }
}
