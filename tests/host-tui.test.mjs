import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

async function playTui(t, steps, {setup = '', beforeAction = '', afterAction = ''} = {}) {
  // Only the CLI boundary is replaced in this child. A real reducer and snapshot
  // answer the requests, and the normal readline entry consumes the test input.
  const engine = pathToFileURL(resolve('src/engine/index.ts')).href
  const host = pathToFileURL(resolve('src/host/catalog.ts')).href
  const preload = `
    import child from 'node:child_process'
    import {syncBuiltinESMExports} from 'node:module'
    import {promisify} from 'node:util'
    import assert from 'node:assert/strict'
    import {createGame,nextLevelExp,transition} from ${JSON.stringify(engine)}
    import {addPokemon,MAX_LEVEL} from ${JSON.stringify(pathToFileURL(resolve('src/engine/progression.ts')).href)}
    import {snapshot,readCatalog,dexPage} from ${JSON.stringify(host)}
    import {gameSession} from ${JSON.stringify(pathToFileURL(resolve('src/host/game.ts')).href)}
    import {pageQuery,playerAction} from ${JSON.stringify(pathToFileURL(resolve('src/host/requests.ts')).href)}
    const rows=await readCatalog(), status={status:'local',lastSyncedAt:null,message:'로컬'}
    let state=createGame(Date.now()), rng=()=>0
    ${setup}
    const session=gameSession({load:async()=>state, write:async next=>{state=next}},rows,()=>{},Date.now,()=>rng())
    child.execFile=function(){}
    child.execFile[promisify.custom]=async (cli,args,opts)=>{
      assert.deepEqual(args.slice(0,3), ['plugin','dev','request'])
      assert.equal(args[5],'--json')
      assert.equal(opts.windowsHide,true)
      const payload=args[6]==='--data' ? JSON.parse(args[7]) : null
      let result
      if(args[4]==='game.get') result=snapshot(await session.get(),rows,status)
      else if(args[4]==='game.action'){
        ${beforeAction}
        result=snapshot(await session.action(playerAction(payload)),rows,status)
        ${afterAction}
        if(payload.type==='starter') await session.action({type:'tool',name:'Read'},true)
      } else if(args[4]==='dex.page') result=dexPage(state,rows,Date.now(),pageQuery(payload))
      else throw Error('unexpected CLI operation')
      return {stdout:JSON.stringify({ok:true,result:{result}})}
    }
    syncBuiltinESMExports()
  `
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), 'tui/main.mjs'],
    {stdio:['pipe','pipe','pipe'], windowsHide:true})
  t.after(() => { if (child.exitCode === null) child.kill() })
  let output = '', cursor = 0, error = ''
  child.stderr.setEncoding('utf8').on('data', s => {error += s})
  child.stdout.setEncoding('utf8').on('data', s => {
    output += s
    const step = steps[0]
    if (!step) return
    const index = output.indexOf(step[0], cursor)
    if (index < 0) return
    steps.shift()
    cursor = index + step[0].length
    child.stdin.write(step[1] + '\n')
  })
  const [code] = await once(child,'exit')
  assert.equal(code,0,error)
  assert.deepEqual(steps,[])
  return output
}

test('party and box print one trade line with a local date and safely shortened trainer name', {timeout:10000}, async t => {
  const trainer = '팀👩‍💻\n봄바람'.repeat(5)
  const output = await playTui(t, [['0 종료','4'], ['엔터 돌아가기',''], ['0 종료','0']], {setup:`
    Object.defineProperty(process.stdout,'columns',{value:44})
    const at=new Date(2026,11,2,0,1).getTime()
    state=transition(state,{type:'starter',speciesId:4},rows,at,()=>0)
    addPokemon(state,7,10,at).origin={trainer:'이슬',tradedAt:at}
    addPokemon(state,25,10,at).origin={trainer:${JSON.stringify(trainer)},tradedAt:at}
    state.party.pop()
  `})
  assert.match(output,/· 파티[^\n]*\n  어버이 이슬 · 교환 2026\.12\.02/)
  assert.match(output,/· 보관함[^\n]*\n  어버이 팀👩‍💻 봄바람팀… · 교환 2026\.12\.02/)
  assert.equal(output.split('어버이').length - 1, 2)
})

test('interactive TUI still opens with an active battle in the host snapshot', {timeout:10000}, async t => {
  await playTui(t, [['0 종료','0']], {setup:`
    const at=Date.now()
    state=transition(state,{type:'starter',speciesId:4},rows,at,()=>0)
    addPokemon(state,7,10,at)
    addPokemon(state,1,10,at)
    state=transition(state,{type:'battle.start',opponentId:'gym-spout',seed:42},rows,at,()=>0)
    assert.equal(state.battle.phase,'intro')
  `})
})

test('the TUI shows the pending raid terms and the active opponent rank', {timeout:10000}, async t => {
  const setup = `
    const at=Date.now()
    state=transition(state,{type:'starter',speciesId:4},rows,at,()=>0)
    addPokemon(state,7,10,at)
    addPokemon(state,1,10,at)
    state.league={badges:2,eliteWins:0,clears:0}
    state=transition(state,{type:'tool',name:'read'},rows,at,()=>0)
  `
  const invite = await playTui(t, [['0 종료','0']], {setup})
  assert.match(invite,/어나니머스 습격 · 말단 요원 .+ · 승리 상금 60P · 만료 시 잔액 10%, 최대 50P/)
  const live = await playTui(t, [['0 종료','0']], {setup:setup+`
    state=transition(state,{type:'battle.start',opponentId:'anonymous/'+state.anonymous.ambush.id,seed:1},rows,at,()=>0)
  `})
  assert.match(live,/배틀 상대 · 말단 요원 /)
})

test('interactive TUI masks unknown dex entries, identifies seen and caught species, and plays a wild encounter', {timeout:10000}, async t => {
  const output = await playTui(t, [
    ['0 종료','3'], ['엔터는 전체','피카츄'],
    ['0 종료','1'], ['7 꼬부기','7'],
    ['0 종료','3'], ['엔터는 전체','#0025'],
    ['0 종료','3'], ['엔터는 전체','774'],
    ['0 종료','3'], ['엔터는 전체','Bulba'],
    ['0 종료','2'], ['엔터 돌아가기','1'], ['] ',''],
    ['0 종료','3'], ['엔터는 전체','이상해'],
    ['0 종료','4'], ['엔터 돌아가기','1'], ['포켓몬 식별자','p-4'],
    ['0 종료','0'],
  ])
  assert.match(output,/검색 결과가 없어요\./)
  assert.match(output,/1 이상해씨 \/ 4 파이리 \/ 7 꼬부기/)
  assert.match(output,/함께 모험을 시작해요! 꼬부기/)
  assert.match(output,/동행 · 알아가는 중 · 꼬부기 “.+”/)
  assert.match(output,/게임 날씨 · (맑음|비|구름 조금|흐림|강풍|눈|안개) · (새벽|낮|해질녘|밤)/)
  assert.match(output,/야생 이상해씨 ✦ 발견!/)
  assert.match(output,/이번 주 · 탐색가 · 작업 성공 0회 · 포획 1마리 · 활동 1일/)
  assert.match(output,/25 \?\?\? · 미발견 · 다음 호출 0% · 조우 가능 시 0% · 몬스터볼 47\.1665% · 슈퍼볼 70\.74975%/)
  assert.match(output,/774 \?\?\? · 미발견/)
  assert.match(output,/형태 1 · 몬스터볼 14% · 슈퍼볼 21% · 하이퍼볼 28% · 퀵볼 첫 투구 42% \/ 재시도 14% · 마스터볼 100%/)
  assert.match(output,/형태 2 · 몬스터볼 81\.5% · 슈퍼볼 95% · 하이퍼볼 95% · 퀵볼 첫 투구 95% \/ 재시도 81\.5% · 마스터볼 100%/)
  assert.doesNotMatch(output,/피카츄|메테노|유성의 모습|코어의 모습/)
  assert.match(output,/1 이상해씨 · 발견 · ✦ 이로치 발견/)
  assert.match(output,/잡았어요! 이상해씨[^\n]* ✦/)
  assert.match(output,/1 이상해씨 · 잡음 · ✦ 이로치 잡음/)
  assert.match(output,/p-4 · 도감 1번 ✦ · 레벨 1/)
  assert.match(output,/이상해씨 ✦ · 포켓머니/)
})

test('the TUI timing bar shows the level-adjusted chance of the submitted throw', {timeout:10000}, async t => {
  const output = await playTui(t, [['0 종료','2'], ['엔터 돌아가기','1'], ['] ',''], ['0 종료','0']], {
    setup: `
      const at=Date.now()
      state=transition(state,{type:'starter',speciesId:7},rows,at,rng)
      state=transition(state,{type:'tool',name:'read'},rows,at,rng)
      state.encounter.level=80
    `,
    afterAction: `
      assert.equal(payload.type,'throw')
      const chance=result.state.lastResult.chance
      assert.ok(chance < .12)
      console.log('적용 '+(100*chance).toLocaleString('ko-KR',{maximumFractionDigits:5})+'%')
    `,
  })
  const displayed = [...output.matchAll(/\[[─│●-]+\] ([\d.]+%)/g)].at(-1)
  assert.ok(displayed)
  assert.equal(displayed[1], output.match(/적용 ([\d.]+%)/)[1])
})

test('interactive TUI shows daily progress and claims the selected earned reward once', {timeout:10000}, async t => {
  const output = await playTui(t, [
    ['0 종료','7'], ['보상을 받을 번호','3'], ['0 종료','7'], ['보상을 받을 번호','3'], ['0 종료','0'],
  ], {
    setup: `
      const at=Date.now()
      state=transition(state,{type:'starter',speciesId:7},rows,at,rng)
      for (const id of ['first','second']) state=transition(state,{type:'done',id,outcome:'success'},rows,at,rng)
    `,
    afterAction: `
      assert.deepEqual(payload, {type:'research.claim', id:state.research.tasks[2].id})
      assert.equal(state.wallet.balance,45)
    `,
  })
  assert.match(output, /오늘의 리서치 · 1\/3 완료/)
  assert.match(output, /작업 2회 성공하기 · 2\/2 · 45P · 받기 가능/)
  assert.match(output, /작업 2회 성공하기 · 2\/2 · 45P · 수령 완료/)
  assert.match(output, /보너스 · 슈퍼볼 1개 \+ 하이퍼볼 1개/)
  assert.match(output, /이미 받은 리서치 보상/)
})

test('interactive TUI reopens a missed encounter, spends Ultra then Quick, and displays retry odds', {timeout:10000}, async t => {
  const output = await playTui(t, [
    ['0 종료','2'], ['엔터 돌아가기','2'], // Empty Great Ball.
    ['0 종료','2'], ['엔터 돌아가기',''], // Close the encounter without throwing.
    ['0 종료','2'], ['엔터 돌아가기','3'], ['] ',''],
    ['0 종료','2'], ['엔터 돌아가기','4'], ['] ',''],
    ['0 종료','0'],
  ], {
    setup: `
      const at=Date.now()
      state=transition(state,{type:'starter',speciesId:4},rows,at,()=>0)
      state=transition(state,{type:'tool',name:'Read'},rows,at,()=>0)
      state.items.ultraBall=1
    `,
    beforeAction: `
      assert.equal(payload.type,'throw')
      assert.equal(payload.ball,state.encounter.hasThrown ? 'quickBall' : 'ultraBall')
      rng=()=>payload.ball==='ultraBall' ? .99 : 0
    `,
  })
  assert.match(output,/선택한 볼이 없어요/)
  assert.equal(output.split('첫 투구 · 퀵볼의 포획 배율은 3배예요.').length - 1, 3)
  assert.match(output,/하이퍼볼 1개 \(37%\) · 퀵볼 1개 \(55\.5%\)/)
  assert.match(output,/하이퍼볼 0개 \(37%\) · 퀵볼 1개 \(18\.5%\) · 마스터볼 0개 \(100%\)\s+재시도/)
  assert.match(output,/잡았어요! 이상해씨/)
  assert.match(output,/몬스터볼 5개 · 슈퍼볼 0개 · 하이퍼볼 0개 · 퀵볼 0개/)
})

test('interactive TUI submits the displayed purchase sequence and confirms Master Ball use', {timeout:10000}, async t => {
  const output = await playTui(t, [
    ['0 종료','6'], ['엔터 돌아가기','1'], // An identical purchase got there first.
    ['0 종료','6'], ['엔터 돌아가기','5'],
    ['0 종료','6'], ['엔터 돌아가기','2'], // Insufficient balance.
    ['0 종료','2'], ['엔터 돌아가기',''], // Opening capture selects nothing.
    ['0 종료','2'], ['엔터 돌아가기','5'], ['엔터 취소',''],
    ['0 종료','2'], ['엔터 돌아가기','5'], ['엔터 취소','1'],
    ['0 종료','0'],
  ], {
    setup: `
      const at=Date.now()
      state=transition(state,{type:'starter',speciesId:4},rows,at,()=>0)
      state=transition(state,{type:'tokens',sessions:[{id:'activity',total:0}]},rows,at,()=>0)
      state.wallet.balance=50020
      state=transition(state,{type:'tool',name:'Read'},rows,at,()=>0)
      state=transition(state,{type:'throw',encounterId:state.encounter.id,ball:'ball',timing:1},rows,at,()=>.99)
      rng=()=>.999999
      let masterRequests=0
    `,
    beforeAction: `
      if(payload.type==='buy' && payload.ball==='ball') {
        assert.deepEqual(payload,{type:'buy',ball:'ball',expectedPurchaseSeq:0})
        await session.action(playerAction(payload))
      } else if (payload.type==='buy') {
        assert.deepEqual(payload,{type:'buy',ball:'masterBall',expectedPurchaseSeq:1})
        assert.equal(++masterRequests,1)
      } else {
        assert.equal(masterRequests,1)
        assert.deepEqual(payload,{type:'throw',encounterId:state.encounter.id,ball:'masterBall',timing:1})
      }
    `,
    afterAction: `
      if (payload.type==='buy' && payload.ball==='masterBall') throw Error('응답 유실')
    `,
  })
  assert.match(output,/포켓머니 50,020P · 오늘 획득 0P \/ 1,500P/)
  assert.match(output,/하루 첫 100P까지 1,000토큰당 1P · 이후 2,500토큰당 1P/)
  assert.match(output,/5 마스터볼 · 50,000P · 보유 0개/)
  assert.match(output,/상점 정보를 확인하고 다시 선택해 주세요/)
  assert.match(output,/구매 응답을 받지 못했어요[\s\S]*?포켓머니 0P[^\n]*마스터볼 1개/)
  assert.match(output,/포켓머니가 35P 부족해요/)
  assert.equal(output.split('마스터볼 1개로 이상해씨 ✦ 포획').length - 1, 2)
  assert.match(output,/잡았어요! 이상해씨/)
  assert.match(output,/포켓머니 0P · 몬스터볼 5개 · 슈퍼볼 0개 · 하이퍼볼 0개 · 퀵볼 1개 · 마스터볼 0개/)
})

test('interactive TUI reports a stale spend, actual EXP and evolution, and lets a boxed member choose its branch', {timeout:10000}, async t => {
  const chooseMember = (choice, uid) => [['0 종료','4'], ['엔터 돌아가기',choice], ['포켓몬 식별자',uid]]
  const output = await playTui(t, [
    ...chooseMember('4','p-1'),
    ...chooseMember('4','p-3'),
    ...chooseMember('3','p-3'), ['진화할 도감 번호 (291, 292)','292'],
    ...chooseMember('4','p-4'),
    ['0 종료','0'],
  ], {
    setup: `
      const now=Date.now()
      state=transition(state,{type:'starter',speciesId:4},rows,now,()=>0)
      Object.assign(state.box[state.buddy], {level:15,exp:nextLevelExp(15,4)-1})
      addPokemon(state,290,19,now)
      Object.assign(state.box[state.party.pop()], {exp:nextLevelExp(19,290)-1,friendship:80})
      addPokemon(state,26,MAX_LEVEL,now)
      state.party.pop()
      state.candies={4:2,290:1,172:1}
    `,
    beforeAction: `
      if(payload.type==='candy' && payload.uid===state.buddy){
        assert.deepEqual(payload,{type:'candy',uid:state.buddy,expectedCount:2})
        await session.action(playerAction(payload)) // Another player spent this snapshot's candy first.
      }
    `,
  })
  assert.match(output,/p-1 · 도감 4번 · 레벨 15 · 동행 · 계열 사탕 2개 · 1개 사용 시 경험치 \+250/)
  assert.match(output,/사탕 수량을 확인하고 다시 선택해 주세요\.[\s\S]*?p-1 · 레벨 16 · 경험치 249\/585 · 남은 계열 사탕 1개/)
  assert.match(output,/최근 소식 · [^\n]*파이리[^\n]*리자드/)
  assert.match(output,/p-3 · 도감 290번 · 레벨 19 · 보관함 · 계열 사탕 1개 · 1개 사용 시 경험치 \+845/)
  assert.match(output,/토중몬[^\n]*845/)
  assert.match(output,/p-3 · 레벨 20 · 경험치 844\/1832 · 남은 계열 사탕 0개/)
  assert.match(output,/p-3 · 도감 290번 · 레벨 20/)
  assert.match(output,/진화했어요! 껍질몬/)
  assert.match(output,/p-3 · 도감 292번 · 레벨 20/)
  assert.match(output,/최고 레벨이라 사탕을 사용할 수 없어요/)
  assert.doesNotMatch(output,/피츄/)
})
