"""Render the production cast at native panel and 2x desk scale."""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from production import ART, DATA, ROOT, read_json, roster


TYPES = dict(zip("normal fire water electric grass ice fighting poison ground flying psychic bug rock ghost dragon dark steel fairy".split(),
                 "노말 불꽃 물 전기 풀 얼음 격투 독 땅 비행 에스퍼 벌레 바위 고스트 드래곤 악 강철 페어리".split()))
PREVIEW = ROOT / "docs/media/preview"


def entries(group):
    manifest = roster()
    jobs = read_json(DATA / "trainers.json")["jobs"]
    league = read_json(DATA / "league.json")
    rows = []
    if group in ("jobs", "desk"):
        for job in jobs:
            pattern = manifest["jobs"][job["id"]]["files"]["idle"]
            rows.append((job["name"], " · ".join(TYPES[t] for t in job["types"]), pattern.format(variant=0)))
    if group in ("league", "desk"):
        for row in league:
            rank = {"gym": "관장", "elite": "사천왕", "champion": "챔피언"}[row["mode"]]
            rows.append((row["name"], rank + " · " + TYPES[row["theme"]], manifest["league"][row["id"]]["files"]["idle"]))
    if group in ("legends", "desk"):
        legends = sorted((row for row in read_json(DATA / "legends.json") if "pair" in row), key=lambda row: row["pair"])
        if group == "legends":
            # One column per weekly pair, with its partners in the two rows.
            legends = legends[::2] + legends[1::2]
        for row in legends:
            rows.append((row["name"], row["title"] + " · " + TYPES[row["theme"]], manifest["legends"][row["id"]]["files"]["idle"]))
    if group == "anonymous":
        masks = ["아이보리 반가면", "청록 방독면", "분홍 눈가리개"]
        agent = manifest["anonymous"]["anonymous"]
        for variant in agent["variants"]:
            for pose, label in (("idle", "대기"), ("throw", "던지기"), ("lose", "패배")):
                path = agent["files"][pose].format(variant=variant)
                rows.append((masks[variant], label, path))
    return rows


def draw_sheet(group, regular, bold):
    desk = group == "desk"
    rows = entries(group)
    title, subtitle, filename = {
        "league": ("리그 트레이너", "체육관 관장 8명   /   사천왕 4명   /   챔피언", "trainers-league.png"),
        "jobs": ("오늘의 트레이너", "36개 직업의 대표 외형   /   셀 일러스트", "trainers-sheet.png"),
        "legends": ("전설의 트레이너", "주간 대전   /   왼쪽부터 1~5조 · 같은 열의 두 사람이 함께 등장", "trainers-legends.png"),
        "desk": ("데스크 트레이너", "직업 대표 36명 · 리그 13명 · 전설의 트레이너 10명   /   64 × 96 도트 · 2배 표시", "trainers-desk-sheet.png"),
        "anonymous": ("어나니머스", "가면 쓴 요원 세 외형   /   왼쪽부터 대기 · 던지기 · 패배", "trainers-anonymous.png"),
    }[group]
    cols = {"league": 5, "legends": 5, "desk": 7, "jobs": 6, "anonymous": 3}[group]
    row_count = (len(rows) + cols - 1) // cols
    cw, ch = (172, 249) if desk else (198, 256)
    margin, head = 24, 105
    paper, ink, muted = "#f4f1e7", "#293536", "#50625c"
    image = Image.new("RGB", (2*margin+cw*cols, head+row_count*ch+margin), paper)
    draw = ImageDraw.Draw(image)
    def font(size, heavy=False):
        return ImageFont.truetype(str(bold if heavy else regular), size)
    title_font, meta_font, name_font = font(34, True), font(14), font(17, True)
    draw.text((margin, 13), title, font=title_font, fill=ink)
    draw.text((margin+2, 66), subtitle, font=meta_font, fill=muted)
    for i, (name, meta, path) in enumerate(rows):
        x, y = margin + i % cols * cw, head + i // cols * ch
        stage = "#dce4db" if i // cols % 2 == 0 else "#e4dfd5"
        draw.rounded_rectangle((x+3,y,x+cw-4,y+ch-7), radius=10, fill=stage)
        with Image.open((ART / "desk" if desk else ART) / path) as sprite:
            cel = sprite.resize((128, 192), Image.Resampling.NEAREST) if desk else sprite.convert("RGBA")
        image.paste(cel, (x+(cw-cel.width)//2, y+3), cel)
        label_font = name_font if draw.textlength(name, font=name_font) < cw-20 else font(14, True)
        draw.text((x+cw//2,y+194), name, anchor="mt", font=label_font, fill=ink)
        draw.text((x+cw//2,y+220), meta, anchor="mt", font=meta_font, fill=muted)
    image.save(PREVIEW / filename, optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    groups = ("league", "jobs", "legends", "desk", "anonymous")
    parser.add_argument("--group", choices=("all", *groups), default="all")
    parser.add_argument("--regular", type=Path, default=Path("C:/Windows/Fonts/malgun.ttf"))
    parser.add_argument("--bold", type=Path, default=Path("C:/Windows/Fonts/malgunbd.ttf"))
    args = parser.parse_args()
    for group in (groups if args.group == "all" else (args.group,)):
        draw_sheet(group, args.regular, args.bold)
