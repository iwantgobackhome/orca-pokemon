#include "desk_settings.h"
#include "desk.h"
#include <Preferences.h>
#include <cstring>
DeskOptions options;
static DeskOptions stored;
static Preferences nv;
static bool sandbox=false,opened=false;
constexpr int BacklightPin=38, BacklightChannel=0;
static int scheduledDuty=255,appliedDuty=-1,activeHz=0;
static int scheduleMinute=-1;
static bool scheduleOff=false;
static bool sweeping=false;
static bool frequency(int hz){
  if(activeHz==hz)return true;
  int actual=ledcSetup(BacklightChannel,hz,8);
  if(!actual)return false;
  activeHz=actual;
  appliedDuty=-1;
  return true;
}
static void writeDuty(int duty){
  if(duty==appliedDuty)return;
  ledcWrite(BacklightChannel,duty);
  appliedDuty=duty;
}
int readBacklightDuty(){
  // Arduino writes 256 for the full-on endpoint of its 8-bit API.
  return min(255,(int)ledcRead(BacklightChannel));
}
int readBacklightHz(){return appliedDuty>0?(int)ledcReadFreq(BacklightChannel):activeHz;}
static bool valid(const DeskOptions &v){
  return v.version==1 && v.level>=10 && v.level<=100 && v.nightLevel>=10 && v.nightLevel<=100 &&
    v.start<48 && v.end<48 && v.night<=1 && v.automatic<=1 && v.homeClock<=1 && v.twelve<=1 && v.timeout<=3;
}
void initOptions(){
  opened=nv.begin("desk-buddy",false);
  DeskOptions v;
  if(opened && nv.getBytesLength("options")==sizeof(v) && nv.getBytes("options",&v,sizeof(v))==sizeof(v) && valid(v))stored=v;
  options=stored;
  frequency(BacklightHz);ledcAttachPin(BacklightPin,BacklightChannel);dimPanel(-1,false);
}
void optionsSession(bool mock){
  sandbox=mock;options=mock?DeskOptions{}:stored;
  dimPanel(scheduleMinute,scheduleOff);
}
void storeOptions(){
  if(!sandbox && opened && valid(options) && memcmp(&stored,&options,sizeof(options)) &&
     nv.putBytes("options",&options,sizeof(options))==sizeof(options))stored=options;
}
void dimPanel(int minute,bool off){
  scheduleMinute=minute;scheduleOff=off;
  int start=options.start*30,end=options.end*30;
  bool night=options.night && minute>=0 && (start<end?(minute>=start && minute<end):(minute>=start || minute<end));
  int level=night?options.nightLevel:options.level;
  int step=level-10;
  scheduledDuty=off?0:BacklightFloor+((255-BacklightFloor)*step*step+4050)/8100;
  if(!sweeping)writeDuty(scheduledDuty);
}
bool setSweepDuty(int duty,int hz){
  if(duty<1 || duty>255 || (hz!=BacklightHz && hz!=1000 && hz!=2000 && hz!=5000 && hz!=20000))return false;
  if(!frequency(hz))return false;
  sweeping=true;
  uiSweep(duty,activeHz);
  writeDuty(duty);
  return true;
}
bool sweepActive(){return sweeping;}
void endSweep(){
  if(!sweeping)return;
  sweeping=false;
  frequency(BacklightHz);
  writeDuty(scheduledDuty);
  uiSweep(-1,0);
}
