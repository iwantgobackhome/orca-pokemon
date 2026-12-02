import catalog from '../../../data/abilities.json' with { type: 'json' }
import { damageFor, typeEffectiveness } from './rules.ts'
import type { Battler } from './types.ts'
import { megaForm } from './mega.ts'

const species: Record<number, { battle: string | null }> = catalog.species
const names: Record<string, string> = catalog.names
export const speciesAbility = (id: number, mega?: Battler['mega']) =>
  (mega ? megaForm(id, mega)?.ability : species[id]?.battle) ?? undefined
export const abilityName = (key?: string) => key ? names[key] : undefined
export function resolveAbility(fighter: Battler) {
  const ability = speciesAbility(fighter.speciesId, fighter.mega)
  if (ability) fighter.ability = ability
  else delete fighter.ability
}

type Field = Pick<Battler, 'ability' | 'battleForm' | 'attackStage' | 'speedStage' | 'flashFire' | 'absorbUsed' | 'hp' | 'maxHp'>
const immuneType: Record<string, string> = {
  levitate: 'ground', 'water-absorb': 'water', 'storm-drain': 'water', 'volt-absorb': 'electric',
  'lightning-rod': 'electric', 'flash-fire': 'fire', 'sap-sipper': 'grass', 'earth-eater': 'ground', 'dry-skin': 'water',
}
const pinchType: Record<string, string> = { blaze: 'fire', torrent: 'water', overgrow: 'grass', swarm: 'bug' }
export function blocksType(ability: string | undefined, type: string) {
  return !!ability && immuneType[ability] === type
}
export function scrappyApplies(ability: string | undefined, type: string, defense: readonly string[]) {
  return ability === 'scrappy' && (type === 'normal' || type === 'fighting') && defense.includes('ghost')
}
export function effectivenessFor(type: string, defense: readonly string[], ultimate: boolean, actor?: string, target?: string) {
  if (blocksType(target, type)) return ultimate ? 1 : 0
  return typeEffectiveness(type, defense, ultimate || scrappyApplies(actor, type, defense))
}

export const changeStage = (stage = 0, amount: number) => Math.max(-6, Math.min(6, stage + amount))
export const stageMultiplier = (stage = 0) => stage < 0 ? 2 / (2 - stage) : (2 + stage) / 2
export const effectiveSpeed = (speed: number, fighter: Field) => speed * stageMultiplier(fighter.speedStage)
export const abilityHeal = (fighter: Field, divisor: number) => Math.min(fighter.maxHp - fighter.hp, Math.floor(fighter.maxHp / divisor))

function offenseFactor(actor: Field, type: string, effectiveness: number) {
  if (!actor.ability) return 1
  if (pinchType[actor.ability] === type && actor.hp * 3 <= actor.maxHp) return 1.5
  if (actor.ability === 'flash-fire' && actor.flashFire && type === 'fire') return 1.5
  if (actor.ability === 'tinted-lens' && effectiveness < 1) return 2
  return 1
}
function defenseFactor(target: Field, type: string, effectiveness: number) {
  switch (target.ability) {
    case 'thick-fat': return type === 'fire' || type === 'ice' ? 0.5 : 1
    case 'heatproof': return type === 'fire' ? 0.5 : 1
    case 'solid-rock': case 'filter': return effectiveness > 1 ? 0.75 : 1
    case 'multiscale': case 'shadow-shield': return target.hp === target.maxHp ? 0.5 : 1
    case 'dry-skin': return type === 'fire' ? 1.25 : 1
    default: return 1
  }
}

// Received damage before the friendship roll. Forecasts use the same floors and Sturdy cap.
export function abilityHit(actor: Field & {level: number}, target: Field, physical: boolean, attack: number, defense: number,
    type: string, effectiveness: number, variance: number, critical: boolean, guarded: boolean, ultimate: boolean, resonant = false) {
  const immune = !ultimate && !guarded && blocksType(target.ability, type)
  const absorbs = immune && !target.absorbUsed && target.ability !== 'levitate' && target.ability !== 'flash-fire'
  const offense = offenseFactor(actor, type, effectiveness), reduction = defenseFactor(target, type, effectiveness)
  const power = physical && (actor.ability === 'huge-power' || actor.ability === 'pure-power')
  if (physical) attack *= stageMultiplier(actor.attackStage) * (power ? 2 : 1)
  const adapt = actor.ability === 'adaptability', sniper = critical && actor.ability === 'sniper'
  const raw = damageFor(actor.level, attack, defense, effectiveness * offense * reduction, variance,
    critical, guarded, ultimate, adapt ? 2 : 1.5, sniper ? 2.25 : 1.5, resonant)
  const sturdy = target.ability === 'sturdy' && target.hp === target.maxHp && raw >= target.hp
  const broken = raw > 0 && !target.battleForm && (target.ability === 'disguise' || (target.ability === 'ice-face' && physical))
  const damage = broken ? (target.ability === 'disguise' ? Math.max(1, Math.floor(target.maxHp / 8)) : 0) : sturdy ? target.hp - 1 : raw
  return { damage, broken, immune, absorbs, heal: absorbs ? abilityHeal(target, 4) : 0, sturdy,
    offense: raw > 0 && (offense !== 1 || power || adapt || sniper),
    defense: raw > 0 && reduction !== 1 }
}
