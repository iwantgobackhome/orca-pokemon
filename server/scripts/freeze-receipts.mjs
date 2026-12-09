// Node 24. Operator only. The relay refuses writes after sealing the manifest.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decodeRemoteSave } from '../../src/save/firestore.ts'
import { upgradeGame } from '../../src/save/format.ts'
import { validateGame } from '../../src/engine/validate.ts'
import { migrateIvs } from '../../src/engine/stats.ts'

export async function freezeSaves({ project, cutoff, read, admin }) {
  if (!/^[a-z0-9-]+$/.test(project) || !Number.isFinite(Date.parse(cutoff)) || Date.parse(cutoff) > Date.now())
    throw Error('Invalid project or cutoff')
  const database = 'projects/' + project + '/databases/(default)/documents',
    root = database + '/saves/'
  const base = 'https://firestore.googleapis.com/v1/' + database
  const start = await admin('begin', { cutoff })
  if (start.sealed) return { sealed: true }
  let page = '',
    accounts = 0,
    members = 0
  do {
    const url = new URL(base + '/saves')
    url.searchParams.set('pageSize', '25')
    url.searchParams.set('mask.fieldPaths', 'digest')
    if (page) url.searchParams.set('pageToken', page)
    const response = await read(url.href)
    for (const list of response.documents ?? []) {
      if (!list.name.startsWith(root) || list.name.slice(root.length).includes('/'))
        throw Error('Unexpected document')
      const owner = list.name.slice(root.length)
      if (!Number.isFinite(Date.parse(list.createTime)) || !Number.isFinite(Date.parse(list.updateTime)))
        throw Error('Missing server metadata')
      if (Date.parse(list.createTime) >= Date.parse(cutoff)) continue
      if (Date.parse(list.updateTime) > Date.parse(cutoff)) throw Error('Save modified after cutoff: ' + owner)
      const batch = (documents, readTime) => read(base + ':batchGet', { documents, ...(readTime && { readTime }) })
      const rows = await batch([list.name])
      if (rows[0]?.found?.updateTime !== list.updateTime) throw Error('Save changed during freeze: ' + owner)
      const saved = await decodeRemoteSave(list.name, rows, batch, validateGame)
      if (!saved || saved.digest !== list.fields?.digest?.stringValue)
        throw Error('Frozen digest mismatch: ' + owner)
      const game = migrateIvs(upgradeGame(saved.game, Date.parse(cutoff)))
      const roster = Object.values(game.box).map((m) => ({
        local: m.uid,
        at: m.caughtAt,
        birth: {
          speciesId: m.speciesId,
          ...(m.form && { form: m.form }),
          shiny: !!m.shiny,
          ivs: m.ivs,
          level: m.level
        }
      }))
      for (let i = 0; i < Math.max(1, roster.length); i += 50)
        await admin('page', {
          owner,
          version: saved.updateTime,
          digest: saved.digest,
          total: roster.length,
          rows: roster.slice(i, i + 50)
        })
      accounts++
      members += roster.length
    }
    page = response.nextPageToken
  } while (page)
  await admin('seal', { accounts })
  return { accounts, members, sealed: true }
}

export function frozenRules(source) {
  const boundary = source.indexOf('match /saves/{uid} {')
  if (boundary < 0) throw Error('Unknown save rules')
  const tail = source.slice(boundary)
  const reads = tail.match(/allow read, delete: if owner\(uid\);/g)
  const writes = tail.match(/allow create, update: if owner\(uid\) &&/g)
  if (reads?.length !== 2 || writes?.length !== 2) throw Error('Review root and chunk rules before freeze')
  return (
    source.slice(0, boundary) +
    tail
      .replaceAll('allow read, delete: if owner(uid);', 'allow read: if owner(uid);')
      .replaceAll('allow create, update: if owner(uid) &&', 'allow create, update: if false &&')
  )
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, arg] = process.argv.slice(2)
  if (command === '--prepare-rules' && arg) {
    await mkdir(arg, { recursive: true })
    await writeFile(
      join(arg, 'firestore.rules'),
      frozenRules(await readFile(new URL('../../firebase/firestore.rules', import.meta.url), 'utf8')),
      { flag: 'wx' }
    )
    await writeFile(join(arg, 'firebase.json'), JSON.stringify({ firestore: { rules: 'firestore.rules' } }), {
      flag: 'wx'
    })
  } else if (command === '--apply' && arg) {
    const {
      FIREBASE_PROJECT_ID: project,
      GOOGLE_OAUTH_ACCESS_TOKEN: google,
      MIGRATION_KEY: key,
      RECEIPT_RELAY_ORIGIN: origin
    } = process.env
    if (!google || !key || !project || !origin || new URL(origin).protocol !== 'https:')
      throw Error('Missing operator credentials or HTTPS relay origin')
    const request = async (url, token, body) => {
      const r = await fetch(url, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) })
      })
      if (!r.ok) throw Error('Migration request failed, HTTP ' + r.status + ' at ' + new URL(url).pathname)
      return r.json()
    }
    console.log(
      await freezeSaves({
        project,
        cutoff: arg,
        read: (url, body) => request(url, google, body),
        admin: (op, body) => request(new URL('/_migration/' + op, origin), key, body)
      })
    )
  } else throw Error('Use --prepare-rules NEW_DIRECTORY or --apply UTC_CUTOFF')
}
