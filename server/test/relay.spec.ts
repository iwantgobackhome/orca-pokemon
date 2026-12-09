import { birthCredential, sign, mac } from '../src/receipts'
import { chooseTradeEvolution } from '../../src/engine/evolution'
import { env, SELF, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { GRACE } from '../src/match'
import type { Wire } from '../src/protocol'
import type { Env } from '../src/socket'
import { appearance } from '../src/trainer'
import { offer, team } from './fixtures'
import type { Room } from './worker'

declare module 'cloudflare:test' { interface ProvidedEnv extends Env {} }
const clients: WebSocket[] = []
let realm: string
beforeEach(() => { realm = crypto.randomUUID() })
const trainer = (name: string) => name + '-' + realm
afterEach(() => { for (const ws of clients.splice(0)) if (ws.readyState === 1) ws.close(1000) })
async function connect(path: string) {
  const address = path.startsWith('/lobby/') ? '/lobby/' + trainer(path.slice(7)) : path
  const response = await SELF.fetch('https://local' + address, { headers: { Upgrade: 'websocket' } })
  expect(response.status).toBe(101)
  const ws = response.webSocket!
  clients.push(ws)
  const messages: Wire[] = []
  let wake: () => void = () => {}
  ws.addEventListener('message', e => { messages.push(JSON.parse(String(e.data))); wake() })
  ws.accept()
  let owner=''
  function signed(value:unknown, i:number) {
    const m=value as typeof offer & {receipt?:string;form?:string;shiny?:boolean}
    if (!m || m.receipt!==undefined || !Array.isArray(m.ivs)) return m
    const c=birthCredential(env,owner,mac(env,'test-member',owner,i,m.speciesId),{speciesId:m.speciesId,level:m.level,shiny:!!m.shiny,ivs:m.ivs,...(m.form && {form:m.form})},m.caughtAt ?? 0)
    return {...m,receipt:sign(env,c)}
  }
  return { ws, send: (msg: Wire) => {
    if (typeof msg.token==='string') owner=trainer(msg.token)
    ws.send(JSON.stringify({ ...msg,
    ...(Array.isArray(msg.team) && {team:msg.team.map(signed)}), ...(msg.offer!==undefined && {offer:signed(msg.offer,0)}),
    ...(typeof msg.to === 'string' && { to: trainer(msg.to) }), ...(typeof msg.token === 'string' && { token: trainer(msg.token) }) }))},
    async wait(type: string, subset: Record<string, unknown> = {}) {
    const matches = (msg: Wire) => msg.type === type && Object.entries(subset).every(([k, v]) => msg[k] === v)
    for (;;) {
      const i = messages.findIndex(matches)
      if (i >= 0) return messages.splice(i, 1)[0]
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('waiting for ' + type + ' ' + JSON.stringify(subset) + '; received ' + JSON.stringify(messages))), 2000)
        wake = () => { clearTimeout(timer); resolve() }
      })
    }
  } }
}
async function join(uid: string, route = '/lobby/' + uid, deviceId = uid + '-pc', epoch?: number) {
  const c = await connect(route)
  c.send({ type: 'hello', token: uid, protocol: 4, deviceId, sessionEpoch: epoch })
  return c
}
async function lobby(uid: string, deviceId?: string) {
  const c = await join(uid, undefined, deviceId)
  await c.wait('session.ready')
  return c
}
async function invited(kind: string, levelRule = 'fifty') {
  const a = await lobby('alice'), b = await lobby('bob')
  a.send({ type: 'invite', to: 'bob', kind, rules: { levelRule } })
  const invite = await b.wait('invite', { status: 'invited' })
  expect(invite.fromName).toBe('alice')
  const room = String(invite.roomId)
  return { a, b, invite, room, stub: env.ROOM.get(env.ROOM.idFromName(room)) }
}
async function accepted(kind: string, levelRule = 'fifty') {
  const r = await invited(kind, levelRule)
  r.b.send({ type: 'invite.answer', roomId: r.room, accept: true })
  await r.b.wait('invite', { status: 'accepted' })
  const left = await join('alice', '/room/' + r.room), right = await join('bob', '/room/' + r.room)
  const type = kind === 'trade' ? 'trade.state' : 'team.state'
  await left.wait(type)
  const peer = await right.wait(type)
  if (kind === 'battle') expect(peer.opponent).toMatchObject({ name: 'alice', trainerTitle: '도감 연구원' })
  return { ...r, left, right }
}
it('rejects the old owner in another Room after commit and carries capped IVs to the receiver',async()=>{
  const first=await accepted('trade')
  const capped={...offer,capMask:1,ivs:[31,2,3,4,5,6]}
  first.left.send({type:'trade.offer',offer:capped})
  first.right.send({type:'trade.offer',offer:{...offer,speciesId:7}})
  await first.left.wait('trade.state',{status:'offered'})
  first.left.send({type:'trade.confirm',revision:2}); first.right.send({type:'trade.confirm',revision:2})
  const committed=await first.right.wait('trade.state',{status:'committed'})
  expect(committed.received).toMatchObject({capMask:1,ivs:capped.ivs,receipt:expect.any(String)})
  first.left.send({type:'trade.applied',tradeId:committed.tradeId})
  first.right.send({type:'trade.applied',tradeId:committed.tradeId})
  await first.left.wait('trade.state',{applied:true});await first.right.wait('trade.state',{applied:true})
  const second=await accepted('trade')
  second.left.send({type:'trade.offer',offer:capped})
  await second.left.wait('error',{code:'wrong_owner'})
  second.right.send({type:'trade.offer',offer:{...capped,receipt:(committed.received as typeof offer & {receipt:string}).receipt}})
  await second.right.wait('trade.state',{revision:1})
})
async function advance(stub: DurableObjectStub, time: number) {
  await runInDurableObject(stub, instance => { (instance as Room).time = time })
  expect(await runDurableObjectAlarm(stub)).toBe(true)
}
async function http(path: string, deviceId: string, uid = 'alice', body?: unknown) {
  const address = path.startsWith('/records/') ? '/records/' + trainer(path.slice(9)) : path
  return SELF.fetch('https://local' + address, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + trainer(uid), 'X-Device-Id': deviceId }, body: JSON.stringify(body) })
}
it('persists the actual Mega form and opposite perspectives in both trainers’ recent records', async () => {
  const r=await accepted('battle')
  const leftTeam=[{...team[0],speciesId:678,form:'암컷',megaStones:['mega']},...team.slice(1)]
  r.left.send({type:'team',keyStone:true,team:leftTeam})
  r.right.send({type:'team',keyStone:false,team})
  await r.left.wait('battle.start'); await r.right.wait('battle.start')
  r.left.send({type:'battle.move',seq:0,move:{type:'guard',mega:'mega'}})
  r.right.send({type:'battle.move',seq:0,move:{type:'guard'}})
  await r.left.wait('battle.turn',{seq:1})
  r.left.send({type:'battle.forfeit'})
  await r.left.wait('battle.end'); await r.right.wait('battle.end')
  for(const [who,friend,side] of [['alice','bob','ally'],['bob','alice','foe']]){
    const records=await (await http('/records/'+friend,who+'-pc',who)).json()
    expect(records).toMatchObject({recent:[{megas:[{side,fighter:{mega:'mega',megaArtId:10326,ability:'trace',types:['psychic']}}]}]})
  }
})
it('requires hello, token, correct lobby, device, protocol, text size, and applies the socket rate limit', async () => {
  expect(env.FIREBASE_PROJECT_ID).toBe('demo-orca-pokemon')
  for (const [msg, code] of [
    [{ type: 'invite' }, 'hello_required'],
    [{ type: 'hello', deviceId: 'd', token: 'bad', protocol: 4 }, 'unauthorized'],
    [{ type: 'hello', deviceId: 'd', token: 'bob', protocol: 4 }, 'unauthorized'],
    [{ type: 'hello', token: 'alice', protocol: 4 }, 'unauthorized'],
    [{ type: 'hello', deviceId: 'd', token: 'alice', protocol: 1 }, 'protocol_mismatch'],
    [{ type: 'hello', token: 'a'.repeat(17_000) }, 'message_too_large'],
  ] as const) {
    const c = await connect('/lobby/alice')
    c.send(msg)
    expect(await c.wait('error')).toMatchObject({ code })
  }
  const c = await lobby('alice')
  for (let i = 0; i < 10; i++) c.send({ type: 'unknown' })
  expect(await c.wait('error', { code: 'rate_limit' })).toBeDefined()
  expect((await http('/trades/pending', 'bad', 'unauthorized')).status).toBe(401)
  expect(await (await SELF.fetch('https://local/health')).json()).toEqual({ ok: true, protocol: 4 })
  expect((await SELF.fetch('https://local/notice', { method: 'POST' })).status).toBe(404)
})
it('delivers only friend invites and online presence; one Room alarm expires the invite at 60 seconds', async () => {
  const { a, b, invite, stub } = await invited('battle')
  expect((await b.wait('presence')).friends).toContain(trainer('alice'))
  a.send({ type: 'invite', kind: 'trade', to: 'stranger' })
  await a.wait('error', { code: 'not_friends' })
  await advance(stub, Number(invite.deadline))
  expect(await b.wait('invite', { status: 'expired' })).toBeDefined()
  await runInDurableObject(stub, async (_i, state) => { expect(await state.storage.getAlarm()).toBeNull() })
})
it('takes over the Lobby, refuses stale epochs and the new device in the old battle, auto-plays then forfeits', async () => {
  const r = await accepted('battle')
  r.left.send({ type: 'team', keyStone: false, team }); r.right.send({ type: 'team', keyStone: false, team })
  const start = await r.left.wait('battle.start')
  expect(start.opponent).toMatchObject({ name: 'bob', mode: 'friend', className: '안드로이드 개발자',
    look: { job: 'android', variant: 2 }, lines: { greeting: '안녕!' } })
  expect(start.opponent).not.toHaveProperty('trainerTitle')
  expect((await r.right.wait('battle.start')).opponent).toMatchObject({ name: 'alice', trainerTitle: '도감 연구원', look: { job: 'ios', variant: 2 } })
  const take = await lobby('alice', 'laptop')
  await r.a.wait('session.replaced'); await r.left.wait('session.replaced')
  for (const [device, epoch] of [['alice-pc', 1], ['laptop', 1], ['laptop', 2]] as const) {
    const c = await join('alice', '/room/' + r.room, device, epoch)
    await c.wait('error', { code: 'session_replaced' })
  }
  r.right.send({ type: 'battle.move', seq: start.seq, move: { type: 'guard' } })
  await r.right.wait('battle.turn', { submitted: true })
  await advance(r.stub, Number(start.deadline))
  expect(await r.right.wait('battle.turn', { seq: 1 })).toMatchObject({ timeouts: { ally: 0, foe: 0 } })
  await advance(r.stub, Number(start.deadline) + GRACE)
  expect(await r.right.wait('battle.end')).toMatchObject({ result: 'win', reason: 'disconnect' })
  const records = await (await http('/records/bob', 'laptop')).json<{ totals: { fifty: { lose: number } }; recent: unknown[] }>()
  expect(records.totals.fifty.lose).toBe(1); expect(records.recent).toHaveLength(1)
  take.ws.close(1000)
})
it('revokes every registered Room socket for the displaced trainer', async () => {
  const battle = await accepted('battle')
  // Use the existing Lobbies so both Rooms belong to the same live session.
  battle.a.send({ type: 'invite', to: 'bob', kind: 'trade' })
  const next = await battle.b.wait('invite', { status: 'invited' })
  battle.b.send({ type: 'invite.answer', roomId: next.roomId, accept: true })
  await battle.b.wait('invite', { status: 'accepted', roomId: next.roomId })
  const trade = await join('alice', '/room/' + next.roomId)
  await trade.wait('trade.state')
  const closed = (ws: WebSocket) => new Promise<number>(resolve =>
    ws.addEventListener('close', event => resolve(event.code), { once: true }))
  const sockets = Promise.all([closed(battle.left.ws), closed(trade.ws)])
  await lobby('alice', 'other-pc')
  await battle.left.wait('session.replaced')
  await trade.wait('session.replaced')
  expect(await sockets).toEqual([4001, 4001])
})
it('handles authenticated Room actions locally until the durable takeover notice arrives', async () => {
  const r = await accepted('trade')
  const object = env.LOBBY.get(env.LOBBY.idFromName(trainer('alice')))
  await runInDurableObject(object, (_lobby, state) => {
    state.storage.sql.exec('UPDATE profile SET sessionEpoch=sessionEpoch+1')
  })
  r.left.send({ type: 'hello', token: 'alice', protocol: 4, deviceId: 'alice-pc', sessionEpoch: 1 })
  await r.left.wait('trade.state', { revision: 0 })
  r.left.send({ type: 'trade.offer', offer })
  expect(await r.left.wait('trade.state', { revision: 1 })).toMatchObject({ offers: { ally: offer } })
  const stale = await join('alice', '/room/' + r.room, 'alice-pc', 1)
  await stale.wait('error', { code: 'session_replaced' })
})
it('stores rule-specific W/L/D once and retains the ten most recent games across both rules', async () => {
  const account = trainer('alice'), friend = trainer('bob')
  const object = env.LOBBY.get(env.LOBBY.idFromName(account))
  for (let i = 0; i < 12; i++) {
    const body = JSON.stringify({ n: 1, notice: { type: 'record', roomId: 'game-' + i, payload: {
      type: 'record', friend, rule: i % 2 === 0 ? 'free' : 'fifty', result: ['win', 'lose', 'draw'][i % 3], reason: 'time', at: i } } })
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await object.fetch('https://internal/notice', { method: 'POST', body })).ok).toBe(true)
    }
  }
  const records = await (await http('/records/bob', 'alice-pc')).json<{ totals: object; recent: { at: number }[] }>()
  expect(records.totals).toEqual({ free: { win: 2, lose: 2, draw: 2 }, fifty: { win: 2, lose: 2, draw: 2 } })
  expect(records.recent.map(r => r.at)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
})
it.each(['deadline', 'disconnect', 'cancel', 'takeover'])('cancels uncommitted trade on %s', async mode => {
  const r = await accepted('trade')
  r.left.send({ type: 'trade.offer', offer })
  const first = await r.left.wait('trade.state', { revision: 1 })
  expect(Number(first.deadline) - Date.now()).toBeGreaterThan(119_000)
  if (mode === 'deadline') await advance(r.stub, Number(first.deadline))
  if (mode === 'disconnect') r.left.ws.close(1000)
  if (mode === 'cancel') r.left.send({ type: 'trade.cancel' })
  if (mode === 'takeover') await lobby('alice', 'other-pc')
  expect(await r.right.wait('trade.state', { status: 'cancelled' })).toMatchObject({ tradeId: null })
})
it('shows both Clamperl outcomes before confirmation and replays the committed seeded target', async () => {
  const r = await accepted('trade')
  r.left.send({ type: 'trade.offer', offer })
  r.right.send({ type: 'trade.offer', offer: { ...offer, speciesId: 366 } })
  expect(await r.left.wait('trade.state', { status: 'offered' })).toMatchObject({
    tradeId: null, evolvesTo: null, evolutionOptions: [367, 368], peer: { uid: trainer('bob'), name: 'bob' },
  })
  r.left.send({ type: 'trade.confirm', revision: 2 })
  r.right.send({ type: 'trade.confirm', revision: 2 })
  const committed = await r.left.wait('trade.state', { status: 'committed' })
  const expected = chooseTradeEvolution([367, 368], String(committed.tradeId))
  expect(committed.evolvesTo).toBe(expected)
  r.left.ws.close(1000)
  const replay = await join('alice', '/room/' + r.room, 'alice-pc')
  expect(await replay.wait('trade.state')).toMatchObject({ tradeId: committed.tradeId, evolvesTo: expected })
})
it('resets both confirmations, commits once, binds pending to device, claims with confirmation, and applies per side idempotently', async () => {
  const r = await accepted('trade')
  r.left.send({ type: 'trade.offer', offer })
  await r.left.wait('trade.state', { revision: 1 })
  r.right.send({ type: 'trade.offer', offer: { ...offer, speciesId: 7 } })
  await r.left.wait('trade.state', { status: 'offered' })
  r.left.send({ type: 'trade.confirm', revision: 2 })
  await r.left.wait('trade.state', { revision: 2 })
  r.right.send({ type: 'trade.offer', offer: { ...offer, speciesId: 64, megaStones: ['x'] } })
  await r.right.wait('error', { code: 'invalid_offer' })
  r.right.send({ type: 'trade.offer', offer: { ...offer, speciesId: 64, sourceUid: 'p-10', megaStones: ['mega'] } })
  const updated = await r.left.wait('trade.state', { revision: 3 })
  expect(updated).toMatchObject({ confirmed: { ally: false, foe: false }, offers: { ally: offer, foe: { megaStones: ['mega'] } } })
  expect(updated.offers).not.toHaveProperty('ally.megaStones')
  r.left.send({ type: 'trade.confirm', revision: 2 }); await r.left.wait('error', { code: 'stale_offer' })
  r.left.send({ type: 'trade.confirm', revision: 3 }); r.right.send({ type: 'trade.confirm', revision: 3 })
  const committed = await r.left.wait('trade.state', { status: 'committed' })
  expect(committed.evolvesTo).toBe(65)
  expect(committed.received).not.toHaveProperty('sourceUid')
  expect(committed.received).toMatchObject({ speciesId: 64, friendship: 70, origin: { trainer: 'bob' }, megaStones: ['mega'] })
  const outgoing = await r.right.wait('trade.state', { status: 'committed' })
  expect(outgoing.offers).toMatchObject({ ally: { sourceUid: 'p-10', megaStones: ['mega'] } })
  expect(outgoing.received).not.toHaveProperty('megaStones')
  const pending = async (device: string, uid = 'alice') => (await (await http('/trades/pending', device, uid)).json<{ trades: Wire[] }>()).trades
  expect((await pending('alice-pc'))[0].tradeId).toBe(committed.tradeId)
  await lobby('alice', 'new-device')
  expect(await pending('new-device')).toEqual([])
  expect((await http('/trades/pending', 'alice-pc')).ok).toBe(false)
  expect((await http('/trades/claim', 'new-device', 'alice', { confirm: false })).ok).toBe(false)
  expect(await pending('new-device')).toEqual([])
  expect((await http('/trades/claim', 'new-device', 'alice', { confirm: true })).ok).toBe(true)
  expect((await pending('new-device'))[0]).toMatchObject({ tradeId: committed.tradeId, received: committed.received })
  const newRoom = await join('alice', '/room/' + r.room, 'new-device')
  expect(await newRoom.wait('trade.state')).toMatchObject({ received: committed.received })
  for (let i = 0; i < 2; i++) {
    newRoom.send({ type: 'trade.applied', tradeId: committed.tradeId })
    expect(await newRoom.wait('trade.state')).toMatchObject({ applied: true, tradeId: committed.tradeId })
  }
  expect(await pending('new-device')).toEqual([])
  expect((await pending('bob-pc', 'bob'))[0].tradeId).toBe(committed.tradeId)
})
it('plays a real friend battle through a chosen replacement, knockout and W/L records', async () => {
  const r = await accepted('battle', 'free')
  const strong = team.map(member => ({ ...member, speciesId: 150, level: 100 }))
  const weak = team.map(member => ({ ...member, speciesId: 13, level: 1, friendship: 0 }))
  r.left.send({ type: 'team', keyStone: false, team: strong })
  r.right.send({ type: 'team', keyStone: false, team: weak })
  const start = await r.left.wait('battle.start')
  expect(start.view).toMatchObject({ mode: 'friend', ally: { level: 100 }, foe: { level: 1 }, gauge: 0 })
  let seq = Number(start.seq)
  for (let round = 0; round < 3; round++) {
    r.left.send({ type: 'battle.move', seq, move: { type: 'attack', moveType: 'psychic' } })
    r.right.send({ type: 'battle.move', seq, move: { type: 'attack', moveType: 'poison' } })
    const turn = await r.right.wait('battle.turn', { seq: ++seq })
    expect(turn.events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'faint', side: 'ally' })]))
    if (round === 0) {
      expect(turn.replacementSlots).toEqual([1, 2])
      r.right.send({ type: 'battle.replace', slot: 2 })
      await r.right.wait('battle.turn', { seq: ++seq, phase: 'turn' })
    }
  }
  expect(await r.left.wait('battle.end')).toMatchObject({ result: 'win', reason: 'ko' })
  expect(await r.right.wait('battle.end')).toMatchObject({ result: 'lose', reason: 'ko' })
  expect(await (await http('/records/bob', 'alice-pc')).json()).toMatchObject({ totals: { free: { win: 1 } } })
})
it('replays an accepted Room only to its current epoch and rejects a displaced lobby reconnect', async () => {
  const r = await accepted('battle')
  const reconnect = await join('alice', undefined, 'alice-pc', 1)
  await reconnect.wait('session.ready', { sessionEpoch: 1 })
  expect(await reconnect.wait('invite', { status: 'accepted' })).toMatchObject({ roomId: r.room })
  const newDevice = await lobby('alice', 'laptop')
  await reconnect.wait('session.replaced')
  const old = await join('alice', undefined, 'alice-pc', 1)
  await old.wait('error', { code: 'session_replaced' })
  newDevice.send({ type: 'hello', token: 'alice', protocol: 4, deviceId: 'laptop', sessionEpoch: 2 })
  await newDevice.wait('session.ready', { sessionEpoch: 2 })
})
it('falls back to permitted trainer art and bounded dialogue', () => {
  const invalid = appearance({ job: 'champion', variant: 1 }, { victory: 'x'.repeat(31), greeting: '' })
  expect(invalid).toEqual(appearance(null, null))
  expect(appearance({ job: 'android', variant: 3 }, null).look.job).toBe('frontend')
  expect(appearance({ job: 'ios', variant: 0 }, { defeat: '🙂'.repeat(30) }).lines.defeat).toBe('🙂'.repeat(30))
})
