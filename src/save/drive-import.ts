// Compatibility for the one-time Drive import. Remove with google.ts and oauth.ts next release.
import { google } from './google.ts'
import type { Credentials, Node } from './google.ts'
import { digestPattern, object, SaveError } from './format.ts'
import type { Validate } from './format.ts'
import type { SaveFetch } from './firestore.ts'
import type { SaveHost } from './local.ts'

const key = 'pokemon.google.v1'

export function driveImport(host: SaveHost, fetcher: SaveFetch, validate: Validate) {
  async function credentials() {
    const raw = await host.secrets.get(key)
    if (raw === null) return null
    try {
      const parsed: unknown = JSON.parse(raw)
      if (object(parsed) && typeof parsed.clientId === 'string' && typeof parsed.refreshToken === 'string' && parsed.refreshToken &&
          typeof parsed.owner === 'string' && digestPattern.test(parsed.owner) &&
          (parsed.clientSecret === undefined || typeof parsed.clientSecret === 'string')) return parsed as unknown as Credentials
    } catch { /* Keep the credentials available for recovery. */ }
    throw new SaveError('Drive 연결 정보를 읽을 수 없습니다. 운영체제 키 저장소를 확인해 주세요.')
  }

  async function open(creds: Credentials, signal: AbortSignal) {
    const client = google(fetcher, signal)
    const token = await client.tokens(creds, { grant_type: 'refresh_token', refresh_token: creds.refreshToken })
    const drive = client.drive(token.access)
    if (await drive.owner(creds) !== creds.owner) throw new SaveError('Drive 백업 계정이 바뀌었습니다.')
    if (token.refresh && token.refresh !== creds.refreshToken) {
      await host.secrets.set(key, JSON.stringify({ ...creds, refreshToken: token.refresh }))
    }
    const { heads } = await drive.history(null)
    return { heads, download: (head: Node) => drive.download(head, validate) }
  }
  return { credentials, open, disconnect: () => host.secrets.delete(key) }
}
