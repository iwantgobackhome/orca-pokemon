"""The assembler's .incbin contents are inputs to scenery.S.o."""
Import("env")
for asset in ("scenery.bin","christmas.bin","tables.bin","badges.bin","sleep.bin","ornaments.bin"):
    env.Depends("$BUILD_DIR/src/scenery.S.o", env.File("$PROJECT_DIR/assets/"+asset))
