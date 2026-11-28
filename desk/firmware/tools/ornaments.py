"""Draw the small, transparent room ornaments in the order of the Ornament enum."""
from math import cos, sin, tau
from pathlib import Path
from random import Random
from struct import iter_unpack, pack
from PIL import Image, ImageDraw


def canvas(w, h):
    image = Image.new('RGBA', (w, h))
    return image, ImageDraw.Draw(image)


def blossom():
    im, d = canvas(21, 25)
    d.line([(3, 24), (10, 15), (13, 8), (18, 3)], fill='#79564c', width=2)
    d.line([(8, 17), (4, 10)], fill='#79564c')
    for x, y in [(5, 10), (13, 10), (17, 4)]:
        for dx, dy in [(-3, 0), (0, -3), (3, 0), (-2, 3), (2, 3)]:
            d.rectangle((x+dx-1, y+dy-1, x+dx+1, y+dy+1), fill='#ed9eae')
            d.point((x+dx, y+dy-1), fill='#ffe1d5')
        d.rectangle((x-1, y-1, x+1, y+1), fill='#ffe9a7')
    return im


def sunflower():
    im, d = canvas(20, 27)
    d.rectangle((9, 10, 10, 26), fill='#577d59')
    d.polygon([(10, 20), (13, 15), (18, 14), (17, 18)], fill='#76a862')
    d.polygon([(9, 24), (3, 21), (1, 17), (6, 18)], fill='#538c64')
    d.ellipse((2, 0, 16, 14), fill='#df9a46')
    for x, y in [(7, 0), (13, 2), (15, 6), (13, 11), (7, 13), (2, 10), (1, 5), (3, 1)]:
        d.rectangle((x, y, x+3, y+3), fill='#ffda68')
    d.ellipse((6, 4, 13, 11), fill='#835744')
    for xy in [(8, 6), (11, 7), (9, 9)]:
        d.point(xy, fill='#c08f60')
    return im


def maple():
    im, d = canvas(20, 22)
    d.polygon([(10,0),(13,6),(16,3),(15,9),(19,8),(17,13),(19,14),
               (12,17),(8,16),(3,17),(4,14),(0,10),(5,10),(3,5),(8,8)], fill='#b76444')
    d.polygon([(10,2),(12,7),(14,6),(12,12),(8,15),(7,9)], fill='#ef9250')
    d.line([(5,21),(9,15),(12,8)], fill='#885440', width=2)
    return im


def snowflake():
    im, d = canvas(11, 11)
    d.line((5,0,5,10), fill='#d0e8ed')
    d.line((0,5,10,5), fill='#d0e8ed')
    for x, y in [(2,2),(8,8),(8,2),(2,8)]:
        d.line((5,5,x,y), fill='#fff7e5')
    d.rectangle((4,4,6,6), fill='#fff7e5')
    return im


def tree():
    im, d = canvas(29, 39)
    d.rectangle((12,28,16,35), fill='#725044')
    d.polygon([(9,33),(20,33),(18,38),(11,38)], fill='#a85d48')
    d.rectangle((8,33,20,34), fill='#d58c5f')
    for top, bottom, half in [(16,30,14),(10,23,11),(4,15,7)]:
        d.polygon([(14,top),(14+half,bottom-2),(17,bottom),(14-half,bottom-1)], fill='#315e52')
        d.polygon([(14,top),(14+half-2,bottom-4),(16,bottom-2),(16-half,bottom-3)], fill='#51866a')
    for x,y,c in [(11,12,'#ed9a83'),(17,16,'#f6ca75'),(7,21,'#e6b861'),
                  (15,23,'#d9786d'),(22,26,'#91c7c3'),(8,28,'#e99778')]:
        d.rectangle((x,y,x+2,y+2), fill=c)
        d.point((x,y), fill='#fff1c4')
    d.polygon([(14,0),(15,2),(18,2),(16,4),(16,6),(14,5),(12,6),(12,4),(10,2),(13,2)], fill='#ffd779')
    return im


def lights():
    im, d = canvas(42, 10)
    d.line([(0,0),(8,2),(16,4),(26,4),(34,2),(41,0)], fill='#526b59')
    for x,y,c in [(6,2,'#f8ba95'),(16,4,'#ffdf84'),(27,4,'#9ad4c5'),(37,2,'#e99d9e')]:
        d.rectangle((x,y,x+1,y+2), fill='#65715b')
        d.rectangle((x-1,y+2,x+2,y+4), fill=c)
        d.point((x,y+3), fill='#fff6cc')
    return im


def fireworks():
    im, d = canvas(65, 37)
    for cx, cy, radius, rays, core, edge in [
        (20, 18, 16, 12, '#ffd481', '#e88d7e'),
        (49, 10, 9, 8, '#b1e4d0', '#73b5cb'),
        (51, 27, 6, 7, '#ffe9a6', '#f0a7ab'),
    ]:
        for i in range(rays):
            angle = tau*i/rays - .3
            def at(r):
                return cx+round(r*cos(angle)), cy+round(r*sin(angle))
            d.line([at(radius*.28), at(radius*.49)], fill=core)
            d.line([at(radius*.67), at(radius*.88)], fill=edge, width=2)
            d.point(at(radius+1+i%2), fill=core)
        d.line((cx-2,cy,cx+2,cy), fill=core)
        d.line((cx,cy-2,cx,cy+2), fill='#fff5c6')
    return im


def countdown():
    im, d = canvas(44, 18)
    d.line([(0,0),(9,2),(22,4),(33,2),(43,0)], fill='#9d805c', width=2)
    digits = [('111','001','011','001','111'), ('111','001','111','100','111'),
              ('010','110','010','010','111')]
    for (x,y,color), glyph in zip([(4,2,'#a5535f'),(17,4,'#3f7880'),(30,2,'#ae7645')], digits):
        d.polygon([(x,y),(x+9,y),(x+9,y+9),(x+5,y+13),(x,y+9)], fill=color)
        d.line((x+1,y+1,x+8,y+1), fill='#e7bf88')
        for row, bits in enumerate(glyph):
            for col, bit in enumerate(bits):
                if bit=='1':
                    d.point((x+3+col,y+4+row), fill='#fff0c5')
    return im


def luck_pouch():
    im, d = canvas(29, 33)
    d.polygon([(6,2),(11,4),(15,1),(21,3),(19,10),(25,15),(27,23),
               (24,28),(18,30),(7,30),(2,26),(1,21),(5,14),(9,10)], fill='#663e52')
    d.polygon([(6,4),(12,6),(16,3),(19,5),(17,11),(23,16),(25,23),
               (22,27),(16,28),(8,28),(3,24),(3,19),(9,12),(11,9)], fill='#ba5060')
    d.polygon([(9,13),(7,21),(9,26),(5,24),(4,20)], fill='#e07475')
    d.line([(19,15),(22,20),(21,24)], fill='#8e4157', width=2)
    d.line((7,10,20,10), fill='#e3ac5a', width=2)
    d.line([(12,10),(8,6),(6,7),(7,10),(13,10),(16,6),(18,7),(17,10)], fill='#ffe19a')
    d.line([(15,11),(19,13),(24,12),(25,18)], fill='#f8cc78')
    d.polygon([(25,16),(27,18),(25,20),(23,18)], fill='#60a99e')
    d.rectangle((24,20,26,26), fill='#e3ac5a')
    # Gold silk embroidery: a four-petalled plum blossom.
    for x,y in [(13,16),(10,19),(16,19),(13,22)]:
        d.rectangle((x-1,y-1,x+1,y+1), fill='#f8cd86')
    d.point((13,19), fill='#ffe3ad')
    return im


def kite():
    im, d = canvas(26, 38)
    d.line([(14,23),(16,27),(11,31),(8,37)], fill='#aa856a')
    d.polygon([(12,31),(8,28),(8,32),(15,34),(15,30)], fill='#d8816c')
    d.polygon([(2,5),(18,0),(24,21),(8,26)], fill='#805a50')
    d.polygon([(3,6),(17,2),(22,20),(9,24)], fill='#ffe8bb')
    d.polygon([(3,6),(17,2),(18,6),(4,10)], fill='#b85c5b')
    d.polygon([(7,19),(21,15),(22,20),(9,24)], fill='#50919b')
    d.line([(3,6),(22,20)], fill='#d3ad76')
    d.line([(17,2),(9,24)], fill='#d3ad76')
    d.ellipse((10,10,16,16), fill='#a57b5d')
    d.ellipse((11,11,15,15), fill=(0,0,0,0))
    return im


def cherry_bough():
    im, d = canvas(66, 47)
    d.polygon([(0,46),(0,36),(12,31),(21,24),(37,15),(56,9),(39,19),
               (25,27),(14,37)], fill='#76504d')
    d.line([(1,39),(14,32),(24,24),(42,15)], fill='#aa766c', width=2)
    twigs = [[(11,34),(8,21),(11,13)],[(19,27),(23,14),(35,5)],
             [(26,24),(38,25),(48,20)],[(40,16),(47,7),(60,3)],[(51,12),(63,11)]]
    for twig in twigs:
        d.line(twig, fill='#886153', width=2)
    for x,y in [(8,18),(18,24),(32,13),(44,22),(49,9),(60,11)]:
        d.polygon([(x,y),(x+2,y-3),(x+5,y-3),(x+3,y)], fill='#839b70')
    for x,y,light in [(5,25,0),(10,14,1),(15,29,1),(22,16,0),(29,9,1),
                      (35,5,0),(36,24,1),(46,20,0),(45,10,1),(53,5,1),(60,3,0),(61,12,1)]:
        for dx,dy in [(-2,-1),(0,-3),(3,-1),(2,2),(-2,2)]:
            d.rectangle((x+dx-1,y+dy,x+dx+1,y+dy+2), fill='#ca7f93')
            d.rectangle((x+dx-1,y+dy-1,x+dx+1,y+dy), fill='#ffe0db' if light else '#f2adc1')
        d.point((x,y), fill='#fff1a8')
    return im


def petal():
    im, d = canvas(6, 5)
    d.polygon([(0,4),(1,1),(3,0),(3,1),(5,0),(5,2),(3,4)], fill='#d895a9')
    d.line([(1,3),(2,1),(3,1)], fill='#ffe6e2')
    d.line((3,3,5,1), fill='#f5bbcb')
    return im


def swim_ring():
    im, d = canvas(37, 30)
    d.ellipse((0,1,36,29), fill='#855850')
    d.ellipse((1,1,35,27), fill='#fcdfb7')
    for start in [20,110,200,290]:
        d.pieslice((1,1,35,27), start, start+46, fill='#d97160')
    d.arc((2,1,34,24), 205,290, fill='#fff1cf', width=2)
    d.ellipse((8,7,28,22), fill='#ba866d')
    d.ellipse((9,9,27,21), fill=(0,0,0,0))
    d.arc((1,3,35,28), 15,162, fill='#c99579')
    return im


def shells():
    im, d = canvas(35, 17)
    d.polygon([(2,5),(5,2),(8,3),(10,1),(13,2),(15,1),(19,4),(20,7),
               (15,12),(14,15),(8,15),(8,12)], fill='#a4716c')
    d.polygon([(3,5),(6,4),(9,4),(10,2),(13,4),(16,3),(18,5),(18,7),
               (14,11),(12,13),(9,12)], fill='#f2b79d')
    for x,y in [(5,5),(9,4),(12,3),(16,4)]:
        d.line([(11,12),(x,y)], fill='#ffe3bf')
    d.polygon([(25,7),(28,10),(33,8),(31,12),(34,15),(29,14),
               (26,16),(26,13),(22,11),(26,11)], fill='#c77855')
    d.line([(25,8),(28,11),(31,10)], fill='#f7ad71')
    return im


def pumpkin():
    im, d = canvas(33, 29)
    d.polygon([(14,9),(14,3),(17,1),(22,1),(22,3),(18,4),(18,9)], fill='#6e794f')
    d.line((16,6,18,2), fill='#a7a569', width=2)
    for x1,y1,x2,y2,color in [(0,7,19,26,'#9b513c'),(13,6,32,26,'#a6533c'),
                              (4,6,23,27,'#d27542'),(11,6,28,27,'#c96739'),
                              (8,5,24,27,'#e28a43')]:
        d.ellipse((x1,y1,x2,y2), fill=color)
    d.line([(5,12),(7,9),(10,8)], fill='#f2a955', width=2)
    for x in (7,20):
        d.polygon([(x,15),(x+3,10),(x+6,15)], fill='#764737')
        d.polygon([(x+1,15),(x+3,12),(x+4,15)], fill='#ffe195')
    d.polygon([(14,16),(16,13),(18,17)], fill='#9b5835')
    d.polygon([(5,17),(10,20),(13,19),(16,21),(19,19),(22,20),(28,17),
               (24,23),(18,25),(12,24),(8,22)], fill='#744037')
    d.line([(8,20),(12,22),(15,22),(17,23),(21,21),(23,21),(25,20)], fill='#ffd47a')
    return im


def bat():
    im, d = canvas(25, 13)
    d.polygon([(0,0),(5,1),(9,4),(10,2),(12,4),(14,2),(15,5),(20,2),(24,2),
               (22,5),(21,9),(18,7),(15,8),(12,12),(9,8),(6,7),(3,8),(3,4)], fill='#786681')
    d.line([(1,1),(5,2),(9,5)], fill='#b9a3bb')
    d.line([(15,6),(20,3),(23,3)], fill='#b9a3bb')
    d.polygon([(9,6),(10,3),(12,5),(14,3),(15,7),(12,10)], fill='#58485f')
    d.point((11,6), fill='#ffe3a0')
    d.point((13,6), fill='#ffe3a0')
    return im


def harvest_moon():
    im, d = canvas(35, 35)
    d.ellipse((0,0,34,34), fill='#d9a369')
    d.ellipse((1,1,33,32), fill='#f8d991')
    d.arc((2,2,32,31), 148,266, fill='#fff0bb', width=2)
    # A pale moon rabbit, with its two ears in the upper-right quadrant.
    d.ellipse((19,7,22,14), fill='#e9bd80')
    d.line([(22,14),(27,9)], fill='#e9bd80', width=2)
    d.ellipse((17,12,24,18), fill='#e9bd80')
    d.ellipse((12,17,22,24), fill='#e9bd80')
    d.ellipse((10,18,13,21), fill='#e9bd80')
    for x,y in [(7,12),(9,25),(26,21)]:
        d.rectangle((x,y,x+2,y+1), fill='#eec989')
    return im


def songpyeon():
    im, d = canvas(40, 17)
    d.ellipse((0,4,39,16), fill='#7d6658')
    d.ellipse((1,4,38,14), fill='#dbb785')
    d.ellipse((3,5,36,13), fill='#b8916c')
    for x,y in [(4,9),(11,8),(20,9),(27,9)]:
        d.line([(x,y+3),(x+8,y-2)], fill='#6d8861')
        d.line([(x+2,y+3),(x+8,y)], fill='#a5ac73')
    for x,y,base,top in [(13,0,'#859970','#b1c59a'),(5,4,'#c89a90','#efb7aa'),
                         (22,4,'#cbbaa1','#fff0d8')]:
        d.polygon([(x,y+6),(x+2,y+2),(x+5,y),(x+9,y),(x+12,y+3),
                   (x+13,y+6),(x+9,y+8),(x+3,y+8)], fill=base)
        d.polygon([(x+1,y+5),(x+4,y+2),(x+7,y+1),(x+10,y+2),(x+12,y+5),
                   (x+8,y+5),(x+4,y+6)], fill=top)
    return im


def milky_way():
    im, d = canvas(130, 48)
    spine = [(-6,45),(14,39),(32,32),(48,31),(67,23),(84,20),(102,12),(116,11),(135,2)]
    for x,y,r in [(20,37,9),(44,29,12),(68,24,10),(100,14,13)]:
        d.ellipse((x-r,y-6,x+r,y+6), fill=(88,83,132,90))
    d.line(spine, fill=(64,61,110,135), width=13)
    d.line(spine, fill=(99,91,154,145), width=8)
    d.line([(x,y-1) for x,y in spine], fill=(133,132,183,150), width=4)
    # Denser clusters follow the galactic band, with darker gaps between them.
    rng = Random(77)
    for (left,y1),(right,y2) in zip(spine,spine[1:]):
        for _ in range(28):
            x = rng.randint(left,right)
            y = round(y1+(y2-y1)*(x-left)/(right-left))+rng.randrange(-7,8)
            color = rng.choice(('#74739f','#9fa9c9','#bdafd7','#e0dae8'))
            d.point((x,y), fill=color)
    for x,y in [(5,15),(12,26),(24,7),(32,19),(49,41),(57,12),(70,39),
                (86,8),(97,32),(117,24),(127,36)]:
        d.point((x,y), fill='#bacadd')
    for x,y,ray,edge in [(20,29,4,'#a1cbe5'),(118,8,5,'#e1b578'),(74,24,2,'#a1cbe5')]:
        d.line((x-ray,y,x+ray,y), fill=edge)
        d.line((x,y-ray,x,y+ray), fill=edge)
        d.polygon([(x,y-3),(x+2,y),(x,y+3),(x-2,y)], fill='#fff2c8')
        d.point((x,y), fill='#fffbed')
    # Fade the ends into the existing sky and reveal its window dividers.
    alpha = im.getchannel('A')
    for x in range(12):
        for col in (x,im.width-1-x):
            for y in range(im.height):
                alpha.putpixel((col,y), alpha.getpixel((col,y))*x//12)
    im.putalpha(alpha)
    for x in (75,130):
        d.rectangle((x-40,0,x-38,47), fill=(0,0,0,0))
    d.rectangle((0,80-44,129,81-44), fill=(0,0,0,0))
    return im


def magpie_bridge():
    im, d = canvas(85, 22)
    # The long blue tails meet across the sky; each bird faces its neighbour.
    for x,y,direction in [(10,14,1),(26,9,1),(42,7,1),(58,9,-1),(74,14,-1)]:
        def points(coords):
            return [(x+dx*direction,y+dy) for dx,dy in coords]
        d.polygon(points([(-10,-3),(-4,-1),(1,0),(3,-4),(6,-4),(7,-2),(7,1),
                          (4,3),(0,5),(-4,4),(-6,2)]), fill='#36455b')
        d.line(points([(2,-1),(3,-3),(5,-3)]), fill='#889bad')
        d.line(points([(-9,-2),(-5,0),(-2,1)]), fill='#6a97ac', width=2)
        d.polygon(points([(-4,0),(0,0),(3,1),(1,3),(-2,3)]), fill='#e4e5d8')
        d.line(points([(-1,4),(1,4),(3,3)]), fill='#9db8c5')
        d.line(points([(7,0),(9,0)]), fill='#d9b883')
        d.point(points([(5,-1)])[0], fill='#f5dfab')
    return im


def wish_star():
    im, d = canvas(19, 33)
    d.line((9,0,9,9), fill='#af956a')
    d.line([(6,16),(5,22),(3,24)], fill='#d0aa68')
    d.line([(12,16),(13,23),(12,26)], fill='#d0aa68')
    d.polygon([(3,21),(7,22),(6,28),(2,30)], fill='#72b7bc')
    d.polygon([(11,23),(15,22),(15,30),(11,32)], fill='#9cd2c8')
    d.line((4,23,4,25), fill='#417f91')
    d.line((13,25,13,28), fill='#528b99')
    d.polygon([(9,5),(12,10),(18,11),(14,15),(15,21),(9,18),(4,21),
               (4,15),(0,11),(6,10)], fill='#bd874e')
    d.polygon([(9,6),(11,11),(16,11),(12,15),(13,18),(9,16),(5,18),
               (6,14),(2,12),(7,11)], fill='#f5c775')
    d.line([(7,12),(9,8),(10,11)], fill='#fff0ae')
    return im


if __name__ == '__main__':
    out = Path(__file__).resolve().parents[1] / 'assets' / 'ornaments.bin'
    with out.open('wb') as stream:
        for draw in (blossom, sunflower, maple, snowflake, tree, lights, fireworks, countdown,
                     luck_pouch, kite, cherry_bough, petal, swim_ring, shells, pumpkin, bat,
                     harvest_moon, songpyeon, milky_way, magpie_bridge, wish_star):
            im = draw()
            stream.write(bytes([*im.size, 0, 0]))
            for r,g,b,_ in iter_unpack('4B', im.tobytes()):
                stream.write(pack('<H', (r >> 3) << 11 | (g >> 2) << 5 | b >> 3))
            stream.write(im.getchannel('A').tobytes())
            stream.write(bytes(-stream.tell() % 4))
