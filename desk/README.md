# 포케데스크

4인치 Guition ESP32-S3-4848S040을 USB로 PC 옆에 두면 동행이 창가에 자리를 잡습니다. 에이전트가 일을 시작하면 파티 친구들이 노트북을 펴고, 야생 포켓몬이 찾아오면 화면에서 볼을 골라 던질 수 있습니다. 진행과 저장은 Orca 워커가 맡습니다.

## 다섯 페이지와 설정 둘러보기

<p align="center"><img src="screenshots/idle-day.png" width="360" alt="창가 러그 위에 앉은 피카츄와 아래쪽 페이지 단추"></p>

화면을 좌우로 밀거나 아래의 도트 아이콘을 누르세요. 왼쪽부터 **집(창가), 시계, 노트북(작업실), 볼(파티), 수첩, 톱니바퀴(설정)** 순서입니다. 선택한 방의 아이콘에는 녹색 테두리판이 생깁니다. 단추마다 80 × 44픽셀의 터치 영역이 있습니다. 손가락을 따라 옆방이 보이고, 놓으면 가까운 쪽으로 부드럽게 붙습니다. 살짝 움직였다가 놓은 손짓도 쓰다듬기나 투구와 구분합니다.

<p align="center"><img src="media/swipe.gif" width="240" alt="손가락을 따라 창가와 시계 마루가 함께 보이는 스와이프"></p>

### 창가와 날씨

동행을 톡 건드리면 손끝에서 하트가 떠오릅니다. 해가 지면 천장등이 켜지고 창 너머로 안개가 차오르거나 비와 눈이 내립니다.

<p align="center"><img src="media/idle.gif" width="240" alt="러그에서 숨을 고르는 피카츄와 머그잔의 김"> <img src="media/pet.gif" width="240" alt="쓰다듬자 뛰어오르며 하트로 답하는 피카츄"></p>
<p align="center"><img src="screenshots/idle-dusk.png" width="192" alt="노을이 비치는 창가"> <img src="screenshots/idle-night.png" width="192" alt="천장등을 켠 밤의 창가"></p>
<p align="center"><img src="screenshots/idle-fog.png" width="156" alt="언덕에 안개가 깔린 밤"> <img src="screenshots/idle-rain.png" width="156" alt="빗줄기가 보이는 밤"> <img src="screenshots/idle-snow.png" width="156" alt="눈이 쌓인 밤"></p>

<p align="center"><img src="media/idle-sleep.gif" width="240" alt="잠이 든 피카츄 곁에 Zzz가 떠오르는 밤"></p>

### 시계 마루

큰 숫자 사이에서 두 점이 초를 셉니다. 오른쪽 위 작은 명패에는 시간대와 날씨가 보입니다. 뒤쪽 창가와 앞쪽 바닥으로 파티 친구들이 서로 다른 보폭으로 지나갑니다. 잠깐 손을 흔들거나 폴짝 뛰기도 합니다. 밤에는 발걸음이 느려지고 몇몇 친구는 눕습니다. 창가와 시계 중 마지막으로 직접 고른 방을 귀가할 곳으로 기억합니다. 촬영용 시계 장면은 낮 14:24와 밤 23:07에서 시작합니다. 실사용 시각은 PC를 따릅니다.

<p align="center"><img src="media/clock.gif" width="240" alt="시계 아래에서 좌우로 걷고 손을 흔드는 파티 친구들"></p>
<p align="center"><img src="screenshots/clock-day.png" width="192" alt="햇살이 드는 시계 마루"> <img src="screenshots/clock-night.png" width="192" alt="달빛 아래에서 쉬는 친구와 시계"></p>

### 친구들의 작업실

에이전트가 일을 시작하면 작업실을 엽니다. 친구마다 노트북과 작은 명패가 있고, 도움을 기다리는 친구가 손을 듭니다. 일이 끝난 뒤 직접 작업실을 열면 쉬고 있는 친구를 만날 수 있습니다.

터미널 친구가 손을 들거나 실패해서 시무룩할 때 보드에서 그 친구를 톡 누르세요. 친구가 살짝 뛰고 PC에서 Orca 창이 앞으로 나오며 해당 터미널 탭이 열립니다.

<p align="center"><img src="screenshots/work-1.png" width="156" alt="한 친구가 앉은 작업실"> <img src="screenshots/work-3.png" width="156" alt="세 친구가 나란히 일하는 작업실"> <img src="screenshots/work-6.png" width="156" alt="여섯 친구의 얼굴과 책상 명패"></p>
<p align="center"><img src="media/workshop.gif" width="240" alt="작업과 입력 대기, 기쁨과 휴식이 함께 보이는 여섯 친구"> <img src="media/workshop-home.gif" width="240" alt="작업실에서 창가 방으로 돌아가는 전환"></p>
<p align="center"><img src="screenshots/state-waiting-input.png" width="156" alt="도움을 부르는 친구"> <img src="screenshots/state-failed.png" width="156" alt="구름 아래 시무룩한 친구"> <img src="screenshots/work-quiet.png" width="156" alt="조용한 작업실에서 쉬는 동행"></p>

수동으로 페이지를 바꾸면 **2분** 동안 그 페이지에 머뭅니다. 그사이에 새로 입력을 기다리는 친구가 생기면 배너가 나타납니다. 배너를 눌러 바로 찾아가거나, 계속 기다리고 있으면 4.5초 뒤 작업실로 이동합니다. 기존 대기를 이미 보고 다른 페이지를 골랐다면 선택을 존중합니다.

### 파티와 오늘의 수첩

포즈마다 투명 여백을 잘라 발을 한 줄에 맞추고, 같은 페이지에 있는 친구들의 몸 높이를 비슷하게 맞춥니다. 모의 파티 여섯 종은 아홉 동작 행마다 가장 큰 자세가 34도트(패널 68픽셀)입니다. 긴 몸과 꼬리는 가로 공간 안에 들어오도록 비율을 유지합니다. 파티에서는 친구를 눌러 레벨과 친밀도, 이로치를 확인할 수 있습니다. 수첩을 펼치면 날짜·날씨, 리서치 세 가지와 진행도, 오늘 잡은 친구와 적립한 P, 다음 만남의 힌트와 최근 소식을 읽을 수 있습니다.

<p align="center"><img src="screenshots/party.png" width="156" alt="여섯 파티 친구의 이름과 친밀도"> <img src="screenshots/party-detail.png" width="156" alt="피카츄의 상세 카드"> <img src="screenshots/today.png" width="156" alt="리서치 진행도를 손으로 써 놓은 오늘의 수첩"></p>

### 풀숲의 손님과 달빛 쉼터

야생 손님은 배너로 먼저 인사하고 1.25초 뒤 풀숲으로 들어옵니다. 배너를 누르면 바로 만날 수 있습니다. 조우가 끝나면 앞서 보던 페이지로 돌아갑니다. USB 연결이 끊긴 동안에는 잠만보와 시계가 책상을 지킵니다.

<p align="center"><img src="screenshots/wild-normal.png" width="156" alt="일반 이브이의 야생 조우"> <img src="screenshots/wild.png" width="156" alt="반짝이는 이로치 이브이"> <img src="screenshots/throw-result.png" width="156" alt="모의 투구로 이브이를 잡은 직후"></p>
<p align="center"><img src="media/wild-shiny.gif" width="240" alt="이로치 이브이가 풀숲에 뛰어드는 순간"> <img src="media/throw.gif" width="240" alt="모의 볼이 날아가 흔들린 뒤 포획 결과가 나타나는 모습"></p>
<p align="center"><img src="screenshots/disconnected.png" width="240" alt="달빛이 드는 창가에서 PC 연결을 기다리는 잠만보"></p>

자동 포획을 쓰려면 PC 탐험 상단의 **자동**을 켜세요. 워커가 볼을 쓰면 같은 야생 손님을 보고 있던 장비에서도 그 볼이 흔들리고 포획·도주·실패 결과가 재생됩니다. 판정과 재고 차감은 워커가 한 번 처리합니다. 장비에서 직접 던진 볼은 터치에 이어 결과를 보여 주고, 자동 모드는 마스터볼을 쓰지 않습니다. [워커가 던진 슈퍼볼의 흔들림](screenshots/preview-auto-catch.png) · [자동 포획 규칙](../README.md#탐험과-자동-포획)

### PC 배틀 중계

PC 패널에서 배틀을 시작하면 장비가 화면을 깨우고 보던 방에서 배틀 중계로 자동 전환합니다. 위쪽은 상대 포켓몬, 아래쪽은 내 포켓몬입니다. 두 HP 바와 남은 포켓몬을 나타내는 몬스터볼, 필살기 게이지, 마지막 행동을 확인할 수 있습니다.

화면이 열리면 상대 트레이너가 도트 모습으로 등장해 승부를 걸고 볼을 던집니다. 상대와 내 포켓몬이 차례로 등장할 때 각자의 HP 명패가 따라옵니다. 승부가 끝나면 상대가 돌아와 결과에 맞는 대사를 합니다. 관장·사천왕·챔피언에게 이기면 상대의 패배 포즈도 볼 수 있습니다.

친구 배틀에서는 친구가 고른 모습과 이름, 인사와 승패 대사가 나옵니다. **펌웨어 0.9.0**부터 오른쪽 위 막대가 행동 선택 30초와 교체 선택 15초를 세며, 10초가 남으면 붉은색으로 바뀝니다. 이전 USB 프로토콜 v3 펌웨어에서도 친구 배틀은 중계되며 시간 막대는 표시되지 않습니다. 시간이 초과되면 누구의 시간이 끝났는지 아래의 배틀 자막에 표시합니다.

<p align="center"><img src="media/battle-intro.gif" width="240" alt="샘주 관장이 볼을 던지고 양쪽 포켓몬과 HP 명패가 차례로 등장하는 장면"> <img src="screenshots/preview-battle-trainer-win.png" width="240" alt="승부를 마치고 다시 등장해 대사를 하는 샘주 관장"></p>

[정지 화면으로 트레이너 입장 보기](screenshots/preview-battle-intro.png)

펌웨어 0.15.0에서는 메가진화하는 쪽이 잠깐 빛나며 모습과 이름이 함께 바뀝니다. 내 포켓몬은 메가폼의 뒷모습, 전설 트레이너의 대표 포켓몬은 앞모습으로 표시합니다. 48개 폼 모두 이로치 도트가 있습니다. [리자몽X와 레쿠쟈](media/mega-charizard-x.gif) · [이로치 리자몽Y와 갸라도스](media/mega-charizard-y.gif) · [루카리오와 팬텀](media/mega-lucario.gif)

포켓몬이 볼에서 나온 뒤 공격자가 앞으로 뛰어듭니다. 불꽃·물방울·잎·번개·결정·링·베기·별을 18타입의 색으로 그립니다. 맞은 쪽이 하얗게 번쩍이면 데미지 숫자가 떠오르고 HP 바의 잔상이 따라 줄어듭니다. 급소와 상성은 게이지 아래에, 행동 자막은 맨 아래에 한 줄씩 나타납니다. 방어와 버티기에는 보호막이, 필살기에는 줄무늬 컷인이 뜹니다. 교체할 때는 볼로 회수하고, 기절한 포켓몬은 아래로 가라앉습니다.

배틀 중계는 **표시 전용**입니다. 기술·교체·자동 전투는 PC 패널에서 조작하세요. 한 턴의 연출은 2~3.75초이며 새 턴이 오면 직전 턴의 최종 HP에서 이어 갑니다. 승패 연출이 끝나면 결과를 **3.5초** 보여 준 뒤 원래 방으로 돌아갑니다. [PC 배틀 규칙](../README.md#배틀) · [배틀 연출 코드](firmware/src/battle_fx.cpp)

<p align="center"><img src="media/battle-turn.gif" width="240" alt="PC용 LVGL로 렌더링한 공격, 교체, 필살기와 승리 연속 화면"></p>
<p align="center"><img src="screenshots/preview-battle-attack.png" width="150" alt="피카츄의 전기 공격"> <img src="screenshots/preview-battle-super.png" width="150" alt="효과가 굉장한 물 공격과 HP 잔상"> <img src="screenshots/preview-battle-ultimate.png" width="150" alt="꼬부기의 필살기 컷인"></p>
<p align="center"><img src="screenshots/preview-battle-faint.png" width="150" alt="가라앉는 파이리"> <img src="screenshots/preview-battle-won.png" width="150" alt="승리 색종이"> <img src="screenshots/preview-battle-lost.png" width="150" alt="패배 결과"></p>

### 어나니머스 습격과 복호화

펌웨어 0.11.0부터 습격 알림에 요원의 칭호와 이름, 남은 시간, 승리 상금, 만료 손실 상한이 나타납니다. PC에서 **맞서기**를 선택하면 데스크에 요원의 대기·던지기 포즈가 이어집니다. 승리하면 요원의 패배 포즈 아래에 받은 상금과 탈취한 좌표가 나옵니다. 상대 팀으로 나온 내 포켓몬은 원래 모습과 이름을 쓰며 **원래 트레이너: 나** 이름표가 붙습니다.

| 말단 요원 | 요원 | 간부 |
| --- | --- | --- |
| <img src="screenshots/preview-anonymous-alert.png" alt="승리 상금 60P, 만료 손실 최대 50P" width="156"> | <img src="screenshots/preview-anonymous-alert-mid.png" alt="승리 상금 150P, 만료 손실 최대 100P" width="156"> | <img src="screenshots/preview-anonymous-alert-high.png" alt="승리 상금 300P, 만료 손실 최대 150P" width="156"> |

| 요원 등장 | 상대 팀의 내 포켓몬 | 간부전 승리 |
| --- | --- | --- |
| <img src="screenshots/preview-anonymous-intro.png" alt="요원이 배틀을 시작하는 포즈" width="156"> | <img src="screenshots/preview-anonymous-hostage.png" alt="상대 포켓몬에 붙은 원래 트레이너 이름표" width="156"> | <img src="screenshots/preview-anonymous-won.png" alt="상금 300P와 탈취한 좌표를 표시한 승리 자막" width="156"> |

암호화된 동행은 원래 스프라이트가 큰 색 블록으로 갈라지고, 말풍선에는 잡음이 뜹니다. 재대결에서 이기거나 PC에서 복호화 키를 사면 색과 모습이 돌아옵니다. 키를 샀을 때는 지불한 가격과 돌아온 포켓몬의 이름도 표시합니다.

| 암호화된 동행 | 복호화한 동행과 영수증 |
| --- | --- |
| <img src="screenshots/preview-encrypted-buddy.png" alt="블록 색과 위치가 깨진 동행" width="200"> | <img src="screenshots/preview-anonymous-decrypted.png" alt="복호화 키 190P 영수증과 원래 모습의 피카츄" width="200"> |

### 시즌 장식

창가와 시계 마루에는 봄꽃, 해바라기, 단풍잎, 눈송이가 계절에 맞춰 나타납니다. 이벤트 기간에는 같은 방에 명절 장식이 더해집니다. 아래는 PC에서 펌웨어의 LVGL 화면을 렌더링한 미리보기입니다. [시즌 이벤트 달력](../README.md#시즌-이벤트)

크리스마스에는 실제 날씨와 관계없이 두 방 창밖의 눈 덮인 산장에 눈이 내립니다. 리스 아래에는 양말을 걸고, 동행은 빨간 리본을 맨 선물을 들고 다닙니다. 해가 지면 트리의 전구가 벽과 마룻바닥을 주황빛으로 비춥니다. PC의 현지 날짜가 12월 24일이나 25일이면 눈이 더 많이 내리고 꼭대기 별이 더 밝게 빛납니다. [밤의 창가](screenshots/preview-idle-christmas-night.png) · [밤의 시계 마루](screenshots/preview-clock-christmas-night.png)

<table align="center">
  <tr>
    <td align="center"><img src="screenshots/preview-idle-christmas.png" width="156" alt="눈 내리는 산장 창가에서 선물을 든 피카츄와 커다란 크리스마스 트리"><br>크리스마스</td>
    <td align="center"><img src="screenshots/preview-idle-new-year.png" width="156" alt="새해 불꽃이 터지는 창문과 3·2·1 깃발"><br>새해맞이</td>
    <td align="center"><img src="screenshots/preview-idle-seollal.png" width="156" alt="방패연과 금빛 매듭을 단 복주머니"><br>설날</td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/preview-idle-cherry-blossom.png" width="156" alt="창틀에 걸친 벚꽃 가지와 흩날리는 꽃잎"><br>벚꽃 산책</td>
    <td align="center"><img src="screenshots/preview-idle-summer-sea.png" width="156" alt="줄무늬 튜브와 조개껍데기, 불가사리"><br>여름 바다</td>
    <td align="center"><img src="screenshots/preview-idle-chilseok.png" width="156" alt="은하수의 두 별 사이로 까치가 잇는 오작교와 별에 매단 소원 쪽지"><br>칠월칠석</td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/preview-idle-chuseok.png" width="156" alt="토끼 무늬 보름달과 솔잎 위 삼색 송편"><br>추석</td>
    <td align="center"><img src="screenshots/preview-idle-halloween.png" width="156" alt="웃는 호박등과 창밖의 박쥐 한 쌍"><br>할로윈</td>
    <td align="center"><img src="screenshots/preview-clock-christmas.png" width="156" alt="눈 쌓인 창틀 아래의 시계와 트리 곁에서 노는 친구들"><br>크리스마스 · 시계 마루</td>
  </tr>
</table>

### 기기 설정

**조명**에서 기본 밝기와 야간 밝기를 각각 10–100%로 조절합니다. 야간 조명은 기본 23:00–07:00에 켜지며 시작과 끝은 30분씩 조정합니다. 두 시각이 같으면 하루 종일 야간 밝기를 씁니다. **생활**에서 자동 장면 이동, 돌아올 방, 시계 형식을 바꿀 수 있습니다. 자동 이동을 끄면 소식 배너를 눌러 직접 방문합니다. 화면 끄기는 기본 해제이고, 3·10·30분 중 하나를 고를 수 있습니다. 꺼진 화면은 첫 터치나 새 야생·도움 요청으로 켜집니다. **정보**에는 펌웨어 버전, PC 연결 상태와 USB 포트가 보입니다.

<p align="center"><img src="screenshots/settings.png" width="156" alt="기본·야간 밝기와 조명 시간"> <img src="screenshots/settings-life.png" width="156" alt="시계 표시와 화면 끄기 옵션"> <img src="screenshots/settings-info.png" width="156" alt="포케데스크 버전과 프로토콜이 보이는 PC 미리보기"></p>

위 설정 화면은 PC용 LVGL로 촬영했습니다. 펌웨어 버전은 [version.txt](firmware/version.txt)에 기록합니다. 빌드할 때 Git 커밋의 짧은 해시를 붙여 정보 화면과 USB 식별 응답에 같은 값(예: `v0.11.0 (abc1234)`)을 표시합니다. 정보 화면에서 USB 프로토콜 버전도 확인할 수 있습니다. 펌웨어 릴리스 태그는 `desk-fw-vX.Y.Z`, 플러그인 릴리스 태그는 `vX.Y.Z`를 사용합니다.

기존 5 kHz에서는 야간 듀티 64에서 화면이 꺼진 듯 보였습니다. 이 보드를 160 Hz로 점검했을 때 사용자는 마지막 단계인 듀티 32에서도 숫자를 뚜렷하게 읽을 수 있었습니다. 이 값에 맞춰 주간과 야간 모두 10–100% 슬라이더를 듀티 32–255의 제곱 곡선에 대응시킵니다. 기본 야간 25%는 듀티 38, 주간 75%는 148이며, 절전으로 화면이 꺼지면 0입니다. 저장된 밝기 백분율에도 같은 곡선이 적용됩니다. [야간 경계·슬라이더·절전 측정](screenshots/display-check.json)

### 눈으로 최저 밝기 찾기

보드를 보는 사람이 있는 상태에서 저장소 루트에서 실행하세요.

```powershell
node desk/bridge/main.mjs --backlight-sweep --port COM8
```

기기와 터미널에 255, 224, 192, 160, 128, 112, 96, 80, 64, 48, 32가 4초씩 표시됩니다. 화면에서 안정적으로 읽을 수 있었던 마지막 숫자와 주파수를 기록하세요. 비교하려면 같은 명령에 `--hz 1000`을 붙이세요. 160·1000·2000·5000·20000 Hz를 지원합니다. PNG에는 그림만 담기므로 실제 밝기는 패널에서 확인합니다. [보드에서 캡처한 점검 화면](screenshots/backlight-sweep.png) · [최저 밝기 설정](screenshots/settings-low.png)

종료하거나 Ctrl+C를 누르면 원래 조명이 돌아옵니다. PC와의 통신이 끊기면 마지막 단계에서 7초 뒤에 보드가 현재 시각에 맞는 밝기를 자동 복원합니다. 점검 중에는 게임과 저장된 설정을 건드리지 않습니다. 다른 보드에서 하한을 보정할 때는 `BacklightFloor` 한 곳을 수정해 다시 플래시합니다. [하한 설정](firmware/include/desk_settings.h)

GPIO38은 HIGH에서 켜지며 이 펌웨어에서는 LEDC 채널 0을 단독 사용합니다. ESPHome의 같은 보드 설정은 150 Hz, Espressif의 보드 설정은 1 kHz입니다. 일부 보드가 높은 주파수에서 어두워진다는 사례에 따라 기존 8비트 해상도로 구동할 수 있는 160 Hz를 기본값으로 정했습니다. [ESPHome 보드 설정](https://devices.esphome.io/devices/guition-esp32-s3-4848s040/) · [Espressif 보드 정의](https://github.com/esp-arduino-libs/ESP32_Display_Panel/blob/master/src/board/supported/jingcai/BOARD_JINGCAI_ESP32_4848S040C_I_Y_3.h) · [동일 모델의 저주파 구동 사례](https://github.com/jtenniswood/espcontrol/blob/main/devices/guition-esp32-s3-4848s040/device/device.yaml)

긴 이름과 대사도 같은 글꼴로 조판합니다. [날뛰는우레와 두 줄 대사](screenshots/idle-long.png)

## 3D 프린트와 조립

4인치 480×480 Guition ESP32-S3-4848S040 보드를 카트리지에 넣고, 고정 독 또는 각도 조절 독에 세웁니다. USB 연결 후 아래 순서로 펌웨어를 올리세요. [제품 렌더 모음](../docs/media/pokedesk/Preview.webp)

| 출력 파일 | 구성과 저장 설정 |
| --- | --- |
| [카트리지](hardware/models/A-Cartridge.3mf) | 보드 본체 `Cartridge`. PLA, 0.20mm. 프로젝트 기본값은 서포트 꺼짐이고 객체에서 켜짐으로 지정합니다. |
| [고정 독](hardware/models/B-Dock.3mf) | `Weighted-dock`과 `Screen-bezel`, `Scanner-lens`, `Ball-emblem`, `Cross-key`, `Weight-gate` 여섯 객체. |
| [각도 조절 독](hardware/models/Adjustable-Dock.3mf) | `Angle-dock` 받침과 `Angle-backrest` 등받이. PETG, 0.20mm, 서포트 꺼짐. |

**3MF 모델 세 파일에는 CC BY-NC 4.0이 적용됩니다.** 출처를 표시하면 비영리 목적으로 출력·수정할 수 있으며, 상업적 판매는 허용되지 않습니다. 포켓몬 이름·스프라이트 등 관련 요소는 각 권리자의 것으로 이 허락의 적용 대상에서 제외됩니다. [모델 라이선스와 저작자 표기](hardware/models/LICENSE.md)

## 설치 및 플래시

이 PC에서는 Orca를 열고 펌웨어가 설치된 보드를 USB로 연결하면 됩니다. 새 보드에 설치하거나 버전을 올릴 때는 Windows 장치 관리자에서 CH340의 COM 번호를 확인하세요. 아래의 `COMx`를 그 번호(예: `COM8`)로 바꿔 저장소 루트에서 실행합니다. 업로더는 PlatformIO Core를 사용하며 보드의 기존 앱을 교체합니다. Python 3과 Pillow는 동행 그림을 USB용 도트로 변환할 때 사용합니다.

```powershell
py -m pip install Pillow
node desk/bridge/flash.mjs --upload-port COMx
```

보드 없이 펌웨어만 빌드하려면 저장소 루트에서 `pio run --project-dir desk/firmware -e guition`을 실행하세요.

Arduino-ESP32와 Arduino_GFX가 ST7701S 초기화 및 RGB 프레임버퍼를 맡고, LVGL 9.2가 한글 조판·투명 스프라이트·변경 영역 다시 그리기를 맡습니다. 240 × 240 도트 한 칸을 실제 패널의 2 × 2 픽셀로 확장합니다. 작은 표정과 한글의 모서리를 선명하게 유지하고 여섯 자리를 동시에 그릴 수 있습니다. 플래시는 16 MB QIO, PSRAM은 OPI이며 펌웨어에 Galmuri 한글 글꼴 부분집합과 배경이 들어 있습니다.

펌웨어 0.15.0 개발 빌드의 `firmware.bin`은 4,927,008바이트로, 0.14.0보다 304바이트 커졌습니다. 16MB 플래시의 `default_16MB.csv`에서 앱 슬롯 하나는 6,553,600바이트(6.25MiB)이며, 1,626,592바이트가 남습니다. 메가폼 그림 880,228바이트는 PC 번들에 저장하고 필요한 줄만 USB로 전송해 장비의 PSRAM에 캐시합니다. [파티션과 업로드 설정](firmware/platformio.ini) · [플러그인·펌웨어 변경 이력](../CHANGELOG.md)

RGB565A8 트레이너 아틀라스에는 294프레임이 들어 있으며 크기는 2,871,760바이트입니다. 0~284번은 직업·리그·전설의 트레이너가 씁니다. 마지막 86,864바이트인 285~293번에는 어나니머스 세 외형의 대기·던지기·패배 포즈가 들어 있습니다. 펌웨어는 플래시에서 현재 포즈를 읽습니다. [트레이너 아트 형식](../scripts/trainer_art_gen/README.md) · [요원 9포즈 시트](../docs/media/preview/trainers-anonymous.png)

| 연결 | GPIO |
|---|---|
| ST7701S 제어 CS / SCK / SDA | 39 / 48 / 47 |
| DE / VSYNC / HSYNC / PCLK | 18 / 17 / 16 / 21 |
| R0–4, G0–5, B0–4 | 11·12·13·14·0 / 8·20·3·46·9·10 / 4·5·6·7·15 |
| 백라이트 | 38, LEDC PWM 160 Hz, 8비트, HIGH에서 켜짐 |
| GT911 SDA / SCL | 19 / 45, 400 kHz |

Arduino_GFX의 Guition 86BOX용 `st7701_type9_init_operations`와 RGB 타이밍을 사용합니다. GT911의 두 주소 0x5D와 0x14를 검사하고 제품 ID를 읽습니다. [Arduino_GFX 보드 정의](https://github.com/moononournation/Arduino_GFX/blob/master/examples/PDQgraphicstest/Arduino_GFX_dev_device.h) · [Espressif의 Jingcai 보드 설정](https://github.com/esp-arduino-libs/ESP32_Display_Panel/blob/master/src/board/supported/jingcai/BOARD_JINGCAI_ESP32_4848S040C_I_Y_3.h)

## 실제 도감 연결

승인된 플러그인 워커가 시작될 때 같은 프로세스에서 USB 브리지를 한 번 엽니다. 약 1.7초마다 CH340(`1A86:7523`)을 찾아 펌웨어의 식별 응답을 확인합니다. 보드가 없으면 조용히 기다리고 USB를 다시 꽂으면 자동 연결합니다. 워커가 종료되거나 재시작되면 기존 포트와 타이머를 정리합니다. 이 방식은 도감 상태와 터치를 같은 워커의 함수로 전달하고, 별도의 터미널이나 상주 프로그램을 띄울 필요가 없습니다. Windows x64용 Node 시리얼 모듈을 플러그인에 포함했습니다. 다른 운영체제는 아래 개발용 의존성을 설치하세요.

작업실에서 터미널을 여는 기능은 Orca의 `workspace:write` 권한을 사용합니다. 개발 폴더를 불러오거나 권한 변경 후 연결 상태를 확인할 때 다음 명령을 쓸 수 있습니다.

```powershell
orca plugin dev load . --json
orca plugin dev request . desk.device --json
orca plugin logs local.pokemon --json
```

첫 명령이 `approval_required`를 반환하면 권한을 읽고 그 응답의 `error.data.command`를 실행합니다. `desk.device`에는 연결 여부, 펌웨어 버전, 프로토콜, 현재 장면 및 누락된 그림 수가 표시됩니다. 프로토콜이 다르면 플러그인 로그에 “포케데스크 펌웨어를 업데이트하세요”가 표시됩니다.

펌웨어와 브리지를 함께 업데이트한 뒤 이전 USB 코드가 남아 있으면 `orca plugin restart local.pokemon --json`으로 워커를 다시 시작하세요. 현재 설치에서는 재시작 후 COM8 연결을 확인했습니다. [자동 연결과 포트 인계 기록](screenshots/auto-connect.json)

브리지는 약 1.25초마다 도감을 확인합니다. 자동 이동은 야생 손님과 작업실 소식을 따라가며, 일이 끝나면 창가로 돌아옵니다. 한 작업실에 최대 여섯 친구가 앉습니다. 입력을 기다리거나 일하는 친구부터 자리를 배정하고, 친구 수가 부족하면 파티를 순환합니다. 책상 앞면의 작은 명패에서 담당 에이전트 종류를 읽을 수 있습니다. 연결이 끊기면 약 6.5초 후 잠만보가 나타납니다.

| 에이전트 상태 | 화면에서 보내는 시간 |
|---|---|
| 작업 중 · 입력 대기 | 상태가 바뀔 때까지 계속 보입니다. 권한 승인이나 질문에 대한 답을 기다리는 친구는 손을 듭니다. |
| 완료 · 실패, 다른 친구가 계속 작업 중 | 상태 변경 시각부터 75초 동안 기뻐하거나 시무룩해합니다. 이어서 15초간 휴식하고 90초가 되면 자리를 떠납니다. |
| 마지막 작업 종료 | 함께 5초간 인사하고 3초간 쉬다가 창가로 전환합니다. 오래된 완료 터미널만 있는 상태에서 새로 연결하면 곧바로 창가를 보여 줍니다. |
| 이전 스냅샷에서 휴식(`idle`)으로 표시된 친구 | 동료가 작업 중인 동안 상태 변경 후 최대 15초간 보입니다. |

창가와 작업실 모두 저녁이면 벽과 바닥이 노을빛으로 바뀝니다. 밤에는 천장등이 바닥 한쪽을 밝힙니다. 창밖으로 비가 길게 떨어지고, 눈이 내리면 언덕에 쌓입니다. 안개는 낮은 산등성이부터 겹겹이 차오릅니다. 나무 간판 옆에서 시간대와 날씨를 읽을 수 있습니다.

나무 간판 오른쪽의 시계는 PC 현지 시각을 설정에 따라 24시간제 또는 오전·오후로 표시합니다. 창가에는 날짜와 요일도 표시됩니다. 연결할 때와 이후 30초마다 시각을 맞추고, 그사이에는 보드가 직접 시간을 셉니다. 전력이 유지되면 잠만보의 방에서도 시계가 계속 갑니다. 전원을 완전히 끊었다 켜면 첫 연결까지 `--:--`가 보입니다.

창가의 동행을 톡 건드리면 뛰어오르며 하트를 띄웁니다. 이 반응은 화면 안에서 끝나므로 저장된 친밀도는 그대로입니다. 머그에서 김이 오르고, 창가의 잎과 먼지, 러그 위 발걸음이 천천히 움직입니다.

야생 화면 하단에서 원하는 볼을 고르고 **던지기**를 누르세요. 마스터볼은 한 번 더 확인합니다. PC와 패널에서 같은 조우를 다룰 때는 워커의 조우 ID와 실제 재고가 결과를 결정합니다.

동행 1,025종의 9행 아틀라스에서 현재 필요한 동작만 잘라 전송합니다. 장치용 격자에서 원본 자세 58,425칸의 크기와 불투명 픽셀을 검사했습니다. 좌우 걷기, 손 흔들기, 뛰기, 움츠리기, 잠자기, 앞걸음과 끄덕이기에 원본 프레임 시간을 씁니다. 같은 창가에서도 산책과 쓰다듬기에는 서로 다른 행을 부릅니다. 자세가 두 개뿐이거나 대기 자세를 복제한 행은 발걸음·기울기·호흡을 조금 크게 표현합니다. PC에는 이로치 전체 아틀라스가 없어 대기는 배포된 이로치 원화, 나머지 동작은 그 팔레트를 입힌 일반 아틀라스를 사용합니다.

## 모의 촬영과 실기 검증

Windows x64에서는 저장소에 포함된 USB 드라이버와 Node 내장 zlib만으로 `shot`과 조명 점검을 바로 실행할 수 있습니다. 브리지 개발 테스트나 다른 운영체제에서는 `npm.cmd ci --prefix desk/bridge`로 의존성을 먼저 설치하세요. 촬영 도구는 USB 포트를 단독으로 빌리고, 모의 모드는 플러그인에 게임 요청을 보내지 않습니다. 야생 화면의 투구 단추에는 ‘모의’가 표시되고 설정의 정보 탭에서 연결 모드를 확인할 수 있습니다. 실사용 브리지는 같은 연결에서 GT911이 직접 읽은 투구만 워커에 전달합니다. 개발 도구의 실제 도감 연결은 읽기 전용입니다. 종료하면 워커가 USB를 다시 엽니다. [USB 전송 규약](PROTOCOL.md) · [실제 투구 감사 메모](LIVE-THROW-AUDIT.md)

```powershell
node desk/bridge/main.mjs --mock --scene work-6
node desk/bridge/main.mjs --mock --scene battle-won
node desk/bridge/main.mjs --mock --scene battle-lost
node desk/bridge/main.mjs --mock --scene idle-christmas
node desk/bridge/main.mjs --mock --scene clock-christmas
node desk/bridge/main.mjs --mock --scene idle-christmas-dusk
node desk/bridge/main.mjs --mock --scene clock-christmas-night
node desk/bridge/main.mjs --mock --capture-all
node desk/bridge/main.mjs --mock --capture-motion
node desk/bridge/main.mjs --mock --check-navigation
node desk/bridge/main.mjs --mock --check-display
py desk/tools/make_gif.py desk/media/frames desk/media --batch
node desk/bridge/main.mjs --capture-live
```

`battle-won`과 `battle-lost`는 첫 조회부터 2.2초 간격으로 인트로, 네 번의 턴, 승패 결과를 재생합니다. 같은 장면을 다시 선택하면 처음부터 볼 수 있습니다.

친구 배틀의 입장·시간 초과·10초 경고·교체·승리 화면은 [PC 미리보기](tools/README.md#배틀-펌웨어의-pc-미리보기)에서 렌더링한 뒤 `node desk/tools/battle-preview/frames.mjs export-friend`로 `.orca/desk-shots/`에 저장할 수 있습니다.

이벤트 모의 장면은 `--scene idle-이벤트ID`로 창가를, `--scene clock-이벤트ID`로 시계 마루를 엽니다. 예를 들어 `idle-cherry-blossom`은 4월 5일 오후의 벚꽃을, `clock-new-year`는 12월 31일 자정 10초 전의 불꽃놀이를 보여 줍니다.

`--capture-all`은 480 × 480 패널의 RGB565 프레임버퍼를 읽어 PNG로 저장합니다. `--capture-motion`은 같은 장치의 모의 장면에서 애니메이션 시각을 고정하고 일정한 시간만 전진시킨 뒤, 각 2 × 2 도트에서 한 픽셀을 읽습니다. 번호순 240 × 240 PNG와 프레임 간격은 `desk/media/frames/`에 남습니다. GIF 조립은 디더링을 끄고 도트의 경계를 유지합니다. 일부 장면만 다시 찍으려면 `--capture-all --only-scenes party,settings`를 함께 사용합니다.

| 실기 GIF | 캡처 프레임 × 간격 | 파일 크기 |
|---|---:|---:|
| [창가 산책](media/idle.gif) | 40 × 160 ms | 96,020 B |
| [밤의 잠자리](media/idle-sleep.gif) | 22 × 150 ms | 85,690 B |
| [쓰다듬기](media/pet.gif) | 27 × 100 ms | 68,981 B |
| [시계 마루](media/clock.gif) | 32 × 120 ms | 170,181 B |
| [여섯 친구의 작업](media/workshop.gif) | 28 × 120 ms | 149,770 B |
| [이로치 입장](media/wild-shiny.gif) | 22 × 70 ms | 38,246 B |
| [모의 투구와 결과](media/throw.gif) | 30 × 80 ms | 41,672 B |
| [작업실에서 귀가](media/workshop-home.gif) | 23 × 65 ms | 87,271 B |
| [페이지 밀기](media/swipe.gif) | 26 × 50 ms | 195,992 B |

`--capture-live`는 실제 동행과 작업실을 읽기 전용으로 촬영합니다. 야생 손님만 기다리려면 `--capture-live-wild --wait-seconds 90`을 사용하세요. [실제 창가](screenshots/live-idle.png) · [실제 작업실](screenshots/live-work.png) · [실제 야생](screenshots/live-wild.png) · [감사 당시 투구 전](screenshots/live-throw-before.png) · [투구 후](screenshots/live-throw-after.png) · [감사 시점에 보존한 00:25 화면](screenshots/audit-wild-0025.png)

## COM8 측정 기록

장면의 그림을 모두 받은 뒤 5.5초간 보드 시계와 실제 프레임버퍼 갱신 수를 측정합니다. 드래그는 모의 포인터를 움직이며 서로 다른 화면 위치를 그리는 구간입니다. PNG 전송 시간은 제외합니다. [측정 원본](screenshots/measurements.json)

| 장면 | 실제 갱신 수 | 측정 시간 | fps |
|---|---:|---:|---:|
| 창가 · 낮 | 230 | 5.512초 | 41.73 |
| 창가 · 밤비 | 245 | 5.519초 | 44.39 |
| 작업실 · 여섯 친구 | 235 | 5.522초 | 42.56 |
| 작업실 · 여섯 친구와 밤비 | 232 | 5.536초 | 41.91 |
| 시계 마루 · 낮 | 208 | 5.521초 | 37.67 |
| 시계 마루 · 밤 | 241 | 5.522초 | 43.64 |
| 파티 · 여섯 친구 | 192 | 5.506초 | 34.87 |
| 오늘의 수첩 | 251 | 5.519초 | 45.48 |
| 페이지 드래그 | 207 | 5.544초 | 37.34 |

이전 실기 측정 당시 `npm run verify`의 200개 테스트, USB 브리지의 8개 테스트와 도트 변환기의 5개 테스트를 통과했습니다. `npm run typecheck`도 통과했습니다. 보드에서 수동 선택 2분, 새 도움 요청, 야생에서 원래 페이지로 복귀, 드래그 중 투구 차단, 자동 전환 해제와 시계 마루 귀가를 확인했습니다. [실기 이동 검증](screenshots/navigation-check.json) · [스와이프 중간](screenshots/swipe.png) · [도움 요청 배너](screenshots/waiting-banner.png) · [야생 방문 배너](screenshots/wild-banner.png)

COM8 측정 화면은 GT911 제품 ID `911`인 480 × 480 실기에서 촬영했습니다. 잠만보 화면의 시계가 자정을 넘기는 동작도 확인했습니다. [시계 측정](screenshots/clock-check.json) · [도감 읽기 형식](SNAPSHOT.md) · [자정 경고 조사](MIDNIGHT.md)

## 문제가 생겼을 때

| 증상 | 확인할 것 |
|---|---|
| COM8 열기 실패 | 다른 브리지나 시리얼 모니터를 닫고 장치 관리자의 CH340 포트를 확인하세요. 다른 포트면 `--port COM번호`와 `--upload-port COM번호`를 사용하세요. |
| CH340은 보이는데 `connected: false` | 모의 모드와 업로더가 끝나면 자동 연결됩니다. 이전 펌웨어는 장치 식별 응답을 보내지 않으므로 위 업로드 명령으로 현재 버전을 올려 주세요. |
| 잠만보만 보임 | `orca plugin dev request . desk.snapshot --json`을 이 저장소 루트에서 실행해 승인 상태를 확인하세요. USB나 Orca 재시작 후 브리지는 자동으로 다시 연결합니다. |
| 알이 계속 보임 | PC에서 첫 동행을 선택했는지, Pillow가 해당 인터프리터에 설치됐는지 확인하세요. 플러그인 로그의 `동행 그림 준비 실패` 줄 끝에 실패 이유가 표시됩니다. `spawn py`로 시작하거나 `where py`가 `WindowsApps` 경로를 가리키면 Microsoft Store판 Python의 실행 별칭이라 워커에서 실행되지 않을 수 있습니다. python.org판 Python을 설치하고 재부팅하거나, `DESK_PYTHON`을 Python 실행 파일 경로로 지정하세요. |
| 터치 반응이 없음 | 브리지의 `stats`에서 `touch` 제품 ID를 확인하세요. 선택한 볼의 개수가 0이면 던질 수 없습니다. |
| 직접 빌드할 때 배경 또는 글꼴 없음 | 저장소의 `firmware/assets/`와 `firmware/src/desk_*.c`를 함께 사용하세요. 일반 빌드에는 아트 생성 도구가 필요하지 않습니다. |

배경은 이 장치를 위해 그린 도트 그림입니다. 종류별 포켓몬 이미지에는 기존 플러그인의 크레디트와 이용 조건이 적용됩니다. 글꼴은 Galmuri11·Galmuri14에서 도감 1,025종 이름과 대사에 쓰이는 글자를 추출했습니다. [포켓몬 아트 출처](../data/README.md) · [동행 작가 목록](../data/companion-credits/README.md) · [Galmuri](https://github.com/quiple/galmuri) · [글꼴 라이선스](firmware/assets/Galmuri-LICENSE.txt)
