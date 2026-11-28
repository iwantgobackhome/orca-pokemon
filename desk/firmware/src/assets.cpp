#include "desk.h"
#include <algorithm>

static Sprite cache[32];
static uint16_t word(const uint8_t *p){return p[0]|(p[1]<<8);}
Sprite *findSprite(uint16_t key,uint8_t row){
  if(key)for(auto &s:cache)if(s.key==key && s.row==row){s.used=millis();return &s;}
  return nullptr;
}
bool cacheSprite(const uint8_t *p,size_t n){
  if(n<6)return false;
  const uint16_t key=word(p);
  int w=p[2],h=p[3],frames=p[4],row=p[5]&127;
  const bool sparse=p[5]&128;
  if(!visibleKey(key,row) || findSprite(key,row) || !w || !h || w>80 || h>80 || !frames || frames>8 || row>8)return false;
  Sprite *slot=nullptr;
  for(auto &s:cache){
    if(!s.key){slot=&s;break;}
    if(!visibleKey(s.key,s.row) && (!slot || (int32_t)(s.used-slot->used)<0))slot=&s;
  }
  if(!slot)return false;
  const int count=w*h;
  // Give every frame a word-aligned RGB565 plane, followed by its A8 plane.
  const size_t stride=(3*count+3)&~3;
  uint8_t *block=(uint8_t*)ps_malloc(stride*frames);
  if(!block)return false;
  const uint8_t *end=p+n;p+=6;
  Sprite next;next.frames=frames;next.pixels=block;next.key=key;next.row=row;next.sparse=sparse;next.used=millis();
  for(int f=0;f<frames;f++){
    if(end-p<2){free(block);return false;}
    next.delays[f]=max((uint16_t)40,word(p));p+=2;
    uint8_t *base=block+stride*f,*alpha=base+count*2;
    uint16_t *colors=(uint16_t*)base;
    int filled=0;
    while(filled<count){
      if(end-p<4 || !p[0] || filled+p[0]>count){free(block);return false;}
      uint16_t color=word(p+1);int stop=filled+p[0];
      while(filled<stop){colors[filled]=color;alpha[filled++]=p[3];}
      p+=4;
    }
    // The same canvas includes transparent rows beneath the feet in raised poses.
    int bottom=h-1;
    while(bottom>0 && std::none_of(alpha+bottom*w,alpha+(bottom+1)*w,[](uint8_t v){return v>=96;}))bottom--;
    int sum=0,visible=0;
    for(int y=max(0,bottom-3);y<=bottom;y++)for(int x=0;x<w;x++)if(alpha[y*w+x]>=96){sum+=x;visible++;}
    next.footX[f]=visible?sum/visible:w/2;next.footY[f]=bottom+1;
    auto &d=next.images[f];
    d.header.magic=LV_IMAGE_HEADER_MAGIC;d.header.cf=LV_COLOR_FORMAT_RGB565A8;
    d.header.w=w;d.header.h=h;d.header.stride=w*2;d.data=base;d.data_size=count*3;
  }
  if(p!=end){free(block);return false;}
  for(int f=0;f<slot->frames;f++)lv_image_cache_drop(&slot->images[f]);
  free(slot->pixels);*slot=next;return true;
}
extern "C" {
  extern const uint32_t scenery_atlas[],christmas_atlas[];
  extern const uint8_t table_pixels[],badge_pixels[];
}
const lv_image_dsc_t *backdrop(RoomArt room,int light,int weather) {
  static uint16_t *buf=nullptr;
  static lv_image_dsc_t desc={};
  if(!buf)buf=(uint16_t*)ps_malloc(240*240*2);
  if(!buf)abort();
  const auto *atlas=room==RoomArt::Christmas?christmas_atlas:scenery_atlas;
  const int index=room==RoomArt::Christmas?light:room==RoomArt::Field?30:
                  (room==RoomArt::Workshop?15:0)+light*5+weather;
  static const uint32_t *previousAtlas=nullptr;
  static int previous=-1;
  if(previous==index && previousAtlas==atlas)return &desc;
  previous=index;previousAtlas=atlas;
  const auto *p=reinterpret_cast<const uint16_t*>(reinterpret_cast<const uint8_t*>(atlas)+atlas[index]);
  int i=0;
  while(i<240*240){int n=*p++;uint16_t color=*p++;while(n--)buf[i++]=color;}
  lv_image_cache_drop(&desc);
  desc.header.magic=LV_IMAGE_HEADER_MAGIC;desc.header.cf=LV_COLOR_FORMAT_RGB565;
  desc.header.w=240;desc.header.h=240;desc.header.stride=480;desc.data=(uint8_t*)buf;desc.data_size=115200;
  return &desc;
}
static void fixedImage(lv_image_dsc_t &d,int w,int h,const uint8_t *data) {
  d.header.magic=LV_IMAGE_HEADER_MAGIC;d.header.cf=LV_COLOR_FORMAT_RGB565A8;
  d.header.w=w;d.header.h=h;d.header.stride=w*2;d.data=data;d.data_size=w*h*3;
}
extern "C" const uint8_t trainer_pixels[];
bool loadTrainerFrame(int index,TrainerFrame &frame) {
  static constexpr struct { uint32_t offset; uint8_t x,y; } frames[]={
#include "trainer_frames.inc"
  };
  if(index<0 || index>=int(sizeof(frames)/sizeof(frames[0])))return false;
  const auto &f=frames[index];
  const uint8_t *p=trainer_pixels+f.offset;
  fixedImage(frame.image,p[0],p[1],p+4);
  frame.x=f.x;frame.y=f.y;
  return true;
}
const lv_image_dsc_t *tableArt(bool wide,int light) {
  static lv_image_dsc_t images[6]={};
  auto &d=images[(wide?3:0)+light];
  if(!d.data){
    const int w=wide?87:65,h=wide?30:27,smallStride=(65*27*3+3)&~3;
    const int offset=(wide?smallStride*3:0)+light*((w*h*3+3)&~3);
    fixedImage(d,w,h,table_pixels+offset);
  }
  return &d;
}
extern "C" const uint8_t ornament_pixels[];
const lv_image_dsc_t *ornamentArt(Ornament kind) {
  static lv_image_dsc_t images[static_cast<int>(Ornament::Count)]={};
  if(!images[0].data){
    const uint8_t *p=ornament_pixels;
    for(auto &image:images){
      int w=p[0],h=p[1];p+=4;
      fixedImage(image,w,h,p);
      p+=(w*h*3+3)&~3;
    }
  }
  return &images[static_cast<int>(kind)];
}
const lv_image_dsc_t *agentBadge(const char *kind) {
  static const char *names[]={"claude","codex","gemini","opencode","omp","antigravity","aider","cursor","copilot"};
  static lv_image_dsc_t images[10]={};
  int i=0;while(i<9 && strcmp(names[i],kind))i++;
  if(!images[i].data)fixedImage(images[i],35,9,badge_pixels+i*((35*9*3+3)&~3));
  return &images[i];
}
