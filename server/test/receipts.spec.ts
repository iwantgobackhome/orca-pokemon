import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { createWorker } from '../src/index'
import {
  book,
  grant,
  credential,
  birthCredential,
  sign,
  authenticateMember,
  reachable,
  catalog,
  mac
} from '../src/receipts'
import { rights } from '../src/ownership'
import { createGame, transitionWithEvents, validateGame } from '../../src/engine/index'
import { type SeedBook, slotOf, dayOf } from '../../src/engine/receipt-types'
import { replayBirth } from '../../src/engine/receipts'
import { EGG_TOKENS } from '../../src/engine/progression'

const worker = createWorker(
  async (owner) => ({ uid: owner, expires: Date.now() + 10000 }),
  undefined,
  async (_p, _o, _t, device) => {
    if (device !== 'pc') throw Error('wrong device')
  }
)
const post = (owner: string, route: string, body: object, device = 'pc') =>
  worker.fetch!(
    new Request('https://local/receipts/' + route, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner, 'X-Device-Id': device },
      body: JSON.stringify(body)
    }),
    env,
    {} as ExecutionContext
  )
const owner = () => crypto.randomUUID()
describe('catch credentials', () => {
  it('replays reducer births at the HTTP boundary and rejects changed immutable traits', async () => {
    const id = owner(),
      now = Date.now() - 1000
    const grants = await (await post(id, 'seeds', {})).json<Omit<SeedBook, 'eggs'>>()
    const allocated = await post(id, 'eggs', {})
    expect(allocated.status).toBe(200)
    const eggs = await allocated.json<Pick<SeedBook, 'eggs' | 'day'>>()
    const seeds = { ...grants, ...eggs }
    // Use a slot fully covered by the test grant even at the minute boundary.
    const at = Math.max(now, grants.firstSlot * 180000)
    let state = createGame(at)
    const play = (event: Parameters<typeof transitionWithEvents>[1]) => {
      state = transitionWithEvents(state, event, catalog, at, () => 0.9, seeds).state
    }
    play({ type: 'starter', speciesId: 7 })
    const starter = state.box[state.buddy!]
    expect(starter.pendingBirth?.birth).toEqual(replayBirth(starter.pendingBirth!.source, catalog))
    play({ type: 'workspace', id: 'workspace-one' })
    play({ type: 'tokens', sessions: [{ id: 's', total: 0 }] })
    play({ type: 'tokens', sessions: [{ id: 's', total: EGG_TOKENS }] })
    expect(state.eggs).toHaveLength(0)
    for (let i = 0; i < 2000 && !state.encounter; i++) play({ type: 'tool', name: 'Read' })
    expect(state.encounter?.source?.kind).toBe('wild')
    state.items.masterBall = 1
    play({ type: 'throw', ball: 'masterBall', timing: 1, encounterId: state.encounter!.id })
    expect(validateGame(state)).toBe(true)
    const entries = Object.values(state.box).map((p) => p.pendingBirth!)
    expect(entries.map((e) => e.source.kind)).toEqual(['starter', 'firstEgg', 'egg', 'wild'])
    async function issue(part: typeof entries) {
      const response = await post(id, 'issue', {entries:part})
      expect(response.status).toBe(200)
      const {results} = await response.json<{results:{receipt:string}[]}>()
      expect(results).toHaveLength(part.length)
      return results
    }
    const first = await issue(entries.slice(0,2))
    const results = [...first, ...await issue(entries.slice(2))]
    for (const [i, { receipt }] of results.entries()) {
      const {source,caughtAt}=entries[i]
      const args=source.kind==='wild' ? [slotOf(source.at)] : source.kind==='egg' ? [dayOf(source.at),source.index] : []
      const original=mac(env,'origin',id,source.kind,...args)
      const replayed=replayBirth(source,catalog)!
      expect(receipt).toBe(sign(env,birthCredential(env,id,original,replayed,caughtAt)))
      expect(authenticateMember(env, id, { ...entries[i].birth, friendship: 70, receipt }).birth).toEqual(
        entries[i].birth
      )
    }
    expect(await issue(entries.slice(0,2))).toEqual(first)
    expect(await issue(entries.slice(0,1))).toEqual(first.slice(0,1))
    const bad = { ...entries[3], birth: { ...entries[3].birth, shiny: !entries[3].birth.shiny } }
    expect(await (await post(id, 'issue', { entries: [bad] })).json()).toMatchObject({
      results: [{ error: 'birth_mismatch' }]
    })
    for (const invalid of [[],entries.slice(0,3)]) {
      const response = await post(id,'issue',{entries:invalid})
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({code:'invalid_batch'})
    }
    expect((await post(id, 'seeds', {}, 'retired-pc')).status).toBe(400)
    expect((await post(owner(), 'issue', { entries: [entries[0]] })).status).toBe(200)
    expect(await (await post(owner(), 'issue', { entries: [entries[0]] })).json()).toMatchObject({
      results: [{ error: 'invalid_grant' }]
    })
  })
  it('allocates ten daily workspace tickets once across concurrent clients; excess eggs still hatch locally', async () => {
    const id = owner(),
      at = Date.now()
    const [a, b] = await Promise.all([
      rights<{ eggs: string[]; day: number }>(env, 'eggs', { owner: id }),
      rights(env, 'eggs', { owner: id })
    ])
    expect(a).toEqual(b)
    expect(new Set(a.eggs).size).toBe(10)
    const seeds = { ...book(env, id, at), ...a }
    let g = transitionWithEvents(
      createGame(at),
      { type: 'starter', speciesId: 1 },
      catalog,
      at,
      () => 0.5,
      seeds
    ).state
    for (let i = 0; i < 11; i++) {
      g.eggs = []
      g = transitionWithEvents(g, { type: 'workspace', id: 'w' + i }, catalog, at, () => 0.5, seeds).state
      expect(g.eggs).toHaveLength(1)
      expect(g.eggs[0].source?.seed).toBe(a.eggs[i])
    }
    expect(g.receiptCursor?.eggs).toBe(10)
    expect(dayOf(at)).toBe(a.day)
    expect(slotOf(at)).toBe(seeds.firstSlot)
  })
  it('checks MAC, signed lineage, immutable shiny, and the trusted cap bits', async () => {
    const id = owner(),
      at = Date.now(),
      birth = {
        speciesId: 92,
        level: 1,
        shiny: true,
        ivs: [0, 2, 3, 4, 5, 6] as [number, number, number, number, number, number]
      }
    const receipt = sign(env, birthCredential(env, id, mac(env, 'case', id), birth, at))
    const p = { ...birth, receipt, friendship: 110 }
    expect(authenticateMember(env, id, { ...p, speciesId: 94, capMask: 1, ivs: [31, 2, 3, 4, 5, 6] }).owner).toBe(
      id
    )
    for (const changed of [
      { speciesId: 493 },
      { shiny: false },
      { capMask: 2 },
      { ivs: [31, 2, 3, 4, 5, 6] },
      { receipt: receipt.slice(0, -1) + (receipt.endsWith('0') ? '1' : '0') },
      { receipt: undefined }
    ])
      expect(() => authenticateMember(env, id, { ...p, ...changed } as typeof p)).toThrow()
    expect(reachable([94, null], { speciesId: 92 })).toBe(false)
    expect(reachable([134, null], { speciesId: 135 })).toBe(false)
    expect(reachable([670, '영원의꽃'], { speciesId: 671 })).toBe(false)
    await expect(rights(env, 'gate', { owner: id, members: [p, p] })).rejects.toThrow('duplicate_member')
  })
  it('keeps old receipts and tenant origin IDs stable at a signing-key boundary', () => {
    const id = owner(),
      slot = slotOf(Date.now()),
      next = {
        ...env,
        FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID,
        RECEIPT_KEY: env.RECEIPT_KEY,
        RECEIPT_KEY_SCHEDULE: JSON.stringify([{ fromSlot: slot, key: 'c1'.repeat(32) }])
      }
    expect(grant(next, id, 'wild', slot - 1)).toBe(grant(env, id, 'wild', slot - 1))
    expect(grant(next, id, 'wild', slot)).not.toBe(grant(env, id, 'wild', slot))
    const birth = {
      speciesId: 7,
      shiny: false,
      level: 5,
      ivs: [1, 2, 3, 4, 5, 6] as [number, number, number, number, number, number]
    }
    const origin = mac(env, 'origin', id, 'starter'),
      before = birthCredential(env, id, origin, birth, (slot - 1) * 180000)
    expect(credential(next, sign(env, before), id).origin).toBe(origin)
    expect(credential(next, sign(next, { ...before, at: slot }), id).kid).toBe(slot)
  })
  it('atomically rejects competing transfers and replays a lost response without re-signing again', async () => {
    const a = owner(),
      b = owner(),
      c = owner()
    const submitted = (id: string) => {
      const birth = {
        speciesId: 7,
        shiny: false,
        level: 5,
        ivs: [1, 2, 3, 4, 5, 6] as [number, number, number, number, number, number]
      }
      return {
        ...birth,
        caughtAt: 0,
        exp: 0,
        friendship: 70,
        receipt: sign(env, birthCredential(env, id, mac(env, 'test', id), birth, 0))
      }
    }
    const source = submitted(a),
      requests = [b, c].map((target) => ({
        id: crypto.randomUUID(),
        owners: [a, target],
        offers: [source, submitted(target)]
      }))
    const replies = await Promise.allSettled(requests.map((r) => rights(env, 'transfer', r)))
    expect(replies.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const i = replies.findIndex((r) => r.status === 'fulfilled'),
      won = replies[i]
    if (won.status === 'fulfilled') expect(await rights(env, 'transfer', requests[i])).toEqual(won.value)
    await expect(
      rights(env, 'gate', { owner: requests[1 - i].owners[1], members: [requests[1 - i].offers[1]] })
    ).resolves.toEqual({ ok: true })
  })
  it('only the sealed immutable legacy manifest can issue legacy members; retrying a page is safe', async () => {
    const id = owner(),
      at = Date.now() - 5000,
      cutoff = new Date(at + 1000).toISOString()
    const body = {
      owner: id,
      version: new Date(at).toISOString(),
      digest: 'e'.repeat(64),
      total: 2,
      rows: [{ local: 'p-1', at, birth: { speciesId: 25, level: 10, ivs: [1, 2, 3, 4, 5, 6], shiny: false } }]
    }
    const admin=(key:string,path:string,body:object)=>worker.fetch!(new Request('https://local/_migration/'+path,{
      method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify(body)
    }),env,{} as ExecutionContext)
    expect((await admin('00'.repeat(32),'begin',{cutoff})).status).toBe(401)
    expect((await admin(env.MIGRATION_KEY!,'begin',{cutoff})).status).toBe(200)
    await rights(env, 'page', body)
    await rights(env, 'page', body)
    await expect(rights(env, 'seal', { accounts: 1 })).rejects.toThrow('incomplete_manifest')
    await rights(env, 'page', { ...body, rows: [{ ...body.rows[0], local: 'p-2' }] })
    await rights(env, 'seal', { accounts: 1 })
    await expect(rights(env, 'page', { ...body, owner: owner() })).rejects.toThrow()
    const page = await (await post(id, 'legacy', {})).json<{ data: { receipt: string }[] }>()
    expect(page.data).toHaveLength(2)
    expect(page.data[0].receipt).not.toBe(page.data[1].receipt)
    expect(await (await post(id, 'legacy', {})).json()).toEqual(page)
    expect(await (await post(owner(), 'legacy', { rows: body.rows })).json()).toEqual({ data: [], after: null })
  })
})
