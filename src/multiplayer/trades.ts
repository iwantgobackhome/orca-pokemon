import { isDeepStrictEqual } from 'node:util'
import { legacyNextLevelExp, nextLevelExp, rescaleExp } from '../engine/growth.ts'
import { allyIvs } from '../engine/battle/stats.ts'
import { speciesIndex } from '../engine/evolution.ts'
import { isTraining } from '../engine/isekai/lock.ts'
import { receiveTradedPokemon, sendTradedPokemon, validTradeStones } from '../engine/trade.ts'
import type { GameState, Pokemon, Species } from '../engine/types.ts'
import type { Member, Offer, TradeState } from './protocol.ts'
import { MultiplayerError } from './rest.ts'

const unavailable = () => new MultiplayerError('POKEMON_UNAVAILABLE', '교환하거나 출전할 포켓몬을 확인해 주세요.')

export function signedMember(game: GameState, uid: string) {
  const m=teamMember(game,uid)
  if (!m.receipt) throw new MultiplayerError('RECEIPT_REQUIRED','교환·대전 불가')
  return m
}

export function teamMember(game: GameState, uid: string): Member {
  const p = game.box[uid]
  if (!Object.hasOwn(game.box, uid) || p.encrypted || isTraining(game, uid)) throw unavailable()
  if ('megaStones' in p && !validTradeStones(p.speciesId, p.megaStones, p.form)) throw unavailable()
  return { ...(p.receipt && {receipt:p.receipt}), ...(p.capMask && {capMask:p.capMask}), speciesId: p.speciesId, level: p.level, ivs: allyIvs(p), friendship: p.friendship,
    ...(p.form !== undefined && { form: p.form }), ...(p.shiny !== undefined && { shiny: p.shiny }),
    ...(p.megaStones?.length && { megaStones: [...p.megaStones] }) }
}

export function tradeOffer(game: GameState, uid: string): Offer {
  if (!sendTradedPokemon(game, uid)) throw unavailable()
  const p = game.box[uid]
  const exp = game.expVersion === 2 ? rescaleExp(p.exp, nextLevelExp(p.level, p.speciesId), legacyNextLevelExp(p.level)) : p.exp
  return { ...teamMember(game, uid), sourceUid: uid, caughtAt: p.caughtAt, exp, ...(p.ball && { ball: p.ball }) }
}

export function outgoingUid(game: GameState, offer: Offer, catalog?: Species[]): string {
  if ('megaStones' in offer && !validTradeStones(offer.speciesId, offer.megaStones, offer.form)) throw unavailable()
  // Levels and friendship can grow while the Room is open. Match the stable
  // identity, including capture time, before removing anything on a claimed PC.
  function matches(p: Pokemon) {
    if (offer.receipt && p.receipt!==offer.receipt) return false
    const sameForm = p.speciesId === offer.speciesId && p.form === offer.form
    // Coding progress can evolve this exact member after confirmation. The
    // peer still receives the snapshot that both sides actually confirmed.
    const evolved = catalog && offer.sourceUid === p.uid && p.speciesId !== offer.speciesId &&
      speciesIndex(catalog).stagesFor(p.speciesId, p.form)?.some(stage => stage.species.id === offer.speciesId &&
        (stage.form === offer.form || !stage.form && stage.species.forms?.some(f => f.name === offer.form)))
    const stones = p.megaStones ?? [], offered = offer.megaStones ?? []
    const ivs = allyIvs({ ...p, speciesId: offer.speciesId })
    const unchangedIvs = isDeepStrictEqual(ivs, offer.ivs)
    // A cap applied after confirmation changes only the sender's local copy.
    // The committed snapshot and receiver's cap mask stay as confirmed.
    const laterCap = !!offer.receipt && ivs.every((iv,i) => iv === offer.ivs[i] || iv === 31 && !!((p.capMask ?? 0) & (1 << i)))
    return stones.length === offered.length && stones.every(stone => offered.includes(stone)) &&
      (sameForm || evolved) && p.caughtAt === offer.caughtAt && p.ball === offer.ball &&
      !!p.shiny === !!offer.shiny && (unchangedIvs || laterCap)
  }
  if (offer.sourceUid) {
    if (!Object.hasOwn(game.box, offer.sourceUid) || !matches(game.box[offer.sourceUid])) throw unavailable()
    return offer.sourceUid
  }
  // Older ledger entries carried only the snapshot. Never guess between twins.
  const candidates = Object.values(game.box).filter(matches)
  if (candidates.length !== 1) throw unavailable()
  return candidates[0].uid
}

export function applyCommittedTrade(game: GameState, trade: TradeState, catalog: Species[]): GameState {
  const { tradeId, received, offers } = trade
  if (trade.status !== 'committed' || !tradeId || !received?.origin || !offers.ally) throw unavailable()
  if (game.multiplayer?.appliedTrades.includes(tradeId)) return game
  const sent = sendTradedPokemon(game, outgoingUid(game, offers.ally, catalog))
  const next = sent && receiveTradedPokemon(sent, received, {
    trainer: received.origin.trainer, speciesId: offers.ally.speciesId,
  }, tradeId, received.origin.tradedAt, catalog)
  if (!next) throw unavailable()
  return next
}
