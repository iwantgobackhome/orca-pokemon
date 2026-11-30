import { maxBytes, type Side, type Pair } from '../../src/multiplayer/protocol'
export * from '../../src/multiplayer/protocol'
import type { Appearance } from './trainer'

export const sides = ['ally', 'foe'] as const
export const pair = <T>(ally: T, foe: T): Pair<T> => ({ ally, foe })
export const other = (side: Side): Side => side === 'ally' ? 'foe' : 'ally'
export type Player = { uid: string; name: string } & Partial<Appearance>
export type Wire = { type: string; [key: string]: unknown }

export class RelayError extends Error {
  constructor(readonly code: string, message: string = code) { super(message) }
}
export function requireValue(value: unknown, code = 'invalid_message'): asserts value {
  if (!value) throw new RelayError(code)
}
export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}
export function uid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    !/[\/\\\u0000-\u001f\u007f]/u.test(value) && value !== '.' && value !== '..'
}
export function roomId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}
export function parseFrame(frame: string | ArrayBuffer): Wire {
  requireValue(typeof frame === 'string', 'text_required')
  requireValue(frame.length <= maxBytes && new TextEncoder().encode(frame).length <= maxBytes, 'message_too_large')
  let value: unknown
  try { value = JSON.parse(frame) } catch { throw new RelayError('invalid_json') }
  requireValue(object(value) && typeof value.type === 'string')
  return value as Wire
}
