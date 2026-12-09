import { formOf } from '../regional.ts'
import { autoEvolve, speciesIndex } from '../evolution.ts'
import { migrateExp, nextLevelExp } from '../growth.ts'
import { finalConsonant } from '../journal.ts'
import { attackCategory } from '../stats.ts'
import { settleAnonymous } from './anonymous.ts'
import { winningParty } from './hall.ts'
import { ensureWallet, localDay } from '../shop.ts'
import type { GameState, Species } from '../types.ts'
import { isoWeek } from '../weekly.ts'
import { applyAction, changeForm, displayFighter, logBattleTurn, startBattle } from './combat.ts'
import { encounterEnvironment } from '../environment.ts'
import { toolBaseline } from '../tools.ts'
import { dailyKoDivisor, grantBattleExp, koExp, syncBattleStats } from './experience.ts'
import { initializeTypePools } from './matchup.ts'
import { resolveAbility } from './abilities.ts'
import { finalLegendId } from './legends.ts'
import { battleParty, gymIds, isLeagueRun, leagueProgress, leagueRunIds, listChallenges, lossCapFor, prizeFor } from './opponents.ts'
import type { BattleAction, BattleEvent, BattleReward, BattleState, Battler } from './types.ts'
export type { BattleReward } from './types.ts'

export function beginChallenge(game: GameState, opponentId: string, catalog: Species[], now: number, seed: number,
  uids?: string[]): GameState {
  uids ??= battleParty(game).filter(uid => !leagueRunIds.includes(opponentId) || !game.league?.roster || game.league.roster.includes(uid)).slice(0, 3)
  const challenge = listChallenges(game, catalog, now, uids).find(row => row.id === opponentId)
  if (!challenge?.available) return game
  const { available, reason, silhouette, defeated, ...opponent } = challenge
  const battle = startBattle({ id: 'battle-' + game.nextId, ally: uids.map(uid => game.box[uid]),
    opponent, seed, weather:encounterEnvironment(game, now).weather, gauge: game.battleGauge,
    recentTools: game.recentTools, toolBaseline: toolBaseline(game) }, catalog)
  battle.startedDay = localDay(now)
  const next = { ...game, nextId: game.nextId + 1, battle, battleGauge: battle.ally.gauge }
  if (isLeagueRun(opponent.mode) && !next.league?.roster) next.league = { ...leagueProgress(game), roster: [...game.party] }
  if (opponent.mode === 'anonymous') {
    next.anonymous = { ...game.anonymous! }
    delete next.anonymous.ambush
  }
  return next
}

function evolveBattler(game: GameState, battle: BattleState, fighter: Battler, catalog: Species[], now: number, events?: BattleEvent[]) {
  const member = game.box[fighter.uid!]
  autoEvolve(game, member, catalog, now, base => {
    const target = formOf(base, member.form)
    const from = fighter.name
    if (fighter.legacyHpLevel !== undefined) fighter.legacyHpSpeciesId ??= fighter.speciesId
    if (member.form) fighter.form = member.form
    else delete fighter.form
    delete fighter.battleForm
    syncBattleStats(fighter, base, member.level)
    Object.assign(fighter, { speciesId: target.id, name: target.name, types: [...target.types], category: attackCategory(target) })
    resolveAbility(fighter)
    if (fighter.ability !== 'flash-fire') delete fighter.flashFire
    initializeTypePools(battle.ally)
    if (events) {
      const incoming = { ...displayFighter(battle.ally, false, catalog, battle.ally.members.indexOf(fighter)),
        exp: member.exp, nextLevelExp: nextLevelExp(member.level, target.id) || null }
      const end = finalConsonant(target.name)
      events.push({ kind: 'evolve', side: 'ally', uid: member.uid, from, incoming,
        line: '오잉!? ' + from + (finalConsonant(from) ? '이 ' : '가 ') + target.name + (end && end !== 8 ? '으로' : '로') + ' 진화했다!' })
    }
  })
}

function awardBattleExp(game: GameState, battle: BattleState, fighter: Battler, amount: number, catalog: Species[], now: number, events: BattleEvent[]) {
  const gain = grantBattleExp(fighter, game.box[fighter.uid!], amount, speciesIndex(catalog).byId.get(fighter.speciesId)!)
  if (!gain) return
  events.push(gain)
  if (gain.leveledUp) evolveBattler(game, battle, fighter, catalog, now, events)
  if (gain.leveledUp && fighter === battle.ally.members[battle.ally.active]) changeForm(battle, 'ally', 'hp', events)
}

// Called only on the single transition into a terminal phase, on a private game copy.
function settle(game: GameState, battle: BattleState, catalog: Species[], now: number, events: BattleEvent[]): BattleReward {
  const opponent = battle.opponent, won = battle.phase === 'won', day = localDay(now)
  const practice = opponent.mode === 'gym' && gymIds.indexOf(opponent.id) < leagueProgress(game).badges
  const prize = prizeFor(opponent)
  const reward = { coins: 0, coinsLost: 0, totalExp: 0, levelsGained: 0,
    friendshipPerMember: won ? 2 : 1 }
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
      const final = opponent.id === finalLegendId
      game.legend = { week, beaten: [...beaten, opponent.id], defeated: final ? defeated : [...new Set([...defeated, opponent.id])],
        ...((game.legend?.finalDefeated || final) && { finalDefeated: true }) }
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
    if (isLeagueRun(opponent.mode) && !progress.eliteWins) delete progress.roster
    game.league = progress
  }
  for (const participant of battle.ally.members) {
    const member = game.box[participant.uid!]
    reward.totalExp += participant.earnedExp ?? 0
    reward.levelsGained += participant.levelsGained ?? 0
    member.friendship = Math.min(255, member.friendship + reward.friendshipPerMember)
    evolveBattler(game, battle, participant, catalog, now)
  }
  if (opponent.mode === 'anonymous') settleAnonymous(game, battle, reward, catalog, now, events)
  return reward
}

export type GameBattleResult = { state: GameState; events: BattleEvent[]; reward?: BattleReward }

export function playBattleAction(game: GameState, id: string, seq: number, action: BattleAction, catalog: Species[], now: number, championAccount?: string): GameBattleResult {
  const previous = game.battle
  if (!previous || previous.id !== id || previous.seq !== seq) return { state: game, events: [] }
  const { state: battle, events } = applyAction(previous, action, catalog, game.box, undefined, game.keyStone)
  if (battle === previous) return { state: game, events }
  if (battle.opponent.mode === 'friend') return { state: { ...game, battle }, events }
  const finished = battle.phase === 'won' || battle.phase === 'lost'
  if (battle.opponent.mode === 'hall' && battle.hall) {
    if (!finished) return { state: { ...game, battle }, events }
    const { account, owner, version, attempt, ticket } = battle.hall
    const result = { account, owner, version, attempt, ...(ticket && {ticket}),won: battle.phase === 'won' }
    return { state: { ...game, battle, hall: { ...game.hall, pending: [...game.hall?.pending ?? [], result] } }, events }
  }
  const faint = events.findIndex(e => e.kind === 'faint' && e.side === 'foe')
  const state = { ...(finished || faint >= 0 ? structuredClone(migrateExp(game)) : game), battle, battleGauge: battle.ally.gauge }
  if (faint >= 0) {
    // A voluntary switch resolves before the KO and may change the victim's level.
    const foe = battle.foe.members.find((member, i) => !member.hp && previous.foe.members[i].hp > 0)!
    const { baseExp } = formOf(speciesIndex(catalog).byId.get(foe.speciesId)!, foe.form)
    const divisor = dailyKoDivisor(state, localDay(now))
    const lead = battle.ally.members[battle.ally.active]
    const finisherSurvived = !events.some(event => event.kind === 'faint' && event.side === 'ally')
    const gains: BattleEvent[] = []
    for (const fighter of [lead, ...battle.ally.members.filter(member => member !== lead)]) {
      const member = state.box[fighter.uid!]
      awardBattleExp(state, battle, fighter, koExp(baseExp, foe.level, member.level, finisherSurvived && fighter === lead, divisor), catalog, now, gains)
    }
    events.splice(faint + 1, 0, ...gains)
  }
  if (finished) {
    const payouts: BattleEvent[] = []
    battle.reward = settle(state, battle, catalog, now, payouts)
    if (battle.opponent.mode === 'champion' && battle.phase === 'won' && (championAccount || state.hall?.candidate)) {
      state.hall = { ...state.hall }
      const roster=game.league?.roster ?? battle.ally.members.map(p=>p.uid!)
      if (championAccount) state.hall.candidate = { account: championAccount, clears: state.league!.clears,
        proofs:roster.map(uid=>{const p=state.box[uid]; return {uid,caughtAt:p.caughtAt,...(p.capMask && {capMask:p.capMask}),...(p.receipt && {receipt:p.receipt})}}),
        keyStone: !!state.keyStone, party: winningParty(state, roster) }
      else delete state.hall.candidate
    }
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
