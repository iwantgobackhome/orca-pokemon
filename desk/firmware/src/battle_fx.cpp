#include "battle_fx.h"
#include <math.h>

LV_FONT_DECLARE(desk_small);
namespace battle {
Pose poses[2];
namespace {
enum Kind { Idle, Intro, Attack, Ultimate, Guard, Endure, Switch, Faint, Won, Lost, Caption, Form };
enum Shape { Ember, Bubble, Leaf, Bolt, Shard, Ring, Slash, Star };
struct TypeArt { const char *type; Shape shape; int color,light; };
constexpr TypeArt types[]={
  {"normal",Star,0x976e58,0xffdfa0},{"fighting",Star,0xaf5143,0xffc471},
  {"fire",Ember,0xc75340,0xffca68},{"water",Bubble,0x457baf,0xa0edee},
  {"poison",Bubble,0x904da3,0xf1a9dc},{"bug",Bubble,0x678144,0xd7ed88},
  {"grass",Leaf,0x497e54,0xb9e487},{"flying",Leaf,0x608caa,0xd7f1ec},
  {"dragon",Leaf,0x6362ab,0xadd7ff},{"electric",Bolt,0xb77a37,0xffec79},
  {"ice",Shard,0x539ba9,0xe1ffff},{"rock",Shard,0x917554,0xecd197},
  {"ground",Shard,0xb28154,0xffdb9c},{"steel",Shard,0x747f8e,0xe3eff3},
  {"psychic",Ring,0xb65587,0xffc3e7},{"fairy",Ring,0xbd7898,0xffdfeb},
  {"ghost",Slash,0x5c487c,0xc5abe9},{"dark",Slash,0x534859,0xc295ae}
};
const TypeArt *art=types;
constexpr int ink=0x453e49,cream=0xfff2d4,gold=0xffcf72;
constexpr int xAnchor[]={187,48},yAnchor[]={80,145};
const char *const sides[]={"foe","ally"},*const counts[]={"foeRemaining","allyRemaining"};
struct Unit { int hp,maximum,remaining; bool fallen; JsonObjectConst member; };
Unit units[2];
lv_obj_t *overlay,*caption,*callout;
JsonObjectConst snapshot,event;
JsonArrayConst queue;
uint32_t start,total,weight,weightPassed;
uint32_t introDuration;
int index,side,hpBefore,captionBytes;
bool switched,settled;
bool shining[2];
uint32_t shinyAt[2];
TrainerFrame trainers[3]; // Idle, throw and result share immutable, flash-backed pixel planes.
bool hasTrainer,resultStarted,resultEntered;
uint32_t resultAt,stepTime;
int trainerPose=-1,trainerX;
Kind kind=Idle;
float progress;
char damageText[16],bannerText[160];
const char *message="";

Kind eventKind(JsonObjectConst e){
  const char *name=e["kind"]|"";
  if(!strcmp(name,"form"))return Form;
  const char *const names[]={"attack","ultimate","guard","endure","switch","faint","won","lost"};
  for(int i=0;i<8;i++)if(!strcmp(name,names[i]))return static_cast<Kind>(Attack+i);
  return Caption;
}
int dwell(Kind k){
  switch(k){
    case Attack:return 1040;
    case Ultimate:return 1570;
    case Won:case Lost:return 850;
    case Switch:return 740;
    case Faint:return 570;
    default:return 640;
  }
}
float portion(float t,float lo,float hi){return constrain((t-lo)/(hi-lo),0.f,1.f);}
int mix(int a,int b,float p){return a+lroundf((b-a)*p);}
void loadUnit(int slot,JsonObjectConst f,int remaining){
  auto &u=units[slot];
  u.maximum=max(1,f["maxHp"]|1);u.hp=constrain(f["hp"]|0,0,u.maximum);
  u.remaining=remaining;u.fallen=u.hp==0;u.member=f;
  fighter(slot,f,remaining);
  health(slot,u.hp,u.maximum,u.hp);
}
void sync(JsonObjectConst b){
  for(int s=0;s<2;s++)loadUnit(s,b[sides[s]],b[counts[s]]|0);
  status(b);
}
void startCaption(const char *line){
  message=line;captionBytes=-1;lv_label_set_long_mode(caption,LV_LABEL_LONG_CLIP);
  lv_obj_set_style_text_align(caption,LV_TEXT_ALIGN_LEFT,0);
}
void typeCaption(float p){
  // The bridge caps lines at 96 Unicode scalars. Keep the newest glyph in view.
  const int len=min(384,(int)strlen(message));
  int bytes=mix(0,len,portion(p,0,.50f));
  while(bytes>0 && (message[bytes]&0xc0)==0x80)--bytes;
  if(bytes==captionBytes)return;
  captionBytes=bytes;
  char buf[385];memcpy(buf,message,bytes);buf[bytes]=0;
  const char *visible=buf;
  while(*visible && lv_text_get_width(visible,strlen(visible),&desk_small,0)>224){
    do{++visible;}while((*visible&0xc0)==0x80);
  }
  lv_label_set_text(caption,visible);
}
void beginEvent(){
  event=queue[index].as<JsonObjectConst>(); kind=eventKind(event);
  side=event["side"]=="ally"?1:0;hpBefore=units[1-side].hp;switched=false;
  if(kind==Switch || kind==Faint)shining[side]=false;
  const char *type=event["moveType"]|"normal";art=types;
  for(const auto &entry:types)if(!strcmp(type,entry.type)){art=&entry;break;}
  snprintf(damageText,sizeof(damageText),"-%d",event["damage"]|0);
  snprintf(bannerText,sizeof(bannerText),"%s의 필살기!",units[side].member["name"]|"");
  if(kind==Won || kind==Lost){
    status(snapshot);resultStarted=true;resultAt=stepTime;
  }
  startCaption(event["line"]|"");lv_label_set_text(callout,"");
}
void incoming(){
  auto f=event["incoming"].as<JsonObjectConst>();
  if(!switched && !f.isNull()){
    loadUnit(side,f,units[side].remaining);switched=true;
    shining[side]=kind!=Form && (f["shiny"] | bool((f["art"]|0)&2048)) && event["evolved"]!=true;
    shinyAt[side]=stepTime;
  }
}
void finishEvent(){
  if(kind==Attack || kind==Ultimate){
    auto &u=units[1-side];u.hp=max(0,hpBefore-(event["damage"]|0));
    health(1-side,u.hp,u.maximum,u.hp);
  }else if(kind==Switch || kind==Form)incoming();
  else if(kind==Faint){
    auto &u=units[side];u.fallen=true;u.remaining=max(0,u.remaining-1);
    fighter(side,u.member,u.remaining);
  }
}
void setCallout(const char *s){
  if(strcmp(lv_label_get_text(callout),s))lv_label_set_text(callout,s);
}
void motion(float p){
  if(kind==Caption && event["kind"]=="rescued"){
    poses[0].white=uint8_t(190*(1-p));poses[0].dx=p<.5f?int(sinf(p*36)*3):0;
    setCallout("복호화 완료!");return;
  }
  auto &actor=poses[side],&target=poses[1-side];
  int offset=0;
  if(kind==Intro){
    if(hasTrainer){
      trainerPose=p<.47f?0:1;
      trainerX=mix(275,106,portion(p,.08f,.24f))+mix(0,-145,portion(p,.66f,.79f));
    }
    for(int i=0;i<2;i++){
      const float open=hasTrainer?(i?portion(p,.82f,.97f):portion(p,.56f,.70f)):
                                  portion(p,.24f+i*.23f,.59f+i*.23f);
      float plate=hasTrainer?(i?portion(p,.84f,.99f):portion(p,.78f,.90f)):open;
      slidePlate(i,mix(i?145:-145,0,plate));
      poses[i].scale=mix(24,256,open);poses[i].opacity=mix(0,255,open);
      poses[i].dy=-lroundf(9*sinf(PI*open));poses[i].white=mix(220,0,open);
    }
  }else if(kind==Attack || kind==Ultimate){
    bool special=kind==Ultimate;
    float strike=special?portion(p,.31f,1):p;
    float thrust=sinf(PI*portion(strike,0,.48f));
    int dir=side?1:-1;
    actor.dx=dir*lroundf(25*thrust);actor.dy=-dir*lroundf(10*thrust);
    float impact=portion(strike,.42f,.80f);
    float jolt=sinf(impact*PI*6)*(1-impact);
    target.dx=lroundf(6*jolt);target.white=impact>0 && impact<1 && sinf(impact*PI*4)>0?220:0;
    const float effect=event["effectiveness"]|1.f;
    if(effect>1 || special)offset=lroundf((special?6:3)*jolt);
    auto &u=units[1-side];
    int after=max(0,hpBefore-(event["damage"]|0));
    health(1-side,mix(hpBefore,after,portion(strike,.52f,.83f)),u.maximum,
           mix(hpBefore,after,portion(strike,.68f,.98f)));
    if(strike>=.43f){
      bool crit=event["critical"]|false;
      setCallout(effect>1?(crit?"급소!  효과가 굉장했다!":"효과가 굉장했다!"):
        effect<1?(crit?"급소!  효과가 별로인 듯하다…":"효과가 별로인 듯하다…"):crit?"급소!":"");
    }
  }else if(kind==Form){
    // Switch the Mega silhouette at the crest of the existing form flash.
    if(!event["incoming"]["baseArt"] || p>=.24f)incoming();
    actor.white=lroundf(205*sinf(PI*portion(p,0,.48f)));
  }else if(kind==Switch){
    if(p>=.48f)incoming();
    float size=p<.48f?1-portion(p,.03f,.43f):portion(p,.50f,.91f);
    actor.scale=mix(16,256,size);actor.opacity=units[side].fallen?0:mix(0,255,size);
    actor.white=mix(220,0,size);
  }else if(kind==Faint){
    actor.dy=mix(0,23,p*p);actor.opacity=mix(255,0,portion(p,.12f,.94f));
  }else if(kind==Guard || kind==Endure){
    setCallout(kind==Guard?"방어!":"HP 1로 버텼다!");
    actor.dy=-lroundf(3*sinf(p*PI));actor.white=lroundf(68*sinf(p*PI));
  }else if(kind==Won || kind==Lost){
    setCallout(kind==Won?"배틀 승리!":"배틀 종료");
  }
  shake(offset);
}

// One LVGL draw object paints the field. Particles never allocate scene objects.
struct Canvas {
  lv_layer_t *layer; int ox,oy;
  void rect(int x,int y,int w,int h,int color,int radius=0,int alpha=255,int stroke=0){
    if(w<=0 || h<=0)return;
    lv_area_t a={ox+x,oy+y,ox+x+w-1,oy+y+h-1};
    lv_draw_rect_dsc_t d;lv_draw_rect_dsc_init(&d);d.radius=radius;
    d.bg_color=lv_color_hex(color);d.bg_opa=stroke?0:alpha;
    if(stroke){d.border_width=stroke;d.border_color=d.bg_color;d.border_opa=alpha;}
    lv_draw_rect(layer,&d,&a);
  }
  void line(int x,int y,int xx,int yy,int color,int width=2){
    lv_draw_line_dsc_t d;lv_draw_line_dsc_init(&d);
    d.p1.x=ox+x;d.p1.y=oy+y;d.p2.x=ox+xx;d.p2.y=oy+yy;d.color=lv_color_hex(color);d.width=width;
    lv_draw_line(layer,&d);
  }
  void tri(int x,int y,int xx,int yy,int xxx,int yyy,int color){
    lv_draw_triangle_dsc_t d;lv_draw_triangle_dsc_init(&d);
    d.p[0].x=ox+x;d.p[0].y=oy+y;d.p[1].x=ox+xx;d.p[1].y=oy+yy;d.p[2].x=ox+xxx;d.p[2].y=oy+yyy;
    d.bg_color=lv_color_hex(color);lv_draw_triangle(layer,&d);
  }
  void label(int x,int y,int w,const char *s,int color){
    lv_draw_label_dsc_t d;lv_draw_label_dsc_init(&d);d.font=&desk_small;d.text=s;
    d.color=lv_color_hex(color);d.align=LV_TEXT_ALIGN_CENTER;
    lv_area_t a={ox+x,oy+y,ox+x+w-1,oy+y+16};lv_draw_label(layer,&d,&a);
  }
};
void glint(Canvas &c,int x,int y,int r,int color){
  c.tri(x,y-r,x+2,y,x,y+r,color);c.tri(x,y-r,x-2,y,x,y+r,color);
  c.rect(x-r,y-1,2*r+1,2,color);
}
void seal(Canvas &c,int x,int y,int r){
  c.rect(x-r,y-r,2*r+1,2*r+1,ink,r);c.rect(x-r+1,y-r+1,2*r-1,2*r-1,cream,r);
  c.rect(x-r+2,y-r+2,2*r-3,r-2,0xce7263,2);c.rect(x-r+1,y-1,2*r-1,2,ink);
  c.rect(x-2,y-2,5,5,ink,3);c.rect(x-1,y-1,3,3,cream,1);
}
void particle(Canvas &c,int x,int y,int r,int i){
  int dark=art->color,light=art->light;
  switch(art->shape){
    case Ember:
      c.tri(x-r,y+r,x+1,y-2*r,x+r,y+r,dark);c.tri(x-r/2,y+r,x,y-r/2,x+r/2,y+r,light);break;
    case Bubble:
      c.rect(x-r,y-r,2*r,2*r,dark,r);c.rect(x-r+1,y-r+1,2*r-2,2*r-2,light,r);
      c.rect(x-r/2,y-r/2,2,2,cream);break;
    case Leaf:
      c.tri(x-r*2,y+r,x,y-r,x+r*2,y-r,dark);c.tri(x-r*2,y+r,x+1,y+r,x+r*2,y-r,light);break;
    case Bolt:
      c.line(x+r,y-2*r,x-r,y,dark,4);c.line(x-r,y,x+r,y,dark,4);c.line(x+r,y,x-r,y+2*r,dark,4);
      c.line(x+r,y-2*r,x-r,y,light);c.line(x-r,y,x+r,y,light);c.line(x+r,y,x-r,y+2*r,light);break;
    case Shard:
      c.tri(x,y-2*r,x-r,y+r,x,y+r/2,dark);c.tri(x,y-2*r,x,y+r/2,x+r,y+r,light);break;
    case Ring:
      if(i%2)glint(c,x,y,r+1,light);else c.rect(x-r,y-r,2*r,2*r,dark,r,255,2);break;
    case Slash:
      c.tri(x-2*r,y+r,x+r,y-2*r,x+1,y,dark);c.line(x-2*r,y+r,x+r,y-2*r,light,1);break;
    case Star:glint(c,x,y,r+1,dark);glint(c,x,y,r-1,light);break;
  }
}
void paintAttack(Canvas &c,float p){
  const bool special=kind==Ultimate;
  if(special && p<.31f){
    c.rect(0,41,240,136,0x252431,0,167);
    int x=mix(-230,0,portion(p,0,.09f))+mix(0,240,portion(p,.26f,.31f));
    c.rect(x,85,240,40,ink);c.rect(x,85,240,2,art->light);c.rect(x,123,240,2,art->color);
    for(int i=-1;i<10;i++)c.tri(x+i*29,122,x+20+i*29,88,x+28+i*29,88,art->color);
    c.rect(x+50,92,140,25,ink,3);c.label(x+50,97,140,bannerText,art->light);return;
  }
  float t=special?portion(p,.31f,1):p;
  if(t<.15f || t>.94f)return;
  int target=1-side,x=xAnchor[target],y=yAnchor[target];
  if(t<.44f){
    float flight=portion(t,.15f,.44f);
    int cx=mix(xAnchor[side],x,flight),cy=mix(yAnchor[side],y,flight)-lroundf(6*sinf(PI*flight));
    c.line(mix(xAnchor[side],cx,.65f),mix(yAnchor[side],cy,.65f),cx,cy,art->color,3);
    particle(c,cx,cy,7,0);return;
  }
  float burst=portion(t,.44f,.84f);
  if(burst<1){
    const int n=special?10:8;
    for(int i=0;i<n;i++){
      float angle=2*PI*i/n+.22f;
      int radius=mix(6,27+(i%2)*5,burst);
      particle(c,x+lroundf(radius*cosf(angle)),y+lroundf(radius*sinf(angle)),mix(5,2,burst),i);
    }
  }
  int top=y-19-mix(0,13,portion(t,.44f,.85f));
  const int w=(int)strlen(damageText)*7+12;
  c.rect(x-w/2,top,w,17,event["critical"]==true?0x963e43:ink,3);
  c.label(x-w/2,top+1,w,damageText,event["critical"]==true?gold:cream);
}
void draw(lv_event_t *e){
  lv_area_t a;lv_obj_get_coords(overlay,&a);
  Canvas c{lv_event_get_layer(e),a.x1,a.y1-41};float p=progress;
  int x=xAnchor[side],y=yAnchor[side];
  if(trainerPose>=0){
    const auto &f=trainers[trainerPose];
    int left=c.ox+trainerX-32+f.x,top=c.oy+151-88+f.y;
    lv_area_t bounds={left,top,left+f.image.header.w-1,top+f.image.header.h-1};
    lv_draw_image_dsc_t d;lv_draw_image_dsc_init(&d);d.src=&f.image;d.antialias=false;
    lv_draw_image(c.layer,&d,&bounds);
  }
  if(kind==Attack || kind==Ultimate)paintAttack(c,p);
  else if(kind==Switch || kind==Intro){
    for(int i=0;i<2;i++){
      if(kind==Switch && i!=side)continue;
      float q=kind==Intro?(hasTrainer?(i?portion(p,.76f,.93f):portion(p,.47f,.65f)):
        portion(p,.03f+i*.23f,.58f+i*.23f)):p;
      if(q>0 && q<.92f){
        const bool thrown=kind==Intro && hasTrainer && !i;
        float flight=portion(q,0,.74f);
        int bx=thrown?mix(121,xAnchor[i],flight):xAnchor[i]+mix(i?-23:23,0,portion(q,0,.55f));
        int by=(thrown?mix(107,yAnchor[i],flight):yAnchor[i])-lroundf((thrown?21:13)*sinf(q*PI));
        seal(c,bx,by,7);
        if(q>.42f)for(int j=0;j<4;j++)glint(c,bx+(j%2?1:-1)*mix(7,18,q),by+(j<2?-8:8),3,cream);
      }
    }
  }else if(kind==Guard || kind==Endure){
    int r=20+lroundf(4*sinf(PI*p));int color=kind==Guard?0x72cbd0:gold;
    c.rect(x-r,y-r,2*r,2*r,color,r,80);c.rect(x-r,y-r,2*r,2*r,color,r,245,2);
    glint(c,x+r-4,y-r+5,4,cream);
  }else if(kind==Won){
    const int colors[]={gold,0xde8d7b,0x79b8a6,0xa9a0c8};
    for(int i=0;i<14;i++){
      int cx=(i*53+15+lroundf(4*sinf(p*6+i)))%235;
      int cy=42+(int(i*19+p*98)%130);
      if(i%4==0)glint(c,cx,cy,4,cream);else c.rect(cx,cy,2+i%3,4,colors[i%4],1);
    }
  }else if(kind==Lost)c.rect(0,41,240,136,0x394357,0,38);
  for(int i=0;i<2;i++)if(shining[i] && !units[i].fallen)
    drawShinyBurst(c.layer,c.ox+xAnchor[i],c.oy+yAnchor[i],36,26,stepTime-shinyAt[i]);
}
} // namespace

void drawShinyBurst(lv_layer_t *layer,int x,int y,int rx,int ry,uint32_t elapsed){
  if(elapsed>=shinyBurstMs)return;
  Canvas c{layer,x,y};
  for(int i=0;i<8;i++){
    const float t=portion(elapsed,(i%3)*36,shinyBurstMs-(i%2)*90);
    const int size=lroundf((i%3==0?6:4)*sinf(t*PI));
    if(size<1)continue;
    const float angle=i*PI/4+.30f,spread=.21f+.78f*(1-(1-t)*(1-t));
    const int cx=lroundf(rx*cosf(angle)*spread),cy=lroundf(ry*sinf(angle)*spread);
    glint(c,cx,cy,size,0xdfa447);
    c.rect(cx-1,cy-1,3,3,0xfff2c3);
  }
}

void reset(){
  for(auto &frame:trainers){
    if(frame.image.data)lv_image_cache_drop(&frame.image);
    frame=TrainerFrame{};
  }
  hasTrainer=resultStarted=resultEntered=false;trainerPose=-1;
  overlay=caption=callout=nullptr;queue=JsonArrayConst();snapshot=event=JsonObjectConst();
  kind=Idle;total=0;
  shining[0]=shining[1]=false;
}
uint32_t duration(){return total;}
void mount(lv_obj_t *parent,lv_obj_t *line,lv_obj_t *emphasis,JsonObjectConst current,
           JsonObjectConst previous,bool intro,uint32_t now){
  reset();snapshot=current;caption=line;callout=emphasis;
  auto trainer=current["trainer"];
  if(!trainer.isNull() && (intro || current["phase"]=="won" || current["phase"]=="lost")){
    hasTrainer=loadTrainerFrame(trainer["idle"]|-1,trainers[0]) &&
      loadTrainerFrame(trainer["throw"]|-1,trainers[1]) && loadTrainerFrame(trainer["result"]|-1,trainers[2]);
  }
  overlay=lv_obj_create(parent);lv_obj_remove_style_all(overlay);lv_obj_set_pos(overlay,0,41);
  lv_obj_set_size(overlay,240,136);
  lv_obj_remove_flag(overlay,LV_OBJ_FLAG_SCROLLABLE);lv_obj_remove_flag(overlay,LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(overlay,draw,LV_EVENT_DRAW_MAIN,nullptr);
  if(!previous.isNull())queue=current["turn"]["events"].as<JsonArrayConst>();
  sync(queue.size()?previous:current);
  start=stepTime=now;side=0;index=0;weight=weightPassed=0;settled=false;progress=0;
  for(JsonObjectConst ev:queue)weight+=dwell(eventKind(ev));
  if(weight){total=constrain(weight,2000U,3750U);beginEvent();}
  else if(intro){
    kind=Intro;introDuration=hasTrainer?2180:950;total=introDuration;
    for(int i=0;i<2;i++){
      if(current["openingForms"][sides[i]].is<const char *>())total+=900;
      const auto f=units[i].member;
      shining[i]=f["shiny"] | bool((f["art"]|0)&2048);
      shinyAt[i]=now+uint32_t(introDuration*(hasTrainer?(i?.87f:.61f):.36f+i*.23f));
    }
    startCaption(hasTrainer?(trainer["challengeLine"]|""):(current["lastLine"]|""));
  }
  step(now);
}
void step(uint32_t now){
  if(!overlay)return;
  uint32_t elapsed=now-start;
  stepTime=now;
  bool paintStars=shining[0] || shining[1];
  for(int i=0;i<2;i++)if(shining[i] && int32_t(now-shinyAt[i])>=int32_t(shinyBurstMs))shining[i]=false;
  if(settled && !paintStars && kind!=Won && !(hasTrainer && resultStarted && !resultEntered))return;
  if(queue.size() && index<(int)queue.size()){
    uint32_t cursor=total?uint64_t(min(elapsed,total))*weight/total:weight;
    while(index<(int)queue.size() && cursor>=weightPassed+dwell(kind)){
      weightPassed+=dwell(kind);finishEvent();
      if(++index<(int)queue.size())beginEvent();
    }
    if(index<(int)queue.size())progress=float(cursor-weightPassed)/dwell(kind);
  }else if(kind==Intro)progress=portion(elapsed,0,introDuration);
  if(elapsed>=total && !settled){
    settled=true;sync(snapshot);
    kind=snapshot["phase"]=="won"?Won:snapshot["phase"]=="lost"?Lost:Idle;
    const char *line=snapshot["lastLine"]|"";
    if(hasTrainer && (kind==Won || kind==Lost)){
      if(!resultStarted){resultStarted=true;resultAt=now;}
      const char *dialogue=snapshot["trainer"]["resultLine"]|"";
      if(*dialogue)line=dialogue;
    }
    if(snapshot["mode"]=="anonymous" && snapshot["outcome"].is<const char *>())line=snapshot["outcome"];
    lv_label_set_text(caption,line);lv_label_set_long_mode(caption,LV_LABEL_LONG_SCROLL_CIRCULAR);
    slidePlate(0,0);slidePlate(1,0);trainerPose=-1;
    if(kind==Won && snapshot["mode"]=="anonymous"){
      int prize=snapshot["prize"]|0;
      if(prize>0)lv_label_set_text_fmt(callout,"상금 %dP · 탈취한 좌표",prize);
      else setCallout("탈취한 좌표");
    }else setCallout(kind==Won?"배틀 승리!":kind==Lost?"배틀 종료":"");
    shake(0);
  }
  for(int i=0;i<2;i++){poses[i]=Pose{};if(units[i].fallen)poses[i].opacity=0;}
  if(!settled){
    float captionTime=kind==Intro && hasTrainer?portion(progress,.08f,.60f):progress;
    typeCaption(captionTime);motion(progress);
    if(kind==Intro && elapsed>=introDuration){
      uint32_t offset=elapsed-introDuration;
      for(int i=0;i<2;i++){
        const char *line=snapshot["openingForms"][sides[i]]|"";
        if(!*line)continue;
        if(offset<900){
          if(message!=line)startCaption(line);
          typeCaption(1);poses[i].white=lroundf(205*sinf(PI*portion(offset,0,340)));break;
        }
        offset-=900;
      }
    }
  }
  else progress=(elapsed-total)%1800/1800.f;
  if(hasTrainer && resultStarted){
    float entry=portion(now-resultAt,0,550);
    resultEntered=entry>=1;
    slidePlate(0,mix(0,-145,portion(entry,0,.48f)));slidePlate(1,mix(0,145,portion(entry,0,.48f)));
    trainerPose=2;trainerX=mix(-35,116,portion(entry,.25f,1));
  }
  lv_obj_invalidate(overlay);
}
}
