#include "desk.h"
#include "desk_settings.h"
#include "battle_fx.h"
#include "locked_pixels.h"
#include "desk_version.h"
#include <math.h>
#include <time.h>
#include <esp_timer.h>
LV_FONT_DECLARE(desk_small);
LV_FONT_DECLARE(desk_title);
extern "C" const uint8_t sleepy_pixels[];
static lv_image_dsc_t sleeping={};
static const int ink=0x473e45, paper=0xfff3d6, faded=0x75665e, moss=0x426d62, gold=0xe8b66c;
static const int ballColors[]={0xd87c70,0x729aa9,0xbfa14e,0x6eafb4,0xa880ae};
static const char *ballNames[]={"몬스터볼","슈퍼볼","하이퍼볼","퀵볼","마스터볼"};
static JsonDocument model;
static JsonDocument battleView; // Retain the result even if the next host snapshot clears it.
static JsonDocument battleFrom; // Two plates and their HP before a contiguous turn.
static bool battleIntro=false;
static String finishedBattle,beforeBattle;
static uint32_t battleResultUntil;
static String receiptId,receiptLine;
static uint32_t receiptUntil=0;
static lv_obj_t *receiptCard=nullptr;
static String scene="sleep",wildId,pendingId,resultText,lastResult,shownThrow;
static bool hostThrow=false;
static uint32_t entered=0,throwAt=0,revealAt=0,lastAnim=0,lastAsk=0;
static uint16_t actionSeq=0;
static int chosen=0,count=0,lightLevel=0,weatherKind=0;
static bool confirmed=false;
static lv_obj_t *root,*bubble,*bubbleTail,*petNote,*floatMark,*flight,*spark,*wipe,*shine,*mote,*throwCaption,*throwDetail;
static lv_obj_t *wildStars;
static String lastShinyWild;
static uint32_t wildStarsAt;
struct Actor {lv_obj_t *image,*egg,*desk,*badge,*shadow,*tag,*effect,*name; uint16_t key,baseArt,shownKey; int x,y,fromX,fromY,frame,row,shown; uint32_t rowAt,lockSeed; lv_image_dsc_t distorted; uint8_t *pixels; size_t capacity; String id,state; };
static Actor actors[6];
static constexpr int holidayFlakes=24;
static bool christmasRoom=false,christmasPeak=false;
static lv_obj_t *particles[holidayFlakes],*treeBulbs[12],*companionGift;
static lv_obj_t *cherryPetals[5];
static uint32_t layoutAt;
static lv_obj_t *clockFace,*calendar,*love[3],*steam[2],*leaf,*petSpeech;
static int64_t localOrigin=0,lastMinute=-1;
static uint32_t petted=0;
static const char *pages[]={"desk","work","party","today","clock","settings"};
static const int tabs[]={0,4,1,2,3,5};
static int tabIndex(int p){for(int i=0;i<6;i++)if(tabs[i]==p)return i;return 0;}
static int settingsTab=0,slider=-1,minuteOfDay=-1;
static bool panelOff=false,wakePress=false;
static uint32_t touchedAt=0,partyTapAt=0;
static int partyTapped=-1;
static lv_obj_t *segments[4][7],*colon[2],*meridiem,*knob[2],*levels[2],*puffs[6];
static void wakeDisplay(){panelOff=false;touchedAt=millis();dimPanel(minuteOfDay,false);}
static char displayedTime[32]="--:--";
static int page=0,memberDetail=-1;
static String preview,lastWaiting,dismissWild,noticedWild;
static String noticedAmbush,hiddenAmbush;
static TrainerFrame raidTrainer;
static uint32_t raidDeadline;
static lv_obj_t *raidClock;
static int raidSeconds=-1;
static uint32_t holdUntil=0,attentionAt=0,wildAt=0,returnUntil=0;
static lv_obj_t *banner,*bookmark;
static bool quiet=false,frozen=false,pressed=false,swiped=false,dragging=false,snapping=false,preparing=false;
static int startX,startY,fromPage,toPage,direction,offset,lastPainted,snapStart,snapEnd;
static String fromScene,pressScene,pressWild;
static String pressWorker,tappedWorker;
static uint32_t workerTapAt;
static bool pointerInjected;
static uint32_t snapAt,virtualMs=1,captureStart=0,visualOffset=0;
static int64_t captureEpoch=0;
static uint32_t uiNow(){return frozen?virtualMs:millis()+visualOffset;}
static int pageIndex(const String &value){for(int i=0;i<6;i++)if(value==pages[i])return i;return 0;}
static bool manualHold(){return (int32_t)(holdUntil-uiNow())>0;}
static bool hasWild(){return !model["wild"].isNull();}
static void build(bool transition);
static void navigate(int next,bool manual);
static void evaluatePage();


void uiClock(int64_t seconds){
  if(seconds>=1577836800LL && seconds<4102444800LL)
    localOrigin=seconds-esp_timer_get_time()/1000000;
}
static void updateClock(){
  if(!localOrigin)return;
  time_t seconds=frozen?captureEpoch+(virtualMs-captureStart)/1000:localOrigin+esp_timer_get_time()/1000000;
  if(seconds/60==lastMinute)return;
  lastMinute=seconds/60;
  struct tm t;gmtime_r(&seconds,&t);
  christmasPeak=t.tm_mon==11 && (t.tm_mday==24 || t.tm_mday==25);
  char line[40];minuteOfDay=t.tm_hour*60+t.tm_min;
  dimPanel(minuteOfDay,panelOff);
  int hour=options.twelve?(t.tm_hour%12?t.tm_hour%12:12):t.tm_hour;
  snprintf(line,sizeof(line),options.twelve?"%s %d:%02d":"%s%02d:%02d",options.twelve?(t.tm_hour<12?"오전":"오후"):"",hour,t.tm_min);
  if(segments[0][0]){
    const uint8_t mask[]={63,6,91,79,102,109,125,7,127,111};
    int digits[]={hour/10,hour%10,t.tm_min/10,t.tm_min%10};
    for(int i=0;i<4;i++)for(int j=0;j<7;j++){
      bool on=(mask[digits[i]]&(1<<j)) && !(options.twelve && i==0 && hour<10);
      lv_obj_set_style_bg_opa(segments[i][j],on?255:18,0);
    }
    lv_label_set_text(meridiem,options.twelve?(t.tm_hour<12?"오전":"오후"):"");
  }
  strlcpy(displayedTime,line,sizeof(displayedTime));
  if(clockFace)lv_label_set_text(clockFace,line);
  if(calendar){
    const char *days[]={"일","월","화","수","목","금","토"};
    snprintf(line,sizeof(line),"%d월 %d일 (%s)",t.tm_mon+1,t.tm_mday,days[t.tm_wday]);
    lv_label_set_text(calendar,line);
  }
}

static lv_obj_t *box(lv_obj_t *parent,int x,int y,int w,int h,int color,int radius=0) {
  lv_obj_t *o=lv_obj_create(parent);lv_obj_remove_style_all(o);
  lv_obj_set_pos(o,x,y);lv_obj_set_size(o,w,h);lv_obj_set_style_bg_color(o,lv_color_hex(color),0);
  lv_obj_set_style_bg_opa(o,255,0);lv_obj_set_style_radius(o,radius,0);
  lv_obj_remove_flag(o,LV_OBJ_FLAG_SCROLLABLE);lv_obj_remove_flag(o,LV_OBJ_FLAG_CLICKABLE);
  return o;
}
static lv_obj_t *text(lv_obj_t *parent,int x,int y,const String &s,int color=ink,bool title=false,int width=0) {
  lv_obj_t *o=lv_label_create(parent);lv_obj_set_style_text_font(o,title?&desk_title:&desk_small,0);
  lv_obj_set_style_text_color(o,lv_color_hex(color),0);lv_obj_set_style_text_letter_space(o,0,0);
  lv_obj_set_style_text_line_space(o,1,0);if(width)lv_obj_set_width(o,width);
  lv_label_set_text(o,s.c_str());lv_obj_set_pos(o,x,y);return o;
}
static void center(lv_obj_t *o,int cx,int y){lv_obj_set_style_text_align(o,LV_TEXT_ALIGN_CENTER,0);lv_obj_update_layout(o);lv_obj_set_pos(o,cx-lv_obj_get_width(o)/2,y);}
void uiSweep(int duty,int hz){
  static lv_obj_t *card=nullptr;
  if(card){lv_obj_delete(card);card=nullptr;}
  if(duty<0)return;
  card=box(lv_layer_top(),0,0,240,240,paper);
  center(text(card,0,0,"화면 밝기",ink,true),120,32);
  // Large, fixed-contrast seven-segment digits keep each test frame comparable.
  const uint8_t mask[]={63,6,91,79,102,109,125,7,127,111};
  const int sx[]={4,28,28,4,0,0,4},sy[]={0,5,36,62,36,5,31};
  const int digits[]={duty/100,duty/10%10,duty%10};
  for(int i=0;i<3;i++)for(int j=0;j<7;j++){
    bool vertical=j!=0 && j!=3 && j!=6;
    if(mask[digits[i]]&(1<<j))box(card,52+i*51+sx[j],85+sy[j],vertical?7:26,vertical?26:7,ink,1);
  }
  center(text(card,0,0,String(hz)+" Hz   /   255",moss),120,185);
}
static void hide(lv_obj_t *o,bool off){
  if(!o || lv_obj_has_flag(o,LV_OBJ_FLAG_HIDDEN)==off)return;
  if(off)lv_obj_add_flag(o,LV_OBJ_FLAG_HIDDEN);else lv_obj_remove_flag(o,LV_OBJ_FLAG_HIDDEN);
}
static void border(lv_obj_t *o,int color,int width=1){lv_obj_set_style_border_color(o,lv_color_hex(color),0);lv_obj_set_style_border_width(o,width,0);}
static lv_obj_t *imageAt(int x,int y,const lv_image_dsc_t *s=nullptr){
  auto *o=lv_image_create(root);if(s)lv_image_set_src(o,s);lv_obj_set_pos(o,x,y);return o;
}
static lv_obj_t *mark(lv_obj_t *parent,int x,int y,int color) {
  auto *m=box(parent,x,y,7,7,color);lv_obj_set_style_bg_opa(m,0,0);
  box(m,3,0,1,7,color);box(m,0,3,7,1,color);box(m,2,2,3,3,color);return m;
}
static lv_obj_t *ball(lv_obj_t *p,int x,int y,int i,int d) {
  auto *o=box(p,x,y,d,d,ink,d/2);auto *inner=box(o,1,1,d-2,d-2,0xffe9c9,d/2);
  lv_obj_set_style_clip_corner(inner,true,0);
  box(inner,0,0,d-2,d/2-1,ballColors[i]);box(inner,0,d/2-2,d-2,2,ink);
  box(inner,d/2-3,d/2-3,4,4,ink,2);box(inner,d/2-2,d/2-2,2,2,paper,1);return o;
}
static void heart(int x,int y,bool on) {
  // Store the pixel heart as one image. A party card has three hearts and
  // previously made the renderer traverse eighteen separate rectangles.
  static lv_image_dsc_t icon[2]={};
  alignas(4) static uint16_t pixels[2][63];
  int k=on?1:0;
  if(!icon[k].data){
    int c=on?0xc67774:0xd5c3af;
    uint16_t color=((c>>19)<<11)|(((c>>10)&63)<<5)|((c>>3)&31);
    const uint8_t mask[]={54,127,127,62,28,8};
    auto *alpha=(uint8_t*)(pixels[k]+42);
    for(int yy=0;yy<6;yy++)for(int xx=0;xx<7;xx++){
      pixels[k][yy*7+xx]=color;alpha[yy*7+xx]=(mask[yy]&(64>>xx))?255:0;
    }
    auto &d=icon[k];d.header.magic=LV_IMAGE_HEADER_MAGIC;d.header.cf=LV_COLOR_FORMAT_RGB565A8;
    d.header.w=7;d.header.h=6;d.header.stride=14;d.data=(uint8_t*)pixels[k];d.data_size=126;
  }
  imageAt(x,y,&icon[k]);
}
static String weather() {
  String w=model["weather"]|"clear";
  return w=="rain"?"비":w=="snow"?"눈":w=="cloudy"?"흐림":w=="partlyCloudy"?"구름":w=="windy"?"바람":w=="fog"?"안개":"맑음";
}
static String windowCaption(){
  String t=model["time"]|"day";
  return String(t=="night"?"밤":t=="dusk"?"저녁":t=="dawn"?"새벽":"낮")+" · "+(christmasRoom?String("눈"):weather());
}
static int panelColor(){return lightLevel==2?0x35374c:lightLevel==1?0xf0d5b6:paper;}
static int panelInk(){return lightLevel==2?0xf6e7cd:ink;}
static int panelAccent(){return lightLevel==2?0xb9d3c3:moss;}
static void header(const String &name,const String &badge) {
  bool dark=lightLevel==2;
  box(root,0,0,240,28,dark?0x50434b:0xb88866);
  box(root,0,2,240,1,dark?0x77606a:0xe9bb89);box(root,0,26,240,2,dark?0x352f3d:0x956748);
  const int width=102;
  for(int x:{13,width-7}){
    box(root,x,2,4,3,dark?0x342f37:0x7e5944,1);
    box(root,x+1,3,2,6,dark?0xd8b18b:0xebce92);
  }
  auto *sign=box(root,4,8,width,18,dark?0x453e4a:0xffe3b7,3);
  border(sign,dark?0x928074:0xa87956);
  center(text(sign,0,0,name,panelInk()),width/2,2);
  int clockWidth=options.twelve?64:55;
  if(badge.length()){
    int left=width+8,right=scene=="clock"?233:233-clockWidth;
    auto *label=text(root,0,0,badge,dark?0xffe8ce:0x372c2a);
    lv_obj_update_layout(label);
    if(lv_obj_get_width(label)>right-left){
      String compact=badge;compact.replace(" · ","·");lv_label_set_text(label,compact.c_str());
    }
    if(scene=="clock"){
      auto *card=box(root,153,4,81,19,dark?0x614f52:0xebceac,4);
      border(card,dark?0x9f8073:0xa47e60);
      lv_obj_set_parent(label,card);center(label,40,2);
    }else center(label,(left+right)/2,8);
  }
  if(scene=="clock")return;
  auto *caseClock=box(root,236-clockWidth,3,clockWidth,22,dark?0xb88b70:0x896950,3);
  auto *face=box(caseClock,2,2,clockWidth-4,18,dark?0x3c4147:0xefe5c8,2);
  clockFace=text(face,0,options.twelve?2:0,"--:--",dark?0xffdb9b:0x3d4c47,!options.twelve,clockWidth-4);
  lv_obj_set_style_text_align(clockFace,LV_TEXT_ALIGN_CENTER,0);
}
static void foot(int y) {
  box(root,0,y,240,240-y,panelColor());box(root,0,y,240,1,lightLevel==2?0x766b78:0xbc9c82);
  box(root,6,y+6,2,240-y-13,lightLevel==2?0xc99d76:0xd7b795);
}
static lv_obj_t *speech(const String &s,int y,int width){
  const int lineHeight=desk_small.line_height, bubblePaper=lightLevel==2?0xead6b4:paper;
  auto *o=box(root,(240-width)/2,y,width,34,bubblePaper,5);border(o,0xaa917d);
  auto *label=text(o,6,4,s,ink,false,width-14);
  lv_obj_set_style_text_align(label,LV_TEXT_ALIGN_CENTER,0);lv_obj_update_layout(label);
  const int height=lv_obj_get_height(label)>lineHeight?2*lineHeight+1:lineHeight;
  lv_label_set_long_mode(label,LV_LABEL_LONG_DOT);lv_obj_set_height(label,height);
  lv_obj_set_height(o,height+9);
  bubbleTail=box(root,125,y+height+8,6,3,bubblePaper);
  box(bubbleTail,1,2,3,1,0xaa917d);
  return o;
}
static lv_obj_t *groundShadow(int x,int y) {
  auto *shadow=box(root,x-12,y-2,25,5,0x453f4a,3);
  lv_obj_set_style_bg_opa(shadow,58,0);
  return shadow;
}
static const lv_image_dsc_t *lockedFrame(Actor &a,const lv_image_dsc_t &src){
  if(!a.lockSeed)return &src;
  const int w=src.header.w,h=src.header.h,n=w*h;
  if(a.capacity<size_t(n)*3){
    auto *next=(uint8_t*)ps_malloc(n*3);
    if(!next)return &src;
    lv_image_cache_drop(&a.distorted);free(a.pixels);a.pixels=next;a.capacity=n*3;
  }
  lv_image_cache_drop(&a.distorted);
  locked_pixels::draw(reinterpret_cast<const uint16_t*>(src.data),src.data+2*n,
                      reinterpret_cast<uint16_t*>(a.pixels),a.pixels+2*n,w,h,a.lockSeed);
  a.distorted=src;a.distorted.data=a.pixels;return &a.distorted;
}
static uint32_t lockSeed(JsonVariantConst p){return (p["encrypted"]|false)?(p["seed"]|1u):0u;}
static void actor(int i,uint16_t key,int x,int ground,const String &id,const String &state,uint32_t seed=0) {
  auto &a=actors[i];a.lockSeed=seed;a.key=key;a.id=id;a.state=state;a.x=x;a.y=ground;a.frame=-1;a.shown=-1;a.row=0;a.rowAt=uiNow();
  a.shadow=groundShadow(x,ground);a.image=imageAt(x,ground);lv_image_set_antialias(a.image,false);
  if(scene=="battle")a.egg=ball(root,x-6,ground-15,0,14);
  else{
    a.egg=box(root,x-6,ground-15,13,16,0xf3dbaf,7);border(a.egg,0x8d806c);
    box(a.egg,2,6,4,3,0x86a190,1);box(a.egg,7,10,3,2,0x86a190);
  }
  if(christmasRoom && i==0 && key){
    companionGift=imageAt(x,ground,ornamentArt(Ornament::Parcel));
    lv_image_set_pivot(companionGift,0,0);
    if(scene=="clock")lv_image_set_scale(companionGift,192);
    hide(companionGift,true);
  }
}
static String workerLine(String s){
  return s=="waiting-input"?"도와줘!":s=="idle"?"쉬는 중":s=="done"?"해냈어!":s=="failed"?"시무룩":"작업 중";
}
static void workshop(){
  auto list=model["workers"].as<JsonArrayConst>();count=min(6,(int)list.size());
  quiet=count==0; if(quiet)count=1;
  header("작은 작업실",windowCaption());
  int rows=count<=3?1:2;
  for(int i=0;i<count;i++){
    int row=rows==1?0:i/3, cols=rows==1?count:(row==0?3:count-3);
    int col=rows==1?i:i%3;
    int x=(2*col+1)*240/(2*cols),ground=rows==1?143:(row==0?89:177);
    auto v=list[i];String state=v["state"]|"idle";
    actor(i,quiet?(model["restArt"]|0):(v["art"]|0),x,ground,v["id"]|"",state,quiet?lockSeed(model["lead"]):lockSeed(v));
    auto &a=actors[i];
    const auto *table=tableArt(count==1,lightLevel);
    a.desk=imageAt(x-table->header.w/2,ground+13-table->header.h,table);
    a.badge=imageAt(x-17,ground,agentBadge(v["kind"]|""));
    int color=state=="working"?0x507d72:state=="waiting-input"?0xa85f42:state=="failed"?0x76637e:state=="done"?0x5c815d:0x79756b;
    auto *tag=box(root,x-23,ground-(count==1?94:59),46,15,color,4);actors[i].tag=tag;
    center(text(tag,0,0,workerLine(state),0xfff4d7),23,1);
    String displayName=quiet?(model["lead"]["name"]|"친구"):(v["name"]|"알");
    int nameWidth=240/cols-6;
    auto *name=text(root,0,0,displayName,lightLevel==2?0xfff0d9:ink,false,nameWidth);
    lv_label_set_long_mode(name,LV_LABEL_LONG_DOT);lv_obj_set_height(name,desk_small.line_height);center(name,x,ground+15);
    actors[i].name=name;
    if(state=="done")actors[i].effect=mark(root,x+19,ground-36,0xfff4b6);
    if(state=="waiting-input")actors[i].effect=text(root,x+19,ground-41,"?",0x884f47,true);
    if(state=="working")actors[i].effect=box(root,x+20,ground-28,2,4,0x6fa5b5,1);
    if(state=="failed"){
      auto *cloud=box(root,x+12,ground-36,14,8,0);lv_obj_set_style_bg_opa(cloud,0,0);
      box(cloud,0,3,14,4,0x91869b,2);box(cloud,3,1,5,5,0x91869b,2);box(cloud,7,0,5,6,0x91869b,2);
      actors[i].effect=cloud;
    }
  }
  int wait=0,working=0;
  for(auto v:list){String s=v["state"]|"";wait+=s=="waiting-input";working+=s=="working";}
  if(rows==1){foot(188);text(root,14,196,quiet?"오늘은 조용해요":wait?"손을 든 친구가 있어요":working?"타닥타닥, 함께 일하는 중":"다 같이 숨을 고르는 중",panelAccent());}
}
static void idle(bool asleep){
  header(asleep?"달빛 쉼터":christmasRoom?"크리스마스 창가":"창가의 작은 방",asleep?"꿈꾸는 중":windowCaption());
  auto lead=model["lead"].as<JsonObjectConst>();
  count=1;actor(0,asleep?0:(lead["art"]|0),120,160,"lead","",lockSeed(lead));
  if(asleep){lv_image_set_src(actors[0].image,&sleeping);hide(actors[0].egg,true);}
  if(asleep){
    floatMark=text(root,151,97,"zzZ",paper,true);
    foot(182);text(root,15,191,"PC 연결 대기 중",panelInk(),true);text(root,15,215,"다시 만나면 깨워 줘.",panelAccent());auto *gear=box(root,185,207,48,27,0x514a56,5);center(text(gear,0,0,"설정",paper),24,6);
  }else{
    String line=model["line"]|"";
    if(!line.length())line=christmasRoom && !lead.isNull()?"메리 크리스마스!":"첫 친구를 골라 주세요.";
    bubble=speech(line,christmasRoom?119:39,christmasRoom?111:177);
    if(christmasRoom){lv_obj_set_x(bubble,3);lv_obj_set_x(bubbleTail,88);}
    floatMark=text(root,christmasRoom?131:152,99,"Zzz",lightLevel==2?paper:moss,true);hide(floatMark,true);
    foot(176);
    auto *name=text(root,15,179,lead["name"]|"알",panelInk(),true,111);
    lv_label_set_long_mode(name,LV_LABEL_LONG_DOT);lv_obj_set_height(name,desk_title.line_height);
    calendar=text(root,124,181,"",panelAccent(),false,108);
    lv_obj_set_style_text_align(calendar,LV_TEXT_ALIGN_RIGHT,0);
    String level=actors[0].lockSeed?String("Lv.??"):String("레벨 ")+(lead["lv"]|0);text(root,15,199,level,panelAccent());
    static const int levels[]={0,70,100,150,220};
    int affection=lead["love"]|0;for(int i=0;i<5;i++)heart(73+i*9,204,!actors[0].lockSeed && affection>=levels[i]&&!lead.isNull());
    int n=model["research"][1]|0;
    String research="리서치 "+String(model["research"][0]|0)+"/"+String(n);
    auto *label=text(root,0,201,research,lightLevel==2?0xd7c2a8:faded);lv_obj_update_layout(label);lv_obj_set_x(label ,232-lv_obj_get_width(label));
    if(lead["shiny"]|false)spark=mark(root,159,101,0xffe59d);
    petSpeech=box(root,56,47,128,23,paper,5);border(petSpeech,0xb58e78);
    center(text(petSpeech,0,0,actors[0].lockSeed?"…01001…":"네 손은 참 따뜻해!",ink),64,4);hide(petSpeech,true);
    for(int i=0;i<3;i++){
      auto *h=box(root,112,98,8,8,0);lv_obj_set_style_bg_opa(h,0,0);
      const int c=i==1?0xf5ac9a:0xd97478;
      box(h,1,0,2,2,c);box(h,4,0,2,2,c);box(h,0,1,7,3,c);
      box(h,1,4,5,1,c);box(h,2,5,3,1,c);box(h,3,6,1,1,c);love[i]=h;hide(h,true);
    }
    if(!christmasRoom){
      for(int i=0;i<2;i++)steam[i]=box(root,16,161,2,3,lightLevel==2?0xc3aa92:0xe9ddc4,1);
      leaf=box(root,216,124,5,2,lightLevel==2?0x667c68:0x729a71,1);
    }
  }
}
static void ballTray() {
  foot(153);
  for(int i=0;i<5;i++){
    auto *slot=box(root,5+i*47,156,42,24,i==chosen?0xf1d7ab:0xf8e8c9,4);
    border(slot,i==chosen?moss:0xd4bda1,i==chosen?2:1);
    ball(slot,4,6,i,12);String n=String(model["balls"][i]|0);
    text(slot,19,6,n,ink);
  }
  auto *button=box(root,8,185,224,27,moss,4);
  String label=String(ballNames[chosen])+(confirmed?" · 한 번 더 눌러요":" 던지기");
  if(simulated)label=String("모의 · ")+label;
  center(text(button,0,0,label,paper),112,6);
}
static void drawWildStars(lv_event_t *e){
  lv_area_t area;lv_obj_get_coords(wildStars,&area);
  battle::drawShinyBurst(lv_event_get_layer(e),(area.x1+area.x2)/2,(area.y1+area.y2)/2,82,43,uiNow()-wildStarsAt);
}
static void wild(){
  auto w=model["wild"].as<JsonObjectConst>();wildId=String(w["id"]|"");
  bool rare=w["shiny"]|false;header("풀숲의 손님",rare?"이로치 발견":"야생 발견");
  count=1;actor(0,w["art"]|0,120,129,"wild","");
  petNote=text(root,0,0,w["name"]|"손님",ink,true);center(petNote,120,134);
  if(rare){
    if(lastShinyWild!=wildId){lastShinyWild=wildId;wildStarsAt=uiNow();}
    if(uiNow()-wildStarsAt<battle::shinyBurstMs){
      wildStars=box(root,29,47,182,98,0);
      lv_obj_set_style_bg_opa(wildStars,0,0);
      lv_obj_add_event_cb(wildStars,drawWildStars,LV_EVENT_DRAW_MAIN,nullptr);
    }
  }else spark=mark(root,68,78,0xffefb0);
  ballTray();flight=ball(root,35,163,chosen,13);hide(flight,true);
}
static void ambushRoom(){
  auto raid=model["ambush"].as<JsonObjectConst>();
  box(root,0,0,240,30,0x46394f);
  center(text(root,0,0,"어나니머스가 나타났다!",paper),120,7);
  if(loadTrainerFrame(raid["idle"]|-1,raidTrainer))
    imageAt(88+raidTrainer.x,42+raidTrainer.y,&raidTrainer.image);
  auto card=box(root,8,134,224,78,paper,5);border(card,0x85667f);
  const char *rank=raid["tierLabel"]|"";
  center(text(card,0,0,String(*rank?rank:"요원")+" "+(raid["agent"]|"")),112,5);
  bool hasPrize=raid["prize"].is<int>();
  raidClock=text(card,0,22,"",moss,false,hasPrize?112:224);
  lv_obj_set_style_text_align(raidClock,LV_TEXT_ALIGN_CENTER,0);
  raidSeconds=-1;
  if(hasPrize)center(text(card,0,0,String("승리 상금 ")+raid["prize"].as<int>()+"P",moss),168,22);
  center(text(card,0,0,"패널에서 출전 팀을 선택하세요",ink),112,39);
  center(text(card,0,0,String("만료 시 잔액 10% 손실 · 최대 ")+(raid["tollCap"]|150)+"P",faded),112,56);
}
static lv_obj_t *oneLine(lv_obj_t *parent,int x,int y,int width,const String &s,int color){
  auto *label=text(parent,x,y,s,color,false,width);
  lv_label_set_long_mode(label,LV_LABEL_LONG_DOT);
  lv_obj_set_height(label,desk_small.line_height);
  return label;
}
struct FighterPlate { lv_obj_t *card,*name,*level,*balls[3],*fill,*trail,*hp,*owner; int value,maximum,lag; };
static FighterPlate plates[2];
static lv_obj_t *battleBadge,*battlePhase,*gaugeFill,*gaugeNumber;
static lv_obj_t *timerTrack,*timerFill,*timerLabel;
static uint32_t timerUntil;
static int timerLimit,timerSample,shownSeconds;
static int battleOffset;
static void drawBattleTimer(uint32_t now){
  if(!timerTrack)return;
  int seconds=timerLimit?max(0,int32_t(timerUntil-now)+999)/1000:-1;
  if(seconds==shownSeconds)return;
  shownSeconds=seconds;
  hide(timerTrack,seconds<0);
  if(seconds<0){
    lv_label_set_text(timerLabel,battleView["auto"]==true?"자동 전투":"수동 전투");
    lv_obj_set_style_text_color(timerLabel,lv_color_hex(0xe6d6b6),0);
    return;
  }
  int color=seconds<=10?0xff9684:0xa3d6ad;
  lv_label_set_text_fmt(timerLabel,"%s %d초",timerLimit==15?"교체":"선택",seconds);
  lv_obj_set_style_text_color(timerLabel,lv_color_hex(color),0);
  lv_obj_set_style_bg_color(timerFill,lv_color_hex(color),0);
  lv_obj_set_width(timerFill,max(1,74*seconds/timerLimit));hide(timerFill,!seconds);
}
static void fighterCard(int slot,int x,int y){
  auto &p=plates[slot];
  auto *card=box(root,x,y,137,49,paper,4);border(card,0x987c66);
  p.card=card;
  p.name=oneLine(card,6,3,81,"",ink);
  p.level=oneLine(card,87,3,44,"",moss);
  lv_obj_set_style_text_align(p.level,LV_TEXT_ALIGN_RIGHT,0);
  box(card,6,20,123,5,0xd2c6ac,2);
  p.trail=box(card,6,20,123,5,0xe5aa80,2);p.fill=box(card,6,20,123,5,moss,2);
  p.hp=text(card,6,29,"",ink);
  p.owner=oneLine(card,6,46,124,"원래 트레이너: 나",moss);hide(p.owner,true);
  // Remaining team members as three small balls, matching the PC panel.
  for(int i=0;i<3;i++)p.balls[i]=ball(card,97+i*11,31,0,10);
  p.value=p.maximum=p.lag=-1;
}
void battle::slidePlate(int slot,int dx){
  lv_obj_set_x(plates[slot].card,(slot?97:6)+dx);
}
void battle::fighter(int slot,JsonObjectConst f,int remaining){
  auto &a=actors[slot];auto &p=plates[slot];
  uint16_t key=f["art"]|0;
  a.baseArt=f["baseArt"]|0;
  if(key!=a.key){
    lv_image_set_src(a.image,nullptr);a.key=key;a.frame=a.shown=-1;a.rowAt=uiNow();
    hide(a.image,true);
  }
  lv_label_set_text(p.name,f["name"]|"");lv_label_set_text_fmt(p.level,"Lv.%d",f["lv"]|1);
  bool hostage=f["hostage"]|false;
  lv_obj_set_height(p.card,hostage?64:49);hide(p.owner,!hostage);
  for(int i=0;i<3;i++)lv_obj_set_style_opa(p.balls[i],i<remaining?LV_OPA_COVER:LV_OPA_30,0);
}
void battle::health(int slot,int hp,int maximum,int lag){
  auto &p=plates[slot];
  if(p.value!=hp || p.maximum!=maximum){
    lv_label_set_text_fmt(p.hp,"HP %d/%d",hp,maximum);
    lv_obj_set_width(p.fill,max(1,hp*123/maximum));hide(p.fill,!hp);
    int color=hp*4<=maximum?0xc17265:hp*2<=maximum?0xd9a94e:0x619779;
    lv_obj_set_style_bg_color(p.fill,lv_color_hex(color),0);
  }
  if(p.lag!=lag || p.maximum!=maximum){
    lv_obj_set_width(p.trail,max(1,lag*123/maximum));hide(p.trail,!lag);
  }
  p.value=hp;p.maximum=maximum;p.lag=lag;
}
void battle::status(JsonObjectConst b){
  auto phase=b["phase"];
  lv_obj_set_style_bg_color(battleBadge,lv_color_hex(phase=="lost"?0x935856:phase=="won"?0x47755f:0x596b62),0);
  bool intro=phase=="intro" && !battleView["turn"]["events"].size();
  lv_label_set_text(battlePhase,phase=="lost"?"패배":phase=="won"?"승리":phase=="draw"?"무승부":intro?"배틀 시작":"배틀 중");
  int gauge=constrain(b["gauge"]|0,0,100);
  lv_obj_set_width(gaugeFill,max(1,133*gauge/100));hide(gaugeFill,!gauge);
  lv_obj_set_style_bg_color(gaugeFill,lv_color_hex(gauge==100?0xd3a249:0x7493a0),0);
  lv_label_set_text_fmt(gaugeNumber,"%d%%",gauge);
}
void battle::shake(int pixels){
  if(battleOffset==pixels)return;
  battleOffset=pixels;
  for(uint32_t i=0;i<lv_obj_get_child_count(root);i++)
    lv_obj_set_style_translate_x(lv_obj_get_child(root,i),pixels,0);
}
static void battleRoom(){
  auto b=battleView.as<JsonObjectConst>();
  auto *top=box(root,0,0,240,41,0x394c49);
  oneLine(top,8,3,138,b["title"]|"배틀",paper);
  bool friendBattle=b["mode"]=="friend";
  String opponent=friendBattle?"":(b["opponentClass"]|"");
  const char *rank=b["tierLabel"]|"";
  if(b["mode"]=="anonymous" && *rank)opponent=rank;
  if(opponent.length())opponent+=" ";
  opponent+=b["opponentName"]|"";
  auto *name=oneLine(top,8,21,143,opponent,0xe5d4af);
  if(friendBattle)lv_label_set_long_mode(name,LV_LABEL_LONG_SCROLL_CIRCULAR);
  battleBadge=box(top,159,4,74,16,moss,3);
  battlePhase=oneLine(battleBadge,0,1,74,"",paper);
  lv_obj_set_style_text_align(battlePhase,LV_TEXT_ALIGN_CENTER,0);
  timerTrack=nullptr;
  if(friendBattle){
    timerLabel=oneLine(top,159,20,74,"",0xe6d6b6);
    lv_obj_set_style_text_align(timerLabel,LV_TEXT_ALIGN_CENTER,0);
    timerTrack=box(top,159,36,74,3,0x586963,1);
    timerFill=box(timerTrack,0,0,74,3,moss,1);
    shownSeconds=-2;
    drawBattleTimer(uiNow());
  }else center(text(top,0,0,b["auto"]==true?"자동 전투":"수동 전투",0xe6d6b6),196,22);

  count=2;
  actor(0,b["foe"]["art"]|0,187,104,"foe","");
  actor(1,b["ally"]["art"]|0,48,170,"ally","");
  fighterCard(0,6,50);fighterCard(1,97,119);

  auto *log=box(root,0,177,240,63,paper);
  box(log,0,0,240,2,0xa78970);
  text(log,8,4,"필살기",moss);
  box(log,51,9,133,5,0xd2c6ac,2);gaugeFill=box(log,51,9,133,5,moss,2);
  gaugeNumber=oneLine(log,187,4,44,"",moss);lv_obj_set_style_text_align(gaugeNumber,LV_TEXT_ALIGN_RIGHT,0);
  box(log,8,21,224,1,0xdac8a9);
  auto *emphasis=oneLine(log,8,24,224,"",0x934a3b);
  auto *line=oneLine(log,8,43,224,"",ink);
  battleOffset=0;
  battle::mount(root,line,emphasis,b,battleFrom.as<JsonObjectConst>(),battleIntro,uiNow());
}
static void driftPetals(uint32_t age){
  if(!cherryPetals[0])return;
  for(int i=0;i<5;i++){
    int fall=(age/(90+i*7)+i*17)%69;
    int x=30+i*28+fall/4+roundf(3*sinf(fall*.16f+i));
    lv_obj_set_pos(cherryPetals[i],x,44+fall);
  }
}
static lv_obj_t *ornament(Ornament kind,int x,int y){
  return imageAt(x,y,ornamentArt(kind));
}
static void seasonDecor(){
  if(scene!="desk" && scene!="clock")return;
  auto s=model["season"].as<JsonObjectConst>();
  auto event=s["eventId"];
  bool clock=scene=="clock";
  if(christmasRoom){
    // Centres along the star and the four strands drawn in christmas.py.
    static const uint8_t lights[][2]={{199,44},{196,71},{208,77},{188,89},{204,95},{216,96},
      {177,110},{199,116},{220,118},{169,128},{194,133},{217,136}};
    for(int i=0;i<12;i++)treeBulbs[i]=ornament(Ornament::BulbGlow,lights[i][0]-5,lights[i][1]-5);
  }else if(event=="new-year"){
    ornament(Ornament::Fireworks,41,clock?42:62);
    ornament(Ornament::Countdown,191,clock?32:87);
  }else if(event=="seollal"){
    ornament(Ornament::Kite,clock?149:130,clock?41:63);
    ornament(Ornament::LuckPouch,clock?199:187,clock?151:134);
  }else if(event=="cherry-blossom"){
    ornament(Ornament::CherryBough,18,clock?37:61);
    for(auto &p:cherryPetals)p=ornament(Ornament::Petal,0,0);
    driftPetals(0);
  }else if(event=="summer-sea"){
    ornament(Ornament::SwimRing,clock?195:177,clock?149:136);
    ornament(Ornament::Shells,34,clock?165:142);
  }else if(event=="halloween"){
    ornament(Ornament::Bat,45,clock?43:64);
    ornament(Ornament::Bat,113,clock?53:77);
    ornament(Ornament::Pumpkin,clock?194:182,clock?150:133);
  }else if(event=="chuseok"){
    ornament(Ornament::HarvestMoon,128,42);
    ornament(Ornament::Songpyeon,clock?21:31,clock?159:140);
  }else if(event=="chilseok"){
    ornament(Ornament::MilkyWay,40,44);
    ornament(Ornament::MagpieBridge,61,clock?46:83);
    ornament(Ornament::WishStar,4,28);
  }else if(s["season"]=="spring")ornament(Ornament::Blossom,207,104);
  else if(s["season"]=="summer")ornament(Ornament::Sunflower,208,102);
  else if(s["season"]=="autumn")ornament(Ornament::Maple,202,66);
  else if(s["season"]=="winter")ornament(Ornament::Snowflake,160,69);
}
static void windowWeather() {
  if((!christmasRoom && scene!="desk" && scene!="work") || weatherKind<2)return;
  const bool work=scene=="work";
  auto *glass=box(root,christmasRoom?34:work?68:28,christmasRoom?44:work?32:45,
                  christmasRoom?128:work?98:149,christmasRoom?63:work?37:67,0);
  lv_obj_set_style_bg_opa(glass,0,0);
  for(int i=0;i<(christmasRoom?holidayFlakes:6);i++){
    if(christmasRoom){
      const int size=i%4==0?3:i%4==1?1:2;
      particles[i]=box(glass,0,0,size,size,0xfff8e7,size==3?1:0);
      lv_obj_set_style_bg_opa(particles[i],size==1?175:240,0);
      continue;
    }
    int w=weatherKind==4?18+i%3*4:weatherKind==3?2:1;
    int h=weatherKind==2?5:2;
    auto *p=box(glass,0,0,w,h,weatherKind==2?0xc6dbe0:0xf3efdb,weatherKind==4?1:0);
    lv_obj_set_style_bg_opa(p,weatherKind==4?120:235,0);particles[i]=p;
  }
}
static void moveWeather(uint32_t age) {
  if(!particles[0])return;
  if(christmasRoom){
    for(int i=0;i<holidayFlakes;i++){
      const int fall=age/(36+(i%4)*13);
      const int x=((i*67+fall/6)%125),y=(i*19+fall)%65-2;
      const int size=i%4==0?3:i%4==1?1:2;
      // Keep each flake behind the wood between the six panes.
      hide(particles[i],(!christmasPeak && i>=18) || (x+size>38 && x<=40) ||
           (x+size>84 && x<=86) || (y+size>28 && y<=29));
      lv_obj_set_pos(particles[i],x,y);
    }
    for(int i=0;i<12;i++){
      int halfCycle=460+(i%4)*140;
      int triangle=abs(int((age+i*233)%(2*halfCycle))-halfCycle);
      int floor=i==0 && christmasPeak?115:lightLevel==2?65:28;
      lv_obj_set_style_opa(treeBulbs[i],floor+triangle*(255-floor)/halfCycle,0);
    }
    return;
  }
  int w=scene=="work"?98:149,h=scene=="work"?37:67;
  for(int i=0;i<6;i++){
    int step=age/(weatherKind==3?110:weatherKind==4?145:52);
    int x=weatherKind==4?(step+i*31)%(w+23)-21:5+((i*23+w-(step/4)%w)%w);
    int y=weatherKind==4?h/2+(i*7)%(h/2-2):(step+i*17)%(h+6)-4;
    lv_obj_set_pos(particles[i],x,y);
  }
}
static void partyRoom(){
  header("친구들의 마루",windowCaption());
  auto group=model["party"].as<JsonArrayConst>();count=min(6,(int)group.size());
  if(!count){speech("첫 친구를 기다리고 있어요.",82,170);return;}
  for(int i=0;i<count;i++){
    int x=40+80*(i%3), floor=(count<=3?126:90+86*(i/3));
    auto p=group[i];box(root,x-32,floor-5,64,11,lightLevel==2?0x776876:0xd5a68c,5);
    actor(i,p["art"]|0,x,floor,p["name"]|"","party",lockSeed(p));
    auto *card=box(root,x-36,floor+6,72,29,panelColor(),4);
    auto *name=text(card,2,0,p["name"]|"알",panelInk(),false,68);
    lv_label_set_long_mode(name,LV_LABEL_LONG_DOT);lv_obj_set_height(name,desk_small.line_height);
    lv_obj_set_style_text_align(name,LV_TEXT_ALIGN_CENTER,0);
    text(card,6,14,lockSeed(p)?String("Lv.??"):String("Lv.")+String(p["lv"]|1),panelAccent());
    for(int h=0;h<3;h++)heart(x+4+h*8,floor+25,(p["love"]|0)>h*80);
  }
  if(memberDetail>=0 && memberDetail<count){
    auto p=group[memberDetail];auto *card=box(root,21,70,198,81,paper,7);border(card,0xaf886f,2);
    auto *title=text(card,11,8,p["name"]|"친구",ink,true,116);
    lv_label_set_long_mode(title,LV_LABEL_LONG_DOT);lv_obj_set_height(title,desk_title.line_height);
    text(card,11,34,lockSeed(p)?String("Lv.??"):String("레벨 ")+String(p["lv"]|1)+(p["shiny"].as<bool>()?"   ✦ 이로치":"   우리 파티"),moss);
    text(card,11,55,lockSeed(p)?"친밀도 ??":"친밀도",faded);
    if(!lockSeed(p))for(int h=0;h<5;h++)heart(85+h*10,132,(p["love"]|0)>=h*50);
    auto &friendArt=actors[memberDetail];friendArt.x=182;friendArt.y=134;
    lv_obj_move_foreground(friendArt.shadow);lv_obj_move_foreground(friendArt.image);lv_obj_move_foreground(friendArt.egg);
  }
}
static void journal(){
  header("오늘의 수첩",windowCaption());
  box(root,15,34,212,180,0x846e64,5);
  auto *sheet=box(root,12,31,212,180,0xffedc8,5);
  box(sheet,12,4,1,171,0xe0a89c);
  for(int i=0;i<6;i++){box(sheet,3,12+i*29,5,4,0x9e8772,2);box(root,9,44+i*29,9,2,0xb1aaa2,1);}
  calendar=text(sheet,21,8,"",ink,true,140);
  text(sheet,22,30,"오늘의 리서치",moss);
  int coordinates=model["coordinates"]|0;
  if(coordinates)text(sheet,119,30,String("탈취한 좌표 ")+coordinates+"회",moss);
  auto tasks=model["tasks"].as<JsonArrayConst>();
  for(int i=0;i<3;i++){
    auto task=tasks[i];int y=52+i*23,n=task["n"]|0,maxN=task["max"]|0;
    auto *tick=box(sheet,20,y+4,7,7,maxN && n>=maxN?moss:0xfbe4bd,2);border(tick,0x9d9980);
    auto *line=text(sheet,33,y,task["name"]|"기록을 기다리는 중",ink,false,129);
    lv_label_set_long_mode(line,LV_LABEL_LONG_DOT);lv_obj_set_height(line,desk_small.line_height);
    if(maxN)text(sheet,166,y,String(n)+"/"+String(maxN),moss);
    box(sheet,19,y+17,184,1,0xdcccaa);
  }
  text(sheet,21,122,String("잡은 친구 ")+String(model["today"]["catches"]|0)+" · "+String(model["today"]["coins"]|0)+"/"+String(model["today"]["cap"]|500)+"P",ink);
  text(sheet,21,144,model["today"]["hint"]|"작업할 때 풀숲을 살펴봐요.",moss);
  auto *note=text(sheet,21,165,model["today"]["news"]|"",faded,false,184);
  lv_label_set_long_mode(note,LV_LABEL_LONG_DOT);lv_obj_set_height(note,desk_small.line_height);
  bookmark=box(sheet,184,0,11,19,0xc77f71,1);
}
static void clockRoom(){
  header(christmasRoom?"크리스마스 마루":"시계가 있는 마루",windowCaption());
  bool night=lightLevel==2;
  auto group=model["party"].as<JsonArrayConst>();count=min(6,(int)group.size());
  for(int i=0;i<count;i++){
    auto p=group[i];
    int lane=i<3?(christmasRoom?111:77)+i:christmasRoom?205+(i-3)*2:192+(i-3)*8;
    puffs[i]=box(root,0,lane,4,2,night?0xb7a5ae:0xe4c1a0,1);
    actor(i,p["clockArt"]|0,christmasRoom && i<3?43+i*45:41+i%3*78,lane,p["name"]|"","clock",lockSeed(p));
    if(night && i%2==0)actors[i].effect=text(root,24,lane-48,"z",paper);
  }
  // On the holiday mantel the dial sits below the snowy sill and beside the tree.
  const int dialW=christmasRoom?142:170,dialH=christmasRoom?47:58;
  auto *casework=box(root,christmasRoom?6:28,christmasRoom?119:82,dialW+14,dialH+12,
                     christmasRoom?0x395749:night?0x58434a:0xab7659,7);
  border(casework,christmasRoom?0xc69a60:night?0xaa8976:0x8c6653,2);
  auto *dial=box(casework,5,4,dialW,dialH,night?0x333749:0xffefcb,4);
  for(int x:{5,dialW-9}){box(dial,x,5,3,3,night?0x877281:0xd9b998,1);box(dial,x,dialH-8,3,3,night?0x877281:0xd9b998,1);}
  const int right=christmasRoom?13:16,middle=christmasRoom?12:15;
  const int sx[]={0,right,right,0,0,0,0},sy[]={0,2,middle+2,middle*2,middle+2,2,middle};
  const int start=christmasRoom?25:26,step=christmasRoom?20:25,minutes=christmasRoom?81:96;
  for(int i=0;i<4;i++)for(int j=0;j<7;j++){
    const bool vertical=j!=0 && j!=3 && j!=6;
    int x=(i<2?start+i*step:minutes+(i-2)*step)+sx[j];
    segments[i][j]=box(dial,x,(christmasRoom?3:7)+sy[j],vertical?4:right+3,vertical?middle-1:4,night?0xffdda2:0x4d655b,1);
  }
  for(int i=0;i<2;i++)colon[i]=box(dial,christmasRoom?68:81,(christmasRoom?10:17)+i*(middle-1),4,4,night?0xffdda2:moss,1);
  meridiem=text(dial,4,christmasRoom?12:18,"",night?paper:moss);
  calendar=text(dial,0,dialH-17,"",night?0xe6c6a8:faded,false,dialW);
  lv_obj_set_style_text_align(calendar,LV_TEXT_ALIGN_CENTER,0);
  if(christmasRoom)for(int i=3;i<count;i++){
    auto &a=actors[i];
    for(auto *o:{puffs[i],a.shadow,a.image,a.egg,a.effect})if(o)lv_obj_move_foreground(o);
  }
}
static String halfHour(int slot){
  char t[8];snprintf(t,sizeof(t),"%02d:%02d",slot/2,(slot%2)*30);return t;
}
static const int offMinutes[]={0,3,10,30};
static void settingsRoom(){
  header("포케데스크 설정","");
  auto *card=box(root,7,32,226,181,paper,6);border(card,0xb18b72);
  const char *names[]={"조명","생활","정보"};
  for(int i=0;i<3;i++){
    auto *t=box(root,11+i*73,36,70,22,i==settingsTab?moss:0xe7d4b4,4);
    center(text(t,0,0,names[i],i==settingsTab?paper:ink),35,4);
  }
  if(settingsTab==0){
    for(int i=0;i<2;i++){
      int y=i?167:62,value=i?options.nightLevel:options.level;
      text(root,20,y,i?"야간 밝기":"기본 밝기",ink);
      levels[i]=text(root,174,y,String(value)+"%",moss);
      box(root,22,y+23,195,4,0xd0ba9d,2);
      knob[i]=box(root,18+(value-10)*194/90,y+19,10,12,moss,3);
    }
    box(root,13,98,215,1,0xd9c5a6);
    text(root,20,102,"야간 조명",ink);text(root,174,102,options.night?"켜짐":"꺼짐",moss);
    for(int i=0;i<2;i++){
      int x=16+i*108;
      text(root,x+5,125,i?"끝나는 시각":"시작 시각",faded);
      auto *t=box(root,x,142,99,23,0xe5d5b6,4);
      center(text(t,0,0,String("-   ")+halfHour(i?options.end:options.start)+"   +",ink),49,4);
    }
  }else if(settingsTab==1){
    const char *names[]={"자동 장면 이동","돌아올 방","시계 표시","화면 끄기"};
    String values[]={options.automatic?"켜짐":"꺼짐",options.homeClock?"시계 마루":"창가",options.twelve?"오전 / 오후":"24시간",
                      options.timeout?String(offMinutes[options.timeout])+"분 뒤":"안 끔"};
    for(int i=0;i<4;i++){auto *r=box(root,15,63+i*36,210,31,0xf2dfbe,4);text(r,8,7,names[i],ink);text(r,119,7,values[i],moss);}
  }else{
    text(root,22,68,"포케데스크  " DESK_FIRMWARE_VERSION,ink);
    text(root,22,90,String("프로토콜 v")+String(DeskProtocol),faded);
    text(root,22,113,hostConnected()?(simulated?"PC 모의 연결":"PC와 연결됨"):"PC 연결 대기 중",moss);
    text(root,22,136,String("USB   ")+(hostConnected()?linkPort:"-"),ink);
    text(root,22,158,"Guition  480 × 480",faded);text(root,22,180,"설정은 이 기기에 저장해요.",moss);
  }
}
static void setLevel(int index,int x){
  int value=constrain(10+(x-22)*90/194,10,100);
  if(index)options.nightLevel=value;else options.level=value;
  if(levels[index])lv_label_set_text(levels[index],(String(value)+"%").c_str());
  if(knob[index])lv_obj_set_x(knob[index],18+(value-10)*194/90);
  dimPanel(minuteOfDay,false);
}
static void settingsTap(int x,int y){
  if(y>=32 && y<60)settingsTab=constrain(x/80,0,2);
  else if(settingsTab==0){
    if(y>=98 && y<123)options.night=!options.night;
    else if(y>=124 && y<=165){uint8_t &v=x<120?options.start:options.end;v=(v+((x%120)<60?47:1))%48;}
  }else if(settingsTab==1 && y>=62 && y<207){
    switch((y-62)/36){
      case 0:options.automatic=!options.automatic;break;
      case 1:options.homeClock=!options.homeClock;break;
      case 2:options.twelve=!options.twelve;break;
      case 3:options.timeout=(options.timeout+1)%4;break;
    }
  }
  storeOptions();build(false);
}
static void navigation(){
  if(scene=="sleep" || scene=="battle")return;
  auto *rail=box(root,0,218,240,22,panelColor());box(rail,0,0,240,1,0xb39782);
  for(int i=0;i<6;i++){
    int p=tabs[i];bool selected=scene==pages[p];
    int x=40*i;
    if(selected){
      auto *inset=box(rail,x+5,2,30,18,lightLevel==2?0x938476:0xd5bea1,5);
      box(inset,1,1,28,16,lightLevel==2?0x526e68:0x739288,4);
    }
    auto *icon=lv_image_create(rail);lv_image_set_src(icon,navIcon(i));
    lv_obj_set_pos(icon,x+14,4);
    if(p==1 && lastWaiting.length())box(rail,x+29,4,3,3,gold,1);
  }
  if(scene!="ambush" && noticedAmbush.length()){
    banner=box(root,84,29,151,21,0x68506e,5);
    center(text(banner,0,0,"어나니머스의 습격",paper),75,3);
  }else if(scene!="ambush" && scene!="wild" && (hasWild() || (scene!="work" && lastWaiting.length()))){
    banner=box(root,84,29,151,21,hasWild()?0xa26548:0x5b776d,5);
    center(text(banner,0,0,hasWild()?"풀숲에 손님이 왔어!":"도움이 필요한 친구",paper),75,3);
  }
}
static void build(bool transition){
  String ids[6];int xx[6],yy[6],old=count;
  for(int i=0;i<old;i++){ids[i]=actors[i].id;xx[i]=actors[i].x;yy[i]=actors[i].y;}
  battle::reset();lv_obj_clean(root);bubble=bubbleTail=petNote=floatMark=flight=wipe=shine=mote=nullptr;
  raidClock=nullptr;receiptCard=nullptr;
  if(raidTrainer.image.data){lv_image_cache_drop(&raidTrainer.image);raidTrainer=TrainerFrame{};}
  memset(segments,0,sizeof(segments));memset(colon,0,sizeof(colon));memset(knob,0,sizeof(knob));memset(levels,0,sizeof(levels));
  clockFace=calendar=petSpeech=leaf=banner=bookmark=nullptr;memset(love,0,sizeof(love));memset(steam,0,sizeof(steam));
  lastMinute=-1;
  if(transition)petted=0;
  spark=wildStars=nullptr;memset(particles,0,sizeof(particles));count=0;
  memset(cherryPetals,0,sizeof(cherryPetals));
  memset(treeBulbs,0,sizeof(treeBulbs));companionGift=nullptr;
  for(auto &a:actors){if(a.pixels){lv_image_cache_drop(&a.distorted);free(a.pixels);}a=Actor{};}
  String t=model["time"]|"day",w=model["weather"]|"clear";
  bool field=scene=="wild" || scene=="battle" || scene=="ambush";
  christmasRoom=(scene=="desk" || scene=="clock") && model["season"]["eventId"]=="christmas";
  lightLevel=field?0:scene=="sleep"||t=="night"?2:t=="dusk"||t=="dawn"?1:0;
  weatherKind=christmasRoom?3:scene=="sleep"?0:w=="rain"?2:w=="snow"?3:w=="fog"?4:w=="cloudy"||w=="partlyCloudy"?1:0;
  const auto room=christmasRoom?RoomArt::Christmas:field?RoomArt::Field:scene=="work"?RoomArt::Workshop:RoomArt::Window;
  imageAt(0,0,backdrop(room,lightLevel,weatherKind));
  windowWeather();
  seasonDecor();
  if(!christmasRoom && (scene=="work" || scene=="desk" || scene=="party" || scene=="clock")){
    // Dust in the window light stays behind speech, the desks and their occupants.
    const int color=lightLevel==2?0xf9cb8c:0xffefc5;
    shine=mark(root,117,51,color);mote=box(root,100,60,2,2,color);
  }
  if(scene=="ambush")ambushRoom();else if(scene=="battle")battleRoom();else if(scene=="work")workshop();else if(scene=="wild")wild();else if(scene=="party")partyRoom();else if(scene=="today")journal();else if(scene=="clock")clockRoom();else if(scene=="settings")settingsRoom();else idle(scene=="sleep");
  navigation();
  if(scene!="battle" && scene!="sleep" && int32_t(receiptUntil-uiNow())>0){
    receiptCard=box(root,8,150,224,51,paper,6);
    border(receiptCard,moss,2);
    text(receiptCard,6,4,receiptLine,ink,false,208);
  }
  updateClock();
  for(int i=0;i<count;i++){
    auto &a=actors[i];a.fromX=a.x;a.fromY=a.y+(transition?10:6);
    if(!transition)for(int j=0;j<old;j++)if(ids[j]==a.id){a.fromX=xx[j];a.fromY=yy[j];break;}
  }
  if(scene=="party" || scene=="clock"){
    for(int i=0;i<count;i++){actors[i].fromX=actors[i].x;actors[i].fromY=actors[i].y;}
  }
  layoutAt=uiNow();
  if(transition){
    entered=uiNow();wipe=box(root,0,0,240,240,paper);
    if(scene=="battle" && battleIntro){
      box(wipe,0,0,3,240,0xba8c70);box(wipe,5,0,2,240,0xe5cda5);
    }else lv_obj_set_style_bg_opa(wipe,160,0);
  }
}
void uiInit(){
  root=lv_screen_active();lv_obj_remove_style_all(root);lv_obj_remove_flag(root,LV_OBJ_FLAG_SCROLLABLE);
  sleeping.header.magic=LV_IMAGE_HEADER_MAGIC;sleeping.header.cf=LV_COLOR_FORMAT_RGB565A8;
  sleeping.header.w=56;sleeping.header.h=52;sleeping.header.stride=112;sleeping.data=sleepy_pixels;sleeping.data_size=56*52*3;
  build(true);
}
static JsonDocument deferred;
static String desiredPage(){
  if(!battleView.isNull()){
    if(finishedBattle!=(battleView["id"]|"") || (int32_t)(battleResultUntil-uiNow())>0)return "battle";
    battleView.clear();
    battleFrom.clear();
  }
  if(scene=="battle"){
    returnUntil=uiNow()+3000;
    if(beforeBattle=="wild" && hasWild())return "wild";
    if(hasWild())wildAt=uiNow(); // Give the restored page its usual encounter banner.
    if(beforeBattle!="wild")page=pageIndex(beforeBattle);
    return pages[page];
  }
  if(noticedAmbush.length() && noticedAmbush!=hiddenAmbush && (options.automatic || scene=="ambush"))return "ambush";
  if((options.automatic || scene=="wild" || (simulated && preview.length())) && hasWild() && dismissWild!=noticedWild && !(linkMode=="read-only" && preview.length())){
    if(scene=="wild" || uiNow()-wildAt>=1250)return "wild";
    return pages[page];
  }
  if(linkMode=="read-only" && preview.length())return preview;
  if((int32_t)(returnUntil-uiNow())>0)return pages[page];
  if(manualHold()){
    if(options.automatic && lastWaiting.length() && attentionAt && uiNow()-attentionAt>=4500){
      page=1;attentionAt=0;
    }
  }else if(simulated && preview.length())page=pageIndex(preview);
  else if(options.automatic)page=String(model["scene"]|"desk")=="work"?1:(options.homeClock?4:0);
  return pages[page];
}
static void evaluatePage(){
  if(!hostConnected() || scene=="sleep" || dragging || preparing || throwAt || pressed)return;
  String next=desiredPage();
  if(next!=scene){scene=next;memberDetail=-1;chosen=0;confirmed=false;build(true);}
}
static bool updateBattle(JsonObjectConst b){
  String id=b["id"]|"";
  if(!id.length()){
    if(battleView.isNull() || finishedBattle==(battleView["id"]|""))return false;
    battleView.clear();battleFrom.clear();
    return true;
  }
  if(id==finishedBattle)return false;
  bool fresh=id!=(battleView["id"]|"");
  uint64_t seq=b["seq"].as<uint64_t>(),previousSeq=battleView["seq"].as<uint64_t>();
  if(!fresh && seq<previousSeq)return false;
  auto timer=b["timer"];
  int limit=timer["limitSeconds"]|0;
  if(b["mode"]!="friend" || (limit!=15 && limit!=30) || !timer["remainingSeconds"].is<float>())limit=0;
  int sample=lroundf(constrain(timer["remainingSeconds"]|0.f,0.f,float(limit))*1000);
  // Same-sequence clock samples refresh the bar without remounting the turn.
  if(fresh || seq!=previousSeq || limit!=timerLimit || sample!=timerSample){
    timerUntil=uiNow()+sample;
    timerLimit=limit;timerSample=sample;
  }
  if(fresh){
    if(scene!="battle")beforeBattle=dragging?fromScene:scene=="sleep"?desiredPage():scene;
    if(pressed)wakePress=true;
    pressed=swiped=dragging=snapping=false;slider=-1;
    wakeDisplay();
  }else if(seq==previousSeq)return false;
  battleFrom.clear();
  if(!fresh && seq==battleView["seq"].as<uint64_t>()+1 && b["turn"]["seq"]==seq &&
     b["turn"]["events"].is<JsonArrayConst>() && b["turn"]["events"].size()<=(b["mode"]=="anonymous"?24U:16U)){
    for(const char *key:{"ally","foe","allyRemaining","foeRemaining","phase","gauge"})
      battleFrom[key].set(battleView[key]);
  }
  battleIntro=fresh && seq==0 && b["phase"]=="intro";
  lastAsk=millis()-501;
  battleView.set(b);
  if(b["phase"]=="won" || b["phase"]=="lost" || b["phase"]=="draw"){
    finishedBattle=id;
    battleResultUntil=uiNow()+3500;
  }
  return true;
}
static void startThrow(const String &result){
  throwAt=uiNow();pendingId=wildId;resultText=result;lastResult="";revealAt=0;confirmed=false;
  hostThrow=result.length()>0;
  foot(153);ball(root,14,197,chosen,18);
  throwCaption=text(root,40,162,"볼이 흔들려요",ink,true);
  throwDetail=text(root,40,188,"살금살금, 기다리는 중…",moss);
}
void uiState(const JsonDocument &view){
  if(throwAt){
    if(view["battle"].isNull()){deferred.set(view);return;}
    throwAt=revealAt=0;pendingId=resultText=lastResult="";deferred.clear();
  }
  // PC rolls are committed results. Play against the previous wild scene before applying its removal.
  auto roll=view["lastThrow"].as<JsonObjectConst>();
  String rollId=roll["id"]|"",priorWild=model["wild"]["id"]|"";
  if(rollId!=shownThrow){
    shownThrow=rollId;
    int slot=roll["ball"]|-1;
    if(rollId.length() && priorWild.length() && priorWild==(roll["wild"]|"") && slot>=0 && slot<5 &&
       view["battle"].isNull() && !dragging && (scene=="wild" || (options.automatic && dismissWild!=priorWild))){
      pressed=false;scene="wild";chosen=slot;build(false);
      startThrow(roll["result"]|"unknown");deferred.set(view);return;
    }
  }
  String oldScene=scene,oldTime=model["time"]|"",oldWeather=model["weather"]|"";
  model.set(view);
  String receipt=model["keyReceipt"]["id"]|"";
  if(receipt.length() && receipt!=receiptId){
    receiptId=receipt;receiptLine=model["keyReceipt"]["line"]|"복호화 완료!";receiptUntil=uiNow()+3500;
  }
  String raid=model["ambush"]["id"]|"";
  if(raid!=noticedAmbush){noticedAmbush=raid;hiddenAmbush="";if(raid.length())wakeDisplay();}
  raidDeadline=uiNow()+(model["ambush"]["leftMs"]|0U);
  String wait;bool newWait=false;
  for(auto w:model["workers"].as<JsonArrayConst>())if(w["state"]=="waiting-input"){
    String id=String("|")+String(w["id"]|"")+"|";newWait|=lastWaiting.indexOf(id)<0;wait+=id;
  }
  if(newWait){wakeDisplay();attentionAt=uiNow();}else if(!wait.length())attentionAt=0;
  lastWaiting=wait;
  String wild=model["wild"]["id"]|"";
  if(wild!=noticedWild){if(wild.length())wakeDisplay();
    if(!wild.length() && noticedWild.length())returnUntil=uiNow()+3000;
    wildAt=uiNow();noticedWild=wild;dismissWild="";
  }
  String visit=model["visit"]|"";
  if(visit!=preview){preview=visit;holdUntil=returnUntil=0;memberDetail=-1;if(visit.length())page=pageIndex(visit);}
  bool battleChanged=updateBattle(model["battle"].as<JsonObjectConst>());
  if(dragging)return;
  scene=desiredPage();
  if(scene=="battle" && oldScene==scene && !battleChanged)return;
  bool change=oldScene!=scene || oldTime!=(model["time"]|"") || oldWeather!=(model["weather"]|"") ||
    (scene=="wild" && wildId!=wild);
  if(change){chosen=0;confirmed=false;lastResult="";memberDetail=-1;}
  build(change || (battleChanged && battleIntro));
  if(scene=="battle" && battleChanged && finishedBattle==(battleView["id"]|""))
    battleResultUntil=uiNow()+battle::duration()+3500;
}
void uiSleep(){
  pressWorker=tappedWorker="";
  settingsTab=0;slider=-1;pressed=swiped=dragging=snapping=false;holdUntil=attentionAt=returnUntil=0;memberDetail=-1;page=0;
  preview=lastWaiting=dismissWild=noticedWild=shownThrow="";
  noticedAmbush=hiddenAmbush="";
  battleView.clear();battleFrom.clear();beforeBattle=finishedBattle="";battleIntro=false;
  throwAt=revealAt=0;deferred.clear();pendingId=lastResult="";model.clear();
  if(scene!="sleep"){scene="sleep";build(true);}
}
static void navigate(int next,bool manual){
  if(manual)hiddenAmbush=noticedAmbush;
  if(manual){if(next==4 || next==0){options.homeClock=next==4;storeOptions();}holdUntil=uiNow()+120000;attentionAt=0;if(hasWild())dismissWild=noticedWild;}
  page=next;scene=pages[next];memberDetail=-1;build(true);
}
bool uiSliding(){return dragging;}
static String workerAt(int x,int y){
  // Use the displayed sprite (or its egg while loading), including during seat moves.
  for(int i=count-1;i>=0;i--){
    auto &a=actors[i];
    auto *sprite=lv_obj_has_flag(a.image,LV_OBJ_FLAG_HIDDEN)?a.egg:a.image;
    lv_area_t b;lv_obj_get_coords(sprite,&b);
    if(x<b.x1-3 || x>b.x2+3 || y<b.y1-3 || y>b.y2+3)continue;
    if((a.state=="waiting-input" || a.state=="failed") && (model["workers"][i]["focusable"]|false))return a.id;
    break;
  }
  return "";
}
void uiPointer(bool down,int x,int y,bool injected){
  if(wakePress){if(!down)wakePress=false;return;}
  if(down && panelOff){wakeDisplay();wakePress=true;return;}
  if(scene=="battle"){if(down)wakePress=true;return;}
  if(down)touchedAt=millis();
  if(snapping || preparing || throwAt)return;
  if(scene=="sleep"){if(down && x>=180 && y>=199){navigate(5,true);wakePress=true;}return;}
  if(slider>=0){
    if(pointerInjected!=injected)return;
    setLevel(slider,x);
    if(!down){storeOptions();slider=-1;pressed=false;}
    return;
  }
  if(down && !pressed && scene=="settings" && settingsTab==0 && ((y>=60 && y<98)||(y>=166 && y<211))){
    slider=y<98?0:1;pointerInjected=injected;pressed=true;setLevel(slider,x);return;
  }
  if(down && !pressed){
    pressed=true;pointerInjected=injected;pressScene=scene;pressWild=wildId;swiped=false;startX=x;startY=y;
    if(scene=="work" && !injected && linkMode=="live")pressWorker=workerAt(x,y);
    return;
  }
  if(!pressed || pointerInjected!=injected)return;
  const int dx=x-startX,dy=y-startY;
  if(abs(dx)>7 || abs(dy)>8)swiped=true;
  if(hostConnected() && down && !dragging && abs(dx)>9 && abs(dx)>abs(dy)*1.25f){
    direction=dx<0?-1:1;fromPage=page;fromScene=scene;
    toPage=tabs[(tabIndex(page)+(direction<0?1:5))%6];
    lv_refr_now(nullptr);saveSlide(0);
    preparing=true;scene=pages[toPage];memberDetail=-1;build(false);layoutAt=uiNow()-500;
    lastAnim=uiNow()-100;uiStep();lv_refr_now(nullptr);saveSlide(1);preparing=false;
    dragging=true;offset=0;lastPainted=999;
  }
  if(dragging){
    offset=direction*constrain(dx*direction,0,239);
    if(!down){
      snapStart=offset;snapEnd=abs(offset)>=46?direction*240:0;
      snapAt=uiNow();snapping=true;pressed=false;
    }
  }else if(!down){
    pressed=false;if(!swiped && scene==pressScene && (scene!="wild" || pressWild==wildId))uiTap(x,y,injected);
  }
}
void uiResume(){if(frozen)visualOffset=virtualMs-millis();frozen=false;lastAnim=0;pressed=dragging=snapping=false;}
void uiFrame(int dt,bool reset){
  if(!frozen){
    captureStart=virtualMs=uiNow();
    captureEpoch=localOrigin+esp_timer_get_time()/1000000;
    frozen=true;
  }
  if(reset && !dragging && !throwAt){build(true);entered=layoutAt=virtualMs;}
  virtualMs+=dt;lastAnim=virtualMs-33;uiStep();
  if(!dragging)lv_refr_now(nullptr);
}
bool visibleKey(uint16_t key,uint8_t row){
  // Role 7 carries the ally's pre-oriented idle strip on the existing ART wire format.
  if(((key>>12)&7)==7 && row!=0)return false;
  for(int i=0;i<count;i++)if(actors[i].key==key && (actors[i].row==row || actors[i].shown==row))return true;
  // Keep the arriving row in cache while the outgoing fighter finishes its move.
  if(scene=="battle" && row==0){
    for(int i=0;i<count;i++)if(actors[i].baseArt==key)return true;
    for(JsonObjectConst e:battleView["turn"]["events"].as<JsonArrayConst>())
      if((e["incoming"]["art"]|0)==key)return true;
  }
  return false;
}
static void setResult(const String &value){
  lastResult=value;
  String msg=value=="caught"?"잡았어요!":value=="missed"?"앗, 빠져나왔어요":value=="fled"?"풀숲으로 돌아갔어요":value=="stale"?"조우가 바뀌었어요":"PC에서 결과를 확인해요";
  bubble=speech(msg,36,133);
  lv_label_set_text(throwCaption,value=="caught"?"새 친구가 되었어요":value=="missed"?"한 번 더 만나요":"풀숲의 소식");
  lv_label_set_text(throwDetail,value=="caught"?"도감에 만남을 기록했어요.":value=="missed"?"잠시 뒤에 볼을 고를 수 있어요.":"창가에서 다시 기다려요.");
  revealAt=uiNow();
}
void uiResult(uint16_t seq,const char *id,const char *result){
  if(throwAt && actionSeq==seq && pendingId==id && !lastResult.length())resultText=result;
}
bool inRoom(){return scene=="desk";}
void uiTap(int x,int y,bool injected){
  if(scene=="sleep" || scene=="battle")return;
  if(y>=218){if(!hostConnected()){scene="sleep";build(true);}else navigate(tabs[constrain(x/40,0,5)],true);return;}
  if(banner && x>=84 && y>=29 && y<=52){
    if(noticedAmbush.length()){hiddenAmbush="";scene="ambush";build(true);}
    else if(hasWild()){dismissWild="";scene="wild";build(true);}
    else navigate(1,true);
    return;
  }
  if(scene=="settings"){settingsTap(x,y);return;}
  if(scene=="work"){
    if(!injected && linkMode=="live" && pressWorker.length() && pressWorker==workerAt(x,y)){
      JsonDocument doc;doc["session"]=linkSession;doc["mode"]=linkMode;doc["origin"]="gt911";doc["id"]=pressWorker;
      jsonPacket(Focus,++actionSeq,doc);
      tappedWorker=pressWorker;workerTapAt=uiNow();
    }
    pressWorker="";return;
  }
  if(scene=="party"){
    if(memberDetail>=0)memberDetail=-1;
    else if(y>=49 && y<=210){int i=(y<130?0:3)+x/80;if(i<count){memberDetail=i;partyTapped=i;partyTapAt=uiNow();}}
    build(false);return;
  }
  if(inRoom() && actors[0].key){
    lv_area_t bounds;lv_obj_get_coords(actors[0].image,&bounds);
    if(x>=bounds.x1-3 && x<=bounds.x2+3 && y>=bounds.y1-3 && y<=bounds.y2+3)petted=uiNow();
    return;
  }
  if(scene!="wild" || throwAt || linkMode=="read-only" || (injected && !simulated))return;
  if(y>=154 && y<=182){
    int slot=constrain((x-3)/47,0,4);
    if((model["balls"][slot]|0)>0){chosen=slot;confirmed=false;build(false);}
  }else if(y>=184 && y<=216 && (model["balls"][chosen]|0)>0){
    if(chosen==4 && !confirmed){confirmed=true;build(false);return;}
    startThrow("");
    JsonDocument doc;doc["id"]=wildId;doc["ball"]=chosen;
    doc["expectedThrows"]=model["wild"]["throws"]|0;
    doc["timing"]=chosen==4?1:1.5-fabs(0.5*cos((uiNow()-entered)*0.00349));
    doc["origin"]=injected?"injected":"gt911";doc["session"]=linkSession;doc["mode"]=linkMode;
    jsonPacket(Throw,++actionSeq,doc);
  }
}
void uiStats(JsonDocument &d){
  int missing=0;for(int i=0;i<count;i++)if(actors[i].key&&!findSprite(actors[i].key,actors[i].row))missing++;
  lv_mem_monitor_t mem;lv_mem_monitor(&mem);d["lvFree"]=mem.free_size;d["lvLargest"]=mem.free_biggest_size;
  d["scene"]=scene;d["count"]=count;d["missing"]=missing;d["frames"]=presented;d["ms"]=millis();d["touch"]=touchProduct;d["result"]=lastResult;
  if(scene=="battle"){
    d["battlePhase"]=battleView["phase"];d["battleSeq"]=battleView["seq"];
    d["turnMs"]=battle::duration();d["allyHp"]=plates[1].value;d["foeHp"]=plates[0].value;
  }
  d["pwm"]=readBacklightDuty();d["pwmHz"]=readBacklightHz();d["pwmFloor"]=BacklightFloor;
  d["sweep"]=sweepActive();d["level"]=options.level;d["nightLevel"]=options.nightLevel;d["off"]=panelOff;
  d["timeoutMinutes"]=offMinutes[options.timeout];d["inactiveMs"]=millis()-touchedAt;
  if(scene=="settings")d["settingsTab"]=settingsTab;
  d["auto"]=options.automatic;d["homeClock"]=options.homeClock;d["twelve"]=options.twelve;d["freePSRAM"]=ESP.getFreePsram();
  for(int i=0;i<count;i++)d["motion"].add(actors[i].shown);
  d["page"]=page;d["drag"]=dragging;d["detail"]=memberDetail;
  d["clock"]=displayedTime;
  if(inRoom() && count && actors[0].image){
    lv_area_t hit;lv_obj_get_coords(actors[0].image,&hit);
    d["petX"]=(hit.x1+hit.x2)/2;d["petY"]=(hit.y1+hit.y2)/2;
  }
  d["pet"]=inRoom() && petted && uiNow()-petted<2300;
}
void uiStep(){
  uint32_t now=uiNow();
  if(frozen && millis()-lastAsk>170){
    lastAsk=millis();
    for(int i=0;i<count;i++){
      auto &a=actors[i];if(a.key && !findSprite(a.key,a.row)){uint8_t need[]={(uint8_t)a.key,(uint8_t)(a.key>>8),(uint8_t)a.row};packet(Need,0,need,3);}
    }
  }
  if(now-lastAnim<(scene=="battle"?33U:22U))return;
  lastAnim=now;
  if(receiptCard){
    int32_t remaining=int32_t(receiptUntil-now);
    hide(receiptCard,remaining<=0);
    lv_obj_set_style_bg_color(receiptCard,lv_color_hex(remaining>3150 && (remaining/100)%2?0xdaeed0:paper),0);
  }
  if(options.timeout && !panelOff && millis()-touchedAt>=offMinutes[options.timeout]*60000UL){panelOff=true;dimPanel(minuteOfDay,true);}
  if(dragging){
    if(snapping){
      float p=min(1.f,(now-snapAt)/220.f);offset=snapEnd+roundf((snapStart-snapEnd)*powf(1-p,3));
      if(p>=1){dragging=snapping=false;
        if(snapEnd){navigate(toPage,true);if(wipe){lv_obj_delete(wipe);wipe=nullptr;}layoutAt=now-500;}
        else {scene=fromScene;page=fromPage;build(false);}
        lv_refr_now(nullptr);return;
      }
    }
    if(offset!=lastPainted){drawSlide(offset);lastPainted=offset;}
    return;
  }
  evaluatePage();
  updateClock();
  if(raidClock){
    int seconds=max(0,(int32_t)(raidDeadline-now)+999)/1000;
    if(seconds!=raidSeconds){raidSeconds=seconds;lv_label_set_text_fmt(raidClock,"%d:%02d 남음",seconds/60,seconds%60);}
  }
  if(banner){uint32_t t=now-(hasWild()?wildAt:attentionAt);
    lv_obj_set_x(banner,84+int(160*powf(1-min(t,320U)/320.f,2)));}
  if(bookmark){lv_obj_set_height(bookmark,17+roundf(2*sinf(now*.002f)));lv_obj_set_style_bg_opa(bookmark,177+roundf(65*sinf(now*.0031f)),0);}
  uint32_t age=now-entered,la=now-layoutAt;
  const uint32_t petAge=now-petted;
  bool happy=petted && petAge<2300;
  if(leaf){
    for(int i=0;i<2;i++){
      int phase=(age/95+i*8)%21;
      lv_obj_set_pos(steam[i],16+i*2+int(sinf(phase*.6)),165-phase/2);
      hide(steam[i],phase>=16);
    }
    lv_obj_set_pos(leaf,215+roundf(sinf(age*.0018f)),123+int(sinf(age*.0018f)>.65f));
  }
  if(petSpeech){
    hide(petSpeech,!happy);
    for(int i=0;i<3;i++){
      int t=int(petAge)-i*155;
      hide(love[i],!happy || t<0 || t>1650);
      if(happy && t>=0)lv_obj_set_pos(love[i],106+i*12+roundf(3*sinf(t*.004f+i)),109-t/65+i%2*3);
    }
  }
  moveWeather(age);
  if(scene=="battle"){drawBattleTimer(now);battle::step(now);}
  driftPetals(age);
  if(colon[0])for(auto *c:colon)lv_obj_set_style_bg_opa(c,(age/500)%2?72:255,0);
  if(wipe){
    if(age>260){lv_obj_delete(wipe);wipe=nullptr;}
    else if(scene=="battle" && battleIntro)lv_obj_set_x(wipe,age*240/260);
    else lv_obj_set_style_bg_opa(wipe,(260-age)*160/260,0);
  }
  if(shine){
    float phase=age*.0012f;
    const int mid=scene=="work"?117:100;
    const int top=scene=="work"?49:82;
    lv_obj_set_pos(shine,mid+roundf(42*sinf(phase)),top+roundf(8*cosf(phase)));
    lv_obj_set_pos(mote,mid+roundf(36*cosf(phase)),top+8+roundf(5*sinf(phase)));
    if(scene=="party" || scene=="clock")lv_obj_set_style_opa(shine,165+roundf(75*sinf(age*.003f)),0);
  }
  for(int i=0;i<count;i++){
    auto &a=actors[i];
    int px=a.x,py=a.y,row=0;
    if(scene=="battle"){px+=battle::poses[i].dx;py+=battle::poses[i].dy;}
    else if(la<440){float part=1-la/440.f;px+=roundf((a.fromX-a.x)*part*part);py+=roundf((a.fromY-a.y)*part*part);}
    if(scene=="desk"){
      // A lap has two walks separated by a stop to look about. Both motion
      // rows point in the direction of travel, including at the turnaround.
      int t=age%22000,lap=christmasRoom?17:30;
      if(happy)row=4;
      else if((lightLevel==2 && t<14000) || (age>120000 && age%60000<24000))row=6;
      else if(t<1300)row=3;
      else if(t>=1600 && t<5100){row=1;px+=(t-1600)*lap/3500;}
      else if(t>=5100 && t<7300){row=8;px+=lap;}
      else if(t>=7300 && t<10800){row=2;px+=(10800-t)*lap/3500;}
      else if(t>=15500 && t<17700){row=7;py+=(t-15500)*5/2200;}
      else if(t>=17700 && t<19900){row=8;py+=(19900-t)*5/2200;}
      if(floatMark){hide(floatMark,row!=6);lv_obj_set_y(floatMark,97+roundf(2*sinf(age*.002f)));}
    }else if(scene=="clock"){
      // Each friend gets a repeatable route and a different rest interval.
      auto seed=(a.key&2047)*31U+i*83U;
      int leg=2000+seed%2400,pause=650+seed%2150,half=leg+pause;
      int t=(age/(lightLevel==2?2:1)+seed)%(half*2),span=12+seed%16;
      bool moving=t%half<leg,forward=t<half;
      float along=min(1.f,(t%half)/(float)leg);
      px+=roundf(span*((forward?along:1-along)-.5f)*2);
      row=moving?(forward?1:2):((seed+t/half)%3==0?4:3);
      if(lightLevel==2 && i%2==0){row=6;px=a.x;}
      if(a.effect)lv_obj_set_pos(a.effect,px+13,py-(christmasRoom && i>=3?27:39)+roundf(2*sinf(t*.003f)));
      if(row==4)py-=roundf(3*fabsf(sinf(t*.006f)));
      hide(puffs[i],!moving || row==6 || (t/120)%5>1);
      lv_obj_set_pos(puffs[i],px+(forward?-14:12),py-2-(t/160)%3);
    }else if(scene=="work"){
      row=a.state=="waiting-input"?3:a.state=="done"?4:a.state=="failed"?5:a.state=="idle"?6:((age/4200+i)%2?0:8);
    }else if(scene=="party"){
      int t=(age+i*1450)%10000;
      row=(partyTapped==i && age && now-partyTapAt<2100)?4:
          lightLevel==2 && i%2==0?6:t<3000?1:t<4800?3:t<7800?2:i%2?6:8;
      if(i==memberDetail){
        row=now-partyTapAt<2100?4:8;
      }else if(t<3000)px+=t*8/3000;else if(t<4800)px+=8;else if(t<7800)px+=(7800-t)*8/3000;
    }else if(scene=="wild")row=lastResult=="missed"?5:age<1200?4:0;
    if(row!=a.row){a.row=row;a.rowAt=now;}
    Sprite *s=findSprite(a.key,row);
    if(!s && a.baseArt)s=findSprite(a.baseArt,row);
    if(!s && a.shown>=0)s=findSprite(a.key,a.shown);
    const int floorY=py;
    if(scene=="party")py-=roundf(1.4f*sinf(age*.003f+i));
    if(scene=="desk")py-=roundf(1+sin(age*.003));
    if(scene=="desk" && happy && petAge<640)py-=roundf(10*fabsf(sinf(PI*petAge/320.f))*(1-petAge/850.f));
    if(scene=="wild" && age<600){
      px+=int(95*powf(1-age/600.f,2));py-=roundf(12*sinf(PI*age/600.f));
    }
    if(scene=="work"){
      int beat=age+271*i;
      const int tagY=py-(count==1?94:59);
      lv_obj_set_pos(a.tag,px-23,tagY-(a.state=="waiting-input"?abs(int(2*sin(beat*.003))):0));
      const auto *table=tableArt(count==1,lightLevel);
      lv_obj_set_pos(a.desk,px-table->header.w/2,py+13-table->header.h);
      lv_obj_set_pos(a.badge,px-17,py);
      lv_obj_set_pos(a.name,px-lv_obj_get_width(a.name)/2,py+15);
      if(a.state=="working")py-=abs(int(2*sin(beat*.008)));
      else if(a.state=="waiting-input")py-=abs(int(2*sin(beat*.003)));
      else if(a.state=="done")py-=max(0,int(4*sin(beat*.007)))*((beat%2700)<800);
      else if(a.state=="failed")py+=2+int(sin(beat*.0013));
      else py+=4+int(sin(beat*.002));
      uint32_t tapAge=now-workerTapAt;
      if(tapAge<360 && tappedWorker.length() && a.id==tappedWorker)py-=roundf(9*sinf(PI*tapAge/360.f));
      if(a.effect){
        if(a.state=="working"){lv_obj_set_y(a.effect,a.y-30+(beat/100)%5);hide(a.effect,beat%1000>560);}
        if(a.state=="done")hide(a.effect,beat%800>540);
        if(a.state=="waiting-input")lv_obj_set_y(a.effect,a.y-41+int(2*sin(beat*.004)));
      }
    }
    if(scene!="sleep" && s){
      float beat=count>1?((now-a.rowAt+i*127)/90)*.09f:(now-a.rowAt)*.001f;
      float strength=s->sparse?1.f:.55f;
      int sx=256,sy=256,tilt=0;
      if(scene=="battle"){
        auto &pose=battle::poses[i];sx=sy=pose.scale;
        lv_obj_set_style_image_opa(a.image,pose.opacity,0);
        lv_obj_set_style_image_recolor(a.image,lv_color_white(),0);
        lv_obj_set_style_image_recolor_opa(a.image,pose.white,0);
      }
      if(row==1 || row==2 || row==7)py-=roundf(strength*2*fabsf(sinf(beat*8)));
      if(row==3){tilt=roundf(33*strength*sinf(beat*5));py-=roundf(strength*fabsf(sinf(beat*5)));}
      if(row==4){
        float jump=max(0.f,sinf(beat*5));
        py-=roundf(5*strength*jump);sx-=roundf(10*strength*jump);sy+=roundf(12*strength*jump);
      }
      if(row==5 && ((now-a.rowAt)%2000)<480)px+=roundf(2*strength*sinf(beat*28));
      if(row==6){sx+=roundf(4*strength*sinf(beat*1.8f));sy-=roundf(6*strength*sinf(beat*1.8f));}
      if(row==8)py+=roundf(strength*(1+sinf(beat*4)));
      lv_image_set_pivot(a.image,s->images[0].header.w/2,s->images[0].header.h);
      lv_image_set_scale_x(a.image,sx);lv_image_set_scale_y(a.image,sy);lv_image_set_rotation(a.image,tilt);
    }
    if(scene=="sleep"){
      lv_obj_set_pos(a.image,px-28,py-52+int(2*sin(age*.002)));lv_obj_set_y(floatMark,93+int(3*sin(age*.002)));continue;
    }
    bool invisible=scene=="battle" && !battle::poses[i].opacity;
    if(!s){hide(a.image,true);hide(a.egg,invisible);hide(a.shadow,invisible);if(i==0)hide(companionGift,true);lv_obj_set_pos(a.egg,px-6,py-15);continue;}
    int period=0;for(int f=0;f<s->frames;f++)period+=s->delays[f];
    int phase=((now-a.rowAt)+i*180)%period,f=0;
    while(f+1<s->frames && phase>=s->delays[f])phase-=s->delays[f++];
    if(f!=a.frame || a.shown!=s->row || a.shownKey!=s->key){
      lv_image_set_src(a.image,lockedFrame(a,s->images[f]));lv_obj_invalidate(a.image);
      a.frame=f;a.shown=s->row;a.shownKey=s->key;
    }
    hide(a.egg,true);hide(a.image,invisible || (throwAt && now-throwAt>440 && lastResult!="missed"));
    if(scene=="work"){px-=count==1?9:6;py+=count==1?2:3;}
    int left=px-s->images[f].header.w/2;
    int top=py-s->footY[f];
    lv_obj_set_pos(a.image,left,top);
    if(i==0 && companionGift){
      const int paw=left+s->footX[f]+constrain(int(s->images[f].header.w)/4,3,14)-4;
      lv_obj_set_pos(companionGift,paw,py-(scene=="clock"?10:14));
      hide(companionGift,false);
    }
    const int shadowWidth=constrain(s->images[f].header.w/2-max(0,floorY-py)*2,12,33);
    lv_obj_set_width(a.shadow,shadowWidth);
    lv_obj_set_pos(a.shadow,left+s->footX[f]-shadowWidth/2,floorY-2);
    hide(a.shadow,invisible || (scene=="wild" && throwAt && now-throwAt>440));
  }
  if(millis()-lastAsk>500){
    lastAsk=millis();
    for(int i=0;i<count;i++){
      auto &a=actors[i];
      if(a.key && !findSprite(a.key,a.row)){uint8_t need[]={(uint8_t)a.key,(uint8_t)(a.key>>8),(uint8_t)a.row};packet(Need,0,need,3);}
    }
    if(scene=="battle")for(JsonObjectConst e:battleView["turn"]["events"].as<JsonArrayConst>()){
      int key=e["incoming"]["art"]|0;
      if(key && key!=actors[0].key && key!=actors[1].key && !findSprite(key,0)){
        uint8_t need[]={(uint8_t)key,(uint8_t)(key>>8),0};packet(Need,0,need,3);
      }
    }
  }
  if(scene=="desk" && bubble){
    const uint32_t phase=age%22000;
    bool silent=happy || phase>7600 || (actors[0].row==6 && (!christmasRoom || phase>3500));
    hide(bubble,silent);hide(bubbleTail,silent);
  }
  if(spark)hide(spark,(age/180)%5==0);
  if(wildStars){
    if(now-wildStarsAt>=battle::shinyBurstMs){lv_obj_delete(wildStars);wildStars=nullptr;}
    else lv_obj_invalidate(wildStars);
  }
  if(throwAt){
    uint32_t t=now-throwAt;float p=min(1.f,t/500.f);
    hide(flight,false);lv_obj_set_pos(flight,36+int(78*p)+(t>500?int(3*sin(t*.035)):0),162-int(26*p+67*sinf(p*PI)));
    if(!revealAt && t>1050 && (resultText.length() || t>14000))setResult(resultText.length()?resultText:String("unknown"));
    if(revealAt && uiNow()-revealAt>(hostThrow?1400u:3900u)){
      throwAt=revealAt=0;pendingId="";lastResult="";resultText="";
      if(!deferred.isNull()){JsonDocument next;next.set(deferred);deferred.clear();uiState(next);}else build(false);
    }
  }
}
