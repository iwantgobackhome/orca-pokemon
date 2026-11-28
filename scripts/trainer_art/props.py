"""Pocket-sized tools. Origin is the top left of a roughly 16 x 18 dot item."""

from .pixels import INK, MILK, GLASS

PAPER = "#f4ddb3"
METAL = "#a9b9bf"
WOOD = "#966747"


def faceplate(p, x, y, w, h, fill, rail):
    p.shape(rail, (x, y+2), (x+2, y), (x+w-2, y), (x+w, y+2), (x+w, y+h-1),
            (x+w-2, y+h+1), (x+1, y+h+1), (x, y+h-1))
    p.box(x+2, y+2, w-3, h-3, fill)


def prop(pen, kind, colors):
    shade, cloth, light, trim, lining, glow = colors
    match kind:
        case "laptop":
            pen.shape(lining, (-3, 1), (10, -1), (13, 1), (13, 12), (-1, 14))
            pen.shape(shade, (-1, 2), (10, 1), (11, 9), (0, 11), edge=None)
            pen.line(trim, (1, 4), (3, 5), (1, 7))
            pen.line(GLASS, (5, 7), (8, 7))
            pen.shape(METAL, (-1, 12), (12, 10), (17, 13), (13, 16), (1, 18), (-5, 15))
            pen.line(shade, (0, 14), (11, 12), (13, 13))
        case "check":
            faceplate(pen, -2, -2, 13, 19, PAPER, lining)
            pen.box(1, -3, 7, 4, METAL, INK)
            for y in [5, 10]:
                pen.line(cloth, (0, y), (2, y+2), (5, y-2))
                pen.line(WOOD, (6, y), (9, y))
            pen.line(INK, (11, 12), (16, 18), width=4)
            pen.oval(4, 4, 11, 11, trim)
            pen.oval(6, 6, 7, 7, GLASS, shade)
            pen.line(glow, (7, 9), (9, 7))
        case "coffee":
            pen.shape(PAPER, (0, 5), (13, 5), (11, 18), (3, 18))
            pen.shape(cloth, (1, 9), (12, 9), (11, 14), (2, 14))
            pen.oval(5, 10, 4, 3, glow, None)
            pen.shape(lining, (-2, 5), (0, 2), (2, 1), (11, 1), (14, 3), (15, 6), (0, 7))
            pen.line(light, (1, 4), (12, 4))
            pen.line(glow, (4, -2), (3, -4), (5, -6))
        case "tape" | "vault":
            faceplate(pen, -2, 2, 18, 14, cloth if kind == "tape" else lining, shade)
            if kind == "tape":
                pen.box(0, 4, 14, 7, PAPER, shade)
                for x in [2, 9]:
                    pen.oval(x, 6, 4, 4, lining)
                    pen.box(x+1, 7, 1, 1, glow)
                pen.line(trim, (2, 14), (12, 14))
            else:
                pen.box(0, 4, 14, 9, light, shade)
                pen.oval(5, 5, 6, 6, lining)
                pen.line(trim, (8, 6), (8, 9), (10, 9))
                pen.box(2, 1, 9, 2, INK)
        case "tablet":
            pen.shape(lining, (-2, 6), (10, -3), (16, 5), (4, 17), (1, 17), (-4, 9))
            pen.shape(GLASS, (0, 7), (10, 0), (13, 5), (4, 13), edge=shade)
            for x, y, palette in [(4, 7, trim), (7, 5, glow), (8, 8, cloth)]:
                pen.box(x, y, 3, 2, palette)
            pen.line(INK, (6, 11), (16, -1), width=2)
            pen.line(PAPER, (7, 10), (15, 0))
        case "radio":
            pen.line(INK, (8, 1), (10, -7), width=2)
            faceplate(pen, 0, 0, 11, 16, lining, shade)
            pen.box(2, 3, 7, 4, GLASS)
            for y in [9, 11, 13]:
                pen.line(light, (3, y), (7, y))
            pen.box(7, -2, 3, 3, trim)
        case "chart":
            pen.shape(PAPER, (-3, 0), (4, 1), (9, -1), (15, 0), (14, 14), (9, 13), (5, 16), (-3, 14))
            pen.line(WOOD, (4, 2), (5, 14))
            pen.line(cloth, (-1, 11), (2, 8), (5, 10), (9, 5), (11, 6), (13, 3), width=2)
            pen.box(0, 3, 3, 1, shade)
        case "key":
            pen.shape(METAL, (4, 5), (9, 7), (1, 19), (-3, 19), (-3, 16), (0, 14), (-1, 12))
            pen.shape(trim, (3, 3), (6, -1), (13, -2), (16, 2), (15, 7), (10, 11), (5, 10), (2, 7))
            pen.oval(8, 1, 5, 5, lining, shade)
            pen.box(8, 7, 3, 1, glow)
        case "cursor":
            pen.shape(glow, (-1, -2), (12, 6), (8, 8), (13, 15), (9, 17), (4, 10), (0, 14))
            pen.line(light, (1, 1), (9, 6))
            pen.line(shade, (3, 11), (4, 8), (7, 8))
        case "keys" | "mixer" | "pad":
            pen.shape(lining, (-4, 5), (0, 2), (13, 2), (17, 6), (17, 12), (14, 15), (0, 16), (-4, 13))
            pen.shape(light, (-2, 5), (13, 4), (15, 6), (14, 12), (-1, 13), edge=shade)
            if kind == "keys":
                for y in [6, 9]:
                    for x in range(0, 13, 3):
                        pen.box(x, y, 2, 2, glow if x<9 else trim, shade if x == 12 else None)
                pen.line(trim, (3, 12), (9, 12))
            elif kind == "mixer":
                for x, y in [(1, 8), (5, 10), (9, 7)]:
                    pen.line(shade, (x, 6), (x, 11))
                    pen.box(x-1, y, 3, 2, trim)
                pen.oval(12, 7, 3, 3, cloth)
            else:
                pen.line(lining, (2, 6), (2, 10), width=2)
                pen.line(lining, (0, 8), (4, 8), width=2)
                pen.oval(10, 8, 3, 3, trim)
                pen.oval(12, 5, 3, 3, cloth)
        case "jar":
            pen.shape(GLASS, (1, 4), (11, 4), (14, 7), (14, 17), (11, 20), (1, 20), (-1, 17), (-1, 8))
            pen.box(0, 1, 13, 5, WOOD, INK)
            pen.line(glow, (2, 2), (10, 2))
            pen.oval(3, 10, 7, 7, cloth)
            pen.line(shade, (6, 10), (6, 15))
            pen.line(shade, (5, 10), (3, 8))
            pen.line(shade, (7, 10), (9, 8))
            pen.line(glow, (1, 10), (1, 15))
        case "book" | "atlas":
            pen.shape(cloth, (-5, 1), (2, 0), (6, 3), (12, 0), (16, 1), (16, 16), (11, 15), (6, 18),
                    (1, 15), (-5, 16))
            pen.shape(PAPER, (-4, -1), (2, -1), (6, 2), (11, -1), (15, -2), (15, 12), (10, 13),
                    (6, 16), (1, 13), (-4, 13))
            pen.line(WOOD, (6, 3), (6, 14))
            for y in [4, 7, 10]:
                pen.line(WOOD, (-2, y), (1, y), (3, y+1))
            if kind == "atlas":
                pen.star(11, 6, cloth, 3)
                pen.line(trim, (8, 13), (8, 18), (10, 16), width=2)
            else:
                pen.line(cloth, (11, 0), (10, 5), width=2)
        case "roll":
            pen.shape(GLASS, (-2, 4), (9, -3), (14, -1), (16, 4), (3, 17), (-3, 15))
            pen.line(shade, (0, 12), (0, 7), (5, 7), (5, 4), (9, 4))
            pen.oval(-3, 11, 8, 7, PAPER, shade)
            pen.oval(-1, 13, 4, 3, cloth, shade)
            pen.line(glow, (10, -1), (13, 1), (14, 3))
        case "disks":
            for y in [11, 5, -1]:
                pen.shape(cloth, (0, y+1), (13, y+1), (14, y+5), (11, y+7), (3, y+7), (0, y+5))
                pen.oval(0, y-1, 15, 6, light)
                pen.box(10, y+4, 2, 1, trim)
        case "signals":
            faceplate(pen, 0, -3, 13, 20, glow, shade)
            pen.shape(cloth, (2, 4), (5, 0), (8, 4))
            pen.oval(7, 5, 5, 5, lining)
            pen.box(2, 8, 4, 4, trim, shade)
            for x, y in [(4, 14), (6, 13), (9, 14), (10, 12)]:
                pen.box(x, y, 1, 1, lining)
        case "wrench":
            pen.shape(METAL, (-3, 16), (5, 6), (5, 1), (8, -4), (12, -5), (10, 0), (13, 2),
                    (17, -2), (17, 3), (14, 7), (10, 8), (2, 20), (-1, 20))
            pen.line(glow, (0, 17), (7, 8))
            pen.box(-1, 17, 2, 2, lining)
        case "fan" | "clock" | "compass":
            pen.oval(-2, 1, 19, 19, lining)
            pen.oval(0, 3, 15, 15, light, shade)
            cx, cy = 7, 10
            if kind == "fan":
                for x, y in [(2, 7), (10, 5), (11, 13), (4, 14)]:
                    pen.oval(x-2, y-2, 6, 5, cloth, shade)
                pen.oval(5, 8, 5, 5, trim)
            elif kind == "clock":
                pen.box(4, -2, 6, 4, trim, INK)
                for x, y in [(2, 10), (7, 5), (12, 10), (7, 15)]:
                    pen.box(x, y, 1, 1, shade)
                pen.line(lining, (cx, 5), (cx, cy), (11, 12), width=2)
            else:
                pen.shape(trim, (12, 4), (9, 12), (2, 16), (5, 8))
                pen.patch(cloth, (5, 8), (8, 10), (2, 15))
            pen.box(6, 9, 2, 2, glow)
        case "letter":
            pen.shape(trim, (-3, 4), (13, 1), (16, 4), (16, 15), (0, 18), (-3, 15))
            pen.shape(PAPER, (-2, 4), (13, 2), (14, 5), (6, 11))
            pen.box(9, 4, 3, 3, cloth)
            pen.line(shade, (0, 15), (3, 11))
        case "fork":
            pen.line(INK, (0, 20), (9, 4), width=4)
            pen.line(WOOD, (0, 18), (8, 5), width=2)
            pen.shape(METAL, (5, 3), (6, -5), (8, -6), (8, 1), (10, 0), (12, -7), (14, -7),
                    (13, 0), (15, -1), (17, -6), (18, -5), (16, 2), (11, 6), (7, 6))
            pen.line(glow, (7, 3), (9, 4))
        case "stamp":
            pen.shape(trim, (-2, 11), (9, 8), (15, 11), (15, 16), (2, 19), (-3, 16))
            pen.shape(WOOD, (-1, 11), (2, 7), (3, 7), (2, 2), (4, -2), (9, -2), (12, 2), (8, 7),
                    (9, 8), (13, 9), (10, 12), (2, 14))
            pen.star(6, 1, glow, 2)
        case "print":
            faceplate(pen, -2, 2, 15, 12, lining, shade)
            pen.line(trim, (0, 5), (10, 5))
            pen.shape(PAPER, (0, 9), (10, 9), (10, 13), (12, 16), (11, 22), (8, 20), (5, 22), (4, 20),
                    (1, 21), (2, 16), (0, 14))
            for y in [11, 14, 17]:
                pen.line(shade, (3, y), (8, y))
        case "watering":
            pen.oval(8, 2, 11, 12, None, shade)
            pen.oval(9, 3, 9, 10, None, light)
            pen.shape(light, (-1, 6), (8, 4), (12, 8), (12, 17), (3, 19), (-2, 16), (-3, 11),
                    (-8, 6), (-8, 3), (-5, 3), (0, 8))
            pen.line(glow, (-1, 8), (2, 7), (7, 6))
            pen.star(6, 12, cloth)
            pen.oval(-11, 1, 7, 4, trim, shade)
        case "plug":
            pen.line(lining, (3, 10), (-1, 15), (0, 20), (7, 21), (10, 18), width=2)
            pen.shape(cloth, (0, 7), (8, -1), (15, 5), (8, 14), (5, 14))
            pen.line(METAL, (9, 0), (12, -4), width=3)
            pen.line(METAL, (13, 3), (16, -1), width=3)
            pen.star(7, 7, glow, 2)
        case "rock":
            pen.shape(shade, (-3, 9), (1, 2), (7, -2), (13, 1), (16, 8), (14, 15), (6, 18), (1, 16))
            pen.shape(trim, (0, 8), (4, 3), (8, 2), (13, 5), (13, 11), (8, 15), (3, 14))
            pen.shape(light, (3, 9), (5, 5), (7, 7), (9, 4), (11, 8), (9, 12), (6, 13), (4, 11))
            pen.box(5, 7, 1, 3, glow)
            pen.box(9, 6, 1, 3, glow)
        case "buoy":
            pen.oval(-1, 0, 17, 19, trim)
            pen.oval(3, 4, 9, 11, lining)
            for x, y in [(0, 6), (10, 2), (4, 14), (11, 12)]:
                pen.line(glow, (x, y), (x+2, y+2), width=2)
        case "bread":
            pen.shape(WOOD, (-4, 11), (1, 7), (14, 5), (17, 8), (14, 13), (2, 16), (-5, 19), (-7, 16))
            pen.shape(trim, (-1, 6), (1, 1), (6, -2), (11, -1), (13, 2), (13, 7), (9, 10), (1, 12), (-2, 10))
            for x, y in [(2, 3), (5, 1), (8, 0)]:
                pen.line(glow, (x, y), (x+2, y+3), width=2)
        case "yarn":
            pen.oval(-2, 0, 18, 18, trim)
            for x in [0, 4, 8]:
                pen.line(shade, (x, 5), (x+2, 8), (x+6, 10))
            pen.line(glow, (4, 2), (8, 4), (12, 8))
            pen.line(shade, (1, 13), (5, 10), (10, 9), (14, 5))
            pen.line(trim, (10, 16), (13, 19), (12, 22), (7, 22), (5, 20))
        case "hammer":
            pen.line(INK, (0, 19), (10, 1), width=5)
            pen.line(WOOD, (0, 18), (9, 2), width=3)
            pen.shape(METAL, (0, -2), (4, -6), (13, -2), (17, 2), (15, 7), (12, 8), (8, 4), (6, 3), (3, 4))
            pen.line(glow, (4, -4), (10, -1), (12, 1))
            pen.line(shade, (13, 2), (16, 3))
        case "stack":
            for x, y, w in [(-3, 11, 18), (-1, 5, 15), (2, -1, 11)]:
                pen.shape(cloth, (x, y+2), (x+w-4, y-1), (x+w, y+1), (x+w, y+6),
                        (x+3, y+9), (x, y+7))
                pen.patch(light, (x+1, y+2), (x+w-4, y), (x+w-1, y+1), (x+4, y+4))
                pen.line(trim, (x+5, y+6), (x+8, y+5))
        case "lamp":
            pen.oval(2, -4, 10, 11, None, trim)
            pen.shape(lining, (1, 4), (7, 1), (14, 4), (15, 6), (12, 8), (13, 16), (14, 18), (8, 22),
                    (1, 20), (-1, 17), (1, 15), (0, 8), (-2, 6))
            pen.shape(GLASS, (2, 7), (11, 7), (10, 16), (7, 18), (3, 16))
            pen.shape(glow, (4, 13), (6, 10), (7, 8), (8, 12), (10, 14), (8, 16), (5, 15), edge=None)
            pen.line(trim, (0, 6), (12, 5))
        case "sweets":
            pen.line(INK, (2, 19), (10, -5), width=4)
            pen.line(glow, (2, 18), (10, -4), width=2)
            for x, y, r, palette in [(6, 0, 5, "#88cfc8"), (12, -2, 5, light), (9, -8, 6, trim)]:
                pen.star(x, y, INK, r+1)
                pen.star(x, y, palette, r)
            pen.shape(cloth, (1, 7), (5, 7), (9, 5), (12, 6), (10, 10), (6, 11), (1, 11))
            pen.box(6, 8, 2, 2, trim)
