import type { Ball, MegaStone, StatSpread } from '../engine/types.ts'
import type { BattleView, TurnAction, Side, Dialogue, Fighter } from '../engine/battle/types.ts'

export const protocol = 4
export const maxBytes = 16 * 1024
export type { TurnAction as Move, Side }
export type Kind = 'battle' | 'trade'
export type LevelRule = 'free' | 'fifty'
export type Pair<T> = Record<Side, T>
export type Member = { receipt?: string; capMask?: number; speciesId: number; level: number; ivs: StatSpread; friendship: number; form?: string; shiny?: boolean; megaStones?: MegaStone[] }
export type Offer = Member & { exp: number; ball?: Ball; caughtAt: number; sourceUid?: string }
export type MegaRecord = { side: Side; fighter: Fighter }
export type Hello = { type: 'hello'; token: string; protocol: number; deviceId: string; sessionEpoch?: number }
export type LobbyCommand =
  | { type: 'invite'; kind: 'battle'; to: string; rules: { levelRule: LevelRule } }
  | { type: 'invite'; kind: 'trade'; to: string }
  | { type: 'invite.answer'; roomId: string; accept: boolean }
export type RoomCommand =
  | { type: 'team'; keyStone: boolean; team: Member[] }
  | { type: 'battle.move'; seq: number; move: TurnAction }
  | { type: 'battle.replace'; slot: number }
  | { type: 'battle.auto'; enabled: boolean }
  | { type: 'battle.forfeit' | 'trade.cancel' }
  | { type: 'trade.offer'; offer: Offer }
  | { type: 'trade.confirm'; revision?: number }
  | { type: 'trade.applied'; tradeId: string }
export type Invite = { type: 'invite'; roomId: string; from: string; fromName?: string; to: string; kind: Kind; rules: { levelRule: LevelRule };
  status: 'invited' | 'accepted' | 'declined' | 'expired'; deadline: number }
export type Trainer = { id: string; name: string; className: string; mode: 'friend'; look: { job: string; variant: number }; lines: Dialogue; trainerTitle?: string }
export type BattleFrame =
  | { type: 'team.state'; submitted: boolean; deadline: number; reconnectDeadline: Pair<number | null>; opponent: Trainer; levelRule: LevelRule }
  | { type: 'battle.start' | 'battle.turn'; seq: number; phase: 'team' | 'turn' | 'replace' | 'end'; deadline: number;
      matchDeadline: number | null; reconnectDeadline: Pair<number | null>; warnAt: number | null; warning: boolean;
      timeouts: Pair<number>; auto: boolean; submitted: boolean; replacementSlots: number[]; view: BattleView;
      active: number; members: Pick<Fighter, 'speciesId' | 'name' | 'hp' | 'maxHp' | 'level' | 'shiny' | 'form' | 'mega' | 'megaArtId' | 'battleForm'>[];
      opponent?: Trainer & { party: Member[] | null }; events: { kind: string; side?: Side; [key: string]: unknown }[] }
  | { type: 'battle.end'; result: Result; reason: EndReason; opponent: Trainer; megas?: MegaRecord[] }
export type TradeState = { type: 'trade.state'; roomId: string; status: 'open' | 'offered' | 'confirmed' | 'committed' | 'cancelled';
  peer?: { uid: string; name: string };
  tradeId: string | null; revision: number; offers: Pair<Offer | null>; confirmed: Pair<boolean>; applied: boolean;
  deadline: number | null; evolutionOptions: number[]; evolvesTo: number | null; received: (Offer & { origin: { trainer: string; tradedAt: number } }) | null }
export type RelayMessage = Invite | TradeState | BattleFrame
  | { type: 'presence'; friends: string[]; page: number; pages: number }
  | { type: 'session.ready'; deviceId: string; sessionEpoch: number }
  | { type: 'session.replaced'; message?: string }
  | { type: 'error'; code: string; message: string }
export type Result = 'win' | 'lose' | 'draw'
export type EndReason = 'ko' | 'forfeit' | 'timeout' | 'disconnect' | 'time'
export type Records = { totals: Record<LevelRule, Record<Result, number>>;
  recent: { room: string; rule: LevelRule; result: Result; reason: EndReason; at: number; megas?: MegaRecord[] }[] }
