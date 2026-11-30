// Legacy desktop OAuth. Retained for the Drive migration release, then removed.
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { scope } from './google.ts'
import type { DesktopConfig } from './google.ts'
import { SaveError } from './format.ts'

export interface Exchange { code: string, verifier: string, redirect: string }

export async function loopback(config: DesktopConfig, signal: AbortSignal, exchange: (input: Exchange) => Promise<void>, failed: (message: string) => void) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  let redirect = ''
  let consumed = false
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 10000 }, async (req, res) => {
    const send = (status: number, text: string) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Connection': 'close' })
      res.end(text)
    }
    if (req.method !== 'GET' || !redirect || 'http://' + req.headers.host + '/' !== redirect || !req.url?.startsWith('/?')) {
      return send(404, '로그인 요청을 찾을 수 없습니다.')
    }
    const query = new URLSearchParams(req.url.slice(2))
    if (consumed || query.getAll('state').length !== 1 || query.get('state') !== state) return send(400, '로그인 확인값이 다릅니다.')
    consumed = true
    clearTimeout(timer)
    server.close()
    if (query.has('error') || query.getAll('code').length !== 1 || !query.get('code')) {
      failed('Google 로그인을 마치지 않았습니다. 다시 연결할 수 있습니다.')
      return send(400, '로그인을 마치지 않았습니다. Orca로 돌아가세요.')
    }
    try {
      await exchange({ code: query.get('code')!, verifier, redirect })
      send(200, 'Google 계정을 연결했습니다. 이 창을 닫고 Orca로 돌아가세요.')
    } catch (err) {
      const text = err instanceof SaveError ? err.message : 'Google 계정 연결에 실패했습니다. Orca에서 다시 시도하세요.'
      failed(text)
      send(400, text)
    }
  })
  server.maxConnections = 8
  server.setTimeout(35000)
  const cancel = () => {
    consumed = true
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
  const timer = setTimeout(() => {
    cancel()
    failed('Google 로그인 대기 시간이 끝났습니다. 다시 연결해 주세요.')
  }, 5 * 60 * 1000)
  timer.unref()
  signal.addEventListener('abort', cancel, { once: true })
  server.once('close', () => signal.removeEventListener('abort', cancel))
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    signal.throwIfAborted()
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    server.unref()
    redirect = 'http://127.0.0.1:' + address.port + '/'
    const params = new URLSearchParams({ client_id: config.clientId, response_type: 'code', access_type: 'offline',
      prompt: 'consent select_account', scope, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: 'S256' })
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params }
  } catch {
    cancel()
    throw new SaveError('이 PC에서 Google 로그인 응답을 받을 수 없습니다. 로컬 네트워크 권한을 확인하세요.')
  }
}
