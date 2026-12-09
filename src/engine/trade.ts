import { registerCaught } from './dex.ts'
import { changeSpecies, evolutionRules, speciesIndex, tradeEvolution } from './evolution.ts'
import { legacyNextLevelExp, migrateExp, nextLevelExp, rescaleExp } from './growth.ts'
import { validId } from './progression.ts'
import { isTraining } from './isekai/lock.ts'
import { APPLIED_TRADE_LIMIT, type GameState, type Pokemon, type Species, type TradeSnapshot } from './types.ts'
import { validBoundStones } from './battle/mega.ts'
import { pokemonFieldIssue } from './validate.ts'

export const validTradeStones = validBoundStones

/** partner.trainer sent the snapshot. partner.speciesId is the Pokémon exchanged for it. */
export function receiveTradedPokemon(game: GameState, snapshot: TradeSnapshot, partner: { trainer: string; speciesId: number },
    tradeId: string, now: number, catalog: Species[]): GameState | null {
  const applied = game.multiplayer?.appliedTrades ?? []
  if (!validId(tradeId) || applied.includes(tradeId) || game.starterId === null ||
      !Number.isSafeInteger(game.nextId + 1)) return null
  const { byId } = speciesIndex(catalog)
  const source = byId.get(snapshot?.speciesId)
  if (!source || !byId.has(partner?.speciesId) || !snapshot.ivs) return null
  if ('megaStones' in snapshot && !validTradeStones(source.id, snapshot.megaStones, snapshot.form)) return null

  const uid = 'p-' + game.nextId
  const { speciesId, level, exp, caughtAt, ivs, ball, shiny, form } = snapshot
  const member: Pokemon = {
    uid, speciesId, level, exp, caughtAt, ivs, friendship: 70, partyExpRemainder: 0,
    origin: { trainer: partner.trainer, tradedAt: now },
    ...(ball !== undefined && { ball }), ...(shiny !== undefined && { shiny }), ...(form !== undefined && { form }),
    ...(snapshot.receipt && {receipt:snapshot.receipt}), ...(snapshot.capMask && {capMask:snapshot.capMask}),
    ...(snapshot.megaStones && { megaStones: [...snapshot.megaStones] }),
  }
  if (pokemonFieldIssue(member, uid, source, true)) return null
  member.exp = rescaleExp(exp, legacyNextLevelExp(level), nextLevelExp(level, speciesId))
  member.ivs = [...ivs]

  const state = structuredClone(migrateExp(game))
  state.nextId++
  state.box[uid] = member
  registerCaught(state, member)
  const target = tradeEvolution(speciesId, partner.speciesId, catalog, tradeId, form)
  if (target !== null) changeSpecies(state, member, byId.get(target)!, now,
    evolutionRules(source, form).find(r => r.to === target && r.trade)?.toForm)
  state.multiplayer = { levelRule: 'free', ...game.multiplayer, appliedTrades: [...applied, tradeId].slice(-APPLIED_TRADE_LIMIT) }
  return state
}

/** Returns null if the outgoing Pokémon is unavailable. Stage both trade changes before saving. */
export function sendTradedPokemon(game: GameState, uid: string): GameState | null {
  if (game.box[uid]?.pendingMegaClears || game.league?.roster?.includes(uid)) return null
  if (!Object.hasOwn(game.box, uid) || game.box[uid].encrypted || isTraining(game, uid) || uid === game.buddy ||
      (game.party.length === 1 && game.party[0] === uid)) return null
  // Battle snapshots (including the results screen) require their roster UIDs to remain in the box.
  const battle = game.battle
  if (battle && [battle.ally, battle.foe].some(team => team.members.some(member => member.uid === uid))) return null
  const box = { ...game.box }
  delete box[uid]
  const state = { ...game, box, party: game.party.filter(member => member !== uid) }
  if (game.isekai) {
    const attempts = Object.fromEntries(Object.entries(game.isekai.attempts).filter(([key]) => !key.startsWith(uid + ':')))
    state.isekai = { ...game.isekai, attempts }
    if (state.isekai.pendingChoice?.uid === uid) delete state.isekai.pendingChoice
  }
  return state
}
