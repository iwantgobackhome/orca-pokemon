#pragma once
#include <algorithm>
#include <cstdint>
#include <cstring>

namespace locked_pixels {
// Keep a UID's bands and blocks in the same places as its animation advances.
inline uint32_t next(uint32_t &state) {
  state ^= state << 13;
  state ^= state >> 17;
  state ^= state << 5;
  return state;
}

inline void draw(const uint16_t *src, const uint8_t *alpha, uint16_t *out, uint8_t *outAlpha,
                 int width, int height, uint32_t seed) {
  const int block = std::max(width, height) >= 48 ? 6 : 4;
  // A shifted band can leave an uncovered strip at either edge of the frame.
  std::fill_n(out, width * height, uint16_t(0));
  std::memset(outAlpha, 0, width * height);
  for (int top = 0; top < height; top += block) {
    const int bottom = std::min(top + block, height);
    const uint32_t band = next(seed);
    const int offset = 2 + band % 5;
    const int shift = ((top / block) & 1) ? offset : -offset;
    for (int left = 0; left < width; left += block) {
      const int right = std::min(left + block, width);
      const uint32_t shade = next(seed) % 4;
      int coverage = 0, red = 0, green = 0, blue = 0;
      for (int y = top; y < bottom; ++y) {
        for (int x = left; x < right; ++x) {
          const int i = y * width + x, a = alpha[i];
          const uint16_t c = src[i];
          coverage += a;
          red += (c >> 11) * a;
          green += ((c >> 5) & 63) * a;
          blue += (c & 31) * a;
        }
      }
      const int area = (right - left) * (bottom - top);
      if (coverage < area * 64) continue;
      red /= coverage;
      green /= coverage;
      blue /= coverage;
      if (shade == 1) std::swap(red, blue);
      if (shade == 2) {
        const int oldRed = red;
        red = green / 2;
        green = blue * 2;
        blue = oldRed;
      }
      uint16_t color = (red << 11) | (green << 5) | blue;
      if (shade == 3) color ^= 0xffff;
      const int start = std::max(0, left + shift), end = std::min(width, right + shift);
      if (start >= end) continue;
      const uint8_t opacity = coverage < area * 128 ? 144 : 255;
      for (int y = top; y < bottom; ++y) {
        std::fill_n(out + y * width + start, end - start, color);
        std::memset(outAlpha + y * width + start, opacity, end - start);
      }
    }
  }
}
}
