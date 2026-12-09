import type { Ambush, BattleAction, BattleState, GaugeCredit, LeagueProgress, LegendProgress, TrainerDay } from './battle/types.ts'
import type { Footprint, IsekaiState } from './isekai/contract.ts'
import type { GuideId } from './guides.ts'
import type { PendingBirth, Source, Proof } from './receipt-types.ts'
import type { HallProgress } from './battle/hall.ts'

export type Ball = 'ball' | 'greatBall' | 'ultraBall' | 'quickBall' | 'masterBall'
export type Consumable = 'rareCandy' | 'silverCap'
export type MegaStone = 'mega' | 'x' | 'y' | 'z'
export const isMegaStone = (value: unknown): value is MegaStone =>
  value === 'mega' || value === 'x' || value === 'y' || value === 'z'
export type StatSpread = [hp: number, atk: number, def: number, spa: number, spd: number, spe: number]
export type GrowthRate = 'slow' | 'medium-fast' | 'fast' | 'medium-slow' | 'erratic' | 'fluctuating'
export type Species = {
  id: number
  name: string
  en: string
  generation: number
  types: string[]
  stats: StatSpread
  growthRate: GrowthRate
  baseExp: number
  captureRate: number
  special: boolean
  sublegendary?: boolean
  legendary?: boolean
  mythical?: boolean
  forms?: { name: string; captureRate: number }[]
  baseStage?: boolean
  regionalForms?: RegionalForm[]
  evolvesTo?: EvolutionRule[]
}

export type Region = 'alola' | 'galar' | 'hisui' | 'paldea'
export type RegionalForm = { name: string; region: Region; artId: number; types: string[]; stats: StatSpread;
  captureRate: number; abilities: string[]; baseExp: number }
export type EvolutionRule = { to: number; level: number; friendship: number; trade?: true; tradeWith?: number;
  originalItem?: string; fromForm?: string; toForm?: string }

export type Pokemon = Proof & { pendingBirth?: PendingBirth
  uid: string
  speciesId: number
  level: number
  exp: number
  friendship: number
  caughtAt: number
  ball?: Ball
  encrypted?: { takenAt: number }
  origin?: { trainer: string; tradedAt: number }
  partyExpRemainder: number
  ivs?: StatSpread
  form?: string
  shiny?: boolean
  megaStones?: MegaStone[]
  pendingMegaClears?: 1 | 2
  footprints?: Footprint[]
}

// Relay v1 stores exp in units of the legacy level threshold.
export type TradeSnapshot = Pick<Pokemon, 'speciesId' | 'level' | 'exp' | 'form' | 'shiny' | 'ball' | 'caughtAt' | 'megaStones' | 'receipt' | 'capMask'> & { ivs: StatSpread }
export const APPLIED_TRADE_LIMIT = 200

export type Egg = { source?: Source; id: string; speciesId: number; tokens: number; form?: string }
export type EncryptedPokemon = Pokemon & { encrypted: { takenAt: number } }
// Older signed v1 saves may omit hasThrown, newer inventory counts and the wallet.
export type Encounter = { source?: Source; id: string; speciesId: number; level?: number; expiresAt: number; captureRate: number; hasThrown?: boolean; throws?: number; manual?: boolean; form?: string; shiny?: boolean; weather?: Weather; timeOfDay?: TimeOfDay }
export type AutoCatchSettings = { enabled: boolean; preferRare: boolean; maxThrows: number }
export type GameResult = { kind: string; message: string; chance?: number; timing?: number; ball?: Ball; shiny?: boolean; at?: number; researchBonus?: boolean; ambushToll?: number; buddyCue?: { key: string; index: number } }
export type WorkNotice = 'firstToolOfDay' | 'idleReturn' | 'thinking' | 'tokenMilestone'
export type WorkActivity = {
  startedAt: number
  lastAt: number
  lastToolAt?: number
  notice?: { kind: WorkNotice; at: number; index?: number }
}
export type Wallet = { balance: number; purchaseSeq: number; date: string; dayTokens: number; laterTokensPerCoin?: number;
  dailySilverCaps?: { date: string; count: number } }
// An ordinary increasing session needs only one number. An old, unobserved
// session keeps [last], and a rolled-back session keeps [last, highWater].
export type TokenBaseline = number | [last: number] | [last: number, highWater: number]
export type ResearchTask = { id: string; kind: string; params: Record<string, string | number>; target: number; progress: number; claimed: boolean }
export type WeatherCity = { name: string; lat: number; lon: number }
export type WeatherSettings = { mode: 'game' | 'real'; city?: WeatherCity }
export type Weather = 'clear' | 'rain' | 'partlyCloudy' | 'cloudy' | 'windy' | 'snow' | 'fog'
export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night'
export type WeeklyStats = {
  week: string
  tools: Partial<Record<ToolGroup, number>>
  successes: number
  failures: number
  encounters: number
  catches: number
  shinies: number
  newDex: number
  researchClaimed: number
  activeDays: string[]
  bestCatch?: { speciesId: number; shiny: boolean; score: number }
  topTypes: Record<string, number>
}
export type ToolGroup = 'shell' | 'write' | 'read' | 'web' | 'agent' | 'other'
export type ToolBaseline = Record<ToolGroup, number>
export const journalKinds = ['encounter', 'caught', 'fled', 'expired', 'hatch', 'evolved',
  'research', 'research.auto', 'friendship', 'pickup', 'weekly', 'ambush.expired', 'encrypted', 'decrypted', 'achievement', 'achievement.claim'] as const
export type JournalEntry = { at: number; kind: typeof journalKinds[number]; speciesId?: number; form?: string; shiny?: boolean; toll?: number; keyPrice?: number; achievementId?: string; claimCount?: number }
export type GameState = {
  receiptCursor?: { owner: string; slot: number; attempts: number; day: number; eggs: number }
  legacyReceiptsFor?: string
  version: 1
  guides?: { seen: GuideId[] }
  expVersion?: 2
  starterId: number | null
  box: Record<string, Pokemon>
  party: string[]
  buddy: string | null
  keyStone?: { unlockedAt: number }
  isekai?: IsekaiState
  items: { ball: number; greatBall: number; ultraBall?: number; quickBall?: number; masterBall?: number }
  consumables?: Partial<Record<Consumable, number>>
  wallet?: Wallet
  battleGauge?: number
  battleGaugeCredit?: GaugeCredit
  battle?: BattleState
  trainerDay?: TrainerDay
  league?: LeagueProgress
  legend?: LegendProgress
  anonymous?: { ambush?: Ambush; wins: number; losses: number; coordinates?: number }
  multiplayer?: { appliedTrades: string[]; levelRule: 'free' | 'fifty' }
  hall?: HallProgress
  research?: { date: string; tasks: ResearchTask[]; bonusClaimed: boolean }
  candies?: Record<string, number>
  dex: Record<string, 'seen' | 'caught'>
  dexForms?: Record<string, Record<string, 'seen' | 'caught'>>
  shinyDex?: Record<string, 'seen' | 'caught'>
  encounter: Encounter | null
  counters: { tools: number; successes: number; failures: number }
  weekly?: WeeklyStats
  weeklyHistory?: WeeklyStats[]
  eggs: Egg[]
  recentTools: ToolGroup[]
  toolBaseline?: ToolBaseline
  workActivity?: WorkActivity
  cooldownUntil: number
  bugBoostUntil: number
  settings?: { weather?: WeatherSettings; autoCatch?: AutoCatchSettings }
  realWeather?: { kind: Weather; at: number }
  bigTaskBoostUntil?: number
  successStreak?: number
  bestSuccessStreak?: number
  achievements?: { unlocked: Record<string, number>; selected: string | null; claimed?: Record<string, number> }
  toolsSinceCompletion?: number
  buddySince: number
  pickups?: { date: string; count: number }
  tokenBaseline: Record<string, TokenBaseline>
  tokenRemainder: number
  // Token encounter gauge. toolMark is counters.tools at the last poll; a change means
  // tool hooks were live, so those tokens already had their rolls. rolls counts token
  // rolls, which join tool calls toward the special-herd threshold.
  gauge?: { tokens: number; toolMark: number; rolls: number }
  daily: { date: string; rawExp: number }
  dailyStats?: { date: string; catches: number; encounters: number }
  journal?: JournalEntry[]
  rewardedDone: string[]
  visitedWorkspaces: string[]
  nextId: number
  lastResult: GameResult | null
}

export type GameEvent =
  | { type: 'isekai.send'; uid: string }
  | { type: 'isekai.recall'; uid: string }
  | { type: 'isekai.choose'; uid: string; stone: MegaStone }
  | { type: 'isekai.guideSeen'; id: string }
  | { type: 'guide.seen'; id: string }
  | { type: 'title.select'; id: string | null }
  | { type: 'achievement.claim'; id: string }
  | { type: 'achievement.claimAll' }
  | { type: 'starter'; speciesId: number }
  | { type: 'battle.start'; opponentId: string; seed: number; uids?: string[] }
  | { type: 'league.forfeit' }
  | { type: 'battle.act'; id: string; seq: number; action: BattleAction; championAccount?: string }
  | { type: 'battle.dismiss'; id: string }
  | { type: 'anonymous.ransom'; uid: string; expectedPurchaseSeq: number }
  | { type: 'tool'; name: string }
  | { type: 'done'; id: string; outcome: string }
  | { type: 'tokens'; sessions: { id: string; total: number }[] }
  | { type: 'workspace'; id: string }
  | { type: 'throw'; encounterId: string; ball: Ball; timing: number; expectedThrows?: number; source?: 'auto' | 'desk' }
  | { type: 'catch.manual'; encounterId: string }
  | { type: 'catch.settings'; settings: AutoCatchSettings }
  | { type: 'buy'; ball: Ball; expectedPurchaseSeq: number }
  | { type: 'buy'; product: string; expectedPurchaseSeq: number }
  | { type: 'research.claim'; id: string }
  | { type: 'buddy'; uid: string }
  | { type: 'party'; uids: string[] }
  | { type: 'candy'; uid: string; expectedCount: number }
  | { type: 'item.use'; item: Consumable; uid: string; stat?: number; expectedCount: number }
  | { type: 'evolve'; uid: string; to: number; toForm?: string }
  | { type: 'tick' }
  | { type: 'weather'; kind: Weather; at: number }
  | ({ type: 'weather.set' } & WeatherSettings)
