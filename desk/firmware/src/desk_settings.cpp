#include "desk_settings.h"
#include <Preferences.h>
#include <cstring>
DeskOptions options;
static DeskOptions stored;
static Preferences nv;
static bool sandbox=false,opened=false;
int backlightDuty=-1;
static bool valid(const DeskOptions &v){
  return v.version==1 && v.level>=10 && v.level<=100 && v.nightLevel>=10 && v.nightLevel<=100 &&
    v.start<48 && v.end<48 && v.night<=1 && v.automatic<=1 && v.homeClock<=1 && v.twelve<=1 && v.timeout<=3;
}
void initOptions(){
  opened=nv.begin("desk-buddy",false);
  DeskOptions v;
  if(opened && nv.getBytesLength("options")==sizeof(v) && nv.getBytes("options",&v,sizeof(v))==sizeof(v) && valid(v))stored=v;
  options=stored;
  ledcSetup(0,5000,8);ledcAttachPin(38,0);dimPanel(-1,false);
}
void optionsSession(bool mock){sandbox=mock;options=mock?DeskOptions{}:stored;}
void storeOptions(){
  if(!sandbox && opened && valid(options) && memcmp(&stored,&options,sizeof(options)) &&
     nv.putBytes("options",&options,sizeof(options))==sizeof(options))stored=options;
}
void dimPanel(int minute,bool off){
  int start=options.start*30,end=options.end*30;
  bool night=options.night && minute>=0 && (start<end?(minute>=start && minute<end):(minute>=start || minute<end));
  int level=night?options.nightLevel:options.level;
  int duty=off?0:(level*255+50)/100;
  if(duty!=backlightDuty){ledcWrite(0,duty);backlightDuty=duty;}
}
