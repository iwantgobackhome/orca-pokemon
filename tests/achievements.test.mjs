import assert from 'node:assert/strict'
import { test } from 'node:test'
import { achievements, achievementView, awardAchievements, selectedTitle, titleTier } from '../src/engine/achievements.ts'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { gameSession } from '../src/host/game.ts'
import { playerAction } from '../src/host/requests.ts'
import { createSave } from '../src/save/index.ts'
import { memory } from './save-fixtures.mjs'

const at = new Date(2026, 10, 23, 12).getTime(), catalog = await readCatalog()
const step = (game, event, time = at) => transition(game, event, catalog, time, () => .95)
const start = () => step(createGame(at), { type: 'starter', speciesId: 4 })

test('achievement ids and cosmetic titles are unique and fit public profiles', () => {
  assert.equal(new Set(achievements.map(a => a.id)).size, achievements.length)
  assert.equal(new Set(achievements.map(a => a.title)).size, achievements.length)
  assert.ok(achievements.every(a => a.title.trim() && [...a.title].length <= 24 && a.description && a.name))
})

test('catalog rows and displayed titles share the series tiers, including the single-milestone exceptions', () => {
  const rows = achievementView(start())
  assert.deepEqual(rows.filter(a => a.tier === 'rainbow').map(a => a.id).sort(), [
    'anonymous-10', 'badges-8', 'champion-1', 'days-7', 'dex-1025', 'kanto-151',
    'legends-3', 'shiny-10', 'streak-10', 'successes-500', 'tools-10000', 'weeks-8',
  ])
  assert.deepEqual(rows.filter(a => a.id.startsWith('dex-')).map(a => a.tier), ['bronze','silver','gold','rainbow'])
  assert.equal(titleTier('축제 기록가'), 'gold')
  assert.equal(titleTier('알 수 없는 칭호'), null)
  assert.ok(rows.every(a => titleTier(a.title) === a.tier))
})

test('a signed legacy save retro-unlocks on open, validates, and retains dates and title across restart', async t => {
  const host = memory(), save = createSave(host, validateGame)
  t.after(() => save.dispose())
  const old = start()
  old.counters.tools = 1001
  old.successStreak = 4
  for (let i=1; i<=151; i++) old.dex[i] = 'caught'
  old.dex[152] = 'seen'
  assert.equal(old.achievements, undefined)
  assert.ok(validateGame(old))
  await save.write(old)
  const session = gameSession(save, catalog, () => {}, () => at)
  const retro = await session.open()
  assert.deepEqual(retro.achievements.unlocked, {
    'dex-100': at, 'kanto-151': at, 'tools-100': at, 'tools-1000': at, 'streak-3': at,
  })
  assert.equal(retro.bestSuccessStreak, 4)
  assert.equal(achievementView(retro).find(a => a.id === 'dex-300').current, 151)
  assert.ok(validateGame(retro))
  assert.deepEqual(await save.load(), retro)
  const choose = id => session.action(playerAction({ type: 'title.select', id }))
  assert.equal((await choose('dex-500')).lastResult.kind, 'invalid')
  assert.deepEqual(await save.load(), retro)
  const picked = await choose('kanto-151')
  assert.deepEqual(picked, { ...retro, achievements: { ...retro.achievements, selected: 'kanto-151' } })
  assert.equal(selectedTitle(picked), '관동 박사')
  const panel = state => snapshot(state, catalog, {status:'local'}, 1, at).state
  assert.equal(panel(picked).titleTier, 'rainbow')
  assert.equal(panel(retro).titleTier, null)
  const reopened = gameSession(save, catalog, () => {}, () => at+86400000)
  assert.deepEqual(await reopened.open(), picked)
  assert.deepEqual(await reopened.action({type:'title.select',id:null}), retro)
})

test('normal work unlocks once, and a lost streak and archived weeks never revoke a title', () => {
  let game = start()
  game.counters.tools = 999
  game = step(game, {type:'tool',name:'read'})
  assert.equal(game.achievements.unlocked['tools-1000'], at)
  for (let i=0; i<3; i++) game = step(game, {type:'done',id:'done-'+i,outcome:'success'})
  game = step(game, {type:'done',id:'fail',outcome:'failure'})
  assert.equal(game.successStreak, 0)
  assert.equal(game.bestSuccessStreak, 3)
  const nextWeek = at + 7*86400000
  game = step(game, {type:'tool',name:'read'}, nextWeek)
  assert.equal(game.achievements.unlocked['weeks-2'], nextWeek)
  game = step(game, {type:'title.select',id:'weeks-2'}, nextWeek)
  const rolled = { ...game, weeklyHistory: [] }
  assert.ok(validateGame(rolled))
  assert.equal(awardAchievements(rolled, nextWeek+1), rolled)
  assert.equal(selectedTitle(rolled), '단골 트레이너')
  assert.equal(game.journal.filter(e => e.achievementId === 'tools-1000').length, 1)
})

test('seasonal catches use the recorded catch date and species, and shiny sightings alone do not qualify', () => {
  const game = start(), holiday = new Date(2026, 11, 25, 10).getTime()
  const afterHoliday = holiday + 7*86400000
  game.shinyDex = {4:'seen'}
  game.journal = [{at:holiday, kind:'caught', speciesId:225}]
  assert.equal(awardAchievements(game, afterHoliday).achievements?.unlocked['shiny-1'], undefined)
  assert.equal(awardAchievements(game, afterHoliday).achievements?.unlocked['seasonal-1'], afterHoliday)
  game.journal[0].at = at
  assert.equal(awardAchievements(game, at).achievements?.unlocked['seasonal-1'], undefined)
  const member = game.box[game.buddy]
  Object.assign(member, {speciesId:225, caughtAt:holiday, ball:'greatBall'})
  assert.equal(awardAchievements(game, afterHoliday, 'restore').achievements.unlocked['seasonal-1'], afterHoliday)
  member.origin = {trainer:'봄날',tradedAt:holiday}
  assert.equal(awardAchievements(game, afterHoliday, 'restore').achievements?.unlocked['seasonal-1'], undefined)
})

test('new save fields reject malformed timestamps, unknown unlocks, unearned selection and invalid journal entries', () => {
  const game = start()
  const unlocked = { 'tools-100': at }
  assert.ok(validateGame({ ...game, achievements:{unlocked,selected:null} }))
  for (const achievements of [null, [], {}, {unlocked}, {unlocked,selected:'kanto-151'}, {unlocked,selected:'toString'},
    {unlocked:{bad:at},selected:null}, {unlocked:{'tools-100':-1},selected:null}, {unlocked:{'tools-100':'today'},selected:null}])
    assert.equal(validateGame({ ...game, achievements }), false)
  assert.equal(validateGame({...game,bestSuccessStreak:-1}), false)
  for (const entry of [{at,kind:'achievement'}, {at,kind:'achievement',achievementId:'bad'}, {at,kind:'caught',achievementId:'tools-100'}])
    assert.equal(validateGame({...game,journal:[entry]}), false)
  assert.throws(()=>playerAction({type:'title.select',id:42}))
})
