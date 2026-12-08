#include "desk.h"
#include "desk_settings.h"
#include <fstream>
#include <vector>
#include <iostream>
#include <cassert>
LV_FONT_DECLARE(desk_small);
// Host only. The firmware UI and decoded ART rows render through the same RGB565 path.
bool simulated=true,off=false;
String linkSession="mock",linkMode="mock",linkPort="preview";
DeskOptions options; Esp ESP;
uint32_t t=100, presented=0; char touchProduct[5]="sim";
static size_t minimumFree=SIZE_MAX;
uint32_t millis(){return t;}
bool hostConnected(){return true;}
void storeOptions(){}
void dimPanel(int,bool b){off=b;}
int readBacklightDuty(){return off?0:148;}
int readBacklightHz(){return 160;}
bool sweepActive(){return false;}
void saveSlide(int){}
void drawSlide(int){}
void jsonPacket(Packet type,uint16_t,const JsonDocument &){assert(type!=Throw);}
static std::string dir;
static int delayedArt=0;
void packet(Packet type,uint16_t,const void *data,size_t n){
  if(type!=Need)return;
  const uint8_t *p=(const uint8_t*)data;
  int key=p[0]+256*p[1];
  if(key==delayedArt)return;
  std::ifstream f(dir+"/"+std::to_string(key)+"-"+std::to_string(p[2])+".bin",std::ios::binary);
  std::vector<uint8_t> art{std::istreambuf_iterator<char>(f),{}};
  if(!art.empty())cacheSprite(art.data(),art.size());
}
alignas(8) uint16_t buf[240*24], screen[480*480];
void flush(lv_display_t *d,const lv_area_t *a,uint8_t *bytes){
  const uint16_t *b=(uint16_t*)bytes;
  for(int y=a->y1;y<=a->y2;y++)for(int x=a->x1;x<=a->x2;x++){
    auto *s=screen+y*960+x*2;*s=s[1]=s[480]=s[481]=*b++;
  }
  if(lv_display_flush_is_last(d))presented++;
  lv_display_flush_ready(d);
}
void advance(int ms){for(int i=0;i<ms;i++){++t;uiStep();lv_timer_handler();}lv_refr_now(nullptr);}
int goldPixels(int x,int y,int width,int height){
  int count=0;
  const uint16_t gold=lv_color_to_u16(lv_color_hex(0xdfa447));
  for(int row=y;row<y+height;row++)for(int col=x;col<x+width;col++)
    count+=screen[(2*row)*480+2*col]==gold;
  return count;
}
void shot(std::string name){
  JsonDocument d;uiStats(d);
  minimumFree=std::min(minimumFree,d["lvFree"].as<size_t>());
  if(name.find("frame-")!=0){
    std::string stats;serializeJson(d,stats);std::cout<<name<<" "<<stats<<std::endl;
  }
  assert(d["missing"]==0);
  std::ofstream f(dir+"/"+name+".rgb",std::ios::binary);
  uint16_t side=480;f.write((char*)&side,2);f.write((char*)&side,2);
  for(size_t start=0;start<480U*480U;){uint16_t c=screen[start], len=1;while(start+len<480U*480U && len<65535 && screen[start+len]==c)len++;
    f.write((char*)&len,2);f.write((char*)&c,2);start+=len;}
}
JsonDocument view(const std::string &name){
  std::ifstream f(dir+"/"+name+".json");JsonDocument d;auto e=deserializeJson(d,f);assert(!e);return d;
}
void scene(const char *name){JsonDocument d;uiStats(d);assert(d["scene"]==name);}
JsonDocument stats(){JsonDocument d;uiStats(d);return d;}
bool hasLabel(lv_obj_t *o,const char *s){
  if(lv_obj_check_type(o,&lv_label_class) && !strcmp(lv_label_get_text(o),s))return true;
  for(uint32_t i=0;i<lv_obj_get_child_count(o);i++)if(hasLabel(lv_obj_get_child(o,i),s))return true;
  return false;
}
bool showsSprite(lv_obj_t *o,const Sprite *sprite,int minWhite=0){
  if(!sprite || lv_obj_has_flag(o,LV_OBJ_FLAG_HIDDEN))return false;
  if(lv_obj_check_type(o,&lv_image_class)){
    const void *src=lv_image_get_src(o);
    for(int i=0;i<sprite->frames;i++)if(src==&sprite->images[i] && lv_obj_get_style_image_recolor_opa(o,0)>=minWhite)return true;
  }
  for(uint32_t i=0;i<lv_obj_get_child_count(o);i++)
    if(showsSprite(lv_obj_get_child(o,i),sprite,minWhite))return true;
  return false;
}
int main(int argc,char**argv){
  if(argc!=2)return 1;
  dir=argv[1];lv_init();for(int i=0;i<6;i++)lv_mem_add_pool(malloc(48*1024),48*1024);
  lv_tick_set_cb(millis);auto*d=lv_display_create(240,240);lv_display_set_color_format(d,LV_COLOR_FORMAT_RGB565);
  lv_display_set_buffers(d,buf,nullptr,sizeof(buf),LV_DISPLAY_RENDER_MODE_PARTIAL);lv_display_set_flush_cb(d,flush);
  uiInit();uiClock(1798118640);int frame=0;
  uiState(view("form-intro"));advance(2600);
  uiState(view("form-turn"));
  bool bladeShot=false,disguiseShot=false;
  for(int i=0;i<200;i++){
    advance(20);
    if(!bladeShot && hasLabel(lv_screen_active(),"킬가르도, 블레이드폼이 되었다!")){
      shot("desk-blade");bladeShot=true;
    }
    if(!disguiseShot && hasLabel(lv_screen_active(),"따라큐의 탈이 공격을 막았다!")){
      shot("desk-disguise");disguiseShot=true;
    }
  }
  assert(bladeShot && disguiseShot);uiSleep();
  {
    auto before=view("charizard-x-intro"),after=view("charizard-x-turn");
    before["battle"]["id"]="delayed-mega";after["battle"]["id"]="delayed-mega";
    const auto foe=after["battle"]["foe"];
    const int mega=foe["art"],base=foe["baseArt"];
    uiState(before);advance(2700);delayedArt=mega;
    uiState(after);advance(500);
    assert(hasLabel(lv_screen_active(),foe["name"]|"") && !findSprite(mega,0));
    assert(showsSprite(lv_screen_active(),findSprite(base,0)));
    delayedArt=0;advance(600);
    assert(showsSprite(lv_screen_active(),findSprite(mega,0)));
    uiSleep();
  }
  uiState(view("hall-intro"));advance(1000);scene("battle");
  assert(hasLabel(lv_screen_active(),"전당 트레이너 보리가 승부를 걸어왔다!"));shot("hall-header");uiSleep();
  for(std::string name:{"charizard-x","charizard-y","lucario","friend-dragonite"}){
    auto before=view(name+"-intro"),after=view(name+"-turn");
    uiState(before);advance(2700);scene("battle");
    auto battle=after["battle"];
    for(const char *side:{"ally","foe"}){
      assert(battle[side]["baseArt"]==before["battle"][side]["art"]);
      assert(battle[side]["art"]!=before["battle"][side]["art"]);
    }
    int frames=0;
    shot(name+"-frame-"+std::to_string(frames++));
    uiState(after);
    const int duration=stats()["turnMs"].as<int>();assert(duration>=2000);
    bool captions[2]={}, flashed[2]={}, rendered[2]={};
    for(int at=100;at<=duration+200;at+=100){
      advance(100);
      if(stats()["missing"].as<int>())continue;
      shot(name+"-frame-"+std::to_string(frames++));
      for(int side=0;side<2;side++){
        auto fighter=battle[side?"ally":"foe"];
        const bool flash=showsSprite(lv_screen_active(),findSprite(fighter["art"],0),50);
        if(name=="friend-dragonite" && flash && !flashed[side])shot(side?"friend-ally-mega-flash":"friend-foe-mega-flash");
        flashed[side]|=flash;
        rendered[side]|=showsSprite(lv_screen_active(),findSprite(fighter["art"],0));
      }
      for(JsonObjectConst event:battle["turn"]["events"].as<JsonArrayConst>()){
        if(event["kind"]!="form" || !hasLabel(lv_screen_active(),event["line"]|""))continue;
        bool ally=event["side"]=="ally";
        if(ally && !captions[1])shot(name);
        captions[ally]=true;
      }
    }
    assert(captions[0] && captions[1]);
    if(name=="friend-dragonite")assert(flashed[0] && flashed[1] && rendered[0] && rendered[1]);
    std::ofstream(dir+"/"+name+"-frames.txt")<<frames;
    uiSleep();
  }
  auto intro=view("friend-intro"),turn=view("friend-turn"),replace=view("friend-replace");
  uiState(intro);advance(1000);scene("battle");
  assert(hasLabel(lv_screen_active(),"QA 엔지니어 보리가 승부를 걸어왔다!"));shot("friend-intro");
  advance(650);int foeStars=goldPixels(147,47,82,65);shot("shiny-foe");
  advance(750);assert(hasLabel(lv_screen_active(),"오늘도 같이 힘내자!"));
  assert(foeStars>goldPixels(147,47,82,65)+15);
  uiState(turn);advance(425);assert(hasLabel(lv_screen_active(),"보리 · 시간 초과"));shot("friend-timeout");
  turn["battle"]["timer"]["remainingSeconds"]=10.5;
  uiState(turn);advance(100);assert(hasLabel(lv_screen_active(),"선택 11초"));
  uiState(turn);advance(500);assert(hasLabel(lv_screen_active(),"선택 10초"));shot("friend-warning");
  advance(10000);assert(hasLabel(lv_screen_active(),"선택 0초"));
  uiState(replace);advance(2900);assert(hasLabel(lv_screen_active(),"교체 13초"));shot("friend-replace");
  uiState(view("friend-won"));advance(600);assert(hasLabel(lv_screen_active(),"다음에 또 만나!"));shot("friend-won");
  uiSleep();
  uiState(view("encrypted-buddy"));advance(1000);scene("desk");
  for(int i=0;i<20 && stats()["missing"].as<int>();i++)advance(100);
  assert(hasLabel(lv_screen_active(),"Lv.??"));shot("encrypted-buddy");
  auto recovered=view("anonymous-decrypted");
  uiState(recovered);advance(100);
  assert(hasLabel(lv_screen_active(),recovered["keyReceipt"]["line"].as<const char*>()));
  shot("anonymous-decrypted");
  advance(3500); // Finish the key receipt before starting the separate raid preview.
  uiSleep();
  for(std::string tier:{"low","mid","high"}){
    auto alert=view("anonymous-alert-"+tier);
    auto raid=alert["ambush"];
    uiState(alert);advance(400);scene("ambush");
    assert(hasLabel(lv_screen_active(),"어나니머스가 나타났다!"));
    assert(hasLabel(lv_screen_active(),(raid["tierLabel"].as<std::string>()+" "+raid["agent"].as<std::string>()).c_str()));
    assert(hasLabel(lv_screen_active(),("승리 상금 "+std::to_string(raid["prize"].as<int>())+"P").c_str()));
    assert(hasLabel(lv_screen_active(),("만료 시 잔액 10% 손실 · 최대 "+std::to_string(raid["tollCap"].as<int>())+"P").c_str()));
    shot(tier=="low"?"anonymous-alert":"anonymous-alert-"+tier);
  }
  auto legacy=view("anonymous-alert-low");auto raid=legacy["ambush"];
  raid.remove("tier");raid.remove("tierLabel");raid.remove("prize");raid.remove("tollCap");
  uiState(legacy);advance(400);
  assert(hasLabel(lv_screen_active(),"요원 Null"));
  assert(hasLabel(lv_screen_active(),"만료 시 잔액 10% 손실 · 최대 150P"));
  assert(!hasLabel(lv_screen_active(),"승리 상금 0P"));
  uiState(view("anonymous-intro"));advance(950);scene("battle");shot("anonymous-intro");
  advance(1600);assert(hasLabel(lv_screen_active(),"원래 트레이너: 나"));shot("anonymous-hostage");
  uiState(view("anonymous-won"));advance(650);scene("battle");
  assert(hasLabel(lv_screen_active(),"상금 300P · 탈취한 좌표"));shot("anonymous-won");
  for(bool won:{true,false}){
    auto result=view(won?"won5":"lost5");auto battle=result["battle"];
    battle["mode"]="anonymous";
    const char *line=won?"복호화 완료! 이브이가 돌아왔다!":"꼬부기.pkmn 파일이 암호화됐다!";
    battle["outcome"]=line;
    uiSleep();uiState(result);advance(550);
    assert(hasLabel(lv_screen_active(),line));
    if(won){
      assert(hasLabel(lv_screen_active(),"탈취한 좌표"));
      battle["prize"]=0;
      uiSleep();uiState(result);advance(550);
      assert(hasLabel(lv_screen_active(),"탈취한 좌표"));
    }
  }
  uiSleep();
  for(char32_t glyph:std::u32string(U"포케데스크→")){
    lv_font_glyph_dsc_t d{};
    assert(lv_font_get_glyph_dsc(&desk_small,&d,glyph,0) && !d.is_placeholder);
  }
  for(int seq=0;seq<=5;seq++){
    auto v=view("won"+std::to_string(seq));uiState(v);scene("battle");
    int ms=stats()["turnMs"];if(seq>0)assert(ms>=2000 && ms<=4000);
    for(int at=100;at<ms+200;at+=100){
      advance(100);
      if(at==300)uiState(v); // an unrelated update or repeated FULL must not rewind
      if(!stats()["missing"].as<int>())shot("frame-"+std::to_string(++frame));
      if(seq==0 && at==1000){
        assert(hasLabel(lv_screen_active(),v["battle"]["trainer"]["challengeLine"]|""));
        shot("intro");
      }
      if(seq==1 && at==300)shot("attack");
      if(seq==4 && at==700){assert(hasLabel(lv_screen_active(),"효과가 굉장했다!"));shot("super");}
      if(seq==5 && at==300)shot("ultimate");
      if(seq==5 && at==1900)shot("faint");
      if(seq==5 && at==2600)shot("won");
    }
    assert(stats()["foeHp"]==v["battle"]["foe"]["hp"]);
    assert(stats()["allyHp"]==v["battle"]["ally"]["hp"]);
    if(seq==0)std::ofstream(dir+"/intro-frames.txt")<<frame;
    if(seq==5){
      assert(hasLabel(lv_screen_active(),v["battle"]["trainer"]["resultLine"]|""));
      shot("trainer-win");
    }
  }
  // Recover current end-state without re-running attacks; retain a cleared result.
  auto empty=view("won0");empty["battle"]=nullptr;uiState(empty);advance(3100);scene("battle");
  advance(500);scene("desk");
  uiState(view("won5"));scene("desk");
  uiState(view("lost0"));advance(600);uiState(view("lost3"));advance(50);assert(stats()["turnMs"]==0);
  uiState(view("lost4"));advance(200);assert(stats()["turnMs"].as<int>()>0);
  uiState(view("lost5"));assert(stats()["allyHp"]==28);advance(3350);scene("battle");shot("lost");
  uiSleep();uiState(view("lost5"));advance(550);assert(stats()["turnMs"]==0 && stats()["allyHp"]==0);
  assert(hasLabel(lv_screen_active(),"다음 도전도 기다릴게!"));
  // The last legal guard still shows its shield. Reward events use the caption lane.
  uiSleep();uiState(view("won3"));auto reward=view("won4");auto events=reward["battle"]["turn"]["events"].to<JsonArray>();
  auto guard=events.add<JsonObject>();guard["kind"]="guard";guard["side"]="ally";guard["line"]="꼬부기의 방어!";
  auto gain=events.add<JsonObject>();gain["kind"]="exp";gain["line"]="경험치 획득!";
  auto loss=events.add<JsonObject>();loss["kind"]="coinsLost";loss["line"]="10코인을 떨어뜨렸다…";
  uiState(reward);assert(stats()["turnMs"]==2000);advance(300);assert(hasLabel(lv_screen_active(),"방어!"));
  advance(900);assert(hasLabel(lv_screen_active(),"경험치 획득!"));
  advance(650);assert(hasLabel(lv_screen_active(),"10코인을 떨어뜨렸다…"));
  advance(250);assert(stats()["allyHp"]==28);
  // A committed PC throw can finish, or yield immediately to a trainer challenge.
  auto wild=view("wild"),caught=view("caught");
  uiSleep();uiState(wild);advance(1570);scene("wild");
  int stars=goldPixels(29,47,182,98);shot("shiny-wild");
  uiState(wild);advance(1000);int faded=goldPixels(29,47,182,98);
  assert(stars>faded+15);shot("shiny-wild-settled");
  uiState(wild);advance(350);assert(goldPixels(29,47,182,98)<stars-15);
  // Replace a fainted ally with the same shiny Eevee used by the opposing trainer.
  uiSleep();uiState(view("won2"));advance(600);
  auto replacement=view("won3");auto b=replacement["battle"];
  b["ally"].set(view("shiny-replacement"));b["lastLine"]="이브이, 출전!";
  for(JsonObject e:b["turn"]["events"].as<JsonArray>())if(e["kind"]=="switch"){
    e["incoming"].set(b["ally"]);e["line"]=b["lastLine"];
  }
  uiState(replacement);advance(2300);
  int allyStars=goldPixels(8,118,80,54);shot("shiny-ally");
  uiState(replacement);advance(1000);
  assert(allyStars>goldPixels(8,118,80,54)+15);
  for(bool interrupt:{false,true}){
    uiSleep();uiState(wild);advance(1350);scene("wild");
    uiState(caught);advance(300);assert(hasLabel(lv_screen_active(),"볼이 흔들려요"));
    if(!interrupt){
      shot("auto-catch");
      advance(850);assert(stats()["result"]=="caught");
      advance(1550);scene("desk");
    }
    uiState(view("won0"));advance(900);scene("battle");
    assert(hasLabel(lv_screen_active(),"관장 샘주가 승부를 걸어왔다!"));
  }
  // Re-enter, interrupt and clear successive battles; the LVGL pool remains bounded.
  uint32_t low=0,high=0;
  for(int i=0;i<20;i++){
    uiSleep();uiState(view("won0"));advance(1250);uiState(view("won1"));advance(150);
    uiState(view("won5"));advance(600);
    uiSleep();lv_refr_now(nullptr);uint32_t n=stats()["lvFree"];
    if(!i)low=high=n;low=std::min(low,n);high=std::max(high,n);
  }
  std::cout<<"PASS trainer poses, auto catch, battle interruption, reconnect, result hold, future lines and cleanup. "
    <<"Minimum sampled LVGL free: "<<minimumFree<<" bytes. Idle free spread: "<<high-low<<" bytes."<<std::endl;
  assert(high-low<512);
  uiSleep();empty["visit"]="today";empty["coordinates"]=5;uiState(empty);advance(400);scene("today");
  assert(hasLabel(lv_screen_active(),"탈취한 좌표 5회"));
  uiSleep();empty["visit"]="settings";uiState(empty);advance(400);scene("settings");shot("settings");
  uiPointer(true,22,85,true);uiPointer(false,22,85,true);advance(50);
  assert(stats()["level"]==10);shot("settings-low");
  uiTap(110,47,true);advance(100);assert(stats()["settingsTab"]==1);shot("settings-life");
  uiTap(194,47,true);advance(100);assert(stats()["settingsTab"]==2);shot("settings-about");
  std::ofstream(dir+"/frames.txt")<<frame;
}
