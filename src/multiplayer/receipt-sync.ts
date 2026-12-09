import { isDeepStrictEqual } from 'node:util'
import { descendsFrom } from '../engine/evolution.ts'
import { legacyIvs } from '../engine/stats.ts'
import type { Species } from '../engine/types.ts'
import type { FirebaseAuthProvider } from './index.ts'
import type { gameSession } from '../host/game.ts'
import { relayBaseUrl } from './config.ts'
import type { TransportOptions } from './relay.ts'
import type { SaveHost } from '../save/local.ts'
import { dayOf, slotOf, issueBatchLimit, validReceipt, validSeed, type Birth, type SeedBook } from '../engine/receipt-types.ts'

export function receiptSync(
  provider: FirebaseAuthProvider,
  deviceId: () => Promise<string>,
  catalog: Species[],
  storage: Pick<SaveHost['storage'], 'get' | 'set'>,
  account: () => string | null,
  online: () => boolean,
  options: TransportOptions = {}
) {
  let cached: SeedBook | undefined, refreshing: Promise<void> | undefined, issuing: Promise<void> | undefined
  let retryAt = 0,
    failures = 0
  const lifetime = new AbortController()
  const cacheKey = 'pokemon.receipts.grants.v1'
  const seedBook = () => (cached?.owner === account() ? cached : undefined)
  const validBook = (b: SeedBook | undefined) =>
    b &&
    typeof b.owner === 'string' &&
    Number.isSafeInteger(b.firstSlot) &&
    Number.isSafeInteger(b.day) &&
    Array.isArray(b.slots) &&
    b.slots.length === 20 &&
    b.slots.every(validSeed) &&
    validSeed(b.starter) &&
    validSeed(b.firstEgg) &&
    Array.isArray(b.eggs) &&
    b.eggs.length <= 10 &&
    b.eggs.every(validSeed)
  async function post<T>(owner: string, path: string, body: object) {
    if (!online() || owner !== account() || owner !== provider.uid()) throw Error('receipt_account_changed')
    const [token, device] = await Promise.all([provider.idToken(), deviceId()])
    const r = await (options.fetch ?? fetch)(new URL('/receipts/' + path, options.baseUrl ?? relayBaseUrl), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(12000)]),
      headers: { Authorization: 'Bearer ' + token, 'X-Device-Id': device, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    if (!r.ok || owner !== account() || !online()) throw Error('receipts_unavailable')
    return (await r.json()) as T
  }
  async function refresh() {
    const owner = account(),
      now = Date.now(),
      current = seedBook()
    if (!online() || !owner || (current && slotOf(now) < current.firstSlot + 19 && dayOf(now) === current.day))
      return
    const grants = await post<Omit<SeedBook, 'eggs'>>(owner, 'seeds', {})
    const eggs = await post<Pick<SeedBook, 'day' | 'eggs'>>(owner, 'eggs', {})
    const b = { ...grants, ...eggs }
    if (owner === account() && b.owner === owner && validBook(b)) {
      cached = b
      await storage.set(cacheKey, JSON.stringify(b))
    }
  }
  type Session = Pick<ReturnType<typeof gameSession>, 'open' | 'multiplayerWrite'>
  async function flush(session: Session) {
    const owner = account()
    if (!owner || !online()) return
    const game = await session.open()
    const queued = Object.values(game.box).filter((p) => p.pendingBirth?.source.owner === owner && !p.receipt)
    for (let i = 0; i < queued.length; i += issueBatchLimit) {
      const batch = queued.slice(i, i + issueBatchLimit)
      const { results } = await post<{ results: { receipt?: string; error?: string }[] }>(owner, 'issue', {
        entries: batch.map((p) => p.pendingBirth)
      })
      if (
        results.length !== batch.length ||
        results.some(
          (r) =>
            !validReceipt(r.receipt) &&
            !['invalid_birth', 'birth_mismatch', 'invalid_grant'].includes(r.error ?? '')
        )
      )
        throw Error('invalid_receipts')
      await session.multiplayerWrite(owner, lifetime.signal, (g) => {
        const next = structuredClone(g)
        for (const [j, p] of batch.entries()) {
          const live = next.box[p.uid]
          if (!live?.pendingBirth || !isDeepStrictEqual(live.pendingBirth, p.pendingBirth)) continue
          if (results[j].receipt) live.receipt = results[j].receipt
          delete live.pendingBirth
        }
        return next
      })
    }
    if (game.legacyReceiptsFor === owner || !game.starterId) return
    let after: string | null = ''
    do {
      const reply: { data: { local: string; at: number; birth: Birth; receipt: string }[]; after: string | null } =
        await post(owner, 'legacy', { after })
      if (
        !Array.isArray(reply.data) ||
        reply.data.length > 5 ||
        reply.data.some((r) => !validReceipt(r.receipt)) ||
        (reply.after !== null && (typeof reply.after !== 'string' || reply.after <= after!))
      )
        throw Error('invalid_manifest')
      await session.multiplayerWrite(owner, lifetime.signal, (g) => {
        const next = structuredClone(g)
        for (const r of reply.data) {
          const p = next.box[r.local]
          if (
            !p ||
            p.receipt ||
            p.pendingBirth ||
            p.caughtAt !== r.at ||
            !!p.shiny !== r.birth.shiny ||
            !descendsFrom(catalog, [r.birth.speciesId, r.birth.form ?? null], p)
          )
            continue
          const ivs = p.ivs ?? legacyIvs(p)
          if (r.birth.ivs.every((v, i) => ivs[i] === ((p.capMask ?? 0) & (1 << i) ? 31 : v))) p.receipt = r.receipt
        }
        if (reply.after === null) next.legacyReceiptsFor = owner
        return next
      })
      after = reply.after
    } while (after)
  }
  return {
    seedBook,
    async restore() {
      const raw = await storage.get(cacheKey)
      if (typeof raw === 'string') {
        const b = JSON.parse(raw)
        if (validBook(b)) cached = b
      }
    },
    refresh: () =>
      (refreshing ??= refresh().finally(() => {
        refreshing = undefined
      })),
    retryDue: () => online() && retryAt > 0 && Date.now() >= retryAt,
    flush: (s: Session) =>
      (issuing ??= flush(s)
        .then(
          () => {
            retryAt = 0
            failures = 0
          },
          (error) => {
            retryAt = Date.now() + Math.min(1800000, 60000 * 2 ** Math.min(failures++, 5))
            throw error
          }
        )
        .finally(() => {
          issuing = undefined
        })),
    close: () => lifetime.abort()
  }
}
