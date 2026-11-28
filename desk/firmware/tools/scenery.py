"""Draw the room, the workshop and the orchard on the device's 240-dot grid."""
import itertools
import math
import random
import struct
from pathlib import Path
from functools import lru_cache
from PIL import Image, ImageColor, ImageDraw

ASSETS = Path(__file__).resolve().parents[1] / "assets"
INK = "#53444a"
WOOD = "#a86e58"
LIGHT = "#efbd89"
CREAM = "#fff2d2"
MINT = "#91bb91"


class Studio:
    def __init__(self, mode, period="day", weather="clear"):
        self.mode = mode
        self.period = period
        self.weather = weather
        self.night = period == "night"
        self.im = Image.new("RGB", (240, 240), "#fff1d4")
        self.d = ImageDraw.Draw(self.im)
        self.rng = random.Random(416)

    def box(self, x, y, w, h, color):
        self.d.rectangle((x, y, x+w-1, y+h-1), fill=color)

    def oval(self, x, y, w, h, color):
        self.d.ellipse((x, y, x+w-1, y+h-1), fill=color)

    def star(self, x, y, color):
        self.box(x-2, y, 5, 1, color)
        self.box(x, y-2, 1, 5, color)

    def tree(self, x, y, size, shade, light):
        self.box(x-1, y, 3, size+6, shade)
        for ix, iy, k in [(-.32,.04,.68),(.02,-.12,.82),(-.15,-.40,.72)]:
            self.oval(x+int(ix*size), y+int(iy*size), int(k*size), int(k*size), shade)
        self.oval(x-size//8, y-size//3, size//2, size//3, light)

    def books(self, x, y, scale=1):
        for i,(w,c) in enumerate([(16,"#677e79"),(14,"#d28667"),(17,"#826b83")]):
            a=x+(i%2)*2
            self.box(a,y-3*i,w,3,c)
            self.box(a+2,y-3*i+1,w-4,1,CREAM)

    def pot(self, x, y, tall=1):
        self.box(x-5,y,11,3,INK)
        self.box(x-4,y+3,9,7,"#c47b65")
        self.box(x-3,y+3,3,5,"#ecaa7e")
        for dx,dy in [(-6,-9),(3,-14),(-2,-18),(5,-7),(-7,-3)]:
            yy=y+int(dy*tall)
            self.d.line((x,y,x+dx,yy),fill="#587e65",width=1)
            self.oval(x+dx-3,yy-2,7,4,"#689374")
            self.box(x+dx-1,yy-2,3,1,"#a5be7b")

    def wood(self, y, dark=False):
        tones=["#b18072","#bc8875","#c28e7c"] if dark else ["#dfad82","#e5b789","#e1b286"]
        for j in range(0,240-y,12):
            self.box(0,y+j,240,12,tones[(j//12)%3])
            self.box(0,y+j,240,1,"#966e66" if dark else "#c18f6f")
            for x in range((j*3)%53,240,53):
                self.box(x,y+j,1,12,"#9c7569" if dark else "#cb9b77")
                self.box(x+5,y+j+4,8,1,tones[(j//12+1)%3])

    def sky(self, box):
        x,y,w,h=box
        sky, cloud, hill, near = {
            "day":("#aadcd9","#fff0c9","#a1c4a2","#75a38b"),
            "dusk":("#e4b3a7","#ffddae","#bea3a2","#9f8491"),
            "night":("#525b83","#abb1c1","#747d94","#5e6a84"),
            "rain":("#8598a9","#b8c4c1","#91a5a5","#738b92"),
            "sleep":("#525b83","#abb1c1","#747d94","#5e6a84"),
        }[self.period]
        if self.weather in ("rain","fog","cloudy","snow"):
            sky = {"night":"#5b6380","dusk":"#c2a1ac","day":"#adc6c8"}[self.period]
        self.box(x,y,w,h,sky)
        self.oval(x+w-42,y+8,17,17,"#ffdda0")
        if self.night:
            self.oval(x+w-37,y+4,14,16,sky)
            for _ in range(19):
                if self.weather=="clear": self.box(self.rng.randrange(x+3,x+w-4),self.rng.randrange(y+3,y+h//2),1,1,CREAM)
        else:
            for cx,cy,ww in [(10,18,27),(65,9,20),(89,32,29)]:
                self.oval(x+cx,y+cy,ww,5,cloud)
                self.oval(x+cx+5,y+cy-3,ww//2,7,cloud)
        for bottom,amp,color,phase in [(h-16,8,hill,4),(h-7,6,near,13)]:
            top=[(x+i,int(y+bottom+amp*math.sin((i+phase)/15))) for i in range(w)]
            self.d.polygon(top+[(x+w-1,y+h-1),(x,y+h-1)],fill=color)
        if self.weather != "clear":
            shade="#858c9e" if self.night else "#d4d8cf"
            for xx,yy,ww in [(7,9,39),(31,13,34),(79,8,46),(112,15,27)]:
                self.oval(x+xx,y+yy,ww,5,shade)
                self.oval(x+xx+5,y+yy-2,ww//2,6,shade)
        if self.weather=="rain":
            for _ in range(40):
                xx=self.rng.randrange(x+3,x+w-2)
                yy=self.rng.randrange(y+1,y+h-6)
                self.d.line((xx,yy,xx-2,yy+4),fill="#b6d6e7" if self.night else "#bacccc")
                if self.night and xx%3==0:self.box(xx-2,yy+4,1,2,"#e0e5dd")
        if self.weather=="snow":
            for _ in range(37):
                xx=self.rng.randrange(x+3,x+w-3); yy=self.rng.randrange(y+3,y+h-3)
                if self.rng.random()<.30: self.star(xx,yy,"#f5f1df")
                else: self.box(xx,yy,2,2,"#f5f1df")
            for xx in range(0,w-4,5):
                yy=int(y+h-7+6*math.sin((xx+13)/15))
                self.box(x+xx,yy,5,3,"#e4eada")
        if self.weather=="fog":
            # Three stepped banks collect over the hills, below the speech balloon.
            tones=("#96aaba","#afc2c9","#c4d1d0") if self.night else ("#c5d4cc","#d4dfd6","#e3e7d9")
            for row,(level,color) in enumerate(zip((.47,.66,.81),tones)):
                top=[(x+i,y+round(level*h+2*math.sin(i/13+row*2)+2*math.sin(i/31-row))) for i in range(w)]
                self.d.polygon(top+[(x+w-1,y+h-1),(x,y+h-1)],fill=color)
            for xx,yy,ww in [(6,32,37),(69,36,24),(111,31,30),(28,53,33),(93,51,40)]:
                self.oval(x+xx,y+yy,ww,2,"#ced9d7")

    def room(self):
        b=self.box
        b(0,0,240,240,"#b8a9ad" if self.night else "#f2d9b2")
        for x in range(0,240,10):
            b(x,0,1,139,"#b3a3aa" if self.night else "#eacda7")
        # Broad window recess, muntins, curtains and a polished sill.
        b(19,39,166,84,"#927c79")
        b(21,40,162,79,"#ba9076")
        self.sky((25,44,154,70))
        for x in [75,130]:
            b(x,44,3,70,"#b19180")
            b(x,44,1,70,LIGHT)
        b(24,80,155,2,"#c7a68b")
        for x,sign in [(19,1),(184,-1)]:
            self.d.polygon([(x,39),(x+sign*20,39),(x+sign*16,54),(x+sign*6,74),(x+sign*9,103),(x,110)], fill="#b17d79")
            for i in [2,5,8]:
                self.d.line((x+sign*i,40,x+sign*2,69),fill="#dfaa91",width=2)
            b(min(x,x+sign*8),73,9,2,"#f9d77e")
        b(16,115,173,5,WOOD)
        b(16,115,173,2,LIGHT)
        self.pot(168,106,.73)
        # Botanical print and a hanging brass pendant in the nook.
        b(196,59,28,36,WOOD); b(198,61,24,32,CREAM)
        self.d.line((207,87,214,67),fill="#648575",width=2)
        for x,y in [(211,72),(206,76),(209,80),(204,83)]:
            self.oval(x,y,6,3,"#8daa7f")
        b(216,0,1,37,INK)
        self.d.polygon([(211,36),(221,36),(229,45),(203,45)],fill="#9a7958")
        b(203,45,26,2,"#f4cf8f");b(212,47,8,2,CREAM)
        self.wood(130,self.night)
        b(0,126,240,4,"#a58274")
        self.oval(35,140,172,39,"#b68571")
        self.oval(33,138,172,39,"#819b89")
        self.oval(37,140,164,34,"#c8c7a2")
        self.oval(40,141,158,31,"#a0b49a")
        for i in range(8):
            b(48+i*18,161+(i%2)*3,3,1,"#c8c7a2")
        self.books(9,150)
        self.pot(218,132)
        b(3,174,35,4,WOOD); b(5,178,3,10,INK); b(32,178,3,10,INK)
        self.oval(12,166,10,6,"#879c89");b(12,168,9,6,"#f7e2b9")
        self.d.arc((19,167,25,172),270,90,fill=CREAM,width=2)

    def workshop(self):
        b=self.box
        b(0,0,240,240,"#c4d1b8")
        for x in range(0,240,12): b(x,27,1,52,"#b7c8b1")
        self.wood(83)
        b(0,78,240,5,"#99a58e")
        # Narrow corner shelves leave the status bubbles clear in the six-seat layout.
        for x in [0,226]:
            b(x,48,14,3,WOOD);b(x+4,51,3,3,INK)
        for i,c in enumerate(["#6c9891","#dba877","#b48080"]):
            b(1+i*4,39+i%2*3,3,9-i%2*3,c)
        self.pot(233,41,.32)
        window=Studio("window",self.period,self.weather)
        window.sky((0,0,154,70))
        self.box(65,29,105,43,WOOD)
        self.im.paste(window.im.crop((0,0,154,70)).resize((99,37),Image.Resampling.NEAREST),(68,32))
        for x in (101,135): b(x,32,2,37,"#b2947f")
        b(63,71,109,3,LIGHT)
        b(180,24,1,14,INK)
        self.d.polygon([(176,36),(184,36),(190,42),(170,42)],fill="#ac8660")
        b(170,42,21,2,"#eac998");b(177,44,7,2,CREAM)

    def lighting(self):
        if self.period=="day": return
        night=self.night
        lamp_x,lamp_y=(180,45) if self.mode=="work" else (216,48)
        pool_x=132 if self.mode=="work" else 155
        def rgb(s): return ImageColor.getrgb(s)
        shade=rgb("#20283f" if night else "#a26e79")
        amber=rgb("#fec98a" if night else "#ffd0a0")
        @lru_cache(None)
        def tone(color,light,depth):
            t=(.61 if night else .26)+depth*.014
            if not night: color=(min(255,color[0]+15),color[1],int(color[2]*.91))
            base=tuple(c*(1-t)+s*t for c,s in zip(color,shade))
            strength=light*(.045 if night else .030)
            return tuple(round(c*(1-strength)+a*strength) for c,a in zip(base,amber))
        pixels=self.im.load()
        for y in range(26,240):
            for x in range(240):
                # Pixel-stepped penumbra and a low ellipse where the lamplight meets the floor.
                halo=max(0,1-math.hypot((x-lamp_x)/47,(y-lamp_y)/51))
                floor=max(0,1-math.hypot((x-pool_x)/113,(y-150)/40))
                cone=max(0,1-abs(x-(lamp_x-(y-lamp_y)*.36))/(15+max(y-lamp_y,0)*.46)) if y>=lamp_y else 0
                warm=min(15,round(15*max(halo,.78*floor,.59*cone)))
                depth=min(4,int(abs(x-120)/28))
                color=pixels[x,y]
                shaded=tone(color,warm,depth)
                in_window=(68<=x<167 and 32<=y<69) if self.mode=="work" else (25<=x<179 and 44<=y<114)
                if night and in_window and self.weather in ("fog","rain","snow"):
                    # Keep the cool exterior legible against the amber indoor lighting.
                    shaded=tuple((2*c+s)//3 for c,s in zip(color,shaded))
                pixels[x,y]=shaded
        self.box(lamp_x-9,lamp_y-2,19,2,"#ffd392")
        self.box(lamp_x-4,lamp_y,9,2,"#fff1c3")

    def orchard(self):
        b=self.box
        b(0,0,240,240,"#ddedcd");self.sky((0,0,240,105))
        b(0,102,240,138,"#92b37e")
        for y in range(105,186,7):
            for x in range(2+(y%9),240,11):
                self.d.line((x,y,x-1,y-2),fill="#82a47a")
                if (y+x)%4==0: b(x+1,y-2,2,1,"#f9dca1")
        for x,y,s in [(-11,63,60),(16,62,35),(208,55,48),(229,74,57),(39,81,23)]:
            self.tree(x,y,s,"#6e987c","#8bac7f")
        self.oval(33,123,175,41,"#83a679"); self.oval(36,120,170,40,"#bace93")
        for x,y in [(20,147),(35,157),(197,148),(210,138),(53,151),(187,156)]:
            b(x,y+1,1,4,"#6d9675"); b(x-1,y,3,1,CREAM); b(x,y-1,1,3,"#efb284")

    def render(self):
        if self.mode=="work": self.workshop()
        elif self.mode=="wild": self.orchard()
        else: self.room()
        if self.mode!="wild": self.lighting()
        return rgb565_runs(self.im)


def rgb565_runs(image):
    runs=bytearray()
    for (r,g,b),group in itertools.groupby(struct.iter_unpack('3B',image.tobytes())):
        n=sum(1 for _ in group)
        color=(r>>3)<<11|(g>>2)<<5|b>>3
        while n:
            k=min(n,65535); runs.extend(struct.pack("<HH",k,color)); n-=k
    return runs


def write_atlas(path,chunks):
    offset=4*len(chunks)
    offsets=[]
    for chunk in chunks:
        offsets.append(offset);offset+=len(chunk)
    path.write_bytes(struct.pack("<"+"I"*len(offsets),*offsets)+b"".join(chunks))


def furniture():
    """Tables face the player. The colored back of each laptop faces the room."""
    packed=bytearray()
    for wide in (False,True):
        w,h=(87,30) if wide else (65,27)
        for period in ("day","dusk","night"):
            im=Image.new("RGBA",(w,h))
            d=ImageDraw.Draw(im)
            dark,wood,edge,screen,lid={
                "day":("#665253","#ba8669","#f4c997","#697d77","#a1b7a1"),
                "dusk":("#604955","#ba795c","#f3b97f","#786e77","#b7aca4"),
                "night":("#453d50","#996b57","#d9a878","#54666f","#869b9c"),
            }[period]
            top=h-16; cx=w//2
            d.ellipse((3,h-5,w-4,h-1),fill=(53,51,65,58))
            for x in [7,w-11]:
                d.rectangle((x,top+6,x+3,h-3),fill=dark)
                d.line((x+1,top+8,x+1,h-4),fill=wood)
            d.rectangle((3,top+1,w-4,top+8),fill=dark)
            d.rectangle((4,top+2,w-5,top+6),fill=wood)
            d.rectangle((2,top-1,w-3,top+2),fill=edge)
            d.line((2,top+2,w-3,top+2),fill=wood)
            # Coffee, an open notebook, the bevel on the lid and its tiny brass emblem.
            d.rectangle((8,top-7,13,top-2),fill="#f5d7ae")
            d.rectangle((14,top-6,15,top-4),outline=dark)
            d.line((8,top-7,13,top-7),fill="#9c705a")
            d.rectangle((17,top-2,23,top-1),fill="#ead4ad")
            left=cx+5;right=cx+(21 if wide else 17)
            d.polygon([(left-2,top-8),(right,top-8),(right-1,top-2),(left,top-2)],fill=dark)
            d.polygon([(left,top-7),(right-2,top-7),(right-3,top-3),(left+1,top-3)],fill=lid)
            d.line((left+1,top-6,right-3,top-6),fill=screen)
            d.rectangle((left+6,top-5,left+7,top-4),fill="#f5d49c")
            d.line((left-3,top-1,right+1,top-1),fill=dark)
            pixels=list(im.getdata())
            packed.extend(b"".join(struct.pack("<H",(r>>3)<<11|(g>>2)<<5|b>>3) for r,g,b,a in pixels))
            packed.extend(a for r,g,b,a in pixels)
            while len(packed)%4: packed.append(0)
    (ASSETS/"tables.bin").write_bytes(packed)
    alphabet={
        "A":"25755","B":"65656","C":"34443","D":"65556","E":"74647","F":"74644",
        "G":"34553","H":"55755","I":"72227","K":"55655","L":"44447","M":"57755",
        "N":"57775","O":"25552","P":"65644","R":"65655","S":"34216","T":"72222",
        "U":"55557","V":"55552","X":"55255","Y":"55222",
    }
    # Apron patches remain legible in six-seat layouts (each stitch is 2 physical pixels).
    crests=bytearray()
    for label,color in [("CLAUDE","#aa634c"),("CODEX","#46766d"),("GEMINI","#73689b"),("OPENCODE","#657991"),
                        ("OMP","#696482"),("ANTI","#667b59"),("AIDER","#716989"),("CURSOR","#606e81"),
                        ("COPILOT","#647989"),("ORCA","#827669")]:
        im=Image.new("RGBA",(35,9))
        d=ImageDraw.Draw(im)
        length=len(label)*4-1; left=(35-length)//2
        d.rounded_rectangle((left-2,0,left+length+1,8),2,fill=color)
        for j,char in enumerate(label):
            for y,row in enumerate(alphabet[char]):
                for col in range(3):
                    if int(row)&(4>>col): d.point((left+4*j+col,2+y),fill="#fff4dc")
        pixels=list(im.getdata())
        crests.extend(b"".join(struct.pack("<H",(r>>3)<<11|(g>>2)<<5|b>>3) for r,g,b,a in pixels))
        crests.extend(a for r,g,b,a in pixels)
        while len(crests)%4: crests.append(0)
    (ASSETS/"badges.bin").write_bytes(crests)

if __name__=="__main__":
    scenes=[Studio(room,period,weather) for room in ("room","work")
            for period in ("day","dusk","night") for weather in ("clear","cloudy","rain","snow","fog")]
    scenes.append(Studio("wild"))
    write_atlas(ASSETS/"scenery.bin",[s.render() for s in scenes])
    furniture()
