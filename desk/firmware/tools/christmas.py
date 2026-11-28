"""Draw the Christmas lodge in daylight, at sunset and by the light of its tree."""
from math import hypot, sin
from PIL import Image, ImageDraw
from scenery import ASSETS, rgb565_runs, write_atlas


def bow(d, x, y, size, color='#b53e43'):
    for side in (-1,1):
        d.polygon([(x,y),(x+side*size,y-3),(x+side*(size+1),y+2),
                   (x+side*3,y+2)], fill=color)
        d.line([(x+side*2,y),(x+side*(size-1),y-1)], fill='#f18b72')
        d.polygon([(x+side,y+1),(x+side*3,y+2),(x+side*5,y+7),
                   (x+side*3,y+6),(x+side*2,y+8)], fill=color)
    d.rectangle((x-1,y-1,x+1,y+1), fill='#edb46f')


def snowy_view(period):
    sky, horizon, far, snow, shade, bough, cap = {
        'day':('#91bad1','#e0e8da','#8aaaba','#faf3db','#bacfd0','#527b7d','#f8f1df'),
        'dusk':('#ae98b7','#ffd1a6','#a895ad','#fbe1ca','#cfb8c6','#626f83','#ffe6cf'),
        'night':('#293655','#4e6381','#536781','#c3d2dd','#849ab3','#344c64','#d7e4e9'),
    }[period]
    im=Image.new('RGB',(128,67),sky)
    d=ImageDraw.Draw(im)
    d.rectangle((0,22,127,66), fill=horizon)
    for y in (17,20):
        for x in range((y%3)*5,128,17):
            d.line((x,y,x+5,y), fill=horizon)
    d.ellipse((96,3,106,13), fill='#ffe7ad')
    if period=='night':
        d.ellipse((100,2,107,9), fill=sky)
        for x,y in [(9,15),(19,5),(31,10),(54,6),(78,9),(89,17),(117,5)]:
            d.point((x,y), fill='#fff0bd')
    # A blue mountain range, uninterrupted white ridgelines and shadowed drifts.
    d.polygon([(-5,36),(12,24),(21,28),(43,10),(54,21),(62,16),(78,27),
               (94,17),(115,28),(128,22),(128,66),(-5,66)], fill=far)
    d.polygon([(26,24),(43,10),(54,21),(47,18),(45,21),(41,16),(36,20),(35,18)], fill=cap)
    d.polygon([(83,25),(94,17),(106,24),(98,22),(96,24),(92,20)], fill=cap)
    ridge=[(x,round(35+4*sin(x*.072))) for x in range(128)]
    d.polygon(ridge+[(127,66),(0,66)],fill=snow)
    d.polygon([(0,49),(20,43),(48,42),(66,46),(84,44),(108,38),(127,41),
               (127,45),(98,42),(70,50),(45,46),(17,46),(0,52)],fill=shade)
    def pine(x,y,h):
        d.rectangle((x-1,y-5,x+1,y), fill=bough)
        for start,end,half in [(0.28,0.92,0.34),(0.13,0.66,0.25),(0,0.43,0.17)]:
            top=y-h+round(start*h); bottom=y-h+round(end*h); w=max(2,round(half*h))
            d.polygon([(x,top),(x+w,bottom-1),(x+2,bottom),(x-w,bottom)],fill=bough)
            d.polygon([(x,top),(x+w-1,bottom-3),(x+2,bottom-4),(x,bottom-3),(x-w+1,bottom-2)],fill=cap)
    for x,y,h in [(6,40,15),(14,38,11),(27,35,10),(56,32,8),(81,39,12),(113,35,12),(119,38,17)]:
        pine(x,y,h)
    # A timber chalet, a chimney and two small lit windows under the snowy eaves.
    x,y=43,39
    d.rectangle((x,y,x+20,y+11), fill='#946357' if period!='night' else '#625567')
    d.rectangle((x+14,y-10,x+17,y-4), fill='#836164')
    d.polygon([(x-4,y+1),(x+5,y-9),(x+15,y-9),(x+23,y+1)], fill='#735762')
    d.polygon([(x-4,y-1),(x+5,y-10),(x+15,y-10),(x+22,y-2),(x+15,y-3),(x+5,y-5)], fill=cap)
    for xx in (x+3,x+14):
        d.rectangle((xx,y+3,xx+3,y+6), fill='#ffd383')
    d.rectangle((x+8,y+4,x+10,y+11), fill='#66515b')
    for x,y,h in [(5,63,28),(18,60,22),(94,57,23),(113,64,36),(125,65,26)]:
        pine(x,y,h)
    for x,y in [(28,60),(53,55),(66,62),(76,55),(88,64)]:
        d.line((x,y,x+4,y-1),fill=shade)
    return im


def garland(d):
    for left in range(-10,240,48):
        vine=[(left+i,28+round(8*sin(i*3.14159/48))) for i in range(49)]
        d.line(vine,fill='#254c43',width=6)
        for i in range(2,48,4):
            x,y=vine[i]
            d.line((x-3,y-3,x+2,y+1),fill='#628567',width=2)
            d.line((x,y+2,x+3,y),fill='#39705a',width=2)
        d.line([(x,y+2) for x,y in vine[2:46:4]], fill='#d09e53')
        for i in (7,15,32,40):
            x,y=vine[i]
            d.rectangle((x,y,x+2,y+2),fill='#d66353' if i%2 else '#f6cf75')
        # Leave some air above the star at the right end of the garland.
        knot=39 if left==182 else 24
        x,y=vine[knot]
        bow(d,x,y,5)


def wreath(d):
    x,y=16,73
    d.line((x,40,x,60),fill='#985745',width=2)
    d.ellipse((x-13,y-14,x+13,y+13),outline='#284e40',width=6)
    for dx,dy in [(-9,-8),(-4,-12),(4,-11),(9,-7),(11,-1),(10,5),(5,9),
                  (-2,11),(-9,7),(-11,2),(-11,-3)]:
        d.polygon([(x+dx-3,y+dy+1),(x+dx-2,y+dy-3),(x+dx+2,y+dy-2),
                   (x+dx+3,y+dy+1),(x+dx,y+dy+3)],fill='#487756')
        d.line((x+dx-2,y+dy,x+dx+1,y+dy-2),fill='#88a376')
    for dx,dy in [(-10,0),(-6,-9),(9,-4),(8,6)]:
        d.rectangle((x+dx,y+dy,x+dx+2,y+dy+2),fill='#ec7763')
    bow(d,x,y+9,6)


def stocking(d,x,y,red):
    outer='#823641' if red else '#325749'
    main='#c44b50' if red else '#508468'
    d.line((x+7,y-3,x+9,y),fill='#ac853e')
    d.polygon([(x+1,y),(x+10,y),(x+9,y+12),(x+5,y+18),(x,y+19),(x-4,y+16),
               (x-4,y+13),(x+1,y+11)],fill=outer)
    d.polygon([(x+2,y+3),(x+8,y+3),(x+7,y+12),(x+3,y+16),(x-2,y+16),
               (x-2,y+14),(x+2,y+12)],fill=main)
    d.rectangle((x,y,x+10,y+4),fill='#fff0d5')
    d.line((x+3,y+8,x+7,y+8),fill='#f5c785')
    d.point((x+5,y+7),fill='#fff0d5')


def gift(d,x,y,w,h,wrap,side,ribbon):
    d.rectangle((x,y,x+w-1,y+h-1),fill='#714b43')
    d.rectangle((x+1,y+1,x+w-2,y+h-2),fill=wrap)
    d.rectangle((x+w-5,y+1,x+w-2,y+h-2),fill=side)
    d.rectangle((x,y,x+w-1,y+3),fill=wrap)
    d.line((x+1,y+4,x+w-2,y+4),fill=side)
    c=x+w//2
    d.rectangle((c-1,y,c+1,y+h-2),fill=ribbon)
    d.line([(c,y),(c-4,y-3),(c-5,y-2),(c-3,y),(c,y),(c+3,y-4),(c+5,y-3),(c+3,y)],fill=ribbon)


def decorated_tree(d,night):
    cx=199
    d.ellipse((155,145,236,156),fill='#684a41')
    d.rectangle((194,130,203,151),fill='#75513b')
    d.polygon([(187,139),(211,139),(207,151),(190,151)],fill='#976748')
    shades=('#254c44','#32604e','#467957','#6c915e') if not night else ('#253e3b','#315044','#3e6851','#637e55')
    # The asymmetrical tips of six boughs step out around the cone.
    for top,bottom,wide in [(91,139,39),(82,125,34),(72,112,28),(60,98,23),(53,84,17),(47,69,11)]:
        depth=bottom-top
        outline=[(cx,top),(cx+wide//2,bottom-depth//2),(cx+wide-4,bottom-8),
                 (cx+wide,bottom-4),(cx+wide-8,bottom-3),(cx+wide-6,bottom),
                 (cx+wide//3,bottom-2),(cx+1,bottom+2),(cx-6,bottom),
                 (cx-wide//2,bottom+2),(cx-wide//2+1,bottom-1),(cx-wide,bottom-3),
                 (cx-wide+5,bottom-8),(cx-wide+2,bottom-8),(cx-wide//2,bottom-depth//2)]
        d.polygon(outline,fill=shades[0])
        d.polygon([(cx,top),(cx+wide-4,bottom-6),(cx+3,bottom-2),
                   (cx-wide//2,bottom-1),(cx-wide+5,bottom-5)],fill=shades[1])
        d.polygon([(cx-1,top+3),(cx+2,bottom-8),(cx-wide//3,bottom-6),
                   (cx-wide//2,bottom-3),(cx-wide+6,bottom-6)],fill=shades[2])
        for dx in range(-wide+8,wide-4,8):
            yy=bottom-5-abs(dx)%3
            d.line((cx+dx,yy,cx+dx+3,yy-3),fill=shades[3])
    # Gilded ribbon swags and jewel-coloured glass baubles.
    for x1,y1,x2,y2 in [(189,66,211,77),(181,85,219,96),(172,106,228,119),(164,125,228,136)]:
        points=[(x,round(y1+(y2-y1)*(x-x1)/(x2-x1)+3*sin((x-x1)*3.14159/(x2-x1)))) for x in range(x1,x2+1)]
        d.line(points,fill='#b08247',width=3)
        d.line([(x,y-1) for x,y in points],fill='#f5ce76')
    for x,y,r,base,glint in [(194,63,2,'#c34d50','#ff9680'),(204,72,3,'#b8444a','#ff927a'),
          (191,81,3,'#ca7771','#ffb6a1'),(211,87,2,'#d1a04d','#ffe4a2'),
          (184,95,3,'#ad4650','#f68d83'),(201,99,3,'#679b9f','#bbe2d7'),
          (214,106,3,'#bd4b4c','#ffb08a'),(176,115,3,'#d4a556','#ffe4a2'),
          (193,116,3,'#bb4450','#ff9f85'),(222,125,3,'#71a3a4','#d1e6ca'),
          (182,130,3,'#ab4953','#ed9f86'),(207,132,4,'#bc5650','#ffb68e')]:
        d.rectangle((x-1,y-r-2,x+1,y-r),fill='#c6a46a')
        d.ellipse((x-r,y-r,x+r,y+r),fill=base)
        d.line((x-r+1,y-1,x-1,y-2),fill=glint)
    d.polygon([(cx,35),(cx+3,41),(cx+10,42),(cx+5,47),(cx+6,54),(cx,51),
               (cx-6,54),(cx-5,47),(cx-10,42),(cx-3,41)],fill='#a97342')
    d.polygon([(cx,36),(cx+2,42),(cx+8,43),(cx+3,46),(cx+4,51),(cx,48),
               (cx-4,51),(cx-3,46),(cx-8,43),(cx-2,42)],fill='#ffda78')
    d.line([(cx-5,43),(cx-1,43),(cx,39)],fill='#fff3bf',width=2)
    gift(d,163,144,22,14,'#af424e','#843648','#f4c270')
    gift(d,180,151,16,10,'#f0c487','#c39165','#bc4c51')
    gift(d,208,140,17,15,'#6c9991','#4a7770','#ffe0a0')
    gift(d,216,151,21,13,'#bd5554','#813e48','#edc171')
    gift(d,195,153,12,9,'#5d805f','#426953','#edaf6c')


def room(period):
    night=period=='night'
    wall,grain,panel,floor,seam,rug= {
        'day':('#ebc59a','#dfb58e','#b87858','#d1a077','#ae7a58','#ab4950'),
        'dusk':('#d39977','#c48c70','#a86950','#b5785e','#95634e','#95424c'),
        'night':('#574650','#50404d','#6a4846','#75544d','#593e3f','#803e48'),
    }[period]
    im=Image.new('RGB',(240,240),wall)
    d=ImageDraw.Draw(im)
    for x in range(0,240,12):
        d.line((x,27,x,127),fill=grain)
    d.rectangle((0,100,239,131),fill=panel)
    for x in range(0,240,16):
        d.line((x,100,x,130),fill=seam)
    d.rectangle((0,130,239,239),fill=floor)
    for y in range(131,240,14):
        d.line((0,y,239,y),fill=seam)
        for x in range((y*7)%56,240,56):
            d.line((x,y,x,y+13),fill=seam)
    d.rectangle((0,125,239,130),fill=seam)
    # A woven cranberry rug with a pine-green border, fringe and Nordic stitches.
    d.polygon([(39,135),(178,135),(218,202),(0,202)],fill='#664446')
    d.polygon([(40,136),(177,136),(215,200),(2,200)],fill='#486659')
    d.polygon([(42,139),(175,139),(209,196),(8,196)],fill=rug)
    for y,x1,x2 in [(141,43,175),(146,41,178),(186,18,199),(192,15,204)]:
        d.line((x1,y,x2,y),fill='#dbac80')
    for x in range(27,194,12):
        d.line([(x-3,189),(x,187),(x+3,189),(x,191),(x-3,189)],fill='#f2d09e')
    for x in range(4,216,5):
        d.line((x,202,x-1,204),fill='#c39270')
    # Amber pools form wide, stepped rings around the tree, warming the wall and floor.
    pixels=im.load()
    for y in range(28,217):
        for x in range(240):
            halo=max(0,1-hypot((x-199)/82,(y-87)/78))
            pool=max(0,1-hypot((x-170)/106,(y-155)/33))
            light=round(16*max(halo,.85*pool))/16*(.60 if night else .25)
            if light:
                pixels[x,y]=tuple(round(c+(amber-c)*light) for c,amber in zip(pixels[x,y],(255,175,85)))
    # Deep wood surrounds keep the warm interior distinct from the cool snow.
    d.rectangle((30,39,165,116),fill='#724e43')
    d.rectangle((32,41,163,114),fill='#ad8059')
    im.paste(snowy_view(period),(34,44))
    for x in (72,118):
        d.rectangle((x,44,x+2,110),fill='#97775f')
        d.line((x,44,x,110),fill='#d5ae80')
    d.rectangle((34,72,161,73),fill='#ba9471')
    d.rectangle((26,111,168,117),fill='#895e49')
    d.rectangle((27,111,168,113),fill='#d3a575')
    for left,right in [(29,65),(68,108),(119,164)]:
        d.rounded_rectangle((left,108,right,113),radius=2,fill='#bed2d2')
        d.rounded_rectangle((left+1,107,right-3,111),radius=2,fill='#fff2d9' if not night else '#d7e0df')
    garland(d)
    wreath(d)
    d.rectangle((0,91,29,94),fill='#96674e')
    stocking(d,6,94,True)
    stocking(d,20,94,False)
    stocking(d,145,116,True)
    decorated_tree(d,night)
    return im


if __name__=='__main__':
    write_atlas(ASSETS/'christmas.bin',[rgb565_runs(room(p)) for p in ('day','dusk','night')])
