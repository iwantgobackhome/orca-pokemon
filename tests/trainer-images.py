"""Decode all trainer frames and round-trip the cropped firmware ornament atlas."""
import hashlib
import json
import struct
from pathlib import Path

from PIL import Image, ImageChops


ROOT = Path(__file__).resolve().parents[1]


def verify_panel(path, size):
    with Image.open(path, formats=["PNG"]) as image:
        assert image.mode == "RGBA" and image.size == tuple(size), path
        alpha = image.getchannel("A")
        solid = alpha.point(lambda a: 255 if a >= 128 else 0)
        x, y, right, bottom = solid.getbbox()
        assert 0 < x < right < image.width and 0 < y < bottom <= 186, path
        assert bottom >= 184 and bottom-y >= 115, path
        assert solid.histogram()[255] > 1400 and len(set(alpha.tobytes())) > 2, path
        return hashlib.sha256(image.tobytes()).digest(), solid


def verify_desk(path, desk, record, atlas, offset):
    assert record["offset"] == offset and offset % 4 == 0, path
    with Image.open(path, formats=["PNG"]) as image:
        assert image.mode == "RGBA" and image.size == tuple(desk["size"]), path
        alpha = image.getchannel("A")
        assert set(alpha.tobytes()) == {0, 255} and image.getcolors(40) is not None, path
        x, y, right, bottom = alpha.getbbox()
        assert (x, y) == (record["x"], record["y"]) and bottom == desk["baseline"], path
        assert 0 < x < right < image.width and 0 < y < bottom < image.height, path
        crop = image.crop((x, y, right, bottom))
        w, h, pad1, pad2 = struct.unpack_from("<4B", atlas, offset)
        assert (w, h) == crop.size and pad1 == pad2 == 0, path
        assert 120 <= h * desk["scale"] <= 160, path
        start = offset + 4
        colors_end = start + w * h * 2
        end = colors_end + w * h
        expected = bytearray()
        for r, g, b, _ in struct.iter_unpack("4B", crop.tobytes()):
            expected.extend(struct.pack("<H", ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)))
        assert atlas[start:colors_end] == expected and atlas[colors_end:end] == crop.getchannel("A").tobytes(), path
        aligned = (end + 3) & ~3
        assert atlas[end:aligned] == bytes(aligned-end), path
        return aligned


def main():
    manifest = json.loads((ROOT / "data/trainer-art.json").read_text("utf-8"))
    desk = manifest["desk"]
    root = ROOT / manifest["base"]
    desk_root = ROOT / desk["base"]
    atlas = (desk_root / desk["atlas"]).read_bytes()
    assert manifest["size"] == [128, 192] and desk["size"] == [64, 96] and desk["scale"] == 2
    assert len(manifest["jobs"]) == 36 and len(manifest["league"]) == 13 and len(manifest["legends"]) == 11
    paths, masters, unique = set(), set(), set()
    offset = 0
    for group in ("jobs", "league", "legends", "anonymous"):
        for entry in manifest[group].values():
            for variant in entry.get("variants", [0]):
                masks = {}
                for pose, pattern in entry["files"].items():
                    path = pattern.format(variant=variant)
                    digest, masks[pose] = verify_panel(root / path, manifest["size"])
                    assert digest not in unique, path
                    unique.add(digest)
                    paths.add(path)
                    master = root / "masters" / Path(path).with_suffix(".webp")
                    with Image.open(master, formats=["WEBP"]) as art:
                        assert art.size == (256, 384) and art.mode == "RGBA", master
                    masters.add(master)
                for pose in set(masks) - {"idle"}:
                    assert ImageChops.difference(masks["idle"], masks[pose]).histogram()[255] > 120, pattern
    for path, record in desk["frames"].items():
        offset = verify_desk(desk_root / path, desk, record, atlas, offset)
    assert offset == desk["bytes"] == len(atlas)
    assert len(paths) == len(unique) == 297 and paths == set(desk["frames"])
    assert {root / p for p in paths} | {desk_root / p for p in paths} == set(root.rglob("*.png"))
    assert masters == set((root / "masters").rglob("*.webp"))
    print(f"PASS: {len(paths)} panel PNGs, {len(masters)} masters, {len(unique)} pixel PNGs and {len(atlas):,} bytes of RGB565A8 atlas.")


if __name__ == "__main__":
    main()
