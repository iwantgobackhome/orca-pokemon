#include "desk.h"
#include <esp_rom_crc.h>

static const uint8_t magic[4]={'D','B','Y','1'};
static const size_t maxBody=180000;
static uint8_t header[11],tail[4];
static size_t offset=0,length=0;
static uint8_t *payload;
static uint32_t lastByte;

void packet(Packet type,uint16_t seq,const void *data,size_t n) {
  uint8_t prefix[11]={'D','B','Y','1',(uint8_t)type};
  memcpy(prefix+5,&seq,2);memcpy(prefix+7,&n,4);
  uint32_t crc=esp_rom_crc32_le(0,prefix+4,7);
  crc=esp_rom_crc32_le(crc,(const uint8_t*)data,n);
  Serial.write(prefix,11);Serial.write((const uint8_t*)data,n);Serial.write((uint8_t*)&crc,4);
}
void jsonPacket(Packet type,uint16_t seq,const JsonDocument &doc) {
  String body;serializeJson(doc,body);packet(type,seq,body.c_str(),body.length());
}
void serialStep() {
  if(!payload)payload=(uint8_t*)ps_malloc(maxBody+1);
  if(!payload)return;
  if(offset && millis()-lastByte>1200)offset=0;
  int available=Serial.available();
  if(available>0)lastByte=millis();
  while(available-->0){
    uint8_t b=Serial.read();
    if(offset<4){offset=(b==magic[offset])?offset+1:(b==magic[0]?1:0);continue;}
    if(offset<11){
      header[offset++]=b;
      if(offset==11){memcpy(&length,header+7,4);if(length>maxBody)offset=0;}
      continue;
    }
    if(offset<11+length){payload[offset++-11]=b;continue;}
    tail[offset++-11-length]=b;
    if(offset==15+length){
      uint32_t crc=esp_rom_crc32_le(0,header+4,7),expected;
      memcpy(&expected,tail,4);uint16_t seq;memcpy(&seq,header+5,2);
      crc=esp_rom_crc32_le(crc,payload,length);offset=0;
      if(crc==expected){payload[length]=0;onPacket((Packet)header[4],seq,payload,length);}
    }
  }
}
