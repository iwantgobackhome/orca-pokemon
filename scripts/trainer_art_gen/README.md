# 트레이너 아트

패널은 128×192 셀 일러스트, desk는 64×96 픽셀아트를 쓴다. 직업 36개의 외형 3종에 대기·던지기 216장, 관장 8명·사천왕 4명·챔피언의 대기·던지기·패배 39장, 주간 전설 10명과 숨겨진 도전자의 세 포즈 33장, 어나니머스 요원 세 외형의 세 포즈 9장이 있다. 마스터·패널·desk는 각각 총 297장이다. 이름 48개와 이전 저장 데이터의 직업명 24개도 같은 조회 경로를 이용한다.

[직업 대표 36명](../../docs/media/preview/trainers-sheet.png) · [리그 13명](../../docs/media/preview/trainers-league.png) · [desk에서 2배로 보이는 크기](../../docs/media/preview/trainers-desk-sheet.png) · [밝은 패널 인트로](../../docs/media/preview/battle-intro-light.png) · [어두운 패널 인트로](../../docs/media/preview/battle-intro-dark.png) · [직업별 타입·대사](../../docs/trainer-roster-proposal.md)

## 생성과 외형

원화는 Codex 내장 이미지 생성으로 그렸다. 대기는 승인된 그림을 화풍 참조로, 후속 포즈는 해당 인물·변형의 대기를 외형 참조로 입력했다. 공통 기준은 약 4등신, ¾ 정면 전신, 짙은 자주색 외곽선과 절반 굵기 안쪽 선, 왼쪽 위 광원, 두 단계 그림자다. 직업별 큰 소품 하나와 의상색 두 가지를 먼저 읽을 수 있게 했다. 던지는 물체는 짙은 청록색 몸체와 노란 마개, 밝은 표시등이 있는 작고 긴 데이터 캡슐이다.

[스타일·캡슐·포즈 지시](prompts.json) · [직업별 소품과 세 외형](job-designs.json) · [리그별 외형](league-designs.json) · [승인된 A/B 비교](../../docs/media/preview/trainer-pilot-sheet.png)

다음 명령은 실제 호출에 쓴 영어 프롬프트와 참조 파일명을 출력한다. 포즈 인자는 `idle`, `throw`, 리그의 `lose`다. 첫 시안의 참조 파일명 `frontend`, `sre`, `samju`, `byeolmoa`는 각각 직업 `frontend-v0`, `sre-v0`, 리그 `gym-spout`, `champion-release`의 그림이다. 생성은 단색 녹색 배경으로 요청했다. 새 원화를 만들 때는 저장소의 투명 마스터도 외형 참조로 쓸 수 있다.

```powershell
py -B scripts/trainer_art_gen/prompt.py frontend-v1 throw
py -B scripts/trainer_art_gen/prompt.py gym-clock lose
```

## 재빌드

저장소 루트에서 Python 3.11, Pillow 12.2, NumPy 2.4로 실행했다. 256×384 투명 **무손실 WebP 마스터**가 재빌드 입력이다. 새 원본을 가져올 때만 첫 명령에 `--source 원화폴더`를 추가한다. 이 폴더에는 직업은 `<직업ID>-v<0~2>-<포즈>.png`, 리그는 `<리그ID>-<포즈>.png`로 둔다. 녹색 초과분으로 알파를 구하고 가장자리 녹색을 제거한 뒤 인물을 가로세로 비율 그대로 공통 발 기준선에 놓는다.

```powershell
py -B scripts/trainer_art_gen/production.py
py -B scripts/trainer_art_gen/roster_sheet.py
py -3 tests/trainer-images.py
```

시트 기본 글꼴은 맑은 고딕이다. 다른 환경에서는 `roster_sheet.py --regular 보통글꼴파일 --bold 굵은글꼴파일`로 한글 글꼴을 지정한다. 패널 인트로 캡처는 기존 `tests/panel-ui.py`의 실제 인트로 프레임이다. 임시 출력 폴더를 `PANEL_SHOTS`로 지정하면 `battle-intro-light.png`와 `battle-intro-dark.png`를 다시 촬영할 수 있다.

## Desk 작업자용 에셋

원본 좌표계는 64×96, 공통 발 기준선은 y=88(배타적)이다. 중앙 정렬한 인물의 실제 높이는 최대 78도트다. 480×480 무대에서 정수 2배로 그리면 최대 156px다. 포즈끼리 같은 팔레트를 쓰고, 경계에 한 픽셀 잉크선을 남겼다. 머리 부근은 중심 샘플로 작은 명암을 복구하고, 눈동자·장식에서 필요한 좌표를 따로 찍었다. [수동 픽셀 보정](desk-retouch.json)

- **그림 선택**. 리그 ID는 `league[id].files[pose]`다. 직업은 `jobs[id].files[pose]`의 `{variant}`를 치환한다. 같은 직업명 또는 `previousNames`를 찾은 뒤 이름, 상대 ID, 직업 ID 중 처음 있는 문자열을 사용한다. 유니코드 코드포인트마다 FNV-1a 32비트 누산값에 XOR하고 16777619를 곱한 뒤 최종 부호 없는 값을 3으로 나눈 나머지가 변형 번호다. 초깃값은 2166136261이다. 직업의 패배 표시는 대기 자세다. [실제 패널 조회](../../panel/trainer-art.js)
- **PNG 입력**. 패널의 상대 경로 앞에 매니페스트의 `desk.base`를 붙이면 공통 캔버스의 RGBA PNG가 된다. 알파는 0 또는 255다. [통합 매니페스트](../../data/trainer-art.json)
- **플래시 입력**. `sprites/trainers/desk/trainers.bin`은 기존 장식 아틀라스와 같은 레코드 형식이다. `desk.frames[상대경로].offset`부터 4바이트 너비·높이·0·0, 행 우선 리틀엔디언 RGB565 평면, A8 평면, 4바이트 정렬 패딩이 이어진다. 포즈별 투명 바깥 여백을 잘랐다. `x`, `y`가 64×96 캔버스에서 잘린 그림의 왼쪽 위 좌표다. 표시 시 이 좌표에도 같은 배율을 곱한다. 동료 포켓몬의 전송 캐시는 최대 80×80을 허용하므로 64×96 전체 레코드를 보내는 경로에는 별도의 처리 선택이 필요하다. 이번 작업의 아틀라스는 정적 장식 형식에 맞췄다. [장식 인코더](../../desk/firmware/tools/ornaments.py) · [펌웨어의 RGB565A8 해석](../../desk/firmware/src/assets.cpp)

## 전설의 트레이너

숨겨진 도전자 존 폰 노이만은 남색 더블브레스트 정장에 자주색 넥타이를 맨 1950년대 수학자로 그렸다. 내장 ImageGen에 투명 배경의 전신 셀 일러스트 3포즈를 한 시트로 요청했다. 대기할 때는 보수표가 그려진 초록 수첩에 연필로 적고, 던질 때는 수첩을 팔에 끼고 데이터 캡슐을 던지며, 패배하면 미소를 지으며 고개를 숙인다. 시트에서 분리한 그림을 기존 기준선에 맞춘 후 패널·desk 팔레트와 아틀라스 제작 과정을 적용했다. 기존 294프레임 뒤에 대기·던지기·패배를 차례로 추가해 총 297프레임이 됐다. [수트와 수첩 디자인](../../data/legends.json) · [대기 포즈](../../sprites/trainers/legends/legend-von-neumann/idle.png)

10명의 이름, 소품과 의상 설명은 게임에서 읽는 명단의 `design`에 있다. 대기 포즈는 샘주 관장의 승인된 대기 이미지를 화풍 참조로 썼다. 각 인물의 던지기와 패배는 새로 생성한 해당 인물의 대기를 참조한다. 사토시 나카모토는 세 포즈 모두 후드 속 얼굴을 그리지 않았다. [인물별 디자인](../../data/legends.json) · [생성 기록](legend-production-log.json) · [10명 미리보기](../../docs/media/preview/trainers-legends.png)

```powershell
py -B scripts/trainer_art_gen/prompt.py legend-hopper throw
py -B scripts/trainer_art_gen/production.py --source 원화폴더 --group legends
py -B scripts/trainer_art_gen/production.py
py -B scripts/trainer_art_gen/roster_sheet.py
py -3 tests/trainer-images.py
```

입력 파일 이름은 `<인물ID>-<포즈>.png`다. 패널과 desk는 `legends[id].files[pose]`를 사용한다. 새 프레임 30개는 기존 아틀라스 끝에 추가되어 인덱스 255–284를 쓴다. desk에서 안경테와 눈동자가 겹친 토발즈·게이츠·리치의 네 포즈를 16도트 보정했다.

## 어나니머스 요원

세 외형을 행으로, 대기·던지기·패배 포즈를 열로 배치했다. `py -3 scripts/trainer_art_gen/roster_sheet.py --group anonymous`로 다시 만든다. [어나니머스 요원 9포즈 시트](../../docs/media/preview/trainers-anonymous.png)

패널 화면은 `PANEL_SHOTS`에 임시 폴더를 지정하고 `py -3 tests/panel-ui.py`를 실행해 촬영한다. `anonymous-{ambush,party,buddy,opponent,key}-{light,dark}.png` 열 장을 `docs/media/preview/`에 복사하면 된다. [패널 화면 예시](../../README.md#어나니머스)

코드네임을 FNV-1a로 계산해 가면 세 외형 중 하나를 고른다. 외형마다 대기·던지기·패배를 한 장씩 사용한다. 샘주 대기를 참조해 세 외형을 만들고, 후속 포즈는 같은 외형의 대기를 참조했다. `production.py --source 원화폴더 --group anonymous`로 원본 `anonymous-v0-idle.png` 등의 9장을 가져온다. 펌웨어 0.8.0의 아틀라스는 294프레임, 2,871,760바이트이며 요원 9포즈(285~293번)가 마지막 86,864바이트를 쓴다. [호출별 프롬프트·참조·시간](anonymous-production-log.json)

## 직업·리그 최초 제작 결과

본 제작에서 250회 호출했다. 새로 필요한 포즈가 245장이고, 던지기 5장을 한 번씩 다시 그렸다. 승인된 시안 10장을 더해 최종 255장을 채택했다. 첫 호출부터 마지막 결과까지 1시간 28분 37초, 대기열을 포함한 호출별 중앙값은 106.6초다. 동시 호출의 소요 시간을 개별 합산하면 9시간 40분 20초다. 앞선 시안의 생성 시간은 별도로 5분 38초였다. [본 제작 호출별 시간·참조](production-log.json) · [시안 기록](generation-log.json)

| 다시 그린 던지기 | 1차에서 발견한 차이 | 채택 결과 |
| --- | --- | --- |
| 데브옵스 v0 | 접이식 배포 케이스가 팔 뒤로 사라졌다. | 구름 화살표가 보이도록 반대팔로 케이스를 안았다. |
| 머신러닝 v1·v2 | 어깨 가방만 보이고 손에 들던 격자 도표가 사라졌다. | 가방과 별개로 도표의 앞면을 들어 보인다. |
| 알고리즘 대회 v0·v1 | 메모지는 남았지만 모래시계가 사라졌다. | 메모지를 겨드랑이에 대고 모래시계와 캡슐을 한 손씩 들었다. |

표정과 머리, 의상, 소품을 인물별로 비교했다. 접힌 노트북의 화면, 보드의 칸 배치, 옷의 작은 접힘은 자세에 따라 달라진다. desk에서는 눈과 배지·장식이 같은 색으로 뭉치는 부분을 50프레임, 206도트에서 수동 보정했다. 2배 표시 시 인물의 실측 높이는 252장이 156px, 3장이 154px다.

| 용량 측정 대상 | 개수 | 바이트 |
| --- | ---: | ---: |
| 채택한 크로마키 원화 PNG (로컬 보관) | 255 | 413,405,631 |
| 교체한 원화 PNG (로컬 보관) | 5 | 8,248,608 |
| 저장소의 무손실 WebP 마스터 | 255 | 18,408,068 |
| 패널 PNG | 255 | 7,771,193 |
| desk 제작용 PNG | 255 | 1,042,553 |
| desk 플래시용 아틀라스 | 1 | 2,510,264 |
| 대표 시트 3장과 패널 인트로 2장 | 5 | 1,736,740 |

통합 브랜치 `2961ddb`의 추적 파일과 비교한 체크아웃 순증가는 약 31.45MB다. 1MB를 1,000,000바이트로 잡았다. 기존 플래시 사용량 2.04MB에 아틀라스를 한 벌 포함하면 약 **4.55MB / 6.55MB**로 추정되며 약 **2.00MB**가 남는다. 실제 펌웨어 빌드에서 추가할 조회 테이블과 코드 크기는 후속 연동에서 측정한다. 255개 레코드의 두 픽셀 평면, 좌표와 정렬 패딩을 전체 PNG와 대조하는 검사를 제공한다. [아틀라스 검증](../../tests/trainer-images.py)

검증에서 `npm run typecheck`, `npm test` 262개, `tests/panel-ui.py`, `tests/trainer-images.py`가 통과했다. 36직업의 72개 선호 타입 조합마다 레벨 10·20·30·50에서 실제 일일 상대를 생성해 세 슬롯의 타입, 중복, 최소 레벨을 대조했다. 저장된 마스터만으로 다시 빌드해도 패널 PNG, desk PNG, 아틀라스와 매니페스트가 바이트 단위로 일치했다.
