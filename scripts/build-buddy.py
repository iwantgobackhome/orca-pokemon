"""Build Orca's directory-format .codex-pet bundles from the project's private dex illustrations."""

import argparse
import json
import math
import os
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps


ROOT = Path(__file__).resolve().parents[1]
CELL = (192, 208)
FLOOR = 178
ROWS = (
    ("idle", [1680, 660, 660, 840, 840, 1920]),
    ("running-right", [120] * 7 + [220]),
    ("running-left", [120] * 7 + [220]),
    ("waving", [140, 140, 140, 280]),
    ("jumping", [140] * 4 + [280]),
    ("failed", [140] * 7 + [240]),
    ("waiting", [150] * 5 + [260]),
    ("running", [120] * 5 + [220]),
    ("review", [150] * 5 + [280]),
)
# Paw or forelimb landmarks as fractions of each starter's trimmed illustration.
PAWS = {1: (.20, .84), 2: (.85, .81), 3: (.25, .84), 4: (.10, .56),
        5: (.12, .65), 6: (.25, .60), 7: (.11, .49), 8: (.13, .60), 9: (.89, .53)}
FACES_RIGHT = {2, 9}
INK = (48, 67, 77, 234)
PAPER = (255, 252, 233, 247)


def load_art(number):
    with Image.open(ROOT / "sprites" / "dex" / f"{number}.png") as source:
        rgba = source.convert("RGBA")
    bounds = rgba.getbbox()
    if not bounds:
        raise ValueError(f"빈 그림입니다. 도감 번호 {number}")
    body = rgba.crop(bounds)
    body.thumbnail((137, 129), Image.Resampling.LANCZOS)
    return body


def wave_paw(body, landmark, strength):
    """Inverse mesh warp around a forelimb, fading toward its shoulder and the body."""
    pad = 16
    w, h = body.size
    layer = Image.new("RGBA", (w + 2 * pad, h + 2 * pad))
    layer.paste(body, (pad, pad))
    px, py = pad + w * landmark[0], pad + h * landmark[1]
    direction = -1 if landmark[0] < .5 else 1

    def lookup(x, y):
        falloff = math.exp(-(((x - px) / (.19 * w)) ** 2 + ((y - py) / (.20 * h)) ** 2))
        return (x - direction * 3.5 * strength * falloff, y + 11 * strength * falloff)

    mesh = []
    for y in range(0, layer.height, 10):
        for x in range(0, layer.width, 10):
            right, bottom = min(layer.width, x + 10), min(layer.height, y + 10)
            quad = (*lookup(x, y), *lookup(x, bottom), *lookup(right, bottom), *lookup(right, y))
            mesh.append(((x, y, right, bottom), quad))
    posed = layer.transform(layer.size, Image.Transform.MESH, mesh, resample=Image.Resampling.BICUBIC)
    return posed.crop(posed.getbbox())


def pose(state, i):
    """Horizontal displacement, elevation, x/y scale and turn (degrees)."""
    if state == "idle":
        breath = [0, .55, 1, .65, .15, -.35][i]
        return 0, 0, 1 - .014 * breath, 1 + .036 * breath, 1.6 * breath
    if state.startswith("running-"):
        t = math.tau * i / 8
        lift = (1 - math.cos(t * 2 - .25)) / 2
        return 3 * math.sin(t), 14 * lift, 1.06 - .11 * lift, .93 + .12 * lift, -4 - 6 * math.sin(t)
    if state == "waving":
        reach = [0, 1, .28, .8][i]
        return -2 * reach, reach, 1, 1 + .025 * reach, -5 * reach
    if state == "jumping":
        return [(0, 0, 1.08, .86, 2), (-2, 17, .94, 1.08, 6),
                (2, 39, .99, 1.02, -3), (4, 16, .95, 1.06, -5), (1, 0, 1.06, .90, -1)][i]
    if state == "failed":
        lean = [0, 9, 16, 8, 13, 9, 11, 6][i]
        return lean / 4, [1, 8, 1, 0, 0, 0, 0, 0][i], 1 + lean / 360, 1 - lean / 115, lean
    if state == "waiting":
        t = math.tau * i / 6
        return 1.5 * math.sin(t), 0, 1.015, .95 + .014 * math.cos(t), 4 + 2.7 * math.sin(t)
    if state == "running":
        t = math.tau * i / 6
        return 3 * math.sin(t), 4 + 4 * math.sin(t), 1 + .036 * math.cos(t), .97 + .045 * math.sin(t), 5 * math.sin(t)
    tilt = [1, 4, 9, 11, 7, 3][i]
    return -tilt / 3, 0, 1 + tilt / 350, 1 - tilt / 220, tilt


def drop_shadow(lift):
    shadow = Image.new("RGBA", CELL)
    radius = 41 - lift * .38
    d = ImageDraw.Draw(shadow)
    d.ellipse((96 - radius, FLOOR - 3, 96 + radius, FLOOR + 7), fill=(48, 62, 72, round(71 - lift * .7)))
    return shadow.filter(ImageFilter.GaussianBlur(2))


def accents(state, i, count, family, paw_side):
    """Small hand-drawn state cues. Draw large and downsample for clean transparent edges."""
    scale = 3
    surface = Image.new("RGBA", (CELL[0] * scale, CELL[1] * scale))
    d = ImageDraw.Draw(surface)
    t = math.tau * i / count

    def coords(points):
        return [round(v * scale) for v in points]

    def oval(x, y, rx, ry, color, outline=None, width=1):
        d.ellipse(coords((x - rx, y - ry, x + rx, y + ry)), fill=color, outline=outline, width=round(scale * width))

    def line(points, color, width):
        d.line(coords(points), fill=color, width=round(width * scale), joint="curve")

    def star(x, y, radius):
        points = []
        for k in range(8):
            a = k * math.pi / 4
            r = radius * (.34 if k % 2 else 1)
            points.extend((x + r * math.sin(a), y - r * math.cos(a)))
        d.polygon(coords(points), fill=(255, 215, 112, 252), outline=INK, width=scale)

    if state.startswith("running-"):
        for k in range(3):
            progress = (i / count + k / 3) % 1
            x, y = 58 - 33 * progress, 175 - 7 * math.sin(math.pi * progress)
            line((x - 5, y, x + 5, y - 1), (91, 107, 110, round(145 * (1 - progress))), 2)
    elif state == "waving":
        x = 30 if paw_side < .5 else 162
        y = [89, 77, 83, 75][i]
        star(x, y, [4, 8, 5, 7][i])
        star(x + (8 if paw_side < .5 else -8), y - 10, 3)
    elif state == "failed":
        for k in range(2):
            a = t + k * math.pi
            star(93 + 22 * math.cos(a), 48 + 6 * math.sin(a), 4.5 + math.sin(a))
    elif state == "waiting":
        for k in range(3):
            phase = (i - k) * math.pi / 3
            up = max(0, math.sin(phase))
            oval(132 + k * 10, 49 - 4 * up, 2.5 + up, 2.5 + up, PAPER, INK)
    elif state == "running":
        for k in range(2):
            p = (i / count + k / 2) % 1
            x, y = 152 + 5 * math.sin(math.tau * p), 128 - 49 * p
            if family == "water":
                oval(x, y, 4 + p * 2, 4 + p * 2, (119, 201, 236, 217), INK)
                oval(x - 1, y - 2, 1.3, 1.3, PAPER)
            elif family == "grass":
                d.polygon(coords((x-5, y+4, x-4, y-2, x+5, y-7, x+4, y+1)), fill=(120, 190, 118, 243), outline=INK, width=scale)
                line((x-4, y+4, x+3, y-4), INK, 1)
            elif family == "fire":
                d.polygon(coords((x-4, y+4, x-5, y, x+1, y-9, x+2, y-3, x+5, y, x+3, y+5)), fill=(251, 157, 68, 244), outline=INK, width=scale)
                oval(x, y + 2, 1.5, 2, (255, 229, 121, 250))
            else:
                star(x, y, 5)
    elif state == "review":
        x, y = 40 + 5 * math.cos(t), 128 + 13 * math.sin(t)
        line((x - 7, y + 7, x - 15, y + 16), INK, 6)
        line((x - 9, y + 10, x - 14, y + 15), (221, 169, 101, 255), 2)
        oval(x, y, 10, 10, (168, 225, 234, 190), INK, 2)
        line((x - 5, y - 2, x - 2, y - 5, x + 1, y - 5), PAPER, 2)
    return surface.resize(CELL, Image.Resampling.LANCZOS)


def render_frame(art, number, family, state, i, count):
    body = art
    landmark = PAWS.get(number, (.20, .64))
    right = state.startswith("running-")
    if right and number not in FACES_RIGHT:
        body = ImageOps.mirror(body)
    if state == "waving":
        body = wave_paw(body, landmark, [0, 1, .28, .8][i])
    dx, lift, sx, sy, angle = pose(state, i)
    body = body.resize((round(body.width * sx), round(body.height * sy)), Image.Resampling.LANCZOS)
    body = body.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    body = body.crop(body.getbbox())
    x, y = round((CELL[0] - body.width) / 2 + dx), round(FLOOR - lift - body.height)
    if x < 4 or y < 4 or x + body.width > CELL[0] - 4 or y + body.height > CELL[1] - 4:
        raise ValueError(f"프레임 여백 부족: {number}, {state}, {i}")
    frame = drop_shadow(lift)
    frame.alpha_composite(body, (x, y))
    frame.alpha_composite(accents(state, i, count, family, landmark[0]))
    return ImageOps.mirror(frame) if state == "running-left" else frame


def build(species, output):
    number = species["id"]
    art = load_art(number)
    family = species["types"][0]
    sheet = Image.new("RGBA", (CELL[0] * 8, CELL[1] * len(ROWS)))
    for row, (state, durations) in enumerate(ROWS):
        for i in range(len(durations)):
            sheet.paste(render_frame(art, number, family, state, i, len(durations)), (i * CELL[0], row * CELL[1]))
    bundle = output / f"{number}.codex-pet"
    manifest = {"id": f"orca-pokemon-{number}", "displayName": species["name"],
                "description": "포켓몬 도감 동행 · " + species["name"], "spritesheetPath": "spritesheet.webp"}
    # Keep Orca's built-in row durations by omitting frame, animations and uniform fps.
    bundle.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=bundle) as scratch:
        work = Path(scratch)
        sheet.save(work / "spritesheet.webp", quality=88, method=4, alpha_quality=100)
        (work / "pet.json").write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode())
        for name in ("spritesheet.webp", "pet.json"):
            os.replace(work / name, bundle / name)
    return bundle


def preview(bundle, number, state):
    row = next(r for r, (name, _) in enumerate(ROWS) if name == state)
    durations = ROWS[row][1]
    with Image.open(bundle / "spritesheet.webp") as sheet:
        frames = [sheet.crop((i * CELL[0], row * CELL[1], (i + 1) * CELL[0], (row + 1) * CELL[1]))
                  for i in range(len(durations))]
    output = bundle.parent / "previews" / f"{number}-{state}.webp"
    output.parent.mkdir(exist_ok=True)
    frames[0].save(output, save_all=True, append_images=frames[1:], duration=durations,
                   loop=0, lossless=True, method=4)
    return output


def main():
    parser = argparse.ArgumentParser(description="오르카에 가져올 포켓몬 동행 펫 번들을 생성합니다.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--species", type=int, choices=range(1, 1026), metavar="1~1025", help="도감 번호")
    group.add_argument("--starters", action="store_true", help="스타터 세 계열 9종")
    parser.add_argument("--output", type=Path, default=ROOT / "pets", help="번들을 저장할 폴더")
    parser.add_argument("--preview", choices=[name for name, _ in ROWS], help="선택한 동작의 움직이는 미리보기 추가")
    args = parser.parse_args()
    catalog = json.loads((ROOT / "data/pokedex.json").read_text(encoding="utf-8"))
    for number in (range(1, 10) if args.starters else (args.species,)):
        bundle = build(catalog[number - 1], args.output)
        print(bundle)
        if args.preview:
            print(preview(bundle, number, args.preview))


if __name__ == "__main__":
    main()
