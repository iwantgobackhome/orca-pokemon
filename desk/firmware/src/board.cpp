#include "desk.h"
#include "desk_settings.h"
#include <Arduino_GFX_Library.h>
#include <Wire.h>
#include <esp32s3/rom/cache.h>

static Arduino_SWSPI commands(GFX_NOT_DEFINED,39,48,47,GFX_NOT_DEFINED);
static Arduino_ESP32RGBPanel rgb(18,17,16,21, 11,12,13,14,0, 8,20,3,46,9,10, 4,5,6,7,15,
                                1,10,8,50, 1,10,8,20, 0,12000000);
static Arduino_RGB_Display lcd(480,480,&rgb,0,false,&commands,GFX_NOT_DEFINED,
                                st7701_type9_init_operations,sizeof(st7701_type9_init_operations));
static uint16_t *physical;
alignas(LV_DRAW_BUF_ALIGN) static uint16_t drawBuffer[240*24];
static uint8_t touchAddress;
uint32_t presented=0;
char touchProduct[5]={};

static void flush(lv_display_t *display,const lv_area_t *a,uint8_t *bytes) {
  const uint16_t *in=reinterpret_cast<uint16_t*>(bytes);
  const int w=a->x2-a->x1+1;
  uint32_t expanded[240];
  for (int y=a->y1;y<=a->y2;y++) {
    uint32_t *row=reinterpret_cast<uint32_t*>(physical+2*y*480+2*a->x1);
    for (int x=0;x<w;x++) {
      uint32_t p=*in++;
      uint32_t pair=p|(p<<16);
      expanded[x]=pair;
    }
    memcpy(row,expanded,w*4);memcpy(row+240,expanded,w*4);
    Cache_WriteBack_Addr(reinterpret_cast<uint32_t>(row),w*4);
    Cache_WriteBack_Addr(reinterpret_cast<uint32_t>(row+240),w*4);
  }
  if(lv_display_flush_is_last(display)) presented++;
  lv_display_flush_ready(display);
}

static bool readGT(uint8_t address,uint16_t reg,uint8_t *bytes,int n) {
  Wire.beginTransmission(address);Wire.write(reg>>8);Wire.write(reg&255);
  if(Wire.endTransmission(false) || Wire.requestFrom(address,(uint8_t)n)!=n) return false;
  while(n--) *bytes++=Wire.read();
  return true;
}

void boardInit() {
  pinMode(38,OUTPUT);digitalWrite(38,LOW);
  if(!psramFound() || !lcd.begin()) abort();
  physical=lcd.getFramebuffer();
  lv_init();
  // Six desks can invalidate at once during a layout change. Reserve render-task
  // memory independently of the UART and RGB peripheral's internal RAM.
  // LVGL's TLSF maximum individual pool follows LV_MEM_SIZE.
  for(int i=0;i<6;i++){
    void *pool=ps_malloc(48*1024);
    if(!pool || !lv_mem_add_pool(pool,48*1024))abort();
  }
  lv_tick_set_cb([]() -> uint32_t {return millis();});
  auto *d=lv_display_create(240,240);
  lv_display_set_color_format(d,LV_COLOR_FORMAT_RGB565);
  lv_display_set_buffers(d,drawBuffer,nullptr,sizeof(drawBuffer),LV_DISPLAY_RENDER_MODE_PARTIAL);
  lv_display_set_flush_cb(d,flush);
  Wire.begin(19,45,400000);
  for(uint8_t address:{0x5d,0x14}) if(readGT(address,0x8140,(uint8_t*)touchProduct,4) && touchProduct[0]=='9'){
    touchAddress=address;break;
  }
  initOptions();
}

bool readTouch(int &x,int &y,bool &down){
  static uint32_t next=0;static int lastX=0,lastY=0;
  if(!touchAddress || (int32_t)(millis()-next)<0)return false;
  next=millis()+12;
  uint8_t p[6];if(!readGT(touchAddress,0x814e,p,sizeof(p)) || !(p[0]&0x80))return false;
  Wire.beginTransmission(touchAddress);Wire.write(0x81);Wire.write(0x4e);Wire.write(0);Wire.endTransmission();
  down=(p[0]&15)>0;
  if(down){lastX=(p[2]|(p[3]<<8))/2;lastY=(p[4]|(p[5]<<8))/2;}
  x=lastX;y=lastY;return x<240 && y<240;
}

static uint16_t *slides[2]={};
void saveSlide(int slot){
  if(!slides[slot])slides[slot]=(uint16_t*)ps_malloc(480*240*2);
  if(!slides[slot])abort();
  for(int y=0;y<240;y++)memcpy(slides[slot]+480*y,physical+960*y,960);
}
void drawSlide(int dx){
  const int edge=abs(dx)*2;
  uint16_t row[480];
  for(int y=0;y<240;y++){
    auto *a=slides[0]+480*y,*b=slides[1]+480*y;
    if(dx<0){memcpy(row,a+edge,2*(480-edge));memcpy(row+480-edge,b,2*edge);}
    else {memcpy(row,b+480-edge,2*edge);memcpy(row+edge,a,2*(480-edge));}
    memcpy(physical+960*y,row,960);memcpy(physical+960*y+480,row,960);
  }
  Cache_WriteBack_Addr(reinterpret_cast<uint32_t>(physical),480*480*2);presented++;
}

void screenshot(uint16_t seq,bool small) {
  // Freeze the LVGL task while reading the exact buffer continuously scanned by RGB DMA.
  const size_t side=small?240:480,N=side*side;
  auto colorAt=[&](size_t i){return physical[small?(i/240)*960+(i%240)*2:i];};
  uint16_t *out=(uint16_t*)ps_malloc((N+1)*4);
  if(!out)return;
  size_t used=2;out[0]=side;out[1]=side;
  for(size_t i=0;i<N;) {
    uint16_t c=colorAt(i);size_t start=i++;
    while(i<N && colorAt(i)==c && i-start<65535)i++;
    out[used++]=i-start;out[used++]=c;
  }
  packet(Pixels,seq,out,used*2);free(out);
}
