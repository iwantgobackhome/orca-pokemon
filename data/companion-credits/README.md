# 동행 포켓몬 그림의 원작자와 이용 조건

이 자료는 개인용 Orca 동행 펫에 사용한다. 포켓몬 캐릭터와 원작 게임의 그림은 각 권리자에게 귀속된다. 종별 작가, 원본 주소, 기본 폼, 형태별 가공 방법은 인터넷 연결 없이 확인할 수 있다. [도감 번호별 원본과 작가](../companion-sources.json)

## 이로치 도감·전투·대기 그림

배틀 후면의 패널 3D 원화는 GAME FREAK, 렌더는 FallenDeity, 배포는 PokéAPI에서 맡았다. 포케데스크의 북동쪽 대기 자세는 아래 SpriteCollab 종별 작가의 작업이며, Showdown의 5세대풍 후면 도트는 Smogon Sprite Project의 작업이다. 이로치 후면 원화를 직접 사용한 카르본과 파라블레이즈의 작가는 이로치 기여 기록에 수록했다. [후면 원본과 해시](../desk-back-sources.json) · [Smogon Sprite Project](https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/) · [이로치 기여 기록](pmd-shiny-history.tsv)

도감에는 1~1025번의 이로치 그림을 수록했다. 기존 도감 일러스트와 자세·화풍이 가까운 PokéAPI의 `other/official-artwork/shiny`에서 가져와 종마다 일반 도감 그림의 위치와 크기에 맞춘 128색 투명 PNG로 가공했다. PokéAPI는 이로치 색을 입힌 작가로 DevMike123, JoseBaGra, Pokétwo를 표기한다. 포켓몬 캐릭터와 게임 원화의 권리는 Nintendo, Creatures Inc., GAME FREAK 등 각 권리자에게 있다. PokéAPI의 이 커밋은 해당 그림의 별도 재배포 라이선스를 명시하지 않는다. [도감 원본과 제작자 표기](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#official-artwork)

전투 앞모습 1,024종은 일반판과 같은 게임의 같은 기본 폼에서 가져왔다. 원본의 이로치 프레임에 일반판의 자르기·확대 기준과 프레임별 재생 시간을 적용했다. 스칼렛·바이올렛 730종, 소드·실드 240종, 브릴리언트 다이아몬드·샤이닝 펄 32종, LEGENDS Z-A 16종, LEGENDS 아르세우스 3종, 울트라썬·울트라문 2종, 블랙·화이트 1종이다. 802번 마샤도의 소드·실드 이로치 앞모습은 일반판과 원본 바이트가 같아, 동행 카드에서는 일반 도감 그림에 CSS 색상 필터를 적용한다. 마샤도의 이로치 도감 그림과 대기 그림은 별도로 수록했다. 게임 모델 렌더링은 FallenDeity, 원작 그래픽은 각 게임 제작진의 작업이다. [원작자와 렌더러](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#special-thanks) · [종별 이로치 원본·해시·제외 사유](../shiny-sources.json)

동행 대기 그림 1,025종 중 970종은 SpriteCollab 기본 폼의 이로치 동작에서 대기 자세 여섯 칸을 추출했다. 종별 원화 작가는 기존 기여 기록에서, 이로치 작가와 이용 조건은 이로치 폴더의 제출 기록 1,400건에서 확인할 수 있다. 작가 ID는 등록 명단과 연결된다. SpriteCollab은 출처와 작가를 표시한 비영리 사용을 허용한다. 제출 시점별 라이선스 전문은 아래 PMDCollab 절에 있다. [원화 기록](pmd-history.tsv) · [이로치 기여 기록](pmd-shiny-history.tsv) · [작가 명단](credit_names.txt) · [고정한 SpriteCollab 이용 정책](https://github.com/PMDCollab/SpriteCollab/blob/e99daf618e6667c80bad4f2f873ecc78b1d17459/README.md#submission-and-use-policy)

나머지 대기 그림은 PokéAPI가 보관한 이로치 앞모습에서 만들었다. 블랙·화이트 방식 2D GIF 31종에는 Smogon의 후속 세대 도트 작업이 포함된다. Showdown 3D GIF 14종과 스칼렛·바이올렛 3D 렌더 10종도 같은 여섯 칸 규격으로 가공했다. 1025번 복숭악동은 SpriteCollab의 일반·이로치 대기 자세가 같아 스칼렛·바이올렛의 이로치 원본을 사용했다. Smogon Sprite Project은 프로젝트 또는 작가의 크레디트를 표시한 비영리 이용을 안내한다. [PokéAPI의 Smogon 크레디트](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#special-thanks) · [Smogon Sprite Project](https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/)

`python scripts/build-shiny.py --verify`로 원본 다운로드 없이 파일 목록, 규격과 SHA-256을 검증한다. 다시 만들 때는 `python scripts/build-shiny.py`를 실행한다. 기본 원본 캐시는 Git이 제외하는 `.orca/shiny-sources`이며 `--cache`로 지정할 수 있다. `--output`은 결과를 쓸 루트이고 번호를 덧붙이면 해당 종만 처리한다. 배포본은 Pillow 12.3.0과 libwebp 1.6.0을 사용했다.

## 동행 카드의 전투 애니메이션

카드에는 1~1025번 포켓몬의 기본 모습에 해당하는 전투 앞모습을 수록했다. 원작 그래픽의 권리는 Nintendo, Creatures Inc., GAME FREAK에 있다. FallenDeity가 게임 자료로 렌더링한 스칼렛·바이올렛 730종, 소드·실드 241종, 브릴리언트 다이아몬드·샤이닝 펄 32종, Pokémon LEGENDS Z-A 16종, Pokémon LEGENDS 아르세우스 3종을 PokéAPI에서 가져왔다. 지가르데와 매시붕은 울트라썬·울트라문의 닌텐도 3DS 전투 애니메이션을 사용했다. 철시드(597번)의 소드·실드 원본에는 한 자세만 있어 회전하는 블랙·화이트의 앞모습을 사용했다. [PokéAPI 제작자 표기](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#special-thanks) · [울트라썬·울트라문 원본 제공 기록](https://github.com/PokeAPI/sprites/pull/280)

번호별 원본은 PokéAPI의 기본 개체 번호로 고른다. 예를 들어 925번은 네 식구 파밀리쥐, 931번은 그린 페더 시비꼬, 999번은 상자폼 모으령이다. 모든 프레임에 같은 자르기 영역과 배율을 적용하고, 표시할 프레임을 줄일 때도 원본의 한 바퀴 재생 시간을 보존한다. 아래 목록에는 종별 원본 폴더와 확장자, 원본·배포 파일의 SHA-256, 프레임 수와 재생 시간이 있다. [동행 카드 전투 그림 목록](../battle-sources.json)

`python scripts/build-battle.py --verify`로 배포된 WebP를 오프라인에서 검사한다. 다시 만들 때는 `python scripts/build-battle.py`를 실행한다. `--cache`로 원본 저장 위치를, `--output`으로 결과물 위치를 지정할 수 있다. 번호를 덧붙이면 그 종만 처리한다. 배포본 인코더는 Pillow 12.3.0과 libwebp 1.6.0이다.

| 채택한 원본 | 종 수 | 확인한 내용 |
| --- | ---: | --- |
| PMDCollab 기본 모습 | 974 | 같은 디렉터리 안의 Idle과 Walk에서 실제 그림과 프레임 정보를 확인했다. |
| codex-pokepets 2D | 14 | 514, 516, 520, 522, 523, 538, 558, 564, 565, 591, 592, 616, 618, 626번. 원작 흑백 GIF와 완성 시트를 대조했다. |
| Pokémon Showdown 2D | 14 | 668, 732, 733, 735, 756, 839, 866, 870, 999, 1001, 1002, 1003, 1008, 1020번. 각 GIF에는 서로 다른 포즈가 있으며 프레임 수는 17~130이다. |
| PMDCollab 기본 모습의 Idle | 5 | 683, 929, 945, 990, 1021번. Idle을 바탕으로 아홉 동작을 만든다. |
| codex-pokepets 3D | 14 | 765, 838, 893, 931, 942, 943, 944, 947, 949, 950, 954, 956, 973, 986번. Showdown의 기본 3D GIF에서 만든 시트다. |
| PokéAPI 3D | 4 | 스칼렛·바이올렛의 기본 앞모습으로 993번 318프레임, 1014번 40프레임, 1022·1023번 각 379프레임이다. |

도감의 1~1025번을 기존 종 CSV와 대조하고 PokéAPI의 `is_default=1` 행에서 기본 포켓몬을 확인했다. 예를 들어 592번 탱그릴과 668번 화염레오는 수컷, 931번 시비꼬는 그린 페더, 999번 모으령은 상자폼이다. PMDCollab은 기본 종 디렉터리를 사용하고, codex-pokepets는 `category=pokemon`, 도감 번호, 스타일, 슬러그를 함께 확인했다. 한 종의 모든 동작은 같은 원본에서 온다. [PokéAPI 기본 모습 표](https://github.com/PokeAPI/pokeapi/blob/de6760be38b60a3024f1d9054330ff265f0dc619/data/v2/csv/pokemon.csv) · [프로젝트의 종 표](../source/pokemon_species.csv)

PMD에서 Walk를 채택한 974종 모두 실제로 둘 이상의 보행 포즈를 가진다. Idle을 채택한 종 중 53, 59, 185, 510, 677, 683, 812, 879, 929, 945, 948, 990, 995, 1021번은 각 방향의 원본 대기 자세가 한 가지다. 여기에는 Walk가 없는 다섯 종이 모두 포함된다. 618, 733, 1003, 1020번은 PMD에 Idle만 있으나 우선순위가 높은 2D 전투 애니메이션을 사용했다.

## 리전폼 그림

58개 리전폼의 일반·이로치 도감 그림은 PokéAPI가 배포하는 공식 일러스트를 160픽셀 이내의 128색 PNG로 변환했다. 전투 그림은 FallenDeity가 GAME FREAK의 원작 게임 모델로 렌더링한 자료에서 앞·뒷모습과 첫 프레임을 추출했다. 알로라 꼬렛과 레트라는 레츠고! 피카츄·이브이의 384×384 애니메이션을 쓰고, 나머지 56개 폼은 소드·실드 또는 스칼렛·바이올렛의 렌더링을 쓴다. [레츠고 원본](https://github.com/PokeAPI/sprites/tree/c0542f7c51215d9672439012838c99f520596cbd/sprites/pokemon/versions/generation-vii/lets-go-pikachu-lets-go-eevee) · [PokéAPI 크레디트](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#special-thanks) · [원본 주소와 배포 파일 SHA-256](../regional-art-sources.json)

포케데스크 그림은 SpriteCollab의 해당 지역·색상 폴더에서 동작을 골라 동행 시트와 등 뒤에서 본 대기 자세로 가공했다. 폼별 원본 목록의 `credits`에 작가 ID와 동작, 제출 당시 이용 조건을 포함한 원문을 보존했다. 작가 이름과 라이선스 전문은 아래 PMDCollab 절에서 확인할 수 있다. [폼별 기여 기록](../regional-art-sources.json) · [작가 명단](credit_names.txt)

## PMDCollab / SpriteCollab

각 종의 `artists`와 `artistIds`는 트래커의 주·보조 작가와 원본 `credits.txt`의 현재 기여자 전체를 포함한다. 원본에 등록 이름을 기입하지 않은 작가는 등록 ID로 표시한다. 각 기여 기록의 날짜, 작가 ID, 현재·이전 구분(`CUR`·`OLD`), 당시 이용 조건, 해당 동작 목록을 보존했다. 979종에서 기여 기록 1,728건을 수록했다. 작가 연락처는 원본 등록 명단에서 ID로 찾을 수 있다. [기여 기록](pmd-history.tsv) · [공개 작가 명단](credit_names.txt) · [고정한 원본 저장소](https://github.com/PMDCollab/SpriteCollab/tree/e99daf618e6667c80bad4f2f873ecc78b1d17459)

| 원본 기록의 표기 | 원본이 명시한 조건 |
| --- | --- |
| `CC_BY-NC_4` | 저작자 표시, 비영리 이용, 변경 사실 표시. [CC BY-NC 4.0 전문](LICENSE.CC_BY-NC_4.md) |
| `PMDCollab_1` | 원작자 표시를 유지한다. [당시 약관](LICENSE.PMDCollab_1.md) |
| `PMDCollab_2` | 원작자를 표시하고 비영리로 사용한다. [당시 약관](LICENSE.PMDCollab_2.md) |
| `Unspecified` | 개별 제출 기록에 이용 조건 표기가 없다. CHUNSOFT의 원작 게임 그림도 이 표기로 수록돼 있다. |

원래 동작의 방향별 프레임을 골라 Orca의 셀에 맞춰 크기·위치·재생 순서를 조정한다. PMDCollab의 제출 정책은 비영리 사용과 적절한 원작자 표시를 요구한다. [PMDCollab 제출 정책](https://github.com/PMDCollab/SpriteCollab/blob/e99daf618e6667c80bad4f2f873ecc78b1d17459/README.md#submission-and-use-policy) · [원본 라이선스 이력](https://github.com/PMDCollab/SpriteCollab/tree/e99daf618e6667c80bad4f2f873ecc78b1d17459/license_history)

## codex-pokepets

Danny Nguyen의 codex-pokepets가 PokéAPI의 5세대 흑백 앞모습 GIF와 Pokémon Showdown의 3D GIF를 펫 시트로 구성했다. 각 항목에 원본 GIF의 주소·프레임 수·SHA-256과 사용한 시트의 커밋 주소·SHA-256이 있다. Orca용 시트는 필요할 때 모든 프레임의 여백을 함께 조정한다. 원작 게임 그림은 Nintendo, Game Freak, Creatures Inc.에 귀속되며 시트에는 원본 약관 2부의 개인·비영리 팬 이용 조건이 적용된다. [라이선스](codex-pokepets-LICENSE.txt) · [원본 레지스트리](https://github.com/dnnyngyen/codex-pokepets/blob/3bff0e1def268a3504f9cba1bec467a5d901d20b/pets.json)

3D 원본의 개별 렌더러가 확인되는 종은 `artists`에 이름을, `renderCredits`에 발표글을 수록했다. 개별 작가가 확인되지 않은 종에는 원본 게임과 프로젝트 단위의 크레디트를 표시했다. [Pokémon Showdown 제작진](https://play.pokemonshowdown.com/credits) · [Smogon 3D 렌더 프로젝트](https://www.smogon.com/forums/threads/custom-3d-animated-renders.3526922/)

## Pokémon Showdown / Smogon Sprite Project

원본 `gen5ani` GIF에서 프레임을 추출해 Orca의 동작에 맞춘다. 각 종의 `projectCredits`에 작화, 애니메이션, 검수와 원본 크레디트 표에서 제공한 링크를 기록했다. 원본 표에 적힌 담당 구분과 예약 표기도 보존했다. 프로젝트는 비영리 사용과 작가 또는 프로젝트의 크레디트 표기를 안내한다. [X/Y 프로젝트](https://www.smogon.com/forums/threads/x-y-sprite-project.3486712/) · [썬/문 프로젝트](https://www.smogon.com/forums/threads/sun-moon-sprite-project.3577711/) · [8·9세대 프로젝트](https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/)

14개 GIF 모두 실제 사용한 바이트의 SHA-256을 고정했다. 이 중 7개는 동일한 바이트를 가진 PokéAPI 커밋의 `pinnedMirror`로도 받을 수 있다. 5개의 `sameFramesMirror`는 인코딩이 다르지만 전체 프레임의 RGBA 픽셀과 표시 시간이 같은 참고 사본이다. 나머지 732번과 870번은 Showdown에서 확인한 파일을 기준으로 한다. [원본 GIF 목록](https://play.pokemonshowdown.com/sprites/gen5ani/) · [고정한 PokéAPI 스프라이트 저장소](https://github.com/PokeAPI/sprites/tree/c0542f7c51215d9672439012838c99f520596cbd)

## PokéAPI

스칼렛·바이올렛 3D 애니메이션은 FallenDeity가 원작 게임 자료를 렌더링한 결과다. 기본 앞모습의 WebP에서 프레임을 골라 Orca의 시트로 재배치한다. [PokéAPI 원작자 표시](https://github.com/PokeAPI/sprites/blob/c0542f7c51215d9672439012838c99f520596cbd/README.md#special-thanks)

## 원본 캐시 재현

빌드 도구는 선택된 원본만 받는다. 개별 파일 캐시의 키는 전체 URL의 SHA-256이다. 고정한 SpriteCollab 전체 압축본을 이미 받았다면, 아래 명령으로 979종의 모든 기본 PMD 동작과 메타데이터를 캐시에 한 번에 채울 수 있다. 도구가 압축본의 SHA-256을 확인한다. 이후 같은 경로를 빌드 도구의 `--cache`에 지정한다. [고정한 SpriteCollab 압축본](https://codeload.github.com/PMDCollab/SpriteCollab/tar.gz/e99daf618e6667c80bad4f2f873ecc78b1d17459)

```powershell
py -X utf8 scripts/buddy_sources.py --prime-pmd C:/art/SpriteCollab.tar.gz --cache C:/art/orca-cache
```
