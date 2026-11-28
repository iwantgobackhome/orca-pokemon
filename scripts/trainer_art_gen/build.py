"""Key the green-screen character and align the transparent master canvas."""
from pathlib import Path

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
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
