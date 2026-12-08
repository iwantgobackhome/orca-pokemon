import type { MegaStone, StatSpread, Weather } from '../types.ts'

import type { HallAttempt } from './hall.ts'
import type { TrainerLook } from '../../multiplayer/look.ts'
export type BattleMode = 'trainer' | 'gym' | 'elite' | 'champion' | 'legend' | 'anonymous' | 'friend' | 'hall'
export type BattlePhase = 'intro' | 'turn' | 'won' | 'lost'
export const BATTLE_LOG_LIMIT = 48
export const GUARDS_PER_BATTLE = 2
export type BattleReward = { coins: number; friendshipPerMember: number
  coinsLost?: number; totalExp?: number; levelsGained?: number; coin?: 'heads' | 'tails'; stolen?: string; rescued?: string[] }
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Dialogue = { greeting: string; victory: string; defeat: string }
export type TeamMember = { speciesId: number; level: number; uid?: string; caughtAt?: number; friendship?: number; shiny?: boolean; form?: string; ivs?: StatSpread }
export type AmbushTier = 'low' | 'mid' | 'high'
export type Ambush = { id: string; expiresAt: number; agent: number; tier?: AmbushTier; party: TeamMember[]; reserves?: TeamMember[] }
export type Opponent = {
  id: string
  mode: BattleMode
  title: string
  name: string
  className: string
  theme: string
  lines: Dialogue
  party: TeamMember[]
  difficulty?: Difficulty
  tier?: AmbushTier
  badge?: string
  signatureMega?: number
  look?: { job: TrainerLook['job']; variant: number }
}

export type Fighter = {
  speciesId: number; name: string; level: number; hp: number; maxHp: number; types: string[]; shiny?: boolean
  typePool?: string[]; activeType?: string; form?: string; hostage?: boolean
  ability?: string; abilityName?: string; artId?: number; battleForm?: number; mega?: MegaStone; megaArtId?: number
}
export type AttackHint = { moveType: string; effectiveness: number }
export type BattleView = {
  id: string; mode: BattleMode; title: string; opponentName: string; opponentClass?: string
  tier?: AmbushTier; tierLabel?: string
  ally: Fighter & { bestAttack?: AttackHint }; foe: Fighter & { bestAttack?: AttackHint }
  moveHints: Record<string, number>; allyRemaining: number; foeRemaining: number; gauge: number
  ultimateHint?: AttackHint & { resonant: boolean }
  megaOptions?: { stone: MegaStone; name: string; types: string[]; ability?: string; moveHints: Record<string, number>; ultimateHint: AttackHint & { resonant: boolean } }[]
  megaUsed?: boolean
  lastLine: string; phase: BattlePhase; auto: boolean; seq: number; guardsLeft: number; foeGuardsLeft: number
  replacementChoices?: (Fighter & { slot: number })[]
  openingForms?: Partial<Record<Side, string>>
  weather?: Weather
}
export type Status = 'burn' | 'poison' | 'paralysis'
export type Stages = 'attackStage' | 'defenseStage' | 'spAttackStage' | 'spDefenseStage' | 'speedStage'
export type Battler = Fighter & Partial<Record<Stages, number>> & { uid?: string; friendship: number; ivs?: StatSpread; stats?: StatSpread; category?: 'physical' | 'special'
  flashFire?: boolean; absorbUsed?: boolean; traced?: boolean; proteanType?: string; status?: Status
  multiplier?: number; legacyHpLevel?: number; legacyHpSpeciesId?: number; earnedExp?: number; levelsGained?: number }
export type Side = 'ally' | 'foe'
export type Team = { members: Battler[]; active: number; gauge: number; endured: boolean; guardsLeft?: number
  friendMega?: { keyStone: boolean; stones: MegaStone[][] }
  seen?: number[]; switchedOutOn?: number[]; heldTurns?: number; publicCharge?: number }
export type BattleState = {
  hall?: HallAttempt & { stones: MegaStone[][]; registeredLevels?: number[] }
  id: string
  startedDay?: string
  weather?: Weather
  snowTurns?: number
  electricTurns?: number
  opponent: Omit<Opponent, 'party'>
  ally: Team
  foe: Team
  toolType: string | null
  rng: number
  seq: number
  turns?: number
  phase: BattlePhase
  auto: boolean
  lastLine: string
  log?: string[]
  reward?: BattleReward
}
export type Move = { type: 'attack'; moveType: string } | { type: 'guard' } | { type: 'ultimate' }
  | { type: 'switch'; slot: number }
export type TurnAction = (Exclude<Move, { type: 'switch' }> & { mega?: MegaStone }) | Extract<Move, { type: 'switch' }>
export type BattleAction = TurnAction
  | { type: 'replace'; slot: number } | { type: 'auto' } | { type: 'setAuto'; enabled: boolean }
export type ExpEvent = { kind: 'exp'; side: 'ally'; uid: string; name: string; amount: number; leveledUp: boolean
  level: number; exp: number; nextLevelExp: number | null; hp: number; maxHp: number; line: string; levelLine?: string }
export type BattleEvent = {
  side: Side
  line: string
  moveType?: string
  incoming?: Fighter
  damage?: number
  critical?: boolean
  effectiveness?: number
} & (ExpEvent | { kind: 'evolve'; side: 'ally'; uid: string; from: string; incoming: Fighter & Pick<ExpEvent, 'exp' | 'nextLevelExp'> } |
  { kind: 'coinsLost'; side: 'ally'; amount: number } |
  { kind: 'mega'; incoming: Fighter } |
  { kind: 'shift'; type: string } |
  { kind: 'form'; incoming: Fighter } |
  { kind: 'guard'; heal: number; hp: number } |
  { kind: 'ability'; ability: string; heal?: number; hp?: number } |
  { kind: 'status'; hp?: number } |
  { kind: 'attack' | 'ultimate' | 'switch' | 'endure' | 'faint' | 'won' | 'lost' | 'hesitate' | 'coin' | 'stolen' | 'rescued' | 'coordinates' })
export type GaugeCredit = { date: string; earned: number; tokens: number }
export type TrainerDay = { date: string; results: Partial<Record<Difficulty, 'lost' | 'won' | 'exhausted'>>; kos?: number }
export type LeagueProgress = { badges: number; eliteWins: number; clears: number; lastClearWeek?: string; roster?: string[] }
export type LegendProgress = { week: string; beaten: string[]; defeated: string[]; finalDefeated?: true }
