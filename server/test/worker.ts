export { Ownership } from '../src/ownership'
import { createWorker } from '../src/index'
import { Room as RelayRoom } from '../src/room'
import { Lobby as RelayLobby } from '../src/lobby'
import { requireValue } from '../src/protocol'
import type { Env } from '../src/socket'
import { appearance } from '../src/trainer'

const services = {
  async verify(token: string) {
    requireValue(/^(alice|bob|stranger)-[a-f0-9-]+$/.test(token), 'unauthorized')
    return { uid: token, expires: Date.now() + 3_600_000 }
  },
  directory: {
    async profile(_project: string, id: string) {
      const name = id.split('-')[0]
      return { uid: id, name, ...appearance({ job: name === 'alice' ? 'ios' : 'android', variant: 2 },
        { greeting: '안녕!', victory: '이겼다!', defeat: '다음에 또!' }, name === 'alice' ? '도감 연구원' : undefined) }
    },
    async friends(_project: string, id: string) {
      if (id.startsWith('alice-')) return [id.replace('alice-', 'bob-')]
      if (id.startsWith('bob-')) return [id.replace('bob-', 'alice-')]
      return []
    },
    async isFriend(project: string, id: string, friend: string) { return (await this.friends(project, id)).includes(friend) },
  },
}
export class Room extends RelayRoom {
  time?: number
  protected now() { return this.time ?? Date.now() }
  constructor(ctx: DurableObjectState, env: Env) { super(ctx, env, undefined, services) }
}
export class Lobby extends RelayLobby {
  constructor(ctx: DurableObjectState, env: Env) { super(ctx, env, services) }
}
export default createWorker(services.verify)
