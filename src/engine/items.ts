import { formOf } from './regional.ts'
import type { GameEvent, GameState, Pokemon, Species, StatSpread } from './types.ts'
import { addExp, MAX_LEVEL, nextLevelExp } from './progression.ts'
import { consumableCatalog, isConsumable } from './shop.ts'
import { isTraining } from './isekai/lock.ts'
import { speciesIndex } from './evolution.ts'
import { legacyIvs, statsFor } from './stats.ts'
import { resumeStats } from './battle/stats.ts'
import { syncBattleStats } from './battle/experience.ts'

const statNames = ['HP', '공격', '방어', '특공', '특방', '스피드']

function applyCaps(state: GameState, member: Pokemon, ivs: StatSpread, catalog: Species[]) {
  member.ivs = ivs
  const battle = state.battle
  if (!battle || battle.opponent.mode === 'hall' || !['intro', 'turn'].includes(battle.phase)) return
  const fighter = battle.ally.members.find(p => p.uid === member.uid)
  if (!fighter) return
  const { byId } = speciesIndex(catalog)
  const species = byId.get(fighter.speciesId)!
  if (!fighter.stats) {
    resumeStats(fighter, species, ivs)
    return
  }
  const prevIvs = fighter.ivs!, priorHp = fighter.hp, priorMax = fighter.maxHp
  fighter.ivs = [...ivs]
  syncBattleStats(fighter, species, fighter.level)
  if (fighter.legacyHpLevel !== undefined) {
    // Legacy battles keep the HP pool they had before stat-based damage was introduced.
    const origin = byId.get(fighter.legacyHpSpeciesId ?? fighter.speciesId)!
    fighter.maxHp += statsFor(origin, fighter.legacyHpLevel, prevIvs)[0] - statsFor(origin, fighter.legacyHpLevel, ivs)[0]
    fighter.hp = priorHp && Math.max(1, priorHp + fighter.maxHp - priorMax)
  }
}

export function useItem(state: GameState, event: Extract<GameEvent, { type: 'item.use' }>, catalog: Species[]) {
  const { item, uid, stat, expectedCount } = event
  const reject = (message: string) => { state.lastResult = { kind: 'invalid', message } }
  if (!isConsumable(item) || typeof uid !== 'string' || !Object.hasOwn(state.box, uid)) return reject('아이템을 사용할 포켓몬을 다시 선택해 주세요.')
  const member = state.box[uid]
  if (member.encrypted) return reject('복호화 후 아이템을 사용할 수 있어요.')
  if (isTraining(state, uid)) return reject('수련에서 돌아오면 아이템을 사용할 수 있어요.')
  if (!state.consumables || !Number.isSafeInteger(expectedCount) || expectedCount < 1 || state.consumables[item] !== expectedCount)
    return reject('아이템 수량을 확인하고 다시 선택해 주세요.')
  const name = formOf(speciesIndex(catalog).byId.get(member.speciesId)!, member.form).name
  let effect: string
  if (item === 'rareCandy') {
    if (stat !== undefined) return reject('이상한사탕은 능력치를 선택하지 않고 사용해요.')
    if (member.level >= MAX_LEVEL) return reject('최고 레벨에 도달해 이상한사탕을 사용할 수 없어요.')
    addExp(member, nextLevelExp(member.level, member.speciesId) - member.exp)
    effect = name + '의 레벨이 올랐어요! Lv.' + member.level
  } else {
    if (typeof stat !== 'number' || !Number.isInteger(stat) || stat < 0 || stat >= statNames.length)
      return reject('올릴 능력치를 다시 선택해 주세요.')
    const ivs: StatSpread = [...(member.ivs ?? legacyIvs(member))]
    if (ivs[stat] === 31) return reject('선택한 능력치의 개체치가 이미 31이에요.')
    ivs[stat] = 31
    applyCaps(state, member, ivs, catalog)
    member.capMask = (member.capMask ?? 0) | (1 << stat)
    effect = name + '의 ' + statNames[stat] + ' 개체치를 31로 올렸어요.'
  }
  state.consumables[item] = expectedCount - 1
  state.lastResult = { kind: 'item.use', message: consumableCatalog[item].name + ' 1개를 사용했어요. ' + effect }
}
