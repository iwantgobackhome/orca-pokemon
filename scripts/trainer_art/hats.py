"""Headwear drawn on the same 24-dot head grid as the hairstyles."""

from .pixels import INK, MILK, GLASS


def glasses(p, frame, square=False):
    for x, w in [(1, 8), (11, 9)]:
        if square:
            p.box(x, 13, w, 7, None, frame)
        else:
            p.oval(x, 12, w, 9, None, frame)
        p.box(x+1, 14, 2, 1, MILK)
    p.line(frame, (8, 15), (11, 15))
    p.line(frame, (19, 14), (23, 12))


def hat(pen, kind, colors):
    shade, cloth, light, trim, lining, glow = colors
    match kind:
        case "hood":
            pen.shape(cloth, (-5, 15), (-5, 6), (-1, 0), (12, -6), (21, -5), (25, 0), (28, 9), (28, 21),
                    (24, 26), (20, 23), (23, 17), (22, 8), (16, 3), (7, 3), (1, 7), (-1, 17))
            pen.line(light, (-3, 10), (-2, 5), (3, 1), (11, -2), width=2)
            pen.patch(shade, (22, -1), (25, 4), (26, 11), (26, 19), (23, 22), (24, 10))
            pen.box(15, -4, 3, 2, trim)
        case "lens":
            pen.line(shade, (-1, 8), (8, 5), (22, 7), width=3)
            pen.oval(13, -1, 11, 11, lining)
            pen.oval(15, 1, 7, 7, GLASS, shade)
            pen.line(glow, (16, 4), (18, 2))
        case "pin" | "clips":
            for x, y, palette in [(17, 6, trim), (19, 9, light)]:
                pen.line(INK, (x, y+1), (x+4, y-2), width=3)
                pen.line(palette, (x, y), (x+4, y-3), width=2)
        case "flatcap":
            pen.shape(cloth, (-6, 8), (-4, 3), (1, -1), (11, -3), (22, 0), (25, 4), (24, 8),
                    (14, 9), (6, 7), (-4, 11), (-7, 10))
            pen.line(light, (-3, 5), (3, 1), (12, -1), (16, 0))
            pen.line(shade, (-4, 8), (6, 5), (17, 7), (23, 6))
        case "beret":
            pen.shape(cloth, (-5, 7), (-6, 3), (-2, -2), (5, -4), (15, -6), (22, -5), (26, -2),
                    (27, 3), (23, 6), (14, 7), (4, 7), (-2, 9))
            pen.patch(light, (-3, 2), (1, -1), (14, -4), (19, -3), (10, -1), (3, 0))
            pen.line(shade, (-2, 7), (10, 4), (21, 5), width=2)
            pen.line(INK, (14, -5), (15, -8), (17, -9), width=2)
        case "headset" | "phones" | "earmuffs":
            pen.line(INK, (-2, 14), (-2, 5), (3, 0), (10, -3), (18, -2), (23, 2), (26, 9), (26, 15), width=4)
            pen.line(light, (-2, 10), (-1, 5), (3, 1), (10, -2), (18, -1), (23, 3), (25, 10))
            for x, w in [(-4, 5), (21, 8)]:
                pen.oval(x, 10, w, 12, trim if kind == "earmuffs" else lining)
                pen.oval(x+1, 12, w-2, 8, light if kind == "earmuffs" else cloth, shade)
            if kind == "headset":
                pen.line(INK, (25, 19), (22, 23), (15, 23))
                pen.box(13, 22, 4, 3, lining, INK)
            elif kind == "phones":
                pen.box(24, 12, 2, 6, trim)
                pen.line(trim, (23, 17), (25, 17))
        case "glasses" | "spectacles":
            glasses(pen, shade if kind == "glasses" else INK, kind == "glasses")
        case "visor":
            pen.shape(lining, (-4, 9), (-2, 5), (9, 3), (22, 5), (24, 8), (19, 9), (10, 7), (4, 9), (-4, 11))
            pen.line(trim, (-3, 8), (6, 5), (13, 5))
        case "keycap":
            pen.shape(cloth, (-2, 7), (0, -3), (4, -6), (18, -6), (23, -3), (25, 7), (20, 9), (4, 9))
            pen.shape(light, (2, 3), (4, -4), (17, -4), (20, 2), (19, 5), (4, 5), edge=shade)
            pen.line(shade, (8, -2), (8, 1), (13, 1))
            pen.line(trim, (21, 6), (23, 6))
        case "explorer" | "straw":
            pen.shape(light, (-6, 6), (-1, 4), (1, -2), (5, -5), (15, -5), (20, -2), (22, 3), (28, 5),
                    (30, 8), (24, 10), (15, 8), (6, 9), (-5, 10), (-8, 9))
            pen.patch(cloth, (3, -2), (7, -4), (15, -4), (18, -2), (19, 2), (4, 2))
            pen.line(shade, (0, 4), (8, 2), (18, 3), (22, 5), width=2)
            pen.line(trim, (-5, 8), (5, 6), (12, 6))
            if kind == "straw":
                pen.shape("#77a868", (17, 1), (20, -5), (25, -6), (23, -2))
        case "quill" | "feather":
            pen.shape(glow, (19, 9), (21, 2), (26, -5), (32, -8), (31, -3), (29, 1), (30, 2), (25, 6))
            pen.line(cloth, (19, 10), (24, 3), (29, -4))
            if kind == "feather":
                pen.shape(cloth, (-2, 8), (0, 1), (10, -4), (18, -3), (21, 1), (19, 6), (8, 3))
                pen.line(trim, (0, 6), (10, 1), (17, 2), width=2)
        case "cloudband":
            for x, y, s in [(-3, 3, 7), (1, 0, 9), (6, -1, 9), (13, 0, 8), (18, 2, 7)]:
                pen.oval(x, y, s, 7, light)
            pen.line(glow, (0, 5), (2, 3), (4, 3))
        case "dice":
            pen.shape(trim, (15, 1), (21, -3), (27, 0), (26, 7), (20, 10), (14, 6))
            pen.line(shade, (16, 2), (21, 5), (26, 1))
            pen.line(shade, (21, 5), (20, 8))
            for x, y in [(19, 1), (23, 1), (17, 5), (23, 5)]:
                pen.box(x, y, 1, 1, lining)
        case "beanie" | "nightcap":
            tip = [(13, -5), (20, -4)] if kind == "beanie" else [(10, -5), (18, -7), (25, -4), (29, 3), (24, 0), (19, 0)]
            pen.shape(cloth, (-2, 8), (-1, 3), (3, -2), *tip, (23, 1), (24, 6), (22, 8), (10, 6), (0, 10))
            pen.line(light, (0, 6), (4, 1), (7, -1))
            pen.line(trim, (-1, 8), (9, 5), (21, 6), width=2)
            if kind == "nightcap":
                pen.star(29, 4, glow, 3)
        case "earpiece":
            pen.oval(20, 11, 8, 12, light, shade)
            pen.line(shade, (24, 14), (22, 16), (24, 18))
            pen.box(25, 12, 2, 2, trim)
        case "goggles" | "loupe":
            pen.line(lining, (-1, 7), (8, 3), (23, 4), width=3)
            for x in ([1, 12] if kind == "goggles" else [14]):
                pen.oval(x, 0, 11, 9, trim)
                pen.oval(x+2, 2, 7, 5, GLASS, shade)
                pen.line(glow, (x+3, 4), (x+5, 2))
            if kind == "loupe":
                pen.line(shade, (22, 7), (24, 11), (23, 14), width=2)
                pen.oval(15, 12, 9, 9, None, trim)
        case "helmet":
            pen.shape(cloth, (-4, 9), (-2, 2), (4, -3), (13, -5), (20, -3), (24, 2), (25, 8), (15, 7), (7, 8))
            pen.line(light, (1, 4), (6, 0), (12, -2), width=2)
            pen.shape(glow, (17, 4), (21, 1), (29, -1), (26, 3), (28, 3), (22, 7), (18, 7))
            pen.line(shade, (23, 10), (22, 21), (17, 24))
        case "ushanka":
            pen.shape(cloth, (-4, 16), (-4, 2), (0, -3), (16, -5), (23, -2), (25, 3), (26, 17),
                    (22, 21), (19, 17), (19, 6), (4, 5), (1, 15))
            pen.shape(light, (-3, 7), (-2, 1), (4, -2), (17, -2), (19, 3), (17, 6), (8, 5))
            pen.line(glow, (1, 2), (4, 0), (8, 0))
        case "lotus":
            pen.shape(cloth, (-9, 7), (-5, 2), (1, 1), (7, -5), (12, -6), (17, -3), (22, -3), (29, 1),
                    (32, 6), (25, 9), (17, 7), (12, 8), (7, 6), (-4, 10))
            for end in [(-5, 6), (4, 4), (18, 4), (27, 5)]:
                pen.line(light, (11, -3), end)
            pen.line(shade, (11, -5), (11, -9), (15, -12), width=2)
            pen.oval(14, -13, 6, 4, light)
            pen.oval(0, 5, 3, 4, GLASS, None)
        case "antenna":
            pen.line(shade, (22, 11), (24, 1), (20, -6), (20, -10), width=3)
            pen.star(20, -11, trim, 4)
            pen.line(shade, (1, 6), (0, 0), (-4, -3))
            pen.star(-4, -4, glow, 3)
            pen.oval(19, 7, 8, 10, trim)
            pen.line(cloth, (20, 12), (24, 9))
        case "geode":
            pen.shape(cloth, (-4, 7), (-2, 0), (4, -5), (11, -3), (16, -8), (23, -4), (26, 3), (23, 7), (9, 6))
            pen.shape(trim, (6, 3), (10, -4), (13, -2), (13, 3), (10, 5), edge=shade)
            pen.shape(light, (15, 2), (17, -6), (21, -3), (21, 2), (18, 4), edge=shade)
            pen.line(glow, (17, 1), (18, -3))
        case "boat":
            pen.shape(light, (-8, 4), (1, 3), (10, -7), (19, 0), (29, -3), (24, 6), (11, 8), (-4, 9))
            pen.patch(glow, (2, 3), (10, -5), (10, 3))
            pen.line(shade, (-5, 6), (10, 4), (25, 0))
            pen.line(trim, (12, 6), (23, 3))
        case "flame":
            pen.shape(light, (-3, 7), (-4, 1), (-1, -5), (3, -1), (5, -7), (12, -13), (12, -7), (17, -4),
                    (21, -8), (25, -3), (25, 2), (21, 7), (12, 8))
            pen.patch(trim, (1, 2), (3, 1), (5, 3), (8, -3), (11, -7), (12, -3), (15, 0), (18, -1), (18, 3), (13, 5), (4, 5))
            pen.shape(glow, (-2, 5), (5, 3), (17, 4), (22, 3), (22, 7), (14, 9), (4, 7), (-1, 9))
        case "needles":
            for x, y, z in [(8, 3, 24), (17, 3, 4)]:
                pen.line(shade, (x, y), (z, -9), width=2)
                pen.oval(z-2, -12, 5, 5, trim)
            pen.oval(12, -4, 11, 9, cloth)
            pen.line(light, (14, 1), (17, -2), (20, -2))
        case "crystal":
            pen.shape(shade, (-2, 8), (0, -1), (4, 2), (7, -7), (11, 0), (17, -11), (20, -2),
                    (25, -5), (22, 7), (15, 7), (7, 5))
            for x, y, w in [(3, 0, 3), (8, -5, 3), (17, -8, 4), (22, -3, 2)]:
                pen.shape(light, (x-w//2, 4), (x, y), (x+w, 3), (x+1, 5), edge=None)
                pen.box(x, y+2, 1, 3, glow)
        case "turret":
            pen.shape(shade, (-3, 8), (-3, 1), (1, 1), (1, -5), (7, -5), (7, -2), (12, -2), (12, -8),
                    (18, -8), (18, -4), (23, -4), (23, 5), (19, 8), (7, 6))
            pen.line(light, (0, 3), (9, 1), (20, 1), width=2)
            pen.line(trim, (2, -3), (6, -3))
            pen.box(14, -6, 3, 2, trim)
        case "pagehalo":
            for x, y in [(-5, 4), (-2, -5), (6, -9), (16, -10), (23, -5), (26, 3)]:
                pen.shape(glow, (x, y), (x+4, y-2), (x+6, y+3), (x+2, y+5))
                pen.line(cloth, (x+2, y+1), (x+4, y))
            pen.star(11, -10, trim)
        case "veil":
            pen.shape(cloth, (-5, 10), (-4, 3), (0, -3), (9, -7), (18, -7), (26, -2), (28, 7),
                    (26, 15), (29, 23), (28, 31), (23, 26), (21, 29), (21, 20), (24, 9),
                    (18, 3), (11, 1), (4, 4), (0, 9), (-2, 18))
            pen.line(light, (-3, 7), (1, 1), (9, -4), (16, -5))
            pen.star(21, 1, trim)
        case "candycrown":
            pen.shape(trim, (-2, 6), (-3, -4), (3, 0), (7, -9), (12, -3), (18, -10), (20, -3),
                    (25, -6), (22, 5), (10, 6))
            pen.line(glow, (0, 3), (9, 2), (20, 2), width=2)
            pen.star(7, -8, "#a4e5e1", 3)
            pen.star(18, -10, "#fbb3ca", 4)
            pen.oval(8, 0, 5, 5, "#a78bc5", shade)
