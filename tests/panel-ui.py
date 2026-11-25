"""Run with Python Playwright, Pillow, and local Chrome. Set PANEL_SHOTS to save screenshots."""
import os
import json
from base64 import b64decode
from io import BytesIO
from pathlib import Path
import re
import subprocess
from playwright.sync_api import sync_playwright, expect
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SHOTS = Path(os.environ["PANEL_SHOTS"]) if os.getenv("PANEL_SHOTS") else None


def screenshot(page, name):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=SHOTS / (name + ".png"), animations="disabled")


def check_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    for image in page.locator("main img:visible, dialog img:visible").all():
        expect(image).to_have_js_property("complete", True)
        assert image.evaluate("node => node.naturalWidth > 0")


def check_candy_themes(page, name):
    assert page.viewport_size["width"] == 320
    for theme in ("light", "dark"):
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
        check_width(page)
        dialog = page.locator("dialog[open]")
        if dialog.count():
            assert dialog.evaluate("node => node.scrollWidth <= node.clientWidth")
        screenshot(page, f"{name}-{theme}-320")
    page.evaluate("document.documentElement.classList.remove('dark')")


def check_candy(page, base):
    page.goto(base + "?scene=candy")
    tabs = page.get_by_role("navigation")
    dialog = page.get_by_role("dialog")
    spend = dialog.locator('[data-action="candy"]')
    card = dialog.locator(".candy")

    def game():
        return page.evaluate("() => window.orca.plugin.request('game.get')")

    initial = game()
    uid = next(p["uid"] for p in initial["state"]["box"].values() if p["speciesId"] == 25)
    capped = next(p["uid"] for p in initial["state"]["box"].values() if p["speciesId"] == 26)
    initial_size = len(initial["state"]["box"])

    # Cache the undiscovered root's full catalog row before drawing the candy label.
    tabs.get_by_role("button", name="도감").click()
    page.get_by_role("searchbox").fill("172")
    expect(page.locator('.dex-item[data-id="172"]')).to_contain_text("???")
    tabs.get_by_role("button", name="파티").click()
    boxed = page.locator(f'#party [data-uid="{uid}"]')
    boxed.click()
    expect(dialog).to_contain_text("보관함")
    expect(card).to_contain_text("보유 0개 · +556 EXP")
    expect(spend).to_have_accessible_name("사탕 없음")
    expect(spend).to_be_disabled()
    assert "피츄" not in dialog.inner_html()
    page.keyboard.press("Escape")

    tabs.get_by_role("button", name="탐험").click()
    for count in (1, 2):
        page.evaluate("() => window.orca.plugin.request('fixture.tool')")
        expect(page.locator(".hero-title")).to_have_text("피카츄")
        page.get_by_role("button", name="볼 던지기").click()
        result = page.locator(".outcome")
        expect(result).to_contain_text("잡았어요")
        expect(result).to_contain_text("사탕")
        expect(result).to_contain_text("적용 확률")
        assert "피츄" not in result.inner_text()
        after = game()
        assert after["candyByMember"][uid]["count"] == count
        assert len(after["state"]["box"]) == initial_size + count
    check_candy_themes(page, "duplicate-reward")

    tabs.get_by_role("button", name="파티").click()
    page.locator(f'#party [data-uid="{capped}"]').click()
    expect(card).to_contain_text("보유 2개 · +0 EXP")
    expect(spend).to_have_accessible_name("최고 레벨")
    expect(spend).to_be_disabled()
    check_candy_themes(page, "candy-level-cap")
    page.keyboard.press("Escape")
    boxed.click()
    expect(card).to_contain_text("보유 2개 · +556 EXP")
    assert "피츄" not in dialog.aria_snapshot()
    check_candy_themes(page, "candy-box")
    # Hold the bridge response until two more attempts have reached the control.
    page.evaluate("""() => {
      const request = window.orca.plugin.request;
      window.candyRequests = [];
      window.orca.plugin.request = async (name,input) => {
        if (name === 'game.action' && input.type === 'candy') {
          window.candyRequests.push(input);
          if (window.candyRequests.length === 1)
            await new Promise(resolve => {window.releaseCandy = resolve});
        }
        return request(name,input);
      };
    }""")
    spend.click()
    expect(spend).to_be_disabled()
    spend.evaluate("button => {button.click(); button.click()}")
    sent = {"type":"candy", "uid":uid, "expectedCount":2}
    assert page.evaluate("window.candyRequests") == [sent]
    page.evaluate("window.releaseCandy()")
    expect(dialog).to_have_accessible_name("라이츄")
    expect(card).to_contain_text("보유 1개 · +603 EXP")
    notice = dialog.get_by_role("status")
    for content in ("사탕", "피카츄", "라이츄", "진화"):
        expect(notice).to_contain_text(content)
    assert "피츄" not in notice.inner_text()
    expect(dialog.locator("dt", has_text="경험치").locator("+ dd")).to_have_text("555")
    check_candy_themes(page, "candy-evolution")

    # The transport replays the first packet on the next click. The actual panel
    # shows the host's transient rejection, including after its scheduled reread.
    page.evaluate("""() => {
      const request = window.orca.plugin.request;
      window.orca.plugin.request = (name,input) => {
        if (name === 'game.action' && input.type === 'candy') {
          window.orca.plugin.request = request;
          return request(name,window.candyRequests[0]);
        }
        return request(name,input);
      };
    }""")
    with page.expect_response(lambda response: response.request.method == "POST" and
                              response.request.post_data_json["name"] == "game.get"):
        spend.click()
    expect(notice).to_contain_text("사탕 수량")
    assert page.evaluate("window.candyRequests") == [sent, sent]
    replay = game()
    assert replay["state"]["lastResult"]["kind"] == "candy"
    assert replay["state"]["box"][uid]["exp"] == 555 and replay["candyByMember"][uid]["count"] == 1
    expect(card).to_contain_text("보유 1개")
    page.keyboard.press("Escape")
    caught = next(key for key in after["state"]["party"] if key not in initial["state"]["box"])
    page.locator(f'#party [data-uid="{caught}"]').click()
    expect(card).to_contain_text("보유 1개 · +5 EXP")
    spend.click()
    expect(card).to_contain_text("보유 0개")
    expect(spend).to_be_disabled()
    expect(dialog.locator("dt", has_text="경험치").locator("+ dd")).to_have_text("5")
    check_candy_themes(page, "candy-empty")
    page.keyboard.press("Escape")
    boxed.click()
    expect(card).to_contain_text("보유 0개")
    expect(spend).to_be_disabled()
    page.keyboard.press("Escape")


def expect_buddy_art(page, number, name):
    stage = page.get_by_role("img", name=name + "의 대기 모습", exact=True)
    sheet = stage.locator(".buddy-idle")
    expect(sheet).to_be_visible()
    expect(sheet).to_have_attribute("src", re.compile(r"^data:image/webp;base64,"))
    assert sheet.evaluate("img => getComputedStyle(img).imageRendering") == "pixelated"
    expected = (ROOT / f"pets/panel-idle/{number}.webp").read_bytes()
    assert b64decode(sheet.get_attribute("src").split(",")[1]) == expected
    return stage, sheet


def check_idle_frames(page):
    stage, sheet = expect_buddy_art(page, 1, "이상해씨")
    bounds = stage.bounding_box()
    assert (bounds["width"], bounds["height"]) == (96, 104)
    with Image.open(ROOT / "pets/1.codex-pet/spritesheet.webp") as atlas:
        strip = atlas.crop((0, 0, 1536, 208)).resize((768, 104), Image.Resampling.NEAREST).convert("RGBA")

    def check_frame(index):
        assert stage.bounding_box() == bounds
        bitmap = Image.open(BytesIO(stage.screenshot())).convert("RGB")
        expected = strip.crop((index*96, 0, (index+1)*96, 104))
        interior = expected.getchannel("A").filter(ImageFilter.MinFilter(3))
        colors = [(expected.getpixel((x,y)), bitmap.getpixel((x,y))) for y in range(104)
                  for x in range(96) if interior.getpixel((x,y)) == 255]
        assert len(colors) > 100
        assert sum(all(abs(a-b) <= 2 for a,b in zip(src,actual)) for src,actual in colors) >= .99*len(colors)

    # Seek through every native hold, including the first frame of the next cycle.
    captures = []
    for index, moment in enumerate([1, 1681, 2341, 3001, 3841, 4681, 6601]):
        sheet.evaluate("""(img, ms) => {
          const anim=img.getAnimations()[0]; anim.pause(); anim.currentTime=ms;
        }""", moment)
        check_frame(index % 6)
        if SHOTS and index < 6:
            captures.append(Image.open(BytesIO(page.locator("#home .hero").screenshot())).convert("RGB"))
    if captures:
        SHOTS.mkdir(parents=True, exist_ok=True)
        captures[0].save(SHOTS / "companion-exploration-idle.webp", save_all=True,
                         append_images=captures[1:], duration=[1680,660,660,840,840,1920], loop=0, lossless=True)
    page.emulate_media(reduced_motion="reduce")
    assert sheet.evaluate("img => img.getAnimations().length") == 0
    for theme in ("light", "dark"):
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
        check_frame(0)
        check_width(page)
        screenshot(page, f"companion-idle-{theme}-320")
    page.evaluate("document.documentElement.classList.remove('dark')")
    page.emulate_media(reduced_motion="no-preference")


def check_companion_guides(page, base):
    page.goto(base + "?scene=companions&images=data")
    tabs = page.get_by_role("navigation")
    check_idle_frames(page)
    tabs.get_by_role("button", name="파티", exact=True).click()
    dialog = page.get_by_role("dialog")
    guide = dialog.locator("#companion-guide")
    summary = guide.locator("summary")
    catalog = json.loads((ROOT / "data/pokedex.json").read_text(encoding="utf-8"))

    path = guide.locator("#companion-manifest")
    for number in [*range(1, 10), 133, 1025]:
        name = catalog[number - 1]["name"]
        member = page.locator("#party .member").filter(has=page.get_by_text(name, exact=True))
        member.click()
        if number != 1:
            expect(guide).to_be_hidden()
            expect(path).to_have_value("")
            dialog.get_by_role("button", name="동행으로 선택").click()
            expect(member).to_contain_text("동행")
            member.click()
        expect(summary).to_have_accessible_name("Orca 동행 펫으로 가져오는 방법")
        expect(guide).to_have_js_property("open", False)
        summary.focus()
        page.keyboard.press("Enter")
        expect(summary).to_be_focused()
        expect(guide).to_have_js_property("open", True)
        expect(guide).to_contain_text("애완동물 선택 → .codex-pet 번들 가져오기")
        expect(guide).not_to_contain_text(re.compile(r"Python|Pillow|build-buddy"))
        relative = f"pets/{number}.codex-pet/pet.json"
        expect(path).to_have_accessible_name("가져올 파일 경로")
        expect(path).to_have_value(relative)
        page.keyboard.press("Tab")
        expect(path).to_be_focused()
        path.click()
        assert path.evaluate("input => input.value.slice(input.selectionStart,input.selectionEnd)") == relative
        manifest = json.loads((ROOT / relative).read_text(encoding="utf-8"))
        assert manifest["displayName"] == name and ((ROOT / relative).parent / manifest["spritesheetPath"]).is_file()
        assert dialog.evaluate("node => node.scrollWidth <= node.clientWidth")
        if number in (4,1025):
            dialog.evaluate("node => node.scrollTop=node.scrollHeight")
            screenshot(page, f"companion-{number}-320")
        summary.focus()
        page.keyboard.press("Space")
        expect(guide).to_have_js_property("open", False)
        page.keyboard.press("Escape")
        expect(member).to_be_focused()
        if number in (4, 133, 1025):
            tabs.get_by_role("button", name="탐험").click()
            expect_buddy_art(page, number, name)
            if number == 1025:
                page.reload()
                expect(page.locator(".hero-title")).to_have_text(name)
                expect_buddy_art(page, number, name)
                screenshot(page, "companion-1025-reload-320")
            tabs.get_by_role("button", name="파티").click()


def check_buddy_updates(page, base):
    page.goto(base + "?scene=companions")
    expect_buddy_art(page, 1, "이상해씨")
    # A delayed strip from an earlier buddy must never land on the new hero.
    page.evaluate("""() => {
      const request=window.orca.plugin.request;
      window.stripReads=[];
      window.orca.plugin.request=async (name,input) => {
        const result=await request(name,input);
        if (name==='buddy.sprite') {
          window.stripReads.push(input.speciesId);
          if (input.speciesId===4) await new Promise(resolve => {
            window.releaseStrip=resolve;
            document.body.dataset.heldStrip='4';
          });
        }
        return result;
      };
      window.switchBuddy=async id => {
        const {state}=await request('game.get');
        const {uid}=Object.values(state.box).find(member => member.speciesId===id);
        await request('game.action',{type:'buddy',uid});
      };
    }""")
    page.evaluate("window.switchBuddy(4)")
    expect(page.locator("body")).to_have_attribute("data-held-strip", "4")
    expect(page.locator("#buddy-art .art")).to_have_attribute("data-sprite", "4")
    page.evaluate("window.switchBuddy(1025)")
    expect_buddy_art(page, 1025, "복숭악동")
    page.evaluate("window.releaseStrip()")
    page.emulate_media(reduced_motion="reduce")
    for tab in ("파티", "탐험"):
        page.get_by_role("navigation").get_by_role("button", name=tab).click()
    with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.get"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect_buddy_art(page, 1025, "복숭악동")
    assert page.evaluate("window.stripReads") == [4, 1025]
    page.emulate_media(reduced_motion="no-preference")

    # A missing strip or a WebP that fails decoding must leave the normal species image in place.
    for url in (None, "data:image/webp;base64,YmFk"):
        def simulate_failure(route):
            if route.request.post_data_json["name"] == "buddy.sprite":
                route.fulfill(json={"url": url})
            else:
                route.continue_()

        page.route("**/fixture/*", simulate_failure)
        with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "buddy.sprite"):
            page.reload()
        stage = page.get_by_role("img", name="복숭악동의 대기 모습")
        expect(stage.locator(".art")).to_have_attribute("data-sprite", "1025")
        expect(stage.locator(".buddy-idle")).to_have_count(0)
        check_width(page)
        page.unroute("**/fixture/*", simulate_failure)


def check_silhouette(image, dark):
    expect(image).to_be_visible()
    assert "brightness(0)" in image.evaluate("img => getComputedStyle(img).filter")
    expect(image).to_have_js_property("complete", True)
    assert image.evaluate("img => img.naturalWidth > 0")
    rendered = Image.open(BytesIO(image.screenshot())).convert("RGB")
    with Image.open(ROOT / "sprites/dex/774.png") as original:
        alpha = original.convert("RGBA").getchannel("A").resize(rendered.size, Image.Resampling.BILINEAR)
    # Ignore antialiased edges. All opaque interior pixels should have the same
    # neutral fill, and the surrounding transparent area should reveal the tile.
    inside = alpha.filter(ImageFilter.MinFilter(3))
    subject = [rendered.getpixel((x,y)) for y in range(rendered.height) for x in range(rendered.width)
               if inside.getpixel((x,y)) >= 252]
    assert len(subject) > 50
    shade = 212 if dark else 56
    assert sum(all(abs(v-shade) <= 2 for v in p) for p in subject) >= len(subject) * .98
    middle = rendered.width // 2
    background = next(rendered.getpixel((middle,y)) for y in range(rendered.height) if alpha.getpixel((middle,y)) == 0)
    assert abs(sum(background)/3-shade) > 120


def check_discovery(page, base):
    page.goto(base+"?scene=discovery")
    tabs = page.get_by_role("navigation")
    dialog = page.get_by_role("dialog")
    query = page.get_by_role("searchbox")
    row = page.locator('.dex-item[data-id="774"]')
    art = row.locator("img")
    tabs.get_by_role("button", name="도감").click()
    for undiscovered_name in ["메테노", "Minior"]:
        query.fill(undiscovered_name)
        expect(page.get_by_text("조건에 맞는 포켓몬이 없어요.", exact=False)).to_be_visible()
        expect(row).to_have_count(0)
    page.evaluate("""() => {
      window.unmaskedFrames=[];
      window.identityWatch=new MutationObserver(() => {
        for (const img of document.querySelectorAll('#dex-rows img[data-sprite="774"], dialog img[data-sprite="774"]')) {
          if (!getComputedStyle(img).filter.includes('brightness(0)')) window.unmaskedFrames.push(img.className);
        }
      });
      window.identityWatch.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','src']});
    }""")
    query.fill("774")
    expect(row).to_contain_text("???")
    expect(row).to_contain_text("#0774")
    expect(row).to_contain_text("미발견")
    assert "메테노" not in row.aria_snapshot()
    for dark in (False, True):
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
        check_silhouette(art,dark)
        row.click()
        expect(dialog).to_have_accessible_name("???")
        expect(dialog).to_contain_text("형태 1")
        expect(dialog).to_contain_text("형태 2")
        for known in ["메테노", "Minior", "유성의 모습", "코어의 모습"]:
            assert known not in dialog.aria_snapshot()
            assert known not in dialog.inner_html()
        for odds in ["47.75%", "58%", "14%", "21%", "81.5%", "95%"]:
            expect(dialog).to_contain_text(odds)
        for field, label in [("encounterChance","다음 도구 호출"), ("eligibleEncounterChance","조우 가능한 호출")]:
            expected = page.evaluate("""async f => {
              const {rows} = await window.orca.plugin.request('dex.page',{query:'774',limit:1});
              return new Intl.NumberFormat('ko-KR',{style:'percent',maximumSignificantDigits:4}).format(rows[0][f])
            }""", field)
            expect(dialog.locator("dt", has_text=label).locator("+ dd")).to_have_text(expected)
        check_silhouette(dialog.locator("img"),dark)
        screenshot(page, "discovery-modal-"+("dark" if dark else "light"))
        page.keyboard.press("Escape")
    assert page.evaluate("() => {window.identityWatch.disconnect(); return window.unmaskedFrames}") == []
    # The test bridge injects an eligible host tool event; the real reducer
    # discovers the species and the open panel receives the standard push.
    page.evaluate("() => window.orca.plugin.request('fixture.tool')")
    expect(row).to_contain_text("메테노")
    expect(row.locator(".discovery")).to_have_text("발견")
    assert art.evaluate("img => getComputedStyle(img).filter") == "none"
    query.fill("Minior")
    expect(row).to_contain_text("메테노")
    row.click()
    expect(dialog).to_have_accessible_name("메테노")
    expect(dialog).to_contain_text("유성의 모습")
    page.keyboard.press("Escape")
    for status in ["발견", "잡음"]:
        tabs.get_by_role("button", name="탐험").click()
        expect(page.locator(".hero-title")).to_have_text("메테노")
        expect(page.locator(".ring-stage img")).to_have_css("filter", "none")
        page.get_by_role("button", name="볼 던지기").click()
        expect(page.locator(".outcome")).to_contain_text("다시 던질 수 있어요" if status=="발견" else "잡았어요")
        tabs.get_by_role("button", name="도감").click()
        expect(row).to_contain_text("메테노")
        expect(row.locator(".discovery")).to_have_text(status)
    row.click()
    expect(dialog).to_have_accessible_name("메테노")
    page.evaluate("() => window.orca.plugin.request('fixture.restore')")
    expect(dialog).to_have_accessible_name("???")
    expect(dialog.locator(".silhouette")).to_be_visible()
    page.keyboard.press("Escape")
    expect(row).to_have_count(0)


def check_themes(page, base):
    tabs = page.get_by_role("navigation")
    for scene in ("home","wild","dex"):
        page.goto(base+"?scene="+("wild" if scene=="wild" else "discovery"))
        if scene=="dex":
            tabs.get_by_role("button", name="도감").click()
            expect(page.locator('.dex-item[data-id="2"]')).to_contain_text("???")
        else:
            expect(page.locator(".hero-title")).to_contain_text("메테노" if scene=="wild" else "이상해씨")
        for width in (320,760):
            page.set_viewport_size({"width":width,"height":760})
            for dark in (False,True):
                page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)",dark)
                check_width(page)
                if scene=="wild" and width==320:
                    for selector, upper in [(".brand-ball", (239,52,68)), (".ball-options .ball", (239,52,68)),
                                            (".ball-options .greatBall", (36,92,192))]:
                        icon = Image.open(BytesIO(page.locator(selector).screenshot())).convert("RGB")
                        w, h = icon.size
                        assert icon.getpixel((w//2,h//5)) == upper
                        assert icon.getpixel((w//5,h//2)) == (23,27,33)
                        assert icon.getpixel((w//2,h//2)) == icon.getpixel((w//2,h*4//5)) == (255,255,255)
                        if selector.endswith("greatBall"):
                            assert any(rgb == (244,61,67) for _,rgb in icon.getcolors())
                screenshot(page,f"pokedex-{scene}-{'dark' if dark else 'light'}-{width}")
    page.set_viewport_size({"width":320,"height":760})


def run(page, base):
    def visit(scene):
        page.goto(base + "?scene=" + scene)

    def tab(name):
        page.get_by_role("navigation").get_by_role("button", name=name, exact=True).click()

    def click(name, exact=True):
        page.get_by_role("button", name=name, exact=exact).click()

    dialog = page.get_by_role("dialog")
    page.set_viewport_size({"width": 320, "height": 760})
    visit("starter")
    expect(page.get_by_text("첫 파트너를 골라요")).to_be_visible()
    check_width(page)
    screenshot(page, "starter-320")
    click("파이리", False)
    expect(dialog).to_contain_text("파이리")
    click("함께 시작")
    expect(page.locator(".hero-title")).to_have_text("파이리")

    idle_reads = []
    def count_strips(req):
        if req.method == "POST" and req.post_data_json["name"] == "buddy.sprite":
            idle_reads.append(req.post_data_json["input"]["speciesId"])
    page.on("request", count_strips)
    visit("wild")
    expect(page.locator(".hero-title")).to_have_text("메테노")
    expect(page.locator(".ring-stage img")).to_have_attribute("data-sprite", "774")
    expect_buddy_art(page, 1, "이상해씨")
    expect(page.locator("#home .member .buddy-idle")).to_have_count(1)
    expect(page.locator(".ring-stage .buddy-idle")).to_have_count(0)
    expect(page.locator("#wild-countdown")).to_contain_text("남음")
    expect(page.locator(".ball-option").first).to_contain_text("기본 14%")
    expect(page.locator(".ball-option").last).to_contain_text("기본 21%")
    check_width(page)
    screenshot(page, "wild-320")
    page.set_viewport_size({"width": 760, "height": 720})
    check_width(page)
    screenshot(page, "wild-760")
    page.set_viewport_size({"width": 320, "height": 760})
    tab("도감")
    query = page.get_by_role("searchbox")
    query.fill("774")
    expect(page.locator(".dex-item")).to_have_count(1)
    page.locator(".dex-item", has_text="메테노").click()
    expect(dialog).to_contain_text("유성의 모습")
    expect(dialog).to_contain_text("코어의 모습")
    expect(dialog).to_contain_text("95%")
    expect(dialog.locator("dt", has_text="다음 도구 호출").locator("+ dd")).to_have_text("0%")
    assert dialog.locator("dt", has_text="조우 가능한 호출").locator("+ dd").inner_text() != "0%"
    check_width(page)
    screenshot(page, "minior-320")
    page.keyboard.press("Escape")
    expect(page.locator(".dex-item")).to_be_focused()
    query.fill("")
    page.get_by_label("타입 필터").select_option("water")
    page.get_by_label("세대 필터").select_option("1")
    expect(page.locator(".dex-item").first).to_contain_text("꼬부기")
    click("다음")
    expect(page.locator(".pager")).to_contain_text("17")
    query.fill("없는포켓몬")
    expect(page.get_by_text("조건에 맞는 포켓몬이 없어요.", exact=False)).to_be_visible()
    tab("탐험")
    click("슈퍼볼", False)
    expect(page.locator('[data-ball="greatBall"]')).to_have_attribute("aria-pressed", "true")
    page.evaluate("""document.addEventListener('click',event => {
      if (event.target.closest('[data-action=throw]')) document.body.dataset.atThrow=document.getElementById('live-timing').textContent;
    }, {capture:true})""")
    page.get_by_role("button", name="볼 던지기").focus()
    page.keyboard.press("Enter")
    result = page.locator(".outcome")
    expect(result).to_contain_text("잡았어요! 메테노")
    text = result.inner_text()
    timing, percent = map(float, re.search(r"타이밍 ([\d.]+)배 · 적용 확률 ([\d.]+)%", text).groups())
    assert abs(percent - min(95, 21 * timing)) < .01
    before = page.locator("body").get_attribute("data-at-throw")
    assert list(map(float, re.findall(r"[\d.]+", before))) == [timing,percent], before
    expect(page.locator("#home")).to_contain_text("슈퍼볼 2")
    expect_buddy_art(page, 1, "이상해씨")
    expect(page.locator("#home .hero .buddy-idle")).to_have_count(1)
    assert page.locator("#home .hero .buddy-idle").evaluate("img => parseFloat(img.style.animationDelay)") < 0
    assert idle_reads == [1]
    page.remove_listener("request", count_strips)
    tab("파티")
    expect(page.get_by_role("progressbar")).to_have_attribute("value", "84500")
    click("이상해씨", False)
    expect(dialog.locator(".candy h3")).to_have_text("이상해씨 계열 사탕")
    expect(dialog.locator('[data-action="evolve-preview"]')).to_have_count(0)
    page.evaluate("() => window.orca.plugin.request('fixture.done')")
    expect(dialog).to_have_accessible_name("이상해풀")
    expect(dialog.locator("#companion-manifest")).to_have_value("pets/2.codex-pet/pet.json")
    expect(dialog.get_by_role("status")).to_contain_text("이상해풀")
    expect(dialog.get_by_role("status")).to_contain_text("진화")
    page.keyboard.press("Escape")
    expect(page.locator("#notice")).to_contain_text("이상해풀")
    tab("탐험")
    expect_buddy_art(page, 2, "이상해풀")
    tab("파티")
    click("이브이", False)
    click("파티에 넣기")
    expect(page.locator(".roster-layout > div").first).to_contain_text("이브이")
    click("이브이", False)
    click("동행으로 선택")
    expect(page.locator("#party .member", has_text="이브이")).to_contain_text("동행")
    page.evaluate("() => window.orca.plugin.request('fixture.done')")
    expect(page.locator("#party .member", has_text="이브이")).to_contain_text("진화 선택 가능")
    click("이브이", False)
    expect(dialog.get_by_role("heading", name="진화할 포켓몬 선택")).to_be_visible()
    expect(dialog.get_by_role("button", name="샤미드 진화 보기")).to_be_visible()
    expect(dialog.get_by_role("button", name="부스터 진화 보기")).to_be_visible()
    check_candy_themes(page, "evolution-choices")
    click("샤미드 진화 보기")
    expect(dialog).to_contain_text("이브이 → 샤미드")
    click("취소")
    expect(page.locator("#party .member", has_text="이브이")).to_be_visible()
    click("이브이", False)
    click("부스터 진화 보기")
    click("진화하기")
    expect(page.locator("#party .member", has_text="부스터")).to_contain_text("동행")
    click("이상해풀", False)
    click("보관함으로 보내기")
    expect(page.locator(".roster-layout > div").last).to_contain_text("이상해풀")
    check_width(page)
    screenshot(page, "party-320")
    tab("저장")
    page.get_by_label("클라이언트 ID", exact=True).fill("fixture")
    page.get_by_label("데스크톱 클라이언트 보안 비밀번호").fill("dummy")
    click("계정 연결 준비")
    expect(page.get_by_label("데스크톱 클라이언트 보안 비밀번호")).to_have_value("")
    expect(page.locator("#sign-in")).to_be_visible()
    click("Google 로그인 열기 ↗")
    expect(page.locator("body")).to_have_attribute("data-opened-by-gesture", "true")
    click("연결 해제")
    dialog.get_by_role("button", name="연결 해제").click()
    expect(page.locator("#sync-pill")).to_have_text("로컬 저장")
    visit("conflict")
    tab("저장")
    click("클라우드 · 두 번째 PC")
    expect(dialog).to_contain_text("두 번째 PC")
    click("취소")
    click("클라우드 · 두 번째 PC")
    click("이 기록 사용")
    expect(page.locator("#sync-pill")).to_have_text("동기화 완료")
    check_width(page)
    for scene, expected in [("miss", "다시 던질 수 있어요"), ("flee", "도망갔어요")]:
        visit(scene)
        click("볼 던지기")
        expect(page.locator(".outcome")).to_contain_text(expected)
        expect(page.locator(".outcome")).to_contain_text("적용 확률")
        expect(page.locator(".ring-stage")).to_have_count(int(scene == "miss"))
    visit("locked")
    tab("도감")
    query.fill("150")
    page.locator('.dex-item[data-id="150"]').click()
    expect(dialog).to_have_accessible_name("???")
    expect(dialog).to_contain_text("500번째 호출부터")
    expect(dialog.locator("dt", has_text="조우 가능한 호출").locator("+ dd")).to_have_text("0%")
    page.keyboard.press("Escape")
    check_themes(page, base)
    check_candy(page, base)
    visit("branch")
    tab("파티")
    click("야돈", False)
    click("동행으로 선택")
    expect(page.locator("#party .member", has_text="야돈")).to_contain_text("동행")
    page.evaluate("() => window.orca.plugin.request('fixture.done')")
    expect(page.locator("#party .member", has_text="야돈")).to_contain_text("진화 선택 가능")
    click("야돈", False)
    expect(dialog.locator('[data-action="evolve-preview"]')).to_have_count(1)
    click("야도란 진화 보기")
    expect(dialog).to_contain_text("야돈 → 야도란")
    click("진화하기")
    expect(page.locator("#party .member", has_text="야도란")).to_contain_text("동행")
    check_discovery(page, base)
    # The same shipped panel recovers its local PNG through dex.sprite if the relative read fails.
    page.route("**/sprites/dex/*.png", lambda route: route.abort())
    visit("wild")
    expect(page.locator(".ring-stage img")).to_have_attribute("src", re.compile(r"^data:image/png;base64,"))
    check_width(page)
    page.evaluate("document.documentElement.classList.add('dark')")
    screenshot(page, "dark-320")
    check_discovery(page, base)
    check_companion_guides(page, base)
    check_buddy_updates(page, base)
    print("PASS: Native buddy idle frames, Korean import paths, selection, evolution, reload, reduced motion, missing/corrupt strips, stale responses and image caching.")
    print("PASS: duplicate catches, shared candy spending in party and box, actual EXP, cap/empty states, double-click and stale replay, undiscovered family masking, automatic evolution and explicit branches, 320px light/dark. Existing starter, capture odds, dex, silhouette, party, companion, sync and keyboard flows passed.")


if __name__ == "__main__":
    with subprocess.Popen(["node", "tests/panel-preview.mjs"], cwd=ROOT, stdout=subprocess.PIPE, text=True) as server:
        try:
            url = server.stdout.readline().strip().split("?")[0]
            assert url.startswith("http://127.0.0.1:")
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome", headless=True)
                page = browser.new_page(locale="ko-KR")
                errors = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                run(page, url)
                assert not errors, errors
                browser.close()
        finally:
            server.terminate()
