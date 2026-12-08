import assert from 'node:assert/strict'
import { MessageChannel, Worker, parentPort, workerData } from 'node:worker_threads'
import { testToken } from './firestore-fixture.mjs'
import { digest } from '../src/save/format.ts'
import { createGame, validateGame } from '../src/engine/index.ts'
import { createSave } from '../src/save/index.ts'
import { createLocal } from '../src/save/local.ts'

// Use a separate worker-local queue but route every storage call through the
// same fake host so a test can stop one call at an exact publication boundary.
export function localWorker(t, host) {
  const worker = new Worker(new URL(import.meta.url), { workerData: 'local-save', execArgv: [] })
  t.after(() => worker.terminate())
  serve(worker, host)
  return rpc(worker, 'local', ['read', 'commit'])
}

function serve(port, services) {
  port.on('message', async ({ reply, service, method, args }) => {
    try { reply.postMessage({ value: await services[service][method](...args) }) }
    catch (error) { reply.postMessage({ error }) }
    finally { reply.close() }
  })
}

function rpc(port, service, methods) {
  return Object.fromEntries(methods.map(method => [method, (...args) => new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    port1.once('message', ({ value, error }) => { if (error) reject(error); else resolve(value) })
    port.postMessage({ service, method, args, reply: port2 }, [port2])
  })]))
}

if (workerData === 'local-save') {
  const storage = rpc(parentPort, 'storage', ['get', 'set', 'keys', 'delete'])
  const secrets = rpc(parentPort, 'secrets', ['get', 'set', 'delete'])
  serve(parentPort, { local: createLocal({ storage, secrets }, validateGame) })
}

export function game(tools) {
  const state = createGame(1700000000000)
  state.counters.tools = tools
  return state
}

export function memory() {
  const data = new Map()
  const secret = new Map()
  const store = map => ({
    get: async key => map.get(key) ?? null,
    set: async (key, value) => { map.set(key, value) },
    delete: async key => { map.delete(key) },
    keys: async () => [...map.keys()]
  })
  return { data, secret, storage: store(data), secrets: store(secret) }
}

export function device(env, backend = memory(), fetcher = env.fetch) {
  const provider = { projectId: 'test-project', uid: () => backend.testAccount ?? null, idToken: async () => testToken(backend.testAccount) }
  const connection = { provider, deviceId: () => backend.testDevice ?? 'test-device', fetch: fetcher }
  return { host: backend, connection, save: createSave(backend, validateGame, connection) }
}

// Captured from the pre-candy v1 reducer and save writer with a fixed test key.
// The trainer chose, caught, then hatched Bulbasaur before the feature existed.
export function legacyDevice(env) {
  const pc = device(env)
  const caughtAt = 1700049600000
  const member = (uid, level, exp, partyExpRemainder) =>
    ({ uid, speciesId: 1, level, exp, friendship: 70, caughtAt, partyExpRemainder })
  const game = {
    version: 1, starterId: 1,
    box: { 'p-1': member('p-1', 15, 600, 0), 'p-4': member('p-4', 9, 331, 2), 'p-5': member('p-5', 1, 0, 0) },
    party: ['p-1', 'p-4', 'p-5'], buddy: 'p-1', items: { ball: 4, greatBall: 0 },
    dex: { 1: 'caught' }, encounter: null, counters: { tools: 1, successes: 0, failures: 0 }, eggs: [],
    recentTools: ['read'], cooldownUntil: 1700049780000, bugBoostUntil: 0, buddySince: caughtAt,
    tokenBaseline: { 'session-1': 20470000 }, tokenRemainder: 0, daily: { date: '2023-11-15', rawExp: 20470 },
    rewardedDone: [], visitedWorkspaces: [], nextId: 6, lastResult: { kind: 'hatch', message: '알에서 태어났어요! 이상해씨' },
  }
  const data = { version: 1, game, seed: false, owner: null, base: null, baseGame: null, lastSyncedAt: null }
  const tag = '9990c5740df3496f87fa30a8a3ef99cec3f27d7bd829cfc3dbf3dd9df5250de3'
  pc.host.secret.set('pokemon.signing.v1', '21'.repeat(32))
  pc.host.data.set('pokemon.save.v1', JSON.stringify({ data, tag }))
  return pc
}

export const config = { clientId: 'unit-desktop.apps.googleusercontent.com', clientSecret: 'unit-desktop-field' }
export const appScope = 'https://www.googleapis.com/auth/drive.appdata'

export async function connect(device, env, account = 'A') {
  env.provision?.(account, device.connection.deviceId())
  device.host.testAccount = account
  return device
}

export function fakeGoogle() {
  const accounts = new Map()
  const calls = []
  const grants = []
  function drive(id) {
    if (!accounts.has(id)) accounts.set(id, { files: [], changes: [] })
    return accounts.get(id)
  }
  function backup(state, parents = []) {
    const header = { version: 1, parents, gameHash: digest(state), tools: state.counters.tools, caught: Object.keys(state.box).length }
    const id = digest(header)
    const target = drive('A')
    const file = { name: 'orca-pokemon-v1-' + id, description: JSON.stringify(header), content: { header, game: state },
      id: 'unit-file-' + (target.files.length + 1), version: '1' }
    target.files.push(file)
    target.changes.push(file)
    return id
  }
  async function fetcher(raw, init) {
    const url = new URL(raw)
    assert.equal(url.protocol, 'https:')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    assert.ok(!init.signal.aborted)
    calls.push({ raw, init })
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal(url.pathname, '/token')
      const grant = Object.fromEntries(init.body)
      assert.equal(grant.client_secret, config.clientSecret)
      assert.equal(grant.client_id, config.clientId)
      const id = grant.grant_type === 'authorization_code'
        ? grant.code?.match(/^unit-code-([AB])$/)?.[1] : grant.refresh_token?.match(/^unit-refresh-([AB])$/)?.[1]
      if (!id) return Response.json({}, {status:400})
      grants.push(grant)
      return Response.json({ token_type: 'Bearer', scope: appScope, access_token: 'unit-access-' + id,
        expires_in: 3600, refresh_token: 'unit-refresh-' + id })
    }
    assert.equal(url.hostname, 'www.googleapis.com')
    const id = init.headers.Authorization.match(/^Bearer unit-access-([AB])$/)?.[1]
    assert.ok(id)
    const target = drive(id)
    const path = url.pathname
    if (path.endsWith('/about')) return Response.json({user:{permissionId:'unit-owner-' + id}})
    if (path.endsWith('/changes/startPageToken')) return Response.json({startPageToken: String(target.changes.length)})
    const fields = f => ({id:f.id, name:f.name, description:f.description, version:f.version, trashed:false})
    if (path.endsWith('/changes')) {
      assert.equal(url.searchParams.get('spaces'), 'appDataFolder')
      const start = Number(url.searchParams.get('pageToken'))
      return Response.json({newStartPageToken:String(target.changes.length),
        changes:target.changes.slice(start).map(f => ({fileId:f.id,file:fields(f)}))})
    }
    if (path.endsWith('/files')) {
      assert.equal(url.searchParams.get('spaces'), 'appDataFolder')
      return Response.json({files:target.files.map(fields)})
    }
    if (path.includes('/files/') && url.searchParams.get('alt') === 'media') {
      return Response.json(target.files.find(f => f.id === path.split('/').at(-1)).content)
    }
    assert.fail('예상하지 않은 테스트 요청')
  }
  return { drive, backup, calls, grants, fetch: fetcher }
}

export function gate() {
  let release, entered
  const blocked = new Promise(resolve => { release = resolve })
  const wait = new Promise(resolve => { entered = resolve })
  return { wait, release, hold: async () => { entered(); await blocked } }
}
