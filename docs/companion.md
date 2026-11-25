# 포켓몬을 Orca 동행 펫으로 가져오기

스타터 세 계열은 바로 가져올 수 있다. 각 링크는 해당 번들의 `pet.json`을 가리킨다. Orca에서 이 파일을 고르면 같은 폴더의 움직이는 그림도 함께 읽는다.

| 계열 | 첫 포켓몬 | 첫 번째 진화 | 두 번째 진화 |
| --- | --- | --- | --- |
| 풀 | [1 이상해씨](../pets/1.codex-pet/pet.json) | [2 이상해풀](../pets/2.codex-pet/pet.json) | [3 이상해꽃](../pets/3.codex-pet/pet.json) |
| 불꽃 | [4 파이리](../pets/4.codex-pet/pet.json) | [5 리자드](../pets/5.codex-pet/pet.json) | [6 리자몽](../pets/6.codex-pet/pet.json) |
| 물 | [7 꼬부기](../pets/7.codex-pet/pet.json) | [8 어니부기](../pets/8.codex-pet/pet.json) | [9 거북왕](../pets/9.codex-pet/pet.json) |

## 가져오기

1. Orca 상태 표시줄에서 **애완동물 메뉴**를 연다. 메뉴가 보이지 않으면 **설정 → 실험적 → 애완 동물**을 켠다.
2. **애완동물 선택 → .codex-pet 번들 가져오기…**를 누른다.
3. 프로젝트 폴더의 `pets`로 이동한다. 예를 들어 파이리는 `pets/4.codex-pet/pet.json`을 선택한다. 폴더 선택이 가능한 환경에서는 `4.codex-pet` 폴더 자체를 선택해도 된다.
4. 가져오기에 성공하면 Orca가 그 펫을 선택하고 화면에 표시한다. 동행 포켓몬이 진화하면 진화형 번들을 같은 메뉴에서 가져온다. 이미 가져온 진화형은 **애완동물 선택** 목록에서 고를 수 있다.

## 동작 미리보기

| 도감 | 동작 |
| --- | --- |
| 이상해씨 | [오른쪽으로 달리기](../pets/previews/1-running-right.webp) |
| 리자몽 | [웅크렸다가 점프하기](../pets/previews/6-jumping.webp) |
| 어니부기 | [돋보기로 살피기](../pets/previews/8-review.webp) |
| 꼬부기 | [앞발로 인사하기](../pets/previews/7-waving.webp) |
| 리자드 | [비틀거렸다가 균형 잡기](../pets/previews/5-failed.webp) |

Orca 1.4.274에서 펫을 좌우로 끌면 해당 방향으로 달리고, 포인터를 올리면 점프한다. 에이전트가 작업 중이면 제자리에서 움직이고, 입력 대기·차단 상태에서는 말풍선 점이 차례로 움직인다. 완료 상태에서는 돋보기로 살피고, 활동이 없으면 숨을 고른다. 인사와 실패도 시트에 들어 있다. 이 버전의 오버레이는 두 행을 자동 상태로 선택하지 않으므로 위의 미리보기로 동작을 확인할 수 있다.

## 다른 포켓몬 생성

프로젝트 루트에서 Python과 WebP를 지원하는 Pillow로 실행한다. 예를 들어 피카츄의 도감 번호는 25다.

```powershell
py -X utf8 scripts/build-buddy.py --species 25
```

결과는 `pets/25.codex-pet/pet.json`과 `pets/25.codex-pet/spritesheet.webp`다. 도감 번호 1~1025를 사용할 수 있다. 종별 대표 그림 한 장을 사용하므로 메테노의 두 모습도 같은 그림을 쓴다. 쓰기 가능한 다른 폴더에 만들려면 `--output`에 폴더 경로를 지정한다. 스타터 9종 전체 재생성과 개별 동작 미리보기 생성 예시는 다음과 같다.

```powershell
py -X utf8 scripts/build-buddy.py --starters
py -X utf8 scripts/build-buddy.py --species 7 --preview waving
```

이미 만들어 둔 9개 번들을 Orca로 가져올 때는 생성 도구를 설치할 필요가 없다.

## 파일 구조와 검증

그림의 원본은 개인 소장 자료에서 가져온 `sprites/dex/<번호>.png`다. 투명 배경에서 캐릭터 비율을 유지한 채 각 동작에 맞춰 몸의 기울기·높이·눌림과 그림자를 조절한다. 인사는 앞발 부근만 부드럽게 변형하고, 작업 중에는 풀·불꽃·물 타입에 각각 잎·불씨·물방울을 더한다. [도감 자료 설명](../data/README.md)

가져오기용 번들은 `.codex-pet` 확장자를 붙인 폴더다. `pet.json`에 한국어 표시 이름과 번들 기준 상대 경로 `spritesheet.webp`를 기록한다. Orca의 Codex 기본 재생 시간을 사용하도록 프레임 설정을 생략했다. 시트 전체는 1536×1872픽셀, 각 칸은 192×208픽셀이다. 행별로 대기 6장, 오른쪽 달리기 8장, 왼쪽 달리기 8장, 인사 4장, 점프 5장, 실패 8장, 입력 대기 6장, 작업 6장, 검토 6장을 담았다. 사용하지 않는 칸은 투명하다.

설치된 Windows용 Orca 1.4.274의 `app.asar`에 들어 있는 가져오기 코드와 한국어 상태 표시줄 메뉴를 확인했다. 실제 매니페스트 스키마·기본값 적용·경로 검사·WebP 크기 읽기·행과 프레임 검사를 읽기 전용으로 실행해 9종 모두 통과했다. 사용자 프로필에 가져오거나 활성화하는 단계는 실행하지 않았다.

9종의 513개 동작 프레임을 각각 디코딩해 투명 여백·잘림·이웃 프레임의 시각적 차이·좌우 대칭을 검사했다. 이상해씨의 달리기, 리자몽의 점프, 꼬부기의 인사, 어니부기의 검토 등은 실제 시트를 프레임 순서대로 펼쳐 눈으로 확인했다. 1025번 복숭악동의 추가 생성과 동일 환경에서 재생성한 파일의 일치도 검사했다. 스타터 9개 번들의 합계는 5,276,565바이트다.

```powershell
node --test tests/buddy.test.mjs
py -X utf8 tests/buddy-images.py
node tests/buddy-orca-1.4.274.mjs "$env:LOCALAPPDATA/Programs/orca/resources"
```
