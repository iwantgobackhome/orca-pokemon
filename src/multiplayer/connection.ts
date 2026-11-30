import { randomUUID } from 'node:crypto'
import type { SaveHost } from '../save/local.ts'
import type { Session } from './auth.ts'
import { MultiplayerError } from './rest.ts'

const deviceKey = 'pokemon.multiplayer.device.v1'
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const sessionReplacedMessage = '다른 기기에서 멀티플레이에 접속해 이 기기의 연결을 끊었어요.'

export function multiplayerConnection(storage: Pick<SaveHost['storage'], 'get' | 'set'>, getSession: () => Promise<Session>) {
  let device: Promise<string> | undefined
  let active: AbortController | undefined
  async function loadDevice() {
    try {
      const saved = await storage.get(deviceKey)
      if (saved !== null && saved !== undefined) {
        if (typeof saved !== 'string' || !uuid.test(saved)) throw new Error()
        return saved
      }
      const id = randomUUID()
      await storage.set(deviceKey, id)
      return id
    } catch {
      throw new MultiplayerError('DEVICE_STORAGE', '이 기기의 멀티플레이 정보를 확인할 수 없습니다. Orca 저장 공간을 확인해 주세요.')
    }
  }
  function getDeviceId() {
    return device ??= loadDevice().catch(error => { device = undefined; throw error })
  }
  function stop() {
    active?.abort(new MultiplayerError('SESSION_CLOSED', '멀티플레이 연결을 종료했습니다.'))
    active = undefined
  }
  // Start only on explicit entry to multiplayer. Lobby and Room share this signal,
  // including reconnect timers, so the displaced installation cannot take itself back online.
  function startMultiplayerSession() {
    stop()
    const controller = new AbortController()
    active = controller
    return {
      signal: controller.signal,
      async hello(protocol: number) {
        controller.signal.throwIfAborted()
        const [{ idToken }, deviceId] = await Promise.all([getSession(), getDeviceId()])
        controller.signal.throwIfAborted()
        return { type: 'hello' as const, token: idToken, protocol, deviceId }
      },
      handleServerMessage(message: { type: string }) {
        if (active !== controller || message.type !== 'session.replaced') return
        controller.abort(new MultiplayerError('SESSION_REPLACED', sessionReplacedMessage))
        active = undefined
      },
    }
  }
  return { getDeviceId, startMultiplayerSession, stop }
}
