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
extern int backlightDuty;
