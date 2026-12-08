import { battleDex } from '../engine/battle/stats.ts'
import { validAppearance } from '../engine/regional.ts'
import type { GameState } from '../engine/types.ts'
import { achievements } from '../engine/achievements.ts'
import { object } from '../save/format.ts'

export function profileSummary(state: GameState) {
  const caught = (dex: GameState['dex']) => Object.values(dex).filter(mark => mark === 'caught').length
  const stats = {
    badges: state.league?.badges ?? 0,
    championWins: state.league?.clears ?? 0,
    legendsDefeated: state.legend?.defeated.length ?? 0,
    dexCaught: caught(state.dex),
    shinyCaught: caught(state.shinyDex ?? {}),
    anonymousWins: state.anonymous?.wins ?? 0,
    achievementsEarned: Object.keys(state.achievements?.unlocked ?? {}).length,
  }
  const party = state.party.slice(0, 6).flatMap(uid => {
    const member = state.box[uid]
    if (!member || member.encrypted) return []
    return [{ speciesId: member.speciesId, level: member.level, ...(member.shiny && { shiny: true }),
      ...(member.form && { form: member.form }), ...(uid === state.buddy && { buddy: true }),
      ...(state.keyStone && member.megaStones?.length && { megaCapable: true }) }]
  })
  return { stats, party }
}

export type ProfileSummary = ReturnType<typeof profileSummary>
const limits: Record<keyof ProfileSummary['stats'], number> = {
  badges: 8, championWins: Number.MAX_SAFE_INTEGER, legendsDefeated: 10, dexCaught: 1025,
  shinyCaught: 1025, anonymousWins: Number.MAX_SAFE_INTEGER, achievementsEarned: achievements.length,
}
function integer(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}
export function validStats(value: unknown): value is ProfileSummary['stats'] {
  return object(value) && Object.keys(value).length === Object.keys(limits).length &&
    Object.entries(limits).every(([key, max]) => integer(value[key], 0, max))
}
export function validParty(value: unknown): value is ProfileSummary['party'] {
  return Array.isArray(value) && value.length <= 6 && value.every(p => object(p) &&
    Object.keys(p).every(k => ['speciesId', 'level', 'shiny', 'form', 'buddy', 'megaCapable'].includes(k)) &&
    integer(p.speciesId, 1, 1025) && integer(p.level, 1, 100) &&
    (!('form' in p) || validAppearance(battleDex[Number(p.speciesId) - 1], p.form)) &&
    ['shiny', 'buddy', 'megaCapable'].every(k => !(k in p) || typeof p[k] === 'boolean'))
}
