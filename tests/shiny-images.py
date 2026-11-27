"""Check the shipped shiny/normal pairs, their recorded exception and their playback."""

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops


ROOT = Path(__file__).resolve().parents[1]
KINDS = {"dex": ("sprites/dex", "png"), "battle": ("sprites/battle", "webp"),
         "idle": ("pets/panel-idle", "webp")}


def main():
    manifest = json.loads((ROOT / "data/shiny-sources.json").read_bytes())
    normals = json.loads((ROOT / "data/battle-sources.json").read_bytes())["species"]
    assert set(manifest["species"]) == {str(n) for n in range(1, 1026)}
    assert manifest["missing"]["battle"]["802"]["sourceSha256"] == normals["802"]["sourceSha256"]
    counts = {kind: 0 for kind in KINDS}
    frames = 0
    for number, row in manifest["species"].items():
        for kind, (directory, ext) in KINDS.items():
            shiny = ROOT / (directory + "-shiny") / f"{number}.{ext}"
            normal = ROOT / directory / shiny.name
            if (kind, number) == ("battle", "802"):
                assert row[kind] is None and not shiny.exists(), shiny
                continue
            digest = hashlib.sha256(shiny.read_bytes()).hexdigest()
            assert digest == row[kind]["sha256"], shiny
            assert digest != hashlib.sha256(normal.read_bytes()).hexdigest(), shiny
            counts[kind] += 1
            with Image.open(normal) as regular, Image.open(shiny) as variant:
                if kind != "battle":
                    pixels = [im.convert("RGBA").convert("RGBa") for im in (regular, variant)]
                    assert ImageChops.difference(*pixels).getbbox(alpha_only=False), shiny
                    continue
                assert row[kind]["source"] == normals[number]["source"], shiny
                assert (regular.size, regular.n_frames) == (variant.size, variant.n_frames), shiny
                visible_difference = False
                for index in range(variant.n_frames):
                    regular.seek(index)
                    variant.seek(index)
                    regular.load()
                    variant.load()
                    assert regular.info["duration"] == variant.info["duration"], (shiny, index)
                    if not visible_difference:
                        delta = ImageChops.difference(regular.convert("RGBa"), variant.convert("RGBa"))
                        visible_difference = delta.getbbox(alpha_only=False) is not None
                assert visible_difference, shiny
                frames += variant.n_frames
    assert counts == {"dex": 1025, "battle": 1024, "idle": 1025}, counts
    print(f"Checked {counts['dex']} dex, {counts['battle']} battle and {counts['idle']} idle pairs.")
    print(f"All {frames:,} battle frame holds and canvas sizes match their normal counterparts.")


if __name__ == "__main__":
    main()
