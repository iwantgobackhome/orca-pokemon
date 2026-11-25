"""Offline PMD format, animation timing, placement, and fetch contracts."""

from io import BytesIO
from pathlib import Path
import sys
import unittest
from xml.etree import ElementTree as ET

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from buddy_pmd import render_pmd


class Sprites:
    def __init__(self):
        self.root = ET.Element("AnimData")
        self.anims = ET.SubElement(self.root, "Anims")
        self.files = {}
        self.calls = []

    def alias(self, name, target):
        anim = ET.SubElement(self.anims, "Anim")
        ET.SubElement(anim, "Name").text = name
        ET.SubElement(anim, "CopyOf").text = target

    def add(self, name, durations=(1,), size=(12, 12), directions=1, offsets=None, colors=None):
        w, h = size
        anim = ET.SubElement(self.anims, "Anim")
        ET.SubElement(anim, "Name").text = name
        ET.SubElement(anim, "FrameWidth").text = str(w)
        ET.SubElement(anim, "FrameHeight").text = str(h)
        ticks = ET.SubElement(anim, "Durations")
        for duration in durations:
            ET.SubElement(ticks, "Duration").text = str(duration)
        sheet = Image.new("RGBA", (len(durations) * w, directions * h))
        for direction in range(directions):
            for i in range(len(durations)):
                dx, dy = offsets[i] if offsets else (-1, -1)
                x = i * w + w // 2 + dx
                y = direction * h + h // 2 + dy
                color = (30 + direction, 40 + (colors[i] if colors else i), 140, 255)
                sheet.paste(color, (x, y, x + 3, y + 2))
        buf = BytesIO()
        sheet.save(buf, format="PNG")
        self.files[name + "-Anim.png"] = buf.getvalue()
        return anim

    def fetch(self, name):
        self.calls.append(name)
        if name == "AnimData.xml":
            return ET.tostring(self.root)
        return self.files[name]

    def render(self, kind="pmd-idle"):
        return render_pmd({"kind": kind, "base": "fixture"}, self.fetch)


def tile(sheet, row, col):
    return sheet.crop((col * 192, row * 208, (col + 1) * 192, (row + 1) * 208))


def color(sheet, row, col):
    cell = tile(sheet, row, col)
    return cell.getpixel(cell.getbbox()[:2])


class PmdRender(unittest.TestCase):
    def test_directions_copy_chains_and_fetch_once(self):
        src = Sprites()
        src.add("Stride", (1, 6, 1), directions=8)
        src.alias("Walk", "Stride")
        src.alias("Idle", "Walk")
        src.add("Sleep")
        src.add("Attack")
        sheet = src.render("pmd")
        self.assertEqual(src.calls, ["AnimData.xml", "Stride-Anim.png", "Sleep-Anim.png"])
        self.assertEqual((sheet.size, sheet.mode), ((1536, 1872), "RGBA"))
        for row, direction in ((1, 2), (2, 6)):
            colors = [color(sheet, row, col) for col in range(8)]
            self.assertEqual([c[0] for c in colors], [30 + direction] * 8)
            self.assertEqual([c[1] for c in colors], [40, 41, 41, 41, 41, 41, 41, 42])
        self.assertEqual(color(sheet, 6, 0), (30, 40, 140, 255))

    def test_shared_pixel_scale_origin_and_padding(self):
        src = Sprites()
        src.add("Idle")
        src.add("Hop", (1, 8, 1), size=(20, 32), offsets=[(-1, -1), (-2, -7), (-1, -1)], colors=[0, 0, 0])
        sheet = src.render()
        idle = tile(sheet, 0, 0)
        left, top, right, bottom = idle.getbbox()
        scale = (right - left) // 3
        self.assertEqual((right - left, bottom - top), (3 * scale, 2 * scale))
        self.assertEqual(tile(sheet, 4, 2).getbbox(),
                         (left - scale, top - 6 * scale, right - scale, bottom - 6 * scale))
        for row, col in ((1, 2), (2, 2), (4, 0), (4, 4), (8, 4)):
            self.assertEqual(tile(sheet, row, col), idle)
        for row, count in enumerate((6, 8, 8, 4, 5, 8, 6, 6, 6)):
            for col in range(8):
                box = tile(sheet, row, col).getbbox()
                if col >= count:
                    self.assertIsNone(box)
                else:
                    self.assertGreaterEqual(min(box[0], box[1], 192 - box[2], 208 - box[3]), 4)

    def test_over_budget_source_retains_rare_blink_and_long_hold(self):
        src = Sprites()
        src.add("Idle", (80, 1, 3, 2, 1, 2, 1), colors=[0, 1, 2, 1, 0, 1, 0])
        sheet = src.render()
        self.assertEqual([color(sheet, 0, i)[1] for i in range(6)], [40, 40, 40, 40, 42, 40])
        self.assertEqual(src.calls, ["AnimData.xml", "Idle-Anim.png"])

    def test_bad_aliases_and_required_assets_raise(self):
        for target, message in (("Missing", "Idle -> Missing"), ("Cycle", "Idle -> Cycle -> Idle")):
            with self.subTest(target=target):
                src = Sprites()
                src.alias("Idle", target)
                src.alias("Cycle", "Idle")
                with self.assertRaisesRegex(ValueError, message):
                    src.render()
        src = Sprites()
        src.add("Idle")
        with self.assertRaisesRegex(ValueError, "Walk"):
            src.render("pmd")
        src.alias("Walk", "Idle")
        src.add("Sleep")
        del src.files["Sleep-Anim.png"]
        with self.assertRaisesRegex(KeyError, "Sleep-Anim.png"):
            src.render("pmd")

    def test_rejects_invalid_metadata_and_corrupt_sheets(self):
        for defect, message in (("duration", "duration"), ("width", "does not fit"),
                                ("direction", "1 or 8"), ("empty", "Empty"), ("png", "Unreadable")):
            with self.subTest(defect=defect):
                src = Sprites()
                anim = src.add("Idle", directions=2 if defect == "direction" else 1)
                if defect == "duration":
                    anim.find("Durations/Duration").text = "0"
                elif defect == "width":
                    anim.find("FrameWidth").text = "6"
                elif defect == "empty":
                    buf = BytesIO()
                    Image.new("RGBA", (12, 12)).save(buf, format="PNG")
                    src.files["Idle-Anim.png"] = buf.getvalue()
                elif defect == "png":
                    src.files["Idle-Anim.png"] = b"invalid"
                with self.assertRaisesRegex(ValueError, message):
                    src.render()


if __name__ == "__main__":
    unittest.main()
