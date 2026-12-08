# 이세계 수련과 메가진화 설계

이 문서는 이세계 수련 콘텐츠와 메가진화의 기준 설계다. 구현 작업자는 여기 적힌 규칙과 계약(타입, 파일 소유)을 따른다. 규칙을 바꿔야 하면 코디네이터에게 먼저 묻는다.

## 1. 개요

- 포켓몬을 이세계로 **수련** 보낸다. 수련 중인 개체는 파티, 버디, 배틀, 교환, 사탕, 진화에 쓸 수 없다.
- 이세계는 도트 세상이고, 포켓몬은 절차 생성 던전을 **자동으로** 탐험한다.
- 진행은 **코딩 활동**으로 움직인다. 코딩을 안 하면 캠프에서 쉰다.
- 패널에서 탐험을 실시간으로 **관전**한다. 맵이 스크롤되고 포켓몬이 한 칸씩 움직인다. 직접 조작은 없다.
- 아무 맵이나 **최심부(마지막 층)에 도달**하면 그 개체에 **메가스톤이 귀속**된다. 트레이너는 첫 메가스톤을 얻을 때 **키스톤**을 한 번 해금한다.
- 개체별 모험 기록은 **발자취**로 다시 본다. 타임랩스, 하이라이트, 요약 서사로 구성된다.
- UI 어디에도 "영웅"이라는 말을 쓰지 않는다. 코드 식별자에도 `hero`를 쓰지 않는다.

### 세계관: 코드 속 세계
- 이세계는 따로 존재하는 세계가 아니다. **지금 트레이너가 작업하는 컴퓨터와 코드 속**이다. 코딩할 때 생기는 에너지가 이 세계를 움직인다.
- 맵은 자연 지형(숲, 해안, 동굴, 설원, 화산)을 유지하되 겉모습은 컴퓨터를 암시한다. 타일에 은은한 회로 무늬, 계단 대신 포털, 층 이동 때 짧은 글리치 효과.
- 층 이름은 디렉터리 경로다. 예: `~/forest/src/lib`. 깊이 내려갈수록 경로가 길어지고, 최심부는 가장 깊은 폴더다.
- 야생 포켓몬은 픽셀이 조립되듯 나타난다. 작업 실패로 생기는 위기는 "버그 발생"으로 표현한다. 메가스톤은 최심부에서 데이터 결정 형태로 얻는다.
- 디지몬 같은 기존 작품의 고유 요소(디지바이스, 디지털 게이트, 그 세계의 지명·연출)는 쓰지 않는다.

## 2. 확정 규칙

| 항목 | 규칙 |
|---|---|
| 메가 대상 | XY·ORAS와 레전즈 Z-A·메가차원의 폭주를 포함한 87종 97폼 |
| 메가스톤 | 개체 귀속(가방 아이템 아님). 교환하면 개체와 함께 넘어감 |
| 획득 조건 | 아무 맵이나 최심부 도달. 그 개체의 진화 계통에 메가 폼이 있을 때만 스톤 지급 |
| 진화 전 개체 | 스톤은 바로 귀속되고, 메가진화는 메가 폼이 있는 종으로 진화한 뒤에만 가능 |
| 스톤이 두 개인 계통 | 리자몽·라이츄·뮤츠는 X/Y, 앱솔·한카리아스·루카리오는 일반/Z 중 하나를 고른다. 다음 최심부에서 나머지 스톤을 얻고 배틀에서 모습을 선택한다 |
| 개체의 폼 | 영원의꽃 플라엣테만 수련 스톤을 받고 플라제스로 진화하지 않는다. 냐오닉스·마기아나·싸리용은 개체 폼을 따른다. 폼 기록이 없으면 수컷·일반색·젖힌모습을 쓴다 |
| 메가스톤이 없는 계통 | 최심부 보상은 경험치·코인·발자취 기록만 |
| 키스톤 | 트레이너 단위. 첫 메가스톤을 얻을 때 1회 해금 |
| 배틀 메가진화 | 키스톤과 귀속 스톤이 있는 개체만. 배틀당 파티 전체에서 1회. 배틀이 끝나면 원래 폼 |
| 실패 | 쓰러지면 자동 귀환. 이번 수련의 층 진행만 초기화, 경험치는 유지. 실패도 발자취에 남김 |
| 수련 기간 | 정해진 기간 없음. 최심부 도달이나 실패까지 계속 |
| 중도 귀환 | 언제든 가능. 이번 수련은 끝나고 경험치는 유지 |
| 수련 슬롯 | 동시에 2마리 |
| 목적지 | 트레이너는 포켓몬을 고른다. 엔진이 출발할 때 목적지를 정하고 출발한 뒤 공개한다. 첫 파견은 숲 또는 해안이다. |
| 보낼 수 없는 개체 | 현재 버디, 진행 중 배틀 참가 개체, 암호화(encrypted) 개체 |
| 재도전 보정 | 같은 개체가 같은 맵에서 실패할 때마다 성공률 +15%p 상당의 보정 |
| 위험도 표시 | 퍼센트 숫자 대신 **여유 / 적정 / 위험** 3단계 |
| 메가 표시 | 공식 메가진화 심볼 아이콘 + 툴팁 "메가진화 가능" |

## 3. 진행: 코딩 신호를 턴으로

| 신호 (이미 있는 GameEvent) | 던전 영향 |
|---|---|
| `tool` | 턴 예산 +N. 이동·탐색·전투에 쓰인다 |
| `tokens` | 증가분으로 집중 게이지를 채운다. 직전 집계 이후 도구 호출이 없으면 누적 2만 토큰마다 도구 1회분의 턴 예산도 얻는다 |
| `done` 성공 | 보너스: 보물, 계단 위치 공개 중 하나 |
| `done` 실패·취소 | 위기: 함정이나 강적 (약한 벌) |
| 15분 이상 활동 없음 (`WORK_GAP`) | 캠프 휴식. 진행 정지 |

- 보통 코딩량은 하루 150만 토큰에 도구 75회, 많은 코딩량은 300만 토큰에 150회로 잡았다. 두 프로필 모두 도구 1회당 2만 토큰이므로 조우 1회분인 10만 토큰으로 수련에서는 도구 5회분의 턴을 얻는다. 2만 미만의 잔여량은 수련 중인 포켓몬별로 보관하며, 재도전 보정도 도구와 동일하게 적용한다.
- 토큰이 조금이라도 늘면 마지막 활동 시각을 갱신한다. 첫 집계는 기준값을 잡고 같은 값이 다시 오면 휴식 시각을 연장하지 않는다.
- 시뮬레이션은 **결정적**이다. 도구와 토큰 모두 같은 턴 예산을 사용하며, 발자취는 소비한 턴 수와 해당 턴에 기록한 집중·작업 결과로 재생한다.
- 저장하는 것은 시드, 턴 수, 입력 기록(성공·실패 같은 주입 이벤트의 턴 번호)뿐이다. 프레임은 다시 계산한다.
- 계산은 워커(`src/worker.ts` → engine)가 하고, 패널은 받은 프레임을 일정한 속도로 재생한다. 코딩이 몰릴 때 쌓인 턴은 패널이 천천히 풀어서 보여 준다.

## 4. 맵

던전 생성기는 하나. 맵은 데이터로 정의한다(`src/engine/isekai/maps.ts`).

개체의 마지막 발자취가 쓰러짐이면 날짜가 바뀌어도 같은 맵으로 돌아가 재도전 보정을 이어 간다. 중도 귀환한 개체를 직전 출발과 같은 현지 날짜에 다시 보내면 직전 목적지를 유지한다. 첫 파견이나 재도전을 귀환으로 취소해도 당일에는 목적지가 바뀌지 않는다.

그 밖의 파견은 개체 ID와 현지 날짜로 시드를 만든다. 진행 중인 수련과 보관함 전체의 발자취가 모두 비어 있으면 초급 두 맵에서, 이후에는 다섯 맵에서 추첨한다. 맵의 기본 가중치는 1이고 개체와 맵이 공유하는 타입마다 1을 더한다. 예를 들어 물·비행 포켓몬은 스트림 해안 가중치가 3이고 나머지 맵은 각각 1이다. 다음 현지 날짜의 파견에서는 새 추첨 결과가 나올 수 있다.

| id | 이름(가칭) | 모습 | 난이도 | 층 | 테마 타입 | 기믹 |
|---|---|---|---|---|---|---|
| `forest` | 의존성 숲 | 덩굴처럼 얽힌 패키지 트리 | 초급 | 6 | 풀·벌레·노말 | 덤불이 시야를 가림 |
| `coast` | 스트림 해안 | 파도 대신 데이터가 밀려듦 | 초급 | 6 | 물·비행 | 물웅덩이 우회 |
| `cavern` | 레거시 동굴 | 오래된 코드가 화석처럼 박힌 벽 | 중급 | 10 | 바위·땅·강철 | 낙석 |
| `snowfield` | 캐시 설원 | 얼어붙은 데이터 (콜드 스토리지) | 중급 | 10 | 얼음·고스트 | 미끄러짐 |
| `volcano` | 오버클럭 화산 | 과열된 회로, 용암처럼 흐르는 전류 | 고급 | 15 | 불꽃·드래곤 | 용암 타일 |

층 경로 예시: `~/forest`, `~/forest/node_modules`, `~/forest/node_modules/lib/...`. 경로 조각은 맵마다 정해 둔 단어 목록에서 시드로 고른다.

- 출현 포켓몬은 도감의 타입으로 자동 구성한다. 최심부에는 보스가 있다.
- 타일, 캐릭터, 연출은 우리만의 것으로 만든다. 특정 기존 게임의 맵·UI·연출을 베끼지 않는다.

## 5. 밸런스 목표

어떤 개체든 가장 어려운 맵에서도 **최대 2주** 안에 스톤을 얻는다.

| 난이도 | 1회 성공률 | 1회 수련 기간 (보통 코딩량) |
|---|---|---|
| 초급 | 75~85% | 1~2일 |
| 중급 | 50~60% | 2~4일 |
| 고급 | 30~40% | 4~6일 |

- 첫 메가스톤은 초급 맵에서 2~3일 안에 얻는다.
- 2주 목표는 가벼움 프로필의 하루 도구 45회를 기준으로 한다. 이 프로필에서 도구 호출 없이 하루 60만 토큰을 쓰면 30회분의 턴 예산을 얻는다.
- 수치는 화면 없이 돌리는 시뮬레이션(`scripts/isekai-balance.mjs`)으로 검증한다. 하루 코딩량은 가벼움·보통·많음 3가지 프로필로 돌린다.

## 6. 화면

- **수련 화면**: 보낼 개체 고르기(맵별 위험도 표시), 수련 슬롯 2개, 귀환 버튼.
- **관전 화면**: 타일맵 캔버스, 카메라가 포켓몬을 따라감, 처음 들어간 방은 안개가 걷힘, 적·아이템·포털 표시, 상단에 현재 층 경로, 하단 진행 로그. 회로 무늬 타일, 층 이동 글리치, 픽셀 조립 등장 연출. 포켓몬 이동 애니메이션은 `pets/<id>.codex-pet/spritesheet.webp`를 재사용한다.
- **발자취**: 개체 상세의 "발자취 보기". 타임랩스 → 하이라이트 → 요약 서사 → 통계 카드.
- **메가 표시**: 목록·상세에서 이름 옆에 공식 메가진화 심볼 아이콘. 수련 중 개체에는 발자국 아이콘.
- **안내 팝업**: 처음 수련 화면에 들어오면 4장짜리 안내(이미지 포함). 이후 `?` 버튼으로 다시 보기. 첫 메가스톤, 첫 실패, 두 스톤 중 첫 선택 때 한 번씩 뜨는 팝업.

## 7. 공통 계약 (Phase 0에서 추가, 이후 변경은 코디네이터 승인)

`src/engine/types.ts`

```ts
export type MegaStone = 'mega' | 'x' | 'y' | 'z'
// Pokemon
megaStones?: MegaStone[]          // 귀속된 스톤. 없으면 메가 불가
pendingMegaClears?: 1 | 2         // 두 스톤 계통의 미수령 횟수. 선택 시 삭제하며 그전까지 개체 교환 보류
footprints?: Footprint[]          // 발자취. 최근 10회만 보관
// GameState
keyStone?: { unlockedAt: number }
isekai?: IsekaiState
```

`src/engine/isekai/contract.ts`: 엔진, 패널, 테스트가 공유하는 타입. 로직 없음.

```ts
export type IsekaiMapId = 'forest' | 'coast' | 'cavern' | 'snowfield' | 'volcano'
export type Risk = 'easy' | 'fair' | 'risky'            // 여유 / 적정 / 위험
export type IsekaiInput = { turn: number; kind: 'success' | 'failure' } | { turn: number; kind: 'focus'; amount?: number }
export type IsekaiLaunch = { speciesId: number; level: number; ivs: StatSpread; attempt: number }
export type IsekaiRun = {
  launch?: IsekaiLaunch           // 재생에 쓰는 출발 당시 능력치와 재도전 횟수
  uid: string; mapId: IsekaiMapId; seed: number; startedAt: number
  attempt: number                 // 같은 맵 재도전 횟수 (보정용)
  turns: number                   // 지금까지 소비한 턴
  budget: number                  // 아직 쓰지 않은 턴 예산
  tokenRemainder?: number         // 도구 신호가 없던 구간에서 다음 도구 1회분으로 이월할 토큰
  focus: number                   // 집중 게이지 0~100
  inputs: IsekaiInput[]
  resting: boolean
}
export type IsekaiState = {
  runs: IsekaiRun[]               // 최대 2
  attempts: Record<string, number> // `${uid}:${mapId}` → 실패 횟수
  guideSeen?: string[]            // 본 안내 팝업 id
  pendingChoice?: { uid: string; options: MegaStone[] }  // X/Y 또는 일반/Z 선택 대기
}
export type Moment = { turn: number; floor: number; kind: 'enter' | 'battle' | 'treasure' | 'crisis' | 'boss' | 'clear' | 'faint' | 'recall'; speciesId?: number; text: string }
export type Footprint = {
  launch?: IsekaiLaunch
  mapId: IsekaiMapId; seed: number; startedAt: number; endedAt: number
  outcome: 'clear' | 'faint' | 'recall'; floor: number; turns: number
  inputs: IsekaiInput[]; moments: Moment[]   // moments ≤ 30
  stone?: MegaStone
}
// 관전 화면용. 엔진이 만들고 패널이 그린다.
export type Tile = 0 | 1 | 2 | 3 | 4     // 0 벽, 1 바닥, 2 기믹 타일, 3 계단, 4 물
export type FloorView = { mapId: IsekaiMapId; floor: number; w: number; h: number; tiles: Tile[] }
export type Frame = {
  turn: number; floor: number; pos: [number, number]; facing: 'up' | 'down' | 'left' | 'right'
  hp: number; maxHp: number; focus: number
  enemies: { id: string; speciesId: number; pos: [number, number]; hp: number; maxHp: number }[]
  items: { pos: [number, number]; kind: 'treasure' | 'stairs' }[]
  revealed: number[]               // 밝혀진 타일 인덱스(안개)
  moment?: Moment
}
```

출발 때 `launch`를 한 번 기록하고 발자취에도 복사한다. 수련 중에 얻은 경험치나 이후 진화가 과거 전투를 바꾸지 않는다. 초기 계약으로 저장된 기록에 `launch`가 없으면 이상해씨 레벨 10, 개체값 각 15, 재도전 0회로 재생한다. 집중 입력의 `amount`는 실제 충전량(0 초과, 100 이하)이며 생략하면 100이다.

두 스톤 중 고르는 보상은 개체별로 미수령 횟수를 저장한다. 두 슬롯이 함께 완료되거나 발자취가 최근 10회에서 밀려나도 선택권을 유지한다. `isekai.pendingChoice`는 지금 선택할 개체와 스톤 목록이다.

수련 이벤트는 `isekai.send { uid }`, `isekai.recall { uid }`, `isekai.choose { uid, stone }`, `isekai.guideSeen { id }`이다. 이전 클라이언트가 전송한 `mapId`는 무시하고 그 밖의 추가 필드는 거부한다. 순수 함수 `nextDestination(state, uid, now): IsekaiMapId`가 배정하며, 패널은 출발이 성공한 뒤 `run.mapId`를 읽는다.

## 8. 단계와 파일 소유

| 단계 | 작업 | 소유 파일 |
|---|---|---|
| 0 | 계약 + 수련 잠금 | `src/engine/types.ts`, `src/engine/isekai/contract.ts`, `src/engine/validate.ts`, 세이브 검증, 잠금 처리(party/buddy/battle.start/trade/candy/evolve) |
| 1A | 수련 엔진 + 밸런스 | `src/engine/isekai/*`(contract.ts 제외), `src/engine/index.ts`의 isekai 이벤트 연결, `scripts/isekai-balance.mjs`, 테스트 |
| 1B | 배틀 메가진화 | `data/megas.json`, `src/engine/battle/*`, `panel/battle.js`, `panel/battle.css`, 메가 스프라이트, 교환 스냅숏의 `megaStones` |
| 1C | 관전 렌더러 | `panel/isekai-view.js`, `panel/isekai-view.css`, 미리보기 픽스처. `panel.js`에는 연결하지 않음 |
| 2 | 패널 통합 | `panel/panel.js`, `panel/panel.css`: 수련 화면, 관전 연결, 발자취, 안내 팝업, 메가 아이콘 |

1A, 1B, 1C는 병렬로 진행한다. 2는 1A와 1C가 병합된 뒤 시작한다. 데스크(`desk/`)와 TUI(`tui/`)는 이번 범위 밖이다.
