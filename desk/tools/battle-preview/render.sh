#!/bin/sh
# Run after PlatformIO has installed the firmware's pinned LVGL and ArduinoJson.
set -eu
tool=$(cd "$(dirname "$0")" && pwd)
cd "$tool/../../firmware"
out=.pio/battle-preview
deps=.pio/libdeps/guition
build=${LVGL_BUILD_DIR:-"$PWD/.pio/native-lvgl"}
if [ -z "${LVGL_BUILD_DIR:-}" ]; then
  cmake -S "$deps/lvgl" -B "$build" -DLV_CONF_PATH="$PWD/include/lv_conf.h" -DLV_CONF_INCLUDE_SIMPLE=ON \
    -DLV_CONF_BUILD_DISABLE_EXAMPLES=ON -DLV_CONF_BUILD_DISABLE_DEMOS=ON -DLV_CONF_BUILD_DISABLE_THORVG_INTERNAL=ON
  cmake --build "$build" --target lvgl -j 6
fi
mkdir -p "$out"
# Windows-managed worktrees carry a Windows gitdir path even inside WSL.
if ! git rev-parse --git-dir >/dev/null 2>&1 && command -v git.exe >/dev/null; then
  export DESK_GIT=git.exe
fi
python3 tools/build_info.py "$out/generated"
set -- -I"$deps/lvgl" -Iinclude -I"$tool" -I"$deps/ArduinoJson/src" -I"$out/generated" -DLV_CONF_INCLUDE_SIMPLE
for font in desk_small desk_title desk_symbols; do
  cc "$@" -c "src/$font.c" -o "$out/$font.o"
done
cc -c src/scenery.S -o "$out/scenery.o"
c++ -std=c++17 "$@" "$tool/render.cpp" src/ui.cpp src/battle_fx.cpp src/nav_icons.cpp src/assets.cpp \
  "$out"/desk_*.o "$out/scenery.o" "$build/lib/liblvgl.a" -lm -o "$out/render"
"$out/render" "$out"
