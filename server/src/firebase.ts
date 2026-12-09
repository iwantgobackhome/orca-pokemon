import { integer, RelayError, object, requireValue, uid } from './protocol'
import { appearance } from './trainer'

export const jwksUrl = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
export type Identity = { uid: string; expires: number }
export type Verify = (token: string, project: string) => Promise<Identity>
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Jwk = JsonWebKey & { kid: string }

function bytes(part: string) {
  requireValue(/^[A-Za-z0-9_-]+$/.test(part), 'unauthorized')
  const decoded = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
  const result = new Uint8Array(decoded.length)
  for (let i = 0; i < decoded.length; i++) result[i] = decoded.charCodeAt(i)
  return result
}
const jwtDecoder = new TextDecoder(), jwtEncoder = new TextEncoder()
const signatureAlgorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
export function createVerifier(request: Fetch = fetch, now = Date.now): Verify {
  type PublicKey = { jwk: Jwk; imported?: Promise<CryptoKey> }
  let keys = new Map<string, PublicKey>()
  let expires = 0
  let fetched = -Infinity
  let loading: Promise<void> | undefined
  async function refresh() {
    const response = await request(jwksUrl)
    requireValue(response.ok, 'auth_service_unavailable')
    const body = await response.json<{ keys: Jwk[] }>()
    const active = new Map<string, PublicKey>()
    for (const key of body.keys) {
      if (key.kty === 'RSA' && key.kid && (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig')) {
        active.set(key.kid, { jwk: key })
      }
    }
    requireValue(active.size, 'auth_service_unavailable')
    keys = active
    fetched = now()
    const ttl = Number(response.headers.get('cache-control')?.match(/(?:^|[,\s])max-age=(\d+)/i)?.[1] ?? 300)
    expires = fetched + ttl * 1000
  }
  return async (token, project) => {
    try {
      const parts = token.split('.')
      requireValue(project && parts.length === 3, 'unauthorized')
      const [head, body, sig] = parts
      const decode = (part: string): unknown => JSON.parse(jwtDecoder.decode(bytes(part)))
      const header = decode(head)
      requireValue(object(header) && header.alg === 'RS256' && typeof header.kid === 'string', 'unauthorized')
      if (now() >= expires || (!keys.has(header.kid) && now() - fetched >= 60_000)) {
        loading ??= refresh().finally(() => { loading = undefined })
        await loading
      }
      const entry = keys.get(header.kid)
      requireValue(entry, 'unauthorized')
      // Refresh replaces the entire keyset. Concurrent requests for this kid
      // share only its key import; each token still gets its own RSA verification.
      entry.imported ??= crypto.subtle.importKey('jwk', entry.jwk, signatureAlgorithm, false, ['verify'])
      const key = await entry.imported
      requireValue(await crypto.subtle.verify(signatureAlgorithm, key, bytes(sig),
        jwtEncoder.encode(head + '.' + body)), 'unauthorized')
      const claims = decode(body)
      const seconds = Math.floor(now() / 1000)
      requireValue(object(claims) && claims.aud === project && claims.iss === 'https://securetoken.google.com/' + project &&
        uid(claims.sub) && claims.email_verified === true && integer(claims.exp, seconds + 1) &&
        integer(claims.iat, 0, seconds) && integer(claims.auth_time, 0, seconds), 'unauthorized')
      return { uid: claims.sub, expires: claims.exp * 1000 }
    } catch (error) {
      if (error instanceof RelayError) throw error
      throw new RelayError('unauthorized')
    }
  }
}

export async function activeSaveDevice(project:string, owner:string, token:string, device:string, request:Fetch=fetch) {
  const url='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/databases/(default)/documents/sessions/'+encodeURIComponent(owner)+'?mask.fieldPaths=deviceId'
  const response=await request(url,{headers:{Authorization:'Bearer '+token}})
  requireValue(response.ok,'session_unavailable')
  const doc=await response.json<{fields?:{deviceId?:{stringValue?:string}}}>()
  requireValue(doc.fields?.deviceId?.stringValue===device,'session_replaced')
}

export function createDirectory(request: Fetch = fetch) {
  function trainer(project: string, id: string) {
    requireValue(uid(id), 'invalid_uid')
    return 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(project) +
      '/databases/(default)/documents/trainers/' + encodeURIComponent(id)
  }
  function get(url: string, token: string) {
    return request(url, { headers: { Authorization: 'Bearer ' + token } })
  }
  return {
    async friends(project: string, id: string, token: string): Promise<string[]> {
      const friends = new Set<string>()
      let page = ''
      do {
        const url = new URL(trainer(project, id) + '/friends')
        url.searchParams.set('pageSize', '300')
        url.searchParams.set('mask.fieldPaths', 'since')
        if (page) url.searchParams.set('pageToken', page)
        const response = await get(url.href, token)
        requireValue(response.ok, 'friend_directory_unavailable')
        const data = await response.json<{ documents?: { name: string }[]; nextPageToken?: string }>()
        for (const document of data.documents ?? []) {
          const friend = document.name.split('/').pop()
          if (uid(friend) && friend !== id) friends.add(friend)
        }
        page = data.nextPageToken ?? ''
      } while (page)
      return [...friends]
    },
    async isFriend(project: string, id: string, friend: string, token: string): Promise<boolean> {
      requireValue(uid(friend), 'invalid_uid')
      const response = await get(trainer(project, id) + '/friends/' + encodeURIComponent(friend), token)
      if (response.status === 403 || response.status === 404) return false
      requireValue(response.ok, 'friend_directory_unavailable')
      return true
    },
    async profile(project: string, id: string, token: string, hall = false) {
      const response = await get(trainer(project, id) + '?mask.fieldPaths=name&mask.fieldPaths=look&mask.fieldPaths=lines&mask.fieldPaths=title' +
        (hall ? '&mask.fieldPaths=stats.championWins' : ''), token)
      requireValue(response.ok, 'trainer_profile_unavailable')
      type Value = { stringValue?: string; integerValue?: string | number; mapValue?: { fields?: Record<string, Value> } }
      const fields = (await response.json<{ fields?: Record<string, Value> }>()).fields
      const name = fields?.name?.stringValue
      requireValue(typeof name === 'string' && Array.from(name).length >= 2 && Array.from(name).length <= 12, 'invalid_trainer_name')
      const look = fields?.look?.mapValue?.fields, lines = fields?.lines?.mapValue?.fields
      return { uid: id, name, ...(hall && { championWins:Number(fields?.stats?.mapValue?.fields?.championWins?.integerValue ?? 0) }),
        ...appearance({ job: look?.job?.stringValue, variant: Number(look?.variant?.integerValue) },
        { greeting: lines?.greeting?.stringValue, victory: lines?.victory?.stringValue, defeat: lines?.defeat?.stringValue }, fields?.title?.stringValue) }
    },
  }
}
export const firebase = { verify: createVerifier(), directory: createDirectory() }
