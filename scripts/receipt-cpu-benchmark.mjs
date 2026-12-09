// Node 24, server/package-lock.json. Run --workerd on Linux for process CPU.
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { generateKeyPairSync, sign } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url)),
  worker = process.argv.includes('--workerd')
const req = createRequire(resolve(process.env.RECEIPT_SERVER_DIR || resolve(root, 'server'), 'package.json'))
const { build } = req('esbuild')
const buildOptions = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  external: ['node:*'],
  tsconfigRaw: {},
  write: false
}
const { outputFiles } = await build({ ...buildOptions, entryPoints: ['scripts/receipt-replay-fixture.mjs'] })
const code = outputFiles[0].text
const fixture = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = {
  ...fixture.bindings,
  PUBLIC_JWK: JSON.stringify({ ...publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256' })
}
const now = Math.floor(Date.now() / 1000),
  base64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const prefix =
  base64({ kid: 'local', alg: 'RS256' }) +
  '.' +
  base64({
    sub: 'benchmark-trainer',
    aud: env.FIREBASE_PROJECT_ID,
    iss: 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID,
    iat: now,
    auth_time: now,
    exp: now + 3600,
    email_verified: true
  })
const jwt = prefix + '.' + sign('RSA-SHA256', Buffer.from(prefix), privateKey).toString('base64url')
const profiles = fixture.workload()
// Linux exposes a nanosecond-resolution CPU clock for an entire process,
// including its threads. Read only the workerd descendant of this Miniflare.
// The reader is outside the Worker and never consumes its CPU allowance.
async function workerdClock() {
  const children = (await readFile('/proc/' + process.pid + '/task/' + process.pid + '/children', 'utf8'))
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const matches = []
  for (const pid of children) {
    if ((await readFile('/proc/' + pid + '/comm', 'utf8')).trim() === 'workerd') matches.push(pid)
  }
  if (matches.length !== 1) throw Error('Expected one workerd child, found ' + matches.length)
  const reader = spawn(
    'python3',
    [
      '-u',
      '-c',
      [
        'import ctypes, sys, time',
        'clock = ctypes.c_int()',
        'error = ctypes.CDLL(None).clock_getcpuclockid(int(sys.argv[1]), ctypes.byref(clock))',
        'if error: raise OSError(error, "workerd process CPU clock")',
        'for line in sys.stdin: print(time.clock_gettime_ns(clock.value))'
      ].join('\n'),
      matches[0]
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const lines = createInterface({ input: reader.stdout })[Symbol.asyncIterator]()
  return {
    async now() {
      reader.stdin.write('\n')
      const { value, done } = await lines.next()
      if (done) throw Error('workerd CPU clock unavailable')
      return Number(value) / 1e6
    },
    close() {
      reader.stdin.end()
    }
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(p * sorted.length) - 1]
}

let mf, clock
let target = 'http://localhost/receipts/issue'
if (worker) {
  const { Miniflare } = req('miniflare')
  const {
    outputFiles: [entry]
  } = await build({
    ...buildOptions,
    stdin: {
      resolveDir: root,
      contents:
        "export {default} from './scripts/receipt-replay-fixture.mjs'; export {Lobby,Room,Ownership} from './server/src/index'"
    }
  })
  mf = new Miniflare({
    modules: true,
    script: entry.text,
    compatibilityDate: '2026-01-28',
    compatibilityFlags: ['nodejs_compat'],
    host: '127.0.0.1',
    bindings: env,
    unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
    outboundService: () => {
      throw Error('Offline benchmark')
    }
  })
  target = new URL('/receipts/issue', await mf.unsafeGetDirectURL()).href
  if (process.platform === 'linux') clock = await workerdClock()
}
async function send(entries) {
  const request = new Request(target, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + jwt, 'X-Device-Id': 'bench-pc', 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries })
  })
  const response = await (worker ? fetch(request) : fixture.default.fetch(request, env, {}))
  const reply = await response.json()
  if (!response.ok || reply.results?.length !== entries.length || reply.results.some((r) => !r.receipt))
    throw Error('Receipt request failed: ' + JSON.stringify(reply))
}
try {
  console.log(
    JSON.stringify({
      engine: worker ? 'workerd ' + req('workerd/package.json').version : process.version,
      platform: process.platform,
      metric: clock ? 'workerd process CPU ms' : worker ? 'loopback wall ms' : 'Node process CPU ms',
      samples: process.argv.includes('--first-only') ? 1 : 61
    })
  )
  if (worker && process.argv.includes('--prime-health')) {
    const start = clock ? await clock.now() : performance.now()
    const res = await fetch(new URL('/health', target))
    if (!res.ok || (await res.json()).protocol !== 4) throw Error('Health probe failed')
    console.log('first health request', ((clock ? await clock.now() : performance.now()) - start).toFixed(3))
  }
  const firstTime = clock ? await clock.now() : performance.now(),
    firstCpu = process.cpuUsage()
  await send(profiles.churn.slice(0, 5))
  const delta = process.cpuUsage(firstCpu)
  console.log(
    'first authenticated batch of 5',
    (clock
      ? (await clock.now()) - firstTime
      : worker
        ? performance.now() - firstTime
        : (delta.user + delta.system) / 1000
    ).toFixed(3)
  )
  const modes = process.argv.includes('--first-only') ? [] : Object.entries(profiles)
  if (modes.length) console.log('input batch median_ms p95_ms')
  for (const [mode, rows] of modes) {
    for (const n of [1, 2, 5]) {
      const samples = []
      for (let j = -10; j < 61; j++) {
        const index = ((j + 10) * 7) % rows.length,
          entries = Array.from({ length: n }, (_, i) => rows[(i + index) % rows.length])
        const before = clock ? await clock.now() : performance.now(),
          cpu = process.cpuUsage()
        await send(entries)
        const delta = process.cpuUsage(cpu)
        const ms = clock
          ? (await clock.now()) - before
          : worker
            ? performance.now() - before
            : (delta.user + delta.system) / 1000
        if (j >= 0) samples.push(ms)
      }
      console.log(mode, n, percentile(samples, 0.5).toFixed(3), percentile(samples, 0.95).toFixed(3))
    }
  }
} finally {
  clock?.close()
  await mf?.dispose()
}
