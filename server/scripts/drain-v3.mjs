// Prepare a temporary copy of the previous relay. This command never deploys.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
async function prepare(dir) {
  const root = resolve(dir)
  const file = (p) => join(root, p)
  if (!(await readFile(file('src/multiplayer/protocol.ts'), 'utf8')).includes('export const protocol = 3'))
    throw Error('Use a separate protocol 3 checkout')
  const edits = [
    [
      'server/src/socket.ts',
      'HALL_SERVICE_ACCOUNT?: string',
      'HALL_SERVICE_ACCOUNT?: string; MIGRATION_KEY?: string'
    ],
    [
      'server/src/lobby.ts',
      "if (msg.type === 'invite') {",
      "if (msg.type === 'invite') {\n      requireValue(msg.kind !== 'trade','trade_draining')"
    ],
    [
      'server/src/room.ts',
      "if (path === '/create') {",
      `if (path === '/drain-status') {
        const r=this.read()
        if (!r || r.kind!=='trade') return Response.json({pending:false})
        if (r.status==='invited') {this.advance(now); return Response.json({pending:this.read()?.status==='invited'})}
        if (r.status!=='accepted') return Response.json({pending:false})
        this.advance(now)
        const t=this.ledger.row
        return Response.json({pending:t.status==='committed' ? !t.ally_applied || !t.foe_applied : t.status!=='cancelled'})
      }
      if (path === '/create') {`
    ],
    [
      'server/src/index.ts',
      'const route = /^',
      `const check=/^\\/_migration\\/room\\/([a-f0-9]{64})$/.exec(pathname)
      if (request.method==='GET' && check) {
        requireValue(env.MIGRATION_KEY && /^[a-f0-9]{64}$/.test(env.MIGRATION_KEY) &&
          request.headers.get('Authorization')==='Bearer '+env.MIGRATION_KEY,'unauthorized')
        return env.ROOM.get(env.ROOM.idFromString(check[1])).fetch('https://internal/drain-status',{method:'POST'})
      }
      const route = /^`
    ]
  ]
  const changes = []
  for (const [path, from, to] of edits) {
    const s = await readFile(file(path), 'utf8')
    if (s.split(from).length !== 2) throw Error('Unsupported staging checkout: ' + path)
    changes.push([file(path), s.replace(from, to)])
  }
  for (const [path, contents] of changes) await writeFile(path, contents)
}
async function audit() {
  const {
    CLOUDFLARE_API_TOKEN: cf,
    CLOUDFLARE_ACCOUNT_ID: account,
    ROOM_NAMESPACE_ID: ns,
    MIGRATION_KEY: key,
    RECEIPT_RELAY_ORIGIN: origin
  } = process.env
  if (
    !cf ||
    !key ||
    !origin ||
    new URL(origin).protocol !== 'https:' ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !/^[a-f0-9]{32}$/.test(ns)
  )
    throw Error('Missing operator settings')
  const pending = []
  let count = 0,
    cursor = ''
  do {
    const url = new URL(
      'https://api.cloudflare.com/client/v4/accounts/' +
        account +
        '/workers/durable_objects/namespaces/' +
        ns +
        '/objects'
    )
    if (cursor) url.searchParams.set('cursor', cursor)
    const resp = await fetch(url, { redirect: 'error', headers: { Authorization: 'Bearer ' + cf } })
    if (!resp.ok) throw Error('Room enumeration failed: ' + resp.status)
    const body = await resp.json()
    if (!body.success || !Array.isArray(body.result)) throw Error('Invalid namespace page')
    for (const { id } of body.result) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw Error('Invalid Room ID')
      const resp = await fetch(new URL('/_migration/room/' + id, origin), {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + key }
      })
      if (!resp.ok) throw Error('Room inspection failed: ' + resp.status)
      const state = await resp.json()
      if (typeof state.pending !== 'boolean') throw Error('Invalid Room status')
      count++
      if (state.pending) pending.push(id)
    }
    cursor = body.result_info?.cursor ?? ''
  } while (cursor)
  console.log(JSON.stringify({ inspected: count, pending }))
  if (pending.length) process.exitCode = 2
}
const [command, path] = process.argv.slice(2)
if (command === '--prepare' && path) await prepare(path)
else if (command === '--audit') await audit()
else throw Error('Use --prepare V3_CHECKOUT or --audit')
