"""Build a size-limited pixel-art GIF from numbered framebuffer PNGs."""

import argparse
import json
import math
import re
import sys
from collections import Counter
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

from PIL import Image, ImageChops


DEFAULT_MAX_BYTES = 2_000_000
NEAREST = Image.Resampling.NEAREST


def numbered_pngs(folder):
    frames = {}
    for path in folder.iterdir():
        match = re.search(r"(\d+)$", path.stem)
        if path.suffix.lower() != ".png" or not match or not path.is_file():
            continue
        number = int(match[1])
        if number in frames:
            raise ValueError(f"duplicate frame number: {frames[number].name} and {path.name}")
        frames[number] = path
    if not frames:
        raise ValueError(f"no numbered PNG frames in {folder}")
    return [frames[number] for number in sorted(frames)]


def read_settings(folder, dt_ms, crop):
    path = folder / "meta.json"
    meta = json.loads(path.read_text(encoding="utf-8-sig")) if path.exists() else {}
    if not isinstance(meta, dict):
        raise ValueError("meta.json must contain an object")
    dt = meta.get("dt_ms", 100) if dt_ms is None else dt_ms
    if type(dt) not in (float, int) or not math.isfinite(dt) or dt <= 0:
        raise ValueError("dt_ms must be a positive finite number")
    loop = meta.get("loop", 0)
    if isinstance(loop, bool):
        loop = 0 if loop else None
    elif type(loop) is not int or not 0 <= loop <= 65535:
        raise ValueError("loop must be true, false, or an integer from 0 to 65535")
    box = meta.get("crop") if crop is None else crop
    if box is not None and not (
        isinstance(box, (list, tuple)) and len(box) == 4 and all(type(x) is int for x in box)
    ):
        raise ValueError("crop must contain four integer coordinates")
    return dt, loop, box


def read_frame(path, size, crop, scale):
    with Image.open(path) as source:
        if source.size != size:
            raise ValueError(f"{path.name} is {source.size}, expected {size}")
        image = source.crop(crop) if crop else source
        if "A" in image.getbands() or "transparency" in image.info:
            rgba = image.convert("RGBA")
            image = Image.new("RGB", image.size)
            image.paste(rgba, mask=rgba.getchannel("A"))
        else:
            image = image.convert("RGB")
        if scale == 0.5:
            image = image.resize(tuple(max(1, n // 2) for n in image.size), NEAREST)
        return image


def shared_palette(counts):
    if len(counts) <= 256:
        return b"".join(bytes(color) for color in sorted(counts))
    # Weight by pixel frequency across the sequence. Include even rare sprite colors.
    unit = max(1, counts.total() / 262_144)
    samples = b"".join(bytes(color) * max(1, round(n / unit)) for color, n in counts.items())
    strip = Image.frombytes("RGB", (len(samples) // 3, 1), samples)
    return bytes(strip.quantize(colors=256, method=Image.Quantize.MEDIANCUT).getpalette())


def indexed_frames(paths, crop, scale):
    with Image.open(paths[0]) as first:
        size = first.size
    if crop:
        left, top, right, bottom = crop
        if not (0 <= left < right <= size[0] and 0 <= top < bottom <= size[1]):
            raise ValueError(f"crop is empty or outside the {size[0]} x {size[1]} frame")
    # Read twice so only one RGB frame and the final indexed sequence occupy memory.
    counts = Counter()
    for path in paths:
        rgb = read_frame(path, size, crop, scale)
        for n, color in rgb.getcolors(rgb.width * rgb.height):
            counts[color] += n
    palette = shared_palette(counts)
    swatch = Image.new("P", (1, 1))
    swatch.putpalette(palette)
    indices = {tuple(palette[i:i + 3]): i // 3 for i in range(0, len(palette), 3)}
    frames = []
    for path in paths:
        rgb = read_frame(path, size, crop, scale)
        if len(counts) <= 256:
            # Pillow's nearest-palette lookup can conflate adjacent RGB values.
            # A local lossless palette plus an exact index translation avoids that.
            local = rgb.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
            colors = local.getpalette()
            table = [0] * 256
            for _, i in local.getcolors():
                table[i] = indices[tuple(colors[3 * i:3 * i + 3])]
            frame = local.point(table)
            frame.putpalette(palette)
        else:
            frame = rgb.quantize(palette=swatch, dither=Image.Dither.NONE)
        frames.append(frame)
    return frames, palette


def distinct_indices(frames, allowed_pixels):
    kept = [0]
    for index in range(1, len(frames)):
        # Subtraction on P images compares the shared palette indices directly.
        delta = ImageChops.subtract_modulo(frames[kept[-1]], frames[index])
        if not delta.getbbox():
            continue
        if allowed_pixels and delta.width * delta.height - delta.histogram()[0] <= allowed_pixels:
            continue
        kept.append(index)
    return kept


def candidates(frames):
    kept = distinct_indices(frames, 0)
    yield kept
    tolerance = frames[0].width * frames[0].height // 1000
    if tolerance:
        near = distinct_indices(frames, tolerance)
        if near != kept:
            kept = near
            yield kept
    while len(kept) > 2:
        last = kept[-1]
        kept = kept[::2]
        if kept[-1] != last:
            kept.append(last)
        yield kept


def encode(frames, indices, palette, dt, loop):
    # GIF uses centiseconds. Rounding absolute times prevents cumulative drift.
    total = max(1, math.floor(len(frames) * dt / 10 + 0.5))
    images, starts = [], []
    for index in indices:
        tick = math.floor(index * dt / 10 + 0.5)
        if tick < total and (not starts or tick > starts[-1]):
            images.append(frames[index])
            starts.append(tick)
    durations = [10 * (end - start) for start, end in zip(starts, starts[1:] + [total])]
    if max(durations) > 655_350:
        raise ValueError("a frame hold exceeds GIF's maximum delay of 655.35 seconds")
    buffer = BytesIO()
    options = {} if loop is None else {"loop": loop}
    images[0].save(
        buffer, "GIF", save_all=True, append_images=images[1:], duration=durations,
        palette=palette, optimize=False, disposal=1, **options,
    )
    return buffer.getvalue()


def fit_gif(frames, palette, dt, loop, max_bytes):
    while True:
        for indices in candidates(frames):
            data = encode(frames, indices, palette, dt, loop)
            if len(data) <= max_bytes:
                return data, frames[0]
        size = frames[0].size
        if max(size) <= 240:
            raise ValueError(f"cannot fit within {max_bytes} bytes (last attempt: {len(data)} bytes)")
        smaller = tuple(max(1, round(n * 240 / max(size))) for n in size)
        frames = [frame.resize(smaller, NEAREST) for frame in frames]


def write_output(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(dir=path.parent, delete=False)
    staged = Path(temp.name)
    try:
        with temp:
            temp.write(data)
        staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)


def build(folder, output, *, scale=1, max_bytes=DEFAULT_MAX_BYTES, poster=None, dt_ms=None, crop=None):
    paths = numbered_pngs(folder)
    protected = {path.resolve() for path in paths} | {(folder / "meta.json").resolve()}
    if output.resolve() in protected or (poster and poster.resolve() in protected | {output.resolve()}):
        raise ValueError("GIF, poster and input files must have distinct paths")
    dt, loop, box = read_settings(folder, dt_ms, crop)
    frames, palette = indexed_frames(paths, box, scale)
    data, first = fit_gif(frames, palette, dt, loop, max_bytes)
    if poster:
        buffer = BytesIO()
        first.convert("RGB").save(buffer, "PNG")
        write_output(poster, buffer.getvalue())
    write_output(output, data)
    return len(data), first.size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="numbered PNG folder (parent folder for --batch)")
    parser.add_argument("output", type=Path, help="GIF file (output folder for --batch)")
    parser.add_argument("--batch", action="store_true", help="convert each immediate subfolder")
    parser.add_argument("--scale", type=float, choices=(0.5, 1), default=1)
    parser.add_argument("--crop", type=int, nargs=4, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"))
    parser.add_argument("--dt-ms", type=float, help="override the time per input frame")
    parser.add_argument("--max-bytes", type=int, default=DEFAULT_MAX_BYTES)
    parser.add_argument("--poster", type=Path, help="first-frame PNG file (poster folder for --batch)")
    args = parser.parse_args()
    if args.max_bytes < 1:
        parser.error("--max-bytes must be positive")
    if not args.source.is_dir():
        parser.error(f"input folder does not exist: {args.source}")
    if args.batch:
        folders = sorted(p for p in args.source.iterdir() if p.is_dir())
        if not folders:
            parser.error(f"no frame folders in {args.source}")
    else:
        folders = [args.source]
    failed = False
    for folder in folders:
        output = args.output / f"{folder.name}.gif" if args.batch else args.output
        poster = args.poster
        if args.batch and poster:
            poster = poster / f"{folder.name}.png"
        try:
            nbytes, (width, height) = build(
                folder, output, scale=args.scale, max_bytes=args.max_bytes,
                poster=poster, dt_ms=args.dt_ms, crop=args.crop,
            )
            print(f"{output} ({width} x {height}, {nbytes:,} bytes)")
        except (OSError, ValueError) as exc:
            print(f"{folder}: {exc}", file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
