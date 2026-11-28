"""Build transparent pilot sprites from the committed green-screen originals."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parents[2]
PILOT = ROOT / "sprites/trainers/pilot"
CAST = ("frontend", "sre", "samju", "byeolmoa")
LANCZOS = Image.Resampling.LANCZOS


def key_green(source):
    rgb = np.array(source.convert("RGB"), dtype=np.float32)
    red, green, blue = rgb.transpose(2, 0, 1)
    other = np.maximum(red, blue)
    excess = green - other
    # The cel ink is dark. Using chroma excess keeps sage fabric and teal props.
    opacity = 1 - np.clip((excess - 24) / 150, 0, 1)
    fringe = excess > 24
    rgb[:, :, 1][fringe] = other[fringe]
    rgb[opacity == 0] = 0
    rgba = np.dstack((rgb, opacity * 255)).round().astype("uint8")
    keyed = Image.fromarray(rgba)
    bounds = keyed.getchannel("A").point(lambda a: 255 if a >= 64 else 0).getbbox()
    if not bounds:
        raise ValueError("Empty key")
    return keyed.crop(bounds)


def on_baseline(cutout):
    # Shared baseline at y=372 (exclusive). Never stretch a wide throw to fit.
    w, h = cutout.size
    scale = min(236 / w, 354 / h)
    fitted = cutout.resize((round(w * scale), round(h * scale)), LANCZOS)
    frame = Image.new("RGBA", (256, 384))
    frame.alpha_composite(fitted, ((256 - fitted.width) // 2, 372 - fitted.height))
    return frame


EYE_INK = (50, 34, 49)
EYE_LIGHT = (255, 232, 203)
# Small hand-placed clusters, aligned to the locked 96x144 idle drawings.
# A space keeps the sampled cel beneath it. Each iris has a shadow and light.
EYES = {
    "frontend": ((112, 54, 64), (187, 89, 76),
                 [(35, 21, ("### ", "wsiw", " is ")), (43, 22, (" ###", " siw", " iw "))]),
    "sre": ((117, 61, 39), (201, 123, 59),
            [(33, 20, (" ##", "ws ")), (39, 19, (" ###", "wsi ", " i  "))]),
    "samju": ((104, 58, 43), (171, 99, 63),
              [(48, 25, ("### ", "wsiw", " is ")), (55, 21, (" ###", "wsiw", " is "))]),
    "byeolmoa": ((78, 42, 78), (160, 95, 149),
                 [(46, 27, (" ##", "ws ")), (52, 24, (" ###", "wsiw", " i  "))]),
}


def pixel_finish(frame, character):
    # Sample compact, high-contrast interior clusters. Learn the 26-color
    # palette from opaque pixels only: the matte must never consume a swatch.
    small = frame.resize((96, 144), LANCZOS)
    opaque = np.asarray(small.getchannel("A")) >= 128
    rgb = small.convert("RGB").filter(ImageFilter.UnsharpMask(0.8, 65, 6))
    samples = np.asarray(rgb)[opaque][None, :, :]
    palette = Image.fromarray(samples).quantize(26, method=Image.Quantize.MEDIANCUT)
    mapped = rgb.quantize(palette=palette, dither=Image.Dither.NONE).convert("RGB")
    colors = np.array(mapped)
    # Single connected-pixel contour facing the four cardinal directions.
    inside = opaque.copy()
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        inside &= np.roll(opaque, (dy, dx), axis=(0, 1))
    colors[opaque & ~inside] = (49, 35, 53)
    shadow, iris, eyes = EYES[character]
    swatches = {"#": EYE_INK, "w": EYE_LIGHT, "s": shadow, "i": iris}
    for left, top, rows in eyes:
        for y, row in enumerate(rows, top):
            for x, mark in enumerate(row, left):
                if mark in swatches:
                    colors[y, x] = swatches[mark]
    colors[~opaque] = 0
    return Image.fromarray(np.dstack((colors, opaque.astype("uint8") * 255)))


def save(image, folder, name):
    dest = PILOT / folder / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.save(dest, optimize=True)


def main():
    for source in sorted((PILOT / "source").glob("*.png")):
        with Image.open(source) as original:
            frame = on_baseline(key_green(original))
        save(frame, "illustration", source.name)
        save(frame.resize((128, 192), LANCZOS), "panel", source.name)
        if source.stem.endswith("-idle"):
            save(pixel_finish(frame, source.stem.removesuffix("-idle")), "pixel", source.name)


if __name__ == "__main__":
    main()
