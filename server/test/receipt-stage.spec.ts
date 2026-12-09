import { env } from 'cloudflare:test'
import { expect, it } from 'vitest'
import { createWorker } from '../src/index'
import { stageProject, stageWorker } from '../bench/cpu-worker'

it('serves the CPU probe only in an explicitly enabled staging entry point', async () => {
  const token = 'ac'.repeat(32),
    ctx = {} as ExecutionContext
  const bindings = {
    ...env,
    FIREBASE_PROJECT_ID: stageProject,
    RECEIPT_KEY: 'bd'.repeat(32),
    RECEIPT_CPU_BENCHMARK: 'enabled',
    BENCH_TOKEN: token
  }
  const request = (
    path = '/__receipt_cpu/test/first',
    secret = token
  ): Request<unknown, IncomingRequestCfProperties> =>
    new Request('https://example.invalid' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret, 'X-Device-Id': 'cpu-test-pc' },
      body: '{"entries":[]}'
    })
  const production = createWorker(async () => {
    throw Error('unexpected authentication')
  })
  expect((await production.fetch!(request(), bindings, ctx)).status).toBe(404)
  const stage = stageWorker('test')
  expect((await stage.fetch!(request(), { ...bindings, RECEIPT_CPU_BENCHMARK: 'off' }, ctx)).status).toBe(404)
  expect(
    (await stage.fetch!(request(), { ...bindings, FIREBASE_PROJECT_ID: 'different-project' }, ctx)).status
  ).toBe(404)
  expect((await stage.fetch!(request('/__receipt_cpu/test/first', 'ab'.repeat(32)), bindings, ctx)).status).toBe(
    404
  )
  expect((await stage.fetch!(request('/receipts/issue'), bindings, ctx)).status).toBe(404)
  const response = await stage.fetch!(request(), bindings, ctx)
  expect(response.headers.get('X-Receipt-Revision')).toBe('test')
  expect(response.headers.get('X-Receipt-Ordinal')).toBe('5')
  expect(await response.json()).toMatchObject({ code: 'invalid_batch' })
})
