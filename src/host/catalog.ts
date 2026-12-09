import { open, readFile } from 'node:fs/promises'
import { autoCatchPlan, defaultAutoCatch, throwCount } from '../engine/auto-catch.ts'
import { migrateExp } from '../engine/growth.ts'
import { MAX_LEVEL, nextLevelExp } from '../engine/progression.ts'
import { ivRating, legacyIvs, statsFor } from '../engine/stats.ts'
import { canEncounter, FEATURED_CAPTURE_RATE, minimumWildLevel, partyReferenceLevel, TOKENS_PER_ROLL } from '../engine/odds.ts'
import { researchSnapshot } from '../engine/research.ts'
import { friendshipTier } from '../engine/friendship.ts'
import { buddyReaction, reactionInput } from '../engine/reactions.ts'
import { isoWeek, weeklySnapshot } from '../engine/weekly.ts'
import { consumableCatalog, localDay, silverCapsRemaining } from '../engine/shop.ts'
import { AMBUSH_TIERS, ambushTerms, anonymousOpponent, anonymousOutcome, encryptedName, lockedDays, hostageInBattle, ransomPrice } from '../engine/battle/anonymous.ts'
import { lossCapFor } from '../engine/battle/opponents.ts'
import { finalLegendId } from '../engine/battle/legends.ts'
import { battleDex } from '../engine/battle/stats.ts'
import { formOf, regionalForm, regionHints } from '../engine/regional.ts'
import { evolutionRules, evolutionChoices } from '../engine/evolution.ts'
import { abilityName } from '../engine/battle/abilities.ts'
import { formData } from '../engine/battle/forms.ts'
import { megaArtId, megaById, megaForm } from '../engine/battle/mega.ts'
import { trainingStoneReward, trainingStones } from '../engine/isekai/rewards.ts'
import type { formArtQuery } from './requests.ts'
import { journalText } from '../engine/journal.ts'
import { achievementView, selectedTitle, titleTier } from '../engine/achievements.ts'
import { environmentView } from '../engine/environment.ts'
import { activeEvent } from '../engine/season.ts'
import { gymIds, listChallenges, leagueProgress, prizeFor, toBattleView, TRAINER_OFFSET } from '../engine/battle/index.ts'
import {
  ballInventory, candyFor, captureChance, COIN_RULES, eligibleEncounterOdds, encounterHasThrown, evolutionOptions,
  SHOP_PRICES, speciesCaptureChance, walletView, type Ball, type GameState, type Species,
} from '../engine/index.ts'
import { pageQuery } from './requests.ts'
import { dexEvolution } from './dex-evolution.ts'
import type { SyncStatus } from '../save/index.ts'
import { trainingRestriction, trainingSnapshot } from './isekai.ts'

// Orca imports the trusted worker from its real path inside the plugin folder.
const root = new URL('../../', import.meta.url)

export async function readCatalog(): Promise<Species[]> {
  const rows = JSON.parse(await readFile(new URL('data/pokedex.json', root), 'utf8')) as Species[]
  if (!Array.isArray(rows) || rows.length !== 1025 || rows.some((row, i) =>
    row?.id !== i + 1 || !row.name || !row.en || !Array.isArray(row.types) ||
    !Number.isSafeInteger(row.baseExp) || row.baseExp < 1 ||
    !['fast','medium-fast','medium-slow','slow','erratic','fluctuating'].includes(row.growthRate) ||
    !Array.isArray(row.stats) || row.stats.length !== 6 || row.stats.some(n => !Number.isInteger(n) || n < 1 || n > 255) ||
    !Number.isInteger(row.captureRate) || row.captureRate < 0 || row.captureRate > 255)) {
    throw new Error('로컬 포켓몬 도감을 읽을 수 없습니다.')
  }
  return rows
}

export async function sprite(id: number, shiny = false, game?: GameState, artId?: number): Promise<{url: string | null}> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 1025) throw new Error('도감 번호를 확인해 주세요.')
  if (shiny && !game?.shinyDex?.[id] && !(game?.encounter?.speciesId === id && game.encounter.shiny)) return { url: null }
  if (artId !== undefined && !battleDex[id - 1].regionalForms?.some(f => f.artId === artId)) return { url: null }
  let file
  try {
    const key = artId === undefined ? id : 'forms/' + artId
    file = await open(new URL(`sprites/${shiny ? 'dex-shiny' : 'dex'}/${key}.png`, root))
    const { size } = await file.stat()
    if (size < 8 || size > 96 * 1024) throw new Error('포켓몬 그림 크기를 확인해 주세요.')
    const bytes = Buffer.alloc(size)
    const { bytesRead } = await file.read(bytes, 0, size, 0)
    if (bytesRead !== size || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error('포켓몬 그림을 읽을 수 없습니다.')
    }
    return { url: 'data:image/png;base64,' + bytes.toString('base64') }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { url: null }
    throw error
  } finally { await file?.close() }
}

function byBall<T>(value: (ball: Ball) => T): Record<Ball, T> {
  return { ball: value('ball'), greatBall: value('greatBall'), ultraBall: value('ultraBall'),
    quickBall: value('quickBall'), masterBall: value('masterBall') }
}

function dexChances(species: Pick<Species, 'captureRate' | 'forms'>, level: number, reference: number) {
  const chance = (ball: Ball, retry = false) => speciesCaptureChance(species, ball, 1, retry, level, reference)
  return {
    ballChance: chance('ball'), greatBallChance: chance('greatBall'), ultraBallChance: chance('ultraBall'),
    quickBallChance: chance('quickBall'), quickBallRetryChance: chance('quickBall', true), masterBallChance: chance('masterBall'),
  }
}

function caughtBuddy(game: GameState, id: number) {
  if (!Number.isSafeInteger(id) || id < 1 || id > 1025 || !game.buddy || game.dex[id] !== 'caught') return
  const buddy = game.box[game.buddy]
  return buddy?.speciesId === id ? buddy : undefined
}

/** The native preset uses the full 8 × 9 atlas; the panel idle strip has one row. */
export async function encryptedPetAtlas(game: GameState, id: number) {
  if (!caughtBuddy(game,id)?.encrypted) return { url: null }
  const bytes = await readFile(new URL(`pets/${id}.codex-pet/spritesheet.webp`,root))
  return { url: 'data:image/webp;base64,' + bytes.toString('base64') }
}

/** The panel accepts data URLs. Only return artwork for the player's current companion. */
export async function buddySprite(game: GameState, id: number) {
  const buddy = caughtBuddy(game, id)
  if (!buddy) return { url: null }
  const fallback = buddy.shiny ? { url: null, shinyFallback: true } : { url: null }
  try {
    const bytes = await readFile(new URL(`pets/${buddy.shiny ? 'panel-idle-shiny' : 'panel-idle'}/${id}.webp`, root))
    if (bytes.length > 96 * 1024 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
        bytes.toString('ascii', 8, 12) !== 'WEBP') return fallback
    return { url: 'data:image/webp;base64,' + bytes.toString('base64') }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

// Check the WebP container before sending it over IPC. The panel decodes the
// pixel data off-screen before replacing the visible Pokédex portrait.
function isBattleWebp(bytes: Buffer) {
  if (bytes.length < 30 || bytes.toString('latin1', 0, 4) !== 'RIFF' ||
      bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('latin1', 8, 12) !== 'WEBP' ||
      bytes.toString('latin1', 12, 16) !== 'VP8X' || bytes.readUInt32LE(16) !== 10 || !(bytes[20] & 2)) return false
  let animation = false, frames = 0
  for (let offset = 30; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false
    const type = bytes.toString('latin1', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const next = offset + 8 + size + (size % 2)
    if (next > bytes.length) return false
    if (type === 'ANIM') {
      if (animation || size !== 6 || bytes.readUInt16LE(offset + 12) !== 0) return false
      animation = true
    } else if (type === 'ANMF') {
      if (!animation || size < 24) return false
      frames++
    }
    offset = next
  }
  return frames >= 2
}

export async function buddyBattle(game: GameState, id: number) {
  const buddy = caughtBuddy(game, id)
  if (!buddy) return { url: null }
  const fallback = buddy.shiny ? { url: null, shinyFallback: true } : { url: null }
  let file
  try {
    const artId = regionalForm(battleDex[id - 1], buddy.form)?.artId
    const dir = buddy.shiny ? 'battle-shiny' : 'battle'
    const key = artId ? 'forms/' + artId : id
    file = await open(new URL(`sprites/${dir}/${key}.webp`, root))
    const { size } = await file.stat()
    if (size < 30 || size > 160 * 1024) return fallback
    const bytes = Buffer.alloc(size)
    const { bytesRead } = await file.read(bytes, 0, size, 0)
    if (bytesRead !== size || !isBattleWebp(bytes)) return fallback
    return { url: 'data:image/webp;base64,' + bytes.toString('base64') }
  } catch {
    return fallback
  } finally { await file?.close() }
}

/** Orca's isolated HTML panel can draw bundled artwork via a data URL. */
export async function battleFormArt(q: ReturnType<typeof formArtQuery>) {
  const back = q.facing === 'back'
  let path
  const mega = typeof q.form === 'number' ? megaById.get(q.form) : megaForm(q.id, q.form)
  if (mega && mega.speciesId === q.id) {
    const key = mega.pokemonId >= 10278 ? mega.pokemonId : q.id + '-' + mega.stone
    path = 'mega/' + (back ? 'back/' : '') + (q.shiny ? 'shiny/' : 'normal/') + key
  } else if (typeof q.form === 'number') {
    if (!formData(q.id, q.form) && !battleDex[q.id - 1].regionalForms?.some(f => f.artId === q.form)) return {url:null}
    const dir = 'battle' + (back ? '-back' : '') + (q.shiny ? '-shiny' : '')
    path = dir + '/forms/' + q.form
  } else return {url:null}
  try {
    const bytes = await readFile(new URL(`sprites/${path}${q.still ? '-still' : ''}.webp`, root))
    return {url:'data:image/webp;base64,' + bytes.toString('base64')}
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return {url:null}
  }
}

export async function allyBack(game: GameState, id: number, shiny: boolean, still = false) {
  if (!Number.isSafeInteger(id) || id<1 || id>1025 ||
      !Object.values(game.box).some(p=>p.speciesId===id && !!p.shiny===shiny)) return {url:null}
  const directory='battle-back'+(shiny ? '-shiny' : '')
  for (const suffix of still ? ['-still'] : ['','-still']) {
    try {
      const bytes=await readFile(new URL(`sprites/${directory}/${id}${suffix}.webp`,root))
      if (bytes.length>=16 && bytes.length<=160*1024 && bytes.toString('ascii',0,4)==='RIFF' &&
          bytes.readUInt32LE(4)===bytes.length-8 && bytes.toString('ascii',8,12)==='WEBP') {
        return {url:'data:image/webp;base64,'+bytes.toString('base64'),facing:'back'}
      }
    } catch(error) {
      if ((error as NodeJS.ErrnoException).code!=='ENOENT') throw error
    }
  }
  return {url:null}
}

export function dexPage(game: GameState, rows: Species[], now: number, query: ReturnType<typeof pageQuery>) {
  const {query: text, type, generation, offset, limit} = query
  const number = /^#?\d+$/.test(text) ? Number(text.replace('#','')) : null
  const filtered = rows.filter(row => {
    if ((type && !row.types.includes(type)) || (generation && row.generation !== generation)) return false
    if (!text) return true
    if (number !== null) return row.id === number
    return Boolean(game.dex[row.id]) && (row.name.includes(text) || row.en.toLowerCase().includes(text))
  })
  const active = activeEvent(now), available = canEncounter(game, now), reference = partyReferenceLevel(game)
  const eligible = eligibleEncounterOdds(game, rows, now, active)
  const page = filtered.slice(offset, offset + limit).map(row => {
    const wild = game.encounter?.speciesId === row.id ? game.encounter : null
    const captureLevel = wild ? wild.level ?? 1 : minimumWildLevel(row, rows, reference)
    const { regionalForms, ...baseRow } = row
    const appearances = regionalForms?.map(f => {
      const status = game.dexForms?.[row.id]?.[f.name] ?? null
      return status ? { status, name: f.name, artId: f.artId, hint: regionHints[f.region], types:f.types, stats:f.stats } : { status }
    })
    const forms = row.forms?.map(form => ({ ...form, ...dexChances(form, captureLevel, reference) }))
    const captureRate = wild && !forms ? wild.captureRate :
      row.special && active?.featured.includes(row.id) ? FEATURED_CAPTURE_RATE : row.captureRate
    return {
      ...baseRow, ...(appearances && { appearances }), seen: game.dex[String(row.id)] ?? null, shiny: game.shinyDex?.[row.id] ?? null,
      encounterChance: available ? eligible[row.id] : 0,
      eligibleEncounterChance: eligible[row.id] ?? 0,
      captureLevel, captureRate, ...dexChances({ ...row, captureRate }, captureLevel, reference),
      ...(forms && { forms }),
    }
  })
  return { total: filtered.length, rows: page }
}

export function dexDetail(game: GameState, catalog: Species[], now: number, id: number) {
  const [row] = dexPage(game, catalog, now, pageQuery({ query: String(id), limit: 1 })).rows
  if (!row) throw new Error('도감에서 포켓몬을 찾을 수 없어요.')
  return { row, evolution: dexEvolution(game, catalog, id) }
}

export function journalToday(state: GameState, date: string, earnedToday: number) {
  const stats = state.dailyStats?.date === date ? state.dailyStats : null
  // Progression counts full 1,000-token units and carries the remainder across midnight.
  const tokens = state.daily.date === date ? state.daily.rawExp * 1_000 : 0
  return { catches: stats?.catches ?? 0, encounters: stats?.encounters ?? 0, tokens,
    coins: earnedToday, coinsCap: COIN_RULES.dailyCap, capReached: earnedToday >= COIN_RULES.dailyCap }
}

function jsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function snapshot(state: GameState, catalog: Species[], sync: SyncStatus, timing = 1, now = Date.now()) {
  state = migrateExp(state)
  // Host accounting and replay keys are private to the reducer and the signed save.
  const { version, starterId, box, party, buddy, items, dex, encounter, counters, eggs, lastResult,
    cooldownUntil, bugBoostUntil, buddySince, recentTools, daily, battle } = state
  const member = (uid: string | null) => uid && box[uid] ? catalog[box[uid].speciesId - 1] : null
  let reward = battle?.reward ?? null
  if (battle && reward && 'expPerMember' in reward) {
    const { expPerMember, ...paid } = reward
    reward = { ...paid, totalExp: paid.totalExp ?? Number(expPerMember) * battle.ally.members.length }
  }
  const buddySpecies = member(buddy)
  const active = activeEvent(now)
  const environment = environmentView(state, now, active)
  const today = localDay(now)
  const wallet = walletView(state, now)
  const invitation = state.anonymous?.ambush
  const raider = invitation && invitation.expiresAt > now && anonymousOpponent(invitation)
  const ambush = invitation && raider ? {
    id: raider.id, agent: raider.name, className: raider.className, ...ambushTerms(raider.tier),
    expiresAt: invitation.expiresAt, remainingMs: invitation.expiresAt - now,
    party: invitation.party.map(p => ({ name: formOf(catalog[p.speciesId - 1], p.form).name, speciesId: p.speciesId, level: p.level,
      hostage: !!p.uid, shiny: !!p.shiny, ...(p.form && { form: p.form }) })),
  } : null
  const { mode, city } = state.settings?.weather ?? { mode: 'game' }
  const shinyMarks = Object.values(state.shinyDex ?? {})
  const boxSpecies: Record<number, Pick<Species, 'name' | 'types' | 'generation'> & { baseTotal: number }> = {}
  const pokemon = Object.fromEntries(Object.values(box).map(p => {
    const ivs = p.ivs ?? legacyIvs(p)
    const row = catalog[p.speciesId - 1]
    const effective = formOf(row, p.form)
    const ability = effective.ability
    if (!party.includes(p.uid) && !boxSpecies[row.id]) {
      boxSpecies[row.id] = { name: row.name, types: row.types, generation: row.generation,
        baseTotal: row.stats.reduce((sum, stat) => sum + stat, 0) }
    }
    const restriction = trainingRestriction(state, p.uid)
    return [p.uid, {
      ...(effective.artId !== row.id && { appearance: { name: effective.name, detailName: row.name + ' (' + p.form + ')',
        artId: effective.artId, types: effective.types, stats: effective.stats, baseTotal: effective.stats.reduce((a,b) => a+b,0) } }),
      multiplayerEligible: !!p.receipt,
      ...(p.pendingBirth && { receiptPending: true }),
      trainingStoneReward: trainingStoneReward(p),
      ...(trainingStones(p.speciesId, p.form).length === 2 && { trainingStoneOptions: trainingStones(p.speciesId, p.form) }),
      ...(restriction && { trainingRestriction: restriction }),
      ...(p.megaStones?.length && { megaStones: [...p.megaStones] }),
      uid: p.uid, speciesId: p.speciesId, level: p.level, exp: p.exp, friendship: p.friendship,
      ...(p.encrypted && { encrypted: { takenAt: p.encrypted.takenAt, days: lockedDays(p.encrypted.takenAt, now),
        name: encryptedName(p.uid, row.name), price: ransomPrice({ ...p, encrypted: p.encrypted }, now), inBattle: hostageInBattle(state, p.uid) } }),
      friendshipTier: friendshipTier(p.friendship),
      nextLevelExp: p.level < MAX_LEVEL ? nextLevelExp(p.level, p.speciesId) : null,
      caughtAt: p.caughtAt, ball: p.ball ?? 'ball', shiny: p.shiny ?? false, ...(p.form && { form: p.form }),
      ...(p.origin && { origin: { trainer: p.origin.trainer, tradedAt: p.origin.tradedAt } }),
      ivs: [...ivs], stats: statsFor(effective, p.level, ivs), ivRating: ivRating(ivs),
      ...(ability && { abilityName: abilityName(ability) }),
    }]
  }))
  const buddyView = buddy && buddySpecies ? {
    tier: pokemon[buddy].friendshipTier,
    reaction: buddyReaction(reactionInput(state, buddySpecies, now, environment), active?.event),
    pickupsToday: state.pickups?.date === today ? state.pickups.count : 0,
  } : null
  const appearance = encounter?.form && regionalForm(catalog[encounter.speciesId - 1], encounter.form)
  const wild = encounter && {
    id: encounter.id, speciesId: encounter.speciesId, expiresAt: encounter.expiresAt,
    level: encounter.level ?? 1, throws: throwCount(state),
    captureRate: encounter.captureRate, hasThrown: encounterHasThrown(encounter, lastResult), shiny: encounter.shiny ?? false,
    ...(encounter.form && { form: encounter.form }),
    ...(encounter.weather && { weather: encounter.weather }), ...(encounter.timeOfDay && { timeOfDay: encounter.timeOfDay }),
  }
  const reference = partyReferenceLevel(state)
  const title = selectedTitle(state) ?? null
  const result = lastResult && {
    kind: lastResult.kind, message: lastResult.message,
    ...(lastResult.shiny !== undefined && { shiny: lastResult.shiny }),
    ...(lastResult.chance !== undefined && {chance: lastResult.chance, timing: lastResult.timing, ball: lastResult.ball}),
  }
  const options: Record<string, number[]> = {}
  const choices: Record<string, { to: number; toForm?: string; name: string }[]> = {}
  const candyByMember: Record<string, NonNullable<ReturnType<typeof candyFor>>> = {}
  for (const uid of Object.keys(box)) {
    options[uid] = battle && ['intro', 'turn'].includes(battle.phase) && battle.ally.members.some(p => p.uid === uid) ? [] : evolutionOptions(state, uid, catalog)
    const member = box[uid]
    const rules = evolutionRules(catalog[member.speciesId - 1], member.form)
    if (options[uid].length && rules.some(r => r.to !== rules[0].to || r.toForm !== rules[0].toForm)) {
      choices[uid] = evolutionChoices(state, uid, catalog).map(({to, toForm}) =>
        ({ to, ...(toForm && { toForm }), name: formOf(catalog[to - 1], toForm).name }))
    }
    const candy = candyFor(state, uid, catalog)
    if (candy) candyByMember[uid] = candy
  }
  return {
    state: {
      version, starterId, party: [...party], buddy, dex: { ...dex }, cooldownUntil, bugBoostUntil, buddySince, recentTools: [...recentTools],
      training: trainingSnapshot(state),
      guides: { seen: [...(state.guides?.seen ?? [])] },
      buddyView, environment, settings: { weather: { mode, ...(city && { city: { name: city.name, lat: city.lat, lon: city.lon } }) },
        autoCatch: { ...(state.settings?.autoCatch ?? defaultAutoCatch) } },
      autoCatchStatus: autoCatchPlan(state, catalog, now).status,
      shinyDex: { seen: shinyMarks.length, caught: shinyMarks.filter(mark => mark === 'caught').length },
      box: pokemon, encounter: wild, lastResult: result, ambush, coordinates: state.anonymous?.coordinates ?? 0,
      items: ballInventory(items),
      counters: { tools: counters.tools, successes: counters.successes, failures: counters.failures },
      gauge: { tokens: state.gauge?.tokens ?? 0, rolls: state.gauge?.rolls ?? 0, perRoll: TOKENS_PER_ROLL },
      eggs: eggs.map(e => ({ id: e.id, speciesId: e.speciesId, tokens: e.tokens, ...(e.form && { form: e.form }) })),
      daily: { date: daily.date, rawExp: daily.rawExp },
      today: journalToday(state, today, wallet.earnedToday),
      achievements: achievementView(state), selectedTitleId: state.achievements?.selected ?? null, title, titleTier: titleTier(title),
      journal: (state.journal ?? []).slice(-10).reverse().map(entry => ({ ...entry, text: journalText(entry, catalog) })),
      research: researchSnapshot(state.research, today),
      weeklyReport: weeklySnapshot(state, catalog, now),
    },
    sync,
    // Orca rejects undefined-valued properties in worker replies; battle rows carry optional fields.
    battle: battle ? jsonValue({
      ...toBattleView(battle, catalog, state), opponent: battle.opponent, active: battle.ally.active,
      ...(battle.opponent.mode === 'hall' && { defenders: battle.foe.members.map(({speciesId,name,level,shiny,form}) =>
        ({speciesId,name,level,shiny,form})) }),
      members: battle.ally.members.map(({ uid, name, hp, maxHp, speciesId, shiny, mega, form, battleForm, level }) => {
        const member = box[uid!]
        const currentLevel = member?.level ?? level
        return { uid, name, level, hp, maxHp, speciesId, shiny, artId: regionalForm(catalog[speciesId - 1], form)?.artId, ...(mega && { mega, megaArtId: megaArtId(speciesId, mega, form) }), ...(battleForm && { battleForm }),
          ...(battle.opponent.mode !== 'hall' && { exp: member?.exp ?? 0,
            nextLevelExp: currentLevel < MAX_LEVEL ? nextLevelExp(currentLevel, member?.speciesId ?? speciesId) : null }) }
      }),
      log: battle.log ?? [battle.lastLine], reward,
      ...(battle.opponent.mode === 'anonymous' && battle.reward && { outcome: anonymousOutcome(state,battle,catalog).map(e=>e.line) }),
    }) : null,
    battleBoard: buddy ? jsonValue({
      hallCandidate: state.hall?.candidate ? {account:state.hall.candidate.account,clears:state.hall.candidate.clears,
        party:state.hall.candidate.party,keyStone:state.hall.candidate.keyStone, eligible:!!state.hall.candidate.proofs?.every(p=>p.receipt || state.box[p.uid]?.caughtAt===p.caughtAt && state.box[p.uid]?.receipt)} : null,
      league: leagueProgress(state), results: state.trainerDay?.date === today ? state.trainerDay.results : {},
      gauge: state.battleGauge ?? 0, clearedThisWeek: state.league?.lastClearWeek === isoWeek(today),
      opponents: state.battle && !(ambush && ['won','lost'].includes(state.battle.phase)) ? [] : listChallenges(state, catalog, now).map(row => ({
        id: row.id, mode: row.mode, title: row.title, className: row.className, name: row.name, theme: row.theme,
        badge: row.badge, difficulty: row.difficulty, greeting: row.lines.greeting,
        levels: row.party.map(p => p.level), level: row.party.length ? Math.max(...row.party.map(p => p.level)) : null,
        ...(row.mode === 'legend' && {silhouette: row.silhouette, defeated: row.defeated}),
        ...(row.id === finalLegendId && {finalBoss: true}),
        ...(row.tier && { tier: row.tier, tierLabel: AMBUSH_TIERS[row.tier].label }),
        levelOffset: row.tier ? AMBUSH_TIERS[row.tier].levelOffset : row.difficulty ? TRAINER_OFFSET[row.difficulty] : 0,
        lossCap: lossCapFor(row),
        prize: row.mode === 'gym' && gymIds.indexOf(row.id) < (state.league?.badges ?? 0) ? 0 : prizeFor(row),
        available: row.available, reason: row.reason,
      })),
    }) : null,
    shop: { ...wallet, prices: SHOP_PRICES, rules: COIN_RULES,
      consumables: (Object.keys(consumableCatalog) as (keyof typeof consumableCatalog)[]).map(id =>
        ({ id, ...consumableCatalog[id], count: state.consumables?.[id] ?? 0,
          ...(id === 'silverCap' && { remainingToday: silverCapsRemaining(state.wallet, today) }) })),
      ...(active?.event.product && { product: active.event.product }) },
    buddySpecies,
    encounterSpecies: encounter ? catalog[encounter.speciesId - 1] : null,
    ...(encounter && appearance && { encounterAppearance: { artId: appearance.artId, types: appearance.types,
      name: formOf(catalog[encounter.speciesId - 1], appearance.name).name } }),
    partySpecies: party.map(member),
    boxSpecies,
    evolutionOptions: options, evolutionChoices: choices,
    candyByMember,
    capture: wild ? byBall(ball => captureChance(wild.captureRate, ball, timing, wild.hasThrown, wild.level, reference)) : null,
    // Each of the 51 ring stops uses the same uncapped base rate as a real throw.
    captureByTiming: wild ? byBall(ball => Array.from({length: 51}, (_, i) =>
      captureChance(wild.captureRate, ball, 1 + i / 100, wild.hasThrown, wild.level, reference))) : null,
  }
}
