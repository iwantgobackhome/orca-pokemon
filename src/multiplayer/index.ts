import type { Fetch } from '../save/google.ts'
import type { SaveHost } from '../save/local.ts'
import { firebaseAuth } from './auth.ts'
import { multiplayerConnection } from './connection.ts'
import { firebaseConfig } from './config.ts'
import type { FirebaseConfig } from './config.ts'
import { firestoreFriends } from './friends.ts'
import { firebaseRest } from './rest.ts'

export { MultiplayerError } from './rest.ts'
export { sessionReplacedMessage } from './connection.ts'
export type { FirebaseConfig } from './config.ts'
export type { Session } from './auth.ts'
export type { TrainerProfile, FriendRequest, Friend } from './friends.ts'
export type { TrainerLook, TrainerLines } from './appearance.ts'

export interface FirebaseAuthProvider {
  uid(): string | null
  idToken(forceRefresh?: boolean): Promise<string>
  projectId: string
}

type MultiplayerHost = Pick<SaveHost, 'secrets'> & { storage: Pick<SaveHost['storage'], 'get' | 'set'> }

// Keep one client per worker. At startup, await restoreSession() before consulting provider.uid().
export function createMultiplayer(host: MultiplayerHost, options: { config?: FirebaseConfig, fetch?: Fetch } = {}) {
  const config = options.config ?? firebaseConfig
  const rest = firebaseRest(config, options.fetch ?? globalThis.fetch)
  const auth = firebaseAuth(host, config, rest)
  const connection = multiplayerConnection(host.storage, auth.getSession)
  const provider: FirebaseAuthProvider = {
    uid: auth.uid,
    idToken: async forceRefresh => (await (forceRefresh ? auth.refreshIdToken() : auth.getSession())).idToken,
    projectId: config.projectId,
  }
  return {
    ...auth, ...firestoreFriends(config, rest, auth.getSession),
    provider,
    deviceId: connection.getDeviceId,
    startMultiplayerSession: connection.startMultiplayerSession,
    signOut() { connection.stop(); return auth.signOut() },
    signIn(email: string, password: string) { connection.stop(); return auth.signIn(email, password) },
    signUp(email: string, password: string) { connection.stop(); return auth.signUp(email, password) },
  }
}
