"""Full-length silhouettes: equipment behind the body, leg stances and tailored coats."""

from .pixels import INK, MILK, GLASS


def equipment(pen, kind, palette):
    shade, cloth, light, trim, lining, glow = palette
    match kind:
        case "server":
            pen.shape(lining, (37, 37), (47, 34), (53, 38), (55, 62), (49, 68), (38, 64))
            for y in [39, 46, 53, 60]:
                pen.shape(shade, (44, y), (51, y-1), (52, y+3), (44, y+5))
                pen.box(49, y+1, 2, 1, GLASS)
            pen.line(light, (39, 40), (41, 62))
        case "tubes" | "forks":
            for x, y in [(46, 30), (51, 34)]:
                if kind == "tubes":
                    pen.shape(light, (x, y), (x+4, y+1), (x-3, 67), (x-9, 67))
                    pen.oval(x-1, y-2, 7, 5, glow, shade)
                else:
                    pen.line(INK, (x-8, 67), (x, y), width=3)
                    pen.line(light, (x-8, 66), (x, y))
                    pen.line(light, (x, y+4), (x+4, y-1))
                    pen.star(x+3, y-1, glow, 2)
        case "sprouts":
            for x, y in [(48, 38), (53, 42), (47, 46)]:
                pen.line(shade, (44, 58), (x, y), width=2)
                pen.shape(light, (x, y+1), (x-4, y-1), (x-6, y-6), (x-2, y-5), (x, y-2))
                pen.shape(cloth, (x, y), (x+1, y-5), (x+5, y-7), (x+4, y-2))
        case "wire":
            for pts in [[(40, 43), (50, 38), (54, 25), (51, 17)], [(46, 45), (55, 42), (57, 33)]]:
                pen.line(shade, *pts, width=2)
                x, y = pts[-1]
                pen.star(x, y, INK, 4)
                pen.star(x, y, trim)
        case "oar":
            pen.line(INK, (12, 81), (48, 26), width=4)
            pen.line(trim, (13, 80), (48, 26), width=2)
            pen.shape(light, (45, 32), (46, 24), (51, 16), (55, 13), (58, 15), (57, 20), (51, 30))
            pen.line(shade, (47, 29), (54, 18))
        case "chimney":
            pen.shape(lining, (41, 68), (42, 36), (47, 34), (53, 36), (53, 62), (49, 67))
            pen.box(44, 30, 9, 8, lining, INK)
            pen.box(43, 28, 11, 4, shade, INK)
            pen.oval(46, 21, 7, 5, light)
            pen.oval(49, 15, 6, 5, glow)
            pen.box(52, 11, 2, 2, trim)
        case "wings":
            for side in [0, 1]:
                wing = pen if side == 0 else pen.at(31, -1)
                wing.shape(cloth, (17, 44), (9, 35), (5, 34), (4, 42), (7, 51), (11, 56), (8, 61),
                           (10, 65), (16, 63), (23, 51))
                wing.line(light, (6, 39), (9, 46), (16, 51), width=2)
                wing.oval(8, 45, 5, 7, trim, shade)
        case "tower":
            for x, y, w in [(6, 49, 15), (9, 43, 11), (11, 37, 7), (41, 43, 12), (45, 37, 8)]:
                pen.shape(shade, (x, y), (x+w-3, y-2), (x+w, y), (x+w, y+8), (x+3, y+11), (x, y+8))
                pen.line(light, (x+1, y+1), (x+w-3, y-1))
                pen.box(x+4, y+4, 2, 3, trim)
        case "folios":
            for x, y in [(7, 48), (47, 36), (51, 46)]:
                pen.shape(cloth, (x, y), (x+7, y-3), (x+10, y+7), (x+3, y+11))
                pen.line(glow, (x+2, y+1), (x+7, y-1))
                pen.line(trim, (x+4, y+7), (x+8, y+5))
            pen.star(8, 42, trim)
            pen.star(52, 31, light, 2)
        case "wisps":
            for x, y in [(7, 57), (50, 35), (54, 51)]:
                pen.shape(trim, (x, y), (x-2, y-3), (x-1, y-7), (x+2, y-10), (x+2, y-6),
                        (x+5, y-7), (x+6, y-3), (x+4, y), edge=shade)
                pen.box(x+1, y-4, 2, 3, glow)
        case "glider":
            pen.shape(lining, (28, 53), (15, 47), (4, 29), (13, 32), (23, 35), (32, 45), (44, 36),
                    (59, 24), (57, 37), (53, 44), (54, 47), (43, 54), (33, 64))
            for path in [[(8, 33), (17, 39), (26, 48)], [(37, 49), (49, 38), (56, 30)]]:
                pen.line(light, *path, width=2)
                for x, y in path:
                    pen.star(x, y, trim, 2)
        case "ribbons":
            for pts in [[(27, 44), (14, 30), (6, 31), (7, 44), (14, 50), (7, 60), (9, 70), (16, 64), (15, 73), (23, 62), (24, 52)],
                        [(37, 45), (46, 29), (57, 26), (58, 37), (51, 47), (56, 55), (56, 68), (50, 63), (51, 72), (42, 65), (38, 54)]]:
                pen.shape(cloth, *pts)
            pen.line(light, (10, 35), (13, 42), (21, 47), width=2)
            pen.line(trim, (43, 46), (52, 36), (55, 30), width=2)
            pen.star(10, 30, glow)
            pen.star(57, 24, trim)
            pen.star(54, 58, glow)


def legs(pen, kind, pose, palette, skin):
    shade, cloth, light, trim, lining, glow = palette
    # Knees and ankles are separate landmarks. The off foot lifts in the throw.
    far = ((39, 70), (43, 77), (43, 85))
    near = ((28, 69), (26, 77), (24, 85))
    if pose == "throw":
        far = ((39, 70), (44, 76), (51, 78))
        near = ((27, 70), (22, 76), (19, 85))
    elif pose == "lose":
        far = ((38, 70), (38, 78), (40, 85))
        near = ((27, 70), (29, 78), (26, 85))
    for rear, (hip, knee, ankle) in [(True, far), (False, near)]:
        hx, hy = hip
        kx, ky=knee
        ax, ay=ankle
        width = 5 if kind in ("cargo", "flare") else 4
        mid = shade if rear else lining
        pen.shape(mid, (hx-4, hy-5), (hx+4, hy-5), (kx+width, ky), (ax+width, ay+1),
                (ax-3, ay+2), (kx-3, ky+1))
        if kind in ("shorts", "pleat", "gown"):
            pen.shape(skin[1] if rear else skin[2], (kx-2, ky-3), (kx+3, ky-3), (ax+2, ay+1),
                    (ax-2, ay+1), (kx-2, ky+1))
            pen.box(ax-2, ay-3, 5, 4, light)
            pen.box(ax-2, ay-3, 5, 1, trim)
        elif kind == "cargo":
            pen.shape(cloth, (kx-3, ky-5), (kx+3, ky-5), (kx+2, ky), (kx-2, ky+1))
            pen.line(trim, (kx-2, ky-3), (kx+1, ky-3))
            pen.line(shade, (kx-1, ky+4), (ax+2, ay))
        elif kind == "flare":
            pen.shape(mid, (kx-3, ky-2), (kx+2, ky-2), (ax+6, ay+1), (ax-5, ay+1))
            pen.line(cloth, (kx-1, ky+1), (ax-2, ay-1))
        else:
            pen.line(cloth, (hx-2, hy), (kx-2, ky), (ax-2, ay-2))
            if kind == "cuff":
                pen.box(ax-3, ay-2, 7, 3, light, shade)
        # Rounded toe points left; the heel and sole have separate pixel clusters.
        pen.shape(shade, (ax-3, ay), (ax+3, ay-1), (ax+5, ay+1), (ax+5, ay+4),
                (ax+2, ay+6), (ax-7, ay+6), (ax-8, ay+4), (ax-6, ay+2))
        pen.patch(light, (ax-6, ay+3), (ax-3, ay+1), (ax, ay+1), (ax+1, ay+3), (ax-2, ay+4), (ax-6, ay+4))
        pen.line(glow, (ax-6, ay+5), (ax, ay+5))
        pen.box(ax+2, ay+2, 2, 2, trim)


LONG_HEMS = {
    "petals":[(46, 65), (43, 72), (39, 76), (35, 70), (32, 77), (27, 71), (22, 74), (19, 68)],
    "cairn":[(48, 58), (51, 63), (45, 68), (37, 70), (30, 68), (22, 70), (15, 65), (18, 58)],
    "knit":[(48, 59), (46, 65), (43, 62), (41, 69), (37, 65), (33, 70), (28, 67), (24, 71), (19, 66), (15, 66), (17, 60)],
    "pendulum":[(47, 64), (50, 75), (44, 74), (44, 80), (37, 73), (30, 71), (22, 76), (20, 72), (16, 73), (19, 60)],
    "tower":[(45, 58), (48, 62), (47, 71), (36, 73), (33, 69), (23, 72), (19, 69), (18, 61)],
    "pages":[(45, 63), (51, 78), (46, 77), (44, 82), (35, 77), (32, 79), (23, 82), (22, 77), (15, 79), (20, 63)],
    "shroud":[(45, 59), (47, 66), (52, 72), (49, 78), (43, 81), (44, 75), (38, 78), (33, 83), (31, 77), (22, 80), (24, 75), (17, 77), (20, 71), (17, 69), (20, 58)],
    "flight":[(46, 55), (50, 60), (54, 66), (47, 65), (48, 70), (41, 67), (42, 73), (31, 67), (22, 70), (17, 66), (20, 61)],
    "gala":[(45, 57), (47, 64), (54, 74), (50, 77), (48, 82), (41, 80), (37, 84), (32, 81), (26, 84), (21, 80), (15, 81), (16, 76), (12, 74), (20, 62)],
    "poncho":[(49, 59), (47, 62), (41, 62), (38, 67), (34, 65), (29, 68), (23, 65), (18, 66), (15, 62), (16, 58)],
}


def coat(pen, kind, lower, palette):
    shade, cloth, light, trim, lining, glow = palette
    hem = LONG_HEMS.get(kind)
    long = kind in ("lab", "duffle", "field", "wrap", "smock", "tunic", "parka", "forge", "kiln")
    if hem is None:
        y = 71 if long else 65
        hem = [(43, 57), (44, y-1), (38, y+1), (31, y), (23, y+1), (20, y-1), (22, 57)]
    if lower in ("pleat", "shorts") and kind not in LONG_HEMS:
        if lower == "pleat":
            pen.shape(lining, (23, 62), (39, 62), (45, 73), (40, 74), (36, 73), (32, 75), (27, 73), (23, 74), (18, 72))
            for x in [26, 32, 38]:
                pen.line(cloth, (x, 65), (x-1, 71))
        else:
            pen.shape(lining, (22, 62), (40, 62), (44, 72), (35, 74), (31, 69), (28, 74), (20, 72))
            pen.line(light, (21, 71), (27, 72))
            pen.line(light, (36, 72), (42, 70))
    pen.shape(cloth, (26, 43), (29, 41), (35, 41), (40, 43), (44, 48), *hem, (20, 49), (22, 46))
    pen.patch(light, (23, 48), (27, 45), (31, 44), (29, 49), (25, 53), (23, 59), (22, 63), (22, 54))
    pen.patch(shade, (39, 47), (42, 48), (42, 57), (44, 63), (39, 64), (36, 61), (38, 54))
    if long:
        pen.line(shade, (24, 57), (24, 65), (22, 69))
    if kind in ("hoodie", "window", "bomber", "stripes", "circuit"):
        pen.line(shade, (22, 62), (28, 64), (40, 63), width=2)
        pen.line(light, (25, 62), (31, 63), (37, 62))
    match kind:
        case "hoodie" | "window":
            pen.shape(light, (24, 44), (29, 43), (34, 43), (39, 44), (36, 49), (31, 51), (26, 48))
            pen.line(shade, (28, 47), (31, 49), (35, 47))
            pen.line(glow, (28, 48), (28, 53))
            pen.line(trim, (34, 49), (34, 54))
            if kind == "window":
                pen.box(25, 54, 13, 8, light, shade)
                pen.line(trim, (26, 56), (36, 56))
                pen.box(27, 55, 1, 1, shade)
                pen.box(29, 55, 1, 1, shade)
            else:
                pen.shape(cloth, (26, 56), (34, 56), (37, 60), (24, 60), edge=shade)
        case "lab" | "blazer" | "cardigan":
            pen.shape(glow, (26, 44), (35, 43), (34, 53), (30, 57), (26, 50), edge=shade)
            pen.shape(light, (24, 45), (27, 44), (30, 53), (24, 49), (26, 48), edge=shade)
            pen.shape(light, (36, 44), (39, 45), (36, 48), (38, 49), (31, 55), edge=shade)
            if kind == "cardigan":
                pen.line(lining, (27, 45), (30, 54), (35, 46))
                pen.box(28, 54, 6, 7, glow, shade)
                pen.box(30, 56, 2, 2, cloth)
            else:
                for y in [57, 62]:
                    pen.box(31, y, 2, 2, trim)
                pen.line(glow, (35, 59), (40, 58), width=2)
                if kind == "blazer":
                    pen.star(37, 51, trim, 2)
        case "duffle" | "parka" | "quilt":
            pen.shape(light, (23, 45), (28, 42), (36, 42), (40, 45), (36, 50), (29, 51), (24, 49))
            pen.line(shade, (32, 51), (31, 65))
            for y in [53, 58, 63]:
                if kind == "duffle":
                    pen.line(shade, (26, y+1), (34, y+1))
                    pen.box(28, y, 5, 2, trim)
                else:
                    pen.line(shade, (23, y), (29, y+2), (36, y+1), (40, y-1))
            if kind == "duffle":
                pen.box(23, 62, 4, 5, light, shade)
            if kind == "quilt":
                pen.box(35, 54, 6, 7, light, shade)
        case "smock" | "tunic" | "field":
            pen.shape(trim, (25, 44), (36, 43), (34, 48), (32, 47), (30, 50), (27, 47))
            pen.line(shade, (23, 63), (32, 65), (41, 63))
            if kind == "tunic":
                for x, y in [(26, 58), (30, 55), (34, 58), (30, 61)]:
                    pen.box(x, y, 3, 3, light)
            elif kind == "smock":
                pen.box(25, 57, 9, 7, light, shade)
                for x, y, col in [(27, 56, trim), (30, 55, GLASS), (32, 57, glow)]:
                    pen.line(col, (x, y), (x+1, y-3), width=2)
            else:
                for x in [23, 35]:
                    pen.box(x, 53, 6, 7, light, shade)
                    pen.box(x+1, 54, 4, 2, trim)
        case "bomber" | "vest" | "guard" | "stripes":
            pen.line(light, (29, 45), (30, 63), width=2)
            pen.line(shade, (31, 47), (31, 62))
            pen.shape(lining, (25, 44), (36, 43), (32, 48), (29, 49))
            if kind == "guard":
                pen.oval(33, 49, 6, 6, None, trim)
                pen.box(32, 52, 8, 7, trim, shade)
                pen.box(35, 54, 2, 3, shade)
            elif kind == "vest":
                pen.line(trim, (23, 60), (27, 56), (30, 58), (34, 53), (38, 55), width=2)
            elif kind == "stripes":
                pen.line(glow, (23, 51), (40, 55), width=3)
                pen.line(lining, (24, 45), (39, 62), width=3)
            else:
                pen.box(34, 51, 6, 3, trim, shade)
                pen.line(light, (35, 60), (40, 58))
        case "apron" | "overalls" | "kiln" | "forge":
            pen.shape(shade, (25, 44), (28, 44), (29, 51), (35, 50), (36, 44), (39, 45), (38, 52),
                    (40, 64), (42, 69), (36, 71), (26, 71), (22, 69), (25, 59), (26, 53))
            pen.patch(cloth, (26, 55), (30, 54), (33, 54), (32, 67), (26, 68), (24, 67))
            for x in [27, 36]:
                pen.box(x, 51, 2, 2, trim)
            pen.box(27, 56, 9, 6, light, shade)
            pen.line(glow, (28, 57), (33, 57))
            if kind == "kiln":
                pen.shape(trim, (29, 65), (31, 60), (32, 63), (35, 59), (36, 65), (33, 68))
                pen.line(glow, (26, 69), (37, 69))
            if kind == "forge":
                pen.line(trim, (25, 65), (29, 65), (33, 61), (37, 61), width=2)
                pen.line(light, (29, 65), (33, 67), (39, 66))
        case "wrap" | "scarf" | "sailor":
            pen.shape(trim, (23, 45), (29, 43), (36, 43), (40, 45), (36, 50), (30, 51), (24, 48))
            pen.shape(light, (33, 48), (38, 46), (42, 51), (48, 51), (45, 54), (48, 57), (41, 56), (36, 53))
            if kind == "sailor":
                for y in [54, 59]:
                    pen.line(glow, (24, y), (32, y+1), (39, y-1), width=2)
            else:
                pen.line(shade, (35, 49), (25, 61), width=2)
                pen.line(lining, (23, 62), (31, 64), (41, 61), width=2)
                pen.box(30, 62, 4, 3, trim, shade)
        case "poncho" | "petals" | "knit" | "cairn":
            pen.shape(light, (22, 46), (28, 43), (36, 43), (42, 45), (45, 51), (40, 51), (37, 55), (32, 51),
                    (29, 55), (26, 52), (20, 54))
            if kind == "petals":
                for x, y in [(23, 61), (30, 64), (38, 61)]:
                    pen.shape(light, (x-2, y+1), (x+1, y-4), (x+4, y), (x+2, y+6), (x, y+8))
                    pen.line(shade, (x+1, y), (x+1, y+4))
                pen.star(31, 49, trim)
            elif kind == "cairn":
                for x, y in [(21, 58), (29, 60), (38, 57)]:
                    pen.shape(shade, (x-2, y), (x+3, y-3), (x+7, y), (x+6, y+5), (x+1, y+7), (x-2, y+4))
                    pen.line(light, (x, y), (x+4, y-1))
                pen.box(30, 49, 3, 3, trim)
            elif kind == "knit":
                for y in [54, 60]:
                    pen.line(trim, (20, y), (24, y+3), (28, y), (32, y+3), (36, y), (40, y+3), (44, y), width=2)
            else:
                for x in [21, 28, 35, 42]:
                    pen.oval(x, 58, 4, 4, glow, None)
        case "circuit":
            for x, y in [(26, 54), (37, 56), (32, 61)]:
                pen.line(trim, (x-3, 47), (x-3, y-2), (x, y))
                pen.box(x-1, y-1, 3, 3, glow, shade)
        case "pendulum":
            pen.shape(light, (23, 45), (28, 43), (36, 43), (42, 46), (39, 51), (33, 48), (29, 52))
            pen.line(trim, (28, 49), (33, 55), (33, 66))
            pen.shape(trim, (29, 67), (33, 61), (37, 67), (32, 73))
            pen.box(32, 66, 2, 3, glow)
            for x in [22, 39]:
                pen.line(light, (x, 58), (x+2, 67), (x, 72))
        case "tower":
            for y in [49, 55, 61, 67]:
                pen.shape(shade, (20, y), (28, y-2), (32, y), (41, y-2), (43, y+2), (35, y+5), (28, y+3), (21, y+5))
                pen.line(light, (21, y), (28, y-1), (31, y+1))
                pen.box(34, y+1, 4, 2, trim)
        case "pages":
            for x, y in [(21, 51), (25, 54), (31, 56), (37, 54)]:
                pen.shape(glow, (x, y), (x+4, y-2), (x+7, y+17), (x+2, y+21), edge=shade)
                pen.line(light, (x+2, y+2), (x+4, y+11))
            pen.shape(cloth, (20, 49), (26, 44), (32, 47), (38, 44), (44, 48), (37, 53), (32, 51), (26, 54))
            pen.star(32, 50, trim)
        case "shroud":
            for x, y in [(21, 67), (28, 69), (37, 67), (42, 68)]:
                pen.patch(light, (x, y-5), (x+3, y), (x+2, y+5), (x, y+8), (x+1, y+2))
            pen.shape(shade, (20, 47), (28, 43), (39, 43), (43, 48), (38, 53), (33, 50), (28, 55), (23, 51))
            pen.star(33, 49, trim)
            pen.box(26, 58, 2, 2, trim)
        case "flight":
            pen.shape(light, (20, 47), (26, 43), (32, 47), (39, 42), (45, 45), (39, 51), (31, 56), (27, 51))
            pen.line(trim, (23, 62), (29, 59), (36, 62), (43, 55))
            for x, y in [(23, 62), (29, 59), (36, 62), (43, 55)]:
                pen.star(x, y, glow, 2)
        case "gala":
            pen.shape(glow, (22, 47), (26, 43), (31, 47), (36, 42), (42, 45), (40, 52), (35, 56), (27, 54))
            pen.shape(lining, (23, 57), (32, 54), (42, 56), (41, 60), (33, 61), (23, 60))
            pen.star(32, 57, trim, 4)
            for x, y, col in [(21, 70, light), (29, 70, glow), (38, 71, "#99d7cf"), (44, 73, trim)]:
                pen.shape(col, (x-1, y-6), (x+2, y-8), (x+5, y+5), (x+2, y+8), (x-2, y+6), edge=shade)
            for x, y in [(22, 77), (33, 79), (44, 78)]:
                pen.star(x, y, glow, 2)
