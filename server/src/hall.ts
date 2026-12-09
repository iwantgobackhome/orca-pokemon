import { hallRankScore, hallUid, validHallParty } from '../../src/engine/battle/hall'
import { integer, object, requireValue, roomId, RelayError } from './protocol'
import type { HallStore } from './hall-store'
import type { Appearance } from './trainer'

type Profile = Appearance & { uid:string; name:string; championWins?:number }
export function defenseRecord(wins: number, losses: number) {
  return {wins,losses,defenses:wins+losses,rankScore:hallRankScore(wins,losses)}
}
export async function writeHall(db: HallStore, action: 'register'|'result', actor: Profile, input: unknown, now = Date.now()) {
  requireValue(object(input) && hallUid(actor.uid),'invalid_hall')
  const register = action === 'register'
  const owner = register ? actor.uid : input.owner
  requireValue(hallUid(owner),'invalid_hall')
  const path = 'hallOfFame/' + owner
  if (register) requireValue(Object.keys(input).every(k=>['clears','keyStone','party'].includes(k)) &&
    integer(input.clears,1) && input.clears === actor.championWins && typeof input.keyStone === 'boolean' && validHallParty(input.party),'invalid_snapshot')
  else requireValue(Object.keys(input).every(k=>['owner','version','attempt','won'].includes(k)) && owner !== actor.uid &&
    integer(input.version,1) && roomId(input.attempt) && typeof input.won === 'boolean','invalid_result')
  for (let retry = 0; retry < 5; retry++) {
    const previous = await db.get(path)
    const version = Number(previous?.data.version ?? 0)
    if (register) {
      const clears = Number(input.clears), priorClears = Number(previous?.data.clears ?? 0)
      requireValue(clears >= priorClears,'outdated_entry')
      if (clears === priorClears && previous?.data.receiptsVersion===1) return {version}
      const data = { version:version+1, receiptsVersion:1, registeredAt:now, clears, ...defenseRecord(Number(previous?.data.wins ?? 0),
        Number(previous?.data.losses ?? 0)), snapshot:JSON.stringify({ ...actor, keyStone:input.keyStone, party:input.party }) }
      if (await db.commit([{path,data,revision:previous?.revision}])) return { version:version+1 }
    } else {
      requireValue(previous && Number(input.version) <= version,'outdated_entry')
      const receiptPath = path + '/results/' + input.version + '_' + actor.uid
      const prior = await db.get(receiptPath)
      const attempt = String(input.attempt)
      if (prior) {
        if (prior.data.prizeAttempt || !input.won) return { prizeAttempt:prior.data.prizeAttempt || null }
        if (await db.commit([{path:receiptPath,data:{...prior.data,prizeAttempt:attempt},revision:prior.revision}])) return {prizeAttempt:attempt}
      } else {
        const wins = Number(previous.data.wins) + (input.won ? 0 : 1), losses = Number(previous.data.losses) + (input.won ? 1 : 0)
        const prizeAttempt = input.won ? attempt : ''
        const data = {name:actor.name, challenger:actor.uid, version:Number(input.version), defended:!input.won, seq:wins+losses, prizeAttempt}
        if (await db.commit([{path,data:{...previous.data,...defenseRecord(wins,losses)},revision:previous.revision},
          {path:receiptPath,data}])) return {prizeAttempt:prizeAttempt || null}
      }
    }
  }
  throw new RelayError('hall_busy')
}
