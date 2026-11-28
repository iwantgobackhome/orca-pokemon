"""Decode the shipped PNGs and check transparency, distinct artwork and release poses."""

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]


def main():
    manifest = json.loads((ROOT/"data/trainer-art.json").read_text(encoding="utf-8"))
    folder = ROOT/manifest["base"]
    paths = set()
    art_hashes = set()
    silhouettes = set()
    for group in ("jobs", "league"):
        for entry in manifest[group].values():
            for variant in entry.get("variants", [0]):
                masks = {}
                for pose, pattern in entry["files"].items():
                    path = folder/pattern.format(variant=variant)
                    with Image.open(path, formats=["PNG"]) as image:
                        assert image.size == (64, 96) and image.mode == "RGBA", path
                        mask = image.getchannel("A")
                        assert set(mask.tobytes()) == {0, 255}, path
                        x, y, r, b = mask.getbbox()
                        assert 0 < x < r < image.width and 0 < y < b < image.height, path
                        assert sum(mask.histogram()[1:]) > 700, path
                        masks[pose] = mask
                        digest = hashlib.sha256(image.tobytes()).digest()
                        assert digest not in art_hashes, path
                        art_hashes.add(digest)
                        paths.add(path)
                # Mask comparisons prevent palette-only pose or profession changes.
                idle = masks.pop("idle")
                if variant == 0:
                    assert idle.tobytes() not in silhouettes, path
                    silhouettes.add(idle.tobytes())
                for pose, mask in masks.items():
                    assert ImageChops.difference(idle, mask).histogram()[255] > 250, (path, pose)
    assert paths == set(folder.rglob("*.png"))
    print(f"{len(art_hashes)} unique transparent 64 x 96 PNGs, {len(silhouettes)} distinct character silhouettes.")


if __name__ == "__main__":
    main()
