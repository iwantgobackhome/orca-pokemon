#pragma once
#include <Arduino.h>
struct DeskOptions {
  uint8_t version=1,level=75,night=1,start=46,end=14,nightLevel=25;
  uint8_t automatic=1,homeClock=0,twelve=0,timeout=0;
};
extern DeskOptions options;
void initOptions();
void optionsSession(bool mock);
void storeOptions();
void dimPanel(int minute,bool off);
// The slider and NVS store percentages. Adjust only this floor after a visual sweep.
constexpr int BacklightFloor=192;
constexpr int BacklightHz=160;
int readBacklightDuty();
int readBacklightHz();
bool setSweepDuty(int duty,int hz);
void endSweep();
bool sweepActive();
