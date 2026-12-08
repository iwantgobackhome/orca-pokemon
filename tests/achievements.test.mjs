import assert from 'node:assert/strict'
import { test } from 'node:test'
import { achievements, achievementView, awardAchievements, selectedTitle, titleTier } from '../src/engine/achievements.ts'
import { createGame, transition, validateGame } from '../src/engine/index.ts'
import { readCatalog, snapshot } from '../src/host/catalog.ts'
import { deskSnapshot } from '../src/host/desk.ts'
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
    'legends-3', 'minimax-1', 'shiny-10', 'streak-10', 'successes-500', 'tools-10000', 'weeks-8',
  ])
  assert.deepEqual(rows.filter(a => a.id.startsWith('dex-')).map(a => a.tier), ['bronze','silver','gold','rainbow'])
  assert.equal(titleTier('축제 기록가'), 'gold')
  assert.equal(titleTier('알 수 없는 칭호'), null)
  assert.ok(rows.every(a => titleTier(a.title) === a.tier))
})

const claim = id => playerAction({type:'achievement.claim', id})
const claimAll = playerAction({type:'achievement.claimAll'})
const dexIds = ['dex-100','dex-300','dex-500','dex-1025']
function oldAwards(...ids) {
  return { ...start(), achievements: { selected: ids[0], unlocked: Object.fromEntries(ids.map(id => [id, at])) } }
}

test('every achievement shows its tier reward while locked and grants exactly those items once', () => {
  const rewards = {
    bronze: [{item:'rareCandy', name:'이상한사탕', count:1}],
    silver: [{item:'rareCandy', name:'이상한사탕', count:3}],
    gold: [{item:'silverCap', name:'은뚜껑', count:1}],
    rainbow: [{item:'silverCap', name:'은뚜껑', count:2}, {item:'masterBall', name:'마스터볼', count:1}],
  }
  for (const row of achievementView(start())) {
    assert.deepEqual(row.reward, rewards[row.tier])
    assert.equal(row.claimedAt, null)
    assert.equal(row.unlockedAt, null)
  }
  for (const id of dexIds) {
    const old = oldAwards(id)
    old.consumables = {rareCandy:3, silverCap:1}
    old.items.masterBall = 2
    const row = achievementView(old).find(a => a.id === id)
    const next = step(old, claim(id))
    const expected = { ...old.consumables, masterBall:old.items.masterBall }
    for (const {item, name, count} of rewards[row.tier]) {
      expected[item] += count
      assert.ok(next.lastResult.message.includes(name+' '+count+'개'))
    }
    assert.equal(next.lastResult.kind, 'achievement.claim')
    assert.deepEqual({...next.consumables, masterBall:next.items.masterBall}, expected)
    assert.deepEqual(next.achievements, {...old.achievements, claimed:{[id]:at}})
    assert.equal(achievementView(next).find(a => a.id === id).claimedAt, at)
    assert.equal(next.journal.at(-1).kind, 'achievement.claim')
    assert.ok(validateGame(next))
    for (const replay of [claim(id), claim('tools-100'), claimAll]) {
      const rejected = step(next, replay)
      assert.equal(rejected.lastResult.kind, 'invalid')
      assert.deepEqual({...rejected,lastResult:next.lastResult}, next)
    }
  }
})

test('claim-all pays only remaining rewards atomically, including a previously purchased daily silver cap', () => {
  const old = oldAwards(...dexIds)
  old.wallet = {balance:20000, purchaseSeq:0, date:old.daily.date, dayTokens:0}
  const first = step(old, claim('dex-500'))
  const bought = step(first, {type:'buy',product:'silverCap',expectedPurchaseSeq:0})
  assert.equal(bought.lastResult.kind, 'buy')
  assert.equal(bought.consumables.silverCap, 2)
  for (const item of ['rareCandy','silverCap','masterBall']) {
    const full = structuredClone(bought)
    const inventory = item === 'masterBall' ? full.items : full.consumables
    inventory[item] = Number.MAX_SAFE_INTEGER
    const refused = step(full, claimAll)
    assert.equal(refused.lastResult.kind, 'invalid')
    assert.deepEqual({...refused,lastResult:full.lastResult}, full)
  }
  const paid = step(bought, claimAll, at+10)
  assert.deepEqual(paid.consumables, {rareCandy:4, silverCap:4})
  assert.equal(paid.items.masterBall, (bought.items.masterBall ?? 0)+1)
  assert.deepEqual(paid.wallet, bought.wallet)
  assert.deepEqual(paid.achievements.claimed, {'dex-500':at, 'dex-100':at+10, 'dex-300':at+10, 'dex-1025':at+10})
  assert.deepEqual(paid.journal.at(-1), {kind:'achievement.claim', at:at+10, claimCount:3})
  const desk = deskSnapshot(paid, catalog, [], at+10)
  assert.equal(desk.today.news[0], '업적 3개의 보상을 받았어요')
  assert.equal(desk.balls.masterBall, paid.items.masterBall)
  assert.match(paid.lastResult.message, /이상한사탕 4개 · 은뚜껑 2개 · 마스터볼 1개/)
  assert.ok(validateGame(paid))
  const limited = step(paid, {type:'buy',product:'silverCap',expectedPurchaseSeq:1})
  assert.equal(limited.lastResult.kind, 'invalid')
  assert.deepEqual(limited.wallet, bought.wallet)
  paid.counters.tools = 100
  assert.deepEqual(awardAchievements(paid, at+11).achievements.claimed, paid.achievements.claimed)
})

test('a signed save with unlocked titles loads without an inventory change and concurrent claims survive restart once', async t => {
  const save = createSave(memory(), validateGame)
  t.after(() => save.dispose())
  const old = oldAwards('dex-1025')
  await save.write(old)
  const session = () => gameSession(save, catalog, () => {}, () => at+1)
  const live = session()
  assert.deepEqual(await live.open(), old)
  const [single, replay] = await Promise.all([live.action(claim('dex-1025')), live.action(claimAll)])
  assert.equal(single.lastResult.kind, 'achievement.claim')
  assert.equal(replay.lastResult.kind, 'invalid')
  const reload = await session().open()
  assert.equal(reload.consumables.silverCap, 2)
  assert.equal(reload.items.masterBall, (old.items.masterBall ?? 0)+1)
  assert.equal(reload.achievements.claimed['dex-1025'], at+1)
  assert.equal((await session().action(claim('dex-1025'))).lastResult.kind, 'invalid')
})

test('claims validate known unlocked ids, timestamps, receipt counts and request fields', () => {
  const old = oldAwards('dex-100')
  for (const claimed of [null, [], {'dex-300':at}, {bad:at}, {'dex-100':at-1}, {'dex-100':'now'},
    {'dex-100':NaN}, {'dex-100':8_640_000_000_000_001}]) {
    assert.equal(validateGame({...old, achievements:{...old.achievements,claimed}}), false)
  }
  for (const entry of [{kind:'achievement.claim'}, {kind:'achievement.claim', claimCount:0},
    {kind:'achievement.claim', claimCount:achievements.length+1}, {kind:'weekly', claimCount:1}]) {
    assert.equal(validateGame({...old,journal:[{at,...entry}]}), false)
  }
  for (const event of [{type:'achievement.claim'}, {type:'achievement.claim',id:'unknown'},
    {type:'achievement.claim',id:'dex-100',count:99}, {type:'achievement.claimAll',id:'dex-100'}]) {
    assert.throws(() => playerAction(event))
  }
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
