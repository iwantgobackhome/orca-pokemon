"""Convert one PMD SpriteCollab species to Orca's native nine-row RGBA atlas."""

from bisect import bisect_right
from dataclasses import dataclass
from functools import cache
from io import BytesIO
from itertools import accumulate
import re
from xml.etree import ElementTree

from PIL import Image


WIDTH, HEIGHT = 192, 208
MARGIN = 4
# PMD rows run from south through southeast to east. The southwest view shows
# the face as well as the silhouette of long-bodied species such as Iron Treads.
RIGHT, LEFT, FRONT_LEFT = 2, 6, 7
# Orca's fixed row order and playback durations (ms), with suitable PMD actions
# in preference order. A missing gesture holds or plays the species' own Idle.
ROWS = (
    (FRONT_LEFT, (1680, 660, 660, 840, 840, 1920), ("Idle",)),
    (RIGHT, (120,) * 7 + (220,), ("Walk", "Idle")),
    (LEFT, (120,) * 7 + (220,), ("Walk", "Idle")),
    (FRONT_LEFT, (140, 140, 140, 280), ("Wave", "Pose", "Appeal", "Dance", "Nod", "Idle")),
    (FRONT_LEFT, (140,) * 4 + (280,), ("Hop", "Jump", "LeapForth", "Idle")),
    (FRONT_LEFT, (140,) * 7 + (240,), ("Hurt", "Cringe", "Pain", "Idle")),
    (FRONT_LEFT, (150,) * 5 + (260,), ("Sleep", "EventSleep", "Sit", "Idle")),
    (FRONT_LEFT, (120,) * 5 + (220,), ("Walk", "Idle")),
    (FRONT_LEFT, (150,) * 5 + (280,), ("Nod", "LookUp", "Rotate", "Idle")),
)


def _animations(xml):
    try:
        root = ElementTree.fromstring(xml)
    except ElementTree.ParseError as exc:
        raise ValueError(f"Invalid PMD AnimData.xml: {exc}") from exc
    if root.tag != "AnimData":
        raise ValueError(f"Expected PMD AnimData.xml, got <{root.tag}>")
    anims = {}
    for node in root.findall("Anims/Anim"):
        name = (node.findtext("Name") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]+", name) or name in anims:
            raise ValueError(f"Invalid or duplicate PMD animation name {name!r}")
        anims[name] = node
    return anims


def _original(anims, name):
    chain = []
    while name in anims and name not in chain:
        target = anims[name].findtext("CopyOf")
        if target is None:
            return name
        chain.append(name)
        name = target.strip()
    raise ValueError("Invalid PMD CopyOf chain: " + " -> ".join([*chain, name]))


def _sample(durations, slots):
    """Fit one source cycle to Orca's unequal frame holds, in source order."""
    source_ends = list(accumulate(durations))
    slot_ends = list(accumulate(slots))
    source_total, slot_total = source_ends[-1], slot_ends[-1]
    if len(durations) <= len(slots):
        # Quantize each transition to the nearest slot boundary. Reserve at
        # least one slot for every pose, including a very brief blink or recoil.
        result = []
        for index, end in enumerate(source_ends[:-1]):
            last = len(slots) - (len(durations) - index - 1)
            split = min(range(len(result) + 1, last + 1),
                        key=lambda i: abs(slot_ends[i - 1] * source_total - end * slot_total))
            result.extend([index] * (split - len(result)))
        return result + [len(durations) - 1] * (len(slots) - len(result))

    # There are more poses than slots. Keep the takeoff and landing, sample
    # between them by elapsed time. A long source hold can occupy several slots.
    result = [0]
    for i in range(1, len(slots) - 1):
        midpoint = (slot_ends[i - 1] + slot_ends[i]) * source_total // (2 * slot_total)
        result.append(bisect_right(source_ends, midpoint))
    return result + [len(durations) - 1]


def _playback(poses, durations, slots):
    row = [poses[i] for i in _sample(durations, slots)]
    if len(poses) > len(slots) and all(pose == row[0] for pose in row):
        # A blink can fall entirely between sample times. Keep its longest
        # authored pose in the closest interior slot while retaining both ends.
        motion = [i for i, pose in enumerate(poses) if pose != row[0]]
        if motion:
            index = max(motion, key=durations.__getitem__)
            phase = (sum(durations[:index]) + durations[index] / 2) / sum(durations)
            when = phase * sum(slots)
            ends = list(accumulate(slots))
            closest = min(range(1, len(slots) - 1), key=lambda i: abs(ends[i] - slots[i] / 2 - when))
            row[closest] = poses[index]
    return row


@dataclass
class Frame:
    image: Image.Image
    x: int
    y: int


@dataclass
class Animation:
    name: str
    sheet: Image.Image
    width: int
    height: int
    durations: tuple

    def frame(self, direction, index):
        x, y = index * self.width, direction * self.height
        tile = self.sheet.crop((x, y, x + self.width, y + self.height))
        bounds = tile.getbbox()
        if bounds is None:
            raise ValueError(f"Empty PMD {self.name} frame {index} in direction {direction}")
        # The center of each original tile is the PMD world origin. Retain the
        # artist's offsets from it even when tile dimensions differ by action.
        return Frame(tile.crop(bounds), bounds[0] - self.width // 2, bounds[1] - self.height // 2)


def _load_animation(name, node, fetch_file):
    try:
        width = int(node.findtext("FrameWidth", ""))
        height = int(node.findtext("FrameHeight", ""))
        durations = tuple(int(d.text) for d in node.findall("Durations/Duration"))
    except (ValueError, TypeError) as exc:
        raise ValueError(f"Invalid PMD frame metadata for {name}") from exc
    if width < 1 or height < 1 or not durations or min(durations) < 1:
        raise ValueError(f"Invalid PMD frame size or duration for {name}")
    filename = f"{name}-Anim.png"
    data = fetch_file(filename)
    try:
        with Image.open(BytesIO(data), formats=("PNG",)) as src:
            if src.width != width * len(durations) or src.height not in (height, 8 * height):
                raise ValueError(f"{filename}: {src.size} does not fit {len(durations)} "
                                 f"frames of {width}x{height} in 1 or 8 directions")
            sheet = src.convert("RGBA")
    except OSError as exc:
        raise ValueError(f"Unreadable PMD sprite {filename}: {exc}") from exc
    return Animation(name, sheet, width, height, durations)


def _bounds(frames):
    return (min(f.x for f in frames), min(f.y for f in frames),
            max(f.x + f.image.width for f in frames), max(f.y + f.image.height for f in frames))


def rear_idle(fetch_file):
    anims = _animations(fetch_file("AnimData.xml"))
    name = _original(anims, "Idle")
    anim = _load_animation(name, anims[name], fetch_file)
    if anim.sheet.height == anim.height:
        return None
    # PMD row 3 is northeast: the lower-left fighter looks toward the opponent.
    poses = [anim.frame(3, i) for i in range(len(anim.durations))]
    row = _playback(poses, anim.durations, ROWS[0][1])
    left, top, right, bottom = _bounds(row)
    width, height = right-left, bottom-top
    strip = Image.new("RGBA", (len(row)*width, height))
    for i, pose in enumerate(row):
        strip.paste(pose.image, (i*width+pose.x-left, pose.y-top))
    return strip


def render_pmd(entry, fetch_file, *, idle_only=False):
    """Render one source entry. fetch_file receives only local PMD filenames."""
    kind = entry.get("kind")
    if kind not in ("pmd", "pmd-idle"):
        raise ValueError(f"Expected a PMD source entry, got {kind!r}")
    anims = _animations(fetch_file("AnimData.xml"))
    required = ("Idle", "Walk") if kind == "pmd" else ("Idle",)
    for name in required:
        if name not in anims:
            raise ValueError(f"PMD source {entry.get('base', '')!r} has no declared {name} animation")

    @cache
    def animation(name):
        return _load_animation(name, anims[name], fetch_file)

    @cache
    def poses(name, direction):
        source = animation(name)
        return [source.frame(direction, i) for i in range(len(source.durations))]

    rows = []
    for direction, slots, choices in ROWS:
        name = _original(anims, "Idle" if idle_only else next(action for action in choices if action in anims))
        source = animation(name)
        if source.sheet.height == source.height:
            direction = 0
        rows.append(_playback(poses(name, direction), source.durations, slots))

    left, top, right, bottom = _bounds([f for row in rows for f in row])
    idle_left, idle_top, idle_right, idle_bottom = _bounds(rows[0])
    fit = min((WIDTH - 2 * MARGIN) // (right - left), (HEIGHT - 2 * MARGIN) // (bottom - top))
    if fit < 1:
        raise ValueError(f"PMD motion bounds {(left, top, right, bottom)} exceed one Orca tile")
    idle_scale = max(1, 144 // max(idle_right - idle_left, idle_bottom - idle_top))
    scale = min(fit, idle_scale)
    # Center idle horizontally and put the feet near the floor, shifting the
    # common anchor only as far as necessary to fit all selected actions.
    center = (WIDTH - (idle_left + idle_right) * scale) // 2
    floor = 176 - idle_bottom * scale
    anchor_x = max(MARGIN - left * scale, min(center, WIDTH - MARGIN - right * scale))
    anchor_y = max(MARGIN - top * scale, min(floor, HEIGHT - MARGIN - bottom * scale))

    atlas = Image.new("RGBA", (8 * WIDTH, len(rows) * HEIGHT))
    for row_index, row in enumerate(rows):
        for column, pose in enumerate(row):
            image = pose.image.resize((pose.image.width * scale, pose.image.height * scale),
                                      Image.Resampling.NEAREST)
            atlas.paste(image, (column * WIDTH + anchor_x + pose.x * scale,
                                row_index * HEIGHT + anchor_y + pose.y * scale))
    return atlas
