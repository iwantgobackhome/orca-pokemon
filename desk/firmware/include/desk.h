#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <lvgl.h>
constexpr int DeskProtocol=3;

enum Packet : uint8_t { Hello=1, Full, Patch, Need, Art, Throw, Result, Shot, Pixels, Stats, Metrics, MockTap, Clock, FrameStep=15, Backlight, BacklightAck, Focus };
void packet(Packet type, uint16_t sequence, const void *data, size_t n);
void jsonPacket(Packet type, uint16_t sequence, const JsonDocument &doc);
void serialStep();
void onPacket(Packet type, uint16_t sequence, const uint8_t *data, size_t n);
void boardInit();
bool readTouch(int &x,int &y,bool &down);
void saveSlide(int slot);
void drawSlide(int dx);
void screenshot(uint16_t seq,bool small=false);
extern uint32_t presented;
extern char touchProduct[5];

struct Sprite {
  uint16_t key=0;
  uint8_t frames=0,row=0; bool sparse=false;
  uint16_t delays[8]={};
  uint8_t footX[8]={},footY[8]={};
  lv_image_dsc_t images[8]={};
  uint8_t *pixels=nullptr;
  uint32_t used=0;
};
Sprite *findSprite(uint16_t key,uint8_t row);
bool cacheSprite(const uint8_t *bytes, size_t n);
bool visibleKey(uint16_t key,uint8_t row);
enum class RoomArt { Window, Workshop, Field, Christmas };
const lv_image_dsc_t *backdrop(RoomArt room,int light,int weather);
const lv_image_dsc_t *tableArt(bool wide,int light);
struct TrainerFrame { lv_image_dsc_t image{}; int x=0,y=0; };
bool loadTrainerFrame(int index,TrainerFrame &frame);
const lv_image_dsc_t *agentBadge(const char *kind);
enum class Ornament {
  Blossom, Sunflower, Maple, Snowflake, Parcel, BulbGlow, Fireworks, Countdown, LuckPouch, Kite,
  CherryBough, Petal, SwimRing, Shells, Pumpkin, Bat, HarvestMoon, Songpyeon,
  MilkyWay, MagpieBridge, WishStar, Count
};
const lv_image_dsc_t *ornamentArt(Ornament kind);
const lv_image_dsc_t *navIcon(int slot);
void uiInit();
void uiState(const JsonDocument &view);
void uiSleep();
void uiStep();
void uiPointer(bool down,int x,int y,bool injected);
void uiTap(int x,int y,bool injected);
void uiFrame(int dt,bool reset);
void uiResume();
bool uiSliding();
void uiClock(int64_t localSeconds);
extern String linkSession,linkMode,linkPort;
bool hostConnected();
bool inRoom();
void uiResult(uint16_t seq, const char *id, const char *result);
void uiStats(JsonDocument &doc);
void uiSweep(int duty,int hz);
extern bool simulated;
