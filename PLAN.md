# Orca 포켓몬 — 코딩하며 채우는 개인 도감

## 이번 구현에서 확정한 사항

아래의 Orca Critters 초안 중 콘텐츠, 포획 공식, 저장 방식에는 이 절의 결정이 우선한다.

- 도감은 개인용 로컬 자료의 1~1025번 포켓몬으로 구성한다. 한글 도감과 종별 속성을 도감번호로 연결하고 기본 이미지는 로컬에서 표시한다. 메테노는 유성·코어 형태의 포획 수치를 따로 처리한다.
- 야생 조우는 시도할 수 있는 도구 호출당 4%다. 쿨다운은 3분이며 한 번에 한 마리가 10분 동안 머문다. 최근 도구 사용에 따라 타입의 가중치를 조절하고 누적 500회부터 특별한 포켓몬 무리에 전체 조우의 1%를 배정한다.
- 한 번 던졌을 때 성공률은 `min(0.95, (0.05 + 0.003 × 종별 포획 수치) × 볼 배율 × 타이밍 배율)`이다. 몬스터볼은 1배, 슈퍼볼은 1.5배, 타이밍은 1~1.5배다. 실패한 뒤에는 30% 확률로 도망간다.
- 포획 화면에는 보유량과 볼별 확률을 함께 표시한다. 도감에서 1,025종의 등장 조건과 확률표를 검색할 수 있고, 화면과 추첨은 같은 엔진 함수를 사용한다. 시작·동행·포획·계정 복원은 한국어 화면에서 진행한다.
- 미발견 도감 항목은 번호, 실루엣, `???`와 확률을 표시한다. 한 번 야생에서 만나면 이름과 원래 그림이 공개되며 잡은 종에는 포획 표시를 붙인다. 첫 파트너 선택 화면에서는 세 후보를 알아볼 수 있다.
- 도감에 잡음으로 등록된 종을 야생에서 다시 포획하면 새 개체와 해당 진화 계열의 사탕 1개를 얻는다. 같은 계열의 파티원 또는 보관함 개체에게 사탕을 쓰면 현재 레벨의 총 필요 경험치 절반(올림)을 준다. 계열 사탕 도입 이전 포획에 대한 보상은 소급하지 않는다.
- 진화 경로가 하나인 종은 성장으로 레벨·친밀도 조건을 채우면 자동으로 진화한다. 종 자체에 진화 갈래가 여럿이면 조건을 충족한 목적지를 플레이어가 직접 선택한다.
- 화면은 밝은 회색 또는 어두운 차콜 바탕에 빨강을 강조색으로 사용한다. 몬스터볼은 빨간 윗부분, 검은 중앙 띠, 흰 아랫부분으로 알아볼 수 있게 그린다. 타입별 색은 해당 타입 표시에 쓴다.
- 진행 상태는 로컬에서 무결성을 확인한 뒤 사용한다. PC 간 이전은 본인의 Google 계정과 Drive 앱 전용 폴더로 처리한다. 로그인 전이나 오프라인에서도 로컬 진행을 보존한다. 클라우드와 로컬의 진행이 갈라진 경우 자동 덮어쓰기를 피하고 사용자에게 복구 선택지를 표시한다.
- 개인용 무결성 검사는 세이브 파일 직접 수정을 탐지하는 수준이다. 사용자가 플러그인 자체를 수정하거나 자신의 Google 앱 권한을 이용해 저장 요청을 바꾸는 행위까지 방지하려면 독립적인 검증 서비스가 필요하다.

## 초기 기획 원문

> Orca에서 에이전트와 일하는 행동(토큰 사용, 작업 완료, 도구 호출, 워크트리 생성)이
> 오리지널 몬스터의 **조우 · 포획 · 성장 · 진화**로 이어지는 Orca 플러그인.
> 기준 버전: Orca 1.4.274 (`engines.orca >=1.4.259`, `history:read`/`agent.listSessions` 때문)

---

## 0. 원칙

- **오리지널 콘텐츠만** — 몬스터 이름·디자인·도감 설명은 모두 새로 만든다. 기존 게임의 캐릭터·이미지·데이터는 쓰지 않는다.
- **엔진과 데이터 분리** — 엔진은 `data/creatures.json` + `sprites/`만 읽는다. 종 추가/수정은 데이터만 고친다.
- **엔진은 순수 함수** — `engine/`은 Orca API를 모르는 순수 TS. 입력(이벤트) → 새 상태. Node 단위 테스트로 검증.
- **비배포 / 개인용** — 카탈로그 공개 안 함. 로컬 폴더로 설치(`publisher` = `local`).

## 1. 미정 사항 (임시 기본값으로 진행, 언제든 변경)

| # | 질문 | 임시 기본값 |
|---|---|---|
| D1 | 토큰을 셀 에이전트 | **전부** (Claude, Codex 등 `listSessions`에 잡히는 모든 에이전트). 설정에서 끌 수 있게 |
| D2 | 작업 실패 시 | **페널티 없음**. 실패 직후 글리치 타입 조우 확률 상승만 |
| D3 | 배틀 | **P4 선택 기능**. MVP는 포획 + 육성만 |
| D4 | 몬스터 분위기 | **귀여운 코딩 테마** (버그 벌레, 커밋 고양이, 터미널 도마뱀 같은 느낌) |

---

## 2. 게임 루프

```
 토큰 사용 ──────────▶ EXP ──▶ 레벨업 ──▶ 진화
 작업 완료(성공) ────▶ 몬스터볼 · 친밀도
 도구 호출 ──────────▶ 야생 조우 (도구 종류 → 타입)
 워크트리 생성 ──────▶ 알 ──(토큰 누적)──▶ 부화
 에이전트 상태 ──────▶ 동행 펫 애니메이션 (Orca 내장 펫이 자동 처리)
```

### 2.1 데이터 출처 (Orca 플러그인 API)

| 게임 입력 | API | 권한 |
|---|---|---|
| 세션별 누적 토큰 | `agent.listSessions` → `sessions[].totalTokens` (worker가 60초마다 조회) | `history:read` |
| 작업 완료 / 결과 | 이벤트 `agent.status.changed` → `state: "done"`, `mainAgent.outcome` | `agent:read` |
| 도구 호출 | 훅 `agent.tool.after` (관찰 전용, Orca가 기다리지 않음) | (훅 선언) |
| 워크트리 생성 | 이벤트 `workspace.created` | `workspace:read` |
| 알림 | `notifications.show` | `notifications:show` |
| 저장 | `storage.get/set` | `storage:own` |
| 상태바 | `statusBar.update` + `contributes.statusBarItems` | 없음 |

### 2.2 경험치 (토큰 → EXP)

- **기본 비율:** 1,000 토큰 = 1 EXP
- **집계 방법:** `sessionId`별로 마지막에 본 `totalTokens`를 저장해 두고, 새로 조회한 값과의 차이만 계산
  - 처음 설치했을 때는 그때까지의 값을 기준선으로만 저장한다 (과거 사용량을 소급하지 않음). 대신 시작 보너스로 알 1개를 준다
  - 숫자가 줄어든 세션(초기화된 경우)은 기준선만 다시 잡는다
- **하루 효율 감소** (로컬 날짜 기준, 대형 세션으로 단숨에 만렙이 되는 것 방지):
  - 하루 0~300 EXP: 100%
  - 300~600 EXP: 50%
  - 600 EXP 초과: 20%
- **분배:** 동행 몬스터가 100%, 나머지 파티원(최대 5마리)은 각 30%
- **레벨 곡선:** 다음 레벨까지 필요한 EXP = `floor(10 * L^1.6)`, 최대 레벨 50
  - 대략 Lv.10은 하루, Lv.30은 몇 주 정도 걸리도록 튜닝한다 (P1에서 실제 토큰 양을 보고 조정)

### 2.3 작업 완료 보상

| 결과 | 보상 |
|---|---|
| `success` | 몬스터볼 +1, 동행 몬스터 친밀도 +2, 보너스 5 EXP |
| `success`가 5회 쌓일 때마다 | 슈퍼볼 +1 |
| `failure` | 보상 없음. 10분 동안 글리치 타입 조우 확률 ×3 (D2) |
| `cancellation` / `interruption` | 아무 일 없음 |

- 같은 `paneKey` + `stateStartedAt` 조합은 한 번만 보상한다 (`done` 이벤트가 중복으로 와도 보상이 두 번 나가지 않게)

### 2.4 야생 조우

- 도구 호출 1회마다 4% 확률로 조우 시도 (글리치 확률 증가 효과가 붙으면 그 타입만 가중치를 올림)
- 쿨다운 3분. 대기 중인 조우는 최대 1개이고, 10분 안에 상호작용하지 않으면 도망간다
- **나올 타입은 최근 도구 호출 20개의 분포로 정한다:**

| 도구 | 타입 |
|---|---|
| Bash | 🔥 터미널 |
| Edit / Write / NotebookEdit | 🔨 크래프트 |
| Read / Grep / Glob | 🔍 탐색 |
| WebSearch / WebFetch | 🌐 하늘 |
| Task / Agent (서브에이전트) | 👻 영혼 |
| 실패 직후 효과 | 🐛 글리치 |

- **희귀도 가중치:** 일반 70, 고급 22, 희귀 7, 전설 1
  - 전설은 해금 조건이 있다 (예: 해당 타입 도구를 500회 사용)
- 조우하면 상태바 강조 + 데스크톱 알림. 실제 포획은 플로팅 TUI나 패널에서 한다

### 2.5 포획

- **확률:** `p = 희귀도 기본값 × 볼 배율 × 타이밍 보너스`
  - 희귀도 기본값: 일반 0.6 / 고급 0.4 / 희귀 0.2 / 전설 0.05
  - 볼 배율: 몬스터볼 1.0 / 슈퍼볼 1.5
  - 타이밍 보너스 1.0~1.5: 줄어드는 링을 맞추는 미니게임 결과
- 포획에 실패하면 30% 확률로 도망간다
- 시작할 때 몬스터볼 5개를 준다

### 2.6 진화

- `creatures.json`의 `evolvesTo` 조건으로 판정 (조건 여러 개는 모두 만족해야 함)
  - `level` — 레벨 도달
  - `friendship` — 친밀도 도달
  - `toolCount` — 특정 타입 도구 누적 사용 횟수
  - `successCount` — 동행하는 동안 성공한 작업 수
  - `timeOfDay` — 예: 0시~5시 사이에 레벨업
- 진화할 수 있게 되면 알림을 보내고, **플레이어가 확인 버튼을 눌러야 진화한다** (진화를 미룰 수 있음)
- 진화하면 `.codex-pet`을 새로 만들고 "Orca 설정에서 펫을 다시 가져오세요" 안내를 띄운다 (3.2 참고)

### 2.7 알

- `workspace.created` 이벤트마다 알 1개 (보유 최대 3개)
- 부화 조건: 알을 가진 뒤 누적 토큰 20만
- 종 결정: 알을 얻은 시점의 최근 도구 타입 분포로 정한다. 알에서는 고급 이상이 나올 확률을 높인다

### 2.8 친밀도 / 기분 (가볍게)

- 친밀도 0~255. 성공한 작업, 동행 시간에 따라 오른다. 진화 조건과 도감 대사에 쓴다
- 다마고치식 배고픔 같은 **방치 페널티는 넣지 않는다** (일하는 도구가 스트레스를 주면 안 되므로)

---

## 3. 화면 구성

| 화면 | 구현 | 역할 |
|---|---|---|
| **동행 펫 (플로팅)** | Orca 내장 펫에 `.codex-pet` 가져오기 | 늘 화면에 떠 있음. 에이전트 상태에 따라 idle/running/waiting/review 애니메이션 자동 재생 |
| **플레이 화면** | 플로팅 워크스페이스 터미널의 TUI (`node tui/main.mjs`) | 조우, 포획 미니게임, 레벨업·진화 연출 |
| **도감 / 파티** | 오른쪽 사이드바 패널 (HTML + canvas) | 도감, 파티 편성, 동행 몬스터 변경, 통계 |
| **상태바** | `statusBarItems` | `🐾 이름 Lv.12 ▰▰▱` / 조우 시 `❗ 야생 몬스터!` (강조 색) |

### 3.1 상태 공유

- **진실의 원천은 worker 하나다.** 모든 상태 변경은 worker의 엔진을 거친다
- 패널 → worker: `plugin.request` ↔ `orca.panels.handle` (포획, 파티 변경 등)
- worker → 패널: `storage` 변경 감지(`onDidChange`)
- TUI ↔ worker: P0 결과에 따라 둘 중 하나
  - (a) worker가 `node:fs`로 `state.json`을 쓰고, TUI는 `commands.jsonl`에 명령을 추가하는 파일 기반 방식
  - (b) TUI가 `orca plugin dev request`와 같은 경로로 worker 핸들러를 호출하는 방식

### 3.2 `.codex-pet` 형식 (Orca 내장 펫)

- `spritesheet.webp`: 프레임 192×208, 가로 8칸, 세로 9줄
- 줄 순서와 프레임 수: `idle(6)`, `running-right(8)`, `running-left(8)`, `waving(4)`, `jumping(5)`, `failed(8)`, `waiting(6)`, `running(6)`, `review(6)`
- 번들 안의 manifest 파일 이름과 필드는 P0에서 Orca의 import 코드를 보고 확정한다
- **플러그인 API로는 펫을 바꿀 수 없다.** 진화하거나 동행 몬스터를 바꿀 때 사용자가 설정에서 한 번 가져오기를 해야 한다

---

## 4. 코드 구조

```
orca-pokemon/
├─ orca-plugin.json          # trusted-worker; main, panels, statusBarItems, events, hooks, capabilities
├─ tsconfig.json             # ./.orca/types/tsconfig.json 상속
├─ src/
│  ├─ worker.ts              # activate(orca): 이벤트·훅 구독, 토큰 조회, 엔진 호출, 저장, 상태바
│  ├─ engine/                # 순수 로직 (Orca 의존 없음)
│  │  ├─ state.ts            # GameState 타입, 초기값, 마이그레이션
│  │  ├─ reducer.ts          # (state, GameEvent, rng, now) => { state, effects[] }
│  │  ├─ xp.ts  encounter.ts  capture.ts  evolution.ts  egg.ts
│  │  └─ rng.ts              # 시드 고정 가능한 난수 (테스트용)
│  ├─ panel/                 # 사이드바 HTML 패널 (도감, 파티)
│  └─ data/creatures.json
├─ tui/                      # 플로팅 워크스페이스용 터미널 앱 (블록 문자 + 트루컬러 렌더링)
├─ sprites/
│  ├─ dex/<id>.png           # 도감용 정지 이미지 (64×64 픽셀아트)
│  └─ pets/<id>/spritesheet.webp
├─ scripts/
│  ├─ gen-sprites.mjs        # 픽셀아트 생성 / 시트 조립
│  └─ build-pet.mjs          # 종 하나 → dist/pets/<id>.codex-pet
└─ test/                     # node:test 기반 엔진 테스트
```

### 4.1 핵심 타입 (초안)

```ts
type Species = {
  id: string; name: string; type: CritterType; rarity: 'common'|'uncommon'|'rare'|'legendary'
  dexText: string; baseStage: boolean
  evolvesTo?: { to: string; conditions: EvoCondition[] }[]
  petBundle?: boolean            // 펫용 풀 애니메이션 시트가 있는지
}
type Critter = { uid: string; speciesId: string; nickname?: string; level: number; exp: number
                 friendship: number; caughtAt: number; stats: { successes: number; tokens: number } }
type GameState = {
  version: number
  party: string[]; buddy: string; box: Record<string, Critter>
  dex: Record<string, 'seen'|'caught'>
  items: { ball: number; greatBall: number }
  eggs: { id: string; type: CritterType; tokens: number }[]
  encounter?: { speciesId: string; level: number; expiresAt: number }
  counters: { toolByType: Record<CritterType, number>; successes: number; failures: number }
  tokenBaseline: Record<string, number>   // sessionId -> totalTokens
  daily: { date: string; exp: number }
  rewardedDone: string[]                  // 중복 보상 방지 키 (최근 200개)
  glitchBoostUntil?: number
}
```

### 4.2 권한 (설치할 때 승인 필요)

`storage:own`, `history:read`, `agent:read`, `workspace:read`, `notifications:show`
(+ P0 결과에 따라 플로팅 터미널을 자동으로 열려면 `terminal:send`)

---

## 5. 몬스터 라인업 (초안, D4: 귀여운 코딩 테마)

타입 6개 × 진화 계열 1~2개 + 전설 1~2종 = **약 18~20종**. 처음에는 스타터 3계열만 펫용 풀 애니메이션을 만든다.

| 타입 | 계열 예시 (가칭) | 비고 |
|---|---|---|
| 🔥 터미널 | 프롬프티 → 셸리온 | 스타터 후보 |
| 🔨 크래프트 | 커밋냥 → 머지냥 → 릴리스냥 | 스타터 후보, 3단 진화 |
| 🔍 탐색 | 그렙쥐 → 인덱서 | 스타터 후보 |
| 🌐 하늘 | 패킷새 → 클라우디 | |
| 👻 영혼 | 데몬링 → 오케스트라 | 서브에이전트를 많이 쓰면 등장 |
| 🐛 글리치 | 버그벌레 → 세그폴트 | 실패 직후에 잘 나옴 |
| ✨ 전설 | 제로데이 / 그린빌드 | 해금 조건 필요 |

---

## 6. 단계별 계획

### P0. 사전 검증 (스파이크, 버릴 코드)
최소 플러그인(`plugin create --template worker-panel`)으로 아래를 하나씩 확인한다.

| # | 확인할 것 | 안 될 때 대안 |
|---|---|---|
| ① | `agent.tool.after` 페이로드에 도구 이름이 들어 있는가 | `agent.status.changed`와 `terminal.read`로 추정, 또는 조우를 토큰 기반으로 |
| ② | Windows에서 `agent.listSessions`의 `totalTokens`가 세션 진행 중에도 늘어나는가 | 세션이 끝날 때 한 번에 정산 |
| ③ | 패널 ↔ worker 통신 (`plugin.request` / `panels.handle`) | storage 변경 감지만으로 단방향 |
| ④ | worker에서 `node:fs`로 파일을 쓸 수 있는가 | TUI ↔ worker 방식 (b) |
| ⑤ | 직접 만든 `.codex-pet`을 가져와서 Orca 펫으로 잘 뜨는가 (manifest 형식 확정) | 펫 없이 TUI와 패널만 |
| ⑥ | worker가 플로팅 워크스페이스에 터미널을 열 수 있는가 (`terminal.create`) | 사용자가 직접 `npm run play` 실행 |

**완료 기준:** 6개 항목의 결과와 그에 따라 확정한 설계를 이 문서의 "P0 결과" 절에 기록한다.

### P1. 핵심 엔진 + worker
- `engine/` 전체 구현과 `node:test` 단위 테스트 (시드 고정 난수)
- worker: 토큰 조회 → EXP, done 이벤트 → 볼, 도구 훅 → 조우, 워크트리 → 알
- 상태바 표시, 스타터 선택 (처음 실행할 때 패널 또는 명령 팔레트에서)
- **완료 기준:** `plugin check`/`test` 통과. 실제로 에이전트를 돌렸을 때 EXP가 오르고 조우가 발생함

### P2. UI
- 사이드바 패널: 파티, 도감 (본 것/잡은 것), 동행 몬스터 변경, 통계
- 플로팅 TUI: 조우 화면, 포획 링 미니게임, 레벨업 연출
- 오리지널 스프라이트: 도감용 정지 이미지 전체 + 스타터 3계열 펫 시트
- **완료 기준:** 조우 → 포획 → 도감 등록 → 레벨업까지 처음부터 끝까지 한 번에 플레이 가능

### P3. 성장 확장
- 진화 (조건 판정, 확인 버튼, `.codex-pet` 재생성과 가져오기 안내)
- 알 부화, 슈퍼볼, 전설 해금 조건
- **완료 기준:** 각 진화 조건과 부화를 테스트로 검증, 실제로 한 계열을 진화시켜 봄

### P4. 놀거리 (선택)
- 간단한 턴제 배틀 (D3), 업적, 주간 통계 ("이번 주 가장 많이 쓴 도구")
- 나머지 종들의 펫 시트 추가

---

## 7. 위험 요소

| 위험 | 영향 | 대응 |
|---|---|---|
| 도구 훅에 도구 이름이 없음 (①) | 타입별 조우 불가 | 타입을 무작위로, 또는 워크스페이스 언어 기반으로 |
| 토큰 수가 세션이 끝난 뒤에만 갱신됨 (②) | EXP가 늦게 반영됨 | 세션 종료 시 정산 연출로 포장 ("오늘의 보상") |
| 펫 교체가 수동임 | 진화가 자동으로 반영되지 않음 | 진화 연출 + 가져오기 안내를 한 흐름으로 |
| 아트 작업량 (펫 시트 9줄 × 계열 수) | 일정이 늘어남 | 스타터만 풀 애니메이션, 나머지는 정지 이미지로 시작 |
| Orca 업데이트로 API가 바뀜 | 플러그인이 깨짐 | `engines.orca`를 고정, `plugin validate`를 정기적으로 실행 |
| worker가 재시작되면 메모리 상태가 사라짐 | 쿨다운, 대기 중 조우 손실 | 모든 상태를 `storage`에 저장 (메모리는 캐시로만) |

---

## 8. P0 결과

Orca 1.4.274와 Windows에서 확인한 결과다. 실제 설치와 구분해 테스트에서 확인한 항목도 표시했다.

| 항목 | 결과 |
|---|---|
| ① 도구 훅 | 설치본의 `agent.tool.after` 계약에 `tool`이 있다. Orca 워커 테스트에서 Claude의 Read와 Codex의 exec_command를 전달해 도구 카운터가 각각 한 번씩 증가함을 확인했다. |
| ② 세션 토큰 | 워커가 60초마다 누적 사용량을 읽는다. 기준선·증분·카운터 초기화·중복 스냅샷을 테스트했다. 실제 진행 중인 각 에이전트 세션에서 사용량이 나타나는 시각은 별도 측정 대상이다. |
| ③ 패널과 워커 | 실제 개발 플러그인을 로드해 첫 화면의 원색 스타터와 빨강·흰색 몬스터볼을 확인했다. 미발견 상태에서 774번을 검색해 이름이 가려진 단색 실루엣을 열고, 형태별 몬스터볼·슈퍼볼 확률을 워커 응답과 대조했다. 브라우저 테스트에서는 조우·포획 실패·성공에 따른 이름과 그림 공개도 확인했다. |
| ④ TUI 연결 | 터미널은 `orca plugin dev request`로 실행 중인 워커를 호출한다. 게임 상태는 워커가 설치별 키로 서명해 Orca 저장소에 보관한다. |
| ⑤ 기본 펫 | 1~9번 번들을 생성하고 설치본의 가져오기 코드로 구조를 검증했다. 실제 사용자 프로필에서 활성화하는 절차는 [동행 펫 안내](docs/companion.md)에 있다. |
| ⑥ 터미널 실행 | 사용자가 선택한 터미널에서 `npm run play`를 실행한다. TUI와 패널이 같은 진행을 읽고 변경한다. |

Google 로그인과 Drive 통신은 독립된 테스트 저장소 두 개와 대체 서버 응답으로 복원, 충돌, 변경분 조회, 실패 시 로컬 진행 보존을 확인했다. 실제 계정의 동의 및 물리적으로 다른 PC에서의 복원에는 본인 계정 연결이 필요하다. [저장·복원 안내](docs/google-save.md)
