import { autoEvolve } from '../evolution.ts'
import { addExp } from '../progression.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { GameState, Species } from '../types.ts'
import { isoWeek } from '../weekly.ts'
import { applyAction, startBattle } from './combat.ts'
import { gymIds, leagueProgress, listChallenges, TRAINER_PRIZE } from './opponents.ts'
import type { BattleAction, BattleEvent, BattleReward, BattleState } from './types.ts'
export type { BattleReward } from './types.ts'

export function beginChallenge(game: GameState, opponentId: string, catalog: Species[], now: number, seed: number,
  uids = game.party.slice(0, 3)): GameState {
  const challenge = listChallenges(game, catalog, now, uids).find(row => row.id === opponentId)
  if (!challenge?.available) return game
  const { available, reason, ...opponent } = challenge
  const battle = startBattle({ id: 'battle-' + game.nextId, ally: uids.map(uid => game.box[uid]),
    opponent, seed, gauge: game.battleGauge, recentTools: game.recentTools }, catalog)
  battle.startedDay = localDay(now)
  return { ...game, nextId: game.nextId + 1, battle, battleGauge: battle.ally.gauge }
}

// Called only on the single transition into a terminal phase, on a private game copy.
function settle(game: GameState, battle: BattleState, catalog: Species[], now: number): BattleReward {
  const opponent = battle.opponent, won = battle.phase === 'won', day = localDay(now)
  const ace = Math.max(...battle.foe.members.map(member => member.level))
  const reward = { coins: 0, expPerMember: won ? 10 + 2 * ace : Math.max(1, Math.floor(ace / 3)), friendshipPerMember: won ? 2 : 1 }
  if (opponent.mode === 'trainer') {
    const started = opponent.id.split('/')[1], difficulty = opponent.difficulty!
    // A fight spanning midnight belongs to the day on its invitation.
    if (game.trainerDay?.date !== started) game.trainerDay = { date: started, results: {} }
    const results = game.trainerDay.results
    results[difficulty] = won ? 'won' : results[difficulty] === 'lost' ? 'exhausted' : 'lost'
    if (won) {
      const wallet = ensureWallet(game, day)
      reward.coins = Math.min(TRAINER_PRIZE[difficulty], Number.MAX_SAFE_INTEGER - wallet.balance)
      wallet.balance += reward.coins
    }
  } else {
    const progress = leagueProgress(game)
    if (opponent.mode === 'gym') {
      if (won && gymIds.indexOf(opponent.id) === progress.badges) progress.badges++
    } else if (opponent.mode === 'champion' && won) {
      progress.clears++
      progress.eliteWins = 0
      progress.lastClearWeek = isoWeek(battle.startedDay && battle.startedDay > day ? battle.startedDay : day)
    } else progress.eliteWins = won ? progress.eliteWins + 1 : 0
    game.league = progress
  }
  for (const participant of battle.ally.members) {
    const member = game.box[participant.uid!]
    addExp(member, reward.expPerMember)
    member.friendship = Math.min(255, member.friendship + reward.friendshipPerMember)
    autoEvolve(game, member, catalog, now)
  }
  return reward
}

export type GameBattleResult = { state: GameState; events: BattleEvent[]; reward?: BattleReward }

export function playBattleAction(game: GameState, id: string, seq: number, action: BattleAction, catalog: Species[], now: number): GameBattleResult {
  const previous = game.battle
  if (!previous || previous.id !== id || previous.seq !== seq) return { state: game, events: [] }
  const { state: battle, events } = applyAction(previous, action)
  if (battle === previous) return { state: game, events }
  const finished = battle.phase === 'won' || battle.phase === 'lost'
  const state = { ...(finished ? structuredClone(game) : game), battle, battleGauge: battle.ally.gauge }
  if (finished) battle.reward = settle(state, battle, catalog, now)
  return { state, events, ...(battle.reward && { reward: battle.reward }) }
}

export function dismissBattle(game: GameState, id: string): GameState {
  if (game.battle?.id !== id || (game.battle.phase !== 'won' && game.battle.phase !== 'lost')) return game
  const { battle, ...state } = game
  return state
}
