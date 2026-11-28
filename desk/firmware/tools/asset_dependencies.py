"""The assembler's .incbin contents are inputs to scenery.S.o."""
import runpy
from pathlib import Path

Import("env")
project = Path(env.subst("$PROJECT_DIR"))
generated = Path(env.subst("$BUILD_DIR")) / "generated"
runpy.run_path(str(project / "tools/build_info.py"))["generate"](generated)
env.Append(CPPPATH=[str(generated)])
env.Depends("$BUILD_DIR/src/scenery.S.o", env.File(str(project.parents[1] / "sprites/trainers/desk/trainers.bin")))
for asset in ("scenery.bin","christmas.bin","tables.bin","badges.bin","sleep.bin","ornaments.bin"):
    env.Depends("$BUILD_DIR/src/scenery.S.o", env.File("$PROJECT_DIR/assets/"+asset))
