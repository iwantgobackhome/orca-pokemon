"""Integer-grid drawing tools and original face/hair model sheets."""

from PIL import ImageDraw

INK = "#292638"
MILK = "#fff2cf"
GLASS = "#84d9d1"


class Pen:
    def __init__(self, image, x=0, y=0):
        self.image = image
        self.draw = ImageDraw.Draw(image)
        self.x, self.y = x, y

    def at(self, x, y):
        return Pen(self.image, self.x + x, self.y + y)

    def xy(self, pts):
        return [(self.x + x, self.y + y) for x, y in pts]

    def shape(self, fill, *pts, edge=INK):
        self.draw.polygon(self.xy(pts), fill, edge)

    def patch(self, fill, *pts):
        self.shape(fill, *pts, edge=None)

    def line(self, fill, *pts, width=1):
        self.draw.line(self.xy(pts), fill, width)

    def box(self, x, y, w, h, fill, edge=None):
        self.draw.rectangle(self.xy(((x, y), (x+w-1, y+h-1))), fill, edge)

    def oval(self, x, y, w, h, fill, edge=INK):
        self.draw.ellipse(self.xy(((x, y), (x+w-1, y+h-1))), fill, edge)

    def star(self, x, y, color, radius=3):
        self.patch(color, (x, y-radius), (x+1, y-1), (x+radius, y), (x+1, y+1),
                   (x, y+radius), (x-1, y+1), (x-radius, y), (x-1, y-1))
        self.box(x, y, 1, 1, MILK)


# Deep contour, half-tone, light, cheek. Hair uses a separate three-step ramp.
SKIN = [
    ("a25c52", "e3a079", "ffd3a2", "e49178"),
    ("774548", "b87355", "e4a878", "cd7865"),
    ("563840", "88564c", "ba8064", "ab695d"),
    ("96575d", "d68f7c", "f2c2ab", "df8b83"),
    ("654044", "a2694e", "d19d71", "bb735c"),
]
HAIR = [
    ("403047", "664355", "9a6768"), ("573b41", "925a48", "cb8964"),
    ("323c4b", "49576b", "7a8191"), ("694b54", "ba7c67", "e6b78a"),
    ("484654", "817988", "bdb0aa"), ("3d3748", "654a45", "946a52"),
    ("38494c", "536766", "8e9890"), ("553e5b", "865778", "b77e98"),
]
STYLES = {
    "crop": ("crop", "wave", "coil"), "bob": ("bob", "braid", "flip"),
    "braid": ("braid", "pony", "bob"), "coil": ("coil", "puffs", "crop"),
    "puffs": ("puffs", "bun", "pony"), "bun": ("bun", "flip", "puffs"),
    "wave": ("wave", "crop", "bun"),
}


def colors(codes):
    return tuple("#"+c for c in codes)


def hair_back(p, style, hair):
    deep, mid, lit = hair
    if style in ("bob", "flip", "wave"):
        p.shape(deep, (0, 8), (4, 3), (17, 1), (24, 5), (27, 12), (27, 21), (30, 26),
                (24, 26), (25, 30), (17, 27), (7, 27), (-2, 25), (0, 18))
        p.line(mid, (24, 14), (25, 21), (27, 24))
    if style in ("braid", "pony"):
        p.oval(18, 1, 13, 14, mid)
        if style == "braid":
            for x, y, w in [(23, 11, 9), (25, 17, 9), (25, 23, 8), (24, 29, 7), (23, 35, 6)]:
                p.oval(x, y, w, 9, mid)
                p.line(lit, (x+2, y+3), (x+3, y+2), (x+4, y+2))
            p.box(24, 40, 4, 2, "#f4bb84")
        else:
            p.shape(mid, (25, 8), (30, 9), (33, 14), (31, 21), (34, 24), (29, 25),
                    (24, 23), (23, 17), (20, 14))
            p.line(lit, (26, 11), (29, 13), (30, 16))
    if style in ("bun", "puffs"):
        for x, y, size in ([(14, -5, 16)] if style == "bun" else [(-6, 1, 13), (18, -2, 15)]):
            p.oval(x, y, size, size, deep)
            p.oval(x+2, y+1, size-4, size-5, mid, None)
            p.line(lit, (x+3, y+5), (x+5, y+3), (x+8, y+3))


def head(p, style, skin, hair, pose, expression):
    """Face looks towards the player's side. Bangs overlap the brows, hats sit above."""
    shade, base, lit, blush = skin
    deep, mid, shine = hair
    p.shape(base, (1, 9), (6, 4), (17, 3), (23, 7), (24, 14), (23, 21), (19, 25),
            (14, 28), (8, 27), (4, 25), (1, 21), (1, 18), (-1, 17), (0, 14))
    p.patch(lit, (2, 10), (8, 6), (17, 6), (20, 9), (18, 15), (18, 20), (14, 24),
            (8, 25), (4, 23), (2, 20), (2, 17), (0, 16), (2, 15))
    p.oval(20, 14, 6, 8, base)
    p.line(shade, (23, 16), (21, 17), (22, 18))
    p.box(17, 20, 3, 1, blush)
    p.box(2, 19, 2, 1, blush)
    if pose == "lose" and expression != "surprised":
        for x in [3, 12]:
            eye_y = 18 if expression == "bow" else 16
            p.line(deep, (x, 17), (x+2, eye_y), (x+4, 17))
        if expression == "smile":
            p.shape(shade, (7, 22), (13, 22), (11, 25), (9, 25), edge=None)
            p.line(MILK, (8, 22), (12, 22))
        else:
            p.line(shade, (8, 23), (10, 23), (11, 22))
    else:
        for x, w in [(3, 3), (12, 4)]:
            p.box(x, 14, w, 1, deep)
            p.box(x, 15, w, 4, MILK)
            p.box(x, 15, 2, 4, INK)
            p.box(x, 18, 2, 1, mid)
            p.box(x+1, 15, 1, 1, "#fff7df")
            p.line(deep, (x, 12), (x+w-2, 11 if pose == "idle" else 13))
        p.line(shade, (8, 20), (7, 20))
        if pose == "lose":
            p.oval(8, 22, 4, 4, shade, None)
        else:
            p.line(shade, (8, 23), (11, 23), (12, 22))
    if style == "coil":
        for x, y, size in [(-2, 4, 9), (1, 0, 10), (7, -1, 11), (14, -1, 10), (19, 3, 9), (19, 8, 8)]:
            p.oval(x, y, size, size, mid)
            p.line(shine, (x+2, y+3), (x+3, y+2), (x+5, y+2))
    else:
        bangs = {
            "crop": [(18, 18), (16, 10), (13, 9), (10, 13), (9, 9), (6, 11), (2, 10), (0, 13)],
            "wave": [(20, 19), (17, 12), (16, 8), (12, 12), (8, 13), (9, 9), (4, 11), (0, 10), (-2, 12)],
            "bob": [(20, 24), (17, 20), (17, 12), (14, 9), (13, 12), (6, 12), (6, 10), (1, 12), (0, 19), (-2, 18)],
            "flip": [(22, 20), (19, 18), (19, 12), (15, 9), (10, 13), (5, 14), (7, 10), (1, 11), (-2, 9)],
            "braid": [(20, 19), (17, 15), (17, 10), (14, 8), (10, 11), (3, 12), (-1, 10)],
            "pony": [(20, 18), (16, 12), (16, 8), (13, 11), (8, 12), (9, 9), (1, 12), (-1, 9)],
            "puffs": [(20, 18), (17, 14), (17, 10), (14, 9), (11, 11), (8, 9), (4, 12), (0, 11)],
            "bun": [(20, 18), (17, 12), (17, 9), (14, 8), (10, 10), (4, 11), (0, 9)],
        }[style]
        p.shape(mid, (-2, 8), (-1, 4), (3, 1), (9, -1), (17, -1), (21, 1), (24, 5), (25, 10),
                (23, 15), *bangs)
        p.patch(deep, (17, 2), (21, 4), (23, 7), (23, 12), (20, 15), (18, 11), (19, 7))
        p.patch(shine, (1, 6), (4, 3), (9, 2), (13, 2), (8, 4), (7, 5), (4, 5), (2, 7))
        p.line(shine, (12, 4), (15, 3), (17, 3))
        if style in ("bob", "flip"):
            p.line(shine, (20, 8), (21, 11), (20, 15))


def league_features(pen, character, hair, skin, palette):
    """Individual face details remain in place as the head moves between cels."""
    shade, cloth, light, trim, lining, glow = palette
    match character:
        case "gym-spout":
            for x, y in [(2, 20), (4, 19), (14, 20), (17, 19)]:
                pen.box(x, y, 1, 1, skin[0])
            pen.oval(22, 20, 4, 5, light, shade)
        case "gym-port":
            pen.line(trim, (16, 19), (14, 21), (17, 21), (15, 23))
        case "gym-cache":
            # Four facets of a short salt-and-pepper beard.
            pen.shape(hair[0], (1, 21), (4, 23), (7, 24), (10, 23), (15, 24), (19, 21), (22, 20),
                    (21, 25), (17, 28), (12, 30), (7, 29), (3, 26))
            pen.line("#abb4ab", (4, 24), (7, 26), (10, 26))
            pen.line("#858f8a", (15, 26), (19, 23))
            pen.line(skin[1], (8, 24), (11, 24))
        case "gym-stream":
            pen.line(light, (14, 20), (16, 19), (18, 19))
            pen.line(cloth, (15, 22), (18, 21))
        case "gym-flame":
            pen.box(14, 20, 3, 2, "#765253")
            pen.box(17, 19, 2, 2, "#765253")
            pen.box(4, 21, 1, 1, "#765253")
        case "gym-thread":
            for x in [3, 12]:
                pen.oval(x-1, 14, 8, 7, None, shade)
            pen.line(trim, (9, 16), (11, 16))
            pen.line(shade, (19, 16), (23, 12))
        case "gym-clock":
            pen.star(16, 20, glow, 2)
            pen.line(light, (22, 19), (22, 23))
            pen.box(21, 23, 3, 3, trim, shade)
        case "gym-merge":
            pen.line("#aec2be", (19, 9), (21, 12), (21, 16), width=2)
            pen.oval(21, 20, 4, 4, trim, shade)
        case "elite-stack":
            pen.line(hair[0], (2, 12), (5, 12), (7, 13), width=2)
            pen.line(hair[0], (12, 13), (15, 11), (18, 11), width=2)
            pen.line(trim, (15, 21), (18, 18), width=2)
        case "elite-index":
            pen.oval(11, 12, 9, 9, None, trim)
            pen.line(trim, (19, 16), (20, 21), (24, 23))
        case "elite-night":
            for x, y in [(3, 20), (14, 19), (17, 20)]:
                pen.box(x, y, 2, 1, trim)
        case "elite-router":
            pen.line(glow, (15, 20), (19, 17))
            pen.box(21, 20, 2, 4, trim)
        case "champion-release":
            pen.star(15, 20, glow, 2)
            pen.line(trim, (22, 18), (22, 22))
            pen.shape("#a4e5e1", (20, 23), (22, 20), (24, 23), (22, 25), edge=shade)
