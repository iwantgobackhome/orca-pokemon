"""Render the A/B idle comparison at panel scale."""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from build import CAST, PILOT, ROOT


NAMES = ("프론트엔드 개발자", "SRE / 온콜 엔지니어", "샘주", "별모아")
ROLES = ("오늘의 트레이너", "오늘의 트레이너", "첫 관장 · 풀", "챔피언 · 페어리")
PROPS = ("노트북 · 커서 핀", "서버랙 가방 · 헤드셋", "물뿌리개 · 새싹 두건", "별사탕 지휘봉 · 연미복")
CREAM, INK, MUTED = "#f7f4eb", "#252b36", "#526158"


def draw_sheet(regular, bold):
    def font(size, heavy=False):
        return ImageFont.truetype(str(bold if heavy else regular), size)

    sheet = Image.new("RGB", (982, 1056), CREAM)
    draw = ImageDraw.Draw(sheet)
    draw.text((34, 20), "트레이너 시안", font=font(37, True), fill=INK)
    draw.text((36, 81), "A   셀 일러스트  ·  256 × 384", font=font(16), fill=INK)
    draw.text((375, 81), "B   픽셀아트  ·  96 × 144", font=font(16), fill=INK)
    draw.text((725, 81), "표시 캔버스  128 × 192", font=font(16), fill=MUTED)
    left, column, first_y, row_height = 233, 180, 170, 211
    for group, (title, bg) in enumerate((("밝은 배경", "#e6ece1"), ("어두운 배경", "#24303a"))):
        x = left + group * column * 2
        draw.rounded_rectangle((x, 123, x + 2*column - 5, 1013), radius=14, fill=bg)
        fg = INK if group == 0 else "#e8eee7"
        draw.text((x+15, 132), title, font=font(15, True), fill=fg)
        for index, (key, name, role, prop) in enumerate(zip(CAST, NAMES, ROLES, PROPS)):
            y = first_y + index * row_height
            if group == 0:
                draw.text((35, y+50), role, font=font(15), fill=MUTED)
                draw.text((33, y+76), name, font=font(19, True), fill=INK)
                draw.text((35, y+116), prop, font=font(14), fill=MUTED)
            if index:
                draw.line((x+10, y-5, x+2*column-15, y-5), fill="#c5d1c4" if group==0 else "#3e5058")
            for variant, directory in enumerate(("panel", "pixel")):
                cell_x = x + variant * column
                with Image.open(PILOT / directory / f"{key}-idle.png") as src:
                    sprite = src.resize((128, 192), Image.Resampling.NEAREST)
                sheet.paste(sprite, (cell_x + (column-128)//2, y+2), sprite)
                draw.text((cell_x+11, y+5), "AB"[variant], font=font(14, True), fill=fg)
    return sheet


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--regular", type=Path, default=Path("C:/Windows/Fonts/malgun.ttf"))
    parser.add_argument("--bold", type=Path, default=Path("C:/Windows/Fonts/malgunbd.ttf"))
    args = parser.parse_args()
    draw_sheet(args.regular, args.bold).save(ROOT / "docs/media/preview/trainer-pilot-sheet.png", optimize=True)
