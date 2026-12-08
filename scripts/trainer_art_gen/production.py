"""Import green-screen originals, build the panel/desk sprites and pack the desk atlas."""
import argparse
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from build import ROOT, key_green, on_baseline


SCRIPTS = Path(__file__).resolve().parent
ART = ROOT / "sprites/trainers"
DATA = ROOT / "data"
PANEL_SIZE = (128, 192)
DESK_SIZE = (64, 96)
DESK_FLOOR = 88
INK = (49, 35, 53)
LANCZOS = Image.Resampling.LANCZOS
GROUPS = ("jobs", "league", "legends", "anonymous")


def read_json(path):
    return json.loads(path.read_text("utf-8"))


def write_image(image, path, **options):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, **options)


def roster():
    jobs = read_json(DATA / "trainers.json")["jobs"]
    designs = {row["id"]: row for row in read_json(SCRIPTS / "job-designs.json")}
    entries = {}
    for job in jobs:
        key = job["id"]
        entry = {"className": job["name"], "concept": designs[key]["concept"], "variants": [0, 1, 2]}
        if "previousNames" in designs[key]:
            entry["previousNames"] = designs[key]["previousNames"]
        entry["files"] = {p: f"jobs/{key}/v{{variant}}-{p}.png" for p in ("idle", "throw")}
        entries[key] = entry
    named = {}
    for group in ("league", "legends"):
        named[group] = {}
        for row in read_json(DATA / f"{group}.json"):
            key = row["id"]
            named[group][key] = {"name": row["name"], "className": row["className"], "theme": row["theme"],
                                 "files": {p: f"{group}/{key}/{p}.png" for p in ("idle", "throw", "lose")}}
    anonymous = {"anonymous": {"className": read_json(DATA / "anonymous.json")["className"], "variants": [0, 1, 2],
                              "files": {p: f"anonymous/v{{variant}}-{p}.png" for p in ("idle", "throw", "lose")}}}
    return {"size": list(PANEL_SIZE), "base": "sprites/trainers/",
            "variantHash": {"algorithm": "fnv1a32-codepoints", "identity": ["name", "id", "jobId"], "modulus": 3},
            "jobs": entries, **named, "anonymous": anonymous}


def characters(manifest, group):
    for key, entry in manifest[group].items():
        for variant in entry.get("variants", [None]):
            actor = key if variant is None else f"{key}-v{variant}"
            paths = {pose: pattern.format(variant=variant) for pose, pattern in entry["files"].items()}
            yield actor, paths


def master(path, source):
    path = ART / "masters" / Path(path).with_suffix(".webp")
    if source is not None:
        if not source.exists():
            raise FileNotFoundError(source)
        with Image.open(source) as original:
            image = on_baseline(key_green(original))
        write_image(image, path, lossless=True, method=4, exact=True)
    with Image.open(path) as image:
        return image.convert("RGBA")


def desk_sample(frame):
    alpha = frame.getchannel("A")
    bounds = alpha.point(lambda a: 255 if a >= 128 else 0).getbbox()
    figure = frame.crop(bounds)
    scale = min(58 / figure.width, 78 / figure.height)
    size = (round(figure.width * scale), round(figure.height * scale))
    smooth = figure.resize(size, LANCZOS)
    # At this scale an iris can occupy a fraction of one cell. Preserve the
    # source's center sample alongside the area average in the top third.
    head = (0, 0, size[0], max(1, size[1] // 3))
    centers = figure.resize(size, Image.Resampling.NEAREST).crop(head)
    focused = Image.blend(smooth.crop(head), centers, 0.55)
    focused.putalpha(smooth.getchannel("A").crop(head))
    smooth.paste(focused, head)
    figure = smooth
    sample = Image.new("RGBA", DESK_SIZE)
    sample.alpha_composite(figure, ((sample.width - figure.width) // 2, DESK_FLOOR - figure.height))
    return sample


def shared_palette(samples):
    pixels = []
    for image in samples.values():
        rgba = np.asarray(image)
        pixels.append(rgba[:, :, :3][rgba[:, :, 3] >= 128])
        # Give small facial features and headwear a share of the palette;
        # otherwise a coat's large flat fields can absorb most swatches.
        upper = rgba[10:34]
        head = upper[:, :, :3][upper[:, :, 3] >= 128]
        pixels.extend((head, head))
    swatches = Image.fromarray(np.concatenate(pixels)[None, :, :])
    return swatches.quantize(colors=27, method=Image.Quantize.MEDIANCUT)


def pixel_finish(sample, palette, corrections):
    opaque = np.asarray(sample.getchannel("A")) >= 128
    rgb = sample.convert("RGB").filter(ImageFilter.UnsharpMask(0.8, 70, 5))
    mapped = rgb.quantize(palette=palette, dither=Image.Dither.NONE)
    colors = np.array(mapped.convert("RGB"))
    inside = opaque.copy()
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        inside &= np.roll(opaque, (dy, dx), axis=(0, 1))
    colors[opaque & ~inside] = INK
    for x, y, color in corrections:
        if not opaque[y, x]:
            raise ValueError(f"Retouch at {(x, y)} outside sprite")
        colors[y, x] = tuple(bytes.fromhex(color))
    colors[~opaque] = 0
    return Image.fromarray(np.dstack((colors, opaque.astype("uint8") * 255)))


def build_group(manifest, group, source, retouches):
    for actor, paths in characters(manifest, group):
        samples = {}
        for pose, path in paths.items():
            frame = master(path, None if source is None else source / f"{actor}-{pose}.png")
            write_image(frame.resize(PANEL_SIZE, LANCZOS), ART / path, optimize=True)
            samples[pose] = desk_sample(frame)
        palette = shared_palette(samples)
        for pose, path in paths.items():
            sprite = pixel_finish(samples[pose], palette, retouches.get(path, []))
            write_image(sprite, ART / "desk" / path, optimize=True)


def write_atlas(manifest):
    # Same record layout as desk/firmware/tools/ornaments.py. Cropping before
    # packing saves flash. Canvas origins restore foot placement at display time.
    frames = {}
    dest = ART / "desk/trainers.bin"
    # Existing desks address poses by index. Append the hidden trainer after the masked agents.
    actors = [actor for group in GROUPS for actor in characters(manifest, group)]
    actors.sort(key=lambda actor: actor[0] == "legend-von-neumann")
    with dest.open("wb") as stream:
        for _, paths in actors:
            for path in paths.values():
                with Image.open(ART / "desk" / path) as src:
                    x, y, right, bottom = src.getchannel("A").getbbox()
                    image = src.crop((x, y, right, bottom))
                offset = stream.tell()
                stream.write(struct.pack("<BBxx", *image.size))
                r, g, b, a = np.asarray(image, dtype="uint16").transpose(2, 0, 1)
                color = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)
                stream.write(color.astype("<u2").tobytes())
                stream.write(a.astype("uint8").tobytes())
                stream.write(bytes(-stream.tell() % 4))
                frames[path] = {"offset": offset, "x": x, "y": y}
    manifest["desk"] = {"base": "sprites/trainers/desk/", "size": list(DESK_SIZE),
                        "scale": 2, "baseline": DESK_FLOOR, "atlas": "trainers.bin",
                        "format": "ornament-rgb565le-a8", "bytes": dest.stat().st_size, "frames": frames}


def write_lookup(manifest):
    path = ROOT / "panel/trainer-art.js"
    text = path.read_text("utf-8")
    start = text.index("  // BEGIN GENERATED ROSTER")
    end = text.index("  // END GENERATED ROSTER")
    jobs = []
    for key, entry in manifest["jobs"].items():
        for name in [entry["className"], *entry.get("previousNames", [])]:
            jobs.append("    " + json.dumps([name, key], ensure_ascii=False) + ",")
    ids = ["    " + json.dumps([key, group]) + "," for group in ("league", "legends") for key in manifest[group]]
    block = ["  // BEGIN GENERATED ROSTER", "  const jobs = new Map([", *jobs, "  ])",
             "  const named = new Map([", *ids, "  ])", ""]
    path.write_text(text[:start] + "\n".join(block) + text[end:], encoding="utf-8", newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="optional directory of original green-screen PNGs")
    parser.add_argument("--group", choices=("all", *GROUPS), default="all")
    args = parser.parse_args()
    manifest = roster()
    retouches = read_json(SCRIPTS / "desk-retouch.json")
    groups = GROUPS if args.group == "all" else (args.group,)
    for group in groups:
        build_group(manifest, group, args.source, retouches)
    if args.group in ("all", "anonymous"):
        write_atlas(manifest)
        (DATA / "trainer-art.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
                                             encoding="utf-8", newline="\n")
        write_lookup(manifest)


if __name__ == "__main__":
    main()
