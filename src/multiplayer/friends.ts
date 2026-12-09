import { randomBytes } from 'node:crypto'
import { object } from '../save/format.ts'
import type { FirebaseConfig } from './config.ts'
import type { Session } from './auth.ts'
import { defaultAppearance, validLines, validLook } from './appearance.ts'
import type { TrainerLook, TrainerLines } from './appearance.ts'
import { badResponse, MultiplayerError } from './rest.ts'
import type { Rest } from './rest.ts'
import { titleTier, type TitleTier } from '../engine/achievements.ts'
import { validParty, validStats, type ProfileSummary } from './profile.ts'
import { hallDay, hallPageSize, hallUid, validHallParty, type HallEntry } from '../engine/battle/hall.ts'

export interface TrainerProfile extends Partial<ProfileSummary> {
  uid: string
  name: string
  friendCode: string
  createdAt: string
  showcase: unknown[]
  look: TrainerLook
  title?: string
  titleTier?: TitleTier | null
  lines: TrainerLines
}
type TrainerIdentity = Pick<TrainerProfile, 'name' | 'title' | 'titleTier' | 'party' | 'stats'> & { look: TrainerLook | null }
type FriendEdge = { uid: string; since: string }
export type Friend = FriendEdge & TrainerIdentity
type RequestRow = { from: string, to: string, createdAt: string, status: 'pending' | 'accepted' | 'declined' }

export type FriendRequest = RequestRow & TrainerIdentity

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const codePattern = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/
function newCode() {
  const chars = Array.from(randomBytes(8), b => alphabet[b % alphabet.length]).join('')
  return chars.slice(0, 4) + '-' + chars.slice(4)
}
function normalizeCode(input: string) {
  const text = input.trim().toUpperCase()
  const code = text.length === 8 ? text.slice(0, 4) + '-' + text.slice(4) : text
  if (!codePattern.test(code)) throw new MultiplayerError('INVALID_CODE', '친구 코드 8자리를 확인해 주세요.')
  return code
}
function userId(value: string) {
  if (!value || value.includes('/') || value === '.' || value === '..') {
    throw new MultiplayerError('INVALID_UID', '트레이너 정보를 확인해 주세요.')
  }
  return value
}
function value(field: unknown): unknown {
  if (!object(field)) badResponse()
  if (typeof field.stringValue === 'string') return field.stringValue
  if (typeof field.timestampValue === 'string') return field.timestampValue
  if (typeof field.booleanValue === 'boolean') return field.booleanValue
  if ('nullValue' in field) return null
  if (typeof field.integerValue === 'string') return Number(field.integerValue)
  if (typeof field.doubleValue === 'number') return field.doubleValue
  if (object(field.arrayValue)) {
    const values = field.arrayValue.values ?? []
    return Array.isArray(values) ? values.map(value) : badResponse()
  }
  if (object(field.mapValue)) return fields(field.mapValue)
  return badResponse()
}
function fields(doc: unknown): Record<string, unknown> {
  if (!object(doc)) badResponse()
  const entries = doc.fields ?? {}
  if (!object(entries)) badResponse()
  return Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, value(v)]))
}
const str = (stringValue: string) => ({ stringValue })
function publicMap(row: Record<string, string | number | boolean>) {
  return { mapValue: { fields: Object.fromEntries(Object.entries(row).map(([key, item]) => [key,
    typeof item === 'string' ? str(item) : typeof item === 'boolean' ? { booleanValue: item } : { integerValue: String(item) }])) } }
}
function appearanceFields(look: TrainerLook, lines: TrainerLines) {
  return {
    look: { mapValue: { fields: { job: str(look.job), variant: { integerValue: String(look.variant) } } } },
    lines: { mapValue: { fields: { greeting: str(lines.greeting), victory: str(lines.victory), defeat: str(lines.defeat) } } },
  }
}
const serverTime = (fieldPath: string) => [{ fieldPath, setToServerValue: 'REQUEST_TIME' }]
const createOnly = { exists: false }
function trainerName(input: string) {
  const name = input.trim()
  if ([...name].length < 2 || [...name].length > 12) throw new MultiplayerError('INVALID_NAME', '트레이너 이름은 2~12자로 입력해 주세요.')
  return name
}
const conflict = (error: unknown) => error instanceof MultiplayerError &&
  ['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'PERMISSION_DENIED'].includes(error.code)

function requestData(doc: unknown): RequestRow {
  const { from, to, createdAt, status } = fields(doc)
  if (typeof from !== 'string' || typeof to !== 'string' || typeof createdAt !== 'string' ||
      (status !== 'pending' && status !== 'accepted' && status !== 'declined')) badResponse()
  return { from, to, createdAt, status }
}

export function firestoreFriends(config: FirebaseConfig, request: Rest, getSession: () => Promise<Session>) {
  const root = 'projects/' + config.projectId + '/databases/(default)/documents'
  const url = 'https://firestore.googleapis.com/v1/' + root
  function database(auth: Session) {
    const headers = { Authorization: 'Bearer ' + auth.idToken, 'Content-Type': 'application/json' }
    const read = (path: string, query = '') =>
      request(url + '/' + path.split('/').map(encodeURIComponent).join('/') + query, { headers })
    const post = (op: string, body: object) => request(url + ':' + op, { method: 'POST', headers, body: JSON.stringify(body) })
    return {
      read,
      async find(path: string) {
        try { return await read(path) } catch (error) {
          if (error instanceof MultiplayerError && error.code === 'NOT_FOUND') return null
          throw error
        }
      },
      commit: (writes: object[]) => post('commit', { writes }),
      query: (structuredQuery: object) => post('runQuery', { structuredQuery }),
    }
  }
  type Db = ReturnType<typeof database>
  function hallEntry(doc: unknown): HallEntry {
    if (!object(doc) || typeof doc.name !== 'string') return badResponse()
    return hallData(doc.name.split('/').pop(),fields(doc))
  }
  function hallData(uid: unknown, {snapshot, version, registeredAt, wins, losses, clears,receiptsVersion}: Record<string,unknown>): HallEntry {
    if (typeof snapshot !== 'string') return badResponse()
    const p = JSON.parse(snapshot)
    if (!object(p) || !hallUid(p.uid) || p.uid !== uid || !validHallParty(p.party) || !validLook(p.look) ||
        !validLines(p.lines) || typeof p.name !== 'string' || typeof p.keyStone !== 'boolean' ||
        (p.title !== undefined && typeof p.title !== 'string') || ![version,registeredAt,wins,losses,clears].every(Number.isSafeInteger)) return badResponse()
    return { ...(receiptsVersion===1 && {receiptsVersion:1 as const}),uid:p.uid, party:p.party, name:p.name, keyStone:p.keyStone, look:p.look, lines:p.lines, ...(p.title && {title:p.title}),
      version:Number(version), registeredAt:Number(registeredAt), wins:Number(wins), losses:Number(losses), clears:Number(clears) }
  }
  async function getProfile(db: Db, uid: string): Promise<TrainerProfile | null> {
    const doc = await db.find('trainers/' + userId(uid))
    if (doc === null) return null
    const { name, friendCode, createdAt, showcase, look, lines, title, stats, party } = fields(doc)
    if (typeof name !== 'string' || typeof friendCode !== 'string' || typeof createdAt !== 'string' ||
        !Array.isArray(showcase) || !validLook(look) || !validLines(lines)) badResponse()
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || [...title].length > 24)) badResponse()
    return { uid, name, friendCode, createdAt, showcase, look, lines, ...(title !== undefined && { title, titleTier: titleTier(title) }),
      ...(validStats(stats) && { stats }), ...(validParty(party) && { party }) }
  }
  async function withProfiles<T>(db: Db, rows: T[], trainerId: (row: T) => string): Promise<(T & TrainerIdentity)[]> {
    const result = []
    for (let index = 0; index < rows.length; index += 8) {
      const batch = await Promise.all(rows.slice(index, index + 8).map(async row => {
        const profile = await getProfile(db, trainerId(row))
        return { ...row, name: profile?.name ?? '알 수 없는 트레이너', look: profile?.look ?? null,
          ...(profile?.title && { title: profile.title, titleTier: profile.titleTier }),
          ...(profile?.stats && { stats: profile.stats }), ...(profile?.party && { party: profile.party }) }
      }))
      result.push(...batch)
    }
    return result
  }
  function update(path: string, fields: Record<string, unknown>) {
    return { name: root + '/' + path, fields }
  }
  async function answer(fromUid: string, status: 'accepted' | 'declined') {
    const from = userId(fromUid), auth = await getSession(), to = userId(auth.uid)
    const db = database(auth), path = 'friendRequests/' + from + '_' + to
    const writes: object[] = [{ update: update(path, { status: str(status) }),
      updateMask: { fieldPaths: ['status'] }, currentDocument: { exists: true } }]
    if (status === 'accepted') {
      for (const [owner, friend] of [[from, to], [to, from]]) {
        writes.push({ update: update('trainers/' + owner + '/friends/' + friend, {}),
          updateTransforms: serverTime('since'), currentDocument: createOnly })
      }
    }
    try { await db.commit(writes) } catch (error) {
      if (!conflict(error)) throw error
      // A retried response can follow a successful commit whose response was lost.
      const previous = requestData(await db.read(path))
      if (previous.from !== from || previous.to !== to || previous.status !== status) throw error
    }
  }
  async function lookup(db: Db, code: string) {
    const doc = await db.find('friendCodes/' + code)
    if (doc === null) throw new MultiplayerError('UNKNOWN_CODE', '해당 친구 코드를 찾을 수 없습니다.')
    const { uid } = fields(doc)
    if (typeof uid !== 'string') badResponse()
    return userId(uid)
  }
  async function updatePublicProfile(uid: string, changes: Partial<ProfileSummary> & { title?: string | null }) {
    const auth = await getSession()
    if (uid !== auth.uid) throw new MultiplayerError('ACCOUNT_CHANGED', '트레이너 계정이 바뀌었어요.')
    const fields = { ...(changes.title && { title: str(changes.title) }), ...(changes.stats && { stats: publicMap(changes.stats) }),
      ...(changes.party && { party: { arrayValue: { values: changes.party.map(publicMap) } } }) }
    await database(auth).commit([{ update: update('trainers/' + userId(uid), fields),
      updateMask: { fieldPaths: Object.keys(changes) }, currentDocument: { exists: true } }])
  }
  return {
    updatePublicProfile,
    async hallEntry(uid: string) {
      const doc = await database(await getSession()).find('hallOfFame/' + userId(uid))
      return doc ? hallEntry(doc) : null
    },
    async hallToday() {
      const doc=await database(await getSession()).find('hallMeta/today')
      if (!doc) return []
      const {day,entries}=fields(doc)
      if (day!==hallDay(Date.now())) return []
      const rows=typeof entries==='string' && JSON.parse(entries)
      if (!Array.isArray(rows) || rows.length>5) return badResponse()
      return rows.map(row=>hallData(row.uid,row.data))
    },
    async hallRanking(after?: {rankScore:number; wins:number; registeredAt:number; uid:string}) {
      const q=await database(await getSession()).query({from:[{collectionId:'hallOfFame'}],limit:hallPageSize,
        where:{fieldFilter:{field:{fieldPath:'rankScore'},op:'GREATER_THAN_OR_EQUAL',value:{integerValue:'0'}}},
        orderBy:['rankScore','wins','registeredAt','__name__'].map((fieldPath,i)=>({field:{fieldPath},direction:i<2?'DESCENDING':'ASCENDING'})),
        ...(after && {startAt:{before:false,values:[...[after.rankScore,after.wins,after.registeredAt].map(n=>({integerValue:String(n)})),
          {referenceValue:root+'/hallOfFame/'+userId(after.uid)}]}})})
      if (!Array.isArray(q)) return badResponse()
      return q.filter(r=>r.document).map(r=>{
        const rankScore=fields(r.document).rankScore
        if (typeof rankScore!=='number' || !Number.isSafeInteger(rankScore) || rankScore<0 || rankScore>1000000) return badResponse()
        return {...hallEntry(r.document),rankScore}
      })
    },
    async hallRecent(after?: { registeredAt:number; uid:string },limit=hallPageSize) {
      const db = database(await getSession())
      const rows = await db.query({ from:[{collectionId:'hallOfFame'}], limit,
        orderBy:['registeredAt','__name__'].map(fieldPath=>({field:{fieldPath},direction:'DESCENDING'})),
        ...(after && {startAt:{before:false,values:[{integerValue:String(after.registeredAt)},
          {referenceValue:root+'/hallOfFame/'+userId(after.uid)}]}}) })
      if (!Array.isArray(rows)) return badResponse()
      return rows.filter(r => r.document).map(r => hallEntry(r.document))
    },
    async hallNotices(account:string, since:number) {
      const auth = await getSession()
      if (auth.uid !== account) return []
      const headers = { Authorization:'Bearer '+auth.idToken,'Content-Type':'application/json' }
      const rows = await request(url+'/hallOfFame/'+encodeURIComponent(account)+':runQuery',{method:'POST',headers,
        body:JSON.stringify({structuredQuery:{from:[{collectionId:'results'}],limit:20,
          where:{fieldFilter:{field:{fieldPath:'seq'},op:'GREATER_THAN',value:{integerValue:String(since)}}},
          orderBy:[{field:{fieldPath:'seq'},direction:'ASCENDING'}]}})})
      if (!Array.isArray(rows)) return badResponse()
      return rows.filter(r=>r.document).map(row=>{
        const {name,defended,seq} = fields(row.document)
        if (typeof name !== 'string' || typeof defended !== 'boolean' || typeof seq !== 'number') return badResponse()
        return {name,defended,seq}
      })
    },
    updateTitle: (uid: string, title: string | undefined) => updatePublicProfile(uid, { title: title ?? null }),
    async lookupFriendCode(input: string) {
      return lookup(database(await getSession()), normalizeCode(input))
    },
    async getProfile(uid?: string) {
      const auth = await getSession()
      return getProfile(database(auth), uid ?? auth.uid)
    },
    async createProfile(input: string): Promise<TrainerProfile> {
      const name = trainerName(input)
      const auth = await getSession(), uid = userId(auth.uid), db = database(auth)
      const existing = await getProfile(db, uid)
      if (existing) return existing
      const { look, lines } = defaultAppearance()
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = newCode(), codePath = 'friendCodes/' + code
        try {
          await db.commit([
            { update: update(codePath, { uid: str(uid) }), currentDocument: createOnly },
            { update: update('trainers/' + uid, { name: str(name), friendCode: str(code), showcase: { arrayValue: {} },
              ...appearanceFields(look, lines) }),
              updateTransforms: serverTime('createdAt'), currentDocument: createOnly },
          ])
        } catch (error) {
          if (!conflict(error)) throw error
          const winner = await getProfile(db, uid)
          if (winner) return winner
          if (await db.find(codePath)) continue
          throw error
        }
        return await getProfile(db, uid) ?? badResponse()
      }
      throw new MultiplayerError('CODE_COLLISION', '친구 코드를 발급하지 못했습니다. 다시 시도해 주세요.')
    },
    async updateAppearance(look: TrainerLook, lines: TrainerLines, name?: string) {
      if (!validLook(look)) throw new MultiplayerError('INVALID_LOOK', '트레이너 직업과 의상을 확인해 주세요.')
      if (!validLines(lines)) throw new MultiplayerError('INVALID_LINES', '인사, 승리, 패배 대사를 각각 1~30자로 입력해 주세요.')
      const values = { ...appearanceFields(look, lines), ...(name !== undefined && { name: str(trainerName(name)) }) }
      const auth = await getSession(), db = database(auth)
      await db.commit([{ update: update('trainers/' + userId(auth.uid), values),
        updateMask: { fieldPaths: Object.keys(values) }, currentDocument: { exists: true } }])
    },
    async sendFriendRequest(input: string) {
      const code = normalizeCode(input), auth = await getSession(), from = userId(auth.uid), db = database(auth)
      const to = await lookup(db, code)
      if (to === from) throw new MultiplayerError('SELF_REQUEST', '자신에게는 친구 요청을 보낼 수 없습니다.')
      const path = 'friendRequests/' + from + '_' + to
      try {
        await db.commit([{ update: update(path, { from: str(from), to: str(to), status: str('pending') }),
          updateTransforms: serverTime('createdAt'), currentDocument: createOnly }])
      } catch (error) {
        if (!conflict(error)) throw error
        // The sender can read an existing outgoing request. Missing private requests can be denied.
        const existing = await db.find(path).catch(() => null)
        if (existing === null) throw error
        const previous = requestData(existing)
        if (previous.from !== from || previous.to !== to || previous.status !== 'pending') throw error
      }
      return to
    },
    async listIncomingRequests(): Promise<FriendRequest[]> {
      const auth = await getSession()
      const db = database(auth)
      const rows = await db.query({
        from: [{ collectionId: 'friendRequests' }],
        where: { fieldFilter: { field: { fieldPath: 'to' }, op: 'EQUAL', value: str(auth.uid) } },
      })
      if (!Array.isArray(rows)) badResponse()
      const pending = rows.flatMap(row => {
        if (!object(row)) badResponse()
        if (!row.document) return []
        const item = requestData(row.document)
        return item.to === auth.uid && item.status === 'pending' ? [item] : []
      })
      return withProfiles(db, pending, row => row.from)
    },
    acceptFriendRequest: (from: string) => answer(from, 'accepted'),
    declineFriendRequest: (from: string) => answer(from, 'declined'),
    async listFriends(): Promise<Friend[]> {
      const auth = await getSession(), db = database(auth), friends: FriendEdge[] = [], seen = new Set<string>()
      const params = new URLSearchParams({ pageSize: '100' })
      do {
        const page = await db.read('trainers/' + userId(auth.uid) + '/friends', '?' + params)
        if (!object(page)) badResponse()
        const docs = page.documents ?? []
        if (!Array.isArray(docs)) badResponse()
        for (const doc of docs) {
          const { since } = fields(doc)
          if (!object(doc) || typeof doc.name !== 'string' || typeof since !== 'string') badResponse()
          const uid = doc.name.split('/').pop()
          if (!uid) badResponse()
          friends.push({ uid, since })
        }
        if (!page.nextPageToken) break
        if (typeof page.nextPageToken !== 'string' || seen.has(page.nextPageToken)) badResponse()
        seen.add(page.nextPageToken)
        params.set('pageToken', page.nextPageToken)
      } while (true)
      return withProfiles(db, friends, row => row.uid)
    },
  }
}
