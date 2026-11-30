#pragma once
#include <string>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
using std::min;
using std::max;
template<class T> T constrain(T v,T lo,T hi){return min(max(v,lo),hi);}
class String:public std::string{
public:
  using std::string::string;
  String()=default;
  String(const std::string& s):std::string(s){}
  String(int n):std::string(std::to_string(n)){}
  void replace(const char *a,const char *b){auto p=find(a);if(p!=npos)std::string::replace(p,strlen(a),b);}
  int indexOf(const String& s){return (int)find(s);}
};
inline String operator+(const String& s,int n){return s+std::to_string(n);}
inline size_t previewStrlcpy(char *dst,const char *s,size_t len){return snprintf(dst,len,"%s",s);}
#define strlcpy previewStrlcpy
#define PI 3.14159265358979323846
#define ps_malloc malloc
struct Esp {int getFreePsram(){return 0;}};
extern Esp ESP;
uint32_t millis();
