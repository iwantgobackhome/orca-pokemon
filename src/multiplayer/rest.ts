import { object } from '../save/format.ts'
import type { Fetch } from '../save/google.ts'
import type { FirebaseConfig } from './config.ts'

export class MultiplayerError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export function badResponse(): never {
  throw new MultiplayerError('BAD_RESPONSE', '멀티플레이 서버의 응답 형식을 확인할 수 없습니다.')
}

function failure(status: number, data: unknown) {
  const error = object(data) && object(data.error) ? data.error : {}
  // Auth uses message for its machine code, Firestore uses status. Never display provider text.
  const authCode = typeof error.message === 'string' ? error.message.split(/[:\s]/, 1)[0] : ''
  const code = /^[A-Z][A-Z0-9_]+$/.test(authCode) ? authCode :
    typeof error.status === 'string' && /^[A-Z_]+$/.test(error.status) ? error.status : 'HTTP_' + status
  const messages: Record<string, string> = {
    EMAIL_EXISTS: '이미 가입한 이메일입니다. 로그인해 주세요.',
    INVALID_EMAIL: '이메일 주소를 확인해 주세요.',
    WEAK_PASSWORD: '더 긴 비밀번호를 입력해 주세요.',
    INVALID_LOGIN_CREDENTIALS: '이메일 또는 비밀번호를 확인해 주세요.',
    INVALID_PASSWORD: '이메일 또는 비밀번호를 확인해 주세요.',
    EMAIL_NOT_FOUND: '이메일 또는 비밀번호를 확인해 주세요.',
    USER_DISABLED: '사용이 중지된 계정입니다.',
    OPERATION_NOT_ALLOWED: 'Firebase에서 이메일 로그인을 사용 설정해 주세요.',
    INVALID_REFRESH_TOKEN: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    TOKEN_EXPIRED: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    INVALID_ID_TOKEN: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    USER_NOT_FOUND: '계정을 찾을 수 없습니다. 다시 로그인해 주세요.',
    PERMISSION_DENIED: '요청 권한이 없습니다. 이메일 인증과 친구 요청 상태를 확인해 주세요.',
    ALREADY_EXISTS: '이미 등록된 항목입니다.',
    FAILED_PRECONDITION: '이미 처리되었거나 상태가 바뀌었습니다. 다시 확인해 주세요.',
    NOT_FOUND: '요청한 항목을 찾을 수 없습니다.',
  }
  const message = messages[code] ?? (status === 429 || code === 'TOO_MANY_ATTEMPTS_TRY_LATER'
    ? '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.'
    : status >= 500 ? '멀티플레이 서버가 일시적으로 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요.'
    : '멀티플레이 요청을 마치지 못했습니다. 연결과 Firebase 설정을 확인해 주세요.')
  return new MultiplayerError(status === 408 || status >= 500 ? 'NETWORK' : code, message)
}

export function firebaseRest(config: FirebaseConfig, fetcher: Fetch) {
  return async (url: string, init: RequestInit = {}): Promise<unknown> => {
    if (!config.apiKey || !/^[a-z0-9][a-z0-9-]*$/.test(config.projectId)) {
      throw new MultiplayerError('CONFIG', '멀티플레이 Firebase 설정을 입력해 주세요.')
    }
    let res: Response
    try {
      res = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
    } catch {
      throw new MultiplayerError('NETWORK', '멀티플레이 서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.')
    }
    let data: unknown
    try { data = await res.json() } catch { if (res.ok) badResponse() }
    if (!res.ok) throw failure(res.status, data)
    return data
  }
}

export type Rest = ReturnType<typeof firebaseRest>
