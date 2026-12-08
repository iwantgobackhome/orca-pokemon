import { requireValue } from './protocol'

// The Worker secret is a service account JSON key for this Firebase project.
let cached: { secret: string; token: string; until: number } | undefined
async function accessToken(secret: string, project: string) {
  if (cached?.secret === secret && cached.until > Date.now()) return cached.token
  const account = JSON.parse(secret)
  requireValue(account.project_id === project && account.client_email && account.private_key, 'hall_unavailable')
  const url = 'https://oauth2.googleapis.com/token'
  const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
  const part = (data: object) => base64(new TextEncoder().encode(JSON.stringify(data)))
  const now = Math.floor(Date.now() / 1000)
  const payload = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part({ iss: account.client_email, aud: url,
    scope: 'https://www.googleapis.com/auth/datastore', iat: now, exp: now + 3600 })
  const pem = account.private_key.replace(/-----[^-]+-----|\s/g, '')
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(payload))
  const reply = await fetch(url, { method:'POST', body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion:payload + '.' + base64(new Uint8Array(signature)) }) })
  requireValue(reply.ok, 'hall_unavailable')
  const body = await reply.json<{access_token:string; expires_in:number}>()
  requireValue(body.access_token && body.expires_in > 60, 'hall_unavailable')
  cached = { secret, token:body.access_token, until:Date.now() + (body.expires_in - 60) * 1000 }
  return cached.token
}

export type HallDocument = { data: Record<string,string|number|boolean>; revision: string }
export type HallWrite = { path:string; data:HallDocument['data']; revision?:string }
export type HallRow = HallDocument & {uid:string}
export interface HallStore {
  get(path: string): Promise<HallDocument | null>
  commit(writes: HallWrite[]): Promise<boolean>
  entries(order: 'recent'|'uid', limit: number, after?: string): Promise<HallRow[]>
}
type FireDoc = {name:string; updateTime:string; fields:Record<string,{stringValue?:string;integerValue?:string;booleanValue?:boolean}>}
function decode(doc: FireDoc) {
  return { revision:doc.updateTime, data:Object.fromEntries(Object.entries(doc.fields).map(([k,v]) =>
    [k, v.stringValue ?? v.booleanValue ?? Number(v.integerValue)])) }
}
export async function firestoreHall(project: string, secret?: string): Promise<HallStore> {
  requireValue(secret,'hall_unavailable')
  const token = await accessToken(secret,project)
  const root = 'projects/' + project + '/databases/(default)/documents'
  const base = 'https://firestore.googleapis.com/v1/' + root
  const headers = { Authorization:'Bearer ' + token, 'Content-Type':'application/json' }
  return {
    async get(path) {
      const r = await fetch(base + '/' + path.split('/').map(encodeURIComponent).join('/'), { headers })
      if (r.status === 404) return null
      requireValue(r.ok,'hall_unavailable')
      return decode(await r.json<FireDoc>())
    },
    async entries(order,limit,after) {
      const direction = order === 'recent' ? 'DESCENDING' : 'ASCENDING'
      const fields = order === 'recent' ? ['registeredAt','__name__'] : ['__name__']
      const structuredQuery = {from:[{collectionId:'hallOfFame'}],limit,
        orderBy:fields.map(fieldPath=>({field:{fieldPath},direction})),
        ...(after && {startAt:{before:false,values:[{referenceValue:root+'/hallOfFame/'+after}]}})}
      const r = await fetch(base+':runQuery',{method:'POST',headers,body:JSON.stringify({structuredQuery})})
      requireValue(r.ok,'hall_unavailable')
      return (await r.json<{document?:FireDoc}[]>()).flatMap(({document})=>document ?
        [{uid:document.name.split('/').pop()!,...decode(document)}] : [])
    },
    async commit(rows) {
      const writes = rows.map(({ path, data, revision }) => ({
        update: { name:root + '/' + path, fields:Object.fromEntries(Object.entries(data).map(([k,v]) => [k,
          typeof v === 'number' ? {integerValue:String(v)} : typeof v === 'boolean' ? {booleanValue:v} : {stringValue:v}])) },
        currentDocument:revision ? {updateTime:revision} : {exists:false} }))
      const r = await fetch(base + ':commit', {method:'POST', headers, body:JSON.stringify({writes})})
      if (r.ok) return true
      const e = await r.json<{error?:{status?:string}}>()
      if (['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(e.error?.status ?? '')) return false
      requireValue(false,'hall_unavailable')
    },
  }
}
