"""Encode one requested companion atlas row for the ESP32 PSRAM cache."""
import itertools
import json
import struct
import sys
from io import BytesIO
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
NEAREST = Image.Resampling.NEAREST


def smooth_source(key):
    if (key & 2047) > 1025:
        return False  # Battle form keys reference PMD or Showdown pixel art.
    shiny = bool(key & 2048)
    file = "shiny-sources.json" if shiny else "companion-sources.json"
    species = json.loads((ROOT / "data" / file).read_text("utf8"))["species"][str(key & 2047)]
    return species["idle"]["source"] in ("sv", "showdown") if shiny else species["kind"].endswith("-3d")


def pixel_edges(frames, axis):
    """Find column/row transitions (including the aligned transparent margin)."""
    n = frames[0].size[axis]
    edges = {0, n}
    for image in frames:
        w, h = image.size
        left, right = ((0, 0, w-1, h), (1, 0, w, h)) if axis == 0 else ((0, 0, w, h-1), (0, 1, w, h))
        diff = ImageChops.difference(image.crop(left), image.crop(right))
        for channel in diff.split():
            edges.update(i+1 for i, bit in enumerate(channel.getprojection()[axis]) if bit)
    return edges


def sample(image, xs, ys):
    pixels = image.load()
    out = Image.new("RGBA", (len(xs), len(ys)))
    out.putdata([pixels[x, y] for y in ys for x in xs])
    return out


def centers(n, step, phase):
    bounds = [0, *(x for x in range(1, n) if (2*x-phase) % step < 2), n]
    return [(a+b)//2 for a, b in zip(bounds, bounds[1:])]


def native_frames(frames):
    # The panel exports a half-size copy of the integer-scaled companion atlas.
    # Odd atlas scales produce alternating runs, e.g. 2, 3, 2, 3 pixels.
    edges = [pixel_edges(frames, axis) for axis in (0, 1)]
    for step in range(16, 2, -1):
        phases = [next((p for p in range(step) if all((2*x-p) % step < 2 for x in axis)), None) for axis in edges]
        if None not in phases:
            xs, ys = (centers(n, step, p) for n, p in zip(frames[0].size, phases))
            return [sample(f, xs, ys) for f in frames]
    return frames


def stride_frames(frames, limit):
    w, h = frames[0].size
    step = max((w+limit[0]-1)//limit[0], (h+limit[1]-1)//limit[1])
    if step <= 1:
        return frames
    coords = [[min(i+step//2, n-1) for i in range(0, n, step)] for n in (w, h)]
    return [sample(f, *coords) for f in frames]


def companion_frames(data, key, limit):
    with Image.open(BytesIO(data)) as strip:
        width = strip.width//8
        poses = [strip.crop((i*width, 0, (i+1)*width, strip.height)).convert("RGBA") for i in range(6)]
    return trim_scale(poses, key, limit)


# Maximum row width and target silhouette height in logical panel pixels.
# Front and rear clock lanes intentionally have different physical depth.
DISPLAY_SIZES = ((78,60), (61,34), (78,57), (77,53), (35,22), (44,29), (57,34), (78,57))


def grounded(frames):
    # Remove transparent lateral drift and jump travel before choosing a scale.
    # All poses in a gesture keep the same factor and share a planted baseline.
    crops = [f.crop(f.getbbox()) for f in frames]
    width = max(f.width for f in crops)
    height = max(f.height for f in crops)
    result = []
    for f in crops:
        cell = Image.new("RGBA", (width,height))
        cell.paste(f, ((width-f.width)//2, height-f.height))
        result.append(cell)
    return result


def fit_motion(frames, width_limit, target):
    # Enlarge source dots first, then sample the centre of each display dot.
    # Both operations use integer steps. Reducing first would discard an eye
    # or an outline before a large enlargement, even at the same final size.
    w,h = frames[0].size
    def fit(zoom):
        step = max(1, (w*zoom+width_limit-1)//width_limit, (h*zoom+target-1)//target)
        height = (h*zoom+step-1)//step
        gap = target-height
        return (max(0,gap-2), step!=1, gap, zoom+step),zoom,step
    _,zoom,step = min(fit(z) for z in range(1,target+1))
    if step==1:
        return [f.resize((w*zoom,h*zoom),NEAREST) for f in frames]
    xs,ys = ([min((i+step//2)//zoom,n-1) for i in range(0,n*zoom,step)] for n in (w,h))
    return [sample(f,xs,ys) for f in frames]


def trim_scale(poses, key, limit, normalize=False, rear=False):
    mask = Image.new("L", poses[0].size)
    for f in poses:
        alpha = f.getchannel("A").point(lambda a: 255 if a >= 128 else 0)
        f.paste((0, 0, 0, 0), mask=ImageChops.invert(alpha))
        f.putalpha(alpha)
        mask = ImageChops.lighter(mask, alpha)
    bounds = mask.getbbox()
    if not bounds:
        raise ValueError("Empty companion strip")
    frames = [f.crop(bounds) for f in poses]
    if smooth_source(key & ~2048 if rear else key):
        # A few companion strips were rendered. Give them one small grid and a
        # palette shared by all poses so colours and outlines stay steady.
        frames = stride_frames(frames, (32, 32))
        w, h = frames[0].size
        swatch = Image.new("RGB", (len(frames)*w, h))
        for i, f in enumerate(frames):
            swatch.paste(f.convert("RGB"), (i*w, 0))
        colors = swatch.quantize(colors=24)
        for i, f in enumerate(frames):
            pixel = colors.crop((i*w, 0, (i+1)*w, h)).convert("RGBA")
            pixel.putalpha(f.getchannel("A"))
            frames[i] = pixel
    elif not rear:
        frames = native_frames(frames)
    if normalize:
        return fit_motion(grounded(frames),*limit)
    frames = stride_frames(frames, limit)
    w, h = frames[0].size
    scale = min(limit[0]//w, limit[1]//h)
    return [f.resize((w*scale, h*scale), NEAREST) for f in frames]


sys.path.insert(0, str(ROOT / "scripts"))
from buddy_pmd import ROWS


def shiny_poses(poses, species, row, rear=False):
    # The plugin ships shiny panel strips only. Transfer the measured idle
    # palette to motion cells when no original shiny motion sheet is available.
    def strip(directory):
        with Image.open(ROOT / "pets" / directory / f"{species}.webp") as im:
            return im.convert("RGBA")
    shiny = strip("panel-idle-shiny")
    if row == 0 and not rear:
        return [shiny.crop((i*96, 0, (i+1)*96, 104)) for i in range(len(poses))]
    normal = strip("panel-idle")
    votes = defaultdict(Counter)
    for i in range(6):
        box = (96*i, 0, 96*i+96, 104)
        a, b = normal.crop(box), shiny.crop(box)
        a, b = a.crop(a.getbbox()), b.crop(b.getbbox())
        b = b.resize(a.size, NEAREST)
        for src, dst in zip(a.getdata(), b.getdata()):
            if src[3] >= 128 and dst[3] >= 128:
                votes[src[:3]][dst[:3]] += 1
    mapping = {c: v.most_common(1)[0][0] for c,v in votes.items()}
    @lru_cache(maxsize=8192)
    def mapped(rgb):
        if rgb in mapping:
            return mapping[rgb]
        nearest = min(mapping, key=lambda c: sum((a-b)**2 for a,b in zip(rgb,c)))
        return mapping[nearest]
    for image in poses:
        image.putdata([(*mapped(px[:3]),px[3]) if px[3]>=128 else (0,0,0,0) for px in image.getdata()])
    return poses


def pose_signature(pose):
    # Cell padding and purely translated copies do not constitute a new pose.
    alpha = pose.getchannel("A").point(lambda a: 255 if a >= 128 else 0)
    bounds = alpha.getbbox()
    if not bounds:
        return b""
    visible = pose.crop(bounds)
    return (visible.size, visible.tobytes())


def pack(data, key, row=0):
    limit = DISPLAY_SIZES[(key >> 12) & 7]
    delays = ROWS[row][1]
    form = (key & 2047) > 1025
    original_shiny = form and bool(key & 2048)
    if not form and ((key >> 12) & 7) == 7 and key & 2048 and row == 0:
        try:
            data = (ROOT/"pets"/"battle-back-shiny"/f"{key & 2047}.webp").read_bytes()
            original_shiny = True
        except FileNotFoundError:
            pass
    with Image.open(BytesIO(data)) as atlas:
        rear = ((key >> 12) & 7) == 7 and row == 0 and atlas.size != (1536,1872)
        if rear:
            if atlas.width % len(delays) or atlas.n_frames != 1:
                raise ValueError("Unexpected rear idle strip dimensions")
            width = atlas.width // len(delays)
            poses = [atlas.crop((i*width,0,(i+1)*width,atlas.height)).convert("RGBA") for i in range(len(delays))]
            idle = poses
        elif atlas.size != (1536,1872):
            raise ValueError("Unexpected motion atlas dimensions")
        else:
            poses = [atlas.crop((192*i,208*row,192*(i+1),208*(row+1))).convert("RGBA").resize((96,104),NEAREST)
                     for i in range(len(delays))]
            idle = [atlas.crop((192*i,0,192*(i+1),208)).convert("RGBA").resize((96,104),NEAREST) for i in range(6)]
    signatures = {pose_signature(p) for p in poses}
    sparse = len(signatures)<=2 or signatures.issubset({pose_signature(p) for p in idle})
    if key & 2048 and not rear and not form:
        poses = shiny_poses(poses,key & 2047,row)
    frames = trim_scale(poses,key,limit,normalize=True,rear=rear)
    if key & 2048 and rear and not original_shiny:
        # Transfer the on-device palette after rendered backs reach their 24-colour grid.
        frames = shiny_poses(frames,key & 2047,row,rear=True)
    out = bytearray(struct.pack("<HBBBB", key, *frames[0].size, len(frames),row | (0x80 if sparse else 0)))
    for f, ms in zip(frames, delays):
        out.extend(struct.pack("<H", ms))
        colors = ((a, ((r>>3)<<11 | (g>>2)<<5 | b>>3) if a else 0) for r, g, b, a in f.getdata())
        for (alpha, rgb), group in itertools.groupby(colors):
            count = sum(1 for _ in group)
            while count:
                length = min(count, 255)
                out.extend(struct.pack("<BHB", length, rgb, alpha))
                count -= length
    return out


if __name__ == "__main__":
    sys.stdout.buffer.write(pack(sys.stdin.buffer.read(), int(sys.argv[1]), int(sys.argv[2])))
