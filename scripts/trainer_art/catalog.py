"""Casting and costume sheets. Coordinates and pixel patterns live in the drawing modules."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Design:
    id: str
    label: str
    concept: str
    palette: str
    coat: str
    legs: str
    hat: str
    hair: str
    prop: str
    back: str = ""


# Palette order: fabric shadow / body / light, trim, lining and luminous detail.
COLORS = {
    "plum":   ("443352", "785474", "ae788c", "ffad77", "584262", "ffdfa2"),
    "kelp":   ("22494c", "387366", "78ae82", "f9cb79", "34495a", "f9efd0"),
    "oat":    ("785247", "bb8863", "edd39c", "70c6ab", "4d6370", "f6edd5"),
    "copper": ("62424b", "ad6850", "e6a76e", "a2d8c5", "474553", "ffe4a2"),
    "berry":  ("643d65", "ab5881", "e991ac", "75cfcd", "50445e", "fff0bd"),
    "slate":  ("344766", "54799a", "92b6c2", "f4ae63", "364055", "e0f2dd"),
    "tide":   ("274966", "3b8292", "77c8bd", "f6ae92", "51496c", "d7f7e7"),
    "ink":    ("30374e", "49556a", "789197", "9ae4bc", "40394f", "ffe3a0"),
    "iris":   ("433b75", "7162ab", "aaa3da", "ffb26f", "4f4563", "f8eabf"),
    "mango":  ("805046", "d28c4e", "f8c974", "75bebb", "4b5168", "fff0bb"),
    "fern":   ("405444", "708753", "b1c880", "de9f72", "4b4948", "f7e5a8"),
    "rose":   ("704454", "b7717a", "e4a4a0", "ead392", "56526c", "fff1cf"),
    "cloud":  ("3b5876", "729bb9", "bddee0", "f3bb75", "4b5370", "ffefd2"),
    "clay":   ("61434f", "a2635d", "de9c76", "f0d083", "483e55", "ffdfae"),
    "lagoon": ("235160", "358492", "75c2cd", "f4c360", "465273", "e4f2ca"),
    "frost":  ("49618b", "789fc6", "bee1ed", "aceddc", "424c76", "fff3ca"),
    "leaf":   ("31574e", "47946c", "a5d785", "ffe58a", "455b67", "ffedbc"),
    "volt":   ("785329", "d79b34", "ffe489", "66c7cb", "493a55", "fff5c8"),
    "stone":  ("5b4b51", "948275", "d4bc9b", "98d6ce", "494752", "f7ddb7"),
    "river":  ("264c70", "347fa4", "7ed2d6", "ee9a63", "354b6e", "f2e8be"),
    "ember":  ("793c4c", "c65c4a", "f5985d", "ffcc6e", "4d3447", "fff1ab"),
    "silk":   ("535432", "89974f", "cbda78", "dc86a3", "4f4b5d", "fff1b6"),
    "silver": ("465471", "7b8d9a", "b6d3cb", "f6b76d", "4a435e", "edfaf0"),
    "brick":  ("703e51", "ae5960", "e98f76", "f5c171", "493952", "ffe5b0"),
    "dream":  ("543958", "915985", "d392b6", "ffe19b", "4b436b", "f9dfdf"),
    "wisp":   ("43375f", "6d548e", "ac91bf", "7fe3c9", "373850", "e2ffd9"),
    "sky":    ("375678", "5d91a7", "a6d6d6", "f7c769", "454660", "fff0c2"),
    "candy":  ("75457a", "bc679a", "f4abc8", "ffdc85", "61548b", "fff4d5"),
}

# The engine uses the Korean job name as className and has no separate job id.
JOBS = [
    Design("backend", "야근하는 백엔드 개발자", "귤빛 끈을 단 후드와 밤새 켜 둔 터미널 노트북", "plum", "hoodie", "cuff", "hood", "crop", "laptop"),
    Design("tester", "테스트 장인", "소매를 걷은 검수복과 확대경 달린 체크보드", "kelp", "lab", "straight", "lens", "wave", "check"),
    Design("intern", "새내기 인턴", "큰 카디건에 달랑이는 사원증과 테이크아웃 커피", "oat", "cardigan", "pleat", "pin", "bob", "coffee"),
    Design("legacy", "레거시 유지보수자", "기운 더플코트와 오래된 카세트 단말기", "copper", "duffle", "cuff", "flatcap", "wave", "tape"),
    Design("pixel", "픽셀 디자이너", "비스듬한 베레모와 픽셀 견본 태블릿", "berry", "smock", "flare", "beret", "bob", "tablet"),
    Design("devops", "데브옵스 엔지니어", "귀를 감싼 헤드셋과 점등된 서버랙 배낭", "slate", "bomber", "cargo", "headset", "crop", "radio", "server"),
    Design("analyst", "데이터 분석가", "그래프가 짜인 조끼와 접이식 차트", "tide", "vest", "flare", "glasses", "bun", "chart"),
    Design("security", "보안 담당자", "자물쇠 가슴 배지와 방패형 보안 키", "ink", "guard", "cargo", "visor", "braid", "key"),
    Design("frontend", "프론트엔드 개발자", "창 모양 후드 포켓과 대형 커서 리모컨", "iris", "window", "shorts", "clips", "puffs", "cursor"),
    Design("keyboard", "키보드 조립가", "키캡 모자와 허리 앞치마에 걸친 조립 키보드", "mango", "apron", "cuff", "keycap", "crop", "keys"),
    Design("bug-tracker", "버그 추적자", "탐사 모자와 더듬이 달린 버그 채집통", "fern", "field", "shorts", "explorer", "braid", "jar"),
    Design("writer", "문서 작가", "종이 깃 옷깃과 책갈피를 꽂은 원고철", "rose", "wrap", "pleat", "quill", "bun", "book"),
    Design("cloud", "클라우드 설계자", "구름 방울 판초와 구름길 설계도 두루마리", "cloud", "poncho", "cuff", "cloudband", "wave", "roll", "tubes"),
    Design("game-planner", "게임 기획자", "말판 무늬 튜닉과 십자키 게임패드", "iris", "tunic", "shorts", "dice", "bob", "pad"),
    Design("database", "데이터베이스 관리자", "원통 보관함과 색인 탭 달린 작업복", "clay", "overalls", "cargo", "beanie", "crop", "disks"),
    Design("accessibility", "접근성 연구원", "고대비 스카프와 양각 버튼 신호판", "lagoon", "scarf", "straight", "earpiece", "coil", "signals"),
    Design("roboticist", "로봇 정비사", "머리 위 용접 고글과 큼직한 라쳇 렌치", "mango", "overalls", "cargo", "goggles", "puffs", "wrench"),
    Design("thermal", "열관리 엔지니어", "귀마개 달린 보온복과 휴대용 냉각팬", "frost", "parka", "cuff", "earmuffs", "bob", "fan"),
    Design("courier", "패킷 배달원", "날개 달린 헬멧과 봉투 모양 크로스백", "berry", "stripes", "shorts", "helmet", "crop", "letter"),
    Design("gardener", "오픈소스 정원사", "밀짚모자와 포크처럼 갈라진 모종삽", "kelp", "apron", "cuff", "straw", "braid", "fork", "sprouts"),
    Design("backup", "백업 관리자", "누빔 포켓 조끼와 견고한 백업 테이프 금고", "slate", "quilt", "straight", "ushanka", "coil", "vault"),
    Design("reviewer", "코드 리뷰어", "말풍선 브로치와 별 다섯을 찍는 고무도장", "rose", "blazer", "flare", "spectacles", "wave", "stamp"),
    Design("logger", "로그 수집가", "긴 목도리와 로그가 흘러나오는 영수증 프린터", "plum", "scarf", "cargo", "nightcap", "bun", "print"),
    Design("audio", "음향 프로그래머", "커다란 음향 헤드폰과 페이더 믹서", "tide", "bomber", "pleat", "phones", "puffs", "mixer"),
]

LEAGUE = [
    Design("gym-spout", "샘주", "물방울 잎갓 아래 꽃잎 작업복을 입은 함수 정원사", "leaf", "petals", "cuff", "lotus", "braid", "watering"),
    Design("gym-port", "전솔", "별 전구를 두른 케이블 조립가", "volt", "circuit", "shorts", "antenna", "puffs", "plug", "wire"),
    Design("gym-cache", "자갈린", "돌층 망토의 분류 주머니에서 정동석을 꺼내는 캐시지기", "stone", "cairn", "cargo", "geode", "coil", "rock"),
    Design("gym-stream", "물오름", "접은 종이배 모자와 파도 수술을 단 개울 뱃사공", "river", "sailor", "flare", "boat", "braid", "buoy", "oar"),
    Design("gym-flame", "홍솜", "불꽃 주방모를 쓰고 빌드 빵을 굽는 화덕지기", "ember", "kiln", "cuff", "flame", "bun", "bread", "chimney"),
    Design("gym-thread", "비단결", "나방 날개 숄을 두르고 분홍 실타래를 감는 뜨개 장인", "silk", "knit", "pleat", "needles", "puffs", "yarn", "wings"),
    Design("gym-clock", "서릿잠", "얼음 추 망토와 눈꽃 태엽시계를 맞추는 동기화 기사", "frost", "pendulum", "straight", "crystal", "bob", "clock"),
    Design("gym-merge", "은모루", "두 갈래 은선을 망치로 잇는 은세공사", "silver", "forge", "cargo", "loupe", "braid", "hammer", "forks"),
    Design("elite-stack", "층담", "층계 갑옷에 호출 블록을 쌓아 올린 파수꾼", "brick", "tower", "cargo", "turret", "crop", "stack", "tower"),
    Design("elite-index", "책이슬", "책장을 펼친 듯한 예복과 별 책갈피를 든 꿈 사서", "dream", "pages", "gown", "pagehalo", "wave", "atlas", "folios"),
    Design("elite-night", "밤살구", "반투명 유령 꼬리 숄과 복구 등불을 든 야간 복구사", "wisp", "shroud", "gown", "veil", "bob", "lamp", "wisps"),
    Design("elite-router", "깃나래", "별자리 항로를 새긴 활공 외투와 풍향 나침반", "sky", "flight", "straight", "feather", "coil", "compass", "glider"),
    Design("champion-release", "별모아", "색종이 포장 리본 예복과 세 가지 맛 별사탕 출시봉", "candy", "gala", "gown", "candycrown", "puffs", "sweets", "ribbons"),
]
