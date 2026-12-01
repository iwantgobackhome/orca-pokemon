import { randomBytes } from 'node:crypto'
import { object } from '../save/format.ts'
import type { FirebaseConfig } from './config.ts'
import type { Session } from './auth.ts'
import { defaultAppearance, validLines, validLook } from './appearance.ts'
import type { TrainerLook, TrainerLines } from './appearance.ts'
import { badResponse, MultiplayerError } from './rest.ts'
import type { Rest } from './rest.ts'

export interface TrainerProfile {
  uid: string
  name: string
  friendCode: string
  createdAt: string
  showcase: unknown[]
  look: TrainerLook
  title?: string
  lines: TrainerLines
}
type TrainerIdentity = { name: string; look: TrainerLook | null; title?: string }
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
  async function getProfile(db: Db, uid: string): Promise<TrainerProfile | null> {
    const doc = await db.find('trainers/' + userId(uid))
    if (doc === null) return null
    const { name, friendCode, createdAt, showcase, look, lines, title } = fields(doc)
    if (typeof name !== 'string' || typeof friendCode !== 'string' || typeof createdAt !== 'string' ||
        !Array.isArray(showcase) || !validLook(look) || !validLines(lines)) badResponse()
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || [...title].length > 24)) badResponse()
    return { uid, name, friendCode, createdAt, showcase, look, lines, ...(title !== undefined && { title }) }
  }
  async function withProfiles<T>(db: Db, rows: T[], trainerId: (row: T) => string): Promise<(T & TrainerIdentity)[]> {
    const result = []
    for (let index = 0; index < rows.length; index += 8) {
      const batch = await Promise.all(rows.slice(index, index + 8).map(async row => {
        const profile = await getProfile(db, trainerId(row))
        return { ...row, name: profile?.name ?? '알 수 없는 트레이너', look: profile?.look ?? null, ...(profile?.title && { title: profile.title }) }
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
  return {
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
    async updateTitle(uid: string, title: string | undefined) {
      const auth = await getSession()
      if (uid !== auth.uid) throw new MultiplayerError('ACCOUNT_CHANGED', '트레이너 계정이 바뀌었어요.')
      await database(auth).commit([{ update: update('trainers/' + userId(uid), title ? { title: str(title) } : {}),
        updateMask: { fieldPaths: ['title'] }, currentDocument: { exists: true } }])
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
