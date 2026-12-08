import abilities from '../../data/abilities.json' with { type: 'json' }
import type { Region, Species, TimeOfDay, Weather } from './types.ts'

export const regionNames = { alola: '알로라', galar: '가라르', hisui: '히스이', paldea: '팔데아' }
const weatherRegion: Record<Weather, Region> = { clear: 'alola', partlyCloudy: 'alola', rain: 'galar',
  cloudy: 'galar', snow: 'hisui', fog: 'hisui', windy: 'paldea' }
const regionTimes: Record<Region, TimeOfDay[]> = { alola: ['day'], galar: ['dusk'], hisui: ['dawn', 'night'], paldea: ['day'] }
export const regionHints = { alola: '맑음·구름 조금 / 낮', galar: '비·흐림 / 해질녘',
  hisui: '눈·안개 / 새벽·밤', paldea: '강풍 / 낮' }
const baseAbilities = abilities.species as Record<number, {battle: string | null; slots: {key: string}[]}>

export function regionalForm(species: Species, name: unknown) {
  return name ? species.regionalForms?.find(f => f.name === name) : undefined
}

export function validAppearance(species: Species, name: unknown) {
  return typeof name === 'string' && (!!regionalForm(species, name) || !!species.forms?.some(f => f.name === name))
}

export function formOf(species: Species, name?: unknown) {
  const form = regionalForm(species, name)
  const breed = form?.name.split(' · ')[1]
  const keys = form?.abilities ?? baseAbilities[species.id]?.slots.map(s => s.key).filter(k => Object.hasOwn(abilities.names, k)) ?? []
  return { ...species, types: form?.types ?? species.types, stats: form?.stats ?? species.stats,
    baseExp: form?.baseExp ?? species.baseExp, captureRate: form?.captureRate ?? species.forms?.find(f => f.name === name)?.captureRate ?? species.captureRate,
    abilities: keys, ability: form ? keys[0] : baseAbilities[species.id]?.battle ?? undefined,
    artId: form?.artId ?? species.id,
    name: form ? regionNames[form.region] + ' ' + species.name + (breed ? ' · ' + breed : '') : species.name }
}

export function regionalOdds(species: Species, weather: Weather, time: TimeOfDay) {
  const forms = species.regionalForms ?? []
  const matches = forms.filter(f => f.region === weatherRegion[weather])
  const pool = matches.length ? matches : forms
  return pool.map(form => ({ form, chance: (matches.length ? 0.4 : 0.1) / pool.length *
    (regionTimes[form.region].includes(time) ? 1.5 : 1) }))
}
