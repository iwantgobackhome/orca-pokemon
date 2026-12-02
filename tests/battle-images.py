"""Decode every shipped battle loop with Pillow. Run with python tests/battle-images.py."""

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops


ART = Path(__file__).resolve().parents[1] / "sprites" / "battle"


def inspect(path):
    with Image.open(path, formats=("WEBP",)) as image:
        assert image.n_frames >= 2 and image.info.get("loop") == 0, path
        strongest = 0
        for index in range(image.n_frames):
            image.seek(index)
            frame = image.convert("RGBA")
            alpha = frame.getchannel("A")
            bounds = alpha.getbbox()
            assert bounds and alpha.getextrema()[0] == 0, (path, index, "transparent background")
            assert image.info["duration"] > 0, (path, index, "frame duration")
            # Align the visible bounds before comparison so translating one drawing
            # around a transparent canvas cannot pass for a change of battle pose.
            pose = Image.new("RGBa", image.size)
            pose.paste(frame.crop(bounds).convert("RGBa"), (0, 0))
            if index == 0:
                first = pose
                visible = sum(alpha.histogram()[128:])
                assert visible > 0, path
                continue
            bands = ImageChops.difference(first, pose).split()
            delta = ImageChops.lighter(ImageChops.lighter(*bands[:2]), ImageChops.lighter(*bands[2:]))
            strongest = max(strongest, sum(delta.histogram()[16:]))
        assert strongest >= max(4, visible // 1000), (path, strongest, visible)
        return image.n_frames, strongest


def main():
    expected = {f"{number}.webp" for number in range(1, 1026)}
    assert {path.name for path in ART.glob("*.webp")} == expected
    hashes = set()
    total = 0
    smallest = None
    for number in range(1, 1026):
        path = ART / f"{number}.webp"
        digest = hashlib.sha256(path.read_bytes()).digest()
        assert digest not in hashes, (path, "duplicate species loop")
        hashes.add(digest)
        frames, changed = inspect(path)
        total += frames
        if smallest is None or changed < smallest[0]:
            smallest = (changed, number)
    print(f"{len(hashes):,} distinct battle WebPs, {total:,} decoded frames, positive holds and visible changes.")
    print(f"Smallest maximum change after pose alignment: {smallest[0]} pixels (#{smallest[1]}).")
    forms = json.loads((ART.parents[1] / "data" / "megas.json").read_bytes())
    keys = {f"{form['speciesId']}-{form['stone']}" for form in forms}
    for variant in ("normal", "shiny", "back/normal", "back/shiny"):
        directory = ART.parent / "mega" / variant
        assert {p.stem for p in directory.glob("*.webp")} == keys | {k + "-still" for k in keys}
        for key in keys:
            path = directory / (key + ".webp")
            assert path.stat().st_size <= 160 * 1024, path
            inspect(path)
            digest = hashlib.sha256(path.read_bytes()).digest()
            assert digest not in hashes, path
            hashes.add(digest)
            with Image.open(directory / (key + "-still.webp")) as still, Image.open(path) as loop:
                assert still.n_frames == 1 and still.size == loop.size and still.convert("RGBA").getbbox(), key
    print(f"{len(keys)} Mega forms verified front and back in normal and shiny, each with a reduced-motion poster.")


if __name__ == "__main__":
    main()
