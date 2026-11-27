"""Run from desk/tools with py -I -m unittest."""

import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import GifImagePlugin, Image


SCRIPT = Path(__file__).with_name("make_gif.py")


class MakeGifTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.frames = self.root / "frames"
        self.frames.mkdir()
        self.output = self.root / "animation.gif"

    def run_cli(self, *args, success=True):
        result = subprocess.run(
            [sys.executable, "-I", SCRIPT, *map(str, args)], capture_output=True, text=True,
        )
        self.assertEqual(result.returncode == 0, success, result.stderr)
        return result

    def save_frames(self, images):
        for index, image in enumerate(images):
            image.save(self.frames / f"frame-{index}.png")

    def test_exact_global_palette_includes_later_frames(self):
        colors = [(r, g, 127) for r in range(16) for g in range(16)]
        images = []
        for group in (colors[:128], colors[128:]):
            pixels = b"".join(bytes(color) for color in group)
            images.append(Image.frombytes("RGB", (16, 8), pixels))
        images[1].save(self.frames / "frame-10.png")
        images[0].save(self.frames / "frame-2.png")
        self.run_cli(self.frames, self.output)

        strategy = GifImagePlugin.LoadingStrategy.RGB_AFTER_DIFFERENT_PALETTE_ONLY
        with patch.object(GifImagePlugin, "LOADING_STRATEGY", strategy), Image.open(self.output) as gif:
            self.assertEqual(gif.n_frames, 2)
            palette = gif.getpalette()
            self.assertEqual(set(colors), set(zip(palette[::3], palette[1::3], palette[2::3])))
            for index, expected in enumerate(images):
                gif.seek(index)
                self.assertEqual(gif.mode, "P")  # A local color table triggers RGB loading.
                self.assertEqual(gif.convert("RGB").tobytes(), expected.tobytes())

    def test_adaptive_palette_represents_both_scenes_without_dithering(self):
        ramp = Image.frombytes("L", (256, 1), bytes(range(256)))
        ramp = ramp.resize((256, 16), Image.Resampling.NEAREST)
        green = Image.new("RGB", ramp.size, (5, 230, 10))
        self.save_frames([ramp, green])
        self.run_cli(self.frames, self.output)
        with Image.open(self.output) as gif:
            self.assertEqual(gif.n_frames, 2)
            for x in range(256):
                column = gif.crop((x, 0, x + 1, 16)).convert("RGB").getcolors()
                self.assertEqual(len(column), 1)
                self.assertLess(max(abs(channel - x) for channel in column[0][1]), 12)
            gif.seek(1)
            colors = gif.convert("RGB").getcolors()
            self.assertEqual(len(colors), 1)
            actual = colors[0][1]
            self.assertLess(max(abs(a - b) for a, b in zip(actual, green.getpixel((0, 0)))), 12)

    def test_duplicate_holds_preserve_rounded_total_duration(self):
        a, b = [Image.new("RGB", (16, 16), color) for color in ("red", "navy")]
        self.save_frames([a, a, b, b, b, a])
        (self.frames / "meta.json").write_text('{"dt_ms": 33, "loop": false}')
        self.run_cli(self.frames, self.output)
        with Image.open(self.output) as gif:
            self.assertNotIn("loop", gif.info)
            self.assertEqual(gif.n_frames, 3)
            for index, hold in enumerate((70, 100, 30)):
                gif.seek(index)
                self.assertEqual(gif.info["duration"], hold)

    def test_cap_merges_near_duplicate_before_skipping(self):
        a, b, c = [Image.new("RGB", (64, 64), color) for color in ("red", "navy", "green")]
        self.save_frames([a, b, b, c])
        self.run_cli(self.frames, self.output)
        cap = self.output.stat().st_size
        almost_b = b.copy()
        almost_b.putpixel((32, 32), a.getpixel((0, 0)))
        almost_b.save(self.frames / "frame-2.png")
        self.run_cli(self.frames, self.output)
        self.assertGreater(self.output.stat().st_size, cap)
        self.run_cli(self.frames, self.output, "--max-bytes", cap)
        self.assertLessEqual(self.output.stat().st_size, cap)
        with Image.open(self.output) as gif:
            self.assertEqual(gif.n_frames, 3)
            gif.seek(1)
            self.assertEqual(gif.info["duration"], 200)
            self.assertEqual(gif.convert("RGB").tobytes(), b.tobytes())

    def test_cap_frame_skip_keeps_endpoints_and_speed(self):
        rng = random.Random(42)
        images = [Image.frombytes("L", (64, 64), rng.randbytes(64 * 64)) for _ in range(8)]
        self.save_frames(images)
        cap = 23_000
        self.run_cli(self.frames, self.output, "--max-bytes", cap)
        self.assertLessEqual(self.output.stat().st_size, cap)
        with Image.open(self.output) as gif:
            self.assertEqual(gif.size, (64, 64))
            self.assertGreaterEqual(gif.n_frames, 2)
            self.assertLess(gif.n_frames, len(images))
            self.assertEqual(gif.convert("L").tobytes(), images[0].tobytes())
            total = 0
            for index in range(gif.n_frames):
                gif.seek(index)
                total += gif.info["duration"]
            self.assertEqual(total, 800)
            self.assertEqual(gif.convert("L").tobytes(), images[-1].tobytes())

    def test_last_resort_resize_and_poster_match_nearest_pixels(self):
        rng = random.Random(17)
        table = bytes((i % 4) * 85 for i in range(256))
        images = [Image.frombytes("L", (480, 480), rng.randbytes(480 * 480).translate(table))
                  for _ in range(2)]
        self.save_frames(images)
        poster = self.root / "first.png"
        self.run_cli(self.frames, self.output, "--max-bytes", 50_000, "--poster", poster)
        self.assertLessEqual(self.output.stat().st_size, 50_000)
        with Image.open(self.output) as gif, Image.open(poster) as png:
            self.assertEqual(gif.size, (240, 240))
            self.assertEqual(gif.n_frames, 2)
            self.assertEqual(png.convert("L").tobytes(), gif.convert("L").tobytes())
            for index, image in enumerate(images):
                gif.seek(index)
                half = image.resize((240, 240), Image.Resampling.NEAREST)
                self.assertEqual(gif.convert("L").tobytes(), half.tobytes())
        previous = self.output.read_bytes()
        result = self.run_cli(self.frames, self.output, "--max-bytes", 12, success=False)
        self.assertIn("cannot fit", result.stderr)
        self.assertEqual(self.output.read_bytes(), previous)

    def test_batch_crop_scale_and_per_folder_timing(self):
        src = Image.frombytes("L", (12, 10), bytes(range(120)))
        posters = self.root / "posters"
        out = self.root / "media"
        for name, dt in (("idle", 1200), ("pet", 80)):
            scene = self.frames / name
            scene.mkdir()
            src.save(scene / "0001.png")
            (scene / "meta.json").write_text(json.dumps({"crop": [2, 0, 10, 6], "dt_ms": dt}))
        self.run_cli("--batch", self.frames, out, "--scale", "0.5", "--poster", posters)
        expected = src.crop((2, 0, 10, 6)).resize((4, 3), Image.Resampling.NEAREST)
        for name, dt in (("idle", 1200), ("pet", 80)):
            with Image.open(out / f"{name}.gif") as gif, Image.open(posters / f"{name}.png") as png:
                self.assertEqual(gif.size, expected.size)
                self.assertEqual(gif.convert("L").tobytes(), expected.tobytes())
                self.assertEqual(png.convert("L").tobytes(), expected.tobytes())
                self.assertEqual(gif.info["duration"], dt)
                self.assertEqual(gif.info["loop"], 0)


if __name__ == "__main__":
    unittest.main()
