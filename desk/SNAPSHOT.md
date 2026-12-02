# 포케데스크의 `desk.snapshot`

장치가 인자 없이 요청하면 워커가 현재 게임 기록과 에이전트 상태를 JSON 객체로 돌려준다. 날짜와 요일은 게임을 실행하는 PC의 현지 시각을 따른다. 절대 시각의 단위는 Unix 밀리초이며, 남은 시간의 단위도 밀리초다.

## 어나니머스 습격

초대에는 등급 `tier`(low/mid/high), 칭호 `tierLabel`(말단 요원/요원/간부), 승리 상금 `prize`(60/150/300P), 만료 손실 상한 `tollCap`(50/100/150P)이 들어간다. 수락 후에는 `battle.tier`, `battle.tierLabel`, `battle.prize`로 등급과 승리 상금을 전달한다. 등급이 없는 이전 게임 저장에는 high를 적용하며, 이미 승리한 배틀은 저장된 정산 금액을 보낸다.

펌웨어 0.11.0부터 습격 카드에 칭호·승리 상금·만료 손실 상한을 표시한다. 승리 자막에는 상금과 탈취한 좌표가 함께 나온다. 이전 v3 호스트가 칭호나 상한을 생략하면 각각 “요원”과 150P를 쓰고, 승리 상금이 없거나 0P이면 자막에 “탈취한 좌표”만 표시한다.

어나니머스 습격 중에는 최상위 `ambush`에 `id`, 요원 이름 `agent`, `expiresAt`, `leftMs`, 트레이너 아트 식별 정보 `trainer`가 들어간다. 초대가 끝나면 `null`이다. `coordinates`는 남은 좌표 횟수(0~5)다. 내 `lead`와 `party`의 암호화된 포켓몬에는 `encrypted: true`, `uid`와 깨진 이름을 보낸다. 브리지는 UID에서 도트 왜곡 시드를 만들고 레벨과 친밀도를 가린다. 복호화 키를 산 뒤 10초 동안 `keyReceipt`에 결과 식별자와 안내 문구가 들어간다. 같은 결과는 장치에서 한 번만 표시한다. 배틀 모드 `anonymous`에서 원래 내 포켓몬인 상대는 `hostage: true`로 표시하고 교체 이벤트의 `incoming`에도 같은 표시를 보낸다. 망설임·동전·암호화·복호화·좌표 획득 문구는 차례대로 배틀 자막에 담긴다.

## 오늘의 기록

| `today`의 필드 | 형식 | 화면에서의 의미 |
| --- | --- | --- |
| `date`, `weekday` | 문자열 | 현지 날짜 `YYYY-MM-DD`와 요일 한 글자(`일`, `월`, `화`, `수`, `목`, `금`, `토`). |
| `catches` | 정수 | 오늘 잡은 야생 포켓몬 수. |
| `tokens` | 정수 | 첫 동행을 고른 뒤 오늘 관측한 토큰 사용량의 근삿값. 1,000토큰 단위로 집계하며, 1,500P 달성 후에도 증가한다. 현지 자정부터 새 날짜로 표시한다. 전날 채우지 못한 1,000토큰 미만의 나머지는 다음 집계로 이월된다. |
| `earnedToday`, `coins` | 정수(P) | 오늘 토큰으로 적립한 금액. 기존 필드 `coins`도 같은 값이다. |
| `dailyCap`, `capReached` | 정수(P), 불리언 | 토큰 적립 한도(1,500P)와 달성 여부. `true`이면 “오늘 적립 완료 1,500/1,500P”로 표시할 수 있다. |
| `dayTokens`, `maxDayTokens` | 정수 | 오늘 지갑 적립에 반영한 토큰 수와 집계 상한(3,600,000). 오늘 토큰 사용량을 표시할 때는 `tokens`를 쓴다. |
| `balance` | 정수(P) | 현재 지갑 잔액. 리서치 보상과 상점 구매도 반영한다. |
| `cooldownUntil` | 정수 | 재등장 대기가 끝나는 절대 시각. 첫 조우 전에는 0이며 이미 지난 시각일 수도 있다. |
| `nextEncounter` | 객체 또는 `null` | 패널의 **다음 조우** 표시. `kind: "cooldown"`이면 `remainingMs`가 남은 시간이다. 대기가 끝나고 게이지에 토큰이 있으면 `kind: "tokens"`와 함께 `current`(현재 토큰), `target`(조우 기회당 100,000토큰)을 준다. 첫 동행 선택 전, 야생 포켓몬을 만나는 중, 표시할 진행도가 없을 때는 `null`이다. |
| `news` | 문자열 배열 | 패널의 **최근 소식**과 같은 한국어 문장. 최신순으로 최대 3개이며 전날 소식도 포함한다. 기록이 없으면 `[]`이다. |
| `researchBonus` | 객체 또는 `null` | 오늘의 모두 달성 보너스. `reward`는 아래의 보상 형식이고, `available`은 지금 받을 수 있는지, `claimed`는 이미 받았는지를 뜻한다. 오늘의 과제가 준비되면 표시한다. 그전에는 `null`이다. |

새 도감 등록 수는 게임이 주간 누계로 저장한다. 일별 기록에는 야생 포획 수를 제공한다.

## 동행, 필드, 리서치

| 최상위 필드 | 형식과 내용 |
| --- | --- |
| `lead` | 동행 포켓몬 객체. `uid`는 파티 순서와 진화에 관계없이 같은 개체를 식별한다. 첫 동행 선택 전에는 `null`이다. |
| `party` | 파티 순서대로 최대 6마리. 각 원소는 `lead`와 같은 형식이다. 파티가 비면 `[]`이다. |
| `line` | 패널에 나오는 동행의 한국어 대사. 표시할 대사가 없으면 빈 문자열이다. |
| `agents` | 상태를 관측한 에이전트 창 배열. `id`는 창을 구별하는 익명 식별자(16진수 24자리)이며 배열은 이 값의 오름차순이다. `kind`는 `claude`, `codex`, `gemini`, `opencode`, `omp`, `antigravity`, `aider`, `cursor`, `copilot` 중 하나이며 알 수 없으면 `null`이다. `state`는 `working`, `waiting-input`, `idle`, `done`, `failed` 중 하나다. Orca의 `blocked`와 `waiting`은 모두 `waiting-input`으로 표시한다. `changedAt`은 해당 상태가 시작된 절대 시각이다. 작업실에서 눌러 열 수 있는 입력 대기·실패 상태의 터미널에는 `focusable: true`가 붙는다. |
| `wild` | 현재 만난 야생 포켓몬. `id`는 조우 식별자, `speciesId`는 전국도감 번호, `name`은 한국어 종 이름, `shiny`는 이로치 여부다. `level`은 야생 레벨(이전 조우는 1), `throws`는 이번 조우의 누적 투구 수다. `expiresAt`은 조우 만료 시각, `leftMs`는 조회 시점의 남은 시간이다. 유효한 조우가 없으면 `null`이다. |
| `battle` | 선택 필드. 진행 중이거나 막 끝난 `BattleView`를 넣고 평소에는 생략하거나 `null`을 준다. 새 턴과 결과에서 `seq`가 증가한다. 장비가 결과를 받을 수 있도록 적어도 한 번의 조회에 `won`, `lost` 또는 `draw`를 포함한다. |
| `season` | 선택 필드. `seasonState(now)`의 반환값이며 예시는 `{"season":"winter","eventId":"christmas"}`다. 이벤트가 없는 계절에는 `eventId`가 `null`이다. 필드를 생략하거나 `null`을 주면 장식을 치운다. |
| `lastThrow` | 저장에 성공한 최근 투구의 세션 내 재생 정보 또는 `null`. `id`는 재생 식별자, `encounterId`는 조우 ID, `ball`은 볼 종류, `timing`은 배율, `source`는 `auto`·`panel`·`desk`, `result`는 `caught`·`missed`·`fled`다. 새 조우나 복원 시 비운다. |
| `balls` | 종류별 보유 개수. `ball`(몬스터볼), `greatBall`(슈퍼볼), `ultraBall`(하이퍼볼), `quickBall`(퀵볼), `masterBall`(마스터볼) 다섯 정수 필드를 모두 제공한다. |
| `weather` | 현재 필드 날씨. `clear`(맑음), `rain`(비), `partlyCloudy`(구름 조금), `cloudy`(흐림), `windy`(강풍), `snow`(눈), `fog`(안개). |
| `timeOfDay` | 현재 시간대. `dawn`(새벽), `day`(낮), `dusk`(해질녘), `night`(밤). |
| `research` | 오늘의 과제 3개. 아직 오늘의 과제가 없으면 `[]`이다. `title`은 한국어 과제명, `progress`와 `target`은 현재 횟수와 목표 횟수, `claimed`는 보상 수령 여부다. `reward`는 해당 과제의 보상이다. |

**파티원**은 `speciesId`(전국도감 번호), `name`(한국어 종 이름), `level`(1~100), `affection`(친밀도 0~255), `shiny`(이로치 여부)로 표시한다.

**보상** 객체의 `coins`는 지급할 포켓머니다. `balls`는 지급할 볼 종류와 수량으로 이뤄진 객체이며, 종류 이름은 최상위 `balls`와 같다. 보상에 해당하는 항목만 들어간다.

PC 호스트는 엔진 뷰에 트레이너와 최근 턴을 붙인다. 브리지가 양쪽 `speciesId`와 `shiny`로 장비용 그림 키를 만든다. [USB 전송 형식](PROTOCOL.md#battle-and-seasonal-overlays)

```ts
type Fighter = {
  speciesId: number, name: string, level: number, hp: number, maxHp: number,
  types: string[], shiny?: boolean, hostage?: boolean, typePool?: string[], activeType?: string,
  bestAttack?: { moveType: string, effectiveness: number }
}
type BattleView = {
  id: string, mode: 'trainer' | 'gym' | 'elite' | 'champion' | 'legend' | 'anonymous' | 'friend',
  title: string, opponentName: string, opponentClass?: string,
  tier?: 'low' | 'mid' | 'high', tierLabel?: string, prize?: number, // 어나니머스 등급과 승리 상금(P)
  ally: Fighter, foe: Fighter, allyRemaining: number, foeRemaining: number,
  gauge: number, lastLine: string, phase: 'intro' | 'turn' | 'won' | 'lost' | 'draw',
  selection?: 'turn' | 'replace', deadline?: number, // 친구 배틀의 선택 단계와 서버 마감(Unix ms)
  auto: boolean, seq: number, guardsLeft: number, foeGuardsLeft: number, moveHints: Record<string, number>,
  trainer?: { id: string, variant?: number, pose: 'idle' | 'lose',
              challengeLine: string, resultLine: string } | null,
  outcome?: string[], // 어나니머스전 정산 자막
  turn?: { seq: number, events: DeskEvent[] }
}
type DeskEvent = {
  kind: string, line: string, side?: 'ally' | 'foe',
  moveType?: string, damage?: number, effectiveness?: number, critical?: boolean,
  incoming?: Pick<Fighter, 'speciesId' | 'name' | 'level' | 'hp' | 'maxHp' | 'shiny'>
}
```

`trainer.id`는 직업, 리그 또는 전설의 트레이너 아트 ID다. 오늘의 트레이너는 이름으로 정한 `variant`(0–2)를 함께 보낸다. 친구 배틀(`friend`)에서는 상대가 고른 `look.job`과 `look.variant`를 그대로 쓴다. 도전 문구는 “직업명 이름이/가 승부를 걸어왔다!”이며 첫 인사와 승패 대사는 친구의 프로필에서 가져온다. 리그 상대와 전설의 트레이너가 졌을 때의 포즈는 `lose`다. 아트가 없는 상대나 이전 스냅샷은 볼 등장 연출을 쓴다.

친구 배틀에서 `selection`이 `turn`이면 행동 선택(30초), `replace`이면 교체 선택(15초)이다. 두 단계 모두 서버가 보낸 `deadline`을 그대로 담는다. 브리지는 전송 시점의 PC 시각으로 남은 초를 구한다. 장비는 10초 이하에서 막대를 경고색으로 바꾼다. `timeout` 이벤트는 발생 순서대로 일반 배틀 자막에 표시하며, 무승부의 `phase`는 `draw`다.

`turn`에는 마지막 턴의 이벤트가 발생 순서대로 들어간다. 싱글 배틀은 서명된 저장에 성공한 턴을, 친구 배틀은 서버가 판정한 내 시점의 턴을 쓴다. 호스트 메모리에서 현재 배틀의 `id`와 `seq`가 일치할 때만 붙인다. `damage`는 실제 감소한 HP다. `kind`가 `switch`이면 `incoming`에 등장 시점의 HP와 이로치 여부가 들어간다. 아르세우스의 현재 타입은 `activeType`이며, 타입이 바뀔 때마다 해당 공격 직전에 `shift` 자막이 온다. 장비는 `shift`와 경험치·상금 자막을 `kind`와 `line`으로 재생한다. 배틀을 복원하거나 턴 사이의 상태를 건너뛰면 현재 HP와 출전 포켓몬을 즉시 표시한다.

USB 연결의 첫 조회는 `{"latest":true}`로 현재 상태를 요청한다. 이후에는 빈 요청으로 조회하며, 플레이어가 두 조회 사이에 닫은 승패 화면도 받을 수 있다.

경험치 획득과 레벨업이 함께 일어나면 `exp` 자막 두 줄을 차례대로 재생한다. `coinsLost`는 떨어뜨린 코인 수가 담긴 엔진 문장을 표시한다. `guardsLeft`와 `foeGuardsLeft`는 PC의 남은 방어 횟수이며, 장비의 보호막은 실제로 전달받은 `guard` 이벤트마다 한 번 나타난다.

## 응답 예시

토큰 사용량이 약 532만에 이르고 오늘의 1,500P를 모두 적립한 상태다. 다음 조우 기회까지의 게이지에는 23,000토큰이 쌓였다.

```json
{
  "today": {
    "date": "2026-11-28",
    "weekday": "토",
    "catches": 3,
    "tokens": 5323000,
    "coins": 1500,
    "earnedToday": 1500,
    "dailyCap": 1500,
    "capReached": true,
    "dayTokens": 3600000,
    "maxDayTokens": 3600000,
    "balance": 1680,
    "cooldownUntil": 1795834720000,
    "nextEncounter": { "kind": "tokens", "current": 23000, "target": 100000 },
    "researchBonus": { "reward": { "balls": { "greatBall": 1, "ultraBall": 1 } }, "claimed": false, "available": false },
    "news": ["리서치 과제를 달성했어요", "✦ 이상해씨를 잡았어요", "✦ 이상해씨가 나타났어요"]
  },
  "lead": { "uid": "p-1", "speciesId": 7, "name": "꼬부기", "level": 12, "affection": 30, "shiny": false },
  "party": [{ "uid": "p-1", "speciesId": 7, "name": "꼬부기", "level": 12, "affection": 30, "shiny": false }],
  "agents": [{ "id": "0123456789abcdef01234567", "kind": "codex", "state": "working", "changedAt": 1795834200000 }],
  "line": "꼬부기 “주말 바람이 살랑 들어오네요.”",
  "wild": null,
  "lastThrow": null,
  "battle": null,
  "season": { "season": "autumn", "eventId": null },
  "balls": { "ball": 4, "greatBall": 2, "ultraBall": 0, "quickBall": 1, "masterBall": 0 },
  "weather": "clear",
  "timeOfDay": "day",
  "research": [
    { "title": "야생 포켓몬 3마리 만나기", "progress": 3, "target": 3, "claimed": true, "reward": { "coins": 30 } },
    { "title": "작업 2회 성공하기", "progress": 1, "target": 2, "claimed": false, "reward": { "coins": 45 } },
    { "title": "첫 투구에 퀵볼로 포켓몬 잡기", "progress": 1, "target": 1, "claimed": false, "reward": { "coins": 90 } }
  ]
}
```

야생 포켓몬을 만나는 동안의 `wild` 예시다. 이때 `today.nextEncounter`는 `null`이다.

```json
{ "id": "wild-8", "speciesId": 1, "name": "이상해씨", "level": 8, "throws": 0, "shiny": true, "expiresAt": 1795835280000, "leftMs": 480000 }
```

포획 후 재등장 대기가 1분 남았을 때의 `today.nextEncounter`는 다음과 같다.

```json
{ "kind": "cooldown", "remainingMs": 60000 }
```
