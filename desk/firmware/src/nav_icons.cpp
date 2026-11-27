#include "desk.h"

// Palette-indexed glyphs share a 13-dot square and a dark outer contour.
// Their masks stay crisp on the panel's 2x physical pixel grid.
static const char glyphs[6][13][14]={
  { // home
    ".............",
    "......o..oo..",
    ".....oro.oo..",
    "....orrrooo..",
    "...orrrrro...",
    "..orrrwrrro..",
    ".oorrwwwrroo.",
    "...owwwwwow..",
    "...owwowwoo..",
    "...owwttwwo..",
    "...owwttwwo..",
    "...ooooooo...",
    "............."
  },
  { // clock
    ".............",
    "....ooooo....",
    "..ootttttoo..",
    "..otwwwwwto..",
    ".otwwwowwwto.",
    ".otwwwowwwto.",
    ".otwwwoowwto.",
    ".otwwwwowwto.",
    ".otwwwwwwwto.",
    "..otwwwwwto..",
    "..ootttttoo..",
    "....ooooo....",
    "............."
  },
  { // laptop
    ".............",
    "..ooooooooo..",
    "..obbbbbbbo..",
    "..obwwbbbbo..",
    "..obbbwbbbo..",
    "..obbwbbbbo..",
    "..obbbwwbbo..",
    "..ooooooooo..",
    ".ottttttttto.",
    "ottttwwwtttto",
    "ooooooooooooo",
    ".............",
    "............."
  },
  { // ball
    ".............",
    "....ooooo....",
    "..oorrrrroo..",
    "..orrwrrrro..",
    ".orrwrrrrrro.",
    ".orrrroorrro.",
    ".ooooowooooo.",
    ".owwwwowwwwo.",
    ".owwwwwwwwwo.",
    "..owwwwwwwo..",
    "..oowwwwwoo..",
    "....ooooo....",
    "............."
  },
  { // book
    ".............",
    "...oooooooo..",
    "..otggggggwo.",
    "..otgwwgggwo.",
    ".ootggggggwo.",
    "..otgwwwggwo.",
    "..otggggggwo.",
    ".ootggggggwo.",
    "..otggggggwo.",
    "..otggggggwo.",
    "..oowwwwwwwo.",
    "...oooooooo..",
    "............."
  },
  { // gear
    ".....ooo.....",
    "..oo.oto.oo..",
    "..otootooto..",
    ".ootttttttoo.",
    "..ottwwwtto..",
    "ooottwowttooo",
    "otttwo.otttto",
    "ooottwowttooo",
    "..ottwwwtto..",
    ".ootttttttoo.",
    "..otootooto..",
    "..oo.oto.oo..",
    ".....ooo....."
  },
};

const lv_image_dsc_t *navIcon(int slot){
  static lv_image_dsc_t images[6]={};
  alignas(4) static uint8_t pixels[6][508];  // RGB565 plane followed by A8.
  auto &d=images[slot];
  if(d.data)return &d;
  auto *colors=reinterpret_cast<uint16_t*>(pixels[slot]);
  auto *alpha=pixels[slot]+13*13*2;
  for(int y=0;y<13;y++)for(int x=0;x<13;x++){
    char c=glyphs[slot][y][x];int i=y*13+x;
    uint32_t rgb=c=='r'?0xd48872:c=='g'?0x92b5a2:c=='b'?0x91bbbd:
                 c=='t'?0xe7bb7d:c=='w'?0xffedcb:0x50464b;
    colors[i]=((rgb>>19)<<11)|(((rgb>>10)&63)<<5)|((rgb>>3)&31);
    alpha[i]=c=='.'?0:255;
  }
  d.header.magic=LV_IMAGE_HEADER_MAGIC;d.header.cf=LV_COLOR_FORMAT_RGB565A8;
  d.header.w=13;d.header.h=13;d.header.stride=26;d.data=pixels[slot];d.data_size=507;
  return &d;
}
