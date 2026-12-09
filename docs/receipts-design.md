# 멀티플레이 포획 영수증

중계 프로토콜 4에서 친구 대전, 교환, 명예의 전당 등록·도전에는 **해당 계정이 현재 소유한 포획 영수증**이 필요하다. 미서명 개체는 파티 상세와 멀티플레이 선택 화면에서 **교환·대전 불가**로 표시된다. 싱글 배틀·육성·탐험은 계속 진행할 수 있다. 출시 전환은 아래 순서대로 운영자가 한 번 수행한다.

## 조우와 서명

인증된 활성 PC는 현재 UTC 3분 슬롯부터 20개(최대 약 1시간)의 시드를 받아 로컬에 캐시한다. 야생 시드는 서버 키와 프로젝트, 버전, Firebase UID, 생성 슬롯으로 HMAC-SHA256을 계산해 만든다. 각 목적의 난수는 해당 시드를 키로 HMAC한 블록에서 빅엔디언 uint32를 순서대로 읽어 얻는다. 캐시의 소유 계정과 현재 슬롯을 확인한다. 네트워크가 끊겨도 미리 받은 시드는 쓸 수 있으며, 시드가 없으면 호스트가 원래 주입하던 RNG를 사용한다. [미서명 멤버 화면](media/preview/receipts/unsigned-member.png) · [팀 선택 화면](media/preview/receipts/disabled-team.png) · [공유 난수·재생](../src/engine/receipts.ts) · [시드 캐시·동기화](../src/multiplayer/receipt-sync.ts)

| 획득 경로 | 원본의 기준 | 난수 및 재생 |
| --- | --- | --- |
| 야생 수동·자동 포획 | 계정·조우 생성 슬롯 | 사용 가능한 도구/토큰 시도마다 순번을 증가시킨다. 4% 등장 판정, 어나니머스 분기 및 습격 시드, 레벨·종·지역/일반 폼·이로치·6 IV·투척 난수를 분리한다. 성공한 조우에는 그 순간의 입력을 보존한다. IV는 조우 시드에서 나온다. |
| 스타터 | 계정당 고정 원본 1개 | 이상해씨·파이리·꼬부기 중 선택, Lv.5, 기본 폼과 일반색. 계정에 고정한 시드가 IV를 정한다. 선택 시점의 슬롯 시드도 제출한다. |
| 첫 알 | 계정당 고정 원본 1개 | 스타터와 별도 시드다. 획득 시점의 종/폼, 고정 이로치·IV를 보존한다. |
| 작업공간 알 | 계정·UTC 일자·티켓 번호 0~9 | Ownership DO가 하루치 권리를 한 번 배정한다. 같은 날 여러 기기가 동시에 요청해도 같은 10장을 받는다. 11번째 알은 로컬에서 정상 부화하고 영수증은 발급되지 않는다. |
| 부화 | 알의 원본 | 20만 토큰에서 부화한다. 여러 알이 같은 폴링에서 태어나거나 다음날 부화해도 각 알의 획득 시드와 입력으로 재생한다. |
| 교환 수령 | 이전 원본 ID, 수령자 UID와 증가한 소유 세대 | 새 로컬 보관함 키를 만들며 진화·지역 폼·이로치·뚜껑 마스크와 새 영수증을 반영한다. 재수령도 같은 서명을 받는다. |
| 동결된 기존 멤버 | 출시 스냅샷·UID·고유 로컬 멤버 키 | 서버 전용 이관 명단의 종·폼·이로치·IV·레벨·포획 시각만 서명한다. 인질·누락 IV 등 구 저장 변환은 동결 명단을 만들 때 적용한다. |

야생 생성 사이에는 180초 대기가 있다. 실패한 등장 판정에는 대기가 없고 토큰 폴링 한 번에 최대 10회 판정할 수 있다. 포획은 최대 10분 뒤에도 가능해 한 포획 슬롯에 서로 다른 생성 슬롯의 개체가 들어올 수 있다. 서버는 생성 시각과 실제 포획 슬롯 모두를 검증한다. [전이·난수 호출 지점](../src/engine/index.ts) · [알·보관함 생성](../src/engine/progression.ts)

도구 최근 20개의 그룹·6개 EMA, 파티 상위 세 마리 기준 레벨, 날씨와 해당 순간의 UTC 오프셋, 어나니머스 확률, 무리 해금 여부, 좌표·벌레·큰 작업·연속 성공 효과를 조우 시점에 고정한다. 타입 슬롯·계절·이벤트는 서버에서 같은 현지 달력으로 계산한다. 지역 폼 가중 평균, featured 별도 지분, 특별 무리, 패러독스 Lv.50 경계 및 낮은 레벨 단계 환원은 실제 추첨 함수를 공유한다. [가중치와 캐시](../src/engine/odds.ts)

## API와 저장

모든 일반 발급 요청은 Firebase ID 토큰과 `X-Device-Id`를 사용한다. Worker가 프로젝트·서명·이메일 인증·만료를 확인하고 Firestore의 현재 활성 기기를 검사한다. 계정 변경이나 동기화 충돌 시 발급을 보류한다. 요청은 최대 16 KiB, 발급은 한 요청에 1~5마리다.

| POST 경로 | 요청 → 응답 |
| --- | --- |
| `/receipts/seeds` | `{}` → `{owner, firstSlot, slots[20], starter, firstEgg, day}` |
| `/receipts/eggs` | `{}` → `{day, eggs[10]}`. 만료된 일자의 추가 티켓은 발행하지 않는다. |
| `/receipts/issue` | `{entries:[{source,birth,caughtAt}]}` → 같은 순서의 `{results:[{receipt} 또는 {error}]}`. seed·출생값을 서버에서 재현한다. |
| `/receipts/legacy` | `{after}` → `{data:[{local,at,birth,receipt}],after}`. 처음 after는 빈 문자열, 마지막은 null이다. 같은 동결 행을 여러 번 읽으면 동일 영수증을 준다. |
| `/hall/register` | 우승 명단 3~6마리 모두 현재 소유권을 확인한 후 공개 속성만 저장한다. |
| `/hall/challenge` | 상대 UID·등록 버전·시도 ID·출전 명단 3마리 → 팀 지문을 포함한 서버 티켓. 검증된 등록 버전만 선택할 수 있다. |
| `/hall/result` | 최초와 같은 계정·상대·버전·시도 ID, 티켓과 결과를 제출한다. 전당 순위·상금에 기존 멱등성 규칙을 적용한다. |

`source`에는 owner, kind, 획득 시각 at, 해당 시드, 시도/티켓 index, 조우 컨텍스트가 들어간다. 스타터에는 choice, 야생 이외에는 획득 당시의 slotSeed가 추가된다. `birth`는 실제 등장/부화 종, 폼, 일반색/이로치, 태생 IV, 최초 레벨이다. 시드가 있던 조우·알과 포획된 멤버가 같은 로컬 저장 트랜잭션에 출처를 보존한다. 30분 변경 업로드·수동/우선 동기화 때 미발급 항목만 5개씩 요청하고 재시도 가능한 실패는 남긴다. 7일이 지난 야생·스타터와 미래 시각은 거절한다. 오래 보관한 알은 획득 슬롯·알 시드로 검증한다. [형식](../src/engine/receipt-types.ts) · [서버 발급기](../server/src/receipts.ts)

영수증은 `base64url(JSON({v,origin,owner,generation,birth,at,anchor})).hexHmac`이다. `at`은 포획 슬롯이고 `anchor`는 소유 세대의 기준 종/폼이다. 프로젝트와 목적별 도메인을 구분해 서버 비밀키에서 시드·원본 ID·영수증 MAC을 파생한다. UID가 다른 사람은 해당 증표를 제출할 수 없다. 시드에서 서명키를 얻을 수 없다. 원본 식별자를 유지하기 위해 **출시한 RECEIPT_KEY는 보존**한다. 난수·영수증 키를 순환할 때는 선택적 비밀값 RECEIPT_KEY_SCHEDULE에 오름차순 JSON 배열 `[{"fromSlot":12345678,"key":"64자리 소문자 hex"}]`을 추가한다. 활성 시점은 이미 내려준 20개 슬롯보다 뒤로 두고 과거 항목은 보관한다. 인증서의 kid는 포획 슬롯 기준 키 시작점이다. 작업공간 알은 발급 UTC 일자 시작 슬롯 기준, 스타터와 첫 알은 고정 키를 사용한다.

## 소유권과 육성

- 최초 게이트가 원본 ID에 태생 지문과 소유자를 고정한다. 동일 팀에 같은 원본을 두 번 제출하거나 이전 소유 세대로 다시 보내면 거절한다. 정방향 진화와 폼 전이를 따라 기준 지점도 전진한다. 형제 가지 이동·퇴화·영원의꽃 플라엣테 진화는 거절한다.
- 은뚜껑 사용 시 6비트 `capMask`에 해당 능력치를 기록한다. 켜진 자리는 반드시 31, 나머지는 서명한 태생 IV와 같아야 한다. **뚜껑 보유·구매·소비는 신뢰한다.** 이미 영수증이 있는 개체는 이 규칙으로 6V가 될 수 있다. 마스크와 결과 IV는 교환으로 승계된다.
- 친구 대전은 각 팀을 제출할 때와 최종 출전 명단을 확정할 때 검사한다. 전당은 우승 당시 증빙 또는 그때 기록한 보관함 ID·포획 시각으로 찾은 증빙을 사용한다. 전당 도전권은 출전 허가를 증명하며 전투의 승패는 로컬에서 판정한다.
- Room은 양측의 같은 제시 revision이 확정되면 거래 ID와 의도를 먼저 저장한다. 단일 SQLite Ownership DO가 두 원본·소유 세대를 한 트랜잭션에서 교환하고 거래 ID에 양쪽 새 영수증을 남긴다. Room은 성공 후 수령 증표와 outbox를 확정한다. 응답 유실·재접속·경합에서는 같은 거래 ID를 다시 확인한다. 양쪽 확인 전 취소·시간 초과는 소유권을 옮기지 않는다. [소유권 원장](../server/src/ownership.ts) · [Room](../server/src/room.ts) · [교환 장부](../server/src/trade.ts)

실제 작업·날씨·도구 이력·투척 성공·토큰 획득을 서버가 실시간으로 관찰하지 않는다. 허용 입력을 골라 재생 가능한 결과를 주장할 수 있고, 미리 받은 시드도 볼 수 있다. 게이트에서 인정되는 야생 원본은 이론상 계정당 하루 480개다. 동결 전에 저장에 들어 있던 개체는 이관 정책에 따라 승계한다. 레벨·친밀도·아이템 구매·전당 승패의 진실성은 포획 영수증의 보증 범위 밖이다.

## 출시 절차

아래는 **운영자가 출시할 때** 실행하는 순서다. 시작 전에 승인된 스테이징에서 차가운 인증 요청의 계상 CPU와 무료 한도 오류를 확인한다. 이 확인이 끝나기 전에는 운영 업로드를 동결하지 않는다. 운영 스크립트에는 Node 24를 사용한다. 아래 경로는 저장소 루트 기준이며 긴 데이터셋은 격리된 프로젝트에서 전체 이관 소요 시간도 측정한다.

1. 프로토콜 3 저장소를 별도 디렉터리에 준비한다. 예를 들어 `git worktree add --detach ../receipt-drain-v3 fc8063fa` 후, 새 브랜치에서 `node server/scripts/drain-v3.mjs --prepare ../receipt-drain-v3`를 실행한다. 이 명령은 복사본의 v3 릴레이에 신규 교환 초대 차단과 인증된 Room 조회를 추가한다. v3 복사본 `server/`에서 `npm ci` 후 32바이트 난수의 64자리 소문자 hex 값을 `npx wrangler secret put MIGRATION_KEY`로 저장한다. 운영자가 이 v3 릴레이를 먼저 배포한다. 기존 참가자는 수령·클라우드 반영·ACK를 마칠 수 있다.
2. 셸에 `RECEIPT_RELAY_ORIGIN`(자신의 HTTPS 릴레이), `MIGRATION_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `ROOM_NAMESPACE_ID`(기존 ROOM의 namespace ID), DO 목록 읽기 권한의 `CLOUDFLARE_API_TOKEN`을 설정한다. 새 브랜치에서 `node server/scripts/drain-v3.mjs --audit`을 실행한다. 종료 코드 2는 미정산 방이 있다는 뜻이다. 당사자가 v3에서 대기 거래를 수령하고 저장하도록 한 후 재실행한다. 신규 초대 차단 전후의 목록 반영을 고려해 한 번 더 검사하고 **pending이 비어야** 다음 단계로 간다. 미접속 사용자의 수령을 임의로 완료 표시하지 않는다. [DO 목록 API](https://developers.cloudflare.com/api/durable-objects/namespaces/objects/methods/list/)
3. 빈 경로에 `node server/scripts/freeze-receipts.mjs --prepare-rules ../receipt-freeze`를 실행한다. 운영자가 `firebase deploy --only firestore:rules --config ../receipt-freeze/firebase.json --project <PROJECT>`로 임시 규칙을 적용한다. 세이브 루트·조각의 클라이언트 생성/수정/삭제가 모두 거절되고 읽기가 가능한지 확인한다. 이 기간에도 PC의 로컬 저장은 계속된다. 관리용 IAM 쓰기도 정지한다. 동결 확인 뒤 **현재 UTC 기준 시각 T**를 기록한다.
4. 새 브랜치의 `server/`에서 `npm ci`, `npx wrangler secret put RECEIPT_KEY`를 실행한다. 운영키는 별도의 32바이트 난수 hex이고 테스트 키와 이관 키를 쓰지 않는다. 프로젝트 ID·기존 HALL_SERVICE_ACCOUNT·MIGRATION_KEY를 확인하고 `npx wrangler deploy`로 프로토콜 4와 `v2` SQLite 클래스 마이그레이션을 함께 배포한다. v3 클라이언트의 hello는 이 시점부터 거절된다.
5. 셸에 같은 `FIREBASE_PROJECT_ID`, 해당 Firestore를 읽을 수 있는 OAuth 액세스 토큰 `GOOGLE_OAUTH_ACCESS_TOKEN`, 릴레이 주소와 이관 키를 설정한다. 예를 들어 인증된 운영자 계정으로 PowerShell에서 `$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud auth print-access-token`을 사용한다. 루트에서 `node server/scripts/freeze-receipts.mjs --apply <T의-ISO-UTC-문자열>`을 실행한다. T 이전 생성 문서만 순회하고 서버 버전·청크/전체 해시·크기 제한·게임 스키마를 검증한다. 오류 시 업로드를 계속 동결하고 원인을 해소한 후 **같은 T**로 재실행한다. 서로 다른 스냅샷 조합은 거절된다. 계정별 예상 행수와 계정 수를 확인하고 seal한 뒤에는 추가할 수 없다. 대량 서명도 이 명단만 사용한다.
6. 계정·멤버 합계와 sealed 응답을 확인하고 `firebase/`에서 `firebase deploy --only firestore:rules --project <PROJECT>`로 원래 저장 규칙을 복원한다. 새 플러그인을 배포하고 기존·신규 계정에서 수령/미서명 표시와 교환·대전·전당을 확인한다. `server/`에서 `npx wrangler secret delete MIGRATION_KEY`로 이관 관리 경로를 닫는다. 원장과 서명키는 유지한다. 전환 후에 연결한 계정의 과거 오프라인 개체는 일괄 서명 대상이 아니다.

## 요청 CPU와 무료 한도

아래는 Intel Core Ultra 7 255U, WSL2/Linux에서 10회 준비 후 크기별 61개 요청을 보낸 결과다. 실제 `POST /receipts/issue`의 JSON·본문 제한 검사, RS256 Firebase 토큰 검증, 활성 PC 응답 파싱, HMAC 시드/출생 재생/서명, HTTP 응답 직렬화를 포함한다. JWK와 Firestore는 로컬 fixture가 응답한다. 외부 네트워크 대기와 운영 Cloudflare 계측은 포함하지 않는다. Linux workerd 수치는 Miniflare 직접 소켓 요청 전후의 해당 프로세스 CPU 시계이며 표의 단위는 중앙값 / p95 밀리초다.

| 입력 | 배치 | Node 24.14.1 | workerd 1.20260128.0 |
| --- | ---: | ---: | ---: |
| 반복 | 1 | 1.25 / 4.89 | 1.93 / 6.61 |
| 반복 | 2 | 1.26 / 3.99 | 1.35 / 2.42 |
| 반복 | 5 | 2.54 / 6.27 | 1.87 / 3.80 |
| 변동 | 1 | 0.96 / 2.22 | 1.44 / 2.20 |
| 변동 | 2 | 0.86 / 1.85 | 1.34 / 2.42 |
| 변동 | 5 | 1.92 / 3.39 | 2.07 / 3.52 |

**첫 요청은 출시 확인 항목이다.** 새 workerd 프로세스 21개에서 첫 인증 요청(각 5마리)을 독립 측정한 결과 중앙값 28.34ms, **p95 48.99ms**였다(최소 22.64, 최대 53.88). `--workerd --first-only`를 새 프로세스에서 21회 실행하면 같은 조건을 재현한다. 위 workerd 실행에서 새 프로세스의 첫 인증 요청(5마리)은 47.94ms였다. 별도 새 프로세스에서 먼저 `/health`를 호출하면 그 요청은 0.95ms, 이어진 첫 인증 요청은 25.28ms였다. 그 실행의 변동 5건 워밍업 후 p95는 2.10ms였다. 단순 상태 조회만으로 첫 인증 비용이 사라지지 않는다. 이 값은 로컬 프로세스 전체 CPU로, 운영 계정에 계상되는 isolate CPU와 측정 범위가 다르다. 무료 한도 내 실행을 보장하기 전에 운영자가 별도 승인된 스테이징에서 차가운 인증 경로의 계상 CPU·1102 오류를 확인해야 한다. `--workerd --prime-health`로 상태 조회를 먼저 한 조건을 재현한다.

도감·지역 폼의 정적 특성을 분류하고 요청 안에서만 동일 입력/레벨 대역의 가중치 표를 재사용한다. 30건은 6회, 60건은 12회에 나눠 요청한다. 최초 설계 스파이크(커밋 `51afaf3d`)에서는 변동 입력 10건의 workerd p95가 7.97~12.56ms여서 5건 상한을 택했다. 재측정은 `npm ci --prefix server` 후 `node scripts/receipt-cpu-benchmark.mjs`와 Linux에서 `node scripts/receipt-cpu-benchmark.mjs --workerd`로 한다. 운영에서는 Worker CPU 분포·거부율·Firestore/DO 사용량을 함께 확인한다. [벤치마크](../scripts/receipt-cpu-benchmark.mjs)

| 하루 1인당 예시 | 비용 | 이 항목만 무료 한도를 전부 쓰는 경우 |
| --- | --- | ---: |
| 8시간·30분당 2포획 | 약 57분마다 시드·알 9회씩 + 발급 16회 = Worker 34요청·활성 PC 34문서 읽기 | Worker 2,941명, Firestore 1,470명 |
| 24시간·야생 480개 | 시드·알 약 26회씩 + 발급 96회 = 148요청·148읽기 | Worker 675명, Firestore 337명 |
| 8시간·하루 변경 업로드 20회(inline) | 기존 세션·세이브 약 42읽기/41쓰기. 위 34읽기 포함 약 76읽기 | 읽기 657명, 쓰기 487명 |
| DO | 시간당 티켓 조회, 계정·일자 권리 1행, 최초 사용 원본 1행, 전당·양팀 게이트와 교환당 두 소유권 갱신+거래 이력. Room·Lobby·alarm이 같은 한도를 사용한다. | SQLite 하루 10만 요청·10만 행 쓰기·500만 행 읽기 |

무료 Worker는 하루 10만 요청, 호출당 CPU 10ms다. Firestore 무료 DB는 하루 5만 읽기·2만 쓰기다. 표는 포획/접속 분포를 가정한 상한이며 종료·수동 업로드, 시드 선갱신, 이관 페이지와 오래 쌓인 원장의 저장 공간을 별도로 계산해야 한다. [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/) · [DO 비용](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Firestore 한도](https://firebase.google.com/docs/firestore/quotas)
