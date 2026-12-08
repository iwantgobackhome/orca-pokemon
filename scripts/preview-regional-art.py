"""Generate per-region contact sheets, including first frames of actual desk packets."""
import json
import struct
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desk/bridge"))
from sprites import pack

OUTPUT = ROOT / ".orca/evidence/regional-art"
PANEL_COLUMNS = [("dex", "Dex"), ("dexShiny", "Shiny dex"), ("battle", "Front"),
                 ("back", "Back"), ("shiny", "Shiny front"), ("shinyBack", "Shiny back")]
DESK_COLUMNS = PANEL_COLUMNS[2:]


def desk_frame(number, form, view):
    rear = view in ("back", "shinyBack")
    shiny = view in ("shiny", "shinyBack")
    path = (form["desk"] or {}).get(view)
    if path:
        sprite = int(number) - 8500
    else:
        sprite = form["speciesId"]
        path = f"pets/{sprite}.codex-pet/spritesheet.webp"
        if rear and (ROOT / f"pets/battle-back/{sprite}.webp").exists():
            path = f"pets/battle-back/{sprite}.webp"
    key = 0x8000 | sprite | (2048 if shiny else 0) | ((7 if rear else 2) << 12)
    packet = pack((ROOT / path).read_bytes(), key)
    _, width, height, _, _ = struct.unpack_from("<HBBBB", packet)
    pixels = []
    offset = 8  # Packet header and the first frame's two-byte duration.
    while len(pixels) < width * height:
        count, rgb, alpha = struct.unpack_from("<BHB", packet, offset)
        pixels.extend([((rgb >> 11) * 255 // 31, ((rgb >> 5) & 63) * 255 // 63,
                        (rgb & 31) * 255 // 31, alpha)] * count)
        offset += 4
    image = Image.new("RGBA", (width, height))
    image.putdata(pixels)
    return image


def sheet(region, rows, desk):
    columns = DESK_COLUMNS if desk else PANEL_COLUMNS
    labels, cell, line, header = 216, 112, 98, 70
    canvas = Image.new("RGB", (labels + cell * len(columns), header + line * len(rows)), "#f6f6f2")
    draw = ImageDraw.Draw(canvas)
    title, label = ImageFont.load_default(size=21), ImageFont.load_default(size=15)
    kind = "PokeDesk" if desk else "Panel"
    draw.text((12, 8), f"{region.title()}  /  {kind}", fill="#192c45", font=title)
    for j, (_, heading) in enumerate(columns):
        draw.text((labels + cell * (j + 0.5), 48), heading, fill="#263c50", font=label, anchor="mt")
    for i, (number, form) in enumerate(rows):
        y = header + i * line
        draw.line((0, y, canvas.width, y), fill="#d1d7d4")
        draw.text((12, y + 24), number, fill="#466179", font=label)
        draw.text((12, y + 48), form["identifier"], fill="#172a40", font=label)
        for j, (view, _) in enumerate(columns):
            if desk:
                image = desk_frame(number, form, view)
            else:
                with Image.open(ROOT / form["panel"][view]) as source:
                    image = source.convert("RGBA")
            image = image.crop(image.getbbox())
            scale = min((cell - 10) / image.width, (line - 20) / image.height)
            size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
            image = image.resize(size, Image.Resampling.NEAREST if desk else Image.Resampling.LANCZOS)
            center = labels + cell * j + cell // 2
            canvas.paste(image, (center - image.width // 2, y + (line - image.height) // 2), image)
            if desk and not (form["desk"] or {}).get(view):
                draw.text((center, y + line - 2), "base species", font=ImageFont.load_default(size=11),
                          anchor="mb", fill="#8b4c18")
    canvas.save(OUTPUT / f"{region}-{'desk' if desk else 'panel'}.png", optimize=True)


if __name__ == "__main__":
    catalog = json.loads((ROOT / "data/regional-art.json").read_bytes())
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for region in ("alola", "galar", "hisui", "paldea"):
        rows = [(n, row) for n, row in catalog.items() if row["region"] == region]
        for desk in (False, True):
            sheet(region, rows, desk)
