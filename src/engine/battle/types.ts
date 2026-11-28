export type BattleMode = 'trainer' | 'gym' | 'elite' | 'champion'
export type BattlePhase = 'intro' | 'turn' | 'won' | 'lost'
export const BATTLE_LOG_LIMIT = 48
export type BattleReward = { coins: number; expPerMember: number; friendshipPerMember: number }
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Dialogue = { greeting: string; victory: string; defeat: string }
export type TeamMember = { speciesId: number; level: number; uid?: string; friendship?: number; shiny?: boolean }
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
  badge?: string
}

export type Fighter = {
  speciesId: number; name: string; level: number; hp: number; maxHp: number; types: string[]; shiny?: boolean
}
export type BattleView = {
  id: string; mode: BattleMode; title: string; opponentName: string; opponentClass?: string
  ally: Fighter; foe: Fighter; allyRemaining: number; foeRemaining: number; gauge: number
  lastLine: string; phase: BattlePhase; auto: boolean; seq: number
}
export type Battler = Fighter & { uid?: string; friendship: number; multiplier: number }
export type Side = 'ally' | 'foe'
export type Team = { members: Battler[]; active: number; gauge: number; endured: boolean }
export type BattleState = {
  id: string
  startedDay?: string
  opponent: Omit<Opponent, 'party'>
  ally: Team
  foe: Team
  toolType: string | null
  rng: number
  seq: number
  phase: BattlePhase
  auto: boolean
  lastLine: string
  log?: string[]
  reward?: BattleReward
}
export type Move = { type: 'attack'; moveType: string } | { type: 'guard' } | { type: 'ultimate' }
  | { type: 'switch'; slot: number }
export type BattleAction = Move | { type: 'auto' } | { type: 'setAuto'; enabled: boolean }
export type BattleEvent = {
  kind: 'attack' | 'ultimate' | 'guard' | 'switch' | 'endure' | 'faint' | 'won' | 'lost'
  side: Side
  line: string
  moveType?: string
  incoming?: Fighter
  damage?: number
  critical?: boolean
  effectiveness?: number
}
export type GaugeCredit = { date: string; earned: number; tokens: number }
export type TrainerDay = { date: string; results: Partial<Record<Difficulty, 'lost' | 'won' | 'exhausted'>> }
export type LeagueProgress = { badges: number; eliteWins: number; clears: number; lastClearWeek?: string }
