import { registerCaught } from './dex.ts'
import { changeSpecies, speciesIndex, tradeEvolution } from './evolution.ts'
import { legacyNextLevelExp, migrateExp, nextLevelExp, rescaleExp } from './growth.ts'
import { validId } from './progression.ts'
import { isTraining } from './isekai/lock.ts'
import { APPLIED_TRADE_LIMIT, type GameState, type MegaStone, type Pokemon, type Species, type TradeSnapshot } from './types.ts'
import { battleDex } from './battle/stats.ts'
import forms from '../../data/megas.json' with { type: 'json' }
import { pokemonFieldIssue } from './validate.ts'

// Stones may arrive on a pre-evolution or on a sibling branch of the same family.
export function validTradeStones(speciesId: number, value: unknown): value is MegaStone[] {
  if (!Array.isArray(value) || value.length > 2 || new Set(value).size !== value.length) return false
  const families = speciesIndex(battleDex).familyById, family = families.get(speciesId)
  return [...value].every(stone => forms.some(form => form.stone === stone && families.get(form.speciesId) === family))
}

/** partner.trainer sent the snapshot. partner.speciesId is the Pokémon exchanged for it. */
export function receiveTradedPokemon(game: GameState, snapshot: TradeSnapshot, partner: { trainer: string; speciesId: number },
    tradeId: string, now: number, catalog: Species[]): GameState | null {
  const applied = game.multiplayer?.appliedTrades ?? []
  if (!validId(tradeId) || applied.includes(tradeId) || game.starterId === null ||
      !Number.isSafeInteger(game.nextId + 1)) return null
  const { byId } = speciesIndex(catalog)
  const source = byId.get(snapshot?.speciesId)
  if (!source || !byId.has(partner?.speciesId) || !snapshot.ivs) return null
  if ('megaStones' in snapshot && !validTradeStones(source.id, snapshot.megaStones)) return null

  const uid = 'p-' + game.nextId
  const { speciesId, level, exp, caughtAt, ivs, ball, shiny, form } = snapshot
  const member: Pokemon = {
    uid, speciesId, level, exp, caughtAt, ivs, friendship: 70, partyExpRemainder: 0,
    origin: { trainer: partner.trainer, tradedAt: now },
    ...(ball !== undefined && { ball }), ...(shiny !== undefined && { shiny }), ...(form !== undefined && { form }),
    ...(snapshot.megaStones && { megaStones: [...snapshot.megaStones] }),
  }
  if (pokemonFieldIssue(member, uid, source, true)) return null
  member.exp = rescaleExp(exp, legacyNextLevelExp(level), nextLevelExp(level, speciesId))
  member.ivs = [...ivs]

  const state = structuredClone(migrateExp(game))
  state.nextId++
  state.box[uid] = member
  registerCaught(state, member)
  const target = tradeEvolution(speciesId, partner.speciesId, catalog, tradeId)
  if (target !== null) changeSpecies(state, member, byId.get(target)!, now)
  state.multiplayer = { levelRule: 'free', ...game.multiplayer, appliedTrades: [...applied, tradeId].slice(-APPLIED_TRADE_LIMIT) }
  return state
}

/** Returns null if the outgoing Pokémon is unavailable. Stage both trade changes before saving. */
export function sendTradedPokemon(game: GameState, uid: string): GameState | null {
  if (game.box[uid]?.pendingMegaClears) return null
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
