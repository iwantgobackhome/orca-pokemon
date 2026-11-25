"""Offline pixel checks. Use --species 1,514,990 for a subset or --help for cached rebuilds."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageStat


ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "scripts/build-buddy.py"
COUNTS = (6, 8, 8, 4, 5, 8, 6, 6, 6)
CELL = (192, 208)
SIZE = (1536, 1872)
PREVIEWS = {
    1: ("running-right", 1, [120] * 7 + [220]),
    5: ("failed", 5, [140] * 7 + [240]),
    6: ("jumping", 4, [140] * 4 + [280]),
    7: ("waving", 3, [140] * 3 + [280]),
    8: ("review", 8, [150] * 5 + [280]),
}

# Trimmed RGBA from SpriteCollab e99daf61, first source pose. Walk directions
# 2/6 face east/west. Idle direction 7 is the three-quarter view. Native
# placement and integer scale may change without changing the source pose.
PMD_POSES = {
    (1, 1): ((21, 18), "9b690ed3c78a27a9ee509983765a0d3d44b82e42d7646976686325ac2fec4d36"),
    (1, 2): ((21, 18), "24c82a3fa1ca377b357926ead5eedf4abfcd69f1e34b96dbe62a6887b816225b"),
    (4, 0): ((19, 21), "53d86f9206237fd5e0577ecbea0ad665ffd46bc1798b1a2d02e67499f4a4bc84"),
    (990, 0): ((24, 20), "a69dda3795798a393969b037453f00f344a713d19b76629108acfdf29f6bca22"),
}


def frame(sheet, col, row):
    return sheet.crop((192 * col, 208 * row, 192 * (col + 1), 208 * (row + 1)))


def visible_bytes(image):
    # WebP may discard RGB behind fully transparent pixels. Preserve visible
    # color and alpha, including partially transparent edges.
    image = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", image.size), image).tobytes()


def check_source_pose(tile, size, digest):
    pose = tile.crop(tile.getchannel("A").getbbox())
    scale, remainder = divmod(pose.width, size[0])
    assert scale >= 1 and remainder == 0 and pose.height == size[1] * scale, pose.size
    small = pose.resize(size, Image.Resampling.NEAREST)
    assert visible_bytes(small.resize(pose.size, Image.Resampling.NEAREST)) == visible_bytes(pose), "blurred PMD pixels"
    assert hashlib.sha256(visible_bytes(small)).hexdigest() == digest, "wrong PMD pose or facing"


def check_battle_facing(sheet, number):
    # These battle artists drew the idle pose facing left. Compare cropped
    # silhouettes and colors, so a running bob or a margin adjustment is valid.
    poses = []
    for row in (0, 1, 2):
        tile = frame(sheet, 0, row).convert("RGBA")
        pose = tile.crop(tile.getchannel("A").getbbox()).resize((40, 40))
        poses.append(Image.alpha_composite(Image.new("RGBA", pose.size, "white"), pose).convert("RGB"))
    idle, right, left = poses
    left_diff = sum(ImageStat.Stat(ImageChops.difference(idle, left)).sum)
    right_diff = sum(ImageStat.Stat(ImageChops.difference(idle, right)).sum)
    assert left_diff < right_diff, f"#{number}: native run directions are reversed or identical"


def inspect_sheet(pets, number):
    path = pets / f"{number}.codex-pet" / "spritesheet.webp"
    with Image.open(path, formats=("WEBP",)) as sheet:
        assert sheet.size == SIZE and sheet.n_frames == 1 and "A" in sheet.getbands(), path
        alpha = sheet.getchannel("A")
        for row, count in enumerate(COUNTS):
            for col in range(8):
                tile = frame(alpha, col, row)
                bounds = tile.getbbox()
                where = f"{path.name} #{number}, row {row}, column {col}"
                if col >= count:
                    assert bounds is None, f"{where}: unused cell contains pixels at {bounds}"
                    continue
                assert bounds, f"{where}: missing pose"
                x0, y0, x1, y1 = bounds
                assert min(x0, y0, 192 - x1, 208 - y1) >= 4, f"{where}: insufficient margin at {bounds}"
                assert tile.getextrema()[1] >= 128, f"{where}: no visible body"
            reference = PMD_POSES.get((number, row))
            if reference:
                check_source_pose(frame(sheet, 0, row), *reference)
        if number in (522, 765):  # Blitzle (packed 2D) and Oranguru (packed 3D).
            check_battle_facing(sheet, number)
        if number == 990:
            # Iron Treads has a single original idle pose. Preserve its hold
            # at the same anchor throughout Orca's six idle slots.
            first = visible_bytes(frame(sheet, 0, 0))
            assert all(visible_bytes(frame(sheet, i, 0)) == first for i in range(1, COUNTS[0])), path


def append_hold(timeline, pixels, duration):
    if timeline and timeline[-1][0] == pixels:
        timeline[-1][1] += duration
    else:
        timeline.append([pixels, duration])


def inspect_preview(pets, number):
    name, row, durations = PREVIEWS[number]
    expected, actual = [], []
    with Image.open(pets / f"{number}.codex-pet/spritesheet.webp") as sheet:
        for col, duration in enumerate(durations):
            append_hold(expected, visible_bytes(frame(sheet, col, row)), duration)
    path = pets / "previews" / f"{number}-{name}.webp"
    with Image.open(path, formats=("WEBP",)) as preview:
        assert preview.size == CELL and preview.n_frames > 1 and preview.info["loop"] == 0, path
        for i in range(preview.n_frames):
            preview.seek(i)
            pixels = visible_bytes(preview)
            assert preview.info["duration"] > 0, path
            append_hold(actual, pixels, preview.info["duration"])
    # Encoders can combine adjacent repeated poses. Compare what a viewer sees
    # over time and make sure the five published examples actually move.
    assert len(expected) > 1 and actual == expected, f"{path}: frames or native timing differ"


# Run the real CLI in a fresh interpreter with an isolated output directory.
# The hook also catches accidental networking if the offline flag regresses.
BUILD_GUARD = """
import json, os, runpy, sys
from pathlib import Path
sys.argv = sys.argv[1:]
script = Path(sys.argv[0])
sys.path.insert(0, str(script.parent))
violations = []
def reject(message):
    violations.append(message)
    raise RuntimeError(message)
def deny_network(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo'):
        reject('network attempted in offline verification')
sys.addaudithook(deny_network)
import buddy_sources
fetch = buddy_sources.fetch
index = json.loads((script.parent.parent / 'data/companion-sources.json').read_bytes())['species']
selected = [index[str(i)] for i in json.loads(os.environ['BUDDY_TEST_IDS'])]
bases = {entry['base'] for entry in selected}
pmd_dirs = {entry['base'] for entry in selected if entry['kind'] in ('pmd', 'pmd-idle')}
seen = set()
def checked_fetch(url, cache):
    parent = url.rsplit('/', 1)[0]
    base = parent if parent in pmd_dirs else url
    if base not in bases:
        reject('another species or source used: ' + url)
    if Path(cache).resolve() != Path(os.environ['BUDDY_TEST_CACHE']).resolve():
        reject('unexpected art cache: ' + str(cache))
    seen.add(base)
    return fetch(url, cache)
buddy_sources.fetch = checked_fetch
try:
    runpy.run_path(str(script), run_name='__main__')
finally:
    if violations:
        raise AssertionError(violations[0])
    if seen != bases:
        raise AssertionError('CLI omitted selected sources: ' + repr(sorted(bases - seen)[:4]))
    print('Source set verified:', len(seen))
"""


def run_build(cache, output, numbers, selection):
    env = os.environ.copy()
    env.pop("ORCA_POKEMON_ART_OFFLINE", None)  # Exercise the command-line flag.
    env.update(BUDDY_TEST_IDS=json.dumps(list(numbers)), BUDDY_TEST_CACHE=str(cache))
    command = [sys.executable, "-X", "utf8", "-B", "-c", BUILD_GUARD, str(BUILD),
               *selection, "--output", str(output), "--cache", str(cache), "--offline"]
    if len(numbers) == 1 and numbers[0] in PREVIEWS:
        command.extend(("--preview", PREVIEWS[numbers[0]][0]))
    return subprocess.run(command, env=env, capture_output=True, text=True, encoding="utf-8", timeout=180)


def check_cli():
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        cache = work / "empty-cache"
        cache.mkdir()
        output = work / "out"
        for selection, ids in [(("--species", "1"), [1]), (("--starters",), range(1, 10)), (("--all",), range(1, 1026))]:
            run = run_build(cache, output, ids, selection)
            assert run.returncode != 0 and "offline" in run.stderr.lower() and str(cache) in run.stderr, run.stderr
            assert f"Source set verified: {len(ids)}" in run.stdout, run.stderr
            assert not list(output.glob("*.codex-pet/pet.json")), output


def check_rebuild(cache, pets, numbers):
    assert cache.is_dir(), f"Warm source cache directory required: {cache}"
    with tempfile.TemporaryDirectory() as tmp:
        for number in numbers:
            outputs = [Path(tmp) / str(number) / tag for tag in ("first", "second")]
            for output in outputs:
                run = run_build(cache, output, [number], ("--species", str(number)))
                assert run.returncode == 0, run.stderr
                assert [p.name for p in output.glob("*.codex-pet")] == [f"{number}.codex-pet"], output
            paths = [Path(f"{number}.codex-pet") / name for name in ("pet.json", "spritesheet.webp")]
            if number in PREVIEWS:
                paths.append(Path("previews") / f"{number}-{PREVIEWS[number][0]}.webp")
                inspect_preview(outputs[0], number)
            for path in paths:
                built = (outputs[0] / path).read_bytes()
                assert built == (outputs[1] / path).read_bytes(), f"nondeterministic rebuild: {path}"
                assert built == (pets / path).read_bytes(), f"shipped artifact differs from offline rebuild: {path}"


def species_list(value):
    try:
        numbers = [int(number) for number in value.split(",")]
    except ValueError:
        numbers = []
    if not numbers or len(numbers) != len(set(numbers)) or not all(1 <= n <= 1025 for n in numbers):
        raise argparse.ArgumentTypeError("use distinct comma-separated national numbers from 1 to 1025")
    return numbers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pets", type=Path, default=ROOT / "pets", help="directory containing built bundles")
    parser.add_argument("--species", type=species_list, help="comma-separated subset (default: all 1025)")
    parser.add_argument("--sheets-only", action="store_true", help="inspect sheets without preview or build CLI checks")
    parser.add_argument("--rebuild-cache", type=Path, metavar="DIR",
                        help="rebuild selected species twice offline, using an explicitly warmed cache; "
                             "defaults to one representative of each of the six source kinds")
    args = parser.parse_args()
    numbers = args.species or range(1, 1026)
    for number in numbers:
        inspect_sheet(args.pets, number)
    print(f"{len(numbers):,} sheets, {sum(COUNTS) * len(numbers):,} active cells, "
          f"{(72 - sum(COUNTS)) * len(numbers):,} transparent unused cells verified.", flush=True)
    if not args.sheets_only:
        for number in PREVIEWS.keys() & set(numbers):
            inspect_preview(args.pets, number)
        print(f"{len(PREVIEWS.keys() & set(numbers))} preview timelines verified.", flush=True)
        check_cli()
        print("Offline empty-cache rejection verified for --species, --starters and --all.", flush=True)
    if args.rebuild_cache:
        selected = args.species or [1, 514, 668, 765, 990, 993]
        check_rebuild(args.rebuild_cache.resolve(), args.pets, selected)
        print(f"{len(selected)} species reproduced twice from the explicit offline cache.", flush=True)


if __name__ == "__main__":
    main()
