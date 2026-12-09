// Only the isolated CPU benchmark bundles this entry point.
import { timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createWorker } from '../src/index'
import type { Env } from '../src/socket'
import { validSeed } from '../../src/engine/receipt-types'

export const stageProject = 'receipt-cpu-staging'
export const fixtureOwner = 'benchmark-trainer'
type StageEnv = Env & { RECEIPT_CPU_BENCHMARK?: string; BENCH_TOKEN?: string }

export function stageWorker(revision: string): ExportedHandler<StageEnv> {
  // The only forwarded path is /receipts/issue. Its JWT/device I/O is replaced
  // with a fixed synthetic identity. The entire issuance handler is shared.
  const issuance = createWorker(
    async () => ({ uid: fixtureOwner, expires: Date.now() + 60000 }),
    undefined,
    async () => {}
  )
  let requests = 0
  let firstRay: string | undefined
  return {
    async fetch(request, env, ctx) {
      const ordinal = ++requests
      firstRay ??= request.headers.get('cf-ray') ?? crypto.randomUUID()
      const path = new URL(request.url).pathname
      const route = /^\/__receipt_cpu\/([a-z0-9-]{1,48})\/([a-z0-9-]{1,80})$/.exec(path)
      if (
        env.RECEIPT_CPU_BENCHMARK !== 'enabled' ||
        env.FIREBASE_PROJECT_ID !== stageProject ||
        !validSeed(env.BENCH_TOKEN) ||
        !validSeed(env.RECEIPT_KEY) ||
        request.method !== 'POST' ||
        !route ||
        route[1] !== revision
      )
        return new Response(null, { status: 404 })
      const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
      if (!token || !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(env.BENCH_TOKEN, 'hex'))) {
        return new Response(null, { status: 404 })
      }
      const forwarded = new Request(new URL('/receipts/issue', request.url), request)
      const response = await issuance.fetch!(forwarded, env, ctx)
      const result = new Response(response.body, response)
      result.headers.set('X-Receipt-Ordinal', String(ordinal))
      result.headers.set('X-Receipt-Isolate', firstRay)
      result.headers.set('X-Receipt-Revision', revision)
      return result
    }
  }
}
