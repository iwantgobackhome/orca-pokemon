"""Generate matching metadata for the ESP32 build and the native LVGL renderer."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

firmware = Path(__file__).resolve().parents[1]
repo = firmware.parents[1]


def write_changed(path, content):
    if not path.exists() or path.read_text(encoding="utf8") != content:
        path.write_text(content, encoding="utf8")


def generate(out):
    out.mkdir(parents=True, exist_ok=True)
    version = (firmware / "version.txt").read_text().strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("invalid firmware version")
    revision = subprocess.check_output(
        [os.environ.get("DESK_GIT", "git"), "rev-parse", "--short=7", "HEAD"], cwd=repo, text=True
    ).strip()
    write_changed(out / "desk_version.h",
                  f'#pragma once\n#define DESK_FIRMWARE_VERSION "v{version} ({revision})"\n')
    desk = json.loads((repo / "data/trainer-art.json").read_text(encoding="utf8"))["desk"]
    frames = sorted(desk["frames"].values(), key=lambda frame: frame["offset"])
    rows = ["{%d,%d,%d}," % (frame["offset"], frame["x"], frame["y"]) for frame in frames]
    write_changed(out / "trainer_frames.inc", "\n".join(rows) + "\n")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
