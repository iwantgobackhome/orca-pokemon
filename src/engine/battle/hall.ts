import type { GameState, Pokemon, Species, StatSpread } from '../types.ts'
import type { BattleState, Dialogue } from './types.ts'
import { validIvs } from '../stats.ts'
import { megaForm, validBoundStones } from './mega.ts'
import { allyIvs, battleDex } from './stats.ts'
import { battleParty, HALL_PRIZE } from './opponents.ts'
import { startBattle } from './combat.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { TrainerLook } from '../../multiplayer/look.ts'

export { HALL_PRIZE }
export type HallMember = Pick<Pokemon, 'speciesId' | 'level' | 'friendship' | 'form' | 'shiny' | 'megaStones'> & { ivs: StatSpread }
export type HallCandidate = { account: string; clears: number; party: HallMember[]; keyStone: boolean }
export type HallEntry = Omit<HallCandidate, 'account'> & { uid: string; version: number; registeredAt: number
  name: string; look: TrainerLook; lines: Dialogue; title?: string; wins: number; losses: number }
export type HallAttempt = { account: string; owner: string; version: number; attempt: string }
export type HallResult = HallAttempt & { won: boolean }
export type HallProgress = { candidate?: HallCandidate; pending?: HallResult[]; seen?: { account: string; seq: number } }

export const hallPageSize = 8
export function hallDay(at: number) {
  return new Date(at + 9 * 3600000).toISOString().slice(0,10)
}
export function hallRankScore(wins: number, losses: number) {
  return wins + losses < 5 ? -1 : Math.round(1000000 * (wins + 2) / (wins + losses + 4))
}
export function hallStrength(party: Pick<HallMember,'speciesId'|'level'|'form'|'megaStones'>[], keyStone: boolean) {
  let base = 0, bestMega = 0
  for (const p of party) {
    const total = battleDex[p.speciesId - 1].stats.reduce((sum,n)=>sum+n,0)
    base += total * p.level
    if (keyStone) for (const stone of p.megaStones ?? []) {
      const mega = megaForm(p.speciesId,stone,p.form)
      if (mega) bestMega = Math.max(bestMega,(mega.stats.reduce((sum,n)=>sum+n,0)-total) * p.level)
    }
  }
  return base + bestMega
}

export function hallUid(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[\/\\\u0000-\u001f\u007f]/u.test(v) &&
    v !== '.' && v !== '..' && !/^__.*__$/.test(v)
}
export function validHallParty(v: unknown): v is HallMember[] {
  return Array.isArray(v) && v.length === 3 && [...v].every(p => {
    if (!p || typeof p !== 'object' || !Object.keys(p).every(k =>
      ['speciesId','level','friendship','ivs','form','shiny','megaStones'].includes(k))) return false
    if (!Number.isInteger(p.speciesId)) return false
    const species = battleDex[p.speciesId - 1]
    return species?.id === p.speciesId && Number.isInteger(p.level) && p.level >= 1 && p.level <= 100 &&
      Number.isInteger(p.friendship) && p.friendship >= 0 && p.friendship <= 255 && validIvs(p.ivs) &&
      (!('shiny' in p) || typeof p.shiny === 'boolean') && (!('form' in p) || species.forms?.some(f => f.name === p.form)) &&
      (!('megaStones' in p) || validBoundStones(species.id, p.megaStones, p.form))
  })
}
export function validHallAttempt(v: unknown): v is HallAttempt {
  if (!v || typeof v !== 'object') return false
  const a = v as HallAttempt
  return hallUid(a.account) && hallUid(a.owner) && a.account !== a.owner && Number.isSafeInteger(a.version) && a.version >= 1 &&
    typeof a.attempt === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a.attempt)
}
export function winningParty(game: GameState, battle: BattleState): HallMember[] {
  return battle.ally.members.map(({ uid }) => {
    const p = game.box[uid!]
    return { speciesId: p.speciesId, level: p.level, friendship: p.friendship, ivs: [...allyIvs(p)],
      ...(p.form && { form: p.form }), ...(p.shiny && { shiny: true }), ...(p.megaStones && { megaStones: [...p.megaStones] }) }
  })
}
export function startHall(game: GameState, entry: HallEntry, attempt: HallAttempt, catalog: Species[], now: number, seed: number, uids?: string[]) {
  const eligible = battleParty(game)
  const party = uids === undefined ? eligible.slice(0, 3) : uids
  if (!Array.isArray(party) || party.length !== 3 || new Set(party).size !== 3 || [...party].some(uid => !eligible.includes(uid)))
    throw Object.assign(new Error('출전 가능한 파티원 3마리를 골라 주세요.'), { code: 'invalid_params' })
  if (game.battle && ['intro','turn'].includes(game.battle.phase) || !validHallAttempt(attempt) ||
      attempt.owner !== entry.uid || attempt.version !== entry.version || !validHallParty(entry.party))
    throw new Error('출전 가능한 파티원 3마리와 전당 등록 정보를 확인해 주세요.')
  const battle = startBattle({ id: 'battle-' + game.nextId, ally: party.map(uid => game.box[uid]), seed, levelRule: 'free',
    opponent: { id: entry.uid, name: entry.name, mode: 'hall', title: '명예의 전당', className: '전당 트레이너',
      theme: catalog[entry.party[0].speciesId - 1].types[0], lines: entry.lines, party: entry.party, look: entry.look } }, catalog)
  battle.hall = { ...attempt, registeredLevels: entry.party.map(p => p.level),
    stones: entry.party.map(p => entry.keyStone ? [...p.megaStones ?? []] : []) }
  battle.startedDay = localDay(now)
  return { ...game, nextId: game.nextId + 1, battle }
}
// The receipt identifies the first winning attempt. Removing it and paying share one signed save write.
export function acknowledgeHall(game: GameState, result: HallResult, prizeAttempt: string | null, now: number): GameState {
  const receipt = game.hall?.pending?.find(p => p.attempt === result.attempt && p.account === result.account)
  if (!receipt) return game
  const next = structuredClone(game)
  next.hall!.pending = next.hall!.pending!.filter(p => p.attempt !== result.attempt)
  const wallet = receipt.won && prizeAttempt === receipt.attempt ? ensureWallet(next, localDay(now)) : null
  const coins = wallet ? Math.min(HALL_PRIZE, Number.MAX_SAFE_INTEGER - wallet.balance) : 0
  if (wallet) wallet.balance += coins
  if (next.battle?.hall?.attempt === result.attempt) next.battle.reward = { coins, friendshipPerMember: 0 }
  if (coins) next.lastResult = { kind: 'battle', message: '전당 첫 승리 상금 +' + coins + 'P' }
  return next
}
