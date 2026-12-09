import { randomUUID } from 'node:crypto'
import { evolutionRules } from '../engine/evolution.ts'
import { formOf } from '../engine/regional.ts'
import type { createMultiplayer, TrainerLook, TrainerLines } from '../multiplayer/index.ts'
import { validLook, validLines } from '../multiplayer/appearance.ts'
import { relayBaseUrl } from '../multiplayer/config.ts'
import { tokenClaims } from '../multiplayer/token.ts'
import { connectRelay, type TransportOptions, type RelayListener } from '../multiplayer/relay.ts'
import { MultiplayerError } from '../multiplayer/rest.ts'
import { outgoingUid, signedMember, tradeOffer } from '../multiplayer/trades.ts'
import type { BattleFrame, Invite, LevelRule, Move, TradeState } from '../multiplayer/protocol.ts'
import type { gameSession } from './game.ts'
import type { deskBattleFeed } from './desk.ts'
import { fields, identifier, boundedInt, battleMove, invalidRequest } from './requests.ts'
import { BATTLE_LOG_LIMIT } from '../engine/battle/types.ts'
import { selectedTitle, titleTier } from '../engine/achievements.ts'
import { isDeepStrictEqual } from 'node:util'
import { profileSummary } from '../multiplayer/profile.ts'
import type { GameState } from '../engine/types.ts'
import { acknowledgeHall, hallPageSize, hallStrength } from '../engine/battle/hall.ts'
import { battleParty } from '../engine/battle/opponents.ts'
import type { HallEntry } from '../engine/battle/hall.ts'
import { battleDex } from '../engine/battle/stats.ts'

type Client = ReturnType<typeof createMultiplayer>
type Game = Pick<ReturnType<typeof gameSession>, 'open' | 'applyTrade' | 'rememberRule' | 'multiplayerWrite' | 'startHall'>
type Hooks = { desk?: Pick<ReturnType<typeof deskBattleFeed>, 'friendBattle' | 'clearFriends'>;
  replaced?(): void; canPlay?(): boolean; refreshAccount?(): Promise<unknown>; accountChanged(): Promise<unknown>; prioritySave(): Promise<unknown>; changed(): void }
type Problem = { code: string; roomId: string | null }
const offline = () => new MultiplayerError('RELAY_OFFLINE', '멀티플레이 연결을 확인해 주세요.')
function publicMember<T extends {speciesId:number; form?:string}>(member: T) {
  const appearance = formOf(battleDex[member.speciesId - 1], member.form)
  return { ...member, name:appearance.name, ...(appearance.artId !== member.speciesId && {artId:appearance.artId}) }
}
const publicHall = (entry: HallEntry) => ({...entry, party:entry.party.map(publicMember)})

function request<P, F extends (input: unknown) => P, R>(parse: F & ((input: unknown) => P), run: (params: P) => R) {
  return { parse, run, handle: async (input: unknown) => (await run(parse(input))) ?? null }
}
function empty(input: unknown): void { fields(input ?? {}, []) }
function key<K extends string>(k: K) {
  return Object.assign((input: unknown) => identifier(fields(input, [k])[k]), { field: k })
}
function credentials(input: unknown) {
  const { email, password } = fields(input, ['email', 'password'])
  if (typeof email !== 'string' || !email.trim() || email.length > 320 ||
      typeof password !== 'string' || !password.length || password.length > 4096) invalidRequest()
  return { email: email.trim(), password }
}
function appearance(input: unknown): { look: TrainerLook; lines: TrainerLines; name?: string } {
  const { look, lines, name } = fields(input, ['look', 'lines', 'name'])
  if (!validLook(look) || !validLines(lines) || (name !== undefined && typeof name !== 'string')) invalidRequest()
  return { look, lines, ...(name !== undefined && { name }) }
}
function answer(input: unknown) {
  const { roomId, accept } = fields(input, ['roomId', 'accept'])
  if (typeof accept !== 'boolean') invalidRequest()
  return { roomId: identifier(roomId), accept }
}
function battleInvite(input: unknown): { to: string; levelRule?: LevelRule } {
  const { to, levelRule } = fields(input, ['to', 'levelRule'])
  if (levelRule !== undefined && levelRule !== 'free' && levelRule !== 'fifty') invalidRequest()
  return { to: identifier(to), levelRule }
}
function roster(input: unknown) {
  const { roomId, uids } = fields(input, ['roomId', 'uids'])
  if (!Array.isArray(uids) || uids.length !== 3 || new Set(uids).size !== 3) invalidRequest()
  return { roomId: identifier(roomId), uids: uids.map(identifier) }
}
function move(input: unknown): { roomId: string; seq: number; move: Move } {
  const data = fields(input, ['roomId', 'seq', 'move'])
  const action = battleMove(data.move)
  if (action.type === 'auto' || action.type === 'setAuto' || action.type === 'replace') invalidRequest()
  return { roomId: identifier(data.roomId), seq: boundedInt(data.seq, 0, Number.MAX_SAFE_INTEGER), move: action }
}

export function multiplayerPanel(client: Client, game: Game, hooks: Hooks, options: TransportOptions = {}) {
  let relay: ReturnType<typeof connectRelay> | undefined
  let replaced = false, closed = false
  let lastError: Problem | null = null
  let presence: string[] = [], pages: string[][] = []
  const invites = new Map<string, Invite>()
  type TurnFrame = Extract<BattleFrame, { view: unknown }>
  const battles = new Map<string, BattleFrame & { log?: string[]; finalTurn?: TurnFrame }>()
  const trades = new Map<string, TradeState>()
  const reserved = new Map<string, string>()
  const applying = new Map<string, Promise<void>>()
  let accounts = Promise.resolve()
  let profileWrites = Promise.resolve()
  let flushingHall = false
  async function flushHall() {
    const current = relay, account = client.provider.uid()
    if (flushingHall || !current?.online || !account || !canPublish(account)) return
    flushingHall = true
    try {
      while (!current.signal.aborted && canPublish(account)) {
        const result = (await game.open()).hall?.pending?.find(p => p.account === account)
        if (!result) break
        if (!result.ticket) {
          await game.multiplayerWrite(account,current.signal,g=>({...g,hall:{...g.hall,pending:g.hall?.pending?.filter(p=>p.account!==account || !!p.ticket)}}))
          continue
        }
        const receipt = await current.hallResult(result)
        if (!receipt || (receipt.prizeAttempt !== null && typeof receipt.prizeAttempt !== 'string')) throw offline()
        await game.multiplayerWrite(account,current.signal,g => acknowledgeHall(g,result,receipt.prizeAttempt,Date.now()))
        await hooks.prioritySave()
      }
    } catch { /* The signed outbox retries on session readiness, publication, and the minute tick. */ }
    finally { flushingHall = false }
  }
  let observed: { uid: string; title?: string; summary: ReturnType<typeof profileSummary> } | undefined
  const canPublish = (uid: string | null) => !!uid && !closed && uid === client.provider.uid() && hooks.canPlay?.() !== false
  function ownProfile(background = false) {
    const uid = client.provider.uid()
    const result = profileWrites.then(async () => {
      if (background && !canPublish(uid)) return null
      const profile = await client.getProfile()
      if (!profile || !uid || profile.uid !== uid || !canPublish(uid)) return profile
      const state = await game.open()
      const { stats, party } = profileSummary(state), title = selectedTitle(state)
      const changes = { ...(title !== profile.title && { title: title ?? null }),
        ...(!isDeepStrictEqual(stats, profile.stats) && { stats }), ...(!isDeepStrictEqual(party, profile.party) && { party }) }
      if (Object.keys(changes).length && canPublish(uid)) {
        await client.updatePublicProfile(uid, changes)
        if ('title' in changes && canPublish(uid)) await relay?.refreshLobby()
        const { title: oldTitle, titleTier: oldTier, ...base } = profile
        return { ...base, stats, party, ...(title && { title, titleTier: titleTier(title) }) }
      }
      return profile
    })
    profileWrites = result.then(() => {}, () => {})
    return result
  }
  function syncProfile(state: GameState) {
    const uid = client.provider.uid()
    if (!uid || !canPublish(uid)) return
    const next = { uid, title: selectedTitle(state), summary: profileSummary(state) }
    if (isDeepStrictEqual(observed, next)) return
    observed = next
    void ownProfile(true).catch(error => {
      if (observed === next) observed = undefined
      if (canPublish(uid)) problem(error)
    })
  }
  const active = () => {
    if (hooks.canPlay?.() === false || !relay || relay.signal.aborted) throw offline()
    return relay
  }
  function problem(error: unknown, roomId: string | null = null) {
    lastError = { code: error instanceof MultiplayerError ? error.code : 'MULTIPLAYER_ERROR', roomId }
    hooks.changed()
  }
  function reset() {
    relay?.close()
    relay = undefined
    presence = []
    pages = []
    invites.clear()
    battles.clear()
    hooks.desk?.clearFriends()
    trades.clear()
    reserved.clear()
    replaced = false
    lastError = null
  }
  function deliver(trade: TradeState, signal: AbortSignal) {
    const tradeId = trade.tradeId, account = client.provider.uid()
    if (trade.status !== 'committed' || trade.applied || !tradeId || !account || applying.has(tradeId)) return
    const task = (async () => {
      await game.applyTrade(trade, account, signal)
      signal.throwIfAborted()
      await hooks.prioritySave()
      signal.throwIfAborted()
      active().room(trade.roomId, { type: 'trade.applied', tradeId })
    })().catch(error => { if (!signal.aborted) problem(error, trade.roomId) }).finally(() => applying.delete(tradeId))
    applying.set(tradeId, task)
  }
  const onMessage: RelayListener = (roomId, msg, signal) => {
    if (signal.aborted) return
    switch (msg.type) {
      case 'session.ready':
        void flushHall()
        void recover().catch(error => { if (!signal.aborted) problem(error) })
        break
      case 'session.replaced':
        replaced = true
        hooks.desk?.clearFriends()
        hooks.replaced?.()
        presence = []
        break
      case 'presence':
        if (msg.page === 0) pages = []
        pages[msg.page] = msg.friends
        if (msg.page + 1 === msg.pages) presence = pages.flat()
        break
      case 'invite':
        if (msg.status === 'invited') invites.set(msg.roomId, msg)
        else {
          invites.delete(msg.roomId)
          if (msg.status === 'accepted') active().joinRoom(msg.roomId)
        }
        break
      case 'team.state': case 'battle.start': case 'battle.turn': case 'battle.end':
        if (roomId) {
          const previous = battles.get(roomId)
          if (msg.type === 'battle.turn' && previous && 'opponent' in previous && previous.opponent && 'party' in previous.opponent) {
            msg.opponent ??= previous.opponent
          }
          const lines = 'events' in msg ? (msg.events ?? []).flatMap(e => e.kind === 'timeout'
            ? [(e.side === 'ally' ? '나' : '상대') + ' · 시간 초과']
            : typeof e.line === 'string' ? [e.line] : []) : []
          const log = [...(previous?.log ?? []), ...lines].slice(-BATTLE_LOG_LIMIT)
          // A KO turn and its end frame arrive together, often before the panel's next read.
          const finalTurn = msg.type === 'battle.end' && msg.reason === 'ko' && previous?.type === 'battle.turn' ? previous : undefined
          battles.set(roomId, { ...msg, ...(log.length && {log}), ...(finalTurn && {finalTurn}) })
          hooks.desk?.friendBattle(roomId, msg)
          if (msg.type === 'battle.end') relay?.leaveRoom(roomId)
        }
        break
      case 'trade.state':
        if (roomId !== msg.roomId) return
        trades.set(roomId, msg)
        deliver(msg, signal)
        if (msg.applied || msg.status === 'cancelled') {
          if (lastError?.roomId === roomId) lastError = null
          reserved.delete(roomId)
          relay?.leaveRoom(roomId)
        } else if (!reserved.has(roomId) && msg.offers.ally?.sourceUid) {
          reserved.set(roomId, msg.offers.ally.sourceUid)
        }
        break
      case 'error':
        if (roomId && (msg.code === 'invalid_offer' || msg.code === 'invalid_snapshot')) {
          const prior = trades.get(roomId)?.offers.ally?.sourceUid
          if (prior) reserved.set(roomId, prior)
          else reserved.delete(roomId)
        }
        lastError = { roomId, code: msg.code }
        break
    }
    hooks.changed()
  }
  async function recover(claim = false) {
    const current = active()
    const pending = await current.pending(claim)
    for (const trade of pending) {
      // A previously opened room may have a failed local write or a lost acknowledgement.
      const cached = trades.get(trade.roomId)
      if (cached && cached.tradeId === trade.tradeId) deliver(cached, current.signal)
    }
    return pending.map(t => ({ roomId: t.roomId, tradeId: t.tradeId }))
  }
  function start(explicit = false) {
    if (closed || !client.provider.uid()) return
    if (hooks.canPlay?.() === false) {
      if (explicit) throw offline()
      return
    }
    if (!(options.baseUrl ?? relayBaseUrl)) {
      if (explicit) throw new MultiplayerError('RELAY_CONFIG', '멀티플레이 중계 서버 주소를 입력해 주세요.')
      return
    }
    if (relay && !relay.signal.aborted && (relay.online || !explicit)) return
    reset()
    relay = connectRelay(client, onMessage, options, hooks.changed)
  }
  function accountChange<T>(operation: () => Promise<T>): Promise<T> {
    const job = accounts.then(async () => {
      observed = undefined
      reset()
      await Promise.all(applying.values())
      const prior = client.provider.uid()
      let succeeded = false
      try {
        const result = await operation()
        succeeded = true
        return result
      }
      finally {
        if (!closed) {
          if (succeeded || prior !== client.provider.uid()) await hooks.accountChanged()
          start()
          hooks.changed()
        }
      }
    })
    accounts = job.then(() => {}, () => {})
    return job
  }
  const roomId = key('roomId')
  const answerRequest = request(answer, data => active().lobby({ type: 'invite.answer', ...data }))
  const handlers = {
    'hall.entry': request(key('uid'), async uid => { const entry = await client.hallEntry(uid); return entry && publicHall(entry) }),
    'hall.today': request(empty, async () => {
      const [rows,g]=await Promise.all([client.hallToday(),game.open()])
      const party=battleParty(g).map(uid=>g.box[uid])
      const own=party.length>=3 ? hallStrength(party,!!g.keyStone) : 0
      return rows.map(e=>({...publicHall(e),similar:own>0 && Math.abs(hallStrength(e.party,e.keyStone)-own)<=own*.10}))
    }),
    'hall.ranking': request(input=>{
      if (input==null) return undefined
      const p=fields(input,['uid','rankScore','wins','registeredAt'])
      return {uid:identifier(p.uid),rankScore:boundedInt(p.rankScore,0,1000000),wins:boundedInt(p.wins,0,Number.MAX_SAFE_INTEGER),
        registeredAt:boundedInt(p.registeredAt,0,Number.MAX_SAFE_INTEGER)}
    }, async after=>(await client.hallRanking(after)).map(e=>({...publicHall(e),rankScore:e.rankScore}))),
    'hall.recent': request(input => {
      const p = fields(input ?? {},['uid','registeredAt','limit'])
      const after=p.uid===undefined && p.registeredAt===undefined ? undefined :
        {uid:identifier(p.uid),registeredAt:boundedInt(p.registeredAt,0,Number.MAX_SAFE_INTEGER)}
      return {after,limit:p.limit===undefined ? hallPageSize : boundedInt(p.limit,1,hallPageSize)}
    }, async ({after,limit}) => (await client.hallRecent(after,limit)).map(publicHall)),
    'hall.register': request(input => ({clears:boundedInt(fields(input,['clears']).clears,1,Number.MAX_SAFE_INTEGER)}), async ({clears}) => {
      const current = active(), account = client.provider.uid()!, state=await game.open(), candidate = state.hall?.candidate
      if (!candidate || candidate.account !== account || candidate.clears !== clears)
        throw new MultiplayerError('HALL_CHANGED','최근 챔피언 우승 파티를 다시 확인해 주세요.')
      await ownProfile()
      current.signal.throwIfAborted()
      const party=candidate.party.map((p,i)=>{
        const proof=candidate.proofs?.[i], live=proof && state.box[proof.uid]
        const receipt=proof?.receipt ?? (live?.caughtAt===proof?.caughtAt && live?.receipt)
        if (!receipt) throw new MultiplayerError('RECEIPT_REQUIRED','교환·대전 불가')
        return {...p,receipt,capMask:proof?.capMask ?? 0}
      })
      const {version} = await current.hallRegister({...candidate,party})
      if (!Number.isSafeInteger(version) || version < 1) throw offline()
      await game.multiplayerWrite(account,current.signal,g => {
        if (g.hall?.candidate?.account !== account || g.hall.candidate.clears !== clears) return g
        const {candidate: registered,...hall} = g.hall
        return {...g,hall}
      })
      await hooks.prioritySave()
    }),
    'hall.challenge': request(input => {
      const {uid,version,uids} = fields(input,['uid','version','uids'])
      if (uids !== undefined && (!Array.isArray(uids) || uids.length !== 3 || new Set(uids).size !== 3)) invalidRequest()
      return {uid:identifier(uid), version:boundedInt(version,1,Number.MAX_SAFE_INTEGER), uids:uids?.map(identifier)}
    }, async ({uid,version,uids}) => {
      const current = active(), account = client.provider.uid()!, entry = await client.hallEntry(uid)
      if (uid === account || !entry || entry.version !== version)
        throw new MultiplayerError('HALL_CHANGED','전당 등록이 바뀌었어요. 목록을 새로고침해 주세요.')
      const state = await game.open()
      if (state.battle && ['intro','turn'].includes(state.battle.phase)) throw new MultiplayerError('IN_BATTLE','진행 중인 배틀을 먼저 마쳐 주세요.')
      const picked=uids ?? battleParty(state).filter(id=>state.box[id].receipt).slice(0,3)
      if (picked.length!==3 || picked.some(id=>!battleParty(state).includes(id))) throw new MultiplayerError('invalid_params','출전 가능한 파티원 3마리를 골라 주세요.')
      const party=picked.map(id=>signedMember(state,id))
      const attempt=randomUUID()
      const {ticket}=await current.hallChallenge({owner:uid,version,attempt,party})
      await game.startHall(entry,account,current.signal,picked,{attempt,ticket,members:party})
    }),
    'hall.notices': request(empty, async () => {
      const account = client.provider.uid()
      if (!account) return []
      const seen = (await game.open()).hall?.seen
      return client.hallNotices(account,seen?.account === account ? seen.seq : 0)
    }),
    'hall.seen': request(input => ({seq:boundedInt(fields(input,['seq']).seq,1,Number.MAX_SAFE_INTEGER)}), async ({seq}) => {
      const current = active(), account = client.provider.uid()!
      await game.multiplayerWrite(account,current.signal,g => ({...g,hall:{...g.hall,seen:{account,
        seq:Math.max(g.hall?.seen?.account === account ? g.hall.seen.seq : 0,seq)}}}))
    }),
    'account.status': request(empty, async () => {
      const uid = client.provider.uid()
      const verified = !!uid && tokenClaims((await client.getSession()).idToken)?.email_verified === true
      return { uid, verified, online: !!relay?.online, replaced, error: lastError,
        levelRule: (await game.open()).multiplayer?.levelRule ?? 'free' }
    }),
    'account.signUp': request(credentials, p => accountChange(() => client.signUp(p.email, p.password))),
    'account.signIn': request(credentials, p => accountChange(() => client.signIn(p.email, p.password))),
    'account.signOut': request(empty, () => accountChange(client.signOut)),
    'account.verify': request(empty, () => client.sendVerificationEmail()),
    'account.refresh': request(empty, async () => {
      const { uid, idToken } = await client.refreshIdToken()
      if (tokenClaims(idToken)?.email_verified === true) await hooks.refreshAccount?.()
      if (hooks.canPlay?.() !== false && !replaced && (options.baseUrl ?? relayBaseUrl)) {
        if (relay?.online) await relay.refreshLobby()
        else start(true)
      }
      return uid
    }),
    'multiplayer.connect': request(empty, () => start(true)),
    'profile.get': request((input): { uid: string } | null | undefined => {
      const { uid } = fields(input ?? {}, ['uid'])
      return uid === undefined ? undefined : { uid: identifier(uid) }
    }, async p => {
      const profile = await (p ? client.getProfile(p.uid) : ownProfile())
      return profile?.party ? { ...profile, party:profile.party.map(publicMember) } : profile
    }),
    'profile.create': request(key('name'), async name => {
      await client.createProfile(name)
      if (!replaced && !relay?.online && (options.baseUrl ?? relayBaseUrl)) start(true)
      return ownProfile()
    }),
    'profile.update': request(appearance, async p => {
      await client.updateAppearance(p.look, p.lines, p.name)
      if (p.name !== undefined) await relay?.refreshLobby()
    }),
    'friends.lookup': request(key('code'), client.lookupFriendCode),
    'friends.request': request(key('code'), client.sendFriendRequest),
    'friends.incoming': request(empty, client.listIncomingRequests),
    'friends.accept': request(key('from'), async from => {
      await client.acceptFriendRequest(from)
      await relay?.refreshLobby()
    }),
    'friends.decline': request(key('from'), client.declineFriendRequest),
    'friends.list': request(empty, client.listFriends),
    'friends.presence': request(empty, () => relay?.online ? [...presence] : []),
    'multiplayer.rooms': request(empty, () => ({ battle: [...battles.keys()], trade: [...trades.keys()] })),
    'multiplayer.invites': request(empty, () => [...invites.values()].filter(i => i.deadline > Date.now())),
    'battle.invite': request(battleInvite, async p => {
      const current = active()
      const levelRule = p.levelRule ?? (await game.open()).multiplayer?.levelRule ?? 'free'
      if (!current.online) throw offline()
      await game.rememberRule(levelRule, client.provider.uid()!, current.signal)
      current.lobby({ type: 'invite', kind: 'battle', to: p.to, rules: { levelRule } })
    }),
    'battle.answer': answerRequest,
    'battle.team': request(roster, async p => {
      const current = active(), state = await game.open()
      current.room(p.roomId, { type: 'team', keyStone: !!state.keyStone, team: p.uids.map(uid => signedMember(state, uid)) })
    }),
    'battle.move': request(move, ({ roomId, seq, move }) => active().room(roomId, { type: 'battle.move', seq, move })),
    'battle.replace': request(input => {
      const p = fields(input, ['roomId', 'slot'])
      return { roomId: identifier(p.roomId), slot: boundedInt(p.slot, 0, 2) }
    }, p => active().room(p.roomId, { type: 'battle.replace', slot: p.slot })),
    'battle.auto': request(input => {
      const { roomId, enabled } = fields(input, ['roomId', 'enabled'])
      if (typeof enabled !== 'boolean') invalidRequest()
      return { roomId: identifier(roomId), enabled }
    }, p => active().room(p.roomId, { type: 'battle.auto', enabled: p.enabled })),
    'battle.forfeit': request(roomId, id => active().room(id, { type: 'battle.forfeit' })),
    'battle.current': request(roomId, id => {
      const frame = battles.get(id), until = relay?.reconnectUntil(id)
      if (!frame) return null
      return { ...frame, ...(frame.opponent && { opponent: { ...frame.opponent, titleTier: titleTier(frame.opponent.trainerTitle) } }),
        ...('reconnectDeadline' in frame && until && { reconnectDeadline: { ...frame.reconnectDeadline, ally: until } }) }
    }),
    'trade.invite': request(key('to'), to => active().lobby({ type: 'invite', kind: 'trade', to })),
    'trade.answer': answerRequest,
    'trade.offer': request(input => {
      const { roomId, uid } = fields(input, ['roomId', 'uid'])
      return { roomId: identifier(roomId), uid: identifier(uid) }
    }, async p => {
      const current = active(), state=await game.open()
      const offer=tradeOffer(state,p.uid)
      signedMember(state,p.uid)
      for (const [room, uid] of reserved) {
        if (uid === p.uid && room !== p.roomId) throw new MultiplayerError('ALREADY_OFFERED', '다른 교환에서 제시한 포켓몬입니다.')
      }
      current.room(p.roomId, { type: 'trade.offer', offer })
      reserved.set(p.roomId, p.uid)
    }),
    'trade.confirm': request(input => {
      const p = fields(input, ['roomId', 'revision'])
      return { roomId: identifier(p.roomId), revision: boundedInt(p.revision, 0, Number.MAX_SAFE_INTEGER) }
    }, async p => {
      const current = active(), state = await game.open(), displayed = trades.get(p.roomId)
      if (!displayed?.offers.ally || displayed.status !== 'offered' || displayed.revision !== p.revision) invalidRequest()
      const uid=outgoingUid(state, displayed.offers.ally)
      tradeOffer(state, uid)
      signedMember(state,uid)
      current.room(p.roomId, { type: 'trade.confirm', revision: p.revision })
    }),
    'trade.cancel': request(roomId, id => active().room(id, { type: 'trade.cancel' })),
    'trade.current': request(roomId, id => {
      const trade = trades.get(id)
      if (!trade) return null
      const { ally, foe } = trade.offers
      const received=trade.received && publicMember(trade.received)
      const target=trade.evolvesTo && received && publicMember({speciesId:trade.evolvesTo, shiny:received.shiny,
        form:evolutionRules(battleDex[received.speciesId - 1],received.form).find(rule=>rule.trade && rule.to===trade.evolvesTo)?.toForm})
      return { ...trade, received, resultMember:target || received,
        offers:{ally:ally && publicMember(ally), foe:foe && publicMember(foe)} }
    }),
    'trade.pending': request(empty, () => recover()),
    'trade.claim': request(input => {
      if (fields(input, ['confirm']).confirm !== true) invalidRequest()
      return { confirm: true } as const
    }, () => recover(true)),
    'records.get': request(key('friendUid'), uid => active().records(uid)),
  }
  return { handlers, start, syncProfile, flushHall, problem,
    suspend() {
      observed = undefined
      const wasReplaced = replaced
      reset()
      replaced = wasReplaced
    },
    async close() { closed = true; reset(); await accounts; await profileWrites; await Promise.all(applying.values()) },
  }
}

type Handlers = ReturnType<typeof multiplayerPanel>['handlers']
type Reply<T> = T extends void ? null : T
type Payload<F extends (input: unknown) => unknown> = F extends { field: infer K extends string } ? Record<K, string> :
  ReturnType<F> extends void ? null | undefined : ReturnType<F>

/** Public Orca panel IPC contract. Void commands reply with JSON null. */
export type MultiplayerRequests = { [K in keyof Handlers]: {
  input: Payload<Handlers[K]['parse']>
  output: Reply<Awaited<ReturnType<Handlers[K]['run']>>>
} }

declare module 'orca' {
  interface PluginRequests extends MultiplayerRequests {}
}
