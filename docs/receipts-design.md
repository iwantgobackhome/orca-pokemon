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

모든 일반 발급 요청은 Firebase ID 토큰과 `X-Device-Id`를 사용한다. Worker가 프로젝트·서명·이메일 인증·만료를 확인하고 Firestore의 현재 활성 기기를 검사한다. 계정 변경이나 동기화 충돌 시 발급을 보류한다. 요청은 최대 16 KiB, 발급은 한 요청에 1~2마리다. 3마리 이상은 `invalid_batch`로 거절한다.

| POST 경로 | 요청 → 응답 |
| --- | --- |
| `/receipts/seeds` | `{}` → `{owner, firstSlot, slots[20], starter, firstEgg, day}` |
| `/receipts/eggs` | `{}` → `{day, eggs[10]}`. 만료된 일자의 추가 티켓은 발행하지 않는다. |
| `/receipts/issue` | `{entries:[{source,birth,caughtAt}]}` → 같은 순서의 `{results:[{receipt} 또는 {error}]}`. seed·출생값을 서버에서 재현한다. |
| `/receipts/legacy` | `{after}` → `{data:[{local,at,birth,receipt}],after}`. 처음 after는 빈 문자열, 마지막은 null이다. 같은 동결 행을 여러 번 읽으면 동일 영수증을 준다. |
| `/hall/register` | 우승 명단 3~6마리 모두 현재 소유권을 확인한 후 공개 속성만 저장한다. |
| `/hall/challenge` | 상대 UID·등록 버전·시도 ID·출전 명단 3마리 → 팀 지문을 포함한 서버 티켓. 검증된 등록 버전만 선택할 수 있다. |
| `/hall/result` | 최초와 같은 계정·상대·버전·시도 ID, 티켓과 결과를 제출한다. 전당 순위·상금에 기존 멱등성 규칙을 적용한다. |

`source`에는 owner, kind, 획득 시각 at, 해당 시드, 시도/티켓 index, 조우 컨텍스트가 들어간다. 스타터에는 choice, 야생 이외에는 획득 당시의 slotSeed가 추가된다. `birth`는 실제 등장/부화 종, 폼, 일반색/이로치, 태생 IV, 최초 레벨이다. 시드가 있던 조우·알과 포획된 멤버가 같은 로컬 저장 트랜잭션에 출처를 보존한다. 30분 변경 업로드·수동/우선 동기화 때 미발급 항목만 최대 2개씩 요청하고 재시도 가능한 실패는 남긴다. 7일이 지난 야생·스타터와 미래 시각은 거절한다. 오래 보관한 알은 획득 슬롯·알 시드로 검증한다. [형식](../src/engine/receipt-types.ts) · [서버 발급기](../server/src/receipts.ts)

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

## 발급 요청 CPU

### Cloudflare Free 스테이징 실측 · 2026-12-09

**첫 요청의 Cloudflare CPU p95는 1마리 12ms, 2마리 10ms였다.** 반복 요청에서는 각각 4ms와 6ms였다. 유효한 영수증 응답 204개 중 203개의 tail 기록을 수집했고, 관측된 `exceededCpu`는 0건이었다.

| 발급 건수 | isolate 상태 | HTTP 200 / tail 표본 | cpuTime p50 | cpuTime p95 | 최대 | exceededCpu |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 첫 요청 | 21 / 21 | 5ms | 12ms | 13ms | 0 |
| 1 | 반복 | 99 / 99 | 1ms | 4ms | 6ms | 0 |
| 2 | 첫 요청 | 21 / 21 | 7ms | 10ms | 13ms | 0 |
| 2 | 반복 | 63 / 62 | 2ms | 6ms | 10ms | 0 |

실행기 시각 06:20~06:25 UTC에 별도 workers.dev Worker에서 요청별 `wrangler tail --format json`의 `cpuTime`과 `outcome`을 읽었다. 요청은 HKG 144개, NRT 60개였다. 34회 측정 라운드에 서로 다른 코드 버전을 배포했고, 응답의 버전과 isolate 내 호출 순번을 대조했다. 새 isolate의 1번째 호출만 첫 요청으로 분류했다. 두 그룹에서 각각 21개의 고유한 첫 호출을 확인했다. 탐색·배포 전파 확인 요청은 표에서 제외했다.

204개 응답 모두 HTTP 200이었고 서명된 영수증 바이트가 로컬 기준값과 일치했다. 유실된 기록은 2건 반복 그룹의 6번째 호출 하나다. 그 요청의 CPU와 outcome은 미확인이다. 알려진 62개 값에서 누락값을 최솟값 또는 최댓값으로 넣어도 63개 표본의 nearest-rank p50/p95는 2/6ms다. 표의 최대는 관측값이다. 한도를 넘는 CPU가 기록되더라도 여유 CPU 이월 때문에 반드시 호출 오류가 발생하지는 않는다. [호출별 실측 자료](measurements/receipt-staging-2026-12-09.jsonl) · [Cloudflare CPU 지표](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)

**인증 비용은 별도로 봐야 한다.** 스테이징 전용 Bearer 헤더를 검사한 후, 고정 fixture UID로 실제 `/receipts/issue`의 본문 파싱·가중치 계산·난수 재생·HMAC 서명·응답 생성을 수행했다. Firebase JWT 검증과 Firestore 기기 조회는 이 배포에서 대체했다. 같은 코드의 로컬 workerd 인증·기기 경로는 로컬 RSA 키와 Firestore 응답 fixture로 별도 측정했다. 아래 합은 계획용 산술값이며 전체 운영 요청의 실측 분위수는 아니다.

| 발급·상태 | 로컬 JWT + 기기 확인 p50 / p95 | 스테이징 + 로컬 비용 p50 / p95 |
| --- | ---: | ---: |
| 1 · 첫 요청 | 1.74 / 2.91ms | 6.74 / 14.91ms |
| 1 · 반복 | 0.40 / 0.80ms | 1.40 / 4.80ms |
| 2 · 첫 요청 | 1.67 / 2.56ms | 8.67 / 12.56ms |
| 2 · 반복 | 0.48 / 0.90ms | 2.48 / 6.90ms |

로컬 각 크기에서 첫 요청 21개와 반복 84개를 사용했다. 첫 요청의 RSA 키 import와 서명 검증만 합친 p50은 각각 0.37/0.43ms였다. 운영 동결 전에는 **인증까지 포함한 첫 요청**의 CPU 여유를 별도로 판단해야 한다.

임시 Worker `orca-pokemon-relay-cpu-test-0578468a0c`에만 호출 로그를 활성화하고, 시드·영수증 HMAC용 새 스테이징 루트 키와 별도의 새 접근 토큰을 설정했다. Cloudflare 버전 메타데이터에서 스테이징 키·토큰과 두 일반 변수만 확인했다. Cron 0개, DO 바인딩·마이그레이션 0개였다. 종료 시 Worker를 삭제했고, 독립적인 배포 목록 조회에서도 Cloudflare 오류 `10007`(Worker 없음)을 확인했다. 생성된 DO는 없다. 운영 릴레이와 Firestore에는 배포·읽기·쓰기를 수행하지 않았다. [스테이징 진입점](../server/bench/cpu-worker.ts) · [운영 경로 격리 테스트](../server/test/receipt-stage.spec.ts)

스테이징 측정을 다시 승인한 경우 루트에서 `npm ci --prefix server` 후 `node server/scripts/measure-receipt-stage.mjs --run`을 실행한다. 이 명령은 새로운 무작위 이름의 Worker를 생성·삭제한다. 출력하는 임시 결과 파일에는 요청 경로·Ray·순번·HTTP 상태와 선택된 tail 지표가 기록된다. [스테이징 측정기](../server/scripts/measure-receipt-stage.mjs)

### 로컬 프로파일

**로컬 workerd에서 5건의 첫 요청 p95는 22.01ms에서 11.20ms로 줄었다.** 독립 재측정에서도 10.41ms였다. 1건과 2건은 두 실행 모두 무료 Worker의 10ms 아래였다. 현재 클라이언트와 릴레이의 발급 상한은 요청당 2건이다. 아래 5건 행은 상한을 정하기 전 측정값이다.

다음은 `d52a9bb4`와 변경본을 같은 PC에서 순서를 바꿔가며 실행한 **핸들러 스레드 CPU**다. 단위는 밀리초다. 각 버전·크기에서 41개의 새 workerd 프로세스에 첫 요청을 한 번씩 보내고, 각 프로세스의 9~12번째 요청도 측정했다. 같은 요청에서 두 버전의 영수증 바이트가 일치하는지 검사했다.

| 배치 | 첫 요청 중앙값 전 → 후 | 첫 요청 p95 전 → 후 | 반복 요청 p95 전 → 후 | 변경본 독립 재측정 p95 (첫 / 반복) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 7.64 → 3.77 | 12.52 → 6.60 | 2.06 → 1.53 | 6.17 / 1.94 |
| 2 | 10.21 → 5.06 | 15.81 → 7.70 | 3.50 → 1.88 | 8.09 / 1.85 |
| 5 | 12.98 → 6.29 | 22.01 → 11.20 | 4.69 → 2.85 | 10.41 / 2.31 |

### 시작 시간과 요청 CPU의 경계

Cloudflare는 전역 코드의 파싱·실행에 1초의 startup 한도를 두며 검증 실패 시 10021을 반환한다. 무료 Worker의 10ms는 호출에서 사용자 코드를 실행한 CPU에 적용된다. 네트워크·DB 응답을 기다리는 시간은 제외된다. 핸들러가 처음 호출할 때 실행하는 지연 초기화와 키 가져오기는 호출 경로에 남으므로 전역 선언 여부만으로 비용을 구분할 수 없다. 실제 계상 값과 1102 여부는 Cloudflare의 CPU Time per execution·trace에서 확인한다. [Worker startup time](https://developers.cloudflare.com/workers/platform/limits/#worker-startup-time) · [CPU time](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) · [호출별 CPU 통계](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)

이전의 **48.99ms**는 다른 21개 프로세스에서 HTTP 전송 전부터 응답을 읽은 뒤까지 **workerd의 모든 스레드**를 센 p95였다. 그 표본에는 단계별 시계가 없어 48.99ms 자체의 내역은 복원할 수 없다. 같은 이전 코드의 이번 5건 실험에서는 바깥 구간 전체 p95가 **36.19ms**, 핸들러 진입~종료 사이 전체 프로세스가 **32.47ms**, 실제 핸들러 스레드가 **22.01ms**였다. 이 구간에서 다른 스레드가 사용한 CPU의 p95는 11.60ms, 핸들러 구간 바깥의 p95는 6.56ms였다. 서로 다른 표본에서 정해질 수 있는 분위수들을 더하지 않는다.

변경본의 같은 세 p95는 **17.84 / 16.67 / 11.20ms**였다. 전역 모듈 평가의 스레드 CPU p95는 38.70 → 54.53ms였고, 두 버전 모두 그 구간과 실제 첫 요청의 겹침은 **0ms**였다. 번들 파싱은 첫 전역 표식 전에도 일어난다. 표식 전 프로세스 CPU에는 workerd 자체 기동과 Miniflare 서비스 초기화도 들어가므로 이를 도감 파싱 비용이나 Cloudflare의 startup_time_ms로 간주하지 않았다. 별도로 두 실제 릴레이 번들을 로컬 Wrangler 4.61.1의 `check startup --workerBundle`로 분석했다. 비압축 esbuild 모듈은 약 1.185MB에서 0.854MB로 줄었다. 변경본의 시작 프로파일에도 `makePlan`과 환경 가중치 준비가 나타났다.

### 어느 단계가 줄었나

같은 방식으로 새 프로세스 21개씩에 단계 표식을 추가한 **첫 5건**의 스레드 CPU다. 각 행은 하위 단계를 뺀 중앙값 / p95다. HMAC 행은 표본별로 관련 구간을 합친 뒤 분위수를 계산했다. 단계별 추적은 계측 비용이 있으므로 10ms 비교에는 위의 입구·출구만 계측한 실행을 사용한다.

| 구간 | 이전 (ms) | 변경 후 (ms) |
| --- | ---: | ---: |
| 시작 · 번들 도감 리터럴 평가 | 3.21 / 5.84 | 1.57 / 2.91 |
| 시작 · 기타 데이터 리터럴 평가 | 3.23 / 4.79 | 2.20 / 3.57 |
| 시작 · 정적 타입·환경·지역 폼 표 | 1.67 / 3.61 | 7.23 / 10.73 |
| 시작 · 달력·레벨별 추첨 순서 준비 | 0 | 6.57 / 10.20 |
| 시작 · 진화 그래프 생성 | 4.68 / 8.64 | 4.49 / 6.34 |
| 요청 · 진화 그래프 재생성 | 3.51 / 6.49 | 0 |
| 요청 · JWKS fixture 응답 / RSA 키 import (각각) | 0.12 / 0.25 · 0.14 / 0.26 | 0.14 / 0.24 · 0.16 / 0.25 |
| 요청 · RSA 서명 검증 | 0.18 / 0.36 | 0.19 / 0.34 |
| 요청 · 나머지 JWT/JWKS 디코딩·검사 | 0.72 / 1.25 | 0.81 / 1.37 |
| 요청 · Firestore 활성 PC 검사·응답 처리 | 0.15 / 0.42 | 0.20 / 0.41 |
| 요청 · 본문 크기 제한·UTF-8·JSON 파싱 | 0.24 / 0.66 | 0.27 / 0.58 |
| 요청 · 출생 입력 스키마 | 0.53 / 0.80 | 0.49 / 0.72 |
| 요청 · grant·원본·난수 HMAC와 영수증 서명 | 4.50 / 6.51 | 1.22 / 2.09 |
| 요청 · 확률표 계산 | 5.47 / 6.77 | 1.77 / 2.29 |
| 요청 · 나머지 출생 재생 | 2.91 / 3.82 | 1.44 / 2.16 |
| 요청 · 라우팅·기타 발급 처리·응답 생성 | 1.78 / 2.50 | 2.71 / 3.58 |

- esbuild는 도감 JSON을 JS 리터럴로 번들링한다. 기존 릴레이의 서로 다른 JSON import 속성이 동일 파일을 두 객체로 만들었고, 참조 기반 인덱스 캐시가 첫 발급에서 빗나갔다. import 속성을 통일해 전역의 진화 그래프 하나를 재사용한다.
- 환경·지역 폼 가중치, 레벨과 달력에 따른 일반/특별/featured 행 순서, 알의 종 풀을 릴레이 시작 시 준비한다. 실제 도구 EMA와 날씨는 요청마다 반영한다. 같은 가중치 클래스는 확률을 한 번만 계산하고, 합산과 추첨은 기존 도감 순서대로 한다. 변경 전의 float64 확률값 861,000개와 대조했다.
- 기존 JWKS 캐시는 갱신 때 조건에 맞는 모든 RSA 키를 import했다. 변경본은 TTL과 알 수 없는 kid의 재조회 제한을 지키면서 요청된 kid의 CryptoKey만 가져와 같은 키 세트 안에서 재사용한다. 모든 토큰의 서명·만료·대상·이메일 검증과 활성 기기 조회는 계속 수행한다.
- 기존 요청은 `node:crypto.createHmac`에 키 바이트를 건넸다. 애플리케이션의 명시적 `subtle.importKey` 호출은 RSA에만 있었다. 변경본의 발급기는 Web Crypto를 사용한다. 서버 비밀키 캐시는 현재 키 재료를 기준으로 최대 16개, 개체 시드 키는 해당 출생 재생에 한정된다. 변경본의 HMAC 키 import는 위 HMAC 행 안에서 0.24 / 0.37ms였다. 키 바인딩이 교체되면 새 키를 사용한다. [바인딩 갱신과 전역 캐시](https://developers.cloudflare.com/workers/runtime-apis/bindings/)

### 채택한 배치 상한

**요청당 최대 2건.** 2건 상한의 첫 요청 p95는 7.70ms, 재측정은 8.09ms로 약 1.9~2.3ms가 남았다. 5마리는 2+2+1의 세 요청이 되고 각 요청이 인증·활성 기기 확인을 수행한다. 클라이언트는 다음 요청이 같은 isolate에 배치될지 알 수 없다. 모든 동기화에서 이 상한을 적용하고 성공한 배치만 대기열에서 제거한다.

**5건을 한 번에 보내는 방법.** 별도 로컬 실험에서 경량 Worker가 하나의 SQLite Durable Object로 전달하고, DO가 실제 인증·기기 확인·발급 경로 전체를 실행했다. 새 프로세스 31개에서 첫 5건의 p95는 전달 부분 **3.19ms**, DO 처리 **11.92ms**였다. 로컬 단일 프로세스에서 중첩된 DO 구간을 빼서 전달 측 시간을 구했다. 운영 도입 시 발급 배치당 DO 요청이 1개 늘며 이 실험은 DO 행을 쓰지 않는다. 무료 플랜의 DO 요청은 하루 10만 건이고 DO의 기본 CPU 한도는 요청당 30초다. 분리 경로는 벤치마크 전용이며 실제 발급 릴레이는 요청당 2건을 처리한다. [DO 한도](https://developers.cloudflare.com/durable-objects/platform/limits/) · [DO 요금](https://developers.cloudflare.com/durable-objects/platform/pricing/)

### 재측정

Linux의 C 컴파일러, Python 3, Node 24, `server/package-lock.json` 의존성을 사용한다. 이번 실행은 Intel Core Ultra 7 255U의 WSL2, Node 24.14.1, workerd 1.20260128.0에서 수행했다. 로컬 workerd 콘솔이 단계 표식을 출력하는 순간, 측정 전용 라이브러리가 Linux `CLOCK_THREAD_CPUTIME_ID`와 `CLOCK_PROCESS_CPUTIME_ID`를 함께 읽는다. 한 번에 실행하는 요청은 하나이며 시작과 종료가 같은 스레드인지 검사한다. CPU는 호스팅된 isolate의 과금 계측과 다르다. 실제 RS256 검증기를 쓰며 JWKS/Firestore 원격 응답만 로컬 fixture로 대체한다. 동기 데이터 리터럴 평가, 백그라운드 스레드, 네트워크 대기를 한 경과 시간으로 합산하지 않는다. [측정기](../scripts/receipt-cold-profile.mjs) · [로컬 CPU 표식](../scripts/receipt-cpu-clock.c) · [workerd의 콘솔 출력 구현](https://github.com/cloudflare/workerd/blob/v1.20260128.0/src/workerd/io/worker.c++)

```sh
npm ci --prefix server
cc -O2 -shared -fPIC scripts/receipt-cpu-clock.c -o /tmp/receipt-clock.so
export RECEIPT_CLOCK_SO=/tmp/receipt-clock.so TZ=UTC
baseline=$(mktemp -d)
git archive d52a9bb4 -- server/src src data scripts/receipt-replay-fixture.mjs | tar -x -C "$baseline"
RECEIPT_COMPARE_DIR="$baseline" RECEIPT_SAMPLES=41 RECEIPT_BATCHES=1,2 node scripts/receipt-cold-profile.mjs
RECEIPT_COMPARE_DIR="$baseline" RECEIPT_SAMPLES=21 node scripts/receipt-cold-profile.mjs --phases
RECEIPT_SAMPLES=41 RECEIPT_BATCHES=1,2 node scripts/receipt-cold-profile.mjs
RECEIPT_SAMPLES=31 RECEIPT_BATCHES=2 node scripts/receipt-cold-profile.mjs --split
```

## 무료 한도와 사용자 수

| 하루 1인당 예시 | 비용 | 이 항목만 무료 한도를 전부 쓰는 경우 |
| --- | --- | ---: |
| 8시간·30분당 2포획 | 약 57분마다 시드·알 9회씩 + 발급 16회 = Worker 34요청·활성 PC 34문서 읽기 | Worker 2,941명, Firestore 1,470명 |
| 8시간·야생 160개 | 시드·알 약 9회씩 + 발급 80회 = 98요청·98읽기 | Worker 1,020명, Firestore 510명 |
| 24시간·야생 480개 | 시드·알 약 26회씩 + 발급 240회 = 292요청·292읽기 | Worker 342명, Firestore 171명 |
| 8시간·하루 변경 업로드 20회(inline) | 기존 세션·세이브 약 42읽기/41쓰기. 위 34읽기 포함 약 76읽기 | 읽기 657명, 쓰기 487명 |
| DO | 시간당 티켓 조회, 계정·일자 권리 1행, 최초 사용 원본 1행, 전당·양팀 게이트와 교환당 두 소유권 갱신+거래 이력. Room·Lobby·alarm이 같은 한도를 사용한다. | SQLite 하루 10만 요청·10만 행 쓰기·500만 행 읽기 |

무료 Worker는 하루 10만 요청, 호출당 CPU 10ms다. Firestore 무료 DB는 하루 5만 읽기·2만 쓰기다. 표는 포획/접속 분포를 가정한 상한이며 종료·수동 업로드, 시드 선갱신, 이관 페이지와 오래 쌓인 원장의 저장 공간을 별도로 계산해야 한다. [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/) · [DO 비용](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Firestore 한도](https://firebase.google.com/docs/firestore/quotas)
