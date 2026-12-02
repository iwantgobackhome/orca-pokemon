# 프레임 캡처를 GIF로 만들기

## 배틀 펌웨어의 PC 미리보기

배틀 미리보기는 펌웨어의 UI·효과 코드, Galmuri 글리프, 배경과 브리지가 변환한 그림 행을 사용한다. 루트에서 PlatformIO 빌드 후 아래 순서로 실행한다. 렌더링에는 Linux 또는 WSL의 CMake, C/C++ 컴파일러가 필요하다. Windows에서는 두 번째 명령 앞에 `wsl`을 붙인다.

```sh
node desk/tools/battle-preview/frames.mjs prepare
bash desk/tools/battle-preview/render.sh
node desk/tools/battle-preview/frames.mjs export
```

모의 시계로 배틀을 진행하면서 중복 수신, 턴 건너뛰기, 재연결, 승패 유지 시간, 새 이벤트의 한글 자막과 장면 정리를 검사한다. 480 × 480 중간 프레임은 `desk/screenshots/preview-battle-*.png`, 100 ms 간격의 240 × 240 GIF는 `desk/media/battle-turn.gif`에 저장된다.

`node desk/tools/battle-preview/frames.mjs export-anonymous`는 세 등급의 습격 알림·요원 등장·상대 이름표·승리 상금·복호화 자막을 `desk/screenshots/preview-anonymous-*.png`로, 암호화된 동행을 `desk/screenshots/preview-encrypted-buddy.png`로 내보낸다.

`node desk/tools/battle-preview/frames.mjs export-megas`는 리자몽X·이로치 리자몽Y·루카리오가 전설 트레이너의 대표 포켓몬과 같은 턴에 메가진화하는 장면을 저장한다. 정지 화면은 `desk/screenshots/preview-mega-*.png`, 애니메이션은 `desk/media/mega-*.gif`에 있다.

## 장치에서 캡처한 프레임

장치에서 캡처한 PNG를 장면별로 `desk/media/frames/<장면 이름>/`에 모으세요. 저장소 루트에서 다음 명령을 실행하면 각 장면이 `desk/media/<장면 이름>.gif`로 저장됩니다. Python 3.11과 Pillow가 필요합니다.

```powershell
py -I -m pip install Pillow
py -I desk/tools/make_gif.py --batch desk/media/frames desk/media
```

## 입력 폴더

```text
desk/media/
  frames/
    idle/
      0000.png
      0001.png
      meta.json
    petting/
      frame-1.png
      frame-2.png
      frame-10.png
  idle.gif
  petting.gif
```

한 장면의 PNG는 모두 같은 크기여야 합니다. 확장자 바로 앞의 숫자가 재생 순서를 결정하므로 `frame-2.png`가 `frame-10.png`보다 먼저 나옵니다. 번호는 중간에 건너뛰어도 되고 각 파일은 한 프레임으로 계산됩니다. 같은 폴더에서 번호가 겹치면 오류가 발생합니다.

`meta.json`은 선택 사항입니다. 다음 예시는 50ms 간격으로 재생하며 화면 가운데 320 × 320 영역을 사용합니다.

```json
{
  "dt_ms": 50,
  "loop": true,
  "crop": [80, 80, 400, 400]
}
```

| 항목 | 기본값 | 의미 |
| --- | --- | --- |
| `dt_ms` | `100` | 입력 프레임 한 장의 표시 시간(ms). 실제 캡처의 고정 시간 간격을 적습니다. |
| `loop` | `true` | `true` 또는 `0`은 무한 반복, `false`는 한 번 재생합니다. 양의 정수는 첫 재생 이후의 추가 반복 횟수입니다. |
| `crop` | 전체 화면 | 원본 픽셀 좌표 `[왼쪽, 위, 오른쪽, 아래]`. 오른쪽과 아래 좌표는 영역에서 제외합니다. |

## 한 장면과 포스터 내보내기

```powershell
py -I desk/tools/make_gif.py desk/media/frames/idle desk/media/idle.gif --poster desk/media/idle.png
py -I desk/tools/make_gif.py desk/media/frames/petting desk/media/petting.gif --crop 80 80 400 400 --scale 0.5 --dt-ms 40 --max-bytes 500000
```

`--crop`과 `--dt-ms`는 해당 장면의 메타데이터보다 우선합니다. 먼저 자른 뒤 `--scale 1`(기본값) 또는 `--scale 0.5`를 적용합니다. 포스터에는 완성된 GIF의 첫 프레임이 같은 크기와 색으로 저장됩니다. 일괄 변환에서는 `--poster desk/media/posters`처럼 폴더 경로를 주면 장면마다 PNG 한 장이 생깁니다.

## 화질과 용량

모든 프레임에서 공통 팔레트를 만듭니다. 색이 256개 이하면 원본 RGB 값을 보존하고, 더 많으면 픽셀의 등장 빈도를 반영해 최대 256색으로 줄입니다. 디더링은 끄고 확대·축소에는 최근접 이웃 보간을 사용합니다.

`--max-bytes`의 기본값은 **2,000,000바이트**입니다. 먼저 연속해서 같은 프레임의 표시 시간을 합칩니다. 용량을 초과할 때만 다음 단계를 적용합니다.

1. 직전에 남긴 프레임과 비교해 달라진 픽셀이 0.1% 이하이면 두 프레임의 표시 시간을 합칩니다.
2. 첫 프레임과 마지막으로 남은 프레임을 유지하면서 중간 프레임을 한 장씩 건너뜁니다. 생략한 시간은 직전 프레임에 더합니다.
3. 그래도 크면 긴 변을 240px로 줄이고 전체 프레임부터 다시 시도합니다. 한도에 맞출 수 없으면 오류로 종료하며 기존 GIF를 보존합니다.

GIF의 시간 단위는 10ms입니다. 각 프레임의 누적 시각을 반올림해 33ms 같은 간격에서도 전체 재생 시간이 점차 어긋나는 것을 방지합니다.

## 예시와 테스트

실제 480 × 480 캡처 네 장을 낮 → 해질녘 → 밤 → 비 순서로 1.2초씩 재생한 파일입니다. [방 장면 데모 GIF](../media/demo-rooms.gif)

저장소 루트에서 합성 프레임 테스트를 실행할 수 있습니다.

```powershell
py -I -m unittest discover -s desk/tools -v
```
