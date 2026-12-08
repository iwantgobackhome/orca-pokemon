import { formOf } from '../regional.ts'
import { battleDex } from './stats.ts'
import catalog from '../../../data/abilities.json' with { type: 'json' }
import { damageFor, typeEffectiveness } from './rules.ts'
import type { BattleState, Battler, Stages, Status } from './types.ts'
import type { Weather } from '../types.ts'
import { megaForm } from './mega.ts'

const species: Record<number, { battle: string | null }> = catalog.species
const names: Record<string, string> = catalog.names
// Signed battles can still contain the ability selected under the original support list.
const legacyKeys = new Set('levitate water-absorb storm-drain volt-absorb lightning-rod flash-fire sap-sipper earth-eater blaze torrent overgrow swarm thick-fat heatproof solid-rock filter multiscale shadow-shield sturdy dry-skin adaptability tinted-lens huge-power pure-power scrappy sniper intimidate regenerator speed-boost moxie stance-change shields-down zen-mode schooling disguise ice-face zero-to-hero forecast tera-shift'.split(' '))
export function legacyAbility(id: number, mega?: Battler['mega'], form?: unknown) {
  if (mega) {
    const key = megaForm(id, mega, form)?.ability
    return key && legacyKeys.has(key) ? key : undefined
  }
  return (catalog.species as Record<number, {slots: {key: string; hidden: boolean}[]}>)[id]?.slots
    .filter(slot => legacyKeys.has(slot.key)).sort((a,b) => Number(a.hidden) - Number(b.hidden))[0]?.key
}
export const speciesAbility = (id: number, mega?: Battler['mega'], form?: unknown) =>
  (mega ? megaForm(id, mega, form)?.ability : form ? formOf(battleDex[id - 1], form).ability : species[id]?.battle) ?? undefined
export const abilityName = (key?: string) => key ? names[key] : undefined
export function resolveAbility(fighter: Battler) {
  const ability = speciesAbility(fighter.speciesId, fighter.mega, fighter.form)
  if (ability) fighter.ability = ability
  else delete fighter.ability
  delete fighter.traced
  delete fighter.proteanType
}

type Field = Pick<Battler, 'ability' | 'battleForm' | Stages | 'status' | 'proteanType' | 'flashFire' | 'absorbUsed' | 'hp' | 'maxHp'> & {types?: string[]}
export type Arena = { weather?: Weather; electric?: boolean }
export function arenaOf(battle: Pick<BattleState,'weather' | 'snowTurns' | 'electricTurns'>): Arena {
  return { weather: battle.snowTurns ? 'snow' : battle.weather, electric: !!battle.electricTurns }
}
export const stageKeys: Stages[] = ['attackStage','defenseStage','spAttackStage','spDefenseStage','speedStage']
export const stageNames = {attackStage:'공격', defenseStage:'방어', spAttackStage:'특수공격', spDefenseStage:'특수방어', speedStage:'스피드'}
export const highestStat = (stats: number[]) => stageKeys[stats.indexOf(Math.max(...stats.slice(1)), 1) - 1]
const untraceable = new Set(['trace','forecast','stance-change','shields-down','disguise','ice-face','zero-to-hero','schooling','tera-shift','zen-mode'])
export const canTrace = (key?: string) => !!key && Object.hasOwn(names,key) && !untraceable.has(key)
export const statusName: Record<Status,string> = {burn:'화상',poison:'독',paralysis:'마비'}
export function statusImmune(fighter: Field, status: Status, arena: Arena) {
  const types = fighter.proteanType ? [fighter.proteanType] : fighter.types ?? []
  return (fighter.ability === 'leaf-guard' && arena.weather === 'clear') ||
    (status === 'burn' && (types.includes('fire') || ['water-veil','thermal-exchange'].includes(fighter.ability ?? ''))) ||
    (status === 'poison' && (types.includes('poison') || types.includes('steel') || fighter.ability === 'immunity')) ||
    (status === 'paralysis' && (types.includes('electric') || fighter.ability === 'limber'))
}
export const intimidateImmune = (key?: string) => ['inner-focus','own-tempo','oblivious','scrappy','hyper-cutter','clear-body','white-smoke'].includes(key ?? '')
export const stageDelta = (key: string | undefined, amount: number) => amount * (key === 'contrary' ? -1 : key === 'simple' ? 2 : 1)
export function afterIntimidate<T extends Partial<Record<Stages,number>> & {ability?: string}>(target: T) {
  if (intimidateImmune(target.ability) || (target.attackStage === -6 && target.ability !== 'contrary')) return {}
  const attackStage = changeStage(target.attackStage, stageDelta(target.ability,-1))
  if (target.ability === 'defiant') return {attackStage:changeStage(attackStage,2)}
  if (target.ability === 'competitive') return {attackStage,spAttackStage:changeStage(target.spAttackStage,2)}
  if (target.ability === 'rattled') return {attackStage,speedStage:changeStage(target.speedStage,1)}
  return {attackStage}
}
// The type buttons represent generic moves. Contact, punch, slice and ball profiles
// are shared by execution, hints and forecasting (see data/README.md).
const punches = new Set(['normal','fighting','fire','ice','electric','ghost','steel'])
const slices = new Set(['grass','water','bug','dark','psychic','flying','rock'])
const balls = new Set(['fighting','ghost','grass','poison','electric'])
export const contactMove = (physical: boolean, type: string) => physical && !['ground','rock','fairy'].includes(type)
export const extraMoveTypes = (types: string[], key?: string) => (key === 'dragonize' || key === 'mega-sol') && !types.includes('normal') ? [...types,'normal'] : types
export const attackType = (type: string, key?: string) => type !== 'normal' ? type : key === 'dragonize' ? 'dragon' : key === 'mega-sol' ? 'fire' : type
const immuneType: Record<string, string> = {
  levitate: 'ground', eelevate:'ground', 'water-absorb': 'water', 'storm-drain': 'water', 'volt-absorb': 'electric',
  'lightning-rod': 'electric', 'flash-fire': 'fire', 'sap-sipper': 'grass', 'earth-eater': 'ground', 'dry-skin': 'water',
}
const pinchType: Record<string, string> = { blaze: 'fire', torrent: 'water', overgrow: 'grass', swarm: 'bug' }
export function blocksType(ability: string | undefined, type: string, physical?: boolean) {
  return !!ability && (immuneType[ability] === type || (ability === 'bulletproof' && physical === false && balls.has(type)))
}
export function scrappyApplies(ability: string | undefined, type: string, defense: readonly string[]) {
  return ability === 'scrappy' && (type === 'normal' || type === 'fighting') && defense.includes('ghost')
}
export function effectivenessFor(type: string, defense: readonly string[], ultimate: boolean, actor?: string, target?: string, physical?: boolean) {
  if (actor !== 'mold-breaker' && blocksType(target, type, physical)) return ultimate ? 1 : 0
  return typeEffectiveness(type, defense, ultimate || scrappyApplies(actor, type, defense))
}

export const changeStage = (stage = 0, amount: number) => Math.max(-6, Math.min(6, stage + amount))
export const stageMultiplier = (stage = 0) => stage < 0 ? 2 / (2 - stage) : (2 + stage) / 2
export function effectiveSpeed(speed: number, fighter: Field, arena: Arena = {}) {
  const weatherBoost = (arena.weather === 'rain' && fighter.ability === 'swift-swim') ||
    (arena.weather === 'clear' && fighter.ability === 'chlorophyll') || (arena.weather === 'snow' && fighter.ability === 'slush-rush')
  const condition = fighter.status && fighter.ability === 'quick-feet' ? 1.5 : fighter.status === 'paralysis' ? .5 : 1
  return speed * stageMultiplier(fighter.speedStage) * (weatherBoost ? 2 : 1) * condition
}
export const abilityHeal = (fighter: Field, divisor: number) => Math.min(fighter.maxHp - fighter.hp, Math.floor(fighter.maxHp / divisor))

function offenseFactor(actor: Field, type: string, effectiveness: number, physical: boolean, ultimate: boolean, original: string) {
  if (!actor.ability) return 1
  if (pinchType[actor.ability] === type && actor.hp * 3 <= actor.maxHp) return 1.5
  if (actor.ability === 'flash-fire' && actor.flashFire && type === 'fire') return 1.5
  if (actor.ability === 'tinted-lens' && effectiveness < 1) return 2
  if (actor.ability === 'technician' && !ultimate) return 1.5
  if (actor.ability === 'fire-mane' && type === 'fire') return 1.5
  if (actor.ability === 'mega-sol') return type === 'fire' ? 1.5 : type === 'water' ? .5 : 1
  if (actor.ability === 'dragonize' && original === 'normal') return 1.2
  if (actor.ability === 'iron-fist' && physical && punches.has(type)) return 1.2
  if (actor.ability === 'sharpness' && physical && slices.has(type)) return 1.5
  if (actor.ability === 'tough-claws' && contactMove(physical,type)) return 1.3
  if (actor.ability === 'toxic-boost' && physical && actor.status === 'poison') return 1.5
  if (actor.ability === 'flare-boost' && !physical && actor.status === 'burn') return 1.5
  return 1
}
function defenseFactor(target: Field, type: string, effectiveness: number, contact: boolean, ability?: string) {
  switch (ability) {
    case 'aura-guard': return contact ? .5 : 1
    case 'fluffy': return (contact ? .5 : 1) * (type === 'fire' ? 2 : 1)
    case 'thick-fat': return type === 'fire' || type === 'ice' ? 0.5 : 1
    case 'heatproof': return type === 'fire' ? 0.5 : 1
    case 'solid-rock': case 'filter': return effectiveness > 1 ? 0.75 : 1
    case 'multiscale': case 'shadow-shield': return target.hp === target.maxHp ? 0.5 : 1
    case 'dry-skin': return type === 'fire' ? 1.25 : 1
    default: return 1
  }
}

type PublicPower = Pick<Field,'ability'|'proteanType'|'status'|'flashFire'|'types'> & Partial<Pick<Field,'hp'|'maxHp'>>
export function ultimateWeight(actor: PublicPower, target: PublicPower, original: string, physical: boolean, effectiveness: number, arena: Arena) {
  const type = attackType(original,actor.ability)
  const defenderAbility = actor.ability === 'mold-breaker' && target.ability !== 'shadow-shield' ? undefined : target.ability
  const offense = offenseFactor({hp:1,maxHp:1,...actor},type,effectiveness,physical,true,original)
  const reduction = defenseFactor({hp:1,maxHp:1,...target},type,effectiveness,contactMove(physical,type),defenderAbility)
  return effectiveness * offense * reduction * fieldPower(actor,target,type,arena) * stabFor(actor,type,original)
}

function stabFor(actor: PublicPower, type: string, original: string) {
  if (actor.proteanType && actor.proteanType !== type) return 1
  if (original === 'normal' && actor.ability === 'mega-sol' && !actor.types?.includes('fire')) return 1
  return actor.ability === 'adaptability' ? 2 : 1.5
}

function fieldPower(actor: PublicPower,target: PublicPower,type: string,arena: Arena) {
  if (type === 'fairy' && (actor.ability === 'fairy-aura' || target.ability === 'fairy-aura')) return 4/3
  if (arena.electric && type === 'electric' && !(actor.proteanType ? actor.proteanType === 'flying' : actor.types?.includes('flying')) &&
      actor.ability !== 'levitate' && actor.ability !== 'eelevate') return 1.3
  return 1
}

// Received damage before the friendship roll. Forecasts use the same floors and Sturdy cap.
export function abilityHit(actor: Field & {level: number}, target: Field, physical: boolean, attack: number, defense: number,
    type: string, effectiveness: number, variance: number, critical: boolean, guarded: boolean, ultimate: boolean, resonant = false, arena: Arena = {}, original = type) {
  const defensive = actor.ability === 'mold-breaker' && target.ability !== 'shadow-shield' ? undefined : target.ability
  const contact = contactMove(physical,type)
  const pierces = guarded && contact && (actor.ability === 'unseen-fist' || actor.ability === 'piercing-drill')
  const immune = !ultimate && (!guarded || pierces) && blocksType(defensive,type,physical)
  const absorbs = immune && !target.absorbUsed && !['levitate','eelevate','flash-fire','bulletproof'].includes(defensive!)
  const offense = offenseFactor(actor,type,effectiveness,physical,ultimate,original), reduction = defenseFactor(target,type,effectiveness,contact,defensive)
  const critBlocked = critical && (defensive === 'shell-armor' || defensive === 'battle-armor')
  critical &&= !critBlocked
  const power = physical && (actor.ability === 'huge-power' || actor.ability === 'pure-power')
  const guts = physical && actor.status && actor.ability === 'guts'
  attack *= stageMultiplier(physical ? actor.attackStage : actor.spAttackStage) * (power ? 2 : guts ? 1.5 : 1)
  defense *= stageMultiplier(physical ? target.defenseStage : target.spDefenseStage)
  if (physical && defensive === 'marvel-scale' && target.status) defense *= 1.5
  if (physical && arena.weather === 'snow' && (target.proteanType ? target.proteanType === 'ice' : target.types?.includes('ice'))) defense *= 1.5
  const burn = physical && actor.status === 'burn' && !guts ? .5 : 1
  const aura = type === 'fairy' && (actor.ability === 'fairy-aura' || target.ability === 'fairy-aura')
  const adapt = actor.ability === 'adaptability', sniper = critical && actor.ability === 'sniper'
  let raw = damageFor(actor.level, attack, defense, effectiveness * offense * reduction * fieldPower(actor,target,type,arena) * burn, variance,
    critical, guarded && !pierces, ultimate, stabFor(actor,type,original), sniper ? 2.25 : 1.5, resonant)
  if (raw && pierces && actor.ability === 'piercing-drill') raw = Math.max(1,Math.floor(raw / 4))
  const sturdy = defensive === 'sturdy' && target.hp === target.maxHp && raw >= target.hp
  const broken = raw > 0 && !target.battleForm && (defensive === 'disguise' || (defensive === 'ice-face' && physical))
  const damage = broken ? (target.ability === 'disguise' ? Math.max(1, Math.floor(target.maxHp / 8)) : 0) : sturdy ? target.hp - 1 : raw
  const bypass = raw > 0 && actor.ability === 'mold-breaker' && !defensive && (
    (!ultimate && blocksType(target.ability,type,physical)) || defenseFactor(target,type,effectiveness,contact,target.ability) !== 1 ||
    (critical && (target.ability === 'battle-armor' || target.ability === 'shell-armor')) ||
    (target.ability === 'sturdy' && target.hp === target.maxHp && raw >= target.hp) ||
    (!target.battleForm && (target.ability === 'disguise' || (target.ability === 'ice-face' && physical))) ||
    (physical && target.ability === 'marvel-scale' && !!target.status))
  return { damage, broken, immune, absorbs, heal: absorbs ? abilityHeal(target, 4) : 0, sturdy, critical, critBlocked, contact, pierces,
    bypass, offense: raw > 0 && (bypass || offense !== 1 || power || guts || adapt || sniper || pierces || (aura && actor.ability === 'fairy-aura')),
    defense: raw > 0 && (reduction !== 1 || critBlocked || (physical && defensive === 'marvel-scale' && !!target.status)),
    opposingAura: aura && actor.ability !== 'fairy-aura' }
}
