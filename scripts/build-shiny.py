"""Rebuild or verify the offline shiny art using the shipped source/hash manifest."""

import argparse
import importlib
import io
import json
import re
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

import buddy_sources
from buddy_pmd import render_pmd


battle = importlib.import_module("build-battle")
buddy = importlib.import_module("build-buddy")
ROOT = battle.ROOT
INDEX = ROOT / "data" / "shiny-sources.json"
CACHE = ROOT / ".orca" / "shiny-sources"
POKEMON = f"{buddy_sources.RAW}/PokeAPI/sprites/{buddy_sources.POKEAPI_REV}/sprites/pokemon"
IDS = range(1, 1026)
OUTPUT = {"dex": "sprites/dex-shiny", "battle": "sprites/battle-shiny", "idle": "pets/panel-idle-shiny"}
EXT = {"dex": "png", "battle": "webp", "idle": "webp"}
NORMAL_BATTLE = json.loads(battle.INDEX.read_bytes())
COMPANIONS = json.loads(buddy_sources.INDEX.read_bytes())["species"]


def source_url(number, kind, family):
    if kind == "dex" and family == "official-artwork":
        return f"{POKEMON}/other/official-artwork/shiny/{number}.png"
    if kind == "idle":
        if family == "pmd":
            return f"{buddy_sources.PMD}/{number:04}/0000/0001"
        if family == "bw":
            return f"{buddy_sources.BW}/shiny/{number}.gif"
        if family == "showdown":
            return f"{POKEMON}/other/showdown/shiny/{number}.gif"
    row = NORMAL_BATTLE["species"][str(number)]
    if kind in ("battle", "idle") and family == row["source"]:
        collection = NORMAL_BATTLE["sources"][family]
        base = collection["baseUrl"]
        if base.startswith(POKEMON + "/versions/"):
            return f"{base}/shiny/{number}.{collection['extension']}"
    raise ValueError(f"Unexpected {kind} source collection {family!r} for #{number}")


def read_source(cache, url, expected):
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError(f"Missing source SHA-256 for {url}")
    path = buddy_sources.cache_path(url, cache)
    if path.exists():
        data = path.read_bytes()
        buddy_sources._verify(url, data, expected)
        return data
    data = buddy_sources._download(url)  # fixed host/path, redirects disabled
    buddy_sources._verify(url, data, expected)
    battle.write_atomic(path, data)
    return data


def dex_image(number, data):
    # Art scans have different padding. Fit the visible pose to the same centre
    # and bounding box as the shipped portrait; preserve the artwork's aspect.
    with Image.open(ROOT / "sprites" / "dex" / f"{number}.png") as normal:
        canvas = Image.new("RGBA", normal.size)
        left, top, right, bottom = normal.convert("RGBA").getbbox()
    with Image.open(io.BytesIO(data), formats=["PNG"]) as src:
        art = src.convert("RGBA")
    crop = art.crop(art.getbbox())
    scale = min((right - left) / crop.width, (bottom - top) / crop.height)
    size = (max(1, round(crop.width * scale)), max(1, round(crop.height * scale)))
    art = crop.resize(size, Image.Resampling.LANCZOS)
    canvas.paste(art, ((left + right - art.width) // 2, (top + bottom - art.height) // 2))
    output = io.BytesIO()
    canvas.quantize(128, Image.Quantize.FASTOCTREE).save(output, format="PNG", optimize=True)
    return output.getvalue()


def battle_image(number, data, family, cache):
    def original():
        row = NORMAL_BATTLE["species"][str(number)]
        url = source_url(number, "battle", family).replace("/shiny/", "/")
        return read_source(cache, url, row["sourceSha256"])

    return render_shiny_battle(data, battle.TARGET / f"{number}.webp", original, family == "bw")


def render_shiny_battle(data, normal_path, original, pixel_art=False):
    # Reuse the normal front's sample times and resolution. The normal builder's
    # size estimator would otherwise change the cadence just because colours differ.
    with Image.open(normal_path) as normal:
        normal_size = normal.size
        edge = max(normal.size)
        if pixel_art:
            # Two pixels of margin on either side at the shipped pixel-art scale.
            return battle.render(data, pixel_art=True, pixel_side=edge - 4)[0]
        times, time = [], 0
        for index in range(normal.n_frames):
            normal.seek(index)
            normal.load()
            times.append(time)
            time += normal.info["duration"]
    poses, starts, elapsed, bounds, _ = battle.read_poses(data)
    at = dict(zip(starts, poses))
    if time != elapsed or not all(t in at for t in times):
        # Some upstream shiny captures have their own timestamps and poses.
        return battle.render(data)[0]
    selected = [at[t] for t in times]
    side = next(s for s in range(1, edge) if s + 2 * max(3, round(s * 0.027)) == edge)
    margin = (edge - side) // 2
    width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
    scale = min(1, side / max(width, height))
    if tuple(round(n * scale) + 2 * margin for n in (width, height)) != normal_size:
        # Some captures contain stray pixels outside the model. Reuse the normal
        # camera crop, computed from its hash-pinned original, to preserve framing.
        bounds = battle.read_poses(original())[3]
    quality = {164: 70, 150: 68, 128: 60}.get(side, 74)
    for q in (quality, quality - 8, quality - 16, quality - 24):
        output = battle.encode(selected, times, elapsed, bounds, side, len(times), q)
        if len(output) <= battle.MAX_BYTES:
            return output
    return battle.render(data)[0]


def idle_strip(sheet, pixel_art):
    strip = sheet.crop((0, 0, buddy.SIZE[0], buddy.CELL[1])).resize(
        (768, 104), Image.Resampling.NEAREST if pixel_art else Image.Resampling.LANCZOS)
    output = io.BytesIO()
    strip.save(output, "WEBP", lossless=pixel_art, quality=85, method=2)
    return output.getvalue()


def pmd_strip(number, entry, cache):
    # All nine actions contribute to the renderer's scale and anchor.
    used = set()

    def fetch(name):
        if not re.fullmatch(r"AnimData\.xml|[A-Za-z0-9_-]+-Anim\.png", name):
            raise ValueError(f"Unexpected SpriteCollab filename {name!r}")
        used.add(name)
        return read_source(cache, entry["url"] + "/" + name, entry["files"][name])

    sheet = render_pmd(COMPANIONS[str(number)], fetch)
    if used != entry["files"].keys():
        raise ValueError("SpriteCollab action list differs from manifest")
    return idle_strip(sheet, True)


def build(number, kind, entry, cache):
    family = entry["source"]
    if family == "pmd":
        return pmd_strip(number, entry, cache)
    data = read_source(cache, entry["url"], entry["sourceSha256"])
    if kind == "dex":
        return dex_image(number, data)
    if kind == "battle":
        with Image.open(io.BytesIO(data), formats=[Path(entry["url"]).suffix[1:].upper()]) as original:
            if original.n_frames != entry["sourceFrames"]:
                raise ValueError("Source frame count differs from manifest")
        return battle_image(number, data, family, cache)
    pixel_art = family == "bw"
    return idle_strip(buddy.render_loop(data, pixel_art), pixel_art)


def battle_container(data):
    """Apply the same RIFF chunk, padding and loop checks as the host before decoding."""
    if (len(data) < 30 or data[:4] != b"RIFF" or int.from_bytes(data[4:8], "little") != len(data) - 8
            or data[8:20] != b"WEBPVP8X\x0a\x00\x00\x00" or not data[20] & 2):
        raise ValueError("Expected an animated VP8X container")
    offset, frames, animation = 30, 0, False
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError("Incomplete WebP chunk header")
        tag, size = struct.unpack_from("<4sI", data, offset)
        end = offset + 8 + size + size % 2
        if end > len(data):
            raise ValueError("Incomplete WebP chunk")
        if tag == b"ANIM":
            if animation or size != 6 or data[offset + 12:offset + 14] != b"\0\0":
                raise ValueError("Invalid WebP loop header")
            animation = True
        elif tag == b"ANMF":
            if not animation or size < 24:
                raise ValueError("Invalid WebP animation frame")
            frames += 1
        offset = end
    if frames < 2:
        raise ValueError("Expected at least two ANMF chunks")
    return frames


def inspect_image(kind, data):
    if kind == "battle":
        frames = battle_container(data)
        stats = battle.inspect(data)
        if stats["frames"] != frames:
            raise ValueError("WebP frame count differs from its container")
        return stats
    if len(data) > 96 * 1024:
        raise ValueError(f"{kind} exceeds 96 KiB")
    with Image.open(io.BytesIO(data), formats=[EXT[kind].upper()]) as image:
        if image.n_frames != 1:
            raise ValueError(f"Expected one {kind} image")
        alpha = image.convert("RGBA").getchannel("A")
        low, high = alpha.getextrema()
        if low != 0 or high < 128:
            raise ValueError(f"Expected visible art and transparency in {kind}")
        if kind == "dex":
            if max(image.size) > 160 or image.mode != "P" or len(image.palette.palette) > 128 * 3:
                raise ValueError("Expected an indexed PNG with at most 128 colours and 160 pixels per side")
        else:
            if image.size != (768, 104):
                raise ValueError("Expected a 768 by 104 idle strip")
            slots = [alpha.crop((i * 96, 0, (i + 1) * 96, 104)).getbbox() for i in range(8)]
            if not all(slots[:6]) or any(slots[6:]):
                raise ValueError("Expected six visible idle poses and two empty cells")
        return dict(width=image.width, height=image.height, bytes=len(data))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Check shipped assets offline")
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--output", type=Path, default=ROOT, help="Root for the three output directories")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("ids", type=int, nargs="*", help="National Dex IDs (default: 1 through 1025)")
    args = parser.parse_args()
    numbers = list(dict.fromkeys(args.ids)) or list(IDS)
    if args.jobs < 1 or any(number not in IDS for number in numbers):
        parser.error("Use positive --jobs and National Dex IDs from 1 to 1025")
    manifest = json.loads(INDEX.read_bytes())
    if manifest["sourceRevisions"] != {"PokeAPI/sprites": buddy_sources.POKEAPI_REV,
                                       "PMDCollab/SpriteCollab": buddy_sources.PMD_REV}:
        raise ValueError("Unexpected shiny source revisions")
    species = manifest["species"]
    if set(species) != {str(n) for n in IDS}:
        raise ValueError("Incomplete shiny species map")
    if args.verify and not args.ids:
        for kind, directory in OUTPUT.items():
            expected = {f"{n}.{EXT[kind]}" for n in IDS if species[str(n)][kind] is not None}
            if {p.name for p in (args.output / directory).iterdir() if p.is_file()} != expected:
                raise ValueError(f"Unexpected inventory in {directory}")

    def process(number):
        row = species[str(number)]
        normal = NORMAL_BATTLE["species"][str(number)]
        if row["defaultPokemon"] != normal["defaultPokemon"]:
            raise ValueError(f"#{number} default form mismatch")
        for kind, directory in OUTPUT.items():
            entry = row[kind]
            path = args.output / directory / f"{number}.{EXT[kind]}"
            missing = manifest["missing"].get(kind, {}).get(str(number))
            if entry is None:
                if path.exists() or not missing or not missing["reason"]:
                    raise ValueError(f"#{number} {kind}: missing source record and inventory disagree")
                continue
            try:
                if missing or entry["url"] != source_url(number, kind, entry["source"]):
                    raise ValueError("Source URL differs from the pinned shiny default form")
                if kind == "battle" and entry["sourceSha256"] == normal["sourceSha256"]:
                    raise ValueError("Upstream shiny front is identical to the normal source")
                if args.verify:
                    data = path.read_bytes()
                else:
                    data = build(number, kind, entry, args.cache)
                stats = inspect_image(kind, data)
                if battle.sha256(data) != entry["sha256"] or any(entry[k] != v for k, v in stats.items()):
                    raise ValueError("Output differs from manifest")
                if not args.verify:
                    battle.write_atomic(path, data)
            except Exception as exc:
                raise ValueError(f"#{number} {kind}: {exc}") from exc

    with ThreadPoolExecutor(args.jobs) as pool:
        list(pool.map(process, numbers))
    for kind in OUTPUT:
        entries = [species[str(n)][kind] for n in numbers if species[str(n)][kind]]
        print(f"Verified {kind}: {len(entries)}/{len(numbers)}, {sum(e['bytes'] for e in entries):,} bytes")
        for n in numbers:
            if species[str(n)][kind] is None:
                print(f"  #{n}: {manifest['missing'][kind][str(n)]['reason']}")


if __name__ == "__main__":
    main()
