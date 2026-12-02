"""Run with PYTHONIOENCODING=utf-8 and Python Playwright + local Chrome.

For interactive playback serve the repository root with
python -m http.server 8080 --bind 127.0.0.1 and open /tests/isekai-preview.html.
Set PANEL_SHOTS to change the screenshot directory.
"""
import json
import os
import sys
from io import BytesIO
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
SHOTS = Path(os.getenv("PANEL_SHOTS", ROOT / "tests/preview/isekai"))
FIXTURES = json.loads((ROOT / "tests/preview/isekai-fixtures.json").read_text("utf-8"))


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webp": "image/webp"}

    def log_message(self, *args):
        pass


def check_fixtures():
    for map_id, run in FIXTURES.items():
        floors = {f["floor"]: f for f in run["floors"]}
        assert len(floors) == 3 and len(run["frames"]) == 198
        known = set()
        for number, f in enumerate(run["frames"], 1):
            floor = floors[f["floor"]]
            w, h = floor["w"], floor["h"]
            assert floor["mapId"] == map_id and len(floor["tiles"]) == w * h
            assert set(floor["tiles"]) <= set(range(5))
            if f.get("moment", {}).get("kind") == "enter":
                known = set()
            revealed = set(f["revealed"])
            assert known <= revealed and all(0 <= i < w * h for i in revealed)
            known = revealed
            assert number == f["turn"] and 0 <= f["focus"] <= 100 and 0 <= f["hp"] <= f["maxHp"]
            x, y = f["pos"]
            assert x + y * w in revealed and floor["tiles"][x + y * w] in (1, 3)
            assert f["facing"] in ("up", "right", "down", "left")
            if "moment" in f:
                assert (f["moment"]["turn"], f["moment"]["floor"]) == (number, f["floor"])


def until_turn(page, turn, step=48):
    current = page.locator(".isekai-turn")
    for _ in range(600):
        if current.inner_text() == f"{turn}턴":
            return
        page.clock.run_for(step)
    raise AssertionError(f"Expected turn {turn}, saw {current.inner_text()}")


def capture(page, name):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    view = page.get_by_role("region", name="이세계 수련 관전")
    view.screenshot(path=SHOTS / (name + ".png"))


def open_map(page, url, name, mode="live"):
    page.goto(f"{url}?map={name}&mode={mode}")
    page.locator(".isekai-view").wait_for(state="attached")
    page.clock.run_for(32)


def check_playback(browser, url):
    page = browser.new_page(viewport={"width": 548, "height": 720})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""{
      window.atlasRows = new Set();
      window.drawnArt = new Set();
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
        if (image instanceof HTMLImageElement) {
          const path = new URL(image.src).pathname;
          drawnArt.add(path);
          if (this.canvas.width !== 48 && path.endsWith('/spritesheet.webp')) atlasRows.add(Math.floor(args[1] / 208));
        }
        return draw.call(this, image, ...args);
      };
    }""")
    page.clock.install(time=1_800_000_000_000)
    page.clock.pause_at(1_800_000_002_000)
    for name, turn in [("forest", 25), ("coast", 30), ("cavern", 39), ("snowfield", 55), ("volcano", 28)]:
        open_map(page, url, name)
        until_turn(page, turn)
        run = FIXTURES[name]
        source = f"/pets/{run['speciesId']}.codex-pet/spritesheet.webp"
        assert page.evaluate("p => drawnArt.has(p) && atlasRows.size >= 2", source)
        assert page.evaluate("[...drawnArt].some(p => p.startsWith('/sprites/dex/'))")
        expect(page.locator(".isekai-path")).to_contain_text("~/" + name)
        expect(page.locator(".isekai-log")).to_contain_text("회로 틈")
        expect(page.locator(".isekai-status")).to_have_text("관전 중")
        expect(page.get_by_role("progressbar", name="HP")).to_have_js_property("value", run["frames"][turn - 1]["hp"])
        if name == "cavern":
            expect(page.locator(".isekai-notice")).to_have_text("버그 발생")
            expect(page.locator(".isekai-notice")).to_be_visible()
        capture(page, name + "-520")
    open_map(page, url, "volcano", "trail")
    until_turn(page, 24, 32)
    page.clock.run_for(500)
    expect(page.locator(".isekai-turn")).to_have_text("24턴")
    expect(page.locator(".isekai-status")).to_have_text("발자취 재생")
    page.clock.run_for(20_000)
    until_turn(page, 198)
    page.clock.run_for(900)
    expect(page.locator(".isekai-status")).to_have_text("최심부 도달")
    expect(page.locator(".isekai-floor")).to_have_text("15층")
    expect(page.locator(".isekai-path")).to_have_text("~/volcano/clock/thermal/core")
    expect(page.locator(".isekai-log")).to_contain_text("데이터 결정")
    capture(page, "footprint-clear-520")
    assert not errors, errors
    page.close()


def check_narrow(browser, url):
    page = browser.new_page(viewport={"width": 320, "height": 650}, device_scale_factor=1.5, reduced_motion="reduce")
    page.clock.install(time=1_800_000_000_000)
    page.clock.pause_at(1_800_000_002_000)
    open_map(page, url, "coast", "trail")
    until_turn(page, 24)
    page.clock.run_for(400)
    capture(page, "footprint-coast-320")
    assert page.locator("canvas").evaluate("c => c.width === Math.round(c.getBoundingClientRect().width * devicePixelRatio)")
    # Exercise the isolated host's data-URL resolver, idle timeout, overlapping
    # delivery, missing next layout, changed speed, and teardown with pending art.
    embedded_url = urljoin(url, "isekai-fixture-host")
    page.route(embedded_url, lambda route: route.fulfill(content_type="text/html", headers={
        "Content-Security-Policy": "img-src data:"
    }, body='<meta charset="utf-8"><link rel="stylesheet" href="../panel/isekai-view.css">'
            '<script src="../panel/isekai-view.js" defer></script><main></main>'))
    page.goto(embedded_url)
    page.evaluate("""async () => {
      const fixture = (await (await fetch('./preview/isekai-fixtures.json')).json()).cavern;
      const host = document.querySelector('main');
      window.sample = fixture;
      window.loadedPaths = [];
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
        if (image instanceof HTMLImageElement && image.src.startsWith('data:image/webp') && this.canvas.width !== 48)
          window.drewDataAtlas = true;
        return draw.call(this, image, ...args);
      };
      window.testView = createIsekaiView(host, {speciesId: fixture.speciesId, restAfterMs: 600,
        resolveAsset: async path => {
          const response = await fetch('../' + path);
          const blob = await response.blob();
          const src = await new Promise(resolve => {
            const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob);
          });
          window.loadedPaths.push(path); return src;
        }});
      window.testView.setFloor(fixture.floors[0]);
      window.testView.push(fixture.frames.slice(0, 2));
      window.testView.push(fixture.frames.slice(0, 2));
    }""")
    view = page.locator(".isekai-view").last
    page.clock.run_for(400)
    expect(view.locator(".isekai-turn")).to_have_text("2턴")
    expect(view.locator("li")).to_have_count(1)
    page.clock.run_for(700)
    expect(view.locator(".isekai-camp")).to_be_visible()
    for _ in range(40):
        if page.evaluate("window.drewDataAtlas"):
            break
        page.clock.run_for(48)
    assert page.evaluate("loadedPaths.includes('pets/25.codex-pet/spritesheet.webp')")
    assert page.evaluate("window.drewDataAtlas")
    page.evaluate("""() => {
      testView.setSpeed(4); testView.push(sample.frames.slice(65, 68));
    }""")
    page.clock.run_for(500)
    expect(view.locator(".isekai-turn")).to_have_text("66턴")
    page.evaluate("testView.setFloor(sample.floors[1])")
    page.clock.run_for(230)
    expect(view.locator(".isekai-turn")).to_have_text("68턴")
    expect(view.locator(".isekai-path")).to_have_text("~/cavern/legacy/archive")
    page.evaluate("testView.setPath('~/cavern/legacy/test'); testView.setResting(true)")
    expect(view.locator(".isekai-path")).to_have_text("~/cavern/legacy/test")
    expect(view.locator(".isekai-camp")).to_be_visible()
    page.evaluate("testView.destroy()")
    page.clock.run_for(1000)
    expect(page.locator(".isekai-view")).to_have_count(0)
    check_fog(page)
    page.close()


def check_fog(page):
    page.evaluate("""() => {
      const cols = 7, rows = 5;
      const tiles = Array.from({length: cols * rows}, (_, i) => i % cols === 3 ? 0 : 1);
      const view = createIsekaiView(document.querySelector('main'));
      view.setFloor({mapId: 'forest', floor: 1, w: cols, h: rows, tiles});
      window.sampleTurn = (turn, pos, discovered) => view.push([{turn, pos, floor: 1,
        facing: 'right', hp: 1, maxHp: 1, focus: 0, enemies: [], items: [], revealed: discovered}]);
      window.tileLight = () => {
        const canvas = document.querySelector('canvas'), scale = 3;
        const width = Math.ceil(canvas.width / scale), height = Math.ceil(canvas.height / scale);
        const x = -Math.round((cols * 16 - width) / 2) + 4 * 16 + 7;
        const y = -Math.round((rows * 16 - height) / 2) + 2 * 16 + 7;
        const color = canvas.getContext('2d').getImageData(x * scale, y * scale, 1, 1).data;
        return color[0] + color[1] + color[2];
      };
      sampleTurn(1, [1, 2], [15]);
    }""")
    page.clock.run_for(400)
    dark = page.evaluate("tileLight()")
    page.evaluate("sampleTurn(2, [1, 2], [15, 18])")
    page.clock.run_for(400)
    dim = page.evaluate("tileLight()")
    page.evaluate("sampleTurn(3, [4, 1], [11, 18])")
    page.clock.run_for(400)
    bright = page.evaluate("tileLight()")
    assert dark < dim < bright, (dark, dim, bright)


def capture_guide(browser, url):
    """Capture actual spectator pixels for the four in-panel guide pages."""
    output = ROOT / "panel/guide"
    output.mkdir(exist_ok=True)
    page = browser.new_page(viewport={"width": 460, "height": 700}, reduced_motion="reduce")
    for index, (biome, turn) in enumerate([("forest", 25), ("snowfield", 55), ("volcano", 198), ("coast", 45)], 1):
        page.goto(url + "?map=" + biome)
        page.locator(".isekai-map").wait_for()
        page.evaluate("""async ([biome,turn,index]) => {
          const fixture=(await (await fetch('./preview/isekai-fixtures.json')).json())[biome];
          document.querySelector('main').hidden=true;
          const box=document.createElement('section');document.body.append(box);box.id='guide-capture';
          const view=createIsekaiView(box,{speciesId:fixture.speciesId});
          const frames=fixture.frames.slice(0,turn);
          if (index===4) {
            view.playFootprint(frames.filter(f=>f.moment).slice(-3),{floors:fixture.floors});
            view.setSpeed(8);
          } else view.push([frames.at(-1)],{floors:fixture.floors});
          if(index===2) view.setResting(true);
        }""", [biome,turn,index])
        region = page.locator("#guide-capture")
        if index == 4:
            expect(region.locator(".isekai-log li")).to_have_count(3)
        else:
            expect(region.locator(".isekai-turn")).to_have_text(f"{turn}턴")
        page.wait_for_load_state("networkidle")
        stage = region.locator(".isekai-stage")
        if index == 4:
            bounds = region.bounding_box()
            bottom = region.locator(".isekai-journal").bounding_box()
            height = round(bounds["width"]/2.1)
            clip = {"x":bounds["x"], "y":bottom["y"]+bottom["height"]-height, "width":bounds["width"], "height":height}
            pixels = page.screenshot(clip=clip)
        else:
            pixels = stage.screenshot()
        shot = Image.open(BytesIO(pixels)).convert("RGB")
        height = round(shot.width/2.1)
        top = max(0,(shot.height-height)//2)
        shot.crop((0,top,shot.width,min(top+height,shot.height))).save(output/f"training-{index}.webp", "WEBP", quality=85, method=6)
    page.close()


def main():
    check_fixtures()
    SHOTS.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=ROOT))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{server.server_port}/tests/isekai-preview.html"
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)
            try:
                if "--guide-images" in sys.argv:
                    capture_guide(browser, url)
                    return
                check_playback(browser, url)
                check_narrow(browser, url)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
    print(f"PASS · 5 maps / 990 frames / live, timelapse, reduced motion, rest, resize, teardown · {SHOTS}")


if __name__ == "__main__":
    main()
