"""Rebuild hand-drawn trainer sprites, manifest, panel lookup tables and contact sheets.

Run from any directory with Python >=3.10 and Pillow: python scripts/build-trainer-art.py
"""

import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

from trainer_art.catalog import COLORS, JOBS, LEAGUE
from trainer_art.costumes import coat, equipment, legs
from trainer_art.hats import hat
from trainer_art.lettering import lettering
from trainer_art.pixels import HAIR, INK, MILK, SKIN, STYLES, Pen, colors, hair_back, head, league_features
from trainer_art.props import prop

ROOT = Path(__file__).resolve().parents[1]
SPRITES = ROOT / "sprites/trainers"
PREVIEWS = ROOT / "docs/media/preview"


def ball(p, x, y):
    p.oval(x, y, 7, 7, "#f7ddc1")
    p.patch("#e67662", (x+1, y+2), (x+2, y+1), (x+4, y+1), (x+5, y+2), (x+5, y+3), (x+1, y+3))
    p.line(INK, (x+1, y+4), (x+5, y+3))
    p.box(x+3, y+3, 2, 2, INK)
    p.box(x+3, y+3, 1, 1, MILK)


def near_arm(pen, pose, palette, skin, reaction):
    shade, cloth, light, trim, lining, glow = palette
    if pose == "throw":
        pen.shape(cloth, (24, 46), (25, 51), (22, 55), (17, 54), (12, 50), (10, 46), (13, 42),
                (17, 45), (19, 47), (21, 46))
        pen.line(light, (14, 44), (18, 48), (21, 49), width=2)
        pen.line(shade, (12, 46), (15, 43), width=2)
        pen.shape(skin[1], (14, 44), (12, 48), (9, 46), (6, 42), (4, 39), (4, 36), (6, 36),
                (8, 39), (7, 35), (9, 35), (12, 39), (12, 37), (14, 38))
        pen.line(skin[2], (7, 38), (9, 41), (12, 43), width=2)
    elif pose == "lose" and reaction == "bow":
        pen.shape(cloth, (22, 47), (26, 50), (23, 55), (26, 58), (24, 62), (19, 60), (16, 57), (17, 52))
        pen.line(light, (18, 54), (18, 56), (22, 59), width=2)
        pen.shape(skin[1], (24, 57), (28, 57), (29, 55), (31, 55), (30, 58), (32, 59), (30, 62), (25, 62), (23, 60))
        pen.line(skin[2], (25, 59), (28, 59), (30, 57))
    elif pose == "lose" and reaction in ("surprised", "smile"):
        pen.shape(cloth, (23, 47), (25, 51), (22, 56), (18, 59), (13, 57), (12, 53), (16, 52), (19, 52))
        pen.line(light, (14, 54), (17, 56), (20, 55), width=2)
        pen.shape(skin[1], (15, 52), (13, 56), (9, 55), (7, 52), (5, 51), (5, 49), (10, 50),
                (9, 47), (11, 47), (13, 50))
        pen.line(skin[2], (7, 51), (11, 53), (13, 53))
    elif pose == "lose":
        pen.shape(cloth, (24, 47), (25, 52), (20, 58), (15, 58), (13, 55), (14, 47), (19, 45))
        pen.line(light, (16, 52), (16, 55), (18, 55))
        pen.shape(skin[1], (14, 49), (13, 46), (15, 42), (18, 39), (20, 39), (20, 42), (22, 41),
                (22, 44), (18, 47), (18, 50))
        pen.line(skin[2], (15, 45), (18, 42), width=2)
        pen.line(trim, (14, 50), (18, 51))
    else:
        pen.shape(cloth, (23, 46), (26, 49), (25, 54), (21, 59), (20, 62), (15, 62), (15, 57), (18, 50))
        pen.patch(light, (20, 49), (22, 48), (23, 50), (21, 53), (19, 55), (17, 57), (18, 53))
        pen.line(shade, (16, 59), (21, 60), width=2)
        pen.shape(skin[1], (16, 61), (20, 61), (20, 64), (22, 66), (20, 69), (16, 69), (14, 67), (14, 64))
        pen.line(skin[2], (16, 63), (16, 66), (18, 67), width=2)
        ball(pen, 13, 64)
        pen.box(18, 67, 3, 2, skin[2])


def portrait(design, number, variant, pose, league):
    c = colors(COLORS[design.palette])
    skin = colors(SKIN[(number+2*variant)%len(SKIN)])
    hair = colors(HAIR[(3*number+variant)%len(HAIR)])
    style = STYLES[design.hair][variant]
    image = Image.new("RGBA", (64, 96))
    root = Pen(image)
    dx, dy = {"idle":(-1, 0), "throw":(-2, 1), "lose":(-1, 2)}[pose]
    p = root.at(dx, dy)
    equipment(p, design.back, c)
    legs(root, design.legs, pose, c, skin)
    # The far elbow remains underneath the costume and cradles each profession's tool.
    p.shape(c[0], (39, 45), (44, 46), (48, 51), (50, 56), (48, 60), (43, 61), (40, 54))
    p.line(c[2], (44, 49), (46, 52), (47, 55))
    p.shape(skin[1], (44, 58), (48, 56), (52, 58), (52, 62), (48, 65), (44, 63))
    coat(p, design.coat, design.legs, c)
    reaction = {
        "gym-spout":"smile", "gym-port":"surprised", "gym-stream":"bow", "gym-thread":"smile",
        "gym-clock":"bow", "elite-stack":"bow", "elite-index":"surprised",
        "elite-router":"bow", "champion-release":"smile",
    }.get(design.id, "salute")
    face_x = 18 if pose == "throw" or (pose == "lose" and reaction == "bow") else 20
    face = p.at(face_x, 23 if pose == "lose" else 19)
    hair_back(face, style, hair)
    p.shape(skin[1], (28, 39), (35, 38), (36, 43), (34, 46), (30, 47), (27, 44))
    head(face, style, skin, hair, pose, reaction)
    if league:
        league_features(face, design.id, hair, skin, c)
    hat(face, design.hat, c)
    near_arm(p, pose, c, skin, reaction)
    tool = p.at(44, 55 if pose == "lose" else 53)
    prop(tool, design.prop, c)
    # Fingertips overlap the tool, connecting flat props to the model at this scale.
    tool.oval(-2, 7, 5, 6, skin[1])
    tool.line(skin[2], (-1, 9), (0, 8), (1, 8))
    if pose == "throw":
        ball(root, 2, 16)
    alpha = image.getchannel("A")
    # A cool, one-dot rim outside the ink contour reads on both panel themes.
    vertical = ImageChops.lighter(ImageChops.offset(alpha, 0, 1), ImageChops.offset(alpha, 0, -1))
    horizontal = ImageChops.lighter(ImageChops.offset(alpha, 1, 0), ImageChops.offset(alpha, -1, 0))
    rim = Image.new("RGBA", image.size, "#b8abc0" if league else "#aaabba")
    rim.putalpha(ImageChops.lighter(vertical, horizontal))
    rim.alpha_composite(image)
    left, top, right, bottom = rim.getbbox()
    if left<1 or top<1 or right >= image.width or bottom >= image.height:
        raise ValueError(f"Clipped silhouette: {design.id} v{variant} {pose}")
    return rim


def roster():
    def read(name):
        return json.loads((ROOT/"data"/name).read_text(encoding="utf-8"))
    jobs = {job["name"] for job in read("trainers.json")["jobs"]}
    league = {row["id"]:row["name"] for row in read("league.json")}
    if jobs != {d.label for d in JOBS} or league != {d.id:d.label for d in LEAGUE}:
        raise ValueError("Update the casting sheet to match the engine roster")
    return {
        "size":[64, 96],
        "base":"sprites/trainers/",
        "jobs":{d.id:{"className":d.label, "concept":d.concept, "variants":[0, 1, 2],
                      "files":{pose:f"jobs/{d.id}/v{{variant}}-{pose}.png" for pose in ("idle", "throw")}}
                for d in JOBS},
        "league":{d.id:{"name":d.label, "concept":d.concept,
                        "files":{pose:f"league/{d.id}/{pose}.png" for pose in ("idle", "throw", "lose")}}
                  for d in LEAGUE},
    }


def panel_tables():
    target = ROOT/"panel/trainer-art.js"
    prefix, body = target.read_text(encoding="utf-8").split("  // BEGIN GENERATED ROSTER\n")
    _, suffix = body.split("  // END GENERATED ROSTER\n")
    rows = "\n".join(f"    ['{d.label}', '{d.id}']," for d in JOBS)
    ids = "\n".join(f"    '{d.id}'," for d in LEAGUE)
    table = f"  const jobs = new Map([\n{rows}\n  ])\n  const league = new Set([\n{ids}\n  ])\n"
    target.write_text(prefix+"  // BEGIN GENERATED ROSTER\n"+table+"  // END GENERATED ROSTER\n"+suffix,
                      encoding = "utf-8", newline="\n")


def contact_sheets(frames):
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    designs = JOBS+LEAGUE
    band = 120
    widths = [180]*len(JOBS)+[68]*len(LEAGUE)
    sheet = Image.new("RGB", (sum(widths), band*2))
    draw = ImageDraw.Draw(sheet)
    for row, (bg, stroke, fg) in enumerate([("#f7f1e5", "#e2d9ce", "#443c4b"), ("#252637", "#39384c", "#e4dcd5")]):
        y = row*band
        x = 0
        for design, w in zip(designs, widths):
            draw.rectangle((x, y, x+w-1, y+band-1), fill=bg)
            draw.line((x, y+5, x, y+band-5), fill=stroke)
            variants = range(3) if design in JOBS else range(1)
            for i in variants:
                center = x+(2*i+1)*w//(2*len(variants))
                draw.ellipse((center-16, y+91, center+16, y+94), fill=stroke)
                art = frames[design.id, i, "idle"]
                sheet.paste(art, (center-32, y), art)
            lettering(sheet, x+w//2, y+100, design.label, fg)
            x+=w
    sheet.save(PREVIEWS/"trainers-sheet.png")

    col = 84
    league = Image.new("RGB", (38+len(LEAGUE)*col, 322), "#f7f1e5")
    draw = ImageDraw.Draw(league)
    for i, pose in enumerate(("idle", "throw", "lose")):
        y = 22+i*100
        bg, rule, fg = [("#f7f1e5", "#ded5c9", "#554652"), ("#292b40", "#444559", "#f2ddc3"),
                    ("#e6e7e4", "#cacfd0", "#484556")][i]
        draw.rectangle((0, y, league.width, y+99), fill=bg)
        for j, ch in enumerate(["대기", "투구", "패배"][i]):
            lettering(league, 19, y+34+17*j, ch, fg)
        for j, design in enumerate(LEAGUE):
            x = 38+j*col
            if i == 0:
                lettering(league, x+col//2, 4, design.label, "#433b4c")
                draw.line((x+8, 21, x+col-8, 21), fill=colors(COLORS[design.palette])[1], width=2)
            draw.line((x, y+6, x, y+93), fill=rule)
            draw.ellipse((x+25, y+92, x+57, y+95), fill=rule)
            art = frames[design.id, 0, pose]
            league.paste(art, (x+(col-64)//2, y+1), art)
    league.resize((league.width*2, league.height*2), Image.Resampling.NEAREST).save(PREVIEWS/"trainers-league.png")


def main():
    manifest = roster()
    frames = {}
    for group, designs in [("jobs", JOBS), ("league", LEAGUE)]:
        for n, design in enumerate(designs):
            entry = manifest[group][design.id]
            for variant in entry.get("variants", [0]):
                for pose, pattern in entry["files"].items():
                    frame = portrait(design, n, variant, pose, group == "league")
                    path = SPRITES/pattern.format(variant=variant)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    frame.save(path)
                    frames[design.id, variant, pose]=frame
    (ROOT/"data/trainer-art.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+"\n",
                                               encoding = "utf-8", newline="\n")
    panel_tables()
    contact_sheets(frames)
    print(f"Built {len(frames)} trainer frames and two contact sheets.")


if __name__ == "__main__":
    main()
