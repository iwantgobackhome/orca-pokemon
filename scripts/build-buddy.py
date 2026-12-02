"""Build the personal Orca companion collection using the selected art for each species."""

import argparse
import json
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

from buddy_pmd import render_pmd
from buddy_sources import fetch


ROOT = Path(__file__).resolve().parents[1]
CELL = (192, 208)
SIZE = (1536, 1872)
ROWS = (
    ("idle", [1680, 660, 660, 840, 840, 1920]),
    ("running-right", [120] * 7 + [220]),
    ("running-left", [120] * 7 + [220]),
    ("waving", [140] * 3 + [280]),
    ("jumping", [140] * 4 + [280]),
    ("failed", [140] * 7 + [240]),
    ("waiting", [150] * 5 + [260]),
    ("running", [120] * 5 + [220]),
    ("review", [150] * 5 + [280]),
)


def render_loop(data, pixel_art, *, allow_still=False):
    """Keep the original pose and motion, with one crop and scale for the whole character."""
    with Image.open(BytesIO(data)) as source:
        if source.n_frames < 2 and not allow_still:
            raise ValueError("움직이는 원본 파일이 필요합니다.")
        stops = [i * source.n_frames // 8 for i in range(8)]
        frames = []
        for stop in stops:
            source.seek(stop)
            frames.append(source.convert("RGBA"))
    bounds = [box for frame in frames if (box := frame.getchannel("A").getbbox())]
    if not bounds:
        raise ValueError("원본의 모든 프레임이 비어 있습니다.")
    area = (min(b[0] for b in bounds), min(b[1] for b in bounds),
            max(b[2] for b in bounds), max(b[3] for b in bounds))
    width, height = area[2] - area[0], area[3] - area[1]
    scale = min(158 / width, 154 / height)
    if pixel_art and scale >= 1:
        scale = int(scale)
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    resize = Image.Resampling.NEAREST if pixel_art else Image.Resampling.LANCZOS
    cells = []
    for frame in frames:
        cell = Image.new("RGBA", CELL)
        cell.alpha_composite(frame.crop(area).resize(size, resize), ((CELL[0] - size[0]) // 2, 178 - size[1]))
        cells.append(cell)
    sheet = Image.new("RGBA", SIZE)
    for row, (state, durations) in enumerate(ROWS):
        for i in range(len(durations)):
            cell = cells[i * len(cells) // len(durations)]
            if state == "running-right":
                cell = ImageOps.mirror(cell)
            sheet.paste(cell, (CELL[0] * i, CELL[1] * row))
    return sheet


def packed_sheet(data, pixel_art):
    """Adapt the battle-facing movement rows and preserve a margin around every pose."""
    with Image.open(BytesIO(data)) as original:
        if (original.format != "WEBP" or original.size != SIZE or original.n_frames != 1 or
                "A" not in original.getbands()):
            raise ValueError("펫 번들의 시트 규격을 확인하세요.")
        sheet = original.convert("RGBA")
    cells = []
    for row, (_, durations) in enumerate(ROWS):
        # PokéPets uses its original left-facing battle pose in row 1 and a
        # mirrored pose in row 2. Orca plays row 1 when moving right.
        source_y = {1: 2, 2: 1}.get(row, row) * CELL[1]
        for col in range(len(durations)):
            x, y = col * CELL[0], row * CELL[1]
            cell = sheet.crop((x, source_y, x + CELL[0], source_y + CELL[1]))
            bounds = cell.getchannel("A").getbbox()
            if bounds is None:
                raise ValueError("펫 번들의 동작 프레임이 비어 있습니다.")
            cells.append((x, y, cell, bounds))
    left = min(b[0] for _, _, _, b in cells)
    top = min(b[1] for _, _, _, b in cells)
    right = max(b[2] for _, _, _, b in cells)
    bottom = max(b[3] for _, _, _, b in cells)
    margin = 4
    # Crop every pose around the same union, preserving jumps and the character's scale.
    width, height = right - left, bottom - top
    scale = min(1, (CELL[0] - 2 * margin) / width, (CELL[1] - 2 * margin) / height)
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    dx = max(margin, min(left, CELL[0] - margin - size[0]))
    dy = max(margin, min(top, CELL[1] - margin - size[1]))
    normalized = Image.new("RGBA", SIZE)
    for x, y, cell, _ in cells:
        crop = cell.crop((left, top, right, bottom))
        if crop.size != size:
            crop = crop.resize(size, Image.Resampling.NEAREST if pixel_art else Image.Resampling.LANCZOS)
        normalized.paste(crop, (x + dx, y + dy))
    result = BytesIO()
    normalized.save(result, "WEBP", lossless=True, method=2)
    return result.getvalue()


def sheet_bytes(entry, cache):
    kind, url = entry["kind"], entry["base"]
    if kind in ("pokepets-2d", "pokepets-3d"):
        return packed_sheet(fetch(url, cache), pixel_art=kind == "pokepets-2d")
    if kind in ("pmd", "pmd-idle"):
        sheet = render_pmd(entry, lambda name: fetch(url + "/" + name, cache))
    elif kind in ("showdown-2d", "pokeapi-3d"):
        sheet = render_loop(fetch(url, cache), pixel_art=kind == "showdown-2d")
    else:
        raise ValueError(f"지원하지 않는 그림 출처입니다. {kind}")
    if sheet.mode != "RGBA" or sheet.size != SIZE:
        raise ValueError("시트 크기나 투명 배경을 확인하세요.")
    data = BytesIO()
    sheet.save(data, "WEBP", lossless=kind != "pokeapi-3d", quality=88, method=2)
    return data.getvalue()


def build(species, entry, output, cache):
    number, name = species["id"], species["name"]
    data = sheet_bytes(entry, cache)
    manifest = {"id": f"orca-pokemon-{number}", "displayName": name,
                "description": "포켓몬 도감 동행 · " + name, "spritesheetPath": "spritesheet.webp"}
    bundle = output / f"{number}.codex-pet"
    bundle.mkdir(parents=True, exist_ok=True)
    strips = output / "panel-idle"
    strips.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=bundle) as temp:
        work = Path(temp)
        # The sidebar needs six idle frames, while the native pet uses the full atlas.
        with Image.open(BytesIO(data)) as image:
            strip = image.crop((0, 0, SIZE[0], CELL[1])).resize((768, 104),
                Image.Resampling.LANCZOS if entry["kind"].endswith("-3d") else Image.Resampling.NEAREST)
            strip.save(work / "idle.webp", lossless=not entry["kind"].endswith("-3d"), quality=85, method=2)
        if (work / "idle.webp").stat().st_size > 96 * 1024:
            raise ValueError("패널용 대기 그림이 너무 큽니다.")
        (work / "spritesheet.webp").write_bytes(data)
        (work / "pet.json").write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode())
        for filename in ("spritesheet.webp", "pet.json"):
            os.replace(work / filename, bundle / filename)
        os.replace(work / "idle.webp", strips / f"{number}.webp")
    return bundle


def preview(bundle, number, state):
    row = next(i for i, (name, _) in enumerate(ROWS) if name == state)
    durations = ROWS[row][1]
    with Image.open(bundle / "spritesheet.webp") as sheet:
        frames = [sheet.crop((i * CELL[0], row * CELL[1], (i + 1) * CELL[0], (row + 1) * CELL[1]))
                  for i in range(len(durations))]
    out = bundle.parent / "previews" / f"{number}-{state}.webp"
    out.parent.mkdir(exist_ok=True)
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=durations, loop=0, lossless=True)
    return out


def main():
    parser = argparse.ArgumentParser(description="도감 번호에 맞는 Orca 동행 펫 번들을 생성합니다.")
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--species", type=int, choices=range(1, 1026), metavar="1~1025")
    which.add_argument("--starters", action="store_true")
    which.add_argument("--all", action="store_true")
    parser.add_argument("--output", type=Path, default=ROOT / "pets")
    parser.add_argument("--cache", type=Path, default=Path(os.environ.get("LOCALAPPDATA") or Path.home()) /
                        "orca-pokemon" / "art-cache")
    parser.add_argument("--offline", action="store_true", help="이미 받은 원본만 사용합니다.")
    parser.add_argument("--jobs", type=int, choices=range(1, 17), default=6, metavar="1~16")
    parser.add_argument("--preview", choices=[name for name, _ in ROWS])
    args = parser.parse_args()
    if args.offline:
        os.environ["ORCA_POKEMON_ART_OFFLINE"] = "1"
    catalog = json.loads((ROOT / "data/pokedex.json").read_text(encoding="utf-8"))
    sources = json.loads((ROOT / "data/companion-sources.json").read_text(encoding="utf-8"))["species"]
    numbers = range(1, 1026) if args.all else range(1, 10) if args.starters else [args.species]
    errors = 0
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        tasks = {pool.submit(build, catalog[n - 1], sources[str(n)], args.output, args.cache): n for n in numbers}
        for done, task in enumerate(as_completed(tasks), 1):
            n = tasks[task]
            try:
                bundle = task.result()
                if args.preview:
                    preview(bundle, n, args.preview)
                if len(numbers) <= 9 or done % 50 == 0 or done == len(numbers):
                    print(f"{done}/{len(numbers)}  {bundle}", flush=True)
            except Exception as exc:
                print(f"#{n:04} {catalog[n - 1]['name']} · {exc}", file=sys.stderr, flush=True)
                errors += 1
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
