// Node 24. Install the locked dependencies in server/ (or set RECEIPT_SERVER_DIR).
// node scripts/receipt-cpu-benchmark.mjs [--workerd]
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { cpus } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const requireServer = createRequire(resolve(process.env.RECEIPT_SERVER_DIR || resolve(root, 'server'), 'package.json'))
const workerd = process.argv.includes('--workerd')
const samples = 41
const sizes = [1, 2, 5, 10, 30, 60]

// Compile two benchmark-only copies of the production functions. Leave the
// reference functions intact. Fail immediately if the extension points move.
function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Check benchmark hook: ' + from)
  return source.replace(from, to)
}
function section(source, start, end) {
  const begin = source.indexOf(start), limit = source.indexOf(end, begin)
  if (begin < 0 || limit < begin) throw Error('Check benchmark function: ' + start)
  return source.slice(begin, limit).trimEnd()
}
function benchmarkOdds(input) {
  const source = input.replaceAll('\r\n', '\n')
  let draw = section(source, 'export function drawWildPokemon(', '// Integrate the very same draw')
  draw = replaceOnce(draw, 'drawWildPokemon(', 'drawWildForBenchmark(')
  draw = replaceOnce(draw, 'active = activeEvent(now))', 'active, table)')
  draw = replaceOnce(draw, 'encounterDrawOdds(state, catalog, now, level, active)', 'table(level)')
  let odds = section(source, 'export function encounterDrawOdds(', 'function maxWildLevel(')
  odds = replaceOnce(odds, 'encounterDrawOdds(', 'oddsForBenchmark(')
  odds = replaceOnce(odds, 'active = activeEvent(now))', 'active, weightFunction, staticForm)')
  const perRow = section(odds, '    const weightFor = ', '    const base = ')
  odds = replaceOnce(odds, perRow, '')
  odds = replaceOnce(odds, '  let ordinary = 0', '  const weightFor = weightFunction(weights, env.weather, slot, bigTask, season, active?.event, state.bugBoostUntil > now)\n  let ordinary = 0')
  odds = replaceOnce(odds, 'formOf(species, form.name)', 'staticForm(species, form.name)')
  return [source, draw, odds].join('\n')
}

async function bundle() {
  const { build } = requireServer('esbuild')
  const { outputFiles } = await build({
    absWorkingDir: root, entryPoints: ['scripts/receipt-replay-fixture.mjs'], write: false,
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', tsconfigRaw: {},
    plugins: [{ name: 'odds-benchmark', setup(builder) {
      builder.onLoad({ filter: /[\\/]engine[\\/]odds\.ts$/ }, async ({ path }) => ({
        contents: benchmarkOdds(await readFile(path, 'utf8')), resolveDir: dirname(path), loader: 'ts',
      }))
    } }],
  })
  return outputFiles[0].text
}

async function localWorker(source) {
  const { Miniflare } = requireServer('miniflare')
  const mf = new Miniflare({
    modules: true, compatibilityDate: '2026-01-28', host: '127.0.0.1',
    unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
    outboundService: () => { throw Error('Offline benchmark') },
    script: source + `
      export default { async fetch(request) {
        const command = await request.json()
        return Response.json(command === 'init' ? await initialize() : await batch(...command))
      } }
    `,
  })
  const address = await mf.unsafeGetDirectURL()
  async function call(body) {
    const res = await fetch(address, { method: 'POST', body: JSON.stringify(body) })
    if (!res.ok) throw Error(await res.text())
    return res.json()
  }
  return { initialize: () => call('init'), batch: (...args) => call(args), close: () => mf.dispose() }
}

// Linux exposes a nanosecond-resolution CPU clock for an entire process,
// including its threads. Read only the workerd descendant of this Miniflare.
// The reader is outside the Worker and never consumes its CPU allowance.
async function workerdClock() {
  const children = (await readFile('/proc/' + process.pid + '/task/' + process.pid + '/children', 'utf8')).trim().split(/\s+/).filter(Boolean)
  const matches = []
  for (const pid of children) {
    if ((await readFile('/proc/' + pid + '/comm', 'utf8')).trim() === 'workerd') matches.push(pid)
  }
  if (matches.length !== 1) throw Error('Expected one workerd child, found ' + matches.length)
  const reader = spawn('python3', ['-u', '-c', [
    'import ctypes, sys, time',
    'clock = ctypes.c_int()',
    'error = ctypes.CDLL(None).clock_getcpuclockid(int(sys.argv[1]), ctypes.byref(clock))',
    'if error: raise OSError(error, "workerd process CPU clock")',
    'for line in sys.stdin: print(time.clock_gettime_ns(clock.value))',
  ].join('\n'), matches[0]], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: reader.stdout })[Symbol.asyncIterator]()
  return {
    async now() {
      reader.stdin.write('\n')
      const { value, done } = await lines.next()
      if (done) throw Error('workerd CPU clock unavailable')
      return Number(value) / 1e6
    },
    close() { reader.stdin.end() },
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(p * sorted.length) - 1]
}
const source = await bundle()
const runtime = workerd ? await localWorker(source)
  : await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
let clock
try {
  const coverage = await runtime.initialize()
  if (workerd && process.platform === 'linux') clock = await workerdClock()
  console.log(JSON.stringify({ node: process.version, platform: process.platform, cpu: cpus()[0].model,
    runtime: workerd ? 'local workerd ' + requireServer('workerd/package.json').version : 'Node',
    metric: workerd ? clock ? 'workerd process CPU' : 'external dispatch wall' : 'Node process CPU',
    samples, ...coverage }))
  console.log('profile mode N repeats median_ms p95_ms checksum')
  if (clock) {
    const empty = []
    for (let j = 0; j < samples; j++) {
      const before = await clock.now()
      await runtime.batch('repeat', 'full', 0, j)
      empty.push((await clock.now()) - before)
    }
    console.log('empty full 0 1', percentile(empty, .5).toFixed(3), percentile(empty, .95).toFixed(3), 0)
  }
  for (const profile of ['repeat', 'churn']) {
    for (const size of sizes) {
      const trials = []
      for (const mode of ['full', 'cache', 'traits']) {
        const warm = performance.now()
        for (let i = 0; i < 8; i++) await runtime.batch(profile, mode, size, i)
        const warmMs = (performance.now() - warm) / 8
        // Windows process CPU counters tick at ~15.6 ms. Aggregate independent
        // requests there. Unix CPU and external workerd wall use single batches.
        const repeats = !workerd && process.platform === 'win32' ? Math.max(1, Math.ceil(130 / warmMs)) : 1
        trials.push({ mode, repeats, values: [], checksum: 0 })
      }
      // Rotate strategies within each sample to distribute warm-up and host load.
      for (let j = 0; j < samples; j++) {
        for (let i = 0; i < trials.length; i++) {
          const trial = trials[(i + j) % trials.length]
          const start = clock ? await clock.now() : performance.now(), cpu = process.cpuUsage()
          for (let n = 0; n < trial.repeats; n++) {
            const result = await runtime.batch(profile, trial.mode, size, (j * 7 + n) % coverage.fixturesPerProfile)
            if (!n) trial.checksum = (Math.imul(trial.checksum, 31) + result) | 0
          }
          const delta = process.cpuUsage(cpu)
          const elapsed = clock ? (await clock.now()) - start : workerd ? performance.now() - start : (delta.user + delta.system) / 1000
          trial.values.push(elapsed / trial.repeats)
        }
      }
      for (const { mode, repeats, values, checksum } of trials) {
        console.log(profile, mode, size, repeats, percentile(values, .5).toFixed(3), percentile(values, .95).toFixed(3), checksum)
      }
      if (new Set(trials.map(t => t.checksum)).size !== 1) throw Error('Timed results differ')
    }
  }
} finally {
  clock?.close()
  await runtime.close?.()
}
