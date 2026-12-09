// Linux/workerd only. See docs/receipts-design.md for the two-pass procedure.
import { workerdClock } from './receipt-process-clock.mjs'
import assert from 'node:assert/strict'
import { issueBatchLimit } from '../src/engine/receipt-types.ts'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { generateKeyPairSync, sign } from 'node:crypto'

const root = resolve(fileURLToPath(new URL('../', import.meta.url)))
const split = process.argv.includes('--split')
const requireServer = createRequire(
  resolve(process.env.RECEIPT_SERVER_DIR ?? resolve(root, 'server'), 'package.json')
)
const { build } = requireServer('esbuild'),
  { Miniflare } = requireServer('miniflare')
const phases = process.argv.includes('--phases')
const count = Number(process.env.RECEIPT_SAMPLES ?? 31)
const batches = (process.env.RECEIPT_BATCHES ?? '1,2').split(',').map(Number)
const library = process.env.RECEIPT_CLOCK_SO
assert(
  process.platform === 'linux' &&
    library &&
    Number.isInteger(count) &&
    count > 0 &&
    batches.every((n) => Number.isInteger(n) && n >= 1 && n <= issueBatchLimit)
)
const options = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  external: ['node:*'],
  tsconfigRaw: {},
  write: false
}
const fixtureEntry = 'scripts/receipt-replay-fixture.mjs'
const fixedTime = Math.floor(Date.now() / 86400000) * 86400000
const fixtureFile = await readFile(resolve(root, fixtureEntry), 'utf8')
const {
  outputFiles: [client]
} = await build({
  ...options,
  stdin: {
    resolveDir: resolve(root, 'scripts'),
    contents: fixtureFile.replace('slotOf(Date.now())', 'slotOf(' + fixedTime + ')')
  }
})
const fixture = await import('data:text/javascript;base64,' + Buffer.from(client.text).toString('base64'))
const rows = fixture.workload().churn
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256' }
const project = fixture.bindings.FIREBASE_PROJECT_ID,
  now = Math.floor(Date.now() / 1000)
const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const prefix =
  encode({ alg: 'RS256', kid: 'local' }) +
  '.' +
  encode({
    aud: project,
    iss: 'https://securetoken.google.com/' + project,
    sub: 'benchmark-trainer',
    email_verified: true,
    exp: now + 3600,
    iat: now,
    auth_time: now
  })
const jwt = prefix + '.' + sign('RSA-SHA256', Buffer.from(prefix), privateKey).toString('base64url')

const mark = (name) => 'globalThis.__receiptPhase(' + JSON.stringify(name) + ')'
const wrap = (name, expr, async = false) =>
  'globalThis.' +
  (async ? '__receiptAsync' : '__receiptSync') +
  '(' +
  JSON.stringify(name) +
  ',' +
  (async ? 'async ' : '') +
  '()=>(' +
  expr +
  '))'
const banner =
  `globalThis.__receiptPhase = name => console.log('@@receipt-phase/'+name);
globalThis.__receiptSync = (name,f) => {__receiptPhase(name+'.begin');try{return f()}finally{__receiptPhase(name+'.end')}};
globalThis.__receiptAsync = async (name,f) => {__receiptPhase(name+'.begin');try{return await f()}finally{__receiptPhase(name+'.end')}};
` +
  mark('module.begin') +
  ';'
function replaceOne(s, match, replacement) {
  const matches = [...s.matchAll(new RegExp(match.source, 'g'))]
  assert.equal(matches.length, 1, 'profile hook ' + match.source)
  return s.replace(match, (text) => replacement(text))
}
const hooks = {
  'server/src/index.ts': [
    ['auth', /verify\(bearer\[1\],\s*env.FIREBASE_PROJECT_ID\)/, true],
    ['device', /checkDevice\(env.FIREBASE_PROJECT_ID,\s*who.uid,\s*bearer\[1\],\s*device\)/, true],
    ['body', /boundedJson\(request\)(?=\s+requireValue\(object\(body\),'invalid_message')/, true],
    ['issue', /issueBirth\(env,\s*owner,\s*entry,\s*now,\s*cache\)/]
  ],
  'server/src/firebase.ts': [
    ['jwks', /request\(jwksUrl\)/, true],
    [
      'rsa-key',
      /crypto.subtle.importKey\('jwk',\s*(?:key|entry.jwk),\s*signatureAlgorithm,\s*false,\s*\['verify'\]\)/,
      true
    ],
    [
      'rsa-verify',
      /crypto.subtle.verify\(signatureAlgorithm,\s*key,\s*bytes\(sig\),\s*(?:new TextEncoder\(\)|jwtEncoder).encode\(head \+ '\.' \+ body\)\)/,
      true
    ]
  ],
  'src/engine/receipts.ts': [
    ['rng-hmac', /createHmac\('sha256',\s*Buffer.from\(seed,\s*'hex'\)\)[\s\S]*?\.digest\(\)/]
  ],
  'server/src/receipts.ts': [
    ['server-hmac', /createHmac\('sha256',[\s\S]*?\.digest\('hex'\)/],
    ['traits', /staticTraits\(catalog\)/],
    ['validate', /validPending\(input\)/],
    ['replay', /replayBirth\(source,\s*catalog,\s*cache\)/],
    [
      'sign',
      /sign\(env,\s*birthCredential\(env,\s*owner,\s*mac\(env,\s*'origin',\s*owner,\s*source.kind,\s*\.\.\.args\),\s*expected,\s*caughtAt\)\)/
    ]
  ],
  'server/src/engine-adapter.ts': [['evolution', /speciesIndex\(catalog\)\.byId/]],
  'src/engine/odds.ts': [['odds', /contextOdds\(c,\s*catalog,\s*now,\s*level,\s*active,\s*cache\)/]]
}
async function workerBundle(sourceRoot) {
  const plugins = phases
    ? [
        {
          name: 'local-cpu-markers',
          setup(builder) {
            builder.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
              let list = hooks[path.slice(sourceRoot.length + 1).replaceAll('\\', '/')]
              if (path.endsWith('/src/engine/evolution.ts')) {
                let source = await readFile(path, 'utf8')
                source = replaceOne(
                  source,
                  /if \(cached\) return cached/,
                  (t) => t + '\n  ' + mark('graph.begin') + ';'
                )
                source = replaceOne(
                  source,
                  /indexes.set\(catalog, index\)/,
                  (t) => t + ';' + mark('graph.end') + ';'
                )
                return { contents: source, loader: 'ts', resolveDir: dirname(path) }
              }
              if (!list) return
              let source = await readFile(path, 'utf8')
              if (path.endsWith('/server/src/index.ts') && source.includes('await issueBirth(')) {
                list = list.map(([name, re, async]) => [name, re, name === 'issue' || async])
              }
              if (path.endsWith('/server/src/receipts.ts') && source.includes('async function randomBlocks')) {
                list = [
                  ['traits', /staticTraits\(catalog\)/],
                  ['validate', /validPending\(input\)/],
                  ['replay', /replayBirth\(source,\s*catalog,\s*cache,\s*blocks\)/],
                  ['rng-hmac', /randomBlocks\(source\)/, true],
                  ['hmac-key', /crypto.subtle.importKey\('raw',[\s\S]*?\['sign',\s*'verify'\]\)/, true],
                  ['server-hmac', /crypto.subtle.verify\(\s*'HMAC',[\s\S]*?\.\.\.id\]\)\)\s*\)/, true],
                  ['sign', /crypto.subtle.sign\('HMAC',\s*key,\s*encoder.encode\(data\)\)/, true]
                ]
              }
              if(path.endsWith('/server/src/receipts.ts') && source.includes('drawTraits.plan(')) list=[...list,['plans',/drawTraits.plan\(featured,\s*false\)/]]
              for (const [name, re, async] of list)
                source = replaceOne(source, re, (text) => wrap(name, text, async))
              return { contents: source, loader: 'ts', resolveDir: dirname(path) }
            })
          }
        }
      ]
    : []
  // Construct the real singleton before any requests, as server/src/index.ts does.
  const contents = `import {createWorker} from './server/src/index'; export {Room,Lobby,Ownership} from './server/src/index';
import {createVerifier,activeSaveDevice} from './server/src/firebase';
const keys = ${JSON.stringify({ keys: [jwk] })};
const handler=createWorker(createVerifier(async()=>Response.json(keys)),undefined,
  (p,o,t,d)=>activeSaveDevice(p,o,t,d,async()=>Response.json({fields:{deviceId:{stringValue:'bench-pc'}}})));
export class ProfileReplay {
  constructor(ctx,env){this.env=env}
  async fetch(r){${mark('downstream.begin')};try{return await handler.fetch(r,this.env,{})}finally{${mark('downstream.end')}}}
}
export default {async fetch(r,e,c){${mark('handler.begin')};try{return await ${split ? "e.REPLAY.get(e.REPLAY.idFromName('bench-shard')).fetch(r)" : 'handler.fetch(r,e,c)'}}finally{${mark('handler.end')}}}};`
  const {
    outputFiles: [entry]
  } = await build({
    ...options,
    absWorkingDir: sourceRoot,
    stdin: { resolveDir: sourceRoot, contents },
    plugins,
    banner: { js: banner },
    footer: { js: mark('module.end') + ';' }
  })
  let script = entry.text
  if (phases) {
    // Keep the original esbuild JSON literal, and mark its evaluation only.
    script = script.replace(/^\/\/ data\/[^\n]+\.json[^\n]*\n[\s\S]*?(?=\n\/\/ )/gm, (s) => {
      const name = s.startsWith('// data/pokedex.json') ? 'dex' : 'other-data'
      return mark(name + '.begin') + ';\n' + s + '\n' + mark(name + '.end') + ';'
    })
  }
  return script
}
const quantile = (a, p) => [...a].sort((a, b) => a - b)[Math.ceil(p * a.length) - 1]
const readings = []
const referenceReceipts = new Map()
function summarize(markers) {
  const stack = [],
    inclusive = {},
    exclusive = {}
  for (const [label, tid, t, p] of markers) {
    let [name, edge] = label.split('.')
    if (name === 'graph' && stack.some((b) => b.name === 'module')) name = 'startup-graph'
    if (edge === 'begin') {
      stack.push({ name, tid, t, p, children: 0 })
      continue
    }
    const b = stack.pop()
    assert(b && b.name === name && tid === b.tid, 'unbalanced or cross-thread ' + label)
    const elapsed = (t - b.t) / 1e6
    inclusive[name] = (inclusive[name] ?? 0) + elapsed
    exclusive[name] = (exclusive[name] ?? 0) + elapsed - b.children
    if (stack.length) stack.at(-1).children += elapsed
    if (name === 'handler') inclusive.handlerProcess = (p - b.p) / 1e6
  }
  assert(!stack.length)
  return { inclusive, exclusive }
}
async function run(n, revision, script) {
  let markers = [],
    errors = []
  const mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-01-28',
    compatibilityFlags: ['nodejs_compat'],
    host: '127.0.0.1',
    bindings: fixture.bindings,
    unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
    ...(split && { durableObjects: { REPLAY: { className: 'ProfileReplay', useSQLite: true } } }),
    outboundService: () => {
      throw Error('Offline benchmark')
    },
    handleRuntimeStdio(stdout, stderr) {
      for (const input of [stdout, stderr])
        createInterface({ input }).on('line', (line) => {
          const m = /@@receipt-clock ([a-z.-]+) (\d+) (\d+) (\d+)/.exec(line)
          if (m) markers.push([m[1], Number(m[2]), Number(m[3]), Number(m[4])])
          else if (!line.includes('@@receipt-phase/')) errors.push(line)
        })
    }
  })
  let clock
  try {
    let target
    const previous = process.env.LD_PRELOAD
    try {
      process.env.LD_PRELOAD = library + (previous ? ':' + previous : '')
      target = new URL('/receipts/issue', await mf.unsafeGetDirectURL())
    } finally {
      if (previous === undefined) delete process.env.LD_PRELOAD
      else process.env.LD_PRELOAD = previous
    }
    clock = await workerdClock()
    // One fresh process, one app isolate, one in-flight request at a time.
    for (let i = 0; i < 12; i++) {
      const offset = (i * 7) % rows.length
      const entries = Array.from({ length: n }, (_, j) => rows[(offset + j) % rows.length])
      const dispatch = await clock.now()
      const res = await fetch(target, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + jwt, 'X-Device-Id': 'bench-pc', 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries })
      })
      const body = await res.json()
      const completed = await clock.now()
      assert(res.ok && body.results.length === n && body.results.every((r) => r.receipt), JSON.stringify(body))
      const signatureKey = n + '/' + i,
        serialized = JSON.stringify(body.results)
      if (referenceReceipts.has(signatureKey))
        assert.equal(serialized, referenceReceipts.get(signatureKey), 'signed bytes differ')
      else referenceReceipts.set(signatureKey, serialized)
      for (let k = 0; k < 100 && markers.at(-1)?.[0] !== 'handler.end'; k++)
        await new Promise((r) => setTimeout(r, 2))
      assert.equal(markers.at(-1)?.[0], 'handler.end', 'Missing native clock marker. ' + errors.slice(-3).join(' '))
      if (i === 0 || i >= 8) {
        const spans = summarize(markers)
        const stamp = (label) => markers.find((m) => m[0] === label)?.[3] / 1e6
        const overlap =
          i === 0
            ? Math.max(0, Math.min(completed, stamp('module.end')) - Math.max(dispatch, stamp('module.begin')))
            : 0
        assert(Number.isFinite(overlap))
        const total = completed - dispatch,
          processInside = spans.inclusive.handlerProcess
        readings.push({
          revision,
          n,
          state: i ? 'warm' : 'cold',
          ...spans,
          total,
          moduleOverlap: overlap,
          beforeModule: stamp('module.begin'),
          background: processInside - spans.inclusive.handler,
          outside: total - processInside - overlap
        })
      }
      markers = []
    }
  } finally {
    clock?.close()
    await mf.dispose()
  }
}
const variants = [{ name: 'after', script: await workerBundle(resolve(process.env.RECEIPT_SOURCE_DIR ?? root)) }]
if (process.env.RECEIPT_COMPARE_DIR)
  variants.unshift({ name: 'before', script: await workerBundle(resolve(process.env.RECEIPT_COMPARE_DIR)) })
for (let i = 0; i < count; i++)
  for (const n of i % 2 ? [...batches].reverse() : batches) {
    for (const v of i % 2 ? [...variants].reverse() : variants) await run(n, v.name, v.script)
  }
for (const { name: revision } of variants)
  for (const n of batches)
    for (const state of ['cold', 'warm']) {
      const group = readings.filter((r) => r.revision === revision && r.n === n && r.state === state)
      const stats = (a) => ({ p50: +quantile(a, 0.5).toFixed(3), p95: +quantile(a, 0.95).toFixed(3) })
      console.log(
        JSON.stringify({
          revision,
          n,
          state,
          samples: group.length,
          stages: Object.fromEntries(
            Object.keys(group[0].exclusive).map((name) => [name, stats(group.map((r) => r.exclusive[name]))])
          ),
          handler: stats(group.map((r) => r.inclusive.handler)),
          ...(phases && { firebaseAndDevice: stats(group.map((r) => r.inclusive.auth + r.inclusive.device)),
            rsaImportAndVerify: stats(group.map((r) => (r.inclusive['rsa-key'] ?? 0) + r.inclusive['rsa-verify'])) }),
          processDuringHandler: stats(group.map((r) => r.inclusive.handlerProcess)),
          outer: stats(group.map((r) => r.total)),
          crypto: stats(
            group.map((r) =>
              ['server-hmac', 'rng-hmac', 'hmac-key', 'sign'].reduce((s, k) => s + (r.exclusive[k] ?? 0), 0)
            )
          ),
          bookkeeping: stats(group.map((r) => (r.exclusive.issue ?? 0) + (r.exclusive.handler ?? 0))),
          ...(state === 'cold' && { beforeModule: stats(group.map((r) => r.beforeModule)) }),
          moduleOverlap: stats(group.map((r) => r.moduleOverlap)),
          outside: stats(group.map((r) => r.outside)),
          background: stats(group.map((r) => r.background))
        })
      )
    }
