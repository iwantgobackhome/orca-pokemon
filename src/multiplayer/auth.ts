import { tokenClaims } from './token.ts'
import type { SaveHost } from '../save/local.ts'
import { object } from '../save/format.ts'
import type { FirebaseConfig } from './config.ts'
import { badResponse, MultiplayerError } from './rest.ts'
import type { Rest } from './rest.ts'

export interface Session { uid: string, idToken: string }
const secretKey = 'pokemon.multiplayer.refresh.v1'

export function firebaseAuth(host: Pick<SaveHost, 'secrets'>, config: FirebaseConfig, request: Rest) {
  let session: (Session & { expiresAt: number }) | undefined
  let onVerified: (() => void) | undefined
  let tail = Promise.resolve()
  // Serialize credentials changes, including restoration and rotation during an in-flight logout.
  function serial<T>(operation: () => Promise<T>) {
    const result = tail.then(operation)
    tail = result.then(() => {}, () => {})
    return result
  }
  async function keyring<T>(operation: () => Promise<T>) {
    try { return await operation() } catch {
      throw new MultiplayerError('KEYRING', '로그인 정보를 읽거나 저장할 수 없습니다. 운영체제 키 저장소를 확인해 주세요.')
    }
  }
  const key = '?key=' + encodeURIComponent(config.apiKey)
  const accounts = (action: string, fields: object) => request(
    'https://identitytoolkit.googleapis.com/v1/accounts:' + action + key, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
    })

  async function remember(data: unknown, refresh: boolean) {
    if (!object(data)) badResponse()
    const uid = refresh ? data.user_id : data.localId
    const idToken = refresh ? data.id_token : data.idToken
    const refreshToken = refresh ? data.refresh_token : data.refreshToken
    const expiresIn = Number(refresh ? data.expires_in : data.expiresIn)
    if (typeof uid !== 'string' || !uid || typeof idToken !== 'string' || !idToken ||
        typeof refreshToken !== 'string' || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) badResponse()
    await keyring(() => host.secrets.set(secretKey, refreshToken))
    session = { uid, idToken, expiresAt: Date.now() + Math.min(3600, expiresIn) * 1000 }
    return { uid, idToken }
  }
  async function current(force = false): Promise<Session> {
    if (!force && session && session.expiresAt > Date.now() + 60000) {
      return { uid: session.uid, idToken: session.idToken }
    }
    const token = await keyring(() => host.secrets.get(secretKey))
    if (!token) throw new MultiplayerError('SIGNED_OUT', '멀티플레이 계정에 로그인해 주세요.')
    const data = await request('https://securetoken.googleapis.com/v1/token' + key, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token }),
    })
    const prior = session
    const refreshed = await remember(data, true)
    if (!force && prior?.uid === refreshed.uid && tokenClaims(prior.idToken)?.email_verified !== true &&
        tokenClaims(refreshed.idToken)?.email_verified === true) onVerified?.()
    return refreshed
  }
  const verify = (idToken: string) => accounts('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken })
  return {
    onEmailVerified(listener?: () => void) { onVerified = listener },
    uid: () => session?.uid ?? null,
    signUp: (email: string, password: string) => serial(async () => {
      const auth = await remember(await accounts('signUp', { email, password, returnSecureToken: true }), false)
      try { await verify(auth.idToken) } catch {
        throw new MultiplayerError('VERIFICATION_EMAIL_FAILED', '가입을 마쳤지만 인증 메일을 보내지 못했습니다. 인증 메일을 다시 보내 주세요.')
      }
      return auth.uid
    }),
    signIn: (email: string, password: string) => serial(async () => {
      const auth = await remember(await accounts('signInWithPassword', { email, password, returnSecureToken: true }), false)
      return auth.uid
    }),
    sendVerificationEmail: () => serial(async () => { await verify((await current()).idToken) }),
    // Call after verifying email to immediately pick up the new email_verified claim.
    refreshIdToken: () => serial(() => current(true)),
    getSession: () => serial(() => current()),
    restoreSession: () => serial(async () => {
      try { return await current() } catch (error) {
        if (error instanceof MultiplayerError && error.code === 'SIGNED_OUT') return null
        throw error
      }
    }),
    signOut: () => serial(async () => {
      session = undefined
      await keyring(() => host.secrets.delete(secretKey))
    }),
  }
}
