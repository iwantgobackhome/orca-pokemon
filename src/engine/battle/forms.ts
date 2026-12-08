import rows from '../../../data/battle-forms.json' with { type: 'json' }
import { attackCategory, statsFor } from '../stats.ts'
import { finalConsonant } from '../journal.ts'
import type { Species, StatSpread, Weather } from '../types.ts'
import type { Battler } from './types.ts'

type Form = { speciesId: number; name: string; types: string[]; stats: StatSpread }
const forms = rows as unknown as Record<number, Form>
const baseNames: Record<number, string> = {351:'기본 모습', 681:'실드폼', 774:'유성의 모습', 555:'노말모드', 746:'단독의 모습'}

export function formData(speciesId: number, id?: number) {
  const form = id && forms[id]
  return form && form.speciesId === speciesId ? form : undefined
}

export function formSpecies(species: Species, id?: number): Species {
  const form = formData(species.id, id)
  return form ? {...species, types:form.types, stats:form.stats} : species
}

export type FormTrigger = 'entry' | 'hp' | 'attack' | 'guard' | 'broken'
type Condition = Pick<Battler, 'ability' | 'level' | 'hp' | 'maxHp' | 'battleForm' | 'form'>

export function nextForm(fighter: Condition, trigger: FormTrigger, weather?: Weather, returning = false) {
  const {ability, battleForm, hp, maxHp, level} = fighter
  switch (ability) {
    case 'stance-change':
      if (trigger === 'attack') return 10026
      if (trigger === 'guard' || trigger === 'entry') return undefined
      break
    case 'shields-down': return hp * 2 <= maxHp ? 10136 : undefined
    case 'zen-mode': return hp * 2 <= maxHp ? (fighter.form === '가라르의 모습' ? 10178 : 10017) : undefined
    case 'schooling': return level >= 20 && hp * 4 > maxHp ? 10127 : undefined
    case 'disguise': return trigger === 'broken' ? 10143 : battleForm
    case 'ice-face': return trigger === 'broken' ? 10185 : battleForm
    case 'zero-to-hero': return trigger === 'entry' && returning ? 10256 : battleForm
    case 'forecast':
      if (trigger === 'entry') return weather === 'clear' ? 10013 : weather === 'rain' ? 10014 : weather === 'snow' ? 10015 : undefined
      break
    case 'tera-shift': return trigger === 'entry' ? 10276 : battleForm
  }
  return battleForm
}

// Reuse the battler's IVs, including the original HP offset of a legacy save.
export function setForm(fighter: Pick<Battler, 'level' | 'ivs' | 'hp' | 'maxHp' | 'stats' | 'category' | 'types' | 'battleForm'>,
    species: Species, id?: number) {
  const next = formSpecies(species, id)
  const stats = statsFor(next, fighter.level, fighter.ivs!)
  const gained = stats[0] - fighter.stats![0]
  fighter.maxHp += gained
  if (fighter.hp) fighter.hp = Math.max(1, fighter.hp + gained)
  fighter.stats = stats
  fighter.category = attackCategory(next)
  fighter.types = [...next.types]
  if (id) fighter.battleForm = id
  else delete fighter.battleForm
}

export function formLine(fighter: Battler, blocked = false) {
  if (blocked) return fighter.name + (fighter.ability === 'disguise' ? '의 탈이 공격을 막았다!' : '의 아이스페이스가 막았다!')
  const name = formData(fighter.speciesId, fighter.battleForm)?.name ?? baseNames[fighter.speciesId]
  return fighter.name + ', ' + name + (finalConsonant(name) ? '이' : '가') + ' 되었다!'
}
