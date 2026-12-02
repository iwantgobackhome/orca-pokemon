#pragma once
#include "desk.h"

namespace battle {
constexpr uint32_t shinyBurstMs=820;
void drawShinyBurst(lv_layer_t *layer,int x,int y,int rx,int ry,uint32_t elapsed);

// Slots follow the desk's drawing order: opponent above, ally below.
struct Pose { int dx=0,dy=0,scale=256,white=0,opacity=255; };
extern Pose poses[2];
void mount(lv_obj_t *parent,lv_obj_t *line,lv_obj_t *emphasis,JsonObjectConst current,
           JsonObjectConst previous,bool intro,uint32_t now);
void step(uint32_t now);
void reset();
uint32_t duration();

// Update the existing LVGL actors and plates in place.
void fighter(int slot,JsonObjectConst member,int remaining);
void slidePlate(int slot,int dx);
void health(int slot,int hp,int maximum,int trail);
void status(JsonObjectConst snapshot);
void shake(int pixels);
}
