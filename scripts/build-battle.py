"""Rebuild and verify the offline companion card's battle animations (Pillow 12.3)."""

import argparse
import hashlib
import http.client
import io
import json
import os
import tempfile
import time
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from PIL import Image, ImageChops, ImageOps, ImageSequence


ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "data" / "battle-sources.json"
TARGET = ROOT / "sprites" / "battle"
IDEAL_BYTES = 96 * 1024
MAX_BYTES = 160 * 1024


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def pose_sample(frame, box):
    # Align by the visible silhouette. Neither rigid translation nor color in
    # fully transparent pixels should be counted as an animation pose.
    patch = frame.crop(box)
    aligned = Image.new("RGB", frame.size, (127, 127, 127))
    aligned.paste(patch, (0, 0), patch)
    aligned.thumbnail((96, 96), Image.Resampling.BOX)
    return aligned


def distinct(first, other):
    delta = ImageChops.difference(first, other).convert("L")
    return sum(delta.histogram()[16:]) >= 12


def read_poses(data, pixel_art=False):
    """Union every source frame, even those between playback samples."""
    poses, starts = [], []
    left = top = float("inf")
    right = bottom = elapsed = 0
    with Image.open(io.BytesIO(data)) as source:
        count = source.n_frames
        next_frame = next_time = 0
        for i in range(count):
            source.seek(i)
            frame = source.convert("RGBA")
            box = frame.getbbox()
            if box is None:
                raise ValueError(f"Empty source pose at frame {i}")
            left, top = min(left, box[0]), min(top, box[1])
            right, bottom = max(right, box[2]), max(bottom, box[3])
            if pixel_art or (i >= next_frame and elapsed >= next_time):
                # Keep source timestamps. Two independent ceilings bound long clips
                # and avoid redundant samples in the 30 fps game renders.
                poses.append(frame)
                starts.append(elapsed)
                next_frame = max(i + 1, len(poses) * count / 64 - 0.5)
                next_time = max(elapsed + 1, len(poses) * 1000 / 18 - 10)
            duration = source.info["duration"]
            if duration <= 0:
                raise ValueError(f"Invalid source duration at frame {i}")
            elapsed += duration
        if len(poses) < 2 and count > 1:
            poses.append(frame)
            starts.append(elapsed - duration)
    return poses, starts, elapsed, (left, top, right, bottom), count


def encode(poses, starts, elapsed, bounds, side, limit, quality):
    width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
    scale = min(side / max(width, height), 1)
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    chosen = [i * len(poses) // limit for i in range(limit)]
    times = [starts[i] for i in chosen] + [elapsed]
    margin = max(3, round(max(size) * 0.027))
    frames = []
    for i in chosen:
        resized = poses[i].crop(bounds).resize(size, Image.Resampling.LANCZOS)
        frames.append(ImageOps.expand(resized, margin, fill=(0, 0, 0, 0)))
    durations = [b - a for a, b in zip(times, times[1:])]
    output = io.BytesIO()
    frames[0].save(output, format="WEBP", save_all=True, append_images=frames[1:],
                   duration=durations, loop=0, quality=quality, alpha_quality=68, method=4,
                   background=(0, 0, 0, 0))
    return output.getvalue()


def render_back(data, side=128, frame_limit=16, quality=61):
    """Sample the real rear cycle at source timestamps, retaining its full duration."""
    with Image.open(io.BytesIO(data), formats=("WEBP", "GIF")) as source:
        if source.format == "GIF":
            durations = [frame.info["duration"] for frame in ImageSequence.Iterator(source)]
        else:
            durations = []
            offset = 12
            while offset + 8 <= len(data):
                tag, size = struct.unpack_from("<4sI", data, offset)
                if tag == b"ANMF":
                    durations.append(int.from_bytes(data[offset + 20:offset + 23], "little"))
                offset += 8 + size + size % 2
        count = source.n_frames
        if count > 1 and (len(durations) != count or min(durations) <= 0):
            raise ValueError("Invalid back animation timing")
        elapsed = sum(durations)
        limit = min(count, frame_limit, max(2, round(elapsed * .014)))
        indices = [i * count // limit for i in range(limit)]
        frames = []
        for i in indices:
            source.seek(i)
            frames.append(source.convert("RGBA"))
    boxes = [frame.getbbox() for frame in frames]
    bounds = (min(b[0] for b in boxes), min(b[1] for b in boxes),
              max(b[2] for b in boxes), max(b[3] for b in boxes))
    starts = [sum(durations[:i]) for i in indices]
    return encode(frames, starts, elapsed, bounds, side, limit, quality), count, elapsed


def back_still(data):
    """Keep the decoded first pose and its original canvas, including transparency."""
    with Image.open(io.BytesIO(data), formats=("WEBP",)) as source:
        first = source.convert("RGBA")
    output = io.BytesIO()
    first.save(output, format="WEBP", lossless=True, exact=True, method=4)
    return output.getvalue()


def back_stats(data):
    with Image.open(io.BytesIO(data), formats=("WEBP",)) as image:
        duration = 0
        for i in range(image.n_frames):
            image.seek(i)
            image.load()
            duration += image.info.get("duration", 0)
            if not image.convert("RGBA").getbbox():
                raise ValueError(f"Empty rear pose {i}")
        return dict(frames=image.n_frames, width=image.width, height=image.height,
                    durationMs=duration, bytes=len(data))


def render(data, pixel_art=False, pixel_side=172):
    poses, starts, elapsed, bounds, count = read_poses(data, pixel_art)
    if len(poses) < 2:
        raise ValueError("The source has only one pose")
    first = pose_sample(poses[0], poses[0].getbbox())
    if not any(distinct(first, pose_sample(pose, pose.getbbox())) for pose in poses[1:]):
        raise ValueError("Source animation has no distinct visible pose")
    if pixel_art:
        width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
        durations = [b - a for a, b in zip(starts, starts[1:] + [elapsed])]
        for scale in range(max(1, pixel_side // max(width, height)), 0, -1):
            size = (width * scale, height * scale)
            frames = [ImageOps.expand(pose.crop(bounds).resize(size, Image.Resampling.NEAREST),
                                      max(scale, 2), fill=(0, 0, 0, 0)) for pose in poses]
            output = io.BytesIO()
            frames[0].save(output, format="WEBP", save_all=True, append_images=frames[1:],
                           duration=durations, loop=0, lossless=True, method=4)
            if len(output.getvalue()) <= MAX_BYTES:
                return output.getvalue(), count, elapsed
        raise ValueError("Pixel animation exceeds the file budget at native size")
    limit = len(poses)
    side, quality = 172, 74
    # Estimate each species' bytes per pose from the whole movement cycle.
    # Give longer cycles the spare budget first to retain their cadence.
    sample_count = min(6, limit)
    sample = encode(poses, starts, elapsed, bounds, side, sample_count, quality)
    estimated = len(sample) * limit / sample_count
    if estimated > IDEAL_BYTES:
        side, quality = (150, 68) if elapsed >= 4500 else (164, 70)
        affordable = int(limit * IDEAL_BYTES / estimated * (172 / side) ** 1.7)
        goal = round(elapsed * 0.007)
        limit = min(limit, max(4, affordable, min(goal, round(affordable * 1.27))))
    result = encode(poses, starts, elapsed, bounds, side, limit, quality)
    if limit * 1000 < elapsed * 5 and limit < len(poses):
        # Long effects (flames, smoke, LEDs) can span many seconds. Spend the
        # remaining file budget on more real poses at the smaller card size.
        side, quality = 128, 60
        limit = min(len(poses), round(elapsed * 0.0055))
        result = encode(poses, starts, elapsed, bounds, side, limit, quality)
    if len(result) > MAX_BYTES:
        limit = max(2, int(limit * 0.95 * MAX_BYTES / len(result)))
        result = encode(poses, starts, elapsed, bounds, min(side, 150), limit, min(quality, 65))
    return result, count, elapsed


def inspect(data):
    """Decode every frame and compare poses after removing rigid translation."""
    if len(data) > MAX_BYTES:
        raise ValueError(f"WebP exceeds {MAX_BYTES} bytes")
    elapsed = 0
    color_count = 0
    moving = False
    with Image.open(io.BytesIO(data)) as image:
        if image.format != "WEBP" or image.n_frames < 2 or image.info.get("loop") != 0:
            raise ValueError("Expected an infinitely looping animated WebP")
        for i in range(image.n_frames):
            image.seek(i)
            frame = image.convert("RGBA")
            duration = image.info["duration"]
            box = frame.getbbox()
            if duration <= 0 or not box or min(box[0], box[1], frame.width - box[2], frame.height - box[3]) < 1:
                raise ValueError(f"Invalid timing, transparency or margin at frame {i}")
            elapsed += duration
            if moving:
                continue
            if i == 0:
                first = pose_sample(frame, box)
                color_count = len({pixel[:3] for pixel in frame.crop(box).get_flattened_data() if pixel[3] >= 128})
            else:
                moving = distinct(first, pose_sample(frame, box))
        if not moving or color_count < 8:
            raise ValueError("Animation lacks a distinct colored pose")
        return dict(frames=image.n_frames, width=image.width, height=image.height,
                    durationMs=elapsed, bytes=len(data))


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as writer:
        temporary = Path(writer.name)
        writer.write(data)
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def download(url):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=60) as response:
                return response.read()
        except HTTPError as exc:
            exc.close()
            if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == 3:
                raise
        except (OSError, http.client.HTTPException):
            if attempt == 3:
                raise
        time.sleep(2 ** attempt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Validate shipped files offline")
    parser.add_argument("--back", action="store_true", help="Rebuild both battle backs instead of fronts")
    parser.add_argument("--back-stills", action="store_true", help="Build rear posters offline from the bundled animations")
    parser.add_argument("--offline", action="store_true", help="Only use previously cached sources")
    parser.add_argument("--cache", type=Path, default=Path(tempfile.gettempdir()) / "orca-battle-sources")
    parser.add_argument("--output", type=Path, help="Front directory, or the parent of both back directories")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("ids", type=int, nargs="*", help="National Dex IDs (default: all 1025)")
    args = parser.parse_args()
    manifest = json.loads(INDEX.read_bytes())
    species = manifest["species"]
    ids = list(dict.fromkeys(args.ids)) or list(range(1, 1026))
    if args.jobs < 1 or any(id < 1 or id > 1025 for id in ids):
        parser.error("Use positive --jobs and National Dex IDs from 1 to 1025")
    if args.back or args.back_stills:
        shiny = json.loads((ROOT / "data/shiny-sources.json").read_bytes())
        for suffix, index, hash_field in (("", manifest, "webpSha256"), ("-shiny", shiny, "sha256")):
            directory = (args.output or TARGET.parent) / ("battle-back" + suffix)
            if args.verify and not args.ids:
                expected = {f"{n}.webp" for n in ids if index["species"][str(n)]["back"]}
                expected |= {name.replace(".webp","-still.webp") for name in expected}
                if {p.name for p in directory.glob("*.webp")} != expected:
                    raise ValueError(f"Incorrect inventory in {directory}")
            def rebuild_back(n):
                row = index["species"][str(n)]["back"]
                if row is None:
                    return
                path = directory / f"{n}.webp"
                poster = directory / f"{n}-still.webp"
                if args.back_stills:
                    expected = back_still(path.read_bytes())
                    if args.verify:
                        if poster.read_bytes() != expected:
                            raise ValueError(f"#{n}: rear poster differs from first frame")
                    else:
                        write_atomic(poster, expected)
                    return
                collection = manifest["sources"][row["source"]]
                tail = ("back/shiny/" if suffix else "back/") + f"{n}.webp"
                if row["url"] != collection["baseUrl"] + "/" + tail:
                    raise ValueError(f"#{n}: unexpected back URL")
                if args.verify:
                    output = path.read_bytes()
                else:
                    cached = args.cache / row["source"] / tail
                    data = cached.read_bytes() if cached.exists() or args.offline else download(row["url"])
                    if sha256(data) != row["sourceSha256"]:
                        raise ValueError(f"#{n}: back source SHA-256 mismatch")
                    if not cached.exists():
                        write_atomic(cached, data)
                    output, count, _ = render_back(data)
                    if count != row["sourceFrames"]:
                        raise ValueError(f"#{n}: back source frame count mismatch")
                if sha256(output) != row[hash_field] or any(row[k] != v for k,v in back_stats(output).items()):
                    raise ValueError(f"#{n}: back WebP differs from manifest")
                if not args.verify:
                    write_atomic(path, output)
                    write_atomic(poster, back_still(output))
                elif poster.read_bytes() != back_still(output):
                    raise ValueError(f"#{n}: rear poster differs from first frame")
            with ThreadPoolExecutor(args.jobs) as pool:
                list(pool.map(rebuild_back, ids))
            print(f"Verified {directory.name}")
        return
    args.output = args.output or TARGET
    catalog = json.loads((ROOT / "data" / "companion-sources.json").read_bytes())["species"]
    if set(species) != {str(i) for i in range(1, 1026)}:
        raise ValueError("Incomplete battle species map")
    if args.verify and not args.ids and {p.name for p in args.output.glob("*.webp")} != {f"{i}.webp" for i in ids}:
        raise ValueError("Battle directory does not match the 1025 default species")

    def run(id):
        row = species[str(id)]
        try:
            if row["defaultPokemon"] != catalog[str(id)]["defaultPokemon"]:
                raise ValueError("Default Pokémon identifier differs from catalog")
            collection = manifest["sources"][row["source"]]
            filename = f'{id}.{collection["extension"]}'
            if row["url"] != collection["baseUrl"] + "/" + filename:
                raise ValueError("Source URL does not select the numeric default form")
            path = args.output / f"{id}.webp"
            if args.verify:
                output = path.read_bytes()
            else:
                cache_file = args.cache / row["source"] / filename
                if cache_file.exists() or args.offline:
                    data = cache_file.read_bytes()
                else:
                    data = download(row["url"])
                if sha256(data) != row["sourceSha256"]:
                    raise ValueError("Source SHA-256 mismatch")
                if not cache_file.exists():
                    write_atomic(cache_file, data)
                with Image.open(io.BytesIO(data)) as source:
                    if source.format.lower() != collection["extension"]:
                        raise ValueError("Source format differs from manifest")
                output, count, duration = render(data, pixel_art=collection["style"] == "2d")
                if (count, duration) != (row["sourceFrames"], row["durationMs"]):
                    raise ValueError("Source timing differs from manifest")
            stats = inspect(output)
            if sha256(output) != row["webpSha256"] or any(row[key] != value for key, value in stats.items()):
                raise ValueError("WebP differs from manifest (check Pillow/libwebp versions for rebuilds)")
            if not args.verify:
                write_atomic(path, output)
        except Exception as exc:
            raise ValueError(f"#{id} {row['defaultPokemon']}: {exc}") from exc

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        list(pool.map(run, ids))
    print(f"Verified {len(ids)} battle animations")


if __name__ == "__main__":
    main()
