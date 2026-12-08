import { formOf } from './regional.ts'
import type { GameState, JournalEntry, Species } from './types.ts'
import { localDay } from './shop.ts'
import { tollLine } from './battle/anonymous.ts'
import { achievementById } from './achievements.ts'

export const JOURNAL_LIMIT = 20

export function appendJournal(state: GameState, entry: JournalEntry) {
  const entries = state.journal ??= []
  entries.push(entry)
  if (entries.length > JOURNAL_LIMIT) entries.shift()
}

export function recordJournal(state: GameState, at: number, kind: JournalEntry['kind'],
    pokemon?: { speciesId: number; shiny?: boolean; form?: string }, amount?: number) {
  appendJournal(state, { at, kind, ...(pokemon && { speciesId: pokemon.speciesId }), ...(pokemon?.form && { form: pokemon.form }), ...(pokemon?.shiny && { shiny: true }), ...(amount !== undefined && (kind === 'decrypted' ? {keyPrice:amount} : {toll:amount})) })
  if (kind === 'encounter' || kind === 'caught') {
    const date = localDay(at)
    if (state.dailyStats?.date !== date) state.dailyStats = { date, catches: 0, encounters: 0 }
    const key = kind === 'caught' ? 'catches' : 'encounters'
    state.dailyStats[key] = Math.min(Number.MAX_SAFE_INTEGER, state.dailyStats[key] + 1)
  }
}

export function finalConsonant(name: string) {
  const spoken = name.replace(/[♀♂]$/, '').replace(/2$/, '투').replace(/Z$/, '제트')
  return (spoken.charCodeAt(spoken.length - 1) - 0xac00) % 28
}

export function journalText(entry: JournalEntry, catalog: Species[]): string {
  if (entry.kind === 'achievement') return '업적 달성 · ' + achievementById.get(entry.achievementId!)!.name
  const species = catalog.find(row => row.id === entry.speciesId)
  const name = species ? formOf(species, entry.form).name : '포켓몬'
  const subject = (entry.shiny ? '✦ ' : '') + name
  const final = finalConsonant(name)
  const who = subject + (final ? '이' : '가')
  switch (entry.kind) {
    case 'ambush.expired': return tollLine(entry.toll ?? 0)
    case 'encrypted': return name + '.pkmn 파일이 암호화됐다!'
    case 'decrypted': return (entry.keyPrice ? '복호화 키 ' + entry.keyPrice + 'P를 지불했어요. ' : '') + '복호화 완료! ' + who + ' 돌아왔다!'
    case 'encounter': return who + ' 나타났어요'
    case 'caught': return subject + (final ? '을' : '를') + ' 잡았어요'
    case 'fled': return who + ' 도망갔어요'
    case 'expired': return '10분이 지나 ' + who + ' 떠났어요'
    case 'hatch': return '알에서 ' + who + ' 태어났어요'
    case 'evolved': return subject + (final && final !== 8 ? '으로' : '로') + ' 진화했어요'
    case 'friendship': return subject + (final ? '과' : '와') + ' 더 친해졌어요'
    case 'pickup': return who + ' 볼을 주워 왔어요'
    case 'research': return '리서치 과제를 달성했어요'
    case 'research.auto': return '지난 리서치 보상을 받았어요'
    case 'achievement.claim': return '업적 ' + entry.claimCount + '개의 보상을 받았어요'
    case 'weekly': return '주간 리포트가 도착했어요'
  }
}
