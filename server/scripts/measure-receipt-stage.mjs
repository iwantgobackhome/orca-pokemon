// Node 24. Explicit opt-in: creates and deletes one isolated workers.dev Worker.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

if (process.argv[2] !== '--run') throw Error('Pass --run to create, measure and delete a temporary test Worker.')
const root = fileURLToPath(new URL('../../', import.meta.url))
const req = createRequire(resolve(process.env.RECEIPT_SERVER_DIR || join(root, 'server'), 'package.json'))
const cli = join(req.resolve('wrangler/package.json'), '..', 'bin', 'wrangler.js')
const { build } = req('esbuild')
const id = randomBytes(5).toString('hex'),
  name = 'orca-pokemon-relay-cpu-test-' + id
const dir = await mkdtemp(join(tmpdir(), 'orca-receipt-stage-')),
  config = join(dir, 'wrangler.json')
const token = randomBytes(32).toString('hex')
const bindings = { FIREBASE_PROJECT_ID: 'receipt-cpu-staging', RECEIPT_KEY: randomBytes(32).toString('hex') }
const publicVars = { FIREBASE_PROJECT_ID: bindings.FIREBASE_PROJECT_ID, RECEIPT_CPU_BENCHMARK: 'enabled' }
const opts = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  external: ['node:*'],
  tsconfigRaw: {},
  write: false
}
const summary = {
  name,
  started: new Date().toISOString(),
  targetPerSize: 21,
  observability: true,
  cron: [],
  durableObjects: [],
  versions: [],
  requests: [],
  deleted: false
}
const report = join(dir, 'results.json')
const safe = (s) =>
  s
    .replaceAll(token, '[redacted]')
    .replaceAll(bindings.RECEIPT_KEY, '[redacted]')
    .replace(/Bearer\s+[^\s",]+/gi, 'Bearer [redacted]')
    .replace(/\x1b\[[\d;]*m/g, '')
const command = (args) =>
  spawn(process.execPath, [cli, ...args], {
    cwd: dir,
    windowsHide: true,
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    stdio: ['pipe', 'pipe', 'pipe']
  })
async function wrangler(args, input) {
  const child = command(args)
  let text = ''
  child.stdout.on('data', (d) => {
    text += d
  })
  child.stderr.on('data', (d) => {
    text += d
  })
  const exited = new Promise((ok, fail) => {
    child.once('error', fail)
    child.once('close', (code) => ok({ code, text: safe(text) }))
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  return exited
}
const absent = (r) =>
  r.code !== 0 &&
  /(?:script|worker|service).{0,100}(?:not found|does not exist)|\b1000[79]\b|\b10090\b/i.test(r.text) &&
  !/authentication error|unauthenticated|unauthorized|forbidden/i.test(r.text)
const common = ['--config', config]
const info = () => wrangler(['deployments', 'list', ...common, '--name', name, '--json'])
function requireOK(result, operation) {
  if (result.code !== 0) throw Error(operation + ' failed: ' + result.text.slice(-1800))
  return result.text
}
async function save() {
  await writeFile(report, JSON.stringify(summary, null, 2))
}
let interrupted = false
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { interrupted = true })
function checkRun() { if (interrupted) throw Error('Measurement interrupted') }
let limit = true
async function writeConfig() {
  await writeFile(
    config,
    JSON.stringify(
      {
        name,
        main: 'worker.mjs',
        compatibility_date: '2026-01-28',
        compatibility_flags: ['nodejs_compat'],
        workers_dev: true,
        preview_urls: false,
        triggers: { crons: [] },
        observability: { enabled: true, head_sampling_rate: 1 },
        vars: publicVars,
        ...(limit ? { limits: { cpu_ms: 10 } } : {})
      },
      null,
      2
    )
  )
}
const {
  outputFiles: [driver]
} = await build({
  ...opts,
  stdin: {
    resolveDir: root,
    contents:
      "export {workload} from './scripts/receipt-replay-fixture.mjs';export {issueBirth} from './server/src/receipts'"
  }
})
const fixture = await import('data:text/javascript;base64,' + Buffer.from(driver.text).toString('base64'))
const rows = fixture.workload(bindings).churn
const expected = await Promise.all(
  rows.map((row) => fixture.issueBirth(bindings, 'benchmark-trainer', row, Date.now(), new Map()))
)
const {
  outputFiles: [app]
} = await build({
  ...opts,
  stdin: {
    resolveDir: root,
    contents:
      "import {stageWorker} from './server/bench/cpu-worker';export default stageWorker('__STAGE_REVISION__')"
  }
})
assert.equal(app.text.split('__STAGE_REVISION__').length, 2)
let origin,
  tail,
  latestTailError = '',
  created = false,
  attempted = false,
  owned = false
const traces = new Map()
async function deploy(revision) {
  checkRun()
  await writeFile(join(dir, 'worker.mjs'), app.text.replace('__STAGE_REVISION__', revision))
  const args = ['deploy', ...common, '--name', name, '--no-bundle']
  attempted = true
  let result = await wrangler(args)
  if (limit && result.code !== 0 && /free plan|free tier/i.test(result.text) && /cpu|limits/i.test(result.text)) {
    limit = false
    summary.limit = 'Workers Free default'
    await writeConfig()
    result = await wrangler(args)
  }
  const out = requireOK(result, 'isolated deploy')
  created = true
  const url = out
    .match(/https:\/\/[^\s)]+\.workers\.dev/gi)
    ?.find((value) => new URL(value).hostname.startsWith(name + '.'))
  if (!url) throw Error('No test workers.dev origin in deployment output')
  if (origin && origin !== new URL(url).origin) throw Error('Unexpected test origin change')
  origin = new URL(url).origin
  summary.origin = origin
  summary.limit ??= 'explicit 10 ms'
  summary.versions.push({ revision, versionId: out.match(/Version ID:\s*([0-9a-f-]{36})/i)?.[1] ?? null })
}
function startTail() {
  tail = command(['tail', name, ...common, '--format', 'json'])
  tail.stdin.end()
  let chunk = ''
  createInterface({ input: tail.stdout }).on('line', (line) => {
    if (!chunk && !line.trimStart().startsWith('{')) return
    chunk += line + '\n'
    if (!/^\s*}\s*$/.test(line) && !line.trimEnd().endsWith('}')) return
    let event
    try {
      event = JSON.parse(chunk)
    } catch {
      if (chunk.length > 1e6) chunk = ''
      return
    }
    chunk = ''
    const url = event?.event?.request?.url ?? event?.$workers?.event?.request?.url
    if (typeof url !== 'string') return
    const parsed = new URL(url)
    if (!origin || parsed.origin !== origin || !parsed.pathname.startsWith('/__receipt_cpu/')) return
    const cpu = event.cpuTime ?? event.cpuTimeMs ?? event.$workers?.cpuTimeMs
    const wall = event.wallTime ?? event.wallTimeMs ?? event.$workers?.wallTimeMs
    traces.set(parsed.pathname, {
      outcome: event.outcome ?? event.$workers?.outcome ?? null,
      cpuMs: typeof cpu === 'number' && Number.isFinite(cpu) ? cpu : null,
      wallMs: typeof wall === 'number' && Number.isFinite(wall) ? wall : null,
      fields: Object.keys(event)
        .filter((k) => !k.startsWith('_'))
        .sort()
    })
  })
  tail.stderr.on('data', (d) => {
    latestTailError = safe(String(d)).slice(-450)
  })
}
async function sample(revision, n, label, offset) {
  checkRun()
  assert(origin && new URL(origin).hostname.startsWith(name + '.'))
  const path = '/__receipt_cpu/' + revision + '/' + label + '-' + randomUUID().slice(0, 8)
  const members = Array.from({ length: n }, (_, j) => (offset + j) % rows.length)
  const res = await fetch(origin + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + token, 'X-Device-Id': 'cpu-test-pc', 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries: members.map((i) => rows[i]) })
  })
  const ordinalText = res.headers.get('x-receipt-ordinal'),
    ordinal = ordinalText === null ? null : Number(ordinalText)
  const record = {
    path,
    n,
    status: res.status,
    ray: res.headers.get('cf-ray'),
    revision: res.headers.get('x-receipt-revision'),
    isolate: res.headers.get('x-receipt-isolate'),
    ordinal,
    ok: false
  }
  summary.requests.push(record)
  if (res.status === 404) {
    await res.arrayBuffer()
    return record
  }
  if (res.ok) {
    const body = await res.json()
    record.ok =
      record.revision === revision &&
      Number.isInteger(ordinal) &&
      ordinal >= 1 &&
      members.every((member, j) => body.results?.[j]?.receipt === expected[member]) &&
      body.results.length === n
    if (!record.ok) throw Error('Invalid fixture reply for ' + path)
  } else {
    await res.arrayBuffer()
  }
  return record
}
async function waitForTrace(path, timeout = 20000) {
  const stop = Date.now() + timeout
  while (Date.now() < stop) {
    checkRun()
    if (traces.has(path)) return traces.get(path)
    if (tail.exitCode !== null) throw Error('Tail closed: ' + latestTailError)
    await wait(250)
  }
}
async function activeSample(rev, n, label, offset) {
  const stop = Date.now() + 60000
  do {
    const record = await sample(rev, n, label, offset)
    if (record.status !== 404) return record
    await wait(900)
  } while (Date.now() < stop)
  throw Error('New test revision did not become reachable')
}
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]
function statistics() {
  const groups = []
  for (const n of [1, 2])
    for (const state of ['cold', 'warm']) {
      const list = summary.requests.filter((s) => s.measured && s.n === n && s.state === state)
      const values = list.map((s) => s.trace?.cpuMs).filter((x) => typeof x === 'number')
      groups.push({
        n,
        state,
        samples: list.length,
        traced: list.filter((s) => s.trace?.outcome).length,
        cpuSamples: values.length,
        p50: values.length ? percentile(values, 0.5) : null,
        p95: values.length ? percentile(values, 0.95) : null,
        exceededCpu: list.filter((s) => s.trace?.outcome === 'exceededCpu').length
      })
    }
  return groups
}
try {
  await writeConfig()
  assert(/^orca-pokemon-relay-cpu-test-[0-9a-f]{10}$/.test(name))
  const prior = await info()
  if (!absent(prior)) throw Error('Test name not confirmed unused: ' + prior.text.slice(-600))
  owned = true
  console.log('Temporary worker', name, 'sanitized report', report)
  await deploy('probe-' + id)
  for (const [key, value] of [
    ['RECEIPT_KEY', bindings.RECEIPT_KEY],
    ['BENCH_TOKEN', token]
  ])
    requireOK(await wrangler(['secret', 'put', key, ...common, '--name', name], value), 'staging secret ' + key)
  summary.secretNames = ['RECEIPT_KEY', 'BENCH_TOKEN']
  startTail()
  let preview
  for (let i = 0; i < 10 && !preview; i++) {
    const p = await activeSample('probe-' + id, 1, 'tail-probe-' + i, i)
    if (!p.ok) throw Error('Test probe returned HTTP ' + p.status)
    preview = await waitForTrace(p.path, 3500)
  }
  if (!preview?.outcome) throw Error('Authenticated test trace unavailable: ' + latestTailError)
  summary.probe = preview
  console.log('Tail probe', JSON.stringify(preview))
  await save()
  const cold = { 1: 0, 2: 0 }
  for (let round = 0; round < 58 && Math.min(cold[1], cold[2]) < summary.targetPerSize; round++) {
    const n = cold[1] <= cold[2] ? 1 : 2,
      revision = 'r' + round + '-' + id
    await deploy(revision)
    for (let i = 0; i < 6; i++) {
      const record = await activeSample(revision, n, 'b' + n + '-q' + i, round * 7 + i)
      record.measured = true
      record.state = record.ordinal === 1 ? 'cold' : record.ordinal > 1 ? 'warm' : 'unclassified'
      if (record.ok && record.state === 'cold') cold[n]++
      if (!record.ok) {
        const event = await waitForTrace(record.path)
        if (event?.outcome !== 'exceededCpu')
          throw Error('Test failure ' + record.status + ' ' + (event?.outcome ?? 'no trace'))
      }
    }
    // Give the last request's tail record time to arrive before changing the live version.
    await waitForTrace(summary.requests.at(-1).path, 5000)
    if (round % 5 === 0) console.log('Measured rounds', round + 1, 'confirmed cold', JSON.stringify(cold))
    await save()
  }
  if (Math.min(cold[1], cold[2]) < summary.targetPerSize) throw Error('Insufficient confirmed fresh isolates')
  const deadline = Date.now() + 30000
  while (summary.requests.some((r) => r.measured && !traces.has(r.path)) && Date.now() < deadline) await wait(300)
} catch (error) {
  summary.failure = safe(error.message)
  console.error(summary.failure)
  process.exitCode = 1
} finally {
  if (tail) tail.kill()
  for (const r of summary.requests) r.trace = traces.get(r.path) ?? null
  summary.groups = statistics()
  summary.missingTraces = summary.requests.filter((r) => r.measured && !r.trace?.outcome).length
  summary.exceededCpuAll = [...traces.values()].filter((r) => r.outcome === 'exceededCpu').length
  summary.unclassified = summary.requests.filter((r) => r.measured && r.state === 'unclassified').length
  if (summary.missingTraces) process.exitCode = 1
  try {
    if (owned && attempted) {
      const beforeDelete = await info()
      if (beforeDelete.code === 0 || created)
        requireOK(await wrangler(['delete', name, ...common, '--force']), 'temporary worker deletion')
      const gone = await info()
      summary.deleted = absent(gone)
      if (!summary.deleted) throw Error('Deletion not confirmed by deployments API: ' + gone.text.slice(-550))
    }
  } catch (e) {
    summary.cleanupFailure = safe(e.message)
    console.error(summary.cleanupFailure)
    process.exitCode = 1
  }
  summary.finished = new Date().toISOString()
  await save()
  console.log(
    JSON.stringify({
      name,
      report,
      deleted: summary.deleted,
      groups: summary.groups,
      exceededCpuAll: summary.exceededCpuAll,
      missingTraces: summary.missingTraces
    })
  )
}
