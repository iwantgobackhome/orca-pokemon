import { formOf } from '../regional.ts'
import roster from '../../../data/anonymous.json' with { type: 'json' }
import { speciesIndex } from '../evolution.ts'
import { spendCoins } from '../shop.ts'
import { recordJournal } from '../journal.ts'
import type { EncryptedPokemon, GameState, Pokemon, Species } from '../types.ts'
import { randomStream, seedFor } from './random.ts'
import type { Ambush, AmbushTier, BattleEvent, BattleReward, BattleState, Opponent } from './types.ts'

export const ANONYMOUS = {
  badges: 2, teamSize: 3, chance: 0.05, rematchChance: 0.20, duration: 10 * 60_000,
  lossCap: 150, coinChance: 0.5, maxHostages: 3,
  coordinates: 5, specialShare: 0.05,
  hesitate: 0.30, friendshipChange: 10, baseRansom: 100, perLevel: 5, dailyIncrease: 0.25,
  maxMultiplier: 3, shinyMultiplier: 2,
} as const
export const AMBUSH_TOLL_RATE = 0.1
export const AMBUSH_TIERS = {
  low:  { label: '말단 요원', levelOffset: -2, ivRange: [5,25], ai: 'basic', prize: 60, tollCap: 50 },
  mid:  { label: '요원', levelOffset: 0, ivRange: [0,14], ai: 'standard', prize: 150, tollCap: 100 },
  high: { label: '간부', levelOffset: 1, ivRange: [7,23], ai: 'expert', prize: 300, tollCap: 150 },
} as const
export const AMBUSH_TOLL_CAP = AMBUSH_TIERS.high.tollCap

export function validAmbushTier(value: unknown): value is AmbushTier {
  return typeof value === 'string' && Object.hasOwn(AMBUSH_TIERS, value)
}

export function ambushTerms(tier: AmbushTier = 'high') {
  const { label, prize, tollCap } = AMBUSH_TIERS[tier]
  return { tier, tierLabel: label, prize, tollCap }
}
export const coordinateLine = '어나니머스가 숨겨 둔 전설의 좌표를 손에 넣었다!'
export const tollLine = (amount: number) => amount ? '어나니머스가 ' + amount + '코인을 털어 갔다…' : '어나니머스가 떠났어요.'

export function encryptedMembers(box: GameState['box']): EncryptedPokemon[] {
  return Object.values(box).filter((p): p is EncryptedPokemon => !!p.encrypted)
    .sort((a,b) => a.encrypted.takenAt - b.encrypted.takenAt || a.uid.localeCompare(b.uid, 'en'))
}

export function encryptedName(uid: string, name: string) {
  const glyphs = '▒▓░?#@!+=※'
  const roll = randomStream(seedFor(uid)).next
  return Array.from(name, () => glyphs[Math.floor(roll() * glyphs.length)]).join('')
}

export function ambushChance(game: GameState) {
  if (game.starterId === null || (game.league?.badges ?? 0) < ANONYMOUS.badges || game.party.length < ANONYMOUS.teamSize ||
      game.anonymous?.ambush || game.battle?.phase === 'intro' || game.battle?.phase === 'turn') return 0
  return game.anonymous && encryptedMembers(game.box).length ? ANONYMOUS.rematchChance : ANONYMOUS.chance
}

export function anonymousOpponent(ambush: Ambush): Opponent {
  const { name, lines } = roster.agents[ambush.agent]
  return { id: 'anonymous/' + ambush.id, mode: 'anonymous', title: roster.title, className: roster.className,
    name, lines, tier: ambush.tier ?? 'high', theme: roster.types[ambush.agent % roster.types.length], party: ambush.party }
}

export function lockedDays(takenAt: number, now: number) { return Math.max(0, Math.floor((now - takenAt) / 86_400_000)) }

export function ransomPrice(pokemon: EncryptedPokemon, now: number) {
  const days = lockedDays(pokemon.encrypted.takenAt, now)
  const multiplier = Math.min(ANONYMOUS.maxMultiplier, 1 + ANONYMOUS.dailyIncrease * days)
  return Math.round((ANONYMOUS.baseRansom + ANONYMOUS.perLevel * pokemon.level) * multiplier) *
    (pokemon.shiny ? ANONYMOUS.shinyMultiplier : 1)
}

export function hostageInBattle(game: GameState, uid: string) {
  const b = game.battle
  return !!b && b.opponent.mode === 'anonymous' && (b.phase === 'intro' || b.phase === 'turn') && b.foe.members.some(p => p.uid === uid)
}

function decrypt(game: GameState, p: Pokemon, friendship: number, now: number, price?: number) {
  delete p.encrypted
  p.friendship = Math.max(0, Math.min(255, p.friendship + friendship))
  if (game.buddy === p.uid) game.buddySince = now
  recordJournal(game, now, 'decrypted', p, price)
}

export function ransomHostage(game: GameState, uid: string, seq: number, catalog: Species[], now: number) {
  const hostage = game.box[uid]
  if (!hostage?.encrypted || hostageInBattle(game, uid)) {
    game.lastResult = { kind: 'invalid', message: hostage?.encrypted ? '이 포켓몬은 배틀이 끝나면 복호화할 수 있어요.' : '암호화된 포켓몬 목록을 다시 확인해 주세요.' }
    return
  }
  const price = ransomPrice({ ...hostage, encrypted: hostage.encrypted }, now)
  if (!spendCoins(game, seq, price)) return
  decrypt(game, hostage, -ANONYMOUS.friendshipChange, now, price)
  const name = formOf(speciesIndex(catalog).byId.get(hostage.speciesId)!, hostage.form).name
  game.lastResult = { kind: 'ransom', message: '복호화 키 ' + price + 'P를 지불했어요. 복호화 완료! ' + name + subject(name) + ' 돌아왔다!' }
  return true
}

export function settleAnonymous(game: GameState, battle: BattleState, reward: BattleReward, catalog: Species[], now: number, events: BattleEvent[]) {
  const progress = game.anonymous!
  if (battle.phase === 'won') {
    progress.wins++
    progress.coordinates = ANONYMOUS.coordinates
    reward.rescued = []
    for (const foe of battle.foe.members) {
      const p = foe.uid && game.box[foe.uid]
      if (!p || !p.encrypted) continue
      decrypt(game, p, ANONYMOUS.friendshipChange, now)
      reward.rescued.push(p.uid)
    }
  } else {
    progress.losses++
    const roll = randomStream(battle.rng ^ seedFor('anonymous/coin')).next
    reward.coin = roll() < ANONYMOUS.coinChance ? 'heads' : 'tails'
    const candidates = battle.ally.members.map(p => p.uid!).filter(uid => !game.box[uid].encrypted)
    if (reward.coin === 'heads' && encryptedMembers(game.box).length < ANONYMOUS.maxHostages && candidates.length) {
      const uid = candidates[Math.floor(roll() * candidates.length)]
      game.box[uid].encrypted = { takenAt: now }
      recordJournal(game, now, 'encrypted', game.box[uid])
      reward.stolen = uid
    }
  }
  events.push(...anonymousOutcome(game, battle, catalog, reward))
}

export function anonymousOutcome(game: GameState, battle: BattleState, catalog: Species[], reward = battle.reward): BattleEvent[] {
  if (battle.opponent.mode !== 'anonymous' || !reward) return []
  const lines: BattleEvent[] = []
  if (reward.coin) {
    lines.push({ kind: 'coin', side: 'foe', line: reward.coin === 'tails' ? '동전은 뒷면! 모두 무사해요.' :
      reward.stolen ? '동전은 앞면!' : '동전은 앞면! 암호화 한도에 도달했어요.' })
    if (reward.stolen) {
      const pokemon = game.box[reward.stolen]
      const name = formOf(speciesIndex(catalog).byId.get(pokemon.speciesId)!, pokemon.form).name
      lines.push({ kind: 'stolen', side: 'foe', line: name + '.pkmn 파일이 암호화됐다!' })
    }
  } else {
    for (const foe of battle.foe.members) if (foe.uid && reward.rescued?.includes(foe.uid))
      lines.push({ kind: 'rescued', side: 'ally', line: '복호화 완료! ' + foe.name + subject(foe.name) + ' 돌아왔다!' })
    lines.push({ kind: 'coordinates', side: 'ally', line: coordinateLine })
  }
  return lines
}

export function subject(name: string, closed = '이', open = '가') {
  const syllable = name.charCodeAt(name.length - 1) - 0xac00
  return syllable >= 0 && syllable <= 11171 && syllable % 28 ? closed : open
}
