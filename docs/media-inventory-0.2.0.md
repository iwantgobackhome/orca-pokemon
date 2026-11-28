# 0.2.0 화면 자료 변경 목록

기준은 통합 커밋 `48ac010`이다. 문서에 쓰이는 `docs/media`, `desk/screenshots`, `desk/media`의 그림·GIF·영상 파일을 체크아웃한 크기로 비교했다. 3MF는 아래에 별도로 집계했다. 게임용 스프라이트·펫 번들과 `tests/preview`의 시즌 UI 테스트 캡처 두 장은 이 집계 밖이다.

| 항목 | 이전 | 이번 버전 | 차이 |
| --- | ---: | ---: | ---: |
| 화면 자료 수 | 167 | 99 | -68 |
| 화면 자료 바이트 | 13,369,382 | 6,199,522 | -7,169,860 (53.6% 감소) |
| 3MF 바이트 | 0 | 253,422 | +253,422 |
| 화면 자료와 3MF 합계 | 13,369,382 | 6,452,944 | -6,916,438 |

## README 목차

설치와 첫 동행 → 탐험과 자동 포획 → 시즌 이벤트 → 배틀 → 파티와 도감 → 트레이너와 저장 → 포케데스크(포케데스크 만들기) → 개발과 자료. [README](../README.md)

## 추가한 이미지 6장

제품 렌더 원본 5장은 긴 변을 1,200px로 줄인 WebP로 보관한다. 장비 자동 포획은 PC용 LVGL에서 모의 워커의 투구 결과를 재생해 촬영했다.

| 파일 | 바이트 |
| --- | ---: |
| `desk/screenshots/preview-auto-catch.png` | 7,113 |
| `docs/media/pokedesk/01-Pikachu.webp` | 79,218 |
| `docs/media/pokedesk/02-Workroom.webp` | 84,306 |
| `docs/media/pokedesk/03-Cyndaquil.webp` | 72,338 |
| `docs/media/pokedesk/04-Night-clock.webp` | 73,258 |
| `docs/media/pokedesk/Preview.webp` | 131,212 |

## 교체한 이미지 23장

패널의 밝은·어두운 테마는 동일한 시나리오에서 촬영했다. 화면에 보이는 정보 탭의 커밋은 촬영한 펌웨어 소스의 버전이다.

| 파일 | 이전 바이트 | 새 바이트 |
| --- | ---: | ---: |
| `desk/screenshots/settings-info.png` | 6,903 | 6,892 |
| `docs/media/preview/auto-catch-dark.png` | 91,473 | 89,779 |
| `docs/media/preview/auto-catch-light.png` | 95,859 | 95,167 |
| `docs/media/preview/battle-exp-dark.png` | 70,652 | 67,471 |
| `docs/media/preview/battle-exp-light.png` | 72,578 | 68,405 |
| `docs/media/preview/battle-intro-dark.png` | 86,675 | 81,335 |
| `docs/media/preview/battle-intro-light.png` | 87,309 | 81,937 |
| `docs/media/preview/battle-super-effective-dark.png` | 83,271 | 78,981 |
| `docs/media/preview/battle-super-effective-light.png` | 84,321 | 80,735 |
| `docs/media/preview/battle-turn-dark.png` | 87,770 | 82,417 |
| `docs/media/preview/battle-turn-light.png` | 88,915 | 83,092 |
| `docs/media/preview/battle-ultimate-dark.png` | 92,113 | 86,742 |
| `docs/media/preview/battle-ultimate-light.png` | 93,114 | 88,049 |
| `docs/media/preview/box-dark.png` | 92,573 | 90,400 |
| `docs/media/preview/box-light.png` | 86,576 | 84,588 |
| `docs/media/preview/explore-idle-rain-day-light.png` | 101,420 | 102,738 |
| `docs/media/preview/season-chilseok-light.png` | 104,733 | 101,248 |
| `docs/media/preview/season-christmas-light.png` | 104,476 | 100,028 |
| `docs/media/preview/stats-dex-light.png` | 44,134 | 43,204 |
| `docs/media/preview/stats-party-dark.png` | 42,913 | 42,421 |
| `docs/media/preview/stats-party-light.png` | 44,472 | 43,924 |
| `docs/media/preview/weekly-report-light.png` | 90,867 | 81,871 |
| `docs/media/preview/wild-level-light.png` | 87,029 | 83,534 |

배틀 GIF는 네이티브 LVGL로 다시 만들어 기존 파일과 바이트가 같았다. 인트로는 38,735바이트, 연속 배틀은 384,045바이트다. 트레이너 시트 세 장도 저장된 원화로 다시 빌드해 일치했다.

## 삭제한 이미지와 영상 74개

문서에서 더는 쓰지 않는 옛 패널, 중복 테마·장비 캡처, 이전 표지와 영상을 정리했다. 실기 감사에 연결된 원본과 해시는 보존했다.

| 폴더 | 삭제한 파일 |
| --- | --- |
| `desk/screenshots/` | `idle-pet.png` · `preview-battle-turn.png` · `preview-settings-about.png` · `state-done.png` · `state-idle.png` |
| `desk/screenshots/` | `state-working.png` · `work-dusk.png` · `work-fog.png` · `work-rain.png` · `work-snow.png` |
| `docs/media/` | `evolution.gif` · `explore-and-pokedex.png` · `four-balls.gif` · `pokedex-cover.png` · `shop.png` |
| `docs/media/badges/` | `balls.svg` · `dex.svg` · `offline.svg` · `orca.svg` |
| `docs/media/preview/` | `battle-attack-fire-dark.png` · `battle-attack-fire-light.png` · `battle-demo.webm` · `battle-gym-won-dark.png` · `battle-gym-won-light.png` |
| `docs/media/preview/` | `battle-list-dark.png` · `battle-list-light.png` · `battle-lost-dark.png` · `battle-lost-light.png` · `battle-throw-dark.png` |
| `docs/media/preview/` | `battle-throw-light.png` · `battle-won-dark.png` · `battle-won-light.png` · `buddy-bubble-dark.png` · `buddy-bubble-light.png` |
| `docs/media/preview/` | `dex-grid-dark.png` · `dex-grid-light.png` · `encounter-night-dark.png` · `explore-320-dark.png` · `explore-320-light.png` |
| `docs/media/preview/` | `explore-idle-clear-night-dark.png` · `explore-idle-clear-night-light.png` · `explore-idle-rain-day-dark.png` · `explore-journal-dark.png` · `explore-journal-light.png` |
| `docs/media/preview/` | `explore-trainers-dark.png` · `explore-trainers-light.png` · `explore-wild-balls-dark.png` · `explore-wild-balls-light.png` · `fog-dusk-dark.png` |
| `docs/media/preview/` | `fog-dusk-light.png` · `party-detail-dark.png` · `party-detail-light.png` · `party-friendship-dark.png` · `party-friendship-light.png` |
| `docs/media/preview/` | `party-grid-dark.png` · `party-grid-light.png` · `rain-night-dark.png` · `rain-night-light.png` · `research-list-dark.png` |
| `docs/media/preview/` | `research-list-light.png` · `season-chilseok-dark.png` · `season-christmas-dark.png` · `shiny-encounter-light.png` · `shiny-party-detail-dark.png` |
| `docs/media/preview/` | `snow-day-dark.png` · `snow-day-light.png` · `stats-dex-dark.png` · `trainer-light.png` · `trainer-pilot-stage-dark.png` |
| `docs/media/preview/` | `trainer-pilot-stage-light.png` · `weather-settings-dark.png` · `weather-settings-light.png` · `weekly-report-dark.png` · `wild-level-dark.png` |

## 재현과 검증

- PowerShell에서 `$env:PYTHONIOENCODING="utf-8"`와 `$env:PANEL_SHOTS="<임시 폴더>"`를 설정하고 `py -3 tests/panel-ui.py`를 실행한다. 파티·도감 능력치, 보관함 필터, 자동 포획, 시즌, 전투 프레임 등 전체 시나리오가 통과했다. 채택한 패널 PNG는 무손실로 압축하고 원본과 RGBA 픽셀을 대조했다.
- 포케데스크 배틀·정보·자동 포획은 브리지 모의 데이터를 준비하고 펌웨어 UI를 Linux/WSL의 LVGL로 렌더링해 내보냈다. 실기 촬영 자료는 장비 문서에서 별도로 표시한다. [촬영 명령](../desk/tools/README.md)
- `npm run typecheck`, `npm test`(286개), `node --test tests/docs-links.test.mjs`가 통과했다. 문서 검사는 상대 링크, Markdown 제목, HTML 이미지와 테마별 이미지 경로를 확인한다.
- 3MF 세 파일은 원본과 복사본의 SHA-256을 대조하고 ZIP 무결성을 확인했다. 부품명과 슬라이서 설정은 파일 안의 메타데이터에서 읽었다. [모델 다운로드](../README.md#포케데스크-만들기)
