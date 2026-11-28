#include "desk.h"
#include "desk_settings.h"
#include "desk_version.h"

static JsonDocument view;
static bool live=false;
bool simulated=false;
String linkSession,linkMode,linkPort;
bool hostConnected(){return live;}
static uint16_t version;
static uint16_t lastStep;
static bool stepped=false;
static uint32_t lastUpdate;
static uint32_t maintenanceAt;
static void releaseMaintenance(){
  endSweep();
  linkSession="";linkMode="";
}
static void hello(){
  JsonDocument d;d["protocol"]=DeskProtocol;d["firmwareVersion"]=DESK_FIRMWARE_VERSION;
  d["device"]="orca-desk";d["session"]=linkSession;d["mode"]=linkMode;jsonPacket(Hello,0,d);
}
void onPacket(Packet type,uint16_t seq,const uint8_t *data,size_t n){
  if(type==Shot){screenshot(seq);return;}
  if(type==Stats){JsonDocument d;uiStats(d);d["version"]=version;d["mode"]=linkMode;jsonPacket(Metrics,seq,d);return;}
  if(type==Art){if(live)cacheSprite(data,n);return;}
  JsonDocument doc;
  if(n>16000 || deserializeJson(doc,data,n))return;
  if(type==Hello){
    String token=doc["session"]|"",mode=doc["mode"]|"";
    if((doc["protocol"]|0)!=DeskProtocol){hello();return;}
    if(token.length()!=36 || (mode!="live" && mode!="mock" && mode!="read-only" && mode!="maintenance"))return;
    if(token!=linkSession){
      endSweep();live=false;stepped=false;lastUpdate=0;uiResume();uiSleep();view.clear();
      linkSession=token;linkMode=mode;simulated=mode=="mock";optionsSession(simulated);
      linkPort=String(doc["port"]|"USB").substring(0,14);
    }
    if(linkMode=="maintenance")maintenanceAt=millis();
    hello();return;
  }
  if(type==Clock){uiClock(doc["local"].as<int64_t>());return;}
  if(!linkSession.length() || linkSession!=(doc["session"]|""))return;
  if(linkMode=="maintenance"){
    if(type!=Backlight)return;
    bool ok=true;
    maintenanceAt=millis();
    if(doc["restore"]==true)releaseMaintenance();
    else ok=setSweepDuty(doc["duty"]|-1,doc["hz"]|BacklightHz);
    delay(8); // Allow one complete 160 Hz cycle before reading the latched duty.
    JsonDocument reply;
    reply["ok"]=ok;reply["active"]=sweepActive();reply["hz"]=readBacklightHz();reply["pwm"]=readBacklightDuty();
    jsonPacket(BacklightAck,seq,reply);return;
  }
  if(type==MockTap && simulated && live){
    int x=doc["x"]|-1,y=doc["y"]|-1;
    if(x<0 || x>=240 || y<0 || y>=240)return;
    String phase=doc["phase"]|"tap";
    if(phase=="tap"){uiPointer(true,x,y,true);uiPointer(false,x,y,true);}
    else if(phase=="down" || phase=="move" || phase=="up")uiPointer(phase!="up",x,y,true);
    return;
  }
  if(type==FrameStep && simulated && live){
    if(stepped && lastStep==seq){screenshot(seq,true);return;}
    lastStep=seq;stepped=true;
    if(doc["resume"]|false){uiResume();screenshot(seq,true);return;}
    int dt=doc["dt"]|-1;if(dt<0 || dt>8000)return;
    uiFrame(dt,doc["reset"]|false);screenshot(seq,true);return;
  }
  if(type==Result){uiResult(seq,doc["id"]|"",doc["result"]|"unknown");return;}
  if(type!=Full && type!=Patch)return;
  if(type==Patch && (!live || version!=doc["base"].as<uint16_t>())){hello();return;}
  auto changes=doc["view"].as<JsonObjectConst>();if(changes.isNull())return;
  bool draw=!live || (type==Full?view.as<JsonVariantConst>()!=changes:changes.size()>0);
  if(type==Full)view.clear();
  for(auto item:changes)view[item.key()].set(item.value());
  live=true;version=doc["v"];lastUpdate=millis();
  if(draw)uiState(view);
}
void setup(){Serial.setRxBufferSize(16384);Serial.begin(921600);boardInit();uiInit();hello();}
void loop(){
  serialStep();
  if(linkMode=="maintenance" && millis()-maintenanceAt>=7000)releaseMaintenance();
  if(live && millis()-lastUpdate>6500){live=false;uiResume();uiSleep();}
  int x,y;bool down;
  if(readTouch(x,y,down) && linkMode!="maintenance")uiPointer(down,x,y,false);
  uiStep();if(!uiSliding())lv_timer_handler();delay(1);
}
