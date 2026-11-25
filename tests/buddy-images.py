"""Verify the decoded pixels in every shipped bundle; also rebuild one bundle and a non-starter."""

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageChops, ImageOps, ImageStat


ROOT = Path(__file__).resolve().parents[1]
COUNTS = (6, 8, 8, 4, 5, 8, 6, 6, 6)


def frame(sheet, i, row):
    return sheet.crop((192 * i, 208 * row, 192 * (i + 1), 208 * (row + 1)))


def visible_rgb(image):
    backdrop = Image.new("RGBA", image.size, (226, 229, 225, 255))
    return Image.alpha_composite(backdrop, image).convert("RGB")


class BuddyImages(unittest.TestCase):
    def inspect(self, bundle):
        with Image.open(bundle / "spritesheet.webp") as src:
            self.assertEqual(src.size, (1536, 1872))
            self.assertEqual(src.n_frames, 1)
            sheet = src.convert("RGBA")
        active_hashes = set()
        for row, count in enumerate(COUNTS):
            visible = []
            for i in range(8):
                im = frame(sheet, i, row)
                alpha = im.getchannel("A")
                bounds = alpha.getbbox()
                if i >= count:
                    self.assertIsNone(bounds, (bundle.name, row, i))
                    continue
                self.assertIsNotNone(bounds)
                x0, y0, x1, y1 = bounds
                self.assertGreaterEqual(min(x0, y0, 192 - x1, 208 - y1), 4, (bundle.name, row, i))
                hist = alpha.histogram()
                self.assertGreater(hist[0], 192 * 208 * .30)
                # The private palette PNGs contain nearly opaque (e.g. alpha 254) interiors.
                self.assertGreater(sum(hist[245:]), 1600)
                self.assertGreater(sum(hist[1:255]), 100)
                pixels = visible_rgb(im)
                digest = hashlib.sha256(pixels.tobytes()).digest()
                self.assertNotIn(digest, active_hashes, (bundle.name, row, i))
                active_hashes.add(digest)
                visible.append(pixels)
            # Includes the wrap from Orca's last held frame to its first.
            for first, second in zip(visible, visible[1:] + visible[:1]):
                diff = ImageChops.difference(first, second)
                self.assertGreater(sum(ImageStat.Stat(diff).mean) / 3, .35, (bundle.name, row))
        for i in range(8):
            right = ImageOps.mirror(visible_rgb(frame(sheet, i, 1)))
            left = visible_rgb(frame(sheet, i, 2))
            difference = ImageStat.Stat(ImageChops.difference(right, left)).mean
            self.assertLess(sum(difference) / 3, 2.5, bundle.name)

    def test_shipped_nine(self):
        for i in range(1, 10):
            with self.subTest(i=i):
                self.inspect(ROOT / "pets" / f"{i}.codex-pet")

    def test_previews_replay_native_durations_and_actual_sheet_pixels(self):
        examples = [(1, "running-right", 1, 120, 220), (6, "jumping", 4, 140, 280),
                    (8, "review", 8, 150, 280), (7, "waving", 3, 140, 280), (5, "failed", 5, 140, 240)]
        for number, state, row, normal_ms, last_ms in examples:
            folder = ROOT / "pets"
            with Image.open(folder / f"{number}.codex-pet/spritesheet.webp") as sheet, \
                    Image.open(folder / "previews" / f"{number}-{state}.webp") as preview:
                self.assertEqual(preview.n_frames, COUNTS[row])
                for i in range(COUNTS[row]):
                    preview.seek(i)
                    actual = visible_rgb(preview.convert("RGBA"))
                    expected = visible_rgb(frame(sheet, i, row).convert("RGBA"))
                    self.assertIsNone(ImageChops.difference(actual, expected).getbbox())
                    self.assertEqual(preview.info["duration"], last_ms if i == COUNTS[row] - 1 else normal_ms)

    def test_rebuild_and_on_demand(self):
        with tempfile.TemporaryDirectory() as tmp:
            for number in (1, 1025):
                subprocess.run([sys.executable, str(ROOT / "scripts/build-buddy.py"), "--output", tmp,
                                "--species", str(number)], check=True)
            out = Path(tmp)
            first = (out / "1.codex-pet/spritesheet.webp").read_bytes()
            subprocess.run([sys.executable, str(ROOT / "scripts/build-buddy.py"), "--output", tmp,
                            "--species", "1"], check=True)
            self.assertEqual(first, (out / "1.codex-pet/spritesheet.webp").read_bytes())
            self.assertEqual(json.loads((out / "1025.codex-pet/pet.json").read_text(encoding="utf-8"))["displayName"], "복숭악동")
            self.inspect(out / "1025.codex-pet")


if __name__ == "__main__":
    unittest.main()
