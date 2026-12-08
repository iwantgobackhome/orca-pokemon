import { execFile } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { performance } from 'node:perf_hooks'
import { promisify, stripVTControlCharacters } from 'node:util'
import { fileURLToPath } from 'node:url'
import { TIME_NAMES, WEATHER_NAMES } from '../src/engine/environment.ts'
import { localDay } from '../src/engine/shop.ts'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const cli = process.env.ORCA_CLI_COMMAND || (process.env.ORCA_DEV_REPO_ROOT ? 'orca-dev' :
  process.platform === 'linux' && !process.env.ORCA_TERMINAL_ID ? 'orca-ide' : 'orca')
const io = createInterface({ input: process.stdin, output: process.stdout })
const percent = value => (100 * value).toLocaleString('ko-KR', { maximumFractionDigits: 5 }) + '%'
const money = value => value.toLocaleString('ko-KR') + 'P'
const shinyMark = shiny => shiny ? ' ✦' : ''
const resultMessage = result => result && result.message + shinyMark(result.shiny)
const ask = async text => (await io.question(text + ' ')).trim()
const balls = [
  ['ball', '몬스터볼'], ['greatBall', '슈퍼볼'], ['ultraBall', '하이퍼볼'], ['quickBall', '퀵볼'], ['masterBall', '마스터볼'],
]
let lastSnapshotMessage, lastActionMessage

function inventoryText(items, chances) {
  return balls.map(([ball, name]) => name + ' ' + items[ball] + '개' +
    (chances ? ' (' + percent(chances[ball]) + ')' : '')).join(' · ')
}

function dexCaptureText(row) {
  return '몬스터볼 ' + percent(row.ballChance) + ' · 슈퍼볼 ' + percent(row.greatBallChance) +
    ' · 하이퍼볼 ' + percent(row.ultraBallChance) + ' · 퀵볼 첫 투구 ' + percent(row.quickBallChance) +
    ' / 재시도 ' + percent(row.quickBallRetryChance) + ' · 마스터볼 ' + percent(row.masterBallChance)
}

async function request(name, data) {
  const args = ['plugin', 'dev', 'request', root, name, '--json']
  if (data !== undefined) args.push('--data', JSON.stringify(data))
  try {
    const { stdout } = await run(cli, args, { windowsHide: true, maxBuffer: 2 * 1024 * 1024, timeout: 35000 })
    const reply = JSON.parse(stdout)
    if (!reply.ok || !Object.hasOwn(reply.result, 'result')) throw new Error()
    return reply.result.result
  } catch {
    throw new Error('워커에 연결하지 못했어요. Orca에서 이 폴더를 개발 플러그인으로 열고 승인했는지 확인해 주세요.')
  }
}

async function act(event) {
  const {state, candyByMember} = await request('game.action', event)
  lastActionMessage = resultMessage(state.lastResult)
  console.log(lastActionMessage || '진행을 확인했어요.')
  if (event.type === 'candy') {
    const member = state.box[event.uid], candy = candyByMember[event.uid]
    if (member && candy) {
      const progress = member.nextLevelExp === null ? '최고 레벨' : '경험치 ' + member.exp + '/' + member.nextLevelExp
      console.log(member.uid + ' · 레벨 ' + member.level + ' · ' + progress + ' · 남은 계열 사탕 ' + candy.count + '개')
    }
  }
}

async function capture(game) {
  const {state, encounterSpecies} = game
  const wild = state.encounter
  if (!wild) { console.log('아직 야생 포켓몬이 없어요.'); return }
  const name = encounterSpecies.name + shinyMark(wild.shiny)
  console.log('야생 ' + name + (wild.form ? ' · ' + wild.form : ''))
  console.log(inventoryText(state.items, game.capture))
  console.log(wild.hasThrown ? '재시도 · 퀵볼은 몬스터볼과 같은 확률이에요.' : '첫 투구 · 퀵볼의 포획 배율은 3배예요.')
  const choice = await ask(balls.map(([, name], i) => (i + 1) + ' ' + name).join(' / ') + ' / 엔터 돌아가기')
  const selection = balls.find((_, i) => String(i + 1) === choice)
  if (!selection) return
  const [ball] = selection
  if (state.items[ball] === 0) { console.log('선택한 볼이 없어요.'); return }
  if (ball === 'masterBall') {
    const confirm = await ask('마스터볼 1개로 ' + name + ' 포획 · 1 던지기 / 엔터 취소')
    if (confirm === '1') await act({ type: 'throw', encounterId: wild.id, ball, timing: 1 })
    return
  }
  console.log('막대가 가운데에 닿을 때 엔터를 누르세요.')
  const start = performance.now()
  const phase = () => (1 - Math.cos((performance.now() - start) * Math.PI / 900)) / 2
  let timing = 1
  const render = () => {
    const p = phase(), position = Math.round(p * 20), bar = Array.from('----------│----------')
    bar[position] = '●'
    const stop = Math.round((0.5 - Math.abs(p - 0.5)) * 100)
    timing = 1 + stop / 100
    process.stdout.write('\r[' + bar.join('') + '] ' + percent(game.captureByTiming[ball][stop]).padEnd(11))
  }
  render()
  const timer = setInterval(render, 50)
  try { await io.question('') }
  finally { clearInterval(timer); console.log() }
  await act({ type: 'throw', encounterId: wild.id, ball, timing })
}

async function shop(game) {
  const { balance, earnedToday, purchaseSeq, prices, rules } = game.shop
  console.log('포켓머니 ' + money(balance) + ' · 오늘 획득 ' + money(earnedToday) + ' / ' + money(rules.dailyCap))
  console.log('하루 첫 ' + money(rules.firstCoins) + '까지 ' + rules.firstTokensPerCoin.toLocaleString('ko-KR') +
    '토큰당 1P · 이후 ' + rules.laterTokensPerCoin.toLocaleString('ko-KR') + '토큰당 1P')
  balls.forEach(([ball, name], i) => console.log((i + 1) + ' ' + name + ' · ' + money(prices[ball]) +
    ' · 보유 ' + game.state.items[ball] + '개'))
  const choice = await ask('1개 구매할 볼 번호 / 엔터 돌아가기')
  const selection = balls.find((_, i) => String(i + 1) === choice)
  if (!selection) return
  const [ball] = selection
  if (balance < prices[ball]) { console.log('포켓머니가 ' + money(prices[ball] - balance) + ' 부족해요.'); return }
  try {
    await act({ type: 'buy', ball, expectedPurchaseSeq: purchaseSeq })
  } catch {
    // The next game.get shows the durable inventory even if only the reply was lost.
    console.log('구매 응답을 받지 못했어요. 잔액과 보유 수량을 다시 확인할게요.')
  }
}

function rewardText(reward) {
  if (reward.coins) return money(reward.coins)
  return balls.filter(([ball]) => reward.balls?.[ball])
    .map(([ball, name]) => name + ' ' + reward.balls[ball] + '개').join(' + ')
}

async function research(board) {
  if (!board.tasks.length) { console.log('첫 포켓몬을 고르면 오늘의 리서치가 열려요.'); return }
  board.tasks.forEach((task, i) => console.log((i + 1) + ' ' + task.title + ' · ' + task.progress + '/' + task.target +
    ' · ' + rewardText(task.reward) + (task.claimed ? ' · 수령 완료' : task.done ? ' · 받기 가능' : '')))
  console.log('4 보너스 · ' + rewardText(board.bonus.reward) +
    (board.bonus.claimed ? ' · 수령 완료' : board.bonus.available ? ' · 받기 가능' : ' · 리서치 보상 3개 수령 후'))
  const choice = await ask('보상을 받을 번호 / 엔터 돌아가기')
  const id = choice === '4' ? 'bonus' : board.tasks.find((_, i) => String(i + 1) === choice)?.id
  if (id) await act({type: 'research.claim', id})
}

async function dex() {
  const query = await ask('도감 번호 또는 발견한 포켓몬 이름 (엔터는 전체)')
  for (let offset = 0; ; offset += 10) {
    const {rows, total} = await request('dex.page', {query, offset, limit: 10})
    for (const item of rows) {
      const status = { seen: '발견', caught: '잡음' }[item.seen] ?? '미발견'
      const name = item.seen ? item.name : '???'
      const shinyStatus = item.shiny ? ' · ✦ 이로치 ' + (item.shiny === 'caught' ? '잡음' : '발견') : ''
      console.log(item.id + ' ' + name + ' · ' + status + shinyStatus + ' · 다음 호출 ' + percent(item.encounterChance) +
        ' · 조우 가능 시 ' + percent(item.eligibleEncounterChance) + ' · ' + dexCaptureText(item))
      for (const f of item.appearances ?? []) console.log('  '+(f.name ?? '???')+' · '+({seen:'발견',caught:'잡음'}[f.status] ?? '미발견')+(f.hint ? ' · '+f.hint : ''))
      item.forms?.forEach((form, index) => {
        const label = item.seen ? form.name : '형태 ' + (index + 1)
        console.log('  ' + label + ' · ' + dexCaptureText(form))
      })
    }
    if (!rows.length) console.log('검색 결과가 없어요.')
    if (offset + rows.length >= total || await ask('다음 페이지는 1 / 돌아가기는 엔터') !== '1') break
  }
}

const graphemes = new Intl.Segmenter('ko', {granularity:'grapheme'})
function tradeOriginLine({ trainer, tradedAt }) {
  const name = stripVTControlCharacters(trainer).replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, ' ')
  const parts = Array.from(graphemes.segment(name), part => part.segment)
  // Reserve 28 columns for labels, spacing and the date; allow two cells per grapheme.
  const limit = Math.max(1, Math.min(24, Math.floor(((process.stdout.columns ?? 80) - 28) / 2)))
  const visible = parts.length > limit ? parts.slice(0, limit - 1).join('') + '…' : name
  return '  어버이 ' + visible + ' · 교환 ' + localDay(tradedAt).replaceAll('-', '.')
}

async function party(game) {
  const {state} = game
  if (!state.party.length) { console.log('첫 포켓몬을 선택해 주세요.'); return }
  for (const pokemon of Object.values(state.box)) {
    const candy = game.candyByMember[pokemon.uid]
    const preview = candy ? ' · 계열 사탕 ' + candy.count + '개' +
      (candy.expGain ? ' · 1개 사용 시 경험치 +' + candy.expGain : ' · 최고 레벨') : ''
    console.log(pokemon.uid + ' · 도감 ' + pokemon.speciesId + '번' + shinyMark(pokemon.shiny) + (pokemon.appearance ? ' · '+pokemon.appearance.name : '') + ' · 레벨 ' + pokemon.level +
      (state.buddy === pokemon.uid ? ' · 동행' : state.party.includes(pokemon.uid) ? ' · 파티' : ' · 보관함') + preview)
    if (pokemon.origin) console.log(tradeOriginLine(pokemon.origin))
  }
  const choice = await ask('1 동행 선택 / 2 파티 편성 / 3 진화 선택 / 4 사탕 1개 사용 / 엔터 돌아가기')
  if (choice === '2') {
    const list = await ask('파티에 넣을 포켓몬의 식별자를 순서대로 띄어 써 주세요.')
    if (list) await act({ type: 'party', uids: list.split(/\s+/) })
  } else if (['1','3','4'].includes(choice)) {
    const uid = await ask('포켓몬 식별자')
    if (!Object.hasOwn(state.box, uid)) return
    if (choice === '1') return act({type: 'buddy', uid})
    if (choice === '4') {
      const candy = game.candyByMember[uid]
      if (!candy || !candy.count) { console.log('사용할 계열 사탕이 없어요.'); return }
      if (!candy.expGain) { console.log('최고 레벨이라 사탕을 사용할 수 없어요.'); return }
      return act({type: 'candy', uid, expectedCount: candy.count})
    }
    const choices = game.evolutionChoices?.[uid]
    if (choices?.some(r=>r.toForm)) {
      choices.forEach((r,i)=>console.log((i+1)+' · '+r.name))
      const target=choices[Number(await ask('진화할 모습의 선택 번호'))-1]
      if (target) await act({type:'evolve', uid, to:target.to, ...(target.toForm && {toForm:target.toForm})})
      return
    }
    const options = game.evolutionOptions[uid]
    if (!options?.length) { console.log('지금 선택할 수 있는 진화가 없어요.'); return }
    const to = Number(await ask('진화할 도감 번호 (' + options.join(', ') + ')'))
    if (options.includes(to)) await act({type: 'evolve', uid, to})
  }
}

try {
  console.log('오르카 포켓몬')
  for (;;) {
    const game = await request('game.get')
    const message = resultMessage(game.state.lastResult)
    if (message && message !== lastSnapshotMessage && message !== lastActionMessage) console.log('최근 소식 · ' + message)
    lastSnapshotMessage = message
    lastActionMessage = undefined
    console.log('\n' + (game.buddySpecies?.name ?? '첫 포켓몬 선택 전') + shinyMark(game.state.box[game.state.buddy]?.shiny) +
      ' · 포켓머니 ' + money(game.shop.balance) + ' · ' + inventoryText(game.state.items))
    const buddyView = game.state.buddyView
    if (buddyView) console.log('동행 · ' + buddyView.tier.name + (buddyView.reaction ? ' · ' + buddyView.reaction.text : ''))
    const env = game.state.environment
    console.log((env.weatherSource === 'real' ? '실제 날씨' : '게임 날씨') + ' · ' + WEATHER_NAMES[env.weather] + ' · ' + TIME_NAMES[env.timeOfDay])
    if (game.encounterSpecies) console.log('야생 ' + game.encounterSpecies.name + shinyMark(game.state.encounter.shiny) + ' 발견!')
    const raid = game.state.ambush
    if (raid) console.log('어나니머스 습격 · ' + raid.tierLabel + ' ' + raid.agent + ' · 승리 상금 ' + money(raid.prize) +
      ' · 만료 시 잔액 10%, 최대 ' + money(raid.tollCap))
    if (game.battle?.mode === 'anonymous') console.log('배틀 상대 · ' + game.battle.tierLabel + ' ' + game.battle.opponentName)
    const report = game.state.weeklyReport?.current
    if (report) console.log('이번 주 · ' + (report.topTool?.title ?? '주간 리포트') + ' · 작업 성공 ' + report.totals.successes +
      '회 · 포획 ' + report.totals.catches + '마리 · 활동 ' + report.totals.activeDays + '일')
    const board = game.state.research
    if (board?.tasks.length) console.log('오늘의 리서치 · ' + board.tasks.filter(t => t.done).length + '/' + board.tasks.length +
      ' 완료' + (board.bonus.available ? ' · 보너스 받기 가능' : ''))
    const choice = await ask('1 첫 포켓몬 / 2 포획 / 3 도감 / 4 파티 / 5 새로고침 / 6 상점 / 7 리서치 / 0 종료')
    if (choice === '0') break
    if (choice === '1' && !game.state.starterId) {
      const speciesId = Number(await ask('1 이상해씨 / 4 파이리 / 7 꼬부기'))
      if ([1,4,7].includes(speciesId)) await act({type: 'starter', speciesId})
    } else if (choice === '2') await capture(game)
    else if (choice === '3') await dex()
    else if (choice === '4') await party(game)
    else if (choice === '6') await shop(game)
    else if (choice === '7' && board) await research(board)
  }
} catch (error) {
  if (error?.code !== 'ERR_USE_AFTER_CLOSE') {
    console.error(error?.message ?? '터미널 화면을 열 수 없어요.')
    process.exitCode = 1
  }
} finally { io.close() }
