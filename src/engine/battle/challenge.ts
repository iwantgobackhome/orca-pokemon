import { autoEvolve, speciesIndex } from '../evolution.ts'
import { settleAnonymous } from './anonymous.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { GameState, Species } from '../types.ts'
import { isoWeek } from '../weekly.ts'
import { applyAction, logBattleTurn, startBattle } from './combat.ts'
import { grantBattleExp, koBase, koExp, winBonusExp } from './experience.ts'
import { gymIds, leagueProgress, listChallenges, lossCapFor, prizeFor } from './opponents.ts'
import type { BattleAction, BattleEvent, BattleReward, BattleState } from './types.ts'
export type { BattleReward } from './types.ts'

export function beginChallenge(game: GameState, opponentId: string, catalog: Species[], now: number, seed: number,
  uids = game.party.filter(uid => !game.box[uid].encrypted).slice(0, 3)): GameState {
  const challenge = listChallenges(game, catalog, now, uids).find(row => row.id === opponentId)
  if (!challenge?.available) return game
  const { available, reason, silhouette, defeated, ...opponent } = challenge
  const battle = startBattle({ id: 'battle-' + game.nextId, ally: uids.map(uid => game.box[uid]),
    opponent, seed, gauge: game.battleGauge, recentTools: game.recentTools }, catalog)
  battle.startedDay = localDay(now)
  const next = { ...game, nextId: game.nextId + 1, battle, battleGauge: battle.ally.gauge }
  if (opponent.mode === 'anonymous') {
    next.anonymous = { ...game.anonymous! }
    delete next.anonymous.ambush
  }
  return next
}

// Called only on the single transition into a terminal phase, on a private game copy.
function settle(game: GameState, battle: BattleState, catalog: Species[], now: number, events: BattleEvent[]): BattleReward {
  const opponent = battle.opponent, won = battle.phase === 'won', day = localDay(now)
  const ace = Math.max(...battle.foe.members.map(member => member.level))
  const practice = opponent.mode === 'gym' && gymIds.indexOf(opponent.id) < leagueProgress(game).badges
  const prize = prizeFor(opponent)
  const reward = { coins: 0, coinsLost: 0, totalExp: 0, levelsGained: 0,
    expPerMember: won && !practice ? winBonusExp(ace) : 0, friendshipPerMember: won ? 2 : 1 }
  if (won && !practice && prize > 0) {
    const wallet = ensureWallet(game, day)
    reward.coins = Math.min(prize, Number.MAX_SAFE_INTEGER - wallet.balance)
    wallet.balance += reward.coins
  } else if (!won && game.wallet) {
    reward.coinsLost = Math.min(lossCapFor(opponent), Math.floor(game.wallet.balance / 10))
    game.wallet.balance -= reward.coinsLost
    if (reward.coinsLost) events.push({ kind: 'coinsLost', side: 'ally', amount: reward.coinsLost,
      line: '허둥지둥 볼을 챙기다 ' + reward.coinsLost + '코인을 떨어뜨렸다…' })
  }
  if (opponent.mode === 'trainer') {
    const started = opponent.id.split('/')[1], difficulty = opponent.difficulty!
    // Yesterday's invitation cannot use today's attempt or overwrite its KO count.
    if (!game.trainerDay || game.trainerDay.date < started) game.trainerDay = { date: started, results: {} }
    if (game.trainerDay.date === started) {
      const results = game.trainerDay.results
      results[difficulty] = won ? 'won' : results[difficulty] === 'lost' ? 'exhausted' : 'lost'
    }
  } else if (opponent.mode === 'legend') {
    if (won) {
      const week = isoWeek(battle.startedDay ?? day)
      const beaten = game.legend?.week === week ? game.legend.beaten : []
      const defeated = game.legend?.defeated ?? []
      game.legend = { week, beaten: [...beaten, opponent.id], defeated: [...new Set([...defeated, opponent.id])] }
    }
  } else if (opponent.mode !== 'anonymous') {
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
    const gain = grantBattleExp(participant, member, reward.expPerMember, speciesIndex(catalog).byId.get(participant.speciesId)!)
    if (gain) events.push(gain)
    reward.totalExp += participant.earnedExp ?? 0
    reward.levelsGained += participant.levelsGained ?? 0
    member.friendship = Math.min(255, member.friendship + reward.friendshipPerMember)
    autoEvolve(game, member, catalog, now)
  }
  if (opponent.mode === 'anonymous') settleAnonymous(game, battle, reward, catalog, now, events)
  return reward
}

export type GameBattleResult = { state: GameState; events: BattleEvent[]; reward?: BattleReward }

export function playBattleAction(game: GameState, id: string, seq: number, action: BattleAction, catalog: Species[], now: number): GameBattleResult {
  const previous = game.battle
  if (!previous || previous.id !== id || previous.seq !== seq) return { state: game, events: [] }
  const { state: battle, events } = applyAction(previous, action, catalog, game.box)
  if (battle === previous) return { state: game, events }
  if (battle.opponent.mode === 'friend') return { state: { ...game, battle }, events }
  const finished = battle.phase === 'won' || battle.phase === 'lost'
  const faint = events.findIndex(e => e.kind === 'faint' && e.side === 'foe')
  const state = { ...(finished || faint >= 0 ? structuredClone(game) : game), battle, battleGauge: battle.ally.gauge }
  if (faint >= 0) {
    // A voluntary switch resolves before the KO and may change the victim's level.
    const foeLevel = battle.foe.members.find((member, i) => !member.hp && previous.foe.members[i].hp > 0)!.level
    const base = koBase(state, foeLevel, localDay(now))
    const lead = battle.ally.members[battle.ally.active]
    const gains: BattleEvent[] = []
    for (const fighter of [lead, ...battle.ally.members.filter(member => member !== lead)]) {
      const member = state.box[fighter.uid!]
      const gain = grantBattleExp(fighter, member, koExp(base, foeLevel, member.level, fighter === lead),
        speciesIndex(catalog).byId.get(fighter.speciesId)!)
      if (gain) gains.push(gain)
    }
    events.splice(faint + 1, 0, ...gains)
  }
  if (finished) {
    const payouts: BattleEvent[] = []
    battle.reward = settle(state, battle, catalog, now, payouts)
    events.splice(events.length - 1, 0, ...payouts)
  }
  if (faint >= 0 || finished) logBattleTurn(previous, battle, events)
  return { state, events, ...(battle.reward && { reward: battle.reward }) }
}

export function dismissBattle(game: GameState, id: string): GameState {
  if (game.battle?.id !== id || (game.battle.phase !== 'won' && game.battle.phase !== 'lost')) return game
  const { battle, ...state } = game
  return state
}
