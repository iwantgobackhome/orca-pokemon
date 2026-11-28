"""Draw the small, transparent room ornaments in the order of the Ornament enum."""
from pathlib import Path
from struct import pack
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


if __name__ == '__main__':
    out = Path(__file__).resolve().parents[1] / 'assets' / 'ornaments.bin'
    with out.open('wb') as stream:
        for draw in (blossom, sunflower, maple, snowflake, tree, lights):
            im = draw()
            stream.write(bytes([*im.size, 0, 0]))
            for r,g,b,_ in im.getdata():
                stream.write(pack('<H', (r >> 3) << 11 | (g >> 2) << 5 | b >> 3))
            stream.write(im.getchannel('A').tobytes())
            stream.write(bytes(-stream.tell() % 4))
