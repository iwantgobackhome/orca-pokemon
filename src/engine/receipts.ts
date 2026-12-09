import { createHmac } from 'node:crypto'
import { Buffer } from 'node:buffer'
import {
  ENCOUNTER_CHANCE,
  SHINY_ODDS,
  drawWildFromContext,
  drawEggSpecies,
  pickForm,
  receiptContext,
  type OddsCache
} from './odds.ts'
import { regionalForm } from './regional.ts'
import { activeEvent } from './season.ts'
import { rollIvs, validIvs } from './stats.ts'
import { toolGroups } from './tools.ts'
import { isWeather } from './environment.ts'
import type { GameState, Species } from './types.ts'
import {
  dayOf,
  slotOf,
  validSeed,
  type Birth,
  type Source,
  type SeedBook,
  type ReceiptContext,
  type PendingBirth
} from './receipt-types.ts'

export function stream(seed: string, ...domain: (string | number)[]) {
  return domainStream(seed, domain)
}

function domainStream(seed: string, domain: (string | number)[], first?: ArrayBuffer) {
  let offset = first ? 0 : 8,
    block = first ? 1 : 0,
    bytes: DataView | undefined = first ? new DataView(first) : undefined
  return () => {
    if (offset === 8) {
      const digest = createHmac('sha256', Buffer.from(seed, 'hex'))
        .update(JSON.stringify([...domain, block++]))
        .digest()
      bytes = new DataView(digest.buffer, digest.byteOffset, digest.byteLength)
      offset = 0
    }
    return bytes!.getUint32(offset++ * 4, false) / 2 ** 32
  }
}
export function makeSource(
  state: GameState,
  now: number,
  book: SeedBook | undefined,
  kind: Source['kind'],
  choice?: number
): Source | undefined {
  if (!book) return
  const slot = slotOf(now),
    day = dayOf(now),
    grant = book.slots[slot - book.firstSlot]
  if (!grant) return
  const old = state.receiptCursor
  const cursor = (state.receiptCursor = {
    owner: book.owner,
    slot,
    day,
    attempts: old?.owner === book.owner && old.slot === slot ? old.attempts : 0,
    eggs: old?.owner === book.owner && old.day === day ? old.eggs : 0
  })
  const index = kind === 'wild' ? cursor.attempts++ : kind === 'egg' ? cursor.eggs : 0
  const seed =
    kind === 'wild'
      ? grant
      : kind === 'starter'
        ? book.starter
        : kind === 'firstEgg'
          ? book.firstEgg
          : day === book.day
            ? book.eggs[index]
            : undefined
  if (!seed) return
  if (kind === 'egg') cursor.eggs++
  return {
    owner: book.owner,
    kind,
    at: now,
    seed,
    index,
    ...(kind !== 'wild' && { slotSeed: grant }),
    context: receiptContext(state, now),
    ...(choice && { choice })
  }
}
export function gate(source: Source, next = stream(source.seed, 'gate', source.index)) {
  return { encounter: next() < ENCOUNTER_CHANCE, ambush: next() < source.context.ambush, invitation: next() }
}
export type BirthPurpose = 'gate' | 'draw' | 'form' | 'shiny' | 'ivs'
export type BirthBlocks = Partial<Record<BirthPurpose, ArrayBuffer>>
export const birthDomain = (source: Source, purpose: BirthPurpose) =>
  purpose === 'gate' ? ['gate', source.index] : [source.kind, purpose]

export function replayBirth(
  source: Source,
  catalog: Species[],
  cache?: OddsCache,
  firstBlocks?: BirthBlocks
): Birth | undefined {
  const { kind, context: c, at } = source
  const rollFor = (purpose: BirthPurpose) =>
    domainStream(source.seed, birthDomain(source, purpose), firstBlocks?.[purpose])
  let species: Species | undefined,
    form: string | undefined,
    level = 1
  if (kind === 'wild') {
    const roll = gate(source, rollFor('gate'))
    if (!roll.encounter || roll.ambush) return
    const active = activeEvent(at + c.offset * 60000, undefined, true)
    const wild = drawWildFromContext(c, catalog, at, rollFor('draw'), active, cache)
    if (!wild) return
    species = wild.species
    level = wild.level
    form = regionalForm(species, wild.form)?.name ?? pickForm(species, rollFor('form'))?.name
  } else if (kind === 'starter') {
    if (![1, 4, 7].includes(source.choice ?? 0)) return
    species = catalog.find((s) => s.id === source.choice)
    level = 5
  } else {
    species = drawEggSpecies(catalog, c.recent, c.baseline, c.bug, rollFor('draw'))
    if (species) form = pickForm(species, rollFor('form'))?.name
  }
  if (!species) return
  const shiny = kind !== 'starter' && rollFor('shiny')() < SHINY_ODDS * (kind === 'wild' && c.streak ? 2 : 1)
  return {
    speciesId: species.id,
    level,
    shiny,
    ...(form && { form }),
    ivs: rollIvs(species.id, rollFor('ivs'))
  }
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k))
export function validContext(v: unknown): v is ReceiptContext {
  if (
    !plain(v) ||
    !only(v, [
      'recent',
      'baseline',
      'weather',
      'offset',
      'reference',
      'ambush',
      'unlocked',
      'coordinates',
      'big',
      'bug',
      'streak'
    ]) ||
    !Array.isArray(v.recent) ||
    v.recent.length > 20 ||
    !v.recent.every((g) => toolGroups.includes(g)) ||
    !plain(v.baseline) ||
    Object.keys(v.baseline).length !== 6
  )
    return false
  const baseline = v.baseline,
    values = toolGroups.map((g) => baseline[g])
  return (
    values.every((x) => typeof x === 'number' && x >= 0 && x <= 1) &&
    Math.abs((values as number[]).reduce((a, b) => a + b, 0) - 1) < 1e-9 &&
    isWeather(v.weather) &&
    int(v.offset, -720, 840) &&
    typeof v.reference === 'number' &&
    v.reference >= 1 &&
    v.reference <= 100 &&
    [1, 2, 3].some((n) => Math.abs(Number(v.reference) * n - Math.round(Number(v.reference) * n)) < 1e-9) &&
    [0, 0.05, 0.2].includes(Number(v.ambush)) &&
    typeof v.ambush === 'number' &&
    ['unlocked', 'coordinates', 'big', 'bug', 'streak'].every((k) => typeof v[k] === 'boolean')
  )
}
export function validSource(s: unknown): s is Source {
  return (
    plain(s) &&
    only(s, ['owner', 'kind', 'at', 'seed', 'slotSeed', 'index', 'context', 'choice']) &&
    typeof s.owner === 'string' &&
    s.owner.length > 0 &&
    s.owner.length <= 128 &&
    validSeed(s.seed) &&
    int(s.at, 0, 8.64e15) &&
    (s.kind === 'wild' || validSeed(s.slotSeed)) &&
    validContext(s.context) &&
    ((s.kind === 'wild' && int(s.index, 0, 0xffffffff)) ||
      (s.kind === 'egg' && int(s.index, 0, 9)) ||
      (s.kind === 'firstEgg' && s.index === 0) ||
      (s.kind === 'starter' &&
        s.index === 0 &&
        [1, 4, 7].includes(Number(s.choice)) &&
        typeof s.choice === 'number'))
  )
}
export function validBirth(b: unknown): b is Birth {
  return (
    plain(b) &&
    only(b, ['speciesId', 'level', 'shiny', 'ivs', 'form']) &&
    int(b.speciesId, 1, 1025) &&
    int(b.level, 1, 100) &&
    typeof b.shiny === 'boolean' &&
    (b.form === undefined || (typeof b.form === 'string' && b.form.length <= 80)) &&
    validIvs(b.ivs)
  )
}
export function validPending(p: unknown): p is PendingBirth {
  return (
    plain(p) &&
    only(p, ['source', 'birth', 'caughtAt']) &&
    validSource(p.source) &&
    validBirth(p.birth) &&
    int(p.caughtAt, p.source.at, 8.64e15) &&
    (p.source.kind !== 'wild' || p.caughtAt < p.source.at + 600000)
  )
}
