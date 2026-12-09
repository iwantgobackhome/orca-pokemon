"""Run with Python Playwright, Pillow, and local Chrome. Set PANEL_SHOTS to save screenshots."""
import os
import json
from base64 import b64decode
from io import BytesIO
from itertools import product
from pathlib import Path
import re
import subprocess
import zipfile
import time
from urllib.parse import parse_qs, urlencode, urlparse
from playwright.sync_api import sync_playwright, expect
from PIL import Image, ImageChops, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
TRAINER_WIDTH = json.loads((ROOT / "data/trainer-art.json").read_text("utf-8"))["size"][0]
SHOTS = Path(os.environ["PANEL_SHOTS"]) if os.getenv("PANEL_SHOTS") else None
BALL_NAMES = {"ball":"몬스터볼", "greatBall":"슈퍼볼", "ultraBall":"하이퍼볼", "quickBall":"퀵볼", "masterBall":"마스터볼"}


def screenshot(page, name, *, full_page=False):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=SHOTS / (name + ".png"), animations="disabled", full_page=full_page)


def check_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # Walkers and battle effects can leave the scene while images are loading.
    page.wait_for_function("""() => Array.from(document.querySelectorAll('main img, dialog img'))
        .filter(img => img.getClientRects().length && getComputedStyle(img).visibility === 'visible')
        .every(img => img.complete && img.naturalWidth > 0)""", timeout=5000)


def game_snapshot(page):
    return page.evaluate("() => window.orca.plugin.request('game.get')")


def check_onboarding(page, base):
    guides = {"welcome": ("첫 모험", 2), "explore": ("탐험", 3), "battle": ("배틀", 4),
              "party": ("파티", 3), "dex": ("도감", 2), "trainer": ("트레이너", 2),
              "multiplayer": ("멀티플레이", 2), "shop": ("상점", 2)}
    dialog = page.locator("#detail")
    tabs = page.locator(".tabs")
    page.emulate_media(reduced_motion="reduce")

    def guide_open(id):
        expect(dialog).to_have_accessible_name(guides[id][0] + " 안내")
        expect(dialog.locator(".training-guide small")).to_have_text(f"1 / {guides[id][1]}")

    def tab(id):
        tabs.locator(f'[data-nav="{id}"]').press("Enter")

    def close():
        page.keyboard.press("Escape")
        expect(dialog).to_be_hidden()

    page.goto(base + "?scene=guide-onboarding&images=data")
    starter = page.locator('[data-action="starter"]').first
    expect(starter).to_be_visible()
    expect(dialog).to_be_hidden()
    starter.press("Enter")
    expect(dialog).to_have_accessible_name("첫 파트너 선택")
    dialog.get_by_role("button", name="함께 시작").press("Enter")
    guide_open("welcome")
    close()
    # The first landing is reserved for welcome. The next visit to 탐험 gets its own guide.
    for id in ("party", "battle", "multiplayer", "dex", "trainer", "explore", "shop"):
        if id == "shop":
            page.locator("#shop-entry").press("Enter")
        elif id == "multiplayer":
            page.locator(".friends-entry").press("Enter")
        else:
            tab("home" if id == "explore" else id)
        guide_open(id)
        close()
    page.wait_for_function("async () => (await orca.plugin.request('game.get')).state.guides.seen.length === 8")
    page.reload()
    expect(page.locator('#shop-entry')).to_be_visible()
    for target in ("battle", "party", "dex", "trainer", "home"):
        tab(target)
        expect(dialog).to_be_hidden()
    page.locator("#shop-entry").press("Enter")
    expect(dialog).to_be_hidden()
    tab("battle")
    page.locator(".friends-entry").press("Enter")
    expect(dialog).to_be_hidden()
    page.locator("#sync-pill").press("Enter")
    page.get_by_role("button", name="가이드 다시 보기").press("Enter")
    expect(dialog.locator(".guide-library button")).to_have_count(9)
    dialog.get_by_role("button", name="이세계 수련").press("Enter")
    expect(dialog.locator(".training-guide small")).to_have_text("1 / 4")
    close()

    page.goto(base + "?scene=guide-onboarding")
    page.locator('[data-action="starter"]').first.click()
    dialog.get_by_role("button", name="함께 시작").click()
    dialog.get_by_role("button", name="다음").click()
    dialog.get_by_role("button", name="탐험으로").click()
    guide_open("explore")
    close()

    for theme in ("light", "dark"):
        page.set_viewport_size({"width": 360, "height": 740})
        for id, (name, count) in guides.items():
            page.goto(base + "?scene=guide-" + id + "&images=data")
            page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme == "dark")
            guide_open(id)
            for index in range(1, count + 1):
                expect(dialog.locator(".training-guide small")).to_have_text(f"{index} / {count}")
                img = dialog.locator(".training-guide-art img")
                expect(img).to_have_attribute("src", re.compile("^data:image/webp;base64,"))
                assert img.evaluate("e=>e.naturalWidth===430 && e.naturalHeight===205 && !!e.alt")
                assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().width<=innerWidth")
                check_width(page)
                if index == 1:
                    screenshot(page, f"guide-{id}-{theme}-360")
                    for _ in range(4):
                        page.keyboard.press("Tab")
                        assert dialog.evaluate("e=>e.contains(document.activeElement)")
                if index == 2:
                    if id == "shop":
                        expect(dialog.locator("#guide-copy")).to_contain_text("이상한사탕(500P)")
                        expect(dialog.locator("#guide-copy")).to_contain_text("은뚜껑(10,000P)")
                        expect(dialog.locator("#guide-copy")).to_contain_text("하루에 1개")
                        screenshot(page, f"shop-items-guide-{theme}-360")
                    dialog.get_by_role("button", name="이전").press("Enter")
                    guide_open(id)
                    dialog.get_by_role("button", name="다음").press("Enter")
                dialog.locator(".actions .primary").press("Enter")
            expect(dialog).to_be_hidden()
            opener = page.get_by_role("button", name=name + " 안내", exact=True)
            opener.press("Enter")
            guide_open(id)
            close()
            expect(opener).to_be_focused()

    # A guide that is due must wait even if a tab is opened by an incoming navigation.
    page.goto(base + "?scene=battle-replacement&unseenGuide=battle")
    tab("battle")
    expect(page.locator("#battle")).to_be_visible()
    assert game_snapshot(page)["battle"]["phase"] in ("intro", "turn")
    expect(page.locator('#battle-tab .guide-help')).to_be_disabled()
    expect(dialog).to_be_hidden()
    page.goto(base + "?scene=branch&unseenGuide=dex")
    tab("party")
    slowpoke = page.locator("#party .member").filter(has_text="야돈").first
    slowpoke.click()
    dialog.get_by_role("button", name="동행으로 선택").click()
    expect(slowpoke).to_contain_text("동행")
    page.evaluate("orca.plugin.request('fixture.done')")
    expect(slowpoke).to_contain_text("진화 선택 가능")
    slowpoke.click()
    expect(dialog.get_by_role("heading", name="진화할 포켓몬 선택")).to_be_visible()
    page.evaluate("navigate('dex')")
    expect(dialog.get_by_role("heading", name="진화할 포켓몬 선택")).to_be_visible()
    page.keyboard.press("Escape")
    guide_open("dex")
    close()
    print("PASS: Starter welcome, eight first-visit/replay guides, all 20 illustrations, signed host flags, keyboard, battle/evolution deferral, 360px light and dark.")


def check_training(page, base):
    dialog = page.locator("#detail")
    page.emulate_media(reduced_motion="reduce")
    page.add_init_script("""if(location.search.includes('training-cluster')) {
      window.enemyRects=[];
      const draw=CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage=function(img,...args) {
        if(img instanceof HTMLImageElement && args.length===4 && args[2]===24 && img.src.startsWith('data:image/png'))
          enemyRects.push(args);
        return draw.call(this,img,...args);
      };
    }""")
    for width in (390, 320):
        for theme in ("light", "dark"):
            page.set_viewport_size({"width":width, "height":840})

            def visit(scene):
                response=page.goto(base+"?scene=training-"+scene+"&images=data")
                assert response.ok, (scene,response.text())
                page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")

            def shot(name):
                check_width(page)
                screenshot(page, f"training-{name}-{theme}-{width}")

            def training():
                page.locator('.tabs [data-nav="party"]').click()
                page.locator('#party [data-nav="training"]').click()
                expect(page.locator('.tabs [aria-current]')).to_have_text("파티")

            visit("new")
            training()
            for index in range(1,5):
                expect(dialog.locator(".training-guide small")).to_have_text(f"{index} / 4")
                shot(f"guide-{index}")
                dialog.get_by_role("button", name="다음" if index<4 else "수련 화면으로").press("Enter")
            expect(dialog).to_be_hidden()
            expect(page.locator(".training-empty")).to_have_count(2)
            shot("empty")
            page.get_by_role("button",name="수련 안내").click()
            expect(dialog.locator(".training-guide small")).to_have_text("1 / 4")
            page.keyboard.press("Escape")
            page.locator(".training-empty button").first.click()
            expect(dialog.locator(".training-option").filter(has_text="현재 동행")).to_be_disabled()
            expect(dialog.locator(".training-map-card")).to_have_count(0)
            rewards=[
                ("이브이","경험치·발자취","메가스톤 없음 · 경험치와 발자취만","none"),
                ("꼬부기","메가스톤 보유","메가스톤 보유","held"),
                ("리자몽","메가스톤 X/Y","최심부 보상 · 메가스톤 X/Y 선택","choice"),
            ]
            coin_hint="최심부에 도착하면 모든 포켓몬이 포켓머니를 받아요."
            expect(dialog).to_contain_text(coin_hint)
            if width>=320:
                cols=dialog.locator(".training-options").evaluate("el => getComputedStyle(el).gridTemplateColumns.split(' ').length")
                assert cols==2, f"Expected 2-column training picker grid at width {width}, got {cols}"
            for name, short_label, full_label, kind in rewards:
                option=dialog.get_by_role("button",name=re.compile(name))
                expect(option).to_be_enabled()
                expect(option.locator(".training-reward")).to_have_text(short_label)
                expect(option.locator(".training-reward")).to_have_attribute("title", full_label)
                expect(option.locator(".mega-mark")).to_have_count(0 if kind=="none" else 1)
            search=dialog.locator("#training-search")
            expect(search).to_be_visible()
            total_options=dialog.locator(".training-option").count()
            search.fill("리자몽")
            expect(dialog.locator(".training-option")).to_have_count(1)
            expect(dialog.locator("#training-search-count")).to_have_text(f"1 / {total_options}마리")
            search.fill("존재하지않는포켓몬")
            expect(dialog.locator(".training-option")).to_have_count(0)
            expect(dialog.locator("#training-picker-results")).to_contain_text("조건에 맞는 포켓몬이 없어요.")
            search.fill("")
            expect(dialog.locator(".training-option")).to_have_count(total_options)
            shot("reward-picker")
            for name, _short_label, label, kind in rewards:
                dialog.get_by_role("button",name=re.compile(name)).click()
                expect(dialog).to_contain_text(coin_hint)
                expect(dialog.locator(".training-reward")).to_have_text(label)
                expect(dialog.locator(".mega-mark")).to_have_count(0 if kind=="none" else 1)
                expect(dialog.get_by_role("button",name="수련 보내기")).to_be_enabled()
                if kind!="choice":
                    shot("confirm-"+kind)
                    dialog.get_by_role("button",name="취소").click()
                    page.locator(".training-empty button").first.click()
            expect(dialog).to_contain_text("목적지는 포털이 정해요")
            expect(dialog).not_to_contain_text(re.compile("의존성 숲|스트림 해안|레거시 동굴|캐시 설원|오버클럭 화산|여유|적정|위험"))
            shot("confirm-send")
            animated=(width,theme)==(390,"light")
            page.emulate_media(reduced_motion="no-preference" if animated else "reduce")
            page.evaluate("""() => {
              const original=orca.plugin.request;
              orca.plugin.request=(name,input) => {
                if(name==='game.action' && input?.type==='isekai.send') {
                  window.departure=input;
                  return new Promise((resolve,reject)=>{window.openPortal=()=>original(name,input).then(resolve,reject)});
                }
                if(name==='isekai.destination')
                  return new Promise((resolve,reject)=>{window.arrive=()=>original(name,input).then(resolve,reject)});
                return original(name,input);
              };
            }""")
            dialog.get_by_role("button",name="수련 보내기").click()
            expect(dialog.locator(".training-portal")).to_be_visible()
            assert page.evaluate("Object.keys(departure).sort().join(',')==='type,uid'")
            assert dialog.locator(".training-portal i").evaluate("e=>getComputedStyle(e).animationName!=='none'")==animated
            chosen=page.locator("#training-slots > div").first
            expect(chosen).to_contain_text("리자몽")
            expect(chosen).to_contain_text("출발 중")
            page.evaluate("()=>{openPortal()}")
            page.wait_for_function("() => typeof arrive==='function'")
            run=game_snapshot(page)["state"]["training"]["runs"][0]
            expect(chosen).to_contain_text("수련 중")
            expect(chosen).not_to_contain_text("비어 있어요")
            expect(page.locator("#training")).not_to_contain_text(run["name"])
            expect(page.locator(".training-empty")).to_have_count(1)
            shot("portal")
            page.evaluate("()=>{arrive()}")
            expect(dialog.locator(".training-arrival canvas")).to_be_visible()
            expect(chosen).to_contain_text("리자몽")
            expect(chosen).to_contain_text("수련 중")
            expect(dialog.locator(".training-arrival strong")).to_have_text(run["name"])
            expect(dialog.locator(".training-risk")).to_have_text(re.compile("여유|적정|위험"))
            shot("arrival")
            dialog.get_by_role("button",name="관전하기").click()
            page.emulate_media(reduced_motion="reduce")
            expect(page.locator(".isekai-camp")).to_be_visible()
            expect(page.locator(".training-slot-head small")).to_have_text("수련 슬롯 1")
            expect(page.locator(".isekai-path")).to_have_text("~/"+run["mapId"])
            shot("camp")
            # A real host tool signal wakes the same mounted view.
            page.evaluate("()=>orca.plugin.request('fixture.tool')")
            expect(page.locator(".isekai-turn")).to_have_text("1턴")
            expect(page.locator(".isekai-status")).to_have_text("관전 중")
            page.locator('.tabs [data-nav="party"]').click()
            mark=page.locator('#box-results [title="수련 중"]')
            expect(mark).to_be_visible()
            mark.click()
            expect(dialog.locator('#dialog-title [title="수련 중"]')).to_be_visible()
            expect(dialog.get_by_role("button",name="파티에 넣기")).to_have_count(0)
            page.keyboard.press("Escape")
            page.locator('#party [data-nav="training"]').click()
            page.locator('[data-action="training-recall"]').click()
            shot("recall")
            dialog.get_by_role("button",name="취소").click()
            expect(page.locator(".isekai-view")).to_have_count(1)
            page.locator('[data-action="training-recall"]').click()
            dialog.locator('[data-action="training-confirm-recall"]').click()
            expect(page.locator(".training-empty")).to_have_count(2)
            page.locator('.tabs [data-nav="party"]').click()
            page.locator(".box-grid .member").filter(has_text="리자몽").click()
            dialog.get_by_role("button",name="발자취 보기").click()
            expect(dialog.locator(".training-map")).to_contain_text("귀환")
            shot("footprints")

            visit("live")
            training()
            expect(page.locator(".isekai-turn")).to_have_text("54턴")
            path=page.locator(".isekai-path").inner_text()
            floor=int(page.locator(".isekai-floor").inner_text().removesuffix("층"))
            assert path.startswith("~/"+game_snapshot(page)["state"]["training"]["runs"][0]["mapId"]+"/") and path.count("/")==floor and floor>1
            journal=page.locator(".isekai-log li")
            for kind in ("enter","battle","treasure"):
                expect(page.locator(f'.isekai-log li[data-kind="{kind}"]').first).to_be_visible()
            history=journal.all_text_contents()
            page.locator('.tabs [data-nav="party"]').click()
            page.locator('#party [data-nav="training"]').click()
            expect(journal).to_have_text(history)
            shot("live")
            visit("cluster")
            training()
            page.wait_for_function("""() => {
              const [a,b]=enemyRects.slice(-2);
              return a && b && (Math.abs(a[0]-b[0])>=24 || Math.abs(a[1]-b[1])>=24);
            }""")
            shot("cluster")
            visit("choice")
            expect(dialog).to_contain_text("서로 다른 메가진화")
            shot("choice")
            dialog.get_by_role("button",name="메가스톤 X").click()
            expect(dialog).to_contain_text("키스톤 해금")
            expect(dialog).to_contain_text("지금 배틀에서 메가진화할 수 있어요")
            shot("first-stone")
            dialog.get_by_role("button",name="확인",exact=True).click()
            expect(dialog).to_be_hidden()
            page.locator('.tabs [data-nav="party"]').click()
            card=page.locator(".box-grid .member").filter(has_text="리자몽")
            expect(card.locator('[title="메가진화 가능"] img')).to_be_visible()
            card.click()
            expect(dialog.locator('#dialog-title [title="메가진화 가능"]')).to_be_visible()
            dialog.get_by_role("button",name="파티에 넣기").click()
            party_card=page.locator(".party-grid .member").filter(has_text="리자몽")
            expect(party_card.locator('[title="메가진화 가능"] img')).to_be_visible()
            shot("party-mega")
            party_card.click()
            dialog.get_by_role("button",name="발자취 보기").click()
            dialog.locator(".training-map").click()
            expect(dialog.locator(".isekai-status")).to_have_text("발자취 재생")
            expect(dialog.locator(".isekai-turn")).not_to_have_text("— 턴")
            shot("timelapse")
            expect(dialog.locator(".training-summary")).to_be_visible(timeout=20000)
            expect(dialog.locator(".training-summary")).to_contain_text("메가스톤 X")
            expect(dialog.locator(".training-summary")).to_contain_text("전투 수")
            shot("summary")
            page.reload()
            expect(page.locator("#home .buddy-card, #home button[data-action='buddy-detail']").first).to_be_visible()
            expect(dialog).to_be_hidden()
            visit("stone")
            expect(dialog).to_contain_text("메가진화할 수 있는 종으로 자라면")
            shot("first-stone-growing")
            visit("faint")
            expect(dialog).to_contain_text("쓰러져도 얻은 경험치")
            shot("first-faint")
            dialog.get_by_role("button",name="확인",exact=True).click()
            expect(dialog).to_be_hidden()
            if width==320 and theme=="dark":
                trainer=game_snapshot(page)["state"]
                uid=next(p["uid"] for p in trainer["box"].values() if p["speciesId"]==6)
                prior=page.evaluate("uid=>orca.plugin.request('isekai.footprints',{uid})",uid)[0]
                training()
                page.locator(".training-empty button").last.click()
                dialog.locator(".training-option").filter(has_text="리자몽").click()
                dialog.get_by_role("button",name="수련 보내기").click()
                expect(dialog.locator(".training-arrival strong")).to_have_text(prior["map"]["name"])
                expect(page.locator("#training-slots > div").last).to_contain_text("수련 중")
                dialog.get_by_role("button",name="관전하기").click()
                expect(page.locator(".isekai-path")).to_have_text("~/"+prior["map"]["id"])
            visit("atlas")
            page.locator('.tabs [data-nav="party"]').click()
            page.locator(".member").filter(has_text="리자몽").click()
            dialog.get_by_role("button",name="발자취 보기").click()
            cards=dialog.locator(".training-map-card canvas")
            expect(cards).to_have_count(5)
            assert cards.evaluate_all("""rows=>new Set(rows.map(canvas=>canvas.toDataURL())).size===5 &&
              rows.every(canvas=>canvas.width===15*16 && canvas.height===12*16)""")
            assert set(dialog.locator(".training-risk").all_text_contents())=={"여유","적정","위험"}
            shot("biomes")
    visit("restrictions")
    dialog.get_by_role("button",name="닫기",exact=True).click()
    training()
    page.locator(".training-empty button").first.click()
    for reason in ("현재 동행","배틀 참가 중","암호화됨","메가스톤 선택 대기"):
        expect(dialog.locator(".training-option").filter(has_text=reason).first).to_be_disabled()
    shot("restrictions")
    visit("live")
    training()
    first=page.locator(".training-slot").first
    expect(first.locator(".isekai-turn")).to_have_text("54턴")
    page.locator(".training-empty button").click()
    expect(dialog.locator(".training-option").filter(has_text="수련 중")).to_be_disabled()
    dialog.locator(".training-option").filter(has_text="꼬부기").click()
    dialog.get_by_role("button",name="수련 보내기").click()
    dialog.get_by_role("button",name="관전하기").click()
    expect(page.locator(".training-slot")).to_have_count(2)
    page.evaluate("()=>orca.plugin.request('fixture.tool')")
    expect(first.locator(".isekai-turn")).to_have_text("55턴")
    expect(page.locator(".training-slot").last.locator(".isekai-turn")).to_have_text("1턴")
    shot("two-runs")
    print("PASS: Training guide, two slots, concealed destination, portal reveal, five biome cards, live floor paths and camp, recall, footprints, X/Y and Mega marks at 390/320 in both themes.")


def check_achievement_card_text(grid, rows):
    # DOM text can be complete even when a clamp hides the last rendered line.
    # Check each line against its own text box and the edge of the next card section.
    cards=grid.locator(".title-card").evaluate_all("""cards => cards.map(card => {
      const details=card.querySelector('.title-details');
      const footer=details.nextElementSibling.getBoundingClientRect();
      const text=[card.querySelector('strong'),...details.children];
      const clipped=text.filter(node => {
        const range=document.createRange();
        range.selectNodeContents(node);
        const box=node.getBoundingClientRect(), edge=card.getBoundingClientRect();
        return Array.from(range.getClientRects()).some(line =>
          line.left < Math.max(box.left,edge.left)-1 || line.right > Math.min(box.right,edge.right)+1 ||
          line.top < box.top-1 || line.bottom > Math.min(box.bottom,footer.top)+1);
      });
      return {text:text.map(node=>node.textContent),clipped:clipped.map(node=>node.textContent)};
    })""")
    assert [card["text"] for card in cards] == [[a["title"],a["name"],a["description"]] for a in rows]
    assert not [text for card in cards for text in card["clipped"]], cards


def check_achievements(page, base):
    for width, theme in product((320,360,520),("light","dark")):
        page.set_viewport_size({"width":width, "height":880})
        page.emulate_media(reduced_motion="reduce" if theme=="dark" else "no-preference")
        page.goto(base+"?scene=achievements")
        page.evaluate("d=>document.documentElement.classList.toggle('dark',d)", theme=="dark")
        region=page.get_by_role("region",name="업적",exact=True)
        expect(region.locator("#achievement-equipped .tier-rainbow")).to_have_text("관동 박사")
        expect(page.locator("#trainer-name .tier-rainbow")).to_have_text("관동 박사")
        rows=game_snapshot(page)["state"]["achievements"]
        earned=[a for a in rows if a["unlockedAt"] is not None]
        waiting=sum(a["claimedAt"] is None for a in earned)
        badges=page.locator(".achievement-dot")
        assert badges.count()==2 and all(dot.is_visible() for dot in badges.all())
        expect(page.locator(".trainer-links [data-nav='achievements']")).to_have_accessible_description(f"받을 업적 보상 {waiting}개")
        counter=region.locator("#achievement-waiting")
        claim_all=region.get_by_role("button",name="모두 받기")
        expect(counter).to_have_text(f"받을 보상 {waiting}개")
        expect(claim_all).to_be_enabled()
        expect(region.locator("#achievement-count")).to_have_text(f"{len(earned)} / {len(rows)} 달성")
        goals=sorted((a for a in rows if a["unlockedAt"] is None and a["current"]>0),
                     key=lambda a: a["current"]/a["target"],reverse=True)[:2]
        goal_list=region.get_by_role("region",name="다음 목표")
        expect(goal_list.locator("strong")).to_have_text([a["title"] for a in goals])
        for bar, goal in zip(goal_list.get_by_role("progressbar").all(),goals,strict=True):
            expect(bar).to_have_attribute("value",str(goal["current"]))
            expect(bar).to_have_attribute("max",str(goal["target"]))
        categories=region.get_by_role("group",name="칭호 분류")
        expect(categories.get_by_role("button")).to_have_text(["수집","배틀","코딩","꾸준함"])
        grid=region.locator("#achievement-grid")
        expect(grid.get_by_role("button",pressed=True)).to_contain_text("장착 중")
        locked=grid.locator(".locked").filter(has_text="전국도감 박사")
        expect(locked).to_contain_text("잠김")
        expect(locked.get_by_role("progressbar")).to_have_attribute("max","1025")
        expect(grid.get_by_role("button",name=re.compile("전국도감 박사"))).to_have_count(0)
        for tier in ("bronze","silver","gold","rainbow"):
            expect(grid.locator(f".earned.tier-{tier} time").first).to_contain_text("달성")
        expect(grid.get_by_role("button",name="도감 편집자 보상 받음")).to_be_disabled()
        expect(locked.locator(".title-reward")).to_contain_text("은뚜껑 ×2")
        expect(locked.locator(".title-reward")).to_contain_text("마스터볼 ×1")
        check_width(page)
        screenshot(page, f"achievements-{theme}-{width}", full_page=True)
        if SHOTS and width in (320,520):
            page.locator(".trainer-links").screenshot(path=SHOTS/f"achievement-tab-badge-{theme}-{width}.png")
        columns=grid.evaluate("el=>getComputedStyle(el).gridTemplateColumns.split(' ').length")
        assert columns=={320:1, 360:2, 520:3}[width], (width,columns)
        if SHOTS and (width,theme)==(320,"dark"):
            for card_id in ("dex-1025","kanto-151"):
                grid.locator(".title-card").filter(has=page.locator("#title-detail-"+card_id)).screenshot(
                    path=SHOTS/f"achievements-{card_id}-dark-320.png",animations="disabled")
        for category in ("수집","배틀","코딩","꾸준함"):
            categories.get_by_role("button",name=category).click()
            group=[a for a in rows if a["category"]==category]
            check_achievement_card_text(grid,group)
            for card, row in zip(grid.locator(".title-card").all(),group,strict=True):
                for item in row["reward"]:
                    expect(card.locator(".title-reward")).to_contain_text(f'{item["name"]} ×{item["count"]}')
        categories.get_by_role("button",name="수집").click()

        bronze=grid.locator('[data-action="title-select"][data-id="dex-100"]')
        claim=grid.get_by_role("button",name="도감 연구원 보상 받기")
        if (theme,width)==("light",320):
            page.evaluate("""() => {
              const original=orca.plugin.request;
              orca.plugin.request=(name,input)=>name==='game.action' && input.type==='title.select'
                ? new Promise(resolve=>{window.finishSelect=()=>{orca.plugin.request=original;resolve(original(name,input))}})
                : original(name,input);
            }""")
            bronze.click()
            expect(bronze).to_be_disabled()
            expect(claim).to_be_disabled()
            expect(claim_all).to_be_disabled()
            expect(region.get_by_role("button",name="칭호 해제",exact=True)).to_be_disabled()
            page.evaluate("()=>finishSelect()")
        else:
            bronze.click()
        expect(page.locator("#trainer-name .tier-bronze")).to_have_text("도감 연구원")
        expect(bronze).to_have_attribute("aria-pressed","true")
        expect(bronze).to_be_focused()
        bronze.press("Enter")
        expect(page.locator("#trainer-name")).to_have_text("단풍")
        expect(region.locator("#achievement-equipped")).to_have_text("장착한 칭호 없음")
        before=game_snapshot(page)
        candy=lambda g: next(i["count"] for i in g["shop"]["consumables"] if i["id"]=="rareCandy")
        claim.press("Enter")
        receipt=grid.get_by_role("button",name="도감 연구원 보상 받음")
        expect(receipt).to_be_focused()
        expect(receipt).to_be_disabled()
        expect(counter).to_have_text(f"받을 보상 {waiting-1}개")
        assert candy(game_snapshot(page))==candy(before)+1
        expect(bronze).to_have_attribute("aria-pressed","false")
        claim_all.press("Enter")
        expect(counter).to_have_text("받을 보상 없음")
        expect(counter).to_be_focused()
        expect(claim_all).to_be_hidden()
        assert not any(dot.is_visible() for dot in badges.all())
        categories.get_by_role("button",name="코딩").press("Enter")
        expect(categories.get_by_role("button",name="코딩",pressed=True)).to_be_focused()
        silver=grid.locator('[data-action="title-select"][data-id="tools-1000"]')
        silver.press("Enter")
        expect(page.locator("#trainer-name .tier-silver")).to_have_text("자동화 장인")
        region.get_by_role("button",name="칭호 해제",exact=True).click()
        expect(silver).to_have_attribute("aria-pressed","false")
        page.evaluate("()=>window.orca.plugin.request('fixture.done')")
        toast=page.locator("#event-toast.tier-silver")
        expect(toast).to_contain_text("업적 달성 · 백 번의 완료",timeout=15000)
        expect(toast).to_contain_text("새 칭호 · 릴리스 엔지니어")
        expect(toast).to_contain_text("보상 받기를 눌러 주세요")
        expect(counter).to_have_text("받을 보상 1개")
        assert all(dot.is_visible() for dot in badges.all())
        if theme=="dark":
            assert toast.evaluate("el=>el.getAnimations({subtree:true}).length") == 0
        expect(grid.get_by_role("button",name="릴리스 엔지니어 보상 받기")).to_be_enabled()
    page.goto(base+"?scene=achievements&paused=1")
    expect(region.locator("#achievement-equipped .tier-rainbow")).to_have_text("관동 박사")
    expect(region.get_by_role("button",name="칭호 해제",exact=True)).to_be_disabled()
    expect(region.get_by_role("button",name="도감 연구원 보상 받기")).to_be_disabled()
    expect(region.get_by_role("button",name="모두 받기")).to_be_disabled()
    expect(region.locator('[data-action="title-select"][data-id="dex-100"]')).to_be_disabled()
    page.emulate_media(reduced_motion="no-preference")
    print(f"PASS: All {len(rows)} achievement cards and rewards, single and bulk claims, inventory, badge updates, keyboard focus, paused/pending controls and unlock toast at 320/360/520px in both themes.")


def check_anonymous(page, base):
    def preview(name, target):
        if not SHOTS:
            return
        SHOTS.mkdir(parents=True, exist_ok=True)
        viewport=page.viewport_size
        dark=page.locator("html").evaluate("e=>e.classList.contains('dark')")
        try:
            page.set_viewport_size({"width":390,"height":800})
            for theme in ("light","dark"):
                page.evaluate("d=>document.documentElement.classList.toggle('dark',d)", theme=="dark")
                target.screenshot(path=SHOTS/f"anonymous-{name}-{theme}.png", animations="disabled")
        finally:
            page.evaluate("d=>document.documentElement.classList.toggle('dark',d)", dark)
            page.set_viewport_size(viewport)

    page.set_viewport_size({"width":320,"height":780})
    page.emulate_media(reduced_motion="no-preference")
    page.goto(base+"?scene=anonymous&poor=1")
    card=page.locator("#home .ambush-card")
    expect(card).to_contain_text("어나니머스가 나타났다!")
    invite=game_snapshot(page)["state"]["ambush"]
    assert invite["tier"] == "mid"
    expect(card).to_contain_text("요원 "+invite["agent"])
    expect(card).to_contain_text("승리 상금 150P")
    expect(card).to_contain_text("최대 100P")
    expect(card.locator("img")).to_have_js_property("complete",True)
    check_width(page)
    screenshot(page,"anonymous-explore")
    preview("ambush",card)
    expect(page.locator("#buddy-art .encrypted-art")).to_have_attribute("data-ready","1")
    expect(page.locator("#buddy-level")).to_contain_text("Lv.??")
    canvas=page.locator("#buddy-art canvas")
    assert canvas.evaluate("""c => c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3 && v>100)""")
    screenshot(page,"encrypted-buddy")
    preview("buddy",page.locator("#home-hero"))
    page.locator('[data-nav="party"]').first.click()
    locked=page.locator("#party-roster .encrypted-member")
    expect(locked).to_contain_text("Lv.??")
    expect(locked.locator(".encrypted-art")).to_have_attribute("data-ready","1")
    screenshot(page,"encrypted-party")
    preview("party",page.locator("#party-roster"))
    locked.click()
    expect(page.locator("#detail")).to_contain_text("능력치 ??")
    page.locator("#detail summary",has_text="Orca 동행 펫으로 가져오기").click()
    save_pet=page.get_by_role("button",name="암호화된 동행 펫 저장")
    expect(save_pet).to_be_enabled()
    page.evaluate("""() => window.orca.files={saveAs:async ({data})=>{
      const bytes=new Uint8Array(data);let text='';
      for(const byte of bytes)text+=String.fromCharCode(byte);
      window.savedPet=btoa(text);return {status:'saved'}
    }}""")
    save_pet.click()
    with zipfile.ZipFile(BytesIO(b64decode(page.evaluate("window.savedPet")))) as bundle:
        assert bundle.testzip() is None
        manifest=json.loads(bundle.read(next(n for n in bundle.namelist() if n.endswith("/pet.json"))))
        sheet=Image.open(BytesIO(bundle.read(next(n for n in bundle.namelist() if n.endswith("/spritesheet.webp")))))
        assert manifest["displayName"]==locked.locator("strong").inner_text()
        assert sheet.size==(1536,1872) and sheet.mode=="RGBA"
        normal=Image.open(ROOT / "pets/774.codex-pet/spritesheet.webp").convert("RGBA")
        assert ImageChops.difference(sheet,normal).getbbox() is not None
    page.emulate_media(reduced_motion="reduce")
    expect(page.locator('#detail [data-action="battle-ransom"]')).to_be_disabled()
    page.keyboard.press("Escape")
    page.locator('[data-nav="home"]').first.click()
    card.get_by_role("button",name="맞서기").focus()
    page.keyboard.press("Enter")
    expect(page.locator("#battle .ambush-roster li")).to_have_count(3)
    expect(page.locator(".battle-stakes")).to_contain_text("승리 상금 150P · 탈취한 좌표")
    expect(page.locator(".team-choice",has_text="암호화됨")).to_be_disabled()
    expect(page.locator(".ambush-roster li").first).to_contain_text("(원래 트레이너: 나)")
    assert game_snapshot(page)["battle"] is None
    page.get_by_role("button",name="목록으로").click()
    expect(page.locator(".hostage-list button")).to_be_disabled()
    page.locator("#battle .ambush-card button").click()
    page.get_by_role("button",name="배틀 시작",exact=True).click()
    expect(page.locator(".fighter-plate.foe")).to_contain_text("(원래 트레이너: 나)")
    expect(page.locator(".battle-heading")).to_contain_text("요원 "+invite["agent"])
    assert not game_snapshot(page)["battle"]["auto"]
    screenshot(page,"anonymous-hostage")
    preview("opponent",page.locator("#battle .battle-arena"))
    check_width(page)
    page.goto(base+"?scene=anonymous")
    page.locator('[data-nav="battle"]').first.click()
    expect(page.locator(".hostage-list button")).to_be_enabled()
    icon=page.locator(".hostage-list .encrypted-art")
    expect(icon).to_have_attribute("data-ready","1")
    assert icon.evaluate("e=>e.offsetWidth===e.offsetHeight && e.querySelector('canvas').offsetHeight<=e.offsetHeight")
    preview("key",page.locator(".hostage-list"))
    page.locator(".hostage-list button").click()
    expect(page.locator(".hostage-list")).to_have_count(0)
    state=game_snapshot(page)
    assert not state["state"]["box"][state["state"]["buddy"]].get("encrypted")
    assert "복호화 완료" in state["state"]["lastResult"]["message"]
    assert state["shop"]["balance"]==280 and state["shop"]["purchaseSeq"]==1
    assert all(not p["hostage"] for p in state["state"]["ambush"]["party"])
    assert state["battle"] is None
    page.goto(base+"?scene=anonymous")
    initial=game_snapshot(page)["state"]
    locked_uid=initial["buddy"]
    healthy=[uid for uid in initial["party"] if uid!=locked_uid]
    page.evaluate("""async ([uids]) => {
        await orca.plugin.request('game.action',{type:'buddy',uid:uids[0]});
        await orca.plugin.request('game.action',{type:'party',uids});
    }""",[healthy])
    page.reload()
    page.locator('[data-nav="party"]').first.click()
    boxed=page.locator("#box-results .encrypted-member")
    expect(boxed).to_contain_text("Lv.??")
    boxed.click()
    page.locator('#detail [data-action="battle-ransom"]').click()
    expect(page.locator("#box-results .encrypted-member")).to_have_count(0)
    assert not game_snapshot(page)["state"]["box"][locked_uid].get("encrypted")
    page.emulate_media(reduced_motion="no-preference")


def check_regional(page, base):
    dialog = page.get_by_role("dialog")
    for width, theme in ((320, "light"), (390, "dark")):
        page.set_viewport_size({"width": width, "height": 840})
        for scene in ("encounter", "dex", "battle"):
            page.goto(base + "?scene=regional-" + scene)
            page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
            if scene == "encounter":
                expect(page.locator(".hero-title")).to_have_text("알로라 식스테일")
                expect(page.locator(".wild-caption")).to_contain_text("얼음")
                page.wait_for_function("document.querySelector('.ring-stage img')?.currentSrc.endsWith('/sprites/dex/forms/10103.png')")
            elif scene == "battle":
                page.locator('.tabs [data-nav="battle"]').click()
                expect(page.locator(".fighter-plate.ally")).to_contain_text("알로라 나인테일")
                expect(page.locator(".fighter-plate.foe")).to_contain_text("가라르 나옹")
                for side,asset in (("ally","battle-back/forms/10104.webp"),("foe","battle/forms/10161.webp")):
                    page.wait_for_function("([side,path])=>document.querySelector('.fighter-art.'+side+' img')?.currentSrc.endsWith(path)",arg=[side,asset])
                assert page.locator(".fighter-plate.ally small").first.evaluate("el => el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).lineHeight)")
            else:
                page.locator('.tabs [data-nav="dex"]').click()
                for number in (52, 79, 25, 194, 128, 705):
                    page.get_by_role("searchbox").fill(str(number))
                    page.locator(f'.dex-item[data-id="{number}"]').click()
                    chain=dialog.get_by_role("region",name="진화",exact=True)
                    current=chain.locator('[aria-current="true"]')
                    expect(current).to_have_count(1)
                    assert current.get_attribute("data-form") is None
                    lineages=chain.locator(".dex-lineage")
                    if number == 52:
                        expect(lineages.locator("h4")).to_have_text(["기본","알로라","가라르"])
                        expect(lineages.locator(".dex-evolution-edge")).to_have_text(["Lv. 28","친밀도 160","Lv. 28"])
                        for index,name in enumerate(["페르시온","알로라 페르시온","나이킹"]):
                            expect(lineages.nth(index).locator("strong").last).to_have_text(name)
                    elif number == 79:
                        expect(lineages.locator("h4")).to_have_text(["기본","가라르"])
                        expect(lineages.nth(1).locator("strong")).to_have_text(["가라르 야돈","가라르 야도란","가라르 야도킹"])
                        for lineage in lineages.all():
                            y=lineage.locator("li > ul button").evaluate_all("nodes=>nodes.map(n=>n.getBoundingClientRect().top)")
                            assert len(y)==2 and abs(y[0]-y[1])<1, y
                    elif number == 194:
                        expect(lineages.locator("h4")).to_have_text(["기본","팔데아"])
                        expect(lineages.nth(1)).to_contain_text("토오")
                    elif number == 128:
                        expect(chain).to_contain_text("진화하지 않는 포켓몬이에요.")
                        expect(chain.locator(".dex-singletons strong")).to_have_text(["기본","팔데아 · 컴뱃종","팔데아 · 블레이즈종","팔데아 · 워터종"])
                        expect(chain.locator(".dex-evolution-edge")).to_have_count(0)
                    else:
                        expect(lineages).to_have_count(0)
                        expect(chain).to_contain_text("알로라 라이츄" if number==25 else "히스이 미끄래곤")
                    chain.scroll_into_view_if_needed()
                    check_width(page)
                    assert chain.evaluate("el => el.scrollWidth <= el.clientWidth")
                    if number in (52,79,25):
                        page.wait_for_function("Array.from(document.querySelectorAll('.dex-evolution img')).every(img=>img.complete && img.naturalWidth)")
                        screenshot(page, f"regional-dex-{number}-{theme}-{width}")
                    regional=chain.locator("button[data-form]").first
                    form=regional.get_attribute("data-form")
                    art_id=regional.locator("img").get_attribute("data-art-id")
                    regional.press("Enter")
                    expect(dialog).to_have_accessible_name(re.compile(re.escape(form)))
                    expect(current).to_have_attribute("data-form",form)
                    expect(dialog.locator(".portrait img")).to_have_attribute("data-art-id",art_id)
                    if lineages.count():
                        expect(chain.locator(".dex-lineage[data-current]")).to_have_count(1)
                        expect(chain.locator(".dex-lineage[data-current] [aria-current]")).to_have_count(1)
                    if number == 52:
                        chain.get_by_role("button",name=re.compile("나이킹")).press("Enter")
                        expect(dialog).to_have_accessible_name("나이킹")
                        expect(chain.locator(".dex-lineage[data-current] h4")).to_have_text("가라르")
                        expect(current).to_contain_text("나이킹")
                    page.keyboard.press("Escape")
                continue
            check_width(page)
            screenshot(page, f"regional-{scene}-{theme}-{width}")


def check_dex_evolution(page, base):
    page.goto(base+"?scene=dex-evolution")
    page.get_by_role("navigation").get_by_role("button", name="도감").click()
    dialog = page.get_by_role("dialog")
    chain = dialog.get_by_role("region", name="진화", exact=True)

    def open_detail(number):
        page.get_by_role("searchbox").fill(str(number))
        page.locator(f'.dex-item[data-id="{number}"]').press("Enter")
        expect(chain).to_be_visible()

    for width, theme in [(320, "light"), (420, "dark")]:
        page.set_viewport_size({"width":width, "height":900})
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        open_detail(1)
        expect(chain.get_by_role("button")).to_have_count(3)
        expect(chain.locator('[aria-current="true"]')).to_have_accessible_name("#0001 이상해씨")
        expect(chain.locator(".dex-evolution-edge")).to_have_text(["Lv. 16", "Lv. 32"])
        check_width(page)
        screenshot(page, f"dex-evolution-bulbasaur-{theme}-{width}")
        chain.get_by_role("button", name="#0002 이상해풀").press("Enter")
        expect(dialog).to_have_accessible_name("이상해풀")
        expect(chain.locator('[aria-current="true"]')).to_have_accessible_name("#0002 이상해풀")
        page.keyboard.press("Escape")
        expect(page.locator('.dex-item[data-id="1"]')).to_be_focused()

        open_detail(133)
        expect(chain.get_by_role("button")).to_have_count(9)
        leaves = chain.locator(".dex-evolution-tree > li > ul > li")
        assert leaves.evaluate_all("""items => {
          const rows = items.map(el=>el.offsetTop);
          return rows[0] === rows[1] && new Set(rows).size > 1
        }""")
        expect(chain).to_contain_text("친밀도 160")
        expect(chain).to_contain_text("원작 도구 · 천둥의돌")
        check_width(page)
        assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth")
        screenshot(page, f"dex-evolution-eevee-{theme}-{width}")
        page.keyboard.press("Escape")

        open_detail(25)
        hidden = chain.get_by_role("button", name="???", exact=True)
        expect(hidden).to_have_count(3)
        for button in hidden.all():
            expect(button).to_be_disabled()
            assert "brightness(0)" in button.locator("img").evaluate("e=>getComputedStyle(e).filter")
        for spoiler in ["피츄", "라이츄", "#0172", "#0026"]:
            assert spoiler not in chain.aria_snapshot()
        expect(chain).to_contain_text("친밀도 220")
        expect(chain).to_contain_text("Lv. 20 · 친밀도 80")
        check_width(page)
        screenshot(page, f"dex-evolution-unseen-{theme}-{width}")
        page.keyboard.press("Escape")

    open_detail(128)
    expect(chain).to_contain_text("진화하지 않는 포켓몬이에요.")
    page.keyboard.press("Escape")
    print("PASS: Pokédex family roots, branch grid, keyboard navigation and masked evolution hints at 320/420px.")


def check_receipt_team(page, base):
    page.set_viewport_size({"width": 360, "height": 760})
    page.goto(base + "?scene=mp-team&unsigned=1")
    unsigned = page.locator('[data-action="mp-pick"]').filter(has_text="교환·대전 불가")
    expect(unsigned).to_be_disabled()
    expect(page.locator('[data-action="mp-pick"]:enabled').first).to_be_visible()
    check_width(page)
    screenshot(page, "receipt-disabled-team")


def check_stats(page, base):
    page.set_viewport_size({"width":360, "height":760})
    page.goto(base+"?scene=stats")
    tabs = page.get_by_role("navigation")
    tabs.get_by_role("button", name="파티").click()
    dialog = page.get_by_role("dialog")

    def check_bars(selector, values, maximum):
        bars = dialog.locator(selector)
        assert bars.evaluate_all("els=>els.map(e=>[e.value,e.max])") == [[v, maximum] for v in values]

    def themes(name):
        for theme in ("light", "dark"):
            page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
            check_width(page)
            assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth")
            screenshot(page, "stats-"+name+"-"+theme)

    base_stats = [45,49,49,65,65,45]
    page.locator('.party-grid .member').filter(has_text="이상해씨").click()
    label = dialog.get_by_text("교환·대전 불가", exact=True)
    expect(label).to_be_visible()
    label.scroll_into_view_if_needed()
    screenshot(page, "receipt-unsigned-member")
    table = dialog.get_by_role("table", name="능력치", exact=True)
    expect(table).to_be_hidden()
    themes("summary")
    dialog.locator('[data-detail="stats"] summary').press("Enter")
    expect(table.locator("tbody th")).to_have_text(["HP","공격","방어","특수공격","특수방어","스피드"])
    expect(table.locator(".stat-actual")).to_have_text(["120","66","63","85","84","63"])
    check_bars("td:not(.stat-iv) progress", base_stats, 255)
    check_bars(".stat-iv progress", [31,24,18,30,29,26], 31)
    expect(dialog.get_by_role("img", name="별 3개 중 3개")).to_be_visible()
    expect(dialog.locator(".iv-appraisal")).to_contain_text("최고 · 85%")
    expect(dialog.locator(".stat-total")).to_have_text("특성 심록")
    themes("party")
    page.keyboard.press("Escape")
    page.locator('.box-grid .member').filter(has_text="이브이").click()
    expect(table).to_be_hidden()
    dialog.locator('[data-detail="stats"] summary').click()
    expect(table.locator("tbody tr")).to_have_count(6)
    check_bars(".stat-iv progress", [0,1,7,12,17,22], 31)
    expect(dialog.locator(".iv-appraisal")).to_contain_text("평범 · 32%")
    expect(dialog.locator(".stat-total")).to_have_text("특성 적응력")
    themes("box")
    page.keyboard.press("Escape")
    tabs.get_by_role("button", name="도감").click()
    page.locator('.dex-item[data-id="1"]').click()
    dialog.locator('[data-detail="stats"] summary').click()
    expect(dialog.get_by_role("table", name="종족치")).to_be_visible()
    expect(dialog.locator(".stat-total")).to_have_text("합계 318")
    check_bars(".stat-table progress", base_stats, 255)
    themes("dex")
    page.keyboard.press("Escape")
    print("PASS: Actual stats, species bases and appraisal bars on party, box and Pokédex details at 360px in both themes.")


def check_ability_cards(page, base):
    page.set_viewport_size({"width":320, "height":760})
    page.emulate_media(reduced_motion="reduce")
    page.goto(base+"?scene=battle-ability")
    page.locator('.tabs [data-nav="battle"]').click()
    board = page.locator("#battle")
    plates = board.locator(".fighter-plate")
    for plate in plates.all():
        expect(plate.locator(".fighter-name strong")).to_have_attribute("title","특성 · 타오르는불꽃")
        expect(plate).not_to_contain_text("타오르는불꽃")
    caption_height = board.locator(".battle-caption").bounding_box()["height"]
    move = board.locator('[data-action="battle-attack"]').first
    move.focus()
    page.keyboard.press("Enter")
    log = board.locator(".battle-log")
    expect(log.locator("li").filter(has_text="타오르는불꽃!")).to_have_count(2)
    log.locator("summary").press("Enter")
    expect(log).to_have_attribute("open","")
    for theme in ("light","dark"):
        page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        check_width(page)
        assert plates.evaluate_all("els=>els.every(el=>el.scrollWidth<=el.clientWidth)")
        assert board.locator(".caption-text").evaluate("el=>el.scrollWidth<=el.clientWidth")
        assert board.locator(".battle-caption").bounding_box()["height"] == caption_height
        settings=board.locator(".battle-settings").bounding_box()
        summary=log.locator("summary").bounding_box()
        assert settings["x"]+settings["width"] <= summary["x"] and settings["y"]==summary["y"]
        screenshot(page,"battle-ability-"+theme)
    page.goto(base+"?scene=battle-ability&expanded=1")
    page.locator('.tabs [data-nav="battle"]').click()
    expect(plates.last.locator(".fighter-name strong")).to_have_attribute("title",re.compile("특성"))
    board.locator('[data-action="battle-attack"]').first.click()
    activation=log.locator("li").filter(has_text="테크니션!")
    expect(activation).to_have_count(1)
    if not log.get_attribute("open") == "":
        log.locator("summary").click()
    expect(activation).to_be_visible()
    activation.scroll_into_view_if_needed()
    check_width(page)
    screenshot(page,"battle-expanded-ability")
    page.emulate_media(reduced_motion="no-preference")


def check_battle_forms(browser, base):
    from datetime import datetime, timedelta, timezone
    for reduced in (False, True):
        page = browser.new_page(locale="ko-KR", viewport={"width":520,"height":820},
                                reduced_motion="reduce" if reduced else "no-preference")
        now = datetime.now(timezone.utc)
        page.clock.install(time=now)
        page.clock.pause_at(now + timedelta(seconds=1))
        board = page.locator("#battle")
        sizes = {}
        def check_size(name, art_id, span):
            page.set_viewport_size({"width":320,"height":820})
            page.wait_for_function("""id => {
                const img=document.querySelector('.fighter-art.ally img');
                return img?.complete && img.naturalWidth &&
                    (img.currentSrc.endsWith('/'+id+'.webp') || img.currentSrc.endsWith('/'+id+'.png') ||
                    img.currentSrc.endsWith('/'+id+'-still.webp'));
            }""", arg=art_id)
            rect = board.locator(".fighter-art.ally img").evaluate("""img => {
                const slot=img.closest('.fighter-art').getBoundingClientRect(), box=img.getBoundingClientRect();
                const card=document.querySelector('.fighter-plate.ally').getBoundingClientRect();
                const perch=document.querySelector('.perch.ally').getBoundingClientRect();
                const c=document.createElement('canvas'); c.width=img.naturalWidth; c.height=img.naturalHeight;
                const ctx=c.getContext('2d'); ctx.drawImage(img,0,0);
                const alpha=ctx.getImageData(0,0,c.width,c.height).data;
                let left=c.width,top=c.height,right=-1,bottom=-1;
                for(let y=0;y<c.height;y++) for(let x=0;x<c.width;x++) if(alpha[(y*c.width+x)*4+3]>=32){
                    left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
                }
                const scale=Math.min(box.width/c.width,box.height/c.height);
                const x=box.left+(box.width-c.width*scale)/2, y=box.bottom-c.height*scale;
                return {span:100*box.width/Math.min(slot.width,slot.height),w:(right-left+1)*scale,
                    h:(bottom-top+1)*scale,gap:card.left-x-(right+1)*scale,
                    onPerch:y+(bottom+1)*scale>=perch.top && y+(bottom+1)*scale<=perch.bottom};
            }""")
            assert abs(rect["span"]-span)<.1 and rect["gap"]>0 and rect["onPerch"], (name,rect)
            sizes[name]=rect
            if SHOTS and not reduced:
                folder=SHOTS/"battle-size"
                folder.mkdir(parents=True,exist_ok=True)
                for theme in ("light","dark"):
                    page.evaluate("d=>document.documentElement.classList.toggle('dark',d)",theme=="dark")
                    page.screenshot(path=folder/f"{name}-{theme}-320.png",animations="allow")
        def capture(action, label, form, name):
            regions = board.locator(".battle-arena, .battle-caption")
            def geometry():
                return regions.evaluate_all("els=>els.map(e=>[e.offsetLeft,e.offsetTop,e.offsetWidth,e.offsetHeight])")
            before = {}
            for width in (320,520,900):
                page.set_viewport_size({"width":width,"height":820})
                before[width] = geometry()
            button = board.locator(f'[data-action="battle-{action}"]').first
            with page.expect_response(lambda r: r.request.method=="POST" and r.request.post_data_json["name"]=="game.action") as reply:
                button.evaluate("e=>e.click()")
            payload = reply.value.json()
            assert any(e["kind"]=="form" and label in e["line"] for e in payload["battleEvents"]), payload["battleEvents"]
            caption = board.locator(".caption-text")
            for _ in range(240):
                if label in caption.inner_text():
                    break
                page.clock.run_for(25)
            assert label in caption.inner_text(), label
            if form==10014:
                expect(board.locator(".fighter-plate.ally .fighter-affinity")).to_have_text("물")
                expect(board.locator(".battle-arena")).to_have_attribute("data-weather","rain")
            unit = board.locator(".fighter-art.ally")
            page.wait_for_function("()=>{const i=document.querySelector('.fighter-art.ally img');return i.complete && i.naturalWidth>0}")
            src = unit.locator("img").evaluate("e=>e.currentSrc")
            directory = "battle-back/forms" if form > 1025 else "battle-back"
            assert src.endswith(f"/{directory}/{form}{'-still' if reduced else ''}.webp"), src
            if reduced:
                assert not unit.evaluate("e=>e.getAnimations().length")
            else:
                unit.evaluate("e=>e.getAnimations().forEach(a=>{a.pause();a.currentTime=155})")
            caption.evaluate("el=>el.getAnimations().forEach(a=>a.finish())")
            for width in (320,520,900):
                page.set_viewport_size({"width":width,"height":820})
                for theme in ("light","dark"):
                    page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)",theme=="dark")
                    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                    assert board.locator(".fighter-plate").evaluate_all("els=>els.every(e=>e.scrollWidth<=e.clientWidth)")
                    assert geometry()==before[width], (name,width,before[width],geometry())
                    if SHOTS and not reduced and width!=900:
                        SHOTS.mkdir(parents=True,exist_ok=True)
                        page.screenshot(path=SHOTS/f"form-{name}-{theme}-{width}.png",animations="allow")
            page.clock.run_for(7000)
        try:
            for species, action, label, form, name in [
                (681,"attack","블레이드폼",10026,"blade"), (778,"attack","탈이 공격을 막았다",10143,"disguise"),
                (351,"slot","빗방울의 모습",10014,"rain"), (746,"attack","단독의 모습",746,"solo")]:
                page.goto(base+f"?scene=battle-form&id={species}")
                page.locator('.tabs [data-nav="battle"]').click()
                if species==778:
                    check_size("mimikyu-disguised",778,50)
                if species==681:
                    check_size("aegislash-shield",681,76)
                capture(action,label,form,name)
                if species==778:
                    check_size("mimikyu-busted",10143,47)
                if species==681:
                    check_size("aegislash-blade",10026,79)
                if species==746:
                    check_size("wishiwashi-solo",746,39)
                    capture("guard","군집의 모습",10127,"school")
                    check_size("wishiwashi-school",10127,98)
            page.goto(base+"?scene=battle-form&id=1024")
            page.locator('.tabs [data-nav="battle"]').click()
            check_size("terapagos-terastal",10276,80)
            assert sizes["mimikyu-busted"]["h"] < sizes["mimikyu-disguised"]["h"] < sizes["aegislash-shield"]["h"]
            assert sizes["wishiwashi-solo"]["w"]*2 < sizes["wishiwashi-school"]["w"]
            if SHOTS and not reduced:
                (SHOTS/"battle-size"/"browser-measurements.json").write_text(json.dumps(sizes,indent=2))
            page.goto(base+"?scene=battle-form&id=746&images=data")
            page.locator('.tabs [data-nav="battle"]').click()
            image=board.locator(".fighter-art.ally img")
            page.wait_for_function("()=>document.querySelector('.fighter-art.ally img')?.currentSrc.startsWith('data:image/webp')")
            data=b64decode(image.evaluate("i=>i.currentSrc").split(",")[1])
            filename="10127-still.webp" if reduced else "10127.webp"
            assert data==(ROOT/"sprites/battle-back/forms"/filename).read_bytes()
            expect(image.locator("..")).to_have_attribute("style","--battle-span:98cqmin")
            page.goto(base+"?scene=battle-form&id=746&shiny=1")
            page.locator('.tabs [data-nav="battle"]').click()
            page.wait_for_function("tail=>document.querySelector('.fighter-art.ally img')?.currentSrc.endsWith(tail)",
                                   arg="/battle-back-shiny/forms/"+filename)
            expect(image.locator("..")).to_have_attribute("style","--battle-span:98cqmin")
            # Losing a form asset must also restore the default species' drawing size.
            page.route("**/sprites/*/forms/*",lambda route:route.abort())
            def missing_form(route):
                if route.request.post_data_json["name"]=="battle.formArt":
                    route.fulfill(json={"url":None})
                else:
                    route.continue_()
            page.route("**/fixture/*",missing_form)
            page.goto(base+"?scene=battle-form&id=746")
            page.locator('.tabs [data-nav="battle"]').click()
            expect(image.locator("..")).to_have_attribute("style","--battle-span:39cqmin")
            page.wait_for_function("()=>{const i=document.querySelector('.fighter-art.ally img');return i.complete && i.naturalWidth && !i.currentSrc.includes('/forms/')}")
        finally:
            page.close()


def check_auto_battle_handoff(page, base):
    # A mounted plugin iframe can be hidden by its parent while its document still reports visible.
    host = base.rsplit("/", 1)[0] + "/test-host"
    page.route(host, lambda route: route.fulfill(content_type="text/html",
        body=f'<iframe name="pokemon" style="width:420px;height:720px" src="{base}?scene=battle-ultimate"></iframe>'))
    page.goto(host)
    page.unroute(host)
    frame = page.frame(name="pokemon")
    frame.locator('.tabs [data-nav="battle"]').click()
    frame.locator('[data-action="battle-toggle"]').click()
    board = frame.locator("#battle")
    expect(board).to_have_attribute("aria-busy", "true")
    notices = []

    def record(req):
        if req.method == "POST" and "/fixture/" in req.url:
            notices.append(req.post_data_json)

    def presence(req, visible):
        return (req.method == "POST" and "/fixture/" in req.url and req.post_data_json["name"] == "battle.panelPresence"
                and req.post_data_json["input"]["visible"] == visible)

    page.on("request", record)
    try:
        with page.expect_request(lambda req: presence(req, False)) as released:
            page.locator("iframe").evaluate("f => f.style.display='none'")
        assert not frame.evaluate("document.hidden")
        expect(board).not_to_have_attribute("aria-busy","true")
        notices.clear()
        page.wait_for_timeout(1800)
        assert not any(call["name"] in ("battle.panelPresence","game.action") for call in notices)

        # Advance the fixture externally while the UI is hidden. The returning frame reads the new sequence.
        endpoint = released.value.url
        prior = page.request.post(endpoint, data={"name":"game.get"}).json()["battle"]
        turn = {"type":"battle.act","id":prior["id"],"seq":prior["seq"],"action":{"type":"auto"}}
        updated = page.request.post(endpoint, data={"name":"game.action","input":turn}).json()["battle"]
        assert updated["seq"] == prior["seq"] + 1
        with page.expect_request(lambda req: presence(req, True)) as restored:
            page.locator("iframe").evaluate("f => f.style.display=''")
        assert restored.value.post_data_json["input"]["panel"] == released.value.post_data_json["input"]["panel"]
        frame.wait_for_function("seq => game?.battle?.seq === seq", arg=updated["seq"])
        with page.expect_request(lambda req: presence(req, False)):
            frame.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
        with page.expect_request(lambda req: presence(req, True)):
            frame.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow'))")
        expect(board).to_have_attribute("aria-busy","true")
    finally:
        page.remove_listener("request", record)
    print("PASS: Auto-battle releases hidden frames, reclaims a fresh turn, and resumes animation after pageshow.")


def check_battle_presentation(page, base):
    # Stop the JS clock between real engine events to inspect short-lived frames.
    from datetime import datetime, timedelta, timezone
    page.set_viewport_size({"width":360, "height":730})
    page.emulate_media(reduced_motion="no-preference")
    now=datetime.now(timezone.utc)
    page.clock.install(time=now)
    page.clock.pause_at(now+timedelta(seconds=1))
    # Chromium runs Web Animations on a separate timeline from Playwright's JS clock.
    page.add_init_script("""{
      const animate=Element.prototype.animate;
      Element.prototype.animate=function(...args) {
        const animation=animate.apply(this,args);
        animation.fixtureStart=performance.now();
        return animation;
      };
    }""")
    page.goto(base+"?scene=battle-fire")
    board=page.locator("#battle")
    tab=page.locator('.tabs [data-nav="battle"]')
    tab.click()
    board.locator(".gym-card").first.click()

    def action(name):
        button=board.locator(f'[data-action="battle-{name}"]').first
        expect(button).to_be_enabled()
        with page.expect_response(lambda r: r.request.method=="POST" and r.request.post_data_json["name"]=="game.action") as reply:
            button.evaluate("el=>el.click()")
        return reply.value.json()

    def until(selector, limit=6000):
        for _ in range(limit//50):
            if board.locator(selector).count():
                return
            page.clock.run_for(50)
        raise AssertionError(f"Missing battle frame {selector}")

    def frame(name):
        if SHOTS:
            # Both PNGs show the same event, including its in-flight particles.
            board.evaluate("""e=>e.getAnimations({subtree:true}).forEach(a=>{
              if (a.fixtureStart===undefined) { a.pause(); return; }
              const elapsed=performance.now()-a.fixtureStart;
              if (elapsed>=a.effect.getComputedTiming().endTime) a.finish();
              else { a.pause(); a.currentTime=elapsed; }
            })""")
            for theme in ("light","dark"):
                page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)",theme=="dark")
                page.screenshot(path=SHOTS/f"{name}-{theme}.png",animations="allow")
            board.evaluate("e=>e.getAnimations({subtree:true}).forEach(a=>{if(a.playState==='paused') a.play()})")

    initial=action("start")["battle"]
    until(".intro-trainer")
    arena=board.locator(".battle-arena")
    def expect_entrants(*sides):
        for side in ("foe","ally"):
            for part in ("fighter-art","fighter-plate","perch"):
                element=arena.locator(f".{part}.{side}")
                if side in sides:
                    expect(element).to_be_visible()
                else:
                    expect(element).to_be_hidden()

    expect_entrants()
    assert arena.locator(".intro-trainer").evaluate("""actor=>{
      const stage=actor.offsetParent;
      return Math.abs(actor.offsetLeft*2+actor.offsetWidth-stage.clientWidth)<=1 &&
        Math.abs(actor.offsetTop*2+actor.offsetHeight-stage.clientHeight)<=1;
    }""")
    trainer=board.locator(".intro-trainer img")
    expect(trainer).to_have_attribute("src","../sprites/trainers/league/gym-spout/idle.png")
    expect(trainer).to_have_js_property("naturalWidth",TRAINER_WIDTH)
    assert trainer.bounding_box()["height"]==192
    expect(board.locator(".caption-text")).to_have_text("관장 샘주가 승부를 걸어왔다!")
    page.clock.run_for(420)
    frame("battle-intro")
    board.locator(".intro-skip").evaluate("el=>el.click()")
    expect(board.locator(".intro-bubble")).to_have_text("“"+initial["opponent"]["lines"]["greeting"]+"”")
    expect_entrants()
    board.locator(".intro-skip").evaluate("el=>el.click()")
    until('.intro-trainer [data-pose=throw]')
    expect(trainer).to_have_attribute("src","../sprites/trainers/league/gym-spout/throw.png")
    expect(trainer).to_have_js_property("naturalWidth",TRAINER_WIDTH)
    page.clock.run_for(95)
    frame("battle-throw")
    expect_entrants()
    until('.battle-arena[data-intro="foe"]')
    expect(arena.locator(".intro-trainer")).to_have_count(0)
    expect_entrants("foe")
    until('.battle-arena[data-intro="ally"]')
    expect_entrants("foe","ally")
    until('.battle-moves button:enabled')
    expect(arena.locator(".fighter-plate.ally .fighter-name strong")).to_have_attribute("title","특성 · 맹화")
    expect(board.locator('.typed-move small')).to_have_text("효과 굉장")
    page.evaluate("""() => {
      window.playedLines=[];
      new MutationObserver(records=>{
        for (const record of records) if (record.target.matches?.('.caption-text')) {
          window.playedLines.push(record.target.textContent);
        }
      }).observe(document.querySelector('#battle'),{subtree:true,childList:true});
    }""")
    turn=action("attack")
    until('.fx-shot[data-type="fire"]')
    page.clock.run_for(175)
    frame("battle-attack-fire")
    until('.fx-message.effective')
    page.clock.run_for(110)
    frame("battle-super-effective")
    until('.battle-moves button:enabled')
    assert page.evaluate("window.playedLines") == [e["line"] for e in turn["battleEvents"]]
    expect(board.locator(".fx-layer > *")).to_have_count(0)

    page.set_viewport_size({"width":320,"height":730})
    initial_hp=turn["battle"]["ally"]["hp"]
    guarded=action("guard")
    guard=next(e for e in guarded["battleEvents"] if e["kind"]=="guard" and e["side"]=="ally")
    assert guard["heal"]>0 and initial_hp+guard["heal"]==guard["hp"]
    until(".fx-heal")
    expect(board.locator(".fx-heal")).to_have_text(f"+{guard['heal']}")
    expect(board.locator(".caption-text")).to_have_text(guard["line"])
    expect(board.locator(".fighter-plate.ally .hp-track")).to_have_attribute("aria-valuenow",str(guard["hp"]))
    expect(board.locator(".battle-moves button").first).to_be_disabled()
    page.clock.run_for(380)
    check_width(page)
    frame("battle-guard-heal")
    until('.battle-moves button:enabled')
    page.set_viewport_size({"width":360,"height":730})
    turn=action("ultimate")
    until('.ultimate-cut')
    page.clock.run_for(315)
    frame("battle-ultimate")
    # Discard the local film half-way through the ultimate, then resume from the save.
    page.locator('.tabs [data-nav="party"]').evaluate("el=>el.click()")
    tab.evaluate("el=>el.click()")
    expect(board.locator(".ultimate-cut")).to_have_count(0)
    expect(board.locator(".caption-text")).to_have_text(turn["battle"]["lastLine"])
    expect(board.locator(".fighter-plate.ally .hp-track")).to_have_attribute("aria-valuenow",str(turn["battle"]["ally"]["hp"]))
    page.emulate_media(reduced_motion="reduce")
    page.clock.run_for(32)
    expect(board.locator(".fighter-art.ally img")).to_have_js_property("currentSrc",base.rsplit("/panel/",1)[0]+f'/sprites/battle-back/{turn["battle"]["ally"]["speciesId"]}-still.webp')
    action("guard")
    expect(board).to_have_attribute("aria-busy","true")
    assert board.locator(".battle-field").evaluate("el=>el.getAnimations({subtree:true}).length") == 0
    page.clock.run_for(1800)
    expect(board).not_to_have_attribute("aria-busy","true")
    expect(board.locator(".fx-layer > *")).to_have_count(0)
    guard=board.locator('[data-action="battle-guard"]')
    expect(guard).to_be_disabled()
    expect(guard).to_have_text("방어 0회 남음")
    expect(guard).to_have_attribute("title","이번 배틀의 방어 2회를 모두 사용했어요.")
    page.emulate_media(reduced_motion="no-preference")
    page.set_viewport_size({"width":320,"height":730})
    # The interrupted fire ultimate already evolved both allies. Play a fresh KO to see their frames.
    page.goto(base+"?scene=battle-fire")
    tab.click()
    board.locator(".gym-card").first.click()
    action("start")
    for _ in range(6):
        until('.battle-moves button:enabled')
        turn=action("attack")
        if any(e["kind"]=="evolve" for e in turn["battleEvents"]):
            break
        if any(e["kind"]=="guard" and e["side"]=="foe" for e in turn["battleEvents"]):
            assert next(e["damage"] for e in turn["battleEvents"] if e["kind"]=="attack" and e["side"]=="ally")==0
    gain=next(e for e in turn["battleEvents"] if e["kind"]=="exp" and e["leveledUp"])
    until(".exp-gain")
    expect(board.locator(".caption-text")).to_have_text(gain["line"])
    track=board.locator(".exp-track")
    expect(track).to_have_attribute("aria-valuenow",str(gain["exp"]))
    assert track.locator("i").evaluate("e=>e.getAnimations().length") > 0
    page.clock.run_for(420)
    expect(board.locator(".caption-text")).to_have_text(gain["line"])
    frame("battle-ko-exp")
    until(".fx-message.level-up")
    page.clock.run_for(410)
    expect(board.locator(".exp-gain")).to_have_text(f"+{gain['amount']} EXP")
    expect(board.locator(".caption-text")).to_have_text(gain["levelLine"])
    frame("battle-exp")
    stages=[e for e in turn["battleEvents"] if e["kind"]=="evolve"]
    assert [e["incoming"]["speciesId"] for e in stages]==[5,310]
    for stage in stages:
        p=stage["incoming"]
        slot=next(i for i,m in enumerate(turn["battle"]["members"]) if m["uid"]==stage["uid"])
        if slot==turn["battle"]["active"]:
            until(f'.fighter-art.ally img[src$="/{p["speciesId"]}.png"]')
        else:
            row=board.locator(f'[data-action="battle-slot"][data-slot="{slot}"]')
            until(f'[data-action="battle-slot"][data-slot="{slot}"] img[src$="/{p["speciesId"]}.png"]')
            expect(row).to_contain_text(p["name"])
            expect(row).to_be_disabled()
        expect(board.locator(".caption-text")).to_have_text(stage["line"])
        expect(board.locator(".battle-caption [role=status]")).to_have_text(stage["line"])
        expect(board.locator(".fighter-plate.ally .fighter-name")).to_have_text("리자드Lv.16")
        expect(page.locator(".evolution-scene")).to_have_count(0)
        if slot==turn["battle"]["active"]:
            expect(board.locator(".fighter-plate.ally .hp-track")).to_have_attribute("aria-valuenow",str(p["hp"]))
            expect(board.locator(".fighter-plate.ally .hp-track")).to_have_attribute("aria-valuemax",str(p["maxHp"]))
            expect(track).to_have_attribute("aria-valuenow",str(gain["exp"]))
        page.clock.run_for(380)
        check_width(page)
        frame("battle-evolve-"+("active" if slot==turn["battle"]["active"] else "reserve"))
    until('.battle-moves button:enabled')
    page.emulate_media(reduced_motion="reduce")
    for _ in range(40):
        if board.locator(".battle-result").count():
            break
        action("replace" if board.locator('[data-action="battle-replace"]').count() else "attack")
        page.clock.run_for(1800)
    expect(board.locator(".battle-result.won")).to_be_visible()
    defeat=board.locator(".battle-quote .trainer-portrait img")
    expect(defeat).to_have_attribute("src","../sprites/trainers/league/gym-spout/lose.png")
    expect(defeat).to_have_js_property("naturalWidth",TRAINER_WIDTH)
    frame("battle-gym-won")

    page.set_viewport_size({"width":420,"height":730})
    page.goto(base+"?scene=battle-fire")
    tab.click()
    board.locator(".gym-card").first.click()
    action("start")
    until('.battle-moves button:enabled')
    for move in ["attack","guard","ultimate","guard"]+["attack"]*6:
        turn=action(move)
        if any(e["kind"]=="evolve" for e in turn["battleEvents"]):
            break
        until('.battle-moves button:enabled')
    until('.switch-team [data-evolving] [data-sprite="310"]')
    expect(board.locator(".switch-team button")).to_have_count(2)
    expect(board.locator(".fighter-plate.ally .fighter-name strong")).to_have_text("리자드")
    assert board.locator(".battle-field").evaluate("el=>el.getAnimations({subtree:true}).length")==0
    check_width(page)
    frame("battle-evolve-bench-reduced")
    until('.battle-moves button:enabled')
    print("PASS: Trainer portraits, ordered combat, active and reserve evolution, reduced motion and snapshot recovery.")


def check_ultimate_controls(page, base):
    page.emulate_media(reduced_motion="reduce")
    board = page.locator("#battle")
    button = board.locator(".ultimate-button")
    guard = board.locator('[data-action="battle-guard"]')
    def capture(name):
        heights = set()
        for width in (320, 360, 760):
            page.set_viewport_size({"width":width, "height":800})
            for theme in ("light", "dark"):
                page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
                check_width(page)
                heights.add(button.bounding_box()["height"])
                assert button.bounding_box()["y"] == guard.bounding_box()["y"]
                assert board.locator(".ultimate-label, .battle-support button").evaluate_all(
                    "els=>els.every(el=>el.scrollWidth<=el.clientWidth)")
                assert board.locator(".battle-bench small").evaluate_all("""els=>els.every(el=>{
                    const range=document.createRange(); range.selectNodeContents(el);
                    const rects=range.getClientRects(), card=el.closest('button').getBoundingClientRect();
                    return rects.length===1 && rects[0].left>=card.left && rects[0].right<=card.right;
                })""")
                screenshot(page, f"battle-{name}-{width}-{theme}")
        return heights

    heights = set()
    for resonant in (False, True):
        page.goto(base+"?scene=battle-ultimate"+("&resonance=1" if resonant else ""))
        page.locator('.tabs [data-nav="battle"]').click()
        expect(button).to_be_enabled()
        expect(button.locator(".ultimate-type")).to_have_attribute("data-type","fire")
        expect(button.locator(".ultimate-type.resonant")).to_have_count(int(resonant))
        expect(button.locator(".ultimate-hint")).to_have_text("굉장")
        expect(button).to_have_accessible_name("필살기 사용, 게이지 100/100, 불꽃 타입, 효과 굉장"+(", 공명" if resonant else ""))
        members = game_snapshot(page)["battle"]["members"]
        for slot in (1,2):
            member = members[slot]
            expect(board.locator(f'[data-action="battle-slot"][data-slot="{slot}"] small')).to_have_text(
                f'Lv.{member["level"]} · HP {member["hp"]}/{member["maxHp"]}')
        heights.update(capture("ready-"+("resonant" if resonant else "plain")))
    with page.expect_response(lambda r: r.request.method=="POST" and r.request.post_data_json["name"]=="game.action") as reply:
        guard.click()
    shot = next(e for e in reply.value.json()["battleEvents"] if e["kind"]=="ultimate")
    assert shot["damage"] > 0 and f'방어를 뚫었다! HP −{shot["damage"]}' in shot["line"]
    expect(board.locator(".caption-text")).to_have_text(shot["line"])
    expect(button).to_be_enabled()
    heights.update(capture("guard-pierced"))
    assert len(heights)==1, heights
    print("PASS: Ultimate types, resonance, guarded damage caption and reserve levels at 320/360/760px in both themes.")


def check_replacement_picker(page, base):
    board = page.locator("#battle")
    group = board.get_by_role("group", name="다음에 내보낼 포켓몬을 골라 주세요.")
    buttons = group.get_by_role("button")
    toggle = board.locator('[data-action="battle-toggle"]')
    page.emulate_media(reduced_motion="reduce")
    for width in (320, 360, 420):
        page.set_viewport_size({"width":width, "height":800})
        page.goto(base+"?scene=battle-replacement")
        page.locator('.tabs [data-nav="battle"]').click()
        controls_height = board.locator(".battle-controls").bounding_box()["height"]
        board.locator('[data-action="battle-attack"]').first.click()
        expect(buttons).to_have_count(2)
        before = game_snapshot(page)["battle"]
        choices = before["replacementChoices"]
        assert [p["name"] for p in choices] == ["메가니움", "파르셀"]
        page.reload()
        page.locator('.tabs [data-nav="battle"]').click()
        expect(buttons).to_have_count(2)
        expect(board.locator(".battle-moves, .battle-support")).to_have_count(0)
        expect(toggle).to_be_enabled()
        expect(buttons.first.locator(".shiny-chip")).to_have_text("이로치")
        for i, choice in enumerate(choices):
            expect(buttons.nth(i)).to_have_accessible_name(re.compile(choice["name"]))
            expect(buttons.nth(i)).to_contain_text(f'Lv.{choice["level"]} · HP {choice["hp"]}/{choice["maxHp"]}')
            expect(buttons.nth(i).locator(".type")).to_have_count(len(choice["types"]))
        for theme in ("light", "dark"):
            page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
            buttons.first.focus()
            page.keyboard.press("Tab")
            expect(buttons.last).to_be_focused()
            assert buttons.last.evaluate("""el=>{
                const probe=document.createElement('span');
                probe.style.color='var(--red)'; el.append(probe);
                const red=getComputedStyle(probe).color; probe.remove();
                return getComputedStyle(el).outlineColor===red && el.matches(':focus-visible');
            }""")
            check_width(page)
            assert buttons.evaluate_all("els=>els.every(b=>b.scrollWidth<=b.clientWidth)")
            assert buttons.locator("small").evaluate_all("""els=>els.every(el=>{
                const line=document.createRange(); line.selectNodeContents(el);
                const rects=line.getClientRects(), card=el.closest('button').getBoundingClientRect();
                return rects.length===1 && rects[0].left>=card.left && rects[0].right<=card.right;
            })""")
            assert board.locator(".battle-controls").bounding_box()["height"] == controls_height
            screenshot(page, f"battle-replacement-{width}-{theme}")
        page.evaluate("""() => {
            const request = orca.plugin.request;
            orca.plugin.request = async (name,input) => {
                if (name === 'game.action') await new Promise(resolve => window.releaseChoice = resolve);
                return request(name,input);
            };
        }""")
        auto = width == 420
        choice = choices[0] if width == 360 else choices[-1]
        (toggle if auto else buttons.first if width == 360 else buttons.last).press("Enter")
        expect(buttons.first).to_be_disabled()
        expect(buttons.last).to_be_disabled()
        expect(toggle).to_be_disabled()
        with page.expect_response(lambda r: r.request.method=="POST" and r.request.post_data_json["name"]=="game.action") as response:
            page.evaluate("window.releaseChoice()")
        result = response.value.json()
        after = result["battle"]
        assert after["seq"] == before["seq"]+1 and after["auto"] == auto and not after.get("replacementChoices")
        assert auto or after["active"] == choice["slot"]
        assert [(e["kind"],e["line"]) for e in result["battleEvents"]] == [("switch",after["ally"]["name"]+", 출전!")]
        if width == 360:
            assert after["ally"]["shiny"]
            glow = board.locator(".fighter-art.ally .shiny-fx")
            expect(glow).to_be_visible()
            assert glow.evaluate("e=>!e.children.length && !e.getAnimations({subtree:true}).length")
    print("PASS: Faint replacement, reload, keyboard, auto, pending locks and stable controls at 320/360/420px in both themes.")


def check_mega_battle(page, base):
    board = page.locator("#battle")
    for form, shiny, reduced in (("x", False, False), ("y", True, True)):
        page.set_viewport_size({"width": 320 if shiny else 390, "height": 820})
        page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
        page.goto(base + "?scene=battle-mega" + ("&shiny&images=data" if shiny else ""))
        page.locator('.tabs [data-nav="battle"]').click()
        page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", shiny)
        choices = board.get_by_role("group", name="이번 턴 메가진화")
        expect(choices.get_by_title("메가진화 가능")).to_have_count(2)
        if not shiny:
            check_width(page)
            screenshot(page, "mega-available")
        selection = choices.locator('[data-stone="' + form + '"]')
        selection.press("Enter")
        expect(selection).to_have_attribute("aria-pressed", "true")
        move = board.locator('[data-move="' + ("flying" if shiny else "dragon") + '"]')
        expect(move).to_be_enabled()
        move.press("Enter")
        expect(board.locator(".fighter-plate.ally strong")).to_contain_text("메가리자몽" + form.upper())
        expect(choices).to_have_count(0, timeout=15000)
        img = board.locator(".fighter-art.ally img.art")
        expect(img).to_be_visible()
        picture = img.evaluate_handle("e => e.parentElement")
        expect(img.locator("..")).to_have_attribute("style","--battle-span:"+("99" if shiny else "93")+"cqmin")
        assert img.evaluate("i => getComputedStyle(i.parentElement).transform") == "none"
        if reduced:
            page.wait_for_function("p => p.querySelector('img').currentSrc.startsWith('data:image/webp;')", arg=picture)
            assert b64decode(img.evaluate("e => e.currentSrc").split(",")[1]) == (ROOT/"sprites/mega/back/shiny/6-y-still.webp").read_bytes()
        else:
            assert img.evaluate("e => e.currentSrc.endsWith('/mega/back/normal/6-x.webp')")
        check_width(page)
        screenshot(page, "mega-" + form + ("-shiny-reduced" if reduced else "-evolved"))
        assert game_snapshot(page)["battle"]["ally"]["mega"] == form
        board.locator('[data-action="battle-slot"]').first.click()
        reserve = board.locator('.battle-bench button',has_text='메가리자몽'+form.upper()).locator('img.art')
        if reduced:
            page.wait_for_function("i=>i.currentSrc.startsWith('data:image/webp;')",arg=reserve.element_handle())
            assert b64decode(reserve.evaluate("i=>i.currentSrc").split(",")[1]) == (ROOT/"sprites/mega/back/shiny/6-y-still.webp").read_bytes()
        else:
            expect(reserve).to_be_visible()
            expected=page.evaluate("new URL('../sprites/mega/back/normal/6-x-still.webp',location.href).href")
            expect(reserve).to_have_js_property("currentSrc",expected)
    print("PASS: Mega X/Y selection, transformed attacks, normal and shiny art, reduced motion and image fallback.")
    for species, stone, name, number in ((359, "z", "메가앱솔Z", 10307), (149, "mega", "메가망나뇽", 10281)):
        page.set_viewport_size({"width": 390, "height": 820})
        page.emulate_media(reduced_motion="reduce")
        page.goto(base + f"?scene=battle-mega&id={species}")
        page.locator('.tabs [data-nav="battle"]').click()
        choices = board.get_by_role("group", name="이번 턴 메가진화")
        expect(choices.get_by_title("메가진화 가능")).to_have_count(2 if species == 359 else 1)
        selected = choices.get_by_role("button", name=name + " 선택")
        selected.click()
        if species == 359:
            expect(choices.get_by_role("button", name="메가앱솔 선택")).to_be_visible()
            screenshot(page, "mega-absol-z-choice")
        board.locator('[data-move]').first.click()
        expect(board.locator(".fighter-plate.ally strong")).to_contain_text(name)
        page.wait_for_function("(n) => document.querySelector('.fighter-art.ally img').currentSrc.endsWith('/'+n+'-still.webp')", arg=number)
        if species == 149:
            expect(choices).to_have_count(0)
            expect(board.locator('[data-action="battle-guard"]')).to_be_enabled()
            screenshot(page, "mega-dragonite")


def check_legend_mega(page, base):
    from datetime import datetime, timedelta, timezone
    page.set_viewport_size({"width":390,"height":820})
    clock = datetime.now(timezone.utc)
    page.clock.install(time=clock)
    page.clock.pause_at(clock+timedelta(seconds=1))
    board = page.locator("#battle")
    for shiny in (False,True):
        page.emulate_media(reduced_motion="reduce" if shiny else "no-preference")
        page.goto(base+"?scene=legend-mega"+("&shiny&images=data" if shiny else ""))
        page.locator('.tabs [data-nav="battle"]').evaluate("e=>e.click()")
        expect(board.locator(".fighter-plate.foe")).to_contain_text("레쿠쟈")
        board.locator('[data-stone="x"]').evaluate("e=>e.click()")
        with page.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json["name"]=="game.action") as response:
            board.locator('[data-action="battle-guard"]').evaluate("e=>e.click()")
        events = response.value.json()["battleEvents"]
        assert [(e["side"],e["incoming"]["name"]) for e in events if e["kind"]=="mega"] == [("foe","메가레쿠쟈"),("ally","메가리자몽X")]
        for _ in range(160):
            page.clock.run_for(25)
            if board.locator(".fighter-art.foe source[data-form-art=mega]").count():
                break
        image = board.locator(".fighter-art.foe img.art")
        if shiny:
            page.wait_for_function("()=>document.querySelector('.fighter-art.foe img').currentSrc.startsWith('data:image/webp;')")
            assert b64decode(image.evaluate("i=>i.currentSrc").split(",")[1]) == (ROOT/"sprites/mega/shiny/384-mega-still.webp").read_bytes()
        else:
            page.wait_for_function("()=>document.querySelector('.fighter-art.foe img').currentSrc.endsWith('/mega/normal/384-mega.webp')")
        expect(board.locator(".fighter-plate.foe")).to_contain_text("메가레쿠쟈")
        expect(image.locator("..")).to_have_attribute("style","--battle-span:"+str(page.evaluate("battleMegaSpan['384-mega']"))+"cqmin")
        expect(board.locator(".caption-text")).to_contain_text("메가레쿠쟈")
        page.evaluate("d=>document.documentElement.classList.toggle('dark',d)",shiny)
        screenshot(page,"legend-mega-"+("shiny-reduced" if shiny else "rayquaza"))
        page.clock.run_for(6500)
        expect(board.locator(".fighter-plate.ally")).to_contain_text("메가리자몽X")
    print("PASS: Legend Mega front, shiny poster, transformation caption and simultaneous ally Mega.")


def check_arceus_battle(page, base):
    page.set_viewport_size({"width":320,"height":760})
    page.emulate_media(reduced_motion="no-preference")
    page.goto(base+"?scene=battle-arceus")
    page.locator('.tabs [data-nav="battle"]').click()
    board=page.locator("#battle")
    move=board.locator(".typed-move")
    expect(move).to_have_count(1)
    expect(move).to_contain_text("심판의 기술")
    expect(move.locator("small")).to_have_text("불꽃 · 효과 별로")
    expect(move).to_have_attribute("data-type","fire")
    expect(move.locator(".pool-icon.selected")).to_have_attribute("data-type","fire")
    for side in ("ally","foe"):
        plate=board.locator(".fighter-plate."+side)
        expect(plate.locator(".pool-icon")).to_have_count(5)
        expect(plate.locator(".pool-icon.selected")).to_have_attribute("data-type","normal")
        expect(plate.locator(".type")).to_have_text("노말")
    for width in (320,420):
        page.set_viewport_size({"width":width,"height":760})
        for dark in (False,True):
            page.evaluate("d=>document.documentElement.classList.toggle('dark',d)",dark)
            check_width(page)
            assert board.locator(".fighter-plate, .typed-move").evaluate_all("els=>els.every(e=>e.scrollWidth<=e.clientWidth)")
    # Record both plates and auras while each shift caption is on screen.
    page.evaluate("""() => {
      window.shiftFrames=[];
      window.shiftObserver=new MutationObserver(records=>{
        for (const r of records) {
          if (!r.target.matches?.('.caption-text') || !r.target.textContent.includes('변했어요')) continue;
          window.shiftFrames.push(['ally','foe'].map(side=>{
            const art=document.querySelector('.fighter-art.'+side);
            const plate=document.querySelector('.fighter-plate.'+side);
            return [art.dataset.type,plate.querySelector('.pool-icon.selected').dataset.type,plate.querySelector('.type').textContent];
          }));
        }
      });
      window.shiftObserver.observe(document.querySelector('#battle'),{subtree:true,childList:true});
    }""")
    move.press("Enter")
    expect(board).to_have_attribute("aria-busy","true")
    expect(board).not_to_have_attribute("aria-busy","true",timeout=12000)
    frames=page.evaluate("() => { window.shiftObserver.disconnect(); return window.shiftFrames; }")
    assert frames[0][0]==["fire","fire","불꽃"] and frames[1][1]==["water","water","물"], frames
    art=board.locator(".fighter-art.ally")
    assert art.evaluate("e=>getComputedStyle(e,'::before').backgroundColor!=='rgba(0, 0, 0, 0)'")
    page.emulate_media(reduced_motion="reduce")
    assert art.evaluate("e=>getComputedStyle(e,'::before').transitionDuration==='0s'")
    board.locator('[data-action="battle-slot"][data-slot="1"]').click()
    expect(move).to_have_count(2)
    for option in move.all():
        expect(option.locator("small")).to_have_text("효과 없음")
    expect(art).not_to_have_attribute("data-type",re.compile(".+"))
    expect(board.locator(".fighter-plate.ally .type-pool")).to_have_count(0)
    move.first.click()
    expect(board.locator(".fx-message.resisted",has_text="효과가 없어요")).to_be_visible()
    print("PASS: Judgment, five-type pools, both shift captions and auras, immunity and reduced motion at phone widths.")


def check_legend_board(page, base):
    for unlocked in (False, True):
        page.goto(base + "?scene=battle-legend&cleared=" + str(int(unlocked)))
        page.locator('.tabs [data-nav="battle"]').click()
        section = page.locator(".legend-section")
        cards = section.locator(".legend-card")
        expect(section.get_by_text("전설의 트레이너", exact=True)).to_be_visible()
        expect(section.get_by_text("이번 주", exact=True)).to_be_visible()
        expect(cards).to_have_count(2)
        expect(cards.first).to_contain_text("리누스 토발즈")
        expect(cards.last).to_contain_text("그레이스 호퍼")
        rows = [r for r in game_snapshot(page)["battleBoard"]["opponents"] if r["mode"] == "legend" and not r.get("finalBoss")]
        assert all("party" not in row and "pool" not in row and "ace" not in row for row in rows)
        for card, row in zip(cards.all(), rows):
            assert row["silhouette"] is (not unlocked)
            expect(card.locator(".legend-copy small")).to_have_text(row["title"])
            expect(card.locator("img")).to_have_js_property("naturalWidth", TRAINER_WIDTH)
            assert ("brightness(0)" in card.locator("img").evaluate("e => getComputedStyle(e).filter")) is (not unlocked)
            if not unlocked:
                assert row["levels"] == [] and row["level"] is None
                expect(card).to_be_disabled()
                expect(card).to_contain_text("잠김")
                expect(card).to_have_accessible_name(re.compile("리그를 클리어하면 도전할 수 있어요"))
            else:
                expect(card).to_contain_text("격파")
        if unlocked:
            expect(cards.first).to_be_enabled()
            expect(cards.last).to_be_disabled()
            expect(cards.last).to_have_accessible_name(re.compile("이번 주에 이미 이겼어요"))
        for width in (320, 420):
            page.set_viewport_size({"width": width, "height": 760})
            for theme in ("light", "dark"):
                page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
                section.scroll_into_view_if_needed()
                check_width(page)
                for card in cards.all():
                    assert card.evaluate("e => e.scrollWidth <= e.clientWidth")
                data = section.screenshot(animations="disabled")
                assert Image.open(BytesIO(data)).width <= width
                if SHOTS:
                    SHOTS.mkdir(parents=True, exist_ok=True)
                    (SHOTS / f"legends-{'unlocked' if unlocked else 'locked'}-{width}-{theme}.png").write_bytes(data)
        if unlocked:
            cards.first.click()
            expect(page.locator(".battle-stakes")).to_contain_text("상대 Lv. 100 / 100 / 100")
            page.emulate_media(reduced_motion="no-preference")
            # The throw cel is on screen for only 135–260 ms. Observe its real
            # image load in the frame rather than sampling between turns.
            page.evaluate("""() => {
                window.legendIntro = [];
                document.addEventListener('load', ({target}) => {
                    if (target.matches?.('.intro-trainer img')) {
                        window.legendIntro.push([target.getAttribute('src'),target.naturalWidth]);
                        document.body.dataset.legendIntroFrames = String(window.legendIntro.length);
                    }
                }, true);
            }""")
            page.locator('[data-action="battle-start"]').click()
            expect(page.locator(".battle-heading")).to_contain_text("리누스 토발즈")
            expect(page.locator("body")).to_have_attribute("data-legend-intro-frames", "2", timeout=10000)
            assert page.evaluate("window.legendIntro") == [
                [f"../sprites/trainers/legends/legend-torvalds/{pose}.png", TRAINER_WIDTH] for pose in ("idle", "throw")]
            page.emulate_media(reduced_motion="reduce")
            page.locator('[data-action="battle-toggle"]').click()
            expect(page.locator(".battle-result.won")).to_be_visible(timeout=60000)
            defeat = page.locator(".battle-quote img")
            expect(defeat).to_have_attribute("src", re.compile(r"/legends/legend-torvalds/lose\.png$"))
            expect(defeat).to_have_js_property("naturalWidth", TRAINER_WIDTH)
            assert game_snapshot(page)["battle"]["reward"]["coins"] == 300
    print("PASS: Locked/unlocked legend cards at 320/420px in both themes, all three trainer poses and a 300-coin win.")

    for theme in ("light", "dark"):
        for unlocked in (False, True):
            page.goto(base + "?scene=battle-legend&cleared=1" + ("&allLegends" if unlocked else ""))
            page.emulate_media(reduced_motion="reduce")
            page.set_viewport_size({"width": 320, "height": 760})
            page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
            page.locator('.tabs [data-nav="battle"]').click()
            section = page.locator(".final-legend-section")
            card = section.get_by_role("button")
            expect(card.locator("img")).to_have_js_property("naturalWidth", TRAINER_WIDTH)
            expect(card).to_have_accessible_name(re.compile("존 폰 노이만" if unlocked else "트레이너 10명"))
            expect(card).to_be_enabled(enabled=unlocked)
            expect(section).to_contain_text("1,000코인" if unlocked else "10명을 모두 이기면")
            assert ("brightness(0)" in card.locator("img").evaluate("e => getComputedStyle(e).filter")) is (not unlocked)
            check_width(page)
            if SHOTS:
                section.screenshot(path=SHOTS / f"von-neumann-{'unlocked' if unlocked else 'locked'}-{theme}.png")
            if unlocked:
                card.click()
                page.locator('[data-action="battle-start"]').click()
                expect(page.locator(".battle-heading")).to_contain_text("존 폰 노이만")
                expect(page.get_by_role("progressbar", name="아르세우스 HP", exact=True).first).to_be_visible()
                expect(page.locator('.battle-moves button').first).to_be_enabled(timeout=10000)
                check_width(page)
                screenshot(page, f"von-neumann-battle-{theme}")
    page.goto(base + "?scene=battle-legend&cleared=1&allLegends&bossWon")
    page.locator('.tabs [data-nav="battle"]').click()
    section = page.locator(".final-legend-section")
    expect(section.get_by_role("button", name=re.compile("존 폰 노이만"))).to_be_disabled()
    expect(section.locator(".battle-help")).to_have_text("이번 주에 이미 이겼어요.")
    print("PASS: Hidden final trainer, unlock hint, permanent card, playable battle in both themes and weekly win lock.")


def check_trainer_battle(page, base):
    page.set_viewport_size({"width":360, "height":810})
    page.emulate_media(reduced_motion="reduce")
    page.goto(base + "?scene=battle")
    board = page.locator("#battle")
    tab = page.locator('.tabs [data-nav="battle"]')

    def capture(name, full_page=False):
        for width in ((320,360) if name.startswith("battle-") else (360,)):
            page.set_viewport_size({"width":width, "height":810})
            page.evaluate("window.scrollTo(0, 0)")
            for theme in ("light", "dark"):
                page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
                check_width(page)
                suffix=("-320-" if width==320 else "-")+theme
                screenshot(page, name+suffix, full_page=full_page)

    def click_action(name, **fields):
        button = board.locator(f'[data-action="battle-{name}"]' + "".join(f'[data-{k}="{v}"]' for k,v in fields.items()))
        with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.action") as change:
            button.click()
        return change.value.json()

    expect(tab).to_have_accessible_name("배틀, 오늘 남은 도전 2명")
    tabs = page.locator(".tabs button")
    expect(tabs).to_have_count(5)
    assert len({round(b.bounding_box()["y"]) for b in tabs.all()}) == 1
    expect(page.locator("#home [data-nav=battle], .trainer-links [data-nav=battle]")).to_have_count(0)
    expect(page.locator("#buddy-art .buddy-battle")).to_be_visible()
    capture("explore-trainers")
    tab.click()
    expect(board.locator(".opponent-row")).to_have_count(3)
    first_card = board.locator(".opponent-row").first
    expect(first_card).to_have_accessible_name(re.compile("패배 시 최대 30코인을 잃어요"))
    expect(first_card).not_to_contain_text("패배 시 최대")
    for portrait in board.locator(".opponent-row .trainer-portrait img").all():
        expect(portrait).to_have_attribute("src",re.compile(r"^\.\./sprites/trainers/jobs/[a-z-]+/v[012]-idle\.png$"))
        expect(portrait).to_have_js_property("naturalWidth",TRAINER_WIDTH)
    expect(board.locator(".gym-card")).to_have_count(8)
    expect(board.locator(".gym-card.earned")).to_have_count(2)
    expect(board.locator(".gym-card:disabled")).to_have_count(5)
    expect(board.locator(".league-row:disabled")).to_have_count(5)
    capture("battle-list", full_page=True)
    board.locator(".opponent-row").first.click()
    choices = board.locator(".team-choice")
    expect(choices).to_have_count(4)
    expect(board.locator('.team-choice[aria-pressed="true"]')).to_have_count(3)
    choices.nth(2).click()
    expect(board.get_by_role("button", name="배틀 시작")).to_be_disabled()
    choices.nth(3).click()
    expect(board.locator(".battle-stakes")).to_contain_text("상대 Lv. 5 / 5 / 12")
    start = click_action("start")["battle"]
    assert [p["speciesId"] for p in start["members"]] == [1,25,7]
    expect(board.locator(".caption-text")).to_have_text(start["opponent"]["lines"]["greeting"])
    expect(board.locator(".fighter-art.ally picture source")).to_have_count(2)
    expect(board.locator(".fighter-art.foe picture source")).to_have_count(1)
    expect(board.locator('.fighter-art img').first).to_have_js_property("currentSrc", base.rsplit("/panel/",1)[0]+f'/sprites/dex/{start["foe"]["speciesId"]}.png')
    expect(board.locator(".fighter-plate.ally .hp-number")).to_be_visible()
    expect(board.locator(".fighter-plate.foe .hp-number, .battle-charge")).to_have_count(0)
    bench=board.get_by_role("group",name="대기 포켓몬")
    expect(bench.get_by_role("button",name=re.compile("교체"))).to_have_count(2)
    expect(board.locator('[data-action="battle-guard"]')).to_have_text("방어 2회 남음")
    # Intro playback replaces the board when it ends, including this gauge.
    expect(board).not_to_have_attribute("aria-busy","true")
    ultimate=board.locator('[data-action="battle-ultimate"]')
    assert start["gauge"]==85
    def luminance(rgb):
        channels=[v/255 for v in rgb]
        return sum(weight*(c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4)
                   for weight,c in zip((0.2126,0.7152,0.0722),channels))

    for theme in ("light","dark"):
        page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)",theme=="dark")
        bar=Image.open(BytesIO(ultimate.screenshot())).convert("RGB")
        scan=[bar.getpixel((x,5)) for x in range(bar.width)]
        filled,empty=scan[8],scan[-9]
        low,high=sorted([luminance(filled),luminance(empty)])
        assert (high+0.05)/(low+0.05)>=3, (theme,filled,empty)
        assert abs(scan.index(empty,8)-bar.width*start["gauge"]/100)<=2
    page.emulate_media(reduced_motion="no-preference")
    changed = click_action("guard")
    guarded = changed["battle"]
    expect(board).to_have_attribute("aria-busy","true")
    expect(board.locator('[data-action="battle-attack"]').first).to_be_disabled()
    board.locator('[data-action="battle-attack"]').first.evaluate("el=>el.click()")
    assert game_snapshot(page)["battle"]["seq"] == guarded["seq"]
    expect(board).not_to_have_attribute("aria-busy","true")
    assert [e["kind"] for e in changed["battleEvents"]].count("guard") == 1
    full_guard=next(e for e in changed["battleEvents"] if e["kind"]=="guard")
    assert full_guard["heal"]==0 and "HP" not in full_guard["line"]
    assert guarded["seq"] == start["seq"] + 1 and guarded["gauge"] == 100
    ally=board.locator(".fighter-art.ally").bounding_box()
    foe=board.locator(".fighter-art.foe").bounding_box()
    assert ally["x"] < foe["x"] and ally["y"] > foe["y"]
    assert board.locator(".hp-track").evaluate_all("els=>els.map(e=>Number(e.getAttribute('aria-valuenow')))") == [guarded["foe"]["hp"],guarded["ally"]["hp"]]
    expect(ultimate).to_have_accessible_name(re.compile(r"필살기 사용, 게이지 100/100, .+ 타입, 효과 "))
    expect(board.locator('[data-action="battle-guard"]')).to_have_text("방어 1회 남음")
    capture("battle-turn")
    gauge=click_action("ultimate")["battle"]["gauge"]
    assert gauge < 100
    expect(ultimate).to_have_accessible_name(re.compile(f"필살기, 게이지 {gauge}/100, .+ 타입, 효과 "))
    expect(ultimate).to_be_disabled()
    assert click_action("slot", slot=1)["battle"]["active"] == 1
    click_action("attack", move="electric")
    # The host may broadcast the next snapshot while that turn is still on stage.
    # Observe real auto requests at dispatch, including ones made during an animation.
    page.evaluate("""() => {
      const original=window.orca.plugin.request;
      window.autoLocks=[];
      window.orca.plugin.request=(name,input)=>{
        if (input?.action?.type==='auto') {
          window.autoLocks.push(document.querySelector('#battle').getAttribute('aria-busy'));
          document.body.dataset.autoTurns=String(window.autoLocks.length);
        }
        return original(name,input);
      };
    }""")
    before_auto = click_action("toggle")["battle"]
    assert before_auto["auto"]
    expect(board).to_have_attribute("aria-busy","true")
    expect(page.locator("body")).to_have_attribute("data-auto-turns","2",timeout=10000)
    assert page.evaluate("window.autoLocks") == [None,None]
    expect(board).to_have_attribute("aria-busy","true")
    page.emulate_media(reduced_motion="reduce")
    expect(board.locator(".fx-layer *")).to_have_count(0)
    page.get_by_role("navigation").get_by_role("button", name="탐험").click()
    expect(tab).to_have_accessible_name("배틀, 결과 보기", timeout=35000)
    tab.click()
    expect(board.locator(".battle-result.won")).to_be_visible()
    won = game_snapshot(page)["battle"]
    assert won["seq"] > before_auto["seq"] and won["reward"]["coins"] == 50
    expect(board.locator(".battle-quote")).to_contain_text(won["opponent"]["lines"]["defeat"])
    expect(board.locator(".battle-quote img")).to_have_attribute("src",re.compile(r"/jobs/.+-idle\.png$"))
    expect(board.locator(".battle-payout")).to_contain_text("+50P")
    expect(board.locator('.battle-rewards [data-total="0"]')).to_have_count(0)
    capture("battle-won")
    assert click_action("dismiss")["battle"] is None
    expect(board.locator(".opponent-row").first).to_be_disabled()
    board.locator(".opponent-row").last.click()
    # Guard with Eevee to charge the team gauge, then let Pikachu finish the first KO.
    choices.nth(0).click()
    choices.nth(1).click()
    choices.nth(3).click()
    choices.nth(1).click()
    lost = click_action("start")["battle"]
    assert [p["speciesId"] for p in lost["members"]] == [133,7,25]
    for _ in range(20):
        if lost["foeRemaining"] < 3 or lost["phase"] == "lost":
            break
        if lost.get("replacementChoices"):
            slot = lost["replacementChoices"][-1]["slot"]
            lost = click_action("replace", slot=slot)["battle"]
        elif lost["gauge"] == 100:
            lost = click_action("ultimate")["battle"]
        elif lost["guardsLeft"] and lost["ally"]["hp"] < lost["ally"]["maxHp"]:
            lost = click_action("guard")["battle"]
        else:
            lost = click_action("attack", move=lost["ally"]["types"][0])["battle"]
    assert lost["foeRemaining"] == 2, (lost["phase"], lost["seq"])
    for _ in range(70):
        if lost["phase"] in ("won", "lost"):
            break
        if lost.get("replacementChoices"):
            chosen = lost["replacementChoices"][0]
            lost = click_action("replace", slot=chosen["slot"])["battle"]
            continue
        # Yield turns to exercise the loss recap.
        reserve = next((i for i, member in enumerate(lost["members"]) if member["hp"] and i != lost["active"]), None)
        if reserve is not None:
            turn = click_action("slot", slot=reserve)
        else:
            move = min(lost["ally"]["types"], key=lambda t: lost["moveHints"].get(t, 1))
            turn = click_action("attack", move=move)
        lost = turn["battle"]
    assert lost["phase"] == "lost", (lost["phase"], lost["seq"])
    expect(board.locator(".battle-result.lost")).to_be_visible()
    expect(board.locator(".battle-quote")).to_contain_text(lost["opponent"]["lines"]["victory"])
    assert lost["reward"]["friendshipPerMember"] == 1
    assert lost["reward"]["totalExp"] > 0 and lost["reward"]["coinsLost"] == 24, lost["reward"]
    expect(board.locator(".loss-amount")).to_contain_text("−24P")
    expect(board.locator('.battle-rewards [data-total="0"]')).to_have_count(0)
    capture("battle-lost")
    click_action("dismiss")
    expect(board.locator(".opponent-row").last).to_contain_text("재도전")
    page.get_by_role("navigation").get_by_role("button", name="탐험").click()
    expect(tab).to_have_accessible_name("배틀, 오늘 남은 도전 1명")
    page.goto(base+"?scene=battle&images=data")
    tab.click()
    portrait=board.locator(".opponent-row .trainer-portrait img").first
    expect(portrait).to_have_attribute("src",re.compile("^data:image/png;base64,"))
    expect(portrait).to_have_js_property("naturalWidth",TRAINER_WIDTH)
    print("PASS: Trainer tab, data-only image frames, team and moves, timed auto turns, rewards and rematch at 360px in both themes.")


def check_season(page, base):
    page.set_viewport_size({"width": 360, "height": 700})
    page.emulate_media(reduced_motion="reduce")
    page.goto(base + "?scene=season&date=2026-12-24")
    expect(page.locator(".festival-label")).to_have_text("크리스마스 · 2일 남음")
    expect(page.locator(".festival-featured")).to_have_text("주인공 딜리버드·노라키")
    expect(page.locator(".christmas-tree")).to_be_visible()
    expect_battle_art(page, 1, "이상해씨", reduced=True)
    expect(page.locator("#home-reaction p")).to_have_text(game_snapshot(page)["state"]["buddyView"]["reaction"]["text"])
    check_width(page)
    screenshot(page, "christmas-panel")
    expect(page.locator("#home #research")).to_be_visible()
    expect(page.locator("#research")).to_contain_text("크리스마스 눈꽃 조사")
    page.locator("#shop-entry").click()
    gift = page.locator(".shop-item.snowGift")
    expect(gift).to_contain_text("몬스터볼 2개 · 슈퍼볼 1개")
    gift.get_by_role("button").click()
    expect(page.locator("#shop-wallet .wallet-balance")).to_contain_text("400P")
    assert game_snapshot(page)["state"]["items"]["greatBall"] == 4
    page.goto(base + "?scene=season-wild&date=2026-12-26")
    expect(page.locator(".festival-label")).to_have_text("크리스마스 · 오늘까지")
    expect(page.locator(".catch-button")).to_be_enabled()
    page.goto(base + "?scene=season&date=2026-12-27")
    expect(page.locator(".buddy-hero")).to_have_attribute("data-season", "winter")
    expect(page.locator(".christmas-tree,.festival-label,.festival-featured")).to_have_count(0)
    page.goto(base + "?scene=season&date=2026-08-19")
    expect(page.locator(".festival-label")).to_have_text("칠월칠석 · 3일 남음")
    expect(page.locator(".festival-featured")).to_have_text("주인공 지라치")
    expect(page.locator(".milky-way")).to_be_visible()
    expect_battle_art(page, 1, "이상해씨", reduced=True)
    page.emulate_media(reduced_motion="no-preference")
    expect_battle_art(page, 1, "이상해씨")
    check_width(page)
    expect(page.locator("#home #research")).to_be_visible()
    expect(page.locator("#research")).to_contain_text("칠석 별빛 조사")
    page.goto(base + "?scene=season-wild&date=2026-08-16")
    expect(page.locator(".festival-label")).to_have_text("칠월칠석 · 6일 남음")
    expect(page.locator(".field-caption h2")).to_have_text("지라치")
    expect(page.locator(".milky-way")).to_be_visible()
    expect(page.locator(".catch-button")).to_be_enabled()
    assert game_snapshot(page)["state"]["encounter"]["captureRate"] == 45
    check_width(page)
    screenshot(page, "chilseok-panel")
    print("PASS: Christmas and Chilseok fields, featured Pokémon, countdown, research and Christmas gift purchase.")


def expect_member_meters(container, member):
    expect(container.get_by_text(f"레벨 {member['level']}", exact=True)).to_be_visible()
    for label, value, maximum in (("경험치", member["exp"], member["nextLevelExp"]),
                                  ("친밀도", member["friendship"], 255)):
        meter = container.get_by_role("meter", name=label, exact=True)
        at_cap = maximum is None
        readout = "최고 레벨" if at_cap else f"{value:,} / {maximum:,}"
        expect(meter).to_be_visible()
        expect(meter).to_have_js_property("value", 1 if at_cap else value)
        expect(meter).to_have_js_property("max", 1 if at_cap else maximum)
        expect(meter).to_have_attribute("aria-valuetext", readout if at_cap else f"{maximum:,} 중 {value:,}")
        expect(meter.locator("..").get_by_text(readout, exact=True)).to_be_visible()


def check_trade_origin(page, base):
    names = {
        "short": "이슬", "korean": "봄날의포켓몬트레이너" * 2, "english": "Maple" * 8,
        "unbroken": "W" * 80, "emoji": "은하👩‍💻🌙" * 12, "special": """<b>봄</b> & "달" '별'""",
    }
    dialog = page.get_by_role("dialog")
    row, trainer = dialog.locator("#member-origin"), dialog.locator("#origin-trainer")
    layouts = {}
    for case, name in names.items():
        page.goto(base + "?" + urlencode({"scene":"trade-origin", "trainer":name}))
        page.get_by_role("navigation").get_by_role("button", name="파티").click()
        for location, cards in (("box", ".box-grid"), ("party", "#party-roster")):
            page.locator(cards + " .member").filter(has_text="후딘").click()
            expect(dialog).to_have_accessible_name("후딘")
            if location == "party" and SHOTS:
                expect(page.locator("#event-toast")).to_be_empty(timeout=10000)
            expect(trainer).to_have_text(name)
            expect(trainer).to_have_attribute("title", name)
            assert trainer.evaluate("el => el.childElementCount === 0")
            expect(row.locator("dt")).to_have_text(["어버이", "교환"])
            expect(row.locator("time")).to_have_text("2026.12.02")
            for width in (320, 390, 760):
                page.set_viewport_size({"width":width, "height":850})
                for theme in ("light", "dark"):
                    page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
                    check_width(page)
                    assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
                    assert row.evaluate("el => el.scrollWidth <= el.clientWidth")
                    layout = row.evaluate("""el => {
                      const cells = Array.from(el.children, cell => cell.getBoundingClientRect());
                      const row = el.getBoundingClientRect();
                      return {oneLine: cells.every(c => c.top === cells[0].top && c.bottom <= row.bottom),
                              dateFits: cells[1].right <= cells[2].left && cells[3].right <= row.right + 1,
                              positions: cells.map(c => Math.round(c.left - row.left)), height: row.height};
                    }""")
                    assert layout["oneLine"] and layout["dateFits"], (case, width, layout)
                    key = (width, theme, location)
                    assert layout == layouts.setdefault(key, layout), (case, key, layout)
                    clipped = trainer.evaluate("""el => {
                      const style = getComputedStyle(el);
                      return style.textOverflow === 'ellipsis' && style.overflowX === 'hidden' &&
                             style.whiteSpace === 'nowrap' && el.scrollWidth > el.clientWidth;
                    }""")
                    if case == "short" or case == "unbroken" or width == 320 and case in ("korean", "english", "emoji"):
                        assert clipped == (case != "short"), (case, width)
                    screenshot(page, f"trade-origin-{location}-{case}-{theme}-{width}")
            if location == "box":
                dialog.get_by_role("button", name="파티에 넣기").click()
                if dialog.is_visible():
                    page.keyboard.press("Escape")
            else:
                page.keyboard.press("Escape")
        page.locator("#party-roster .member").filter(has_text="이상해씨").click()
        expect(row).to_be_hidden()
    print("PASS: Traded Alakazam in box and party, literal trainer names, full-name tooltips and fixed date at 320/390/760px in both themes.")


def check_growth_meters(page, base):
    page.set_viewport_size({"width": 320, "height": 760})
    page.goto(base + "?scene=growth")
    hero, dialog = page.locator(".buddy-hero"), page.get_by_role("dialog")
    state = game_snapshot(page)["state"]
    uid = state["buddy"]
    start = state["box"][uid]
    hearts = hero.get_by_role("meter", name="친밀도")
    expect(hearts).to_have_attribute("aria-valuenow", str(start["friendship"]))
    expect(hero.get_by_role("meter", name="경험치")).to_have_count(0)
    art = hero.locator("#buddy-art img.buddy-battle")
    expect(art).to_be_visible()
    art.evaluate("img => {window.growthArt = img; window.growthSlot = img.parentElement}")
    for dark in (False, True):
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
        check_width(page)
        assert hero.evaluate("""el => {
          const rect = sel => el.querySelector(sel).getBoundingClientRect();
          const bubble = rect('#home-reaction'), art = rect('#buddy-art'), footer = rect('.field-caption');
          return bubble.bottom <= art.top + 1 && art.bottom <= footer.top + 1;
        }""")
        screenshot(page, "growth-hero-" + ("dark" if dark else "light") + "-320")
    updated = page.evaluate("() => window.orca.plugin.request('fixture.done')")["state"]["box"][uid]
    assert updated["friendship"] == 255 and updated["exp"] == state["box"][uid]["exp"] + 5
    expect(hearts).to_have_attribute("aria-valuenow", str(updated["friendship"]))
    page.locator(f'#home button[data-uid="{uid}"]').click()
    expect_member_meters(dialog, updated)
    for index, gain in enumerate((1, 1, 2)):
        with page.expect_response(lambda r: r.request.method == "POST" and
                                  r.request.post_data_json["name"] == "game.action") as change:
            dialog.get_by_role("button", name="사탕 1개 사용").click()
        member = change.value.json()["state"]["box"][uid]
        assert member["level"] == start["level"] + gain
        expect_member_meters(dialog, member)
        if index == 0:
            check_candy_themes(page, "growth-detail-level-up")
    assert member["exp"] == 0 and member["nextLevelExp"] is None
    expect(dialog.get_by_role("button", name="최고 레벨")).to_be_disabled()
    check_candy_themes(page, "growth-detail-cap")
    page.keyboard.press("Escape")
    page.get_by_role("navigation").get_by_role("button", name="탐험").click()
    expect(hero.locator("#buddy-level")).to_have_text(f"Lv. {member['level']}")
    assert art.evaluate("img => img === window.growthArt && img.parentElement === window.growthSlot")
    screenshot(page, "growth-hero-cap-320")
    page.emulate_media(reduced_motion="reduce")
    expect(hearts).to_have_attribute("aria-valuenow", str(member["friendship"]))
    assert not hearts.evaluate("el => el.getAnimations({subtree:true}).length")
    page.emulate_media(reduced_motion="no-preference")


def check_projectile(page, ball):
    stage = page.locator(f'.ring-stage[data-capture-ball="{ball}"][data-capture-phase="throw"]')
    shell = stage.locator(f".capture-projectile .pokeball.{ball}")
    expect(shell).to_be_visible()
    shell.evaluate("el => el.scrollIntoView({block:'center'})")
    # Seek two frames of the shipped CSS animation. The panel's phase timer
    # is paused separately so slow screenshot capture cannot miss the flight.
    def frame(fraction):
        return shell.evaluate("""(el, fraction) => {
          for (let node = el; node; node = node.parentElement) {
            for (const anim of node.getAnimations()) {
              anim.pause();
              const timing = anim.effect.getTiming();
              anim.currentTime = timing.delay + timing.duration * fraction;
            }
            if (node.classList.contains('ring-stage')) break;
          }
          const box = el.getBoundingClientRect();
          return [box.x + box.width / 2, box.y + box.height / 2];
        }""", fraction)

    x1, y1 = frame(.25)
    x2, y2 = frame(.65)
    assert abs(x2 - x1) + abs(y2 - y1) > 8, (ball, x1, y1, x2, y2)
    image = Image.open(BytesIO(page.screenshot(clip=shell.bounding_box()))).convert("RGB")
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=SHOTS / f"flight-{ball}.png", clip=stage.bounding_box())
    # A rotated shell's rectangular crop includes the target Pokémon. Sample
    # inside the circle, clear of both the target and the shared dark rim.
    radius = min(image.size) * (.34 if ball == "masterBall" else .29)
    pixels = [image.getpixel((x, y)) for y in range(image.height) for x in range(image.width)
              if (x + .5 - image.width / 2)**2 + (y + .5 - image.height / 2)**2 <= radius**2]
    palette = {
        "ball": [(239,52,68)], "greatBall": [(36,92,192), (244,61,67)],
        "ultraBall": [(41,45,50), (255,211,68)], "quickBall": [(21,113,183), (255,226,81)],
        "masterBall": [(104,59,174), (255,129,186)],
    }
    for color in palette[ball]:
        painted = sum(max(abs(a-b) for a, b in zip(rgb, color)) <= 2 for rgb in pixels)
        assert painted >= max(4, .02 * len(pixels)), (ball, color, painted, image.size)
    if ball == "masterBall":
        assert shell.evaluate("el => getComputedStyle(el,'::before').content") == '"M"'
    stage.evaluate("el => el.getAnimations({subtree:true}).filter(a => a.playState==='paused').forEach(a => a.play())")


def check_capture_finish(page, kind):
    stage = page.locator(f'.ring-stage[data-capture-phase="{kind}"]')
    expect(stage).to_be_visible()
    art = stage.locator(".art")
    shells = stage.locator(".capture-projectile .pokeball")
    if kind == "caught":
        expect(shells).to_have_count(1)
        glint = shells.locator("..").evaluate("el => getComputedStyle(el,'::after').clipPath")
        assert glint.startswith("polygon("), glint
    else:
        expect(shells).to_have_count(2)
        clips = shells.evaluate_all("els => els.map(el => getComputedStyle(el).clipPath)")
        assert clips[0] != clips[1] and all(clip.startswith("inset(") for clip in clips), clips
    # Seek the real end of each effect, including the delayed departure on flee.
    stage.evaluate("""el => {
      for (const anim of el.getAnimations({subtree:true})) {
        anim.pause();
        anim.currentTime = anim.effect.getComputedTiming().endTime;
      }
    }""")
    expect(art).to_have_css("opacity", "1" if kind == "missed" else "0")
    if SHOTS:
        page.screenshot(path=SHOTS / f"outcome-{kind}.png", clip=stage.bounding_box())


def check_throw(page, ball, expected_kind, *, double_input=False, check_flight=False, reduced=False, headline=None):
    snapshot = game_snapshot(page)
    initial = snapshot["state"]
    outcomes = page.locator("#event-toast")
    previous = outcomes.all_inner_texts()
    option = page.locator(f'.ball-option[data-ball="{ball}"]')
    expect(option).to_have_attribute("aria-pressed", "true")
    ball_name = BALL_NAMES[ball]
    # Hold the committed result at the bridge while Chrome delivers both inputs.
    page.evaluate("""() => {
      const bridge = window.orca.plugin;
      const request = bridge.request;
      window.throwCalls = [];
      window.capturePhases = [];
      const stageObserver = new MutationObserver(() => {
        const stage = document.querySelector('.ring-stage[data-capture-phase]');
        const phase = stage?.dataset.capturePhase;
        if (phase && window.capturePhases.at(-1) !== phase) window.capturePhases.push(phase);
      });
      stageObserver.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['data-capture-phase']});
      let resume;
      const gate = new Promise(resolve => { resume = resolve; });
      bridge.request = async (name, input) => {
        if (name === 'game.action' && input.type === 'throw') {
          window.throwCalls.push(input);
          const snapshot = await request(name, input);
          await gate;
          return snapshot;
        }
        return request(name, input);
      };
      window.releaseThrow = () => { resume(); };
      window.restoreThrowBridge = () => { stageObserver.disconnect(); bridge.request = request; };
    }""")
    button = page.get_by_role("button", name="볼 던지기", exact=True)
    expect(button.locator(f".pokeball.{ball}")).to_be_visible()
    expect(button).to_have_text("던지기")
    expect(page.locator("#throw-ball-label")).to_have_text(ball_name)
    button.scroll_into_view_if_needed()
    bounds = button.bounding_box()
    button.focus()
    if check_flight:
        page.clock.pause_at(page.evaluate("new Date(Date.now() + 300).toISOString()"))
    with page.expect_response(lambda res: res.request.method == "POST" and
                              res.request.post_data_json["name"] == "game.action") as delivered:
        page.keyboard.press("Enter")
    if double_input:
        page.mouse.click(bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)
    if check_flight:
        check_projectile(page, ball)
        page.clock.run_for(1000)
    if not reduced:
        expect(page.locator(".ring-stage")).to_have_attribute("data-capture-phase", "wiggle")
        expect(page.locator(".ring-stage .art")).to_have_css("opacity", "0")
    assert outcomes.all_inner_texts() in ([""], previous)
    assert page.evaluate("window.throwCalls.length") == 1
    assert not {"caught", "missed", "fled"}.intersection(page.evaluate("window.capturePhases"))
    reply = delivered.value.json()["state"]
    result = reply["lastResult"]
    assert result["kind"] == (headline or expected_kind), result
    assert result["ball"] == ball
    assert result["chance"] == snapshot["captureByTiming"][ball][round((result["timing"] - 1) * 100)]
    if ball == "masterBall":
        assert result["chance"] == 1 and expected_kind == "caught"
        assert snapshot["captureByTiming"][ball] == [1] * 51
    else:
        base = {"ball":.14, "greatBall":.21, "ultraBall":.28,
                "quickBall":.14 if initial["encounter"]["hasThrown"] else .42}[ball]
        assert abs(result["chance"] - min(.95, base * result["timing"])) < 1e-9
    page.evaluate("window.releaseThrow()")
    if check_flight:
        check_capture_finish(page, expected_kind)
        page.clock.resume()
    expected_title = {"caught":"포획 성공!", "missed":"볼에서 빠져나왔어요", "fled":"야생 포켓몬이 떠났어요"}[expected_kind]
    if expected_kind == "caught" and initial["encounter"]["shiny"]:
        expected_title = "✦ 이로치 포획!"
    expect(outcomes.locator("strong")).to_have_text(expected_title)
    expect(outcomes).to_contain_text(ball_name)
    expect(outcomes).to_contain_text("적용 확률")
    phases = page.evaluate("window.capturePhases")
    if reduced:
        assert not {"throw", "absorb", "wiggle"}.intersection(phases), phases
    else:
        assert phases == ["throw", "absorb", "wiggle", expected_kind], phases
    stock = {**initial["items"], ball: initial["items"][ball] - 1}
    assert reply["items"] == stock
    assert len(reply["box"]) == len(initial["box"]) + int(expected_kind == "caught")
    expected_encounter = {**initial["encounter"], "hasThrown": True, "throws": initial["encounter"]["throws"]+1} if expected_kind == "missed" else None
    assert reply["encounter"] == expected_encounter
    assert page.evaluate("window.throwCalls") == [{
        "type": "throw", "ball": ball, "encounterId": initial["encounter"]["id"], "timing": result["timing"], "expectedThrows": initial["encounter"]["throws"],
    }]
    assert game_snapshot(page)["state"]["items"] == stock
    page.evaluate("window.restoreThrowBridge()")
    return reply


def check_capture_scenes(page, base):
    def visit(scene):
        page.goto(base + "?scene=" + scene)
        expect(page.locator(".hero-title")).to_have_text("메테노")

    def option(ball):
        return page.locator(f'.ball-option[data-ball="{ball}"]')

    visit("miss")
    # Observe an entire timing cycle in the browser, including the two-decimal engine rolls.
    page.clock.pause_at(page.evaluate("new Date(Date.now() + 300).toISOString()"))
    page.evaluate("""() => {
      const timing=document.getElementById('live-timing'), chance=document.getElementById('live-chance');
      const rates={};
      const observer=new MutationObserver(()=>{ rates[timing.textContent]=chance.textContent; });
      observer.observe(timing,{childList:true});
      window.readCycle=()=>{ observer.disconnect(); return rates; };
    }""")
    page.clock.run_for(2500)
    cycle=page.evaluate("window.readCycle()")
    page.clock.resume()
    assert cycle["1.00배"]=="14%" and cycle["1.02배"]=="14.3%" and cycle["1.19배"]=="16.7%"
    assert all(re.fullmatch(r"\d+(?:\.\d)?%",rate) for rate in cycle.values())
    for ball, chance in (("ball", 14), ("greatBall", 21), ("ultraBall", 28), ("quickBall", 42)):
        expect(option(ball)).to_have_accessible_name(re.compile(f"기본 {chance}%"))
        fill = option(ball).locator(".chance-track i").evaluate("el => parseFloat(el.style.width)")
        assert abs(fill - chance) < .01
    expect(option("quickBall")).to_have_accessible_name(re.compile("첫 투구 기본 42%"))
    option("greatBall").click()
    check_throw(page, "greatBall", "missed", double_input=True, check_flight=True)
    expect(option("greatBall")).to_be_disabled()
    expect(option("greatBall")).to_have_accessible_name(re.compile("0개"))
    expect(option("ball")).to_have_attribute("aria-pressed", "true")
    expect(option("quickBall")).to_have_accessible_name(re.compile("재시도 기본 14%"))
    option("quickBall").click()
    check_throw(page, "quickBall", "caught", check_flight=True)

    visit("quick-retry")
    option("quickBall").click()
    check_throw(page, "quickBall", "missed")
    expect(option("quickBall")).to_have_accessible_name(re.compile("재시도 기본 14%"))
    check_throw(page, "quickBall", "caught")

    visit("last-monster")
    check_throw(page, "ball", "missed")
    expect(option("ball")).to_be_disabled()
    # Throw again without selecting a ball: both original types are exhausted.
    check_throw(page, "ultraBall", "caught", check_flight=True)
    visit("flee")
    check_throw(page, "ball", "fled", check_flight=True)
    expect(page.locator(".ring-stage")).to_have_count(0)

    for scene, outcome in (("friendship-miss","missed"),("friendship-flee","fled")):
        visit(scene)
        reply=check_throw(page, "ball", outcome, headline="friendship")
        assert reply["buddyView"]["tier"]["name"]=="단짝"
        expect(page.locator("#event-toast strong")).to_have_text("볼에서 빠져나왔어요" if outcome=="missed" else "야생 포켓몬이 떠났어요")

    page.goto(base + "?scene=weekly-shiny-catch")
    expect(page.locator(".hero-title")).to_have_text("✦ 메테노")
    before=game_snapshot(page)["state"]
    assert before["weeklyReport"]["current"]["week"]=="2026-W47" and before["encounter"]["shiny"]
    reply=check_throw(page, "ball", "caught", headline="weekly")
    assert reply["weeklyReport"]["current"]["week"]=="2026-W48"
    assert reply["weeklyReport"]["current"]["totals"]["shinies"]==1
    assert reply["lastResult"]["shiny"] and reply["shinyDex"]["caught"]==before["shinyDex"]["caught"]+1
    toast=page.locator("#event-toast")
    expect(toast.locator("strong")).to_have_text("✦ 이로치 포획!")
    expect(toast.get_by_role("button",name="리포트 보기")).to_be_visible()
    expect(toast).to_have_attribute("data-kind","weekly")
    toast.get_by_role("button",name="리포트 보기").press("Enter")
    expect(page.locator("#report-last-card")).to_contain_text("2026-W47")

    page.emulate_media(reduced_motion="reduce")
    visit("last-only")
    expect(option("ball")).to_be_disabled()
    check_throw(page, "greatBall", "missed", reduced=True)
    expect(page.locator(".ball-option:disabled")).to_have_count(5)
    expect(page.get_by_role("button", name="볼 던지기", exact=True)).to_be_disabled()
    page.emulate_media(reduced_motion="no-preference")

    visit("shop-wild")
    throw = page.get_by_role("button", name="볼 던지기", exact=True)
    expect(throw).to_be_disabled()
    shop_link = page.locator(".catch-card").get_by_role("button", name="상점", exact=False)
    shop_link.click()
    shop = page.get_by_role("region", name="상점", exact=True)
    before = game_snapshot(page)
    master_price = before["shop"]["prices"]["masterBall"]
    buy_master = shop.get_by_role("article", name="마스터볼").get_by_role("button")
    expect(buy_master).to_have_accessible_name(f"마스터볼 {master_price:,}P · 1개 구매")
    buy_master.press("Enter")
    expect(buy_master).to_be_disabled()
    expect(shop.get_by_role("article", name="마스터볼")).to_contain_text("보유 1개")
    page.locator("#wild-link").click()
    expect(option("masterBall")).to_be_enabled()
    expect(page.locator('.ball-option[aria-pressed="true"]')).to_have_count(0)
    expect(throw).to_be_disabled()
    expect(page.locator("#throw-ball-label")).to_have_text("마스터볼을 선택하세요")
    shop_link.click()
    shop.get_by_role("article", name="몬스터볼").get_by_role("button").click()
    expect(shop.locator(".wallet-balance strong")).to_have_text("0P")
    page.locator("#wild-link").click()
    expect(option("masterBall")).to_have_attribute("aria-pressed", "false")
    check_throw(page, "ball", "missed")
    expect(throw).to_be_disabled()
    expect(option("masterBall")).to_have_accessible_name(re.compile("기본 100%"))
    expect(option("masterBall")).to_have_attribute("aria-pressed", "false")
    option("masterBall").press("Space")
    expect(throw).to_be_enabled()
    expect(page.locator("#live-chance")).to_have_text("100%")
    expect(page.locator("#live-timing")).to_have_text("1.00배 · 확정")
    check_throw(page, "masterBall", "caught", double_input=True, check_flight=True)
    expect(page.locator("#event-toast")).to_contain_text("마스터볼")
    expect(page.locator("#event-toast")).to_contain_text("적용 확률 100%")
    assert game_snapshot(page)["shop"]["purchaseSeq"] == before["shop"]["purchaseSeq"] + 2


def check_evolution_scene(page, old_id, new_id, names, *, reduced=False):
    scene = page.locator(".evolution-scene")
    expect(scene).to_be_visible()
    # The live scene dismisses after 2.2 seconds. Hold that timer while recording its frames.
    page.clock.pause_at(page.evaluate("new Date(Date.now() + 100).toISOString()"))
    expect(scene).to_contain_text(names)
    sprites = scene.locator(".evolution-sprites")
    before, after = sprites.locator(".evolution-before"), sprites.locator(".evolution-after")
    for art, species_id in ((before, old_id), (after, new_id)):
        expect(art).to_have_attribute("data-sprite", str(species_id))
        assert art.evaluate("img => img.complete && img.naturalWidth > 0")
        assert b64decode(art.get_attribute("src").split(",")[1]) == (ROOT / f"sprites/dex/{species_id}.png").read_bytes()
    if reduced:
        expect(before).to_be_hidden()
        expect(after).to_be_visible()
        expect(after).to_have_css("opacity", "1")
        assert sprites.evaluate("el => el.getAnimations({subtree:true}).length") == 0
        screenshot(page, f"evolution-{old_id}-{new_id}-reduced")
        page.clock.resume()
        return

    frames = []
    for label, progress in (("before", .1), ("after", .95)):
        sprites.evaluate("""(el, progress) => {
          for (const anim of el.getAnimations({subtree:true})) {
            anim.pause();
            anim.currentTime = progress * anim.effect.getTiming().duration;
          }
        }""", progress)
        expect(before).to_have_css("opacity", "1" if label == "before" else "0")
        expect(after).to_have_css("opacity", "0" if label == "before" else "1")
        frames.append(Image.open(BytesIO(sprites.screenshot())).convert("RGB"))
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            scene.screenshot(path=SHOTS / f"evolution-{old_id}-{new_id}-{label}.png")
    diff = ImageChops.difference(*frames)
    assert sum(n for n, rgb in diff.getcolors(diff.width * diff.height) if max(rgb) > 25) > 40
    page.clock.resume()


def check_evolution_replays(page):
    scene = page.locator(".evolution-scene")
    event = game_snapshot(page)["evolution"]["id"]
    expect(scene).to_have_count(0, timeout=5000)
    # Force the panel to consume the same published snapshot after its scene expired.
    with page.expect_response(lambda res: res.request.method == "POST" and res.request.post_data_json["name"] == "game.get") as reread:
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    assert reread.value.json()["evolution"]["id"] == event
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    assert page.evaluate("window.evolutionAppearances") == [event]
    page.reload()
    expect(page.locator(".hero-title")).to_have_text("야도란")
    assert game_snapshot(page)["evolution"]["id"] == event
    expect_battle_art(page, 80, "야도란", reduced=True)
    for number, title in ((1, "이상해씨"), (80, "야도란")):
        restored = page.evaluate("() => window.orca.plugin.request('fixture.restore')")
        assert restored["evolution"] is None
        expect(page.locator(".hero-title")).to_have_text(title)
        expect_battle_art(page, number, title, reduced=True)
    expect(scene).to_have_count(0)
    assert page.evaluate("window.evolutionAppearances") == []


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

    initial = game_snapshot(page)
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
    expect(card).to_contain_text("보유 0개 · +571 EXP")
    expect(spend).to_have_accessible_name("사탕 없음")
    expect(spend).to_be_disabled()
    assert "피츄" not in dialog.inner_html()
    page.keyboard.press("Escape")

    tabs.get_by_role("button", name="탐험").click()
    for count in (1, 2):
        page.evaluate("() => window.orca.plugin.request('fixture.tool')")
        expect(page.locator(".hero-title")).to_have_text("피카츄")
        page.get_by_role("button", name="볼 던지기").click()
        result = page.locator("#event-toast")
        expect(result).to_contain_text("포획 성공")
        expect(result).to_contain_text("사탕")
        expect(result).to_contain_text("적용 확률")
        assert "피츄" not in result.inner_text()
        after = game_snapshot(page)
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
    expect(card).to_contain_text("보유 2개 · +571 EXP")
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
    expect(dialog).to_have_accessible_name("피카츄")
    expect(card).to_contain_text("보유 1개 · +631 EXP")
    expect(dialog.get_by_role("button", name="라이츄 진화 보기", exact=True)).to_be_visible()
    expect(dialog.get_by_role("button", name="알로라 라이츄 진화 보기", exact=True)).to_be_visible()
    assert "피츄" not in dialog.inner_text()
    expect(dialog.get_by_role("meter", name="경험치")).to_have_attribute("value", "570")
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
    expect(dialog.locator("#event-toast")).to_contain_text("사탕 수량")
    assert page.evaluate("window.candyRequests") == [sent, sent]
    replay = game_snapshot(page)
    assert replay["state"]["lastResult"]["kind"] == "candy"
    assert replay["state"]["box"][uid]["exp"] == 570 and replay["candyByMember"][uid]["count"] == 1
    expect(card).to_contain_text("보유 1개")
    dialog.get_by_role("button", name="알로라 라이츄 진화 보기", exact=True).click()
    dialog.get_by_role("button", name="진화하기", exact=True).click()
    expect(boxed).to_contain_text("알로라 라이츄")
    boxed.click()
    expect(dialog).to_have_accessible_name("라이츄 (알로라의 모습)")
    page.keyboard.press("Escape")
    caught = next(key for key in after["state"]["party"] if key not in initial["state"]["box"])
    page.locator(f'#party [data-uid="{caught}"]').click()
    expect(card).to_contain_text("보유 1개 · +631 EXP")
    spend.click()
    expect(card).to_contain_text("보유 0개")
    expect(spend).to_be_disabled()
    expect(dialog.get_by_role("meter", name="경험치")).to_have_attribute("value", "631")
    check_candy_themes(page, "candy-empty")
    page.keyboard.press("Escape")
    boxed.click()
    expect(card).to_contain_text("보유 0개")
    expect(spend).to_be_disabled()
    page.keyboard.press("Escape")


def expect_idle_art(page, number, name):
    stage = page.get_by_role("img", name=name + "의 대기 모습", exact=True)
    sheet = stage.locator(".buddy-idle")
    expect(sheet).to_be_visible()
    expect(sheet).to_have_attribute("src", re.compile(r"^data:image/webp;base64,"))
    assert sheet.evaluate("img => getComputedStyle(img).imageRendering") == "pixelated"
    expected = (ROOT / f"pets/panel-idle/{number}.webp").read_bytes()
    assert b64decode(sheet.get_attribute("src").split(",")[1]) == expected
    return stage, sheet


def expect_battle_art(page, number, name, *, reduced=False):
    stage = page.locator("#home .hero #buddy-art[role=img]")
    expect(stage).to_have_accessible_name(name + "의 전투 모습")
    art = stage.locator("canvas.buddy-battle" if reduced else "img.buddy-battle")
    expect(art).to_be_visible()
    expect(art).to_have_css("opacity", "1")
    path = ROOT / f"sprites/battle/{number}.webp"
    if reduced:
        # Independently decode the first WebP frame. Converting the captured
        # canvas back through PNG can round premultiplied channels by one.
        png = art.evaluate("canvas => canvas.toDataURL()").split(",")[1]
        pixels = Image.open(BytesIO(b64decode(png))).convert("RGBa")
        with Image.open(path) as source:
            expected = source.convert("RGBA").resize(pixels.size).convert("RGBa")
        extrema = ImageChops.difference(expected, pixels).getextrema()
        assert max(high for low, high in extrema) <= 1, (number, pixels.size, extrema)
    else:
        expect(art).to_have_attribute("src", re.compile(r"^data:image/webp;base64,"))
        assert b64decode(art.get_attribute("src").split(",")[1]) == path.read_bytes(), number
        expect(art).not_to_have_js_property("naturalWidth", 0)
    return stage, art


def painted_difference(first, second):
    return ImageChops.difference(first, second).convert("L").point(lambda value: 255 if value > 12 else 0)


def painted_motion(stage, *, record_card=False):
    # Take real compositor screenshots with the native image clock running.
    # Only the sprite slot contributes to the movement assertion.
    card = stage.locator("..") if record_card else stage
    card_bounds, bounds = card.bounding_box(), stage.bounding_box()
    scroll_x, scroll_y = card.page.evaluate("[scrollX, scrollY]")
    clip = {**card_bounds, "x":card_bounds["x"] + scroll_x, "y":card_bounds["y"] + scroll_y}
    x, y = round(bounds["x"] - card_bounds["x"]), round(bounds["y"] - card_bounds["y"])
    crop = (x, y, x + round(bounds["width"]), y + round(bounds["height"]))
    frames, times = [], []
    first = None
    changed = 0
    start = time.monotonic()
    while time.monotonic() - start < 7:
        image = Image.open(BytesIO(card.page.screenshot(clip=clip, animations="allow"))).convert("RGB")
        pixels = image.crop(crop)
        if first is None:
            first = pixels
        else:
            changed = max(changed, painted_difference(first, pixels).histogram()[255])
        if record_card:
            frames.append(image)
            times.append(time.monotonic())
        if changed >= 32 and (not record_card or times[-1] - times[0] >= 2.5):
            break
        time.sleep(.025 if record_card else .065)
    assert changed >= 32, ("no visible battle movement", changed)
    if record_card and SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        durations = [round((b - a) * 1000) for a, b in zip(times, times[1:])]
        frames[0].save(SHOTS / "wartortle-real-card.gif", save_all=True, append_images=frames[1:],
                       loop=0, duration=[*durations, durations[-1]])
    return changed


def check_battle_hero(page, base):
    response = page.goto(base + "?scene=wartortle&images=data")
    assert "img-src data:;" in response.headers["content-security-policy"]
    expect_battle_art(page, 7, "꼬부기")
    outcome = page.evaluate("() => window.orca.plugin.request('fixture.done')")
    assert outcome["buddySpecies"]["id"] == 8
    stage, battle = expect_battle_art(page, 8, "어니부기")
    expect(page.locator(".evolution-scene")).to_have_count(0, timeout=5000)
    reads = []
    def count_battles(req):
        if req.method == "POST" and req.post_data_json["name"] == "buddy.battle":
            reads.append(req.post_data_json["input"]["speciesId"])
    page.on("request", count_battles)
    battle.evaluate("img => {window.firstBattle = img}")
    for width in (320, 432, 1024):
        page.set_viewport_size({"width":width, "height":800})
        check_width(page)
        stage.scroll_into_view_if_needed()
        box, info = stage.bounding_box(), page.locator("#home .field-caption").bounding_box()
        assert box["y"] + box["height"] <= info["y"] + 1
        animated = Image.open(BytesIO(stage.screenshot())).convert("RGB")
        blank = Image.open(BytesIO(stage.screenshot(style="#buddy-art > * {visibility:hidden!important}"))).convert("RGB")
        left, top, right, bottom = painted_difference(animated, blank).getbbox()
        size = right - left, bottom - top
        assert min(size) >= 76, (width, size, "previous PMD body was 42px")
        changed = painted_motion(stage, record_card=width == 432 and SHOTS is not None)
        print(f"Wartortle at {width}px: painted body {size[0]}×{size[1]}, {changed} changed sprite pixels.")
        screenshot(page, f"wartortle-{width}")
    # Actual host refresh and navigation reuse the already-decoded image.
    tick = page.evaluate("() => window.orca.plugin.request('fixture.done')")
    buddy = tick["state"]["buddy"]
    assert tick["state"]["box"][buddy]["exp"] > outcome["state"]["box"][buddy]["exp"]
    for tab in ("파티", "탐험"):
        page.get_by_role("navigation").get_by_role("button", name=tab).click()
    with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.get"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect_battle_art(page, 8, "어니부기")
    assert battle.evaluate("img => img === window.firstBattle")
    for width in (320, 432, 1024):
        page.set_viewport_size({"width":width, "height":800})
        page.emulate_media(reduced_motion="reduce")
        stage, canvas = expect_battle_art(page, 8, "어니부기", reduced=True)
        before, box = canvas.evaluate("node => node.toDataURL()"), canvas.bounding_box()
        time.sleep(.4)
        assert canvas.evaluate("node => node.toDataURL()") == before and canvas.bounding_box() == box
        assert canvas.evaluate("node => node.getAnimations().length") == 0
        check_width(page)
        page.emulate_media(reduced_motion="no-preference")
        expect_battle_art(page, 8, "어니부기")
        assert battle.evaluate("img => img === window.firstBattle")
        painted_motion(stage)
    assert reads == [], reads
    page.emulate_media(reduced_motion="reduce")
    page.reload()
    expect_battle_art(page, 8, "어니부기", reduced=True)
    assert reads == [8], reads
    page.remove_listener("request", count_battles)
    page.emulate_media(reduced_motion="no-preference")
    page.set_viewport_size({"width":320, "height":760})


def check_idle_frames(page):
    stage, sheet = expect_idle_art(page, 1, "이상해씨")
    bounds = stage.bounding_box()
    assert 56 <= bounds["width"] <= 68
    with Image.open(ROOT / "pets/1.codex-pet/spritesheet.webp") as atlas:
        strip = atlas.crop((0, 0, 1536, 208)).resize((768, 104), Image.Resampling.NEAREST).convert("RGBA")

    def check_frame(index):
        assert stage.bounding_box() == bounds
        expected = strip.crop((index*96, 0, (index+1)*96, 104))
        # Confirm the exact PMD pose used by the thumbnail and the native hold
        # offset actually reached on the narrow, clipped panel strip.
        with Image.open(ROOT / "pets/panel-idle/1.webp") as shipped:
            assert shipped.convert("RGBA").crop((index*96, 0, (index+1)*96, 104)).tobytes() == expected.tobytes()
        offset = sheet.evaluate("img => new DOMMatrix(getComputedStyle(img).transform).m41")
        assert abs(offset + index * bounds["width"]) < .1

    # Seek through every native hold, including the first frame of the next cycle.
    for index, moment in enumerate([1, 1681, 2341, 3001, 3841, 4681, 6601]):
        sheet.evaluate("""(img, ms) => {
          const anim=img.getAnimations()[0]; anim.pause(); anim.currentTime=ms;
        }""", moment)
        check_frame(index % 6)
    page.emulate_media(reduced_motion="reduce")
    assert sheet.evaluate("img => img.getAnimations().length") == 0
    for theme in ("light", "dark"):
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
        check_frame(0)
        check_width(page)
        screenshot(page, f"encounter-thumb-{theme}-320")
    page.evaluate("document.documentElement.classList.remove('dark')")
    page.emulate_media(reduced_motion="no-preference")


def check_companion_guides(page, base):
    page.goto(base + "?scene=companions&images=data")
    tabs = page.get_by_role("navigation")
    tabs.get_by_role("button", name="파티", exact=True).click()
    dialog = page.get_by_role("dialog")
    guide = dialog.locator("#companion-guide")
    summary = guide.locator("summary")
    catalog = json.loads((ROOT / "data/pokedex.json").read_text(encoding="utf-8"))

    path = guide.locator("#companion-manifest")
    for number in [*range(1, 10), 133, 597, 1025]:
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
        if number in (4, 133, 597, 1025):
            tabs.get_by_role("button", name="탐험").click()
            stage, _ = expect_battle_art(page, number, name)
            if number == 597:  # Ferroseed's Black/White 2D front loop.
                changed = painted_motion(stage)
                print(f"Ferroseed 2D loop: {changed} changed sprite pixels.")
                screenshot(page, "ferroseed-2d-320")
                page.emulate_media(reduced_motion="reduce")
                expect_battle_art(page, number, name, reduced=True)
                page.emulate_media(reduced_motion="no-preference")
            if number == 1025:
                page.reload()
                expect(page.locator(".hero-title")).to_have_text(name)
                expect_battle_art(page, number, name)
                screenshot(page, "companion-1025-reload-320")
            tabs.get_by_role("button", name="파티").click()


def check_buddy_updates(page, base):
    page.goto(base + "?scene=companions&images=data")
    expect_battle_art(page, 1, "이상해씨")
    # Resolve a previously authorized response after the player has switched again.
    page.evaluate("""() => {
      const request=window.orca.plugin.request;
      window.battleReads=[];
      window.orca.plugin.request=async (name,input) => {
        const result=await request(name,input);
        if (name==='buddy.battle') {
          window.battleReads.push(input.speciesId);
          if (input.speciesId===4) await new Promise(resolve => {
            window.releaseBattle=resolve;
            document.body.dataset.heldBattle='4';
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
    expect(page.locator("body")).to_have_attribute("data-held-battle", "4")
    expect(page.locator("#buddy-art .art")).to_have_attribute("data-sprite", "4")
    with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.get"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.evaluate("window.switchBuddy(1025)")
    expect_battle_art(page, 1025, "복숭악동")
    page.evaluate("() => {window.releaseBattle(); return new Promise(requestAnimationFrame)}")
    expect_battle_art(page, 1025, "복숭악동")
    page.emulate_media(reduced_motion="reduce")
    for tab in ("파티", "탐험"):
        page.get_by_role("navigation").get_by_role("button", name=tab).click()
    with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.get"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect_battle_art(page, 1025, "복숭악동", reduced=True)
    assert page.evaluate("window.battleReads") == [4, 1025]
    page.emulate_media(reduced_motion="no-preference")
    expect_battle_art(page, 1025, "복숭악동")

    check_art_fallbacks(page, page.url, "buddy.battle", "복숭악동의 전투 모습", 1025)
    check_art_fallbacks(page, base + "?scene=wild&images=data", "buddy.sprite", "이상해씨의 대기 모습", 1)


def check_art_fallbacks(page, scene, method, label, number):
    # An unavailable asset and a failed browser decode both use the current species' Pokédex image.
    for url in (None, "data:image/webp;base64,YmFk"):
        def simulate_failure(route):
            if route.request.post_data_json["name"] == method:
                route.fulfill(json={"url": url})
            else:
                route.continue_()

        page.route("**/fixture/*", simulate_failure)
        with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == method):
            page.goto(scene)
        stage = page.get_by_role("img", name=label, exact=True)
        art = stage.locator(".art")
        expect(art).to_have_attribute("data-sprite", str(number))
        expect(art).to_have_attribute("src", re.compile(r"^data:image/png;base64,"))
        assert b64decode(art.get_attribute("src").split(",")[1]) == (ROOT / f"sprites/dex/{number}.png").read_bytes()
        expect(stage.locator(".buddy-battle, .buddy-idle")).to_have_count(0)
        check_width(page)
        page.unroute("**/fixture/*", simulate_failure)


def check_silhouette(image, dark, grid=False):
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
    shade = (77 if grid else 212) if dark else 56
    assert sum(all(abs(v-shade) <= 2 for v in p) for p in subject) >= len(subject) * .98
    middle = rendered.width // 2
    background = next(rendered.getpixel((middle,y)) for y in range(rendered.height) if alpha.getpixel((middle,y)) == 0)
    contrast = abs(sum(background)/3-shade)
    if dark and grid:
        # The hovered tile has a lighter surface than a resting tile.
        hovered=image.evaluate("img => img.closest('.dex-item').matches(':hover')")
        assert (10 if hovered else 35) <= contrast <= 70, (background,shade,hovered)
    else:
        assert contrast > 120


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
        check_silhouette(art,dark,grid=True)
        row.click()
        expect(dialog).to_have_accessible_name("???")
        expect(dialog.get_by_text("등장 빈도",exact=True)).to_be_visible()
        expect(dialog.get_by_text("다음 도구 호출",exact=True)).to_be_hidden()
        screenshot(page, "discovery-rarity-"+("dark" if dark else "light"))
        dialog.locator('[data-detail="odds"] summary').click()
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
        expect(page.locator("#event-toast")).to_contain_text("다시 던질 수 있어요" if status=="발견" else "포획 성공!")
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


def check_tab_homes(page, base):
    page.set_viewport_size({"width":320, "height":760})
    page.emulate_media(reduced_motion="reduce")
    tabs=page.locator(".tabs")
    dialog=page.get_by_role("dialog")

    for theme in ("light","dark"):
        def visit(scene):
            page.goto(base+"?scene="+scene)
            page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")

        def shot(name):
            check_width(page)
            screenshot(page,"ia-"+name+"-"+theme+"-320")

        visit("idle-rain-day")
        expect(page.locator("main > #shop[hidden], main > #multiplayer[hidden]")).to_have_count(2)
        expect(page.locator("#trainer #shop, #trainer #research, #trainer #weather, #trainer #multiplayer")).to_have_count(0)
        expect(page.locator("#home #research .research-task")).to_have_count(3)
        page.locator("#research").scroll_into_view_if_needed()
        shot("research")
        page.locator("#explore-settings summary").press("Enter")
        expect(page.locator("#explore-settings #weather")).to_be_visible()
        shot("settings")
        page.locator("#shop-entry").press("Enter")
        expect(page.locator("#shop")).to_be_visible()
        expect(tabs.locator("[aria-current]")).to_have_text("탐험")
        tabs.locator('[data-nav="battle"]').click()
        entry=page.locator(".friends-entry")
        expect(entry).to_be_visible()
        expect(page.locator("#battle .mp-rooms")).to_have_count(0)
        shot("arena")
        entry.press("Enter")
        expect(page.locator("#mp-account")).to_be_visible()
        expect(tabs.locator("[aria-current]")).to_contain_text("배틀")
        page.locator("#sync-pill").press("Enter")
        expect(page.locator("#sync")).to_be_visible()
        expect(tabs.locator("[aria-current]")).to_have_text("트레이너")
        sections=page.locator(".trainer-links button")
        expect(sections).to_have_text(["주간 리포트","업적","저장 및 계정"])
        expect(page.get_by_role("region",name="저장 및 계정")).to_be_visible()
        expect(page.locator("#sync").get_by_role("heading",name="저장 및 계정")).to_have_count(0)
        assert sections.evaluate_all("buttons=>new Set(buttons.map(b=>b.offsetTop)).size===1")
        expect(page.locator("#trainer-metrics dt")).to_have_count(3)
        shot("trainer")

        visit("tier-1" if theme=="light" else "tier-4")
        chip=dialog.locator(".tier-badge")
        expect(chip).to_have_text("알아가는 중" if theme=="light" else "최고의 파트너")
        assert chip.evaluate("e=>e.getClientRects().length===1 && getComputedStyle(e).whiteSpace==='nowrap'")
        shot("friendship")
        visit("wild")
        caption=page.locator(".wild-caption .number")
        expect(caption).to_have_text("야생 포켓몬 · Lv. 1 · 유성의 모습")
        assert caption.evaluate("""e=>e.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(e).lineHeight)) &&
          e.getBoundingClientRect().bottom<=e.parentElement.querySelector('.tags').getBoundingClientRect().top""")
        shot("wild-caption")

        visit("candy")
        page.evaluate("() => orca.plugin.request('fixture.tool')")
        page.get_by_role("button",name="볼 던지기").click()
        expect(page.locator("#event-toast")).to_contain_text("사탕")
        tabs.locator('[data-nav="party"]').click()
        page.locator(".party-grid .member").first.click()
        toast=dialog.locator("#event-toast")
        expect(toast).to_contain_text("사탕")
        expect(toast.locator("p")).to_have_text(re.compile(r"몬스터볼$"),use_inner_text=True)
        expect(toast.locator("p")).to_have_attribute("title",re.compile(r"타이밍 [\d.]+배 · 적용 확률 [\d.]+%"))
        assert toast.evaluate("""el=>{
          const close=document.querySelector('#detail [data-action=close]').getBoundingClientRect();
          const hit=document.elementFromPoint(close.x+close.width/2,close.y+close.height/2);
          return close.bottom<=el.getBoundingClientRect().top && !!hit?.closest('[data-action=close]');
        }""")
        expect(dialog.locator("#event-toast:not(:empty), .notice:visible")).to_have_count(1)
        shot("dialog-catch")
        dialog.get_by_role("button",name="닫기").click()
        visit("party-grid")
        tabs.locator('[data-nav="party"]').click()
        page.locator(".party-grid .member").first.click()
        remove=dialog.get_by_role("button",name="보관함으로 보내기")
        buddy_hint="동행을 보관함으로 보내면 다음 파티원이 동행해요."
        expect(remove).to_have_accessible_description(buddy_hint)
        expect(dialog).not_to_contain_text(buddy_hint)
        remove.click()
        expect(page.locator("#event-toast")).to_have_text("파티를 편성했어요.")
        expect(page.locator("#party")).to_be_visible()
        shot("party-confirmation")
        expect(page.locator("#event-toast")).to_be_hidden(timeout=6000)
        shot("party-dismissed")

        visit("growth")
        tabs.locator('[data-nav="party"]').click()
        name=page.locator(".party-grid .member strong",has_text="라플레시아")
        expect(name).to_be_visible()
        assert name.evaluate("e=>e.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(e).lineHeight))")
        name.click()
        title=dialog.get_by_role("heading",name="라플레시아",exact=True)
        expect(title).to_be_visible()
        assert title.evaluate("e=>e.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(e).lineHeight)) && e.scrollWidth<=e.clientWidth")
        shot("long-name")
        dialog.get_by_role("button",name="닫기").click()

        visit("toast-research")
        link=page.locator('#event-toast [data-nav="research"]')
        expect(link).to_be_visible()
        tabs.locator('[data-nav="party"]').click()
        link.press("Enter")
        expect(page.locator("#home #research")).to_be_focused()
        expect(tabs.locator("[aria-current]")).to_have_text("탐험")


def check_shop(page, base):
    page.goto(base + "?scene=shop")
    nav = page.get_by_role("navigation")
    nav.get_by_role("button", name="도감").focus()
    page.keyboard.press("ArrowRight")
    expect(nav.get_by_role("button", name="트레이너")).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(nav.get_by_role("button", name="탐험")).to_be_focused()
    page.locator("#shop-entry").press("Enter")
    shop = page.get_by_role("region", name="상점", exact=True)
    expect(shop.get_by_role("article")).to_have_count(7)
    wallet = shop.locator(".wallet-balance strong")
    today = shop.get_by_role("progressbar", name="오늘 포켓머니 적립")
    expect(wallet).to_have_text("0P")
    expect(today).to_have_attribute("max", "1500")
    expect(shop.get_by_role("button", disabled=True)).to_have_count(7)
    rules = shop.locator("details")
    rules.locator("summary").press("Enter")
    for term in ("첫 100P", "1,000토큰당 1P", "2,500토큰당 1P", "1,500P", "현지 자정", "새로 관측한 토큰 증가분"):
        expect(rules).to_contain_text(term)
    for total, earned in ((210_000, 0), (360_000, 120)):
        page.evaluate("total => window.orca.plugin.request('fixture.tokens',{total})", total)
        expect(wallet).to_have_text(f"{earned}P")
        expect(today).to_have_attribute("value", str(earned))
    expect(rules).to_have_attribute("open", "")
    rules.locator("summary").click()
    initial = game_snapshot(page)
    prices = initial["shop"]["prices"]
    assert prices == {"ball":20, "greatBall":35, "ultraBall":50, "quickBall":60, "masterBall":50_000}
    for key, name in BALL_NAMES.items():
        card = shop.get_by_role("article", name=name)
        expect(card).to_contain_text(f'{prices[key]:,}P')
        expect(card).to_contain_text(f'보유 {initial["state"]["items"][key]}개')
    master = shop.get_by_role("article", name="마스터볼")
    expect(master).to_contain_text("포획률 100%")
    expect(master.get_by_role("button")).to_have_text("잔액 부족")
    expect(master.get_by_role("button")).to_be_disabled()
    expect(master.get_by_role("button")).to_have_css("opacity", "1")
    master_icon = master.locator(".pokeball")
    assert master_icon.evaluate("el => getComputedStyle(el,'::before').content") == '"M"'
    for width in (320, 760):
        page.set_viewport_size({"width":width, "height":760})
        for dark in (False, True):
            page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
            check_width(page)
            assert shop.get_by_role("article").evaluate_all("""cards => cards.every(card => {
              const [icon, info, order] = Array.from(card.children, el => el.getBoundingClientRect());
              return icon.right < info.left && info.right < order.left && order.right <= innerWidth;
            })""")
            if SHOTS:
                SHOTS.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=SHOTS / f"shop-{'dark' if dark else 'light'}-{width}.png", full_page=True)
    page.set_viewport_size({"width":320,"height":760})
    page.evaluate("document.documentElement.classList.remove('dark')")
    great = shop.get_by_role("article", name="슈퍼볼")
    buy = great.get_by_role("button")
    page.evaluate("""() => {
      const request = window.orca.plugin.request;
      window.buyRequests = [];
      window.orca.plugin.request = async (name,input) => {
        if (name === 'game.action' && input.type === 'buy') {
          window.buyRequests.push(input);
          if (window.buyRequests.length === 1) await new Promise(resolve => { window.releaseBuy = resolve; });
          if (window.replayBuy) input = window.buyRequests[0];
        }
        return request(name,input);
      };
    }""")
    buy.press("Enter")
    expect(shop.get_by_role("button", disabled=True)).to_have_count(7)
    shop.locator("article button").evaluate_all("buttons => buttons.forEach(b => b.click())")
    packet = {"type":"buy", "ball":"greatBall", "expectedPurchaseSeq":initial["shop"]["purchaseSeq"]}
    assert page.evaluate("window.buyRequests") == [packet]
    page.evaluate("window.releaseBuy()")
    expect(wallet).to_have_text("85P")
    expect(today).to_have_attribute("value","120")
    expect(buy).to_be_focused()
    expect(great).to_contain_text("보유 4개")
    expect(page.locator("#event-toast")).to_contain_text("슈퍼볼 1개")
    expect(page.locator("#event-toast")).to_contain_text("85P")
    page.evaluate("window.replayBuy = true")
    buy.press("Enter")
    expect(page.locator("#event-toast")).to_contain_text("다시")
    assert game_snapshot(page)["shop"]["purchaseSeq"] == packet["expectedPurchaseSeq"] + 1
    expect(wallet).to_have_text("85P")
    expect(great).to_contain_text("보유 4개")
    page.reload()
    expect(page.locator("#home .hero")).to_be_visible()
    page.locator("#home [data-nav=shop]:visible").click()
    expect(wallet).to_have_text("85P")
    expect(great).to_contain_text("보유 4개")


def check_shop_items(page, base):
    page.set_viewport_size({"width":320, "height":760})
    page.goto(base + "?scene=shop-items")
    expect(page.locator("#home .hero")).to_be_visible()
    page.locator("#shop-entry").press("Enter")
    group = page.locator("#shop-consumables")
    expect(group.get_by_role("article")).to_have_count(2)
    cap = group.get_by_role("article", name="은뚜껑")
    expect(cap).to_contain_text("오늘 남은 수량 1개")
    group.scroll_into_view_if_needed()
    check_candy_themes(page, "shop-items")
    for name, price in (("이상한사탕","500"), ("은뚜껑","10,000")):
        row = group.get_by_role("article", name=name)
        expect(row).to_contain_text(price+"P")
        row.get_by_role("button").press("Enter")
        expect(row).to_contain_text("보유 2개")
    expect(page.locator("#shop-wallet .wallet-balance strong")).to_have_text("10,500P")
    status = cap.get_by_role("button")
    candy_buy = group.get_by_role("article",name="이상한사탕").get_by_role("button")
    expect(status).to_have_text("오늘 구매 완료")
    expect(status).to_be_disabled()
    expect(status).to_be_focused()
    expect(candy_buy).to_be_enabled()
    expect(page.locator("#event-toast > *")).to_have_count(0, timeout=10000)
    group.scroll_into_view_if_needed()
    assert status.evaluate("button => button.matches(':focus-visible')")
    check_candy_themes(page, "shop-items-purchased")
    seq = game_snapshot(page)["shop"]["purchaseSeq"]
    page.keyboard.press("Space")
    status.evaluate("button => button.click()")
    assert game_snapshot(page)["shop"]["purchaseSeq"] == seq
    page.keyboard.press("Shift+Tab")
    expect(candy_buy).to_be_focused()
    page.keyboard.press("Tab")
    expect(status).not_to_be_focused()
    page.reload()
    expect(page.locator("#home .hero")).to_be_visible()
    page.locator("#shop-entry").press("Enter")
    expect(cap).to_contain_text("오늘 남은 수량 0개")
    expect(cap.get_by_role("button")).to_be_disabled()
    page.locator("#shop [data-nav=home]").press("Enter")
    page.locator("#home [data-action=buddy-detail]:visible").first.press("Enter")
    dialog = page.get_by_role("dialog")
    area = dialog.get_by_role("region", name="아이템 사용")
    area.scroll_into_view_if_needed()
    expect(area.get_by_text("보유 2개", exact=True)).to_have_count(2)
    check_candy_themes(page, "item-use")
    silver = area.get_by_role("button", name="은뚜껑 · 능력치 선택")
    silver.press("Enter")
    stats = area.get_by_role("group", name="올릴 개체치 선택")
    expect(stats.get_by_role("button")).to_have_count(6)
    expect(stats.get_by_role("button", name="HP 31 / 31")).to_be_disabled()
    attack = stats.get_by_role("button", name="공격 3 / 31")
    expect(attack).to_be_focused()
    attack.press("Enter")
    expect(area).to_contain_text("공격 개체치 3 → 31")
    check_candy_themes(page, "silver-cap")
    area.get_by_role("button", name="취소").press("Enter")
    expect(silver).to_be_focused()
    silver.press("Enter")
    attack.press("Enter")
    page.evaluate("""() => {
      const request = window.orca.plugin.request;
      window.itemRequests = [];
      window.orca.plugin.request = async (name,input) => {
        if (name === 'game.action' && input.type === 'item.use') {
          window.itemRequests.push(input);
          if (window.itemRequests.length === 1) await new Promise(resolve => {window.finishItem = resolve;});
        }
        return request(name,input);
      };
    }""")
    area.get_by_role("button", name="은뚜껑 1개 사용").press("Enter")
    expect(area.get_by_role("button", disabled=True)).to_have_count(2)
    area.locator("button").evaluate_all("buttons => buttons.forEach(button => button.click())")
    pending = page.evaluate("window.itemRequests")
    assert len(pending) == 1 and pending[0]["expectedCount"] == 2 and pending[0]["stat"] == 1
    page.evaluate("window.finishItem()")
    expect(area.get_by_text("보유 1개", exact=True)).to_have_count(1)
    initial = game_snapshot(page)
    uid = initial["state"]["buddy"]
    assert initial["state"]["box"][uid]["ivs"] == [31,31,8,13,21,29]
    expect(dialog.locator(".iv-appraisal")).to_contain_text("훌륭 · 72%")
    dialog.locator('[data-detail="stats"] summary').press("Enter")
    expect(dialog.locator(".stat-iv b", has_text="31")).to_have_count(2)
    area.get_by_role("button", name="이상한사탕 · 사용").press("Enter")
    expect(area).to_contain_text("레벨 15 → 16")
    area.get_by_role("button", name="이상한사탕 1개 사용").press("Enter")
    expect(dialog).to_have_accessible_name("이상해풀")
    after = game_snapshot(page)
    assert after["state"]["box"][uid]["level"] == 16 and after["state"]["box"][uid]["exp"] == 0
    assert after["evolution"]["changes"] == [{"uid":uid, "from":1, "to":2}]
    assert all(item["count"] == 1 for item in after["shop"]["consumables"])
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    page.locator('.tabs [data-nav="home"]').press("Enter")
    page.locator("#shop-entry").press("Enter")
    expect(cap.get_by_role("button")).to_be_disabled()
    page.evaluate("window.orca.plugin.request('fixture.shopMidnight')")
    expect(cap).to_contain_text("오늘 남은 수량 1개")
    cap.get_by_role("button").press("Enter")
    expect(cap).to_contain_text("보유 2개")
    expect(cap.get_by_role("button")).to_have_text("오늘 구매 완료")
    expect(page.locator("#shop-wallet .wallet-balance strong")).to_have_text("500P")
    page.goto(base + "?scene=shop-items&paused")
    expect(page.locator("#home .hero")).to_be_visible()
    page.locator("#shop-entry").press("Enter")
    expect(group.get_by_role("button", disabled=True)).to_have_count(2)
    page.locator("#shop [data-nav=home]").press("Enter")
    page.locator("#home [data-action=buddy-detail]:visible").first.press("Enter")
    expect(area.get_by_role("button", disabled=True)).to_have_count(2)
    page.keyboard.press("Escape")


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


def check_encounter_outline(page):
    sprite = page.locator(".ring-stage .art")
    assert sprite.evaluate("""el => {
      const image=el.getBoundingClientRect(), stage=el.parentElement.getBoundingClientRect();
      return image.top>stage.top && image.bottom<stage.bottom && image.left>stage.left && image.right<stage.right;
    }""")
    # Pass the ring across Minior's spikes. Only transparent pixels may reveal the stroke.
    clear = Image.open(BytesIO(sprite.screenshot(style=".timing-ring {visibility:hidden!important}"))).convert("RGB")
    crossing = Image.open(BytesIO(sprite.screenshot(style=".timing-ring {transform:scale(.62)!important}"))).convert("RGB")
    diff = ImageChops.difference(clear, crossing)
    with Image.open(ROOT/"sprites/dex/774.png") as source:
        alpha = source.convert("RGBA").getchannel("A").resize(clear.size, Image.Resampling.BILINEAR)
    opaque = alpha.filter(ImageFilter.MinFilter(3)).point(lambda value: 255 if value==255 else 0)
    assert sum(count for count,color in diff.getcolors(diff.width*diff.height) if max(color)>20)>15
    for channel in diff.split():
        assert not any(channel.histogram(opaque)[3:])


def check_empty_ball(page):
    master = page.locator('.ball-option[data-ball="masterBall"]')
    expect(master).to_be_disabled()
    assert float(master.evaluate("el => getComputedStyle(el).opacity")) < .65
    bar = Image.open(BytesIO(master.locator(".chance-track i").screenshot())).convert("RGB")
    pixel = bar.getpixel((bar.width//2, bar.height//2))
    assert max(pixel)-min(pixel)<12, pixel


def expect_shiny_art(image, path):
    expect(image).to_be_visible()
    expect(image).not_to_have_class(re.compile("shiny-fallback"))
    expect(image).to_have_attribute("src",re.compile("^data:image/"+Path(path).suffix[1:]+";base64,"))
    assert b64decode(image.get_attribute("src").split(",",1)[1]) == (ROOT/path).read_bytes(), path
    expect(image).to_have_css("filter","none")


def check_battle_backs(page, base):
    field = page.locator(".battle-field")
    ally = field.locator(".fighter-art.ally img")
    foe = field.locator(".fighter-art.foe img")
    route = "**/sprites/battle-back/38.webp"
    def missing_back(request):
        if request.request.post_data_json["name"]=="battle.allyBack":
            request.fulfill(json={"url":None})
        else:
            request.continue_()
    for name,scene,source in (
        ("normal","battle-ultimate","battle-back/6.webp"),
        ("shiny","battle-ultimate&shiny=1","battle-back-shiny/6.webp"),
        ("fallback","battle-ability","battle-back/38-still.webp")
    ):
        if name == "fallback":
            page.route(route,lambda request: request.abort())
            page.route("**/fixture/*",missing_back)
        page.goto(base+"?scene="+scene)
        page.locator('.tabs [data-nav=battle]').click()
        expect(ally).to_be_visible()
        page.wait_for_function("""tail=>{
          const img=document.querySelector('.fighter-art.ally img');
          return img?.currentSrc.endsWith('/sprites/'+tail) && img.complete && img.naturalWidth>0
        }""", arg=source)
        expect(ally.locator("..")).to_have_css("transform","none")
        assert "/sprites/battle/" in foe.evaluate("img=>img.currentSrc")
        for width in (320,390,840):
            page.set_viewport_size({"width":width,"height":850})
            for theme in ("light","dark"):
                page.evaluate("d=>document.documentElement.classList.toggle('dark',d)",theme=="dark")
                assert field.evaluate("""e=>e.scrollWidth<=e.clientWidth &&
                  document.documentElement.scrollWidth<=innerWidth &&
                  [...e.querySelectorAll('.fighter-art img')].every(img=>{
                    const r=img.getBoundingClientRect(),b=e.getBoundingClientRect();
                    return r.left>=b.left && r.right<=b.right && r.top>=b.top && r.bottom<=b.bottom;
                  })""")
                if SHOTS:
                    output=SHOTS/"battle-backs"
                    output.mkdir(parents=True,exist_ok=True)
                    field.scroll_into_view_if_needed()
                    page.screenshot(path=output/f"{name}-{theme}-{width}.png")
        if name=="fallback":
            page.unroute(route)
            page.unroute("**/fixture/*",missing_back)
        page.emulate_media(reduced_motion="reduce")
        expect(ally.locator("..")).to_have_css("transform","none")
        page.wait_for_function("""tail=>{
          const img=document.querySelector('.fighter-art.ally img');
          return img?.complete && img.naturalWidth>0 && img.currentSrc.endsWith(tail);
        }""",arg=source.replace("-still","").replace(".webp","-still.webp"))
        page.emulate_media(reduced_motion="no-preference")
    page.goto(base+"?scene=battle-ultimate&shiny=1&images=data")
    page.locator('.tabs [data-nav=battle]').click()
    page.wait_for_function("""()=>document.querySelector('.fighter-art.ally img')?.currentSrc.startsWith('data:image/webp;base64,')""")
    assert b64decode(ally.evaluate("img=>img.currentSrc").split(",")[1])==(ROOT/"sprites/battle-back-shiny/6.webp").read_bytes()
    page.emulate_media(reduced_motion="reduce")
    page.wait_for_function("""()=>document.querySelector('.fighter-art.ally source[data-still="true"]').srcset.startsWith('data:image/webp;base64,')""")
    assert b64decode(ally.evaluate("img=>img.currentSrc").split(",")[1])==(ROOT/"sprites/battle-back-shiny/6-still.webp").read_bytes()
    page.emulate_media(reduced_motion="no-preference")


def check_shiny_cues(page, base):
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    page.clock.install(time=now)
    page.clock.pause_at(now + timedelta(seconds=1))
    page.set_viewport_size({"width": 390, "height": 850})

    def frames(selector, name, ms):
        cue = page.locator(selector)
        expect(cue).to_be_visible()
        expect(cue).to_have_attribute("aria-hidden", "true")
        expect(cue).to_have_css("pointer-events", "none")
        for width in (320, 390, 840):
            page.set_viewport_size({"width": width, "height": 850})
            for theme in ("light", "dark"):
                page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
                layout = cue.evaluate("""(e,ms)=>{
                  const root=document.documentElement;
                  const container=e.closest('.encounter-stage,#wild-link,#event-toast,.battle-field');
                  const before=[root.scrollWidth,root.scrollHeight,container.clientWidth,container.clientHeight];
                  e.hidden=true;
                  const without=[root.scrollWidth,root.scrollHeight,container.clientWidth,container.clientHeight];
                  e.hidden=false;
                  for(const a of e.getAnimations({subtree:true})){ a.pause(); a.currentTime=ms; }
                  return {before,without,document:[root.scrollWidth,root.clientWidth],scene:[container.scrollWidth,container.clientWidth]};
                }""", ms)
                assert layout["before"] == layout["without"], (name, theme, width, layout)
                assert all(layout[key][0]<=layout[key][1] for key in ("document","scene")), (name, theme, width, layout)
                if cue.locator("i").count():
                    assert cue.locator("i").first.evaluate("e=>+getComputedStyle(e).opacity") == (0 if ms>1000 else 1)
                if SHOTS:
                    target = SHOTS / "shiny-fx"
                    target.mkdir(parents=True, exist_ok=True)
                    cue.scroll_into_view_if_needed()
                    page.screenshot(path=target / f"{name}-{theme}-{width}.png", animations="allow")
        cue.evaluate("e=>e.getAnimations({subtree:true}).forEach(a=>a.play())")

    page.goto(base+"?scene=shiny-encounter&hour=10")
    ring = ".shiny-ring .shiny-fx"
    expect(page.locator(ring+" i")).to_have_count(8)
    expect_shiny_art(page.locator(".ring-stage img"), "sprites/dex-shiny/774.png")
    frames(ring, "encounter-burst", 290)
    frames(ring, "encounter-afterglow", 1350)
    page.locator('.tabs [data-nav=party]').evaluate("el=>el.click()")
    frames("#wild-link .shiny-fx", "wild-link", 410)
    page.locator("#wild-link").evaluate("el=>el.click()")
    expect(page.locator(ring)).to_have_count(0)
    page.locator('.tabs [data-nav=party]').evaluate("el=>el.click()")
    expect(page.locator("#wild-link .shiny-fx")).to_have_count(0)
    page.locator("#wild-link").evaluate("el=>el.click()")
    page.locator('[data-ball="quickBall"]').first.evaluate("el=>el.click()")
    with page.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json["name"]=="game.action"):
        page.locator(".catch-button").evaluate("el=>el.click()")
    page.clock.run_for(1100)
    frames("#event-toast .shiny-fx", "capture", 320)
    page.clock.run_for(2850)
    expect(page.locator("#event-toast .shiny-fx")).to_have_count(0)

    # The friend fixture projects both teams through the real combat engine.
    page.goto(base+"?scene=mp-team&shiny=1")
    picks = page.locator('[data-action="mp-pick"]')
    expect(picks.first).to_be_visible()
    for i in range(3):
        picks.nth(i).evaluate("el=>el.click()")
    page.locator('[data-action="mp-team"]').evaluate("el=>el.click()")
    def advance_until(selector):
        for _ in range(100):
            if page.locator(selector).count():
                return
            page.clock.run_for(60)
        raise AssertionError(selector)
    for side in ("foe", "ally"):
        selector = f".fighter-art.{side} .shiny-fx"
        advance_until(selector)
        frames(selector, "battle-"+side, 320)
    advance_until('.switch-team button:enabled')
    reserve = page.locator('.switch-team button:enabled').first
    incoming = reserve.locator("img").get_attribute("data-sprite")
    reserve.evaluate("el=>el.click()")
    advance_until(f'.fighter-art.ally:has(img[data-sprite="{incoming}"]) .shiny-fx i')
    page.clock.run_for(6000)
    expect(page.locator(".fighter-art .shiny-fx")).to_have_count(0)

    page.emulate_media(reduced_motion="reduce")
    page.goto(base+"?scene=shiny-encounter&hour=11")
    expect(page.locator(ring)).to_be_visible()
    assert page.locator(ring).evaluate("""e=>!e.children.length && !e.getAnimations({subtree:true}).length &&
      getComputedStyle(e,'::before').backgroundImage.includes('radial-gradient')""")
    page.clock.run_for(2850)
    expect(page.locator(ring)).to_have_count(0)
    print("PASS: One-shot shiny encounters, links, catches and fighter entries, static reduced motion, and stable layout at 320/390/840px in light and dark.")


def check_field_guide(page, base):
    tabs = page.get_by_role("navigation").get_by_role("button")
    page.set_viewport_size({"width":390, "height":820})
    page.goto(base+"?scene=shiny-encounter&hour=10")
    expect(tabs).to_have_text(["탐험","배틀","파티","도감","트레이너"])
    expect(page.locator(".hero-title")).to_have_text("✦ 메테노")
    expect(page.locator("#event-toast")).to_contain_text("✦ 이로치 발견!")
    expect(page.locator(".wild")).to_have_attribute("data-period", "day")
    expect(page.locator(".wild")).to_have_attribute("data-weather", game_snapshot(page)["state"]["environment"]["weather"])
    expect(page.locator("#ball-guide")).not_to_have_attribute("open", "")
    expect(page.locator(".catch-button")).to_have_text("던지기")
    assert not any("%" in text for text in page.locator(".ball-option").all_inner_texts())
    shiny=page.locator(".ring-stage img")
    expect_shiny_art(shiny,"sprites/dex-shiny/774.png")
    assert game_snapshot(page)["state"]["shinyDex"] == {"seen":1,"caught":0}
    screenshot(page, "shiny-encounter-light")
    page.evaluate("""() => {
      window.replayedBanners=0;
      new MutationObserver(changes=>{
        for (const change of changes) if (change.addedNodes.length) window.replayedBanners++;
      }).observe(document.getElementById('event-toast'),{childList:true});
    }""")
    with page.expect_response(lambda r:r.request.method=="POST" and r.request.post_data_json["name"]=="game.get"):
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    assert page.evaluate("window.replayedBanners") == 0
    page.reload()
    expect(page.locator(".hero-title")).to_have_text("✦ 메테노")
    expect(page.locator("#event-toast")).to_be_empty()
    expect(page.locator(".ring-stage .shiny-fx")).to_have_count(0)
    check_empty_ball(page)
    check_width(page)
    page.locator("#ball-guide summary").press("Enter")
    expect(page.locator("#ball-guide p").first).to_be_visible()
    page.locator('[data-ball="quickBall"]').first.press("Space")
    expect(page.locator("#ball-guide p").first).to_be_visible()
    page.locator(".catch-button").press("Enter")
    expect(page.locator("#event-toast")).to_contain_text("✦ 이로치 포획!")
    caught=game_snapshot(page)["state"]
    assert caught["shinyDex"] == {"seen":1,"caught":1}
    assert caught["lastResult"]["shiny"] is True
    assert any(p["speciesId"]==774 and p["shiny"] for p in caught["box"].values())
    page.get_by_role("navigation").get_by_role("button", name="파티").click()
    expect(page.locator("#party .member", has_text="✦ 메테노")).to_be_visible()

    for hour, period in ((5,"dawn"), (17,"dusk"), (23,"night")):
        page.goto(base+("?scene=night" if period=="night" else f"?scene=wild&hour={hour}"))
        expect(page.locator(".wild")).to_have_attribute("data-period", period)
    page.evaluate("document.documentElement.classList.add('dark')")
    check_empty_ball(page)
    check_encounter_outline(page)
    check_width(page)
    screenshot(page, "encounter-night-dark")

    for width, columns, dark in ((360,4,False),(420,5,True)):
        page.set_viewport_size({"width":width,"height":820})
        page.goto(base+"?scene=dex-grid")
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
        tiles = page.locator(".dex-item")
        expect(tiles).to_have_count(20)
        first_gen=page.get_by_role("button", name="1세대 5 / 151", exact=True)
        second_gen=page.get_by_role("button", name="2세대 0 / 100", exact=True)
        for ring,label,has_progress in ((first_gen,"1세대 5 / 151",True),(second_gen,"2세대 0 / 100",False)):
            expect(ring).to_have_attribute("title",label)
            fill=ring.locator("i").evaluate("el => parseFloat(getComputedStyle(el).getPropertyValue('--progress'))")
            assert (fill>=10 if has_progress else fill==0)
        assert page.locator(".dex-list").evaluate("g => getComputedStyle(g).gridTemplateColumns.split(' ').length") == columns
        assert tiles.evaluate_all("""items => items.every(item =>
            item.querySelector('img').getBoundingClientRect().bottom <= item.querySelector('.dex-info').getBoundingClientRect().top)""")
        expect(tiles.locator(".silhouette").first).to_be_visible()
        expect(page.locator('.dex-item[data-id="5"] .shiny-star')).to_have_attribute("aria-label","이로치 발견")
        expect(page.locator('.dex-item[data-id="1"] .shiny-star')).to_have_attribute("aria-label","이로치 잡음")
        for species_id in (1,5):
            expect_shiny_art(page.locator(f'.dex-item[data-id="{species_id}"] img'),f"sprites/dex-shiny/{species_id}.png")
        assert "다음 호출" not in page.locator(".dex-list").inner_text()
        check_width(page)
        screenshot(page, "dex-grid-"+("dark" if dark else "light"))
        page.locator('.dex-item[data-id="5"]').press("Enter")
        expect(page.get_by_role("dialog")).to_have_accessible_name("✦ 리자드")
        expect(page.get_by_role("dialog")).to_contain_text("조우 가능한 호출")
        page.keyboard.press("Escape")
        second_gen.press("Enter")
        expect(page.get_by_label("세대 필터")).to_have_value("2")
        expect(tiles.first).to_contain_text("#0152")
        expect(page.locator("#gen-progress button")).to_have_count(9)

    page.goto(base+"?scene=trainer")
    shiny_counts=game_snapshot(page)["state"]["shinyDex"]
    assert shiny_counts == {"seen":2,"caught":1}
    expect(page.locator("#trainer-card dt",has_text="이로치 포획").locator("+ dd")).to_have_text(f"{shiny_counts['caught']}종")
    expect_shiny_art(page.locator("#trainer-card img"),"sprites/dex-shiny/1.png")
    expect(page.locator("#trainer-card")).to_contain_text("포켓머니460P")
    expect(page.locator("#research")).to_be_hidden()
    expect(page.locator("#trainer-metrics dt")).to_have_count(3)
    check_width(page)
    screenshot(page, "trainer-light")
    page.locator("#sync-pill").press("Enter")
    expect(page.locator("#sync-state")).to_be_visible()
    expect(page.locator('.tabs [aria-current]')).to_have_text("트레이너")

    page.goto(base+"?scene=shiny-party")
    member=page.locator("#party .member", has_text="✦ 이상해씨")
    expect(member).to_be_visible()
    page.evaluate("document.documentElement.classList.add('dark')")
    member.press("Enter")
    expect(page.get_by_role("dialog")).to_have_accessible_name("✦ 이상해씨")
    expect_shiny_art(page.locator("#detail .portrait img"),"sprites/dex-shiny/1.png")
    check_width(page)
    screenshot(page, "shiny-party-detail-dark")
    for scene, kind in (("toast-buy","buy"),("toast-catch","caught"),("toast-escape","fled"),("toast-hatch","hatch"),("toast-hatch-encounter","hatch")):
        page.goto(base+"?scene="+scene)
        expect(page.locator("#event-toast")).to_have_attribute("data-kind",kind)
        expect(page.locator("#event-toast strong")).to_be_visible()
    assert game_snapshot(page)["state"]["lastResult"]["kind"] == "encounter"
    page.goto(base+"?scene=toast-evolution")
    expect(page.locator(".evolution-scene")).to_be_visible()

    page.goto(base+"?scene=shiny-encounter&images=data")
    expect_shiny_art(shiny,"sprites/dex-shiny/774.png")
    assert page.evaluate("() => window.orca.plugin.request('dex.sprite',{id:7,shiny:true})")=={"url":None}

    # The released pack has no shiny battle animation for Marshadow.
    with page.expect_response(lambda r: r.request.method=="POST" and r.request.post_data_json==
                              {"name":"buddy.battle","input":{"speciesId":802}}) as battle:
        page.goto(base+"?scene=shiny-buddy-802&images=data")
    assert battle.value.json()=={"url":None,"shinyFallback":True}
    expect(page.locator(".buddy-hero .hero-title")).to_have_text("✦ 마샤도")
    fallback=page.locator("#buddy-art img.shiny-fallback")
    expect(fallback).to_be_visible()
    expect(fallback).to_have_attribute("src",re.compile("^data:image/png;base64,"))
    assert b64decode(fallback.get_attribute("src").split(",",1)[1])==(ROOT/"sprites/dex/802.png").read_bytes()
    assert "hue-rotate" in fallback.evaluate("img => getComputedStyle(img).filter")

    # Also exercise an unavailable PNG and idle strip with reduced motion enabled.
    def missing_shiny(route):
        call=route.request.post_data_json
        if (call["name"]=="dex.sprite" and call["input"].get("shiny")) or call["name"] in ("buddy.battle","buddy.sprite"):
            route.fulfill(json={"url":None,"shinyFallback":True})
        else:
            route.continue_()
    page.route("**/fixture/*", missing_shiny)
    page.emulate_media(reduced_motion="reduce")
    page.goto(base+"?scene=shiny-encounter&images=data")
    expect(shiny).to_have_class(re.compile("shiny-fallback"))
    expect(shiny).to_have_js_property("naturalWidth",Image.open(ROOT/"sprites/dex/774.png").width)
    expect(page.locator("#event-toast")).to_contain_text("✦ 이로치 발견!")
    assert not page.locator("#event-toast").evaluate("e => e.getAnimations({subtree:true}).length")
    page.goto(base+"?scene=shiny-buddy&images=data")
    expect(page.locator(".buddy-hero .hero-title")).to_have_text("✦ 이상해씨")
    expect(page.locator("#buddy-art .shiny-fallback")).to_have_attribute("src",re.compile("^data:image/png;base64,"))
    page.goto(base+"?scene=shiny-buddy-wild&images=data")
    expect(page.locator("#buddy-idle-art .shiny-fallback")).to_have_attribute("src",re.compile("^data:image/png;base64,"))
    page.unroute("**/fixture/*", missing_shiny)
    page.emulate_media(reduced_motion="no-preference")
    for scene, path, selector in (
        ("shiny-buddy","sprites/battle-shiny/1.webp","#buddy-art .buddy-battle"),
        ("shiny-buddy-wild","pets/panel-idle-shiny/1.webp","#buddy-idle-art .buddy-idle"),
    ):
        page.goto(base+"?scene="+scene)
        expect_shiny_art(page.locator(selector),path)
    print("PASS: Four terrain palettes, compact timing controls, generation grid, trainer links, shiny art and fallbacks, and event overlays.")


def check_explore_journal(page, base):
    tabs = page.get_by_role("navigation")
    for theme in ("light", "dark"):
        page.set_viewport_size({"width": 390, "height": 760})
        page.emulate_media(reduced_motion="no-preference")
        page.goto(base+"?scene=journal-full")
        page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        walkers = page.locator("#walkers button")
        expect(walkers).to_have_count(5)
        expect(walkers.first).to_have_accessible_name("피카츄 상세 보기")
        expect(walkers.nth(1)).to_have_accessible_name("이로치 이브이 상세 보기")
        expect(walkers.nth(1).locator("i")).to_have_text("✦")
        assert walkers.first.locator("img").evaluate("el=>getComputedStyle(el).animationName") == "party-step"
        page.emulate_media(reduced_motion="reduce")
        assert walkers.first.locator("img").evaluate("el=>getComputedStyle(el).animationName") == "none"
        rows = page.locator("#journal-list li")
        expect(rows).to_have_count(3)
        expect(rows.first).to_contain_text("10분이 지나 고라파덕이 떠났어요")
        expect(rows.first.locator("time")).to_have_text(re.compile(r"^\d{2}:\d{2}$"))
        expect(page.locator("#today-numbers dt")).to_have_text(["오늘 포획", "오늘 적립", "오늘 토큰"])
        expect(page.locator("#today-numbers dd")).to_have_text(["5", "109 / 1,500P", "12.3만"])
        expect(page.locator("#journal-announcement")).to_be_empty()
        expect(page.locator("#buddy-art canvas")).to_be_visible()
        # Offscreen or collapsed rows stay unread until they can actually be seen.
        for row in rows.all():
            row.scroll_into_view_if_needed()
        page.wait_for_function("""() => !document.querySelector('#journal-list li.unread:not(.journal-read)')""")
        visible_keys = rows.evaluate_all("nodes => nodes.map(row => row.dataset.journalKey)")
        assert set(page.evaluate("() => orca.storage.get('pokemon.panel.journalSeen.v1')")) == set(visible_keys)
        for width in (320, 390, 420):
            page.set_viewport_size({"width": width, "height": 760})
            check_width(page)
            assert page.locator("#journal-list .journal-text").first.evaluate("el=>el.scrollWidth===el.clientWidth")
            if width == 390:
                screenshot(page, "explore-journal-"+theme, full_page=True)
        walkers.first.click()
        expect(page.get_by_role("dialog")).to_have_accessible_name("피카츄")
        page.keyboard.press("Escape")
        expect(walkers.first).to_be_focused()
        walkers.nth(1).press("Enter")
        expect(page.get_by_role("dialog")).to_have_accessible_name("✦ 이브이")
        page.keyboard.press("Escape")
        more = page.locator("#journal-toggle button")
        more.press("Enter")
        expect(more).to_have_attribute("aria-expanded", "true")
        expect(rows).to_have_count(10)
        expect(page.locator("#journal-announcement")).to_be_empty()
        more.press("Enter")
        expect(rows).to_have_count(3)
        page.reload()
        expect(rows.first).to_contain_text("10분이 지나 고라파덕이 떠났어요")
        expect(page.locator("#journal-list .unread")).to_have_count(0)
    page.goto(base+"?scene=journal-capped")
    expect(page.locator("#today-numbers dt").nth(1)).to_have_text("오늘 적립 완료")
    expect(page.locator("#today-numbers dd").nth(1)).to_have_text("1,500 / 1,500P")
    expect(page.locator("#today-numbers dd").last).to_have_attribute("title", "5,123,000토큰")
    check_width(page)
    page.goto(base+"?scene=journal-first-day")
    expect(page.locator("#journal-empty")).to_have_text("오늘 첫 기록을 기다려요")
    expect(page.locator(".walking-party, #journal-toggle button")).to_have_count(0)
    page.goto(base+"?scene=journal-empty-party")
    expect(page.locator("#journal-list li")).to_have_count(3)
    expect(page.locator(".walking-party")).to_have_count(0)
    page.goto(base+"?scene=journal-encounter")
    expect(page.locator(".catch-button")).to_be_visible()
    expect(page.locator(".walking-party, .today-card")).to_have_count(0)
    expect(page.locator("#home #research")).to_be_visible()
    # The preview host commits the real expiry while this panel document is gone.
    session_url = page.url
    session_id = parse_qs(urlparse(session_url).query)["session"][0]
    page.goto("about:blank")
    response = page.request.post(base.split("/panel/")[0]+"/fixture/"+session_id, data={"name":"fixture.expire"})
    assert response.ok and response.json()["state"]["journal"][0]["kind"] == "expired"
    page.goto(session_url)
    expect(page.locator("#journal-list li").first).to_contain_text("10분이 지나 고라파덕이 떠났어요")
    expect(page.locator("#journal-announcement")).to_be_empty()
    page.goto(base+"?scene=journal-encounter")
    expect(page.locator(".catch-button")).to_be_visible()
    page.locator(".catch-button").click()
    expect(page.locator("#journal-announcement")).to_have_text("고라파덕을 잡았어요")
    tabs.get_by_role("button", name="파티", exact=True).click()
    tabs.get_by_role("button", name="탐험", exact=True).click()
    expect(page.locator("#journal-list li").first).to_contain_text("고라파덕을 잡았어요")
    print("PASS: Explore journal survives closed-panel expiry and reload, reads visible entries, announces new catches, and opens walking party detail in both themes at 320-420px.")


def check_auto_catch(page, base):
    page.set_viewport_size({"width":360, "height":680})
    for missing in ("settings", "autoCatch"):
        def old_snapshot(route):
            if route.request.post_data_json["name"] != "game.get":
                return route.continue_()
            response = route.fetch()
            view = response.json()
            if missing == "settings":
                del view["state"]["settings"]
            else:
                del view["state"]["settings"]["autoCatch"]
            route.fulfill(response=response, json=view)

        page.route("**/fixture/*", old_snapshot)
        page.goto(base+"?scene=field-rain-night")
        switch = page.get_by_role("switch", name="자동 포획")
        expect(switch).not_to_be_checked()
        expect(switch).to_be_disabled()
        expect(page.locator("#auto-rare")).to_be_checked()
        expect(page.locator("#auto-limit")).to_have_value("5")
        page.locator('.ball-option[data-ball="greatBall"]').click()
        expect(page.get_by_role("button", name="볼 던지기")).to_be_enabled()
        page.unroute("**/fixture/*", old_snapshot)
    for theme in ("light", "dark"):
        page.goto(base+"?scene=field-rain-night")
        page.emulate_media(reduced_motion="reduce" if theme=="dark" else "no-preference")
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        switch=page.get_by_role("switch", name="자동 포획")
        expect(switch).not_to_be_checked()
        switch.press("Space")
        expect(switch).to_be_checked()
        expect(page.locator("#auto-status")).to_have_text("자동 포획 중")
        menu=page.locator(".auto-options summary")
        menu.click()
        page.get_by_label("조우당 최대 투구").select_option("3")
        page.get_by_label("귀한 대상에 좋은 볼 사용").uncheck()
        menu.click()
        check_width(page)
        screenshot(page,"auto-catch-"+theme)
        page.reload()
        expect(switch).to_be_checked()
        assert game_snapshot(page)["state"]["settings"]["autoCatch"]=={"enabled":True,"preferRare":False,"maxThrows":3}
        if theme=="dark":
            page.locator('.ball-option[data-ball="greatBall"]').click()
            expect(page.locator("#auto-status")).to_have_text("이번 조우는 수동 포획")
            expect(page.get_by_role("button", name="볼 던지기")).to_be_enabled()
        else:
            page.evaluate("""() => {
              window.phases=[];
              new MutationObserver(() => {
                const phase=document.querySelector('.ring-stage')?.dataset.capturePhase;
                if (phase && window.phases.at(-1)!==phase) window.phases.push(phase);
              }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-capture-phase']});
            }""")
            page.evaluate("() => window.orca.plugin.request('fixture.auto')")
            expect(page.locator(".catch-card")).to_have_count(0)
            assert page.evaluate("window.phases") == ["throw","absorb","wiggle","caught"]
    page.goto(base+"?scene=shop-wild")
    switch=page.get_by_role("switch", name="자동 포획")
    switch.click()
    warning=page.locator("#auto-empty")
    expect(warning).to_contain_text("지금 자동으로 쓸 수 있는 볼이 없어요.")
    page.locator("#home [data-nav=shop]:visible").click()
    page.locator('.shop-buy[data-ball="ball"]').click()
    page.get_by_role("navigation").get_by_role("button",name="탐험").click()
    expect(switch).to_be_checked()
    expect(page.locator("#auto-status")).to_have_text("자동 포획 중")
    print("PASS: Auto catch switch and settings persist, manual selection takes priority, and a worker throw plays the capture animation.")

    page.set_viewport_size({"width":320, "height":680})
    page.goto(base+"?scene=special-encounter")
    switch.click()
    expect(page.locator("#auto-status")).to_have_text("특별 무리 · 직접 던져주세요")
    expect(page.locator(".catch-card")).to_contain_text("1.5배")
    expect(page.locator(".catch-card .minor")).to_contain_text("마스터볼")
    check_width(page)
    page.get_by_role("navigation").get_by_role("button",name="파티").click()
    link=page.locator("#wild-link")
    expect(link).to_have_text("특별 무리 뮤츠 · 자동 포획 일시정지 · 직접 던지기 ›")
    check_width(page)
    link.click()
    page.locator('.ball-option[data-ball="masterBall"]').click()
    expect(page.locator("#auto-status")).to_have_text("특별 무리 · 직접 던져주세요")
    page.get_by_role("button",name="볼 던지기").press("Enter")
    expect(page.locator(".catch-card")).to_have_count(0)
    assert game_snapshot(page)["state"]["dex"]["150"]=="caught"
    print("PASS: A held special encounter is visible on both panel views at 320px and can be caught manually.")


def check_sidebar_layout(page, base):
    tabs = page.get_by_role("navigation")
    for theme in ("light", "dark"):
        def visit(scene, width=390):
            page.set_viewport_size({"width":width, "height":650})
            page.goto(base+"?scene="+scene)
            page.emulate_media(reduced_motion="reduce")
            page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme=="dark")

        visit("discovery")
        expect(page.locator("#home .hero-title")).to_have_text("이상해씨")
        expect(page.locator(".next-encounter")).to_have_count(0)
        visit("buddy-caught")
        expect(page.locator("#cooldown")).to_have_text(re.compile(r"\d+:\d\d"))
        expect(page.locator("#event-toast")).to_be_empty()
        expect(page.locator("#home .outcome, #home .capture-result")).to_have_count(0)

        for scene, weather, period in (("idle-rain-day", "rain", "day"), ("idle-clear-night", "clear", "night")):
            visit(scene)
            field = page.locator("#home .hero")
            expect(field).to_have_count(1)
            expect(field).to_have_attribute("data-weather", weather)
            expect(field).to_have_attribute("data-period", period)
            expect(field.locator("#buddy-art canvas")).to_be_visible()
            expect(field.locator("#home-reaction p")).to_be_visible()
            expect(page.locator("#field-notes > *")).to_have_count(2)
            expect(page.locator("#home #research .counter")).to_have_text("2 / 3 달성")
            expect(page.locator("#home .next-encounter progress")).to_have_attribute("value", "42000")
            check_width(page)
            screenshot(page, "explore-"+scene+"-"+theme)
            if scene=="idle-rain-day":
                page.set_viewport_size({"width":320, "height":650})
                check_width(page)
                screenshot(page, "explore-320-"+theme)
                boost = page.get_by_role("button", name="조우 보너스 자세히 보기")
                boost.press("Enter")
                popover = page.locator("#boost-list")
                expect(popover).to_be_visible()
                box = popover.bounding_box()
                assert 0 <= box["x"] and box["x"]+box["width"] <= 320
                page.keyboard.press("Escape")
                expect(boost).to_be_focused()

        visit("field-rain-night")
        expect(page.locator("#buddy-idle-art img.buddy-idle")).to_be_visible()
        expect(page.locator("#field-notes")).to_be_empty()
        page.locator('.ball-option[data-ball="quickBall"]').click()
        expect(page.locator("#throw-ball-label")).to_have_text("퀵볼")
        check_width(page)
        screenshot(page, "explore-wild-balls-"+theme)

        visit("party-grid")
        tabs.get_by_role("button", name="파티").click()
        grid = page.locator("#party .party-grid")
        cards = grid.get_by_role("button")
        expect(cards).to_have_count(6)
        expect(cards.first.locator(".badge")).to_have_text("동행")
        expect(page.locator(".box-grid .member")).to_have_count(4)
        for width, columns in ((320,2), (360,2), (390,3), (420,3)):
            page.set_viewport_size({"width":width, "height":650})
            expect(grid).to_have_css("grid-template-columns", re.compile("^" + " ".join([r"[\d.]+px"] * columns) + "$"))
            check_width(page)
        page.set_viewport_size({"width":390, "height":650})
        screenshot(page, "party-grid-"+theme)
        cards.first.click()
        dialog = page.get_by_role("dialog")
        state = game_snapshot(page)["state"]
        expect_member_meters(dialog, state["box"][state["buddy"]])
        expect(dialog.locator("#party-edit, #companion-guide")).to_have_count(2)
        expect(dialog.locator("#party-edit")).not_to_have_attribute("open", "")
        screenshot(page, "party-detail-"+theme)
        dialog.locator("#party-edit summary").press("Enter")
        expect(dialog.get_by_role("button", name="앞으로")).to_be_disabled()
        dialog.get_by_role("button", name="뒤로").press("Enter")
        expect(dialog).not_to_be_visible()
        expect(cards.nth(1)).to_have_attribute("data-uid", state["buddy"])
        cards.nth(1).press("Enter")
        dialog.locator("#party-edit summary").press("Enter")
        dialog.get_by_role("button", name="앞으로").press("Enter")
        expect(cards.first).to_have_attribute("data-uid", state["buddy"])
        assert state["party"] == game_snapshot(page)["state"]["party"]
    page.emulate_media(reduced_motion="no-preference")


def check_party_reorder(page, base):
    cards = page.locator("#party-roster .member")
    slot = page.locator(".party-drop-slot")
    toast = page.locator('#event-toast[aria-live="polite"]')
    dialog = page.locator("#detail")
    actions = []

    def record(req):
        if req.method == "POST" and "/fixture/" in req.url:
            call = req.post_data_json
            if call["name"] == "game.action" and call["input"]["type"] == "party":
                actions.append(call["input"])

    def visit(suffix=""):
        page.goto(base+"?scene=party-grid"+suffix)
        page.locator('.tabs [data-nav="party"]').click()
        expect(cards).to_have_count(6)
        actions.clear()
        return game_snapshot(page)["state"]["party"]

    def center(locator):
        box = locator.bounding_box()
        return (box["x"] + box["width"]/2, box["y"] + box["height"]/2)

    def drag(to):
        start, end = center(cards.first.locator(".party-grip")), center(cards.nth(to))
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(*end, steps=5)

    def verify_order(uids):
        assert game_snapshot(page)["state"]["party"] == uids
        assert cards.evaluate_all("els=>els.map(el=>el.dataset.uid)") == uids
        expect(dialog).to_be_hidden()
        expect(slot).to_have_count(0)

    page.on("request", record)
    for width, theme in product((320, 520), ("light", "dark")):
        page.set_viewport_size({"width":width, "height":790})
        page.emulate_media(reduced_motion="reduce" if theme=="dark" else "no-preference")
        original = visit()
        page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        page.evaluate("""()=>{window.settles=0; const animate=Element.prototype.animate;
          Element.prototype.animate=function(...args) {
            if (this.matches('.party-grid .member')) window.settles++;
            return animate.apply(this,args);
          };
        }""")
        expect(page.get_by_role("button", name="파티 안내")).to_be_visible()
        check_width(page)
        screenshot(page, f"party-reorder-idle-{theme}-{width}")
        drag(2)
        expect(slot).to_be_visible()
        expect(cards.first).to_have_class(re.compile("party-lift"))
        check_width(page)
        screenshot(page, f"party-reorder-drag-{theme}-{width}")
        page.mouse.up()
        expected = [original[1], original[2], original[0], *original[3:]]
        expect(toast).to_contain_text("이상해씨의 자리를 3번째로 옮겼어요")
        verify_order(expected)
        assert actions == [{"type":"party", "uids":expected}]
        assert game_snapshot(page)["state"]["buddy"] == original[0]
        assert page.evaluate("window.settles") == (0 if theme=="dark" else 1)

    original = visit()
    cards.first.locator(".party-grip").click()
    expect(dialog).to_contain_text("이상해씨")
    page.keyboard.press("Escape")
    drag(2)
    page.keyboard.press("Escape")
    page.mouse.up()
    drag(0)
    page.mouse.up()
    verify_order(original)
    assert not actions

    # Keep the real request in flight while trying both input methods again.
    held = []
    def hold_party(route):
        if route.request.post_data_json.get("input", {}).get("type") == "party":
            held.append(route)
        else:
            route.continue_()
    page.route("**/fixture/*", hold_party)
    cards.first.press("Alt+ArrowRight")
    hint = page.locator("#party-sort-hint")
    expect(hint).to_contain_text("진행 중인 작업")
    cards.nth(1).press("Alt+ArrowRight")
    drag(2)
    expect(slot).to_have_count(0)
    page.mouse.up()
    assert len(held) == 1
    held.pop().continue_()
    expect(toast).to_contain_text("이상해씨의 자리를 2번째로 옮겼어요")
    page.unroute("**/fixture/*", hold_party)
    expected = [original[1], original[0], *original[2:]]
    verify_order(expected)
    assert actions == [{"type":"party", "uids":expected}]
    cards.nth(1).press("Alt+ArrowLeft")
    expect(toast).to_contain_text("1번째로 옮겼어요")
    verify_order(original)
    expect(cards.first).to_be_focused()

    # If saving fails, restore the authoritative grid and keep the shortcut usable.
    page.route("**/fixture/*", hold_party)
    cards.first.press("Alt+ArrowRight")
    expect(cards.nth(1)).to_have_attribute("data-uid", original[0])
    expect(hint).to_contain_text("진행 중인 작업")
    held.pop().abort()
    expect(toast).to_contain_text("완료하지 못했어요")
    verify_order(original)
    page.unroute("**/fixture/*", hold_party)

    original = visit("&paused")
    expect(hint).to_contain_text("진행을 재개")
    cards.first.press("Alt+ArrowRight")
    drag(2)
    page.mouse.up()
    verify_order(original)
    assert not actions

    # Chromium generates trusted touch Pointer Events and the compatibility click on tap.
    original = visit()
    touch = page.context.new_cdp_session(page)
    touch.send("Emulation.setTouchEmulationEnabled", {"enabled":True})
    def finger(kind, point=None):
        touch.send("Input.dispatchTouchEvent", {"type":kind,
                   "touchPoints":[{"x":point[0], "y":point[1]}] if point else []})
    finger("touchStart", center(cards.first.locator(".party-grip")))
    finger("touchMove", center(cards.nth(2)))
    expect(slot).to_be_visible()
    finger("touchEnd")
    expect(toast).to_contain_text("3번째로 옮겼어요")
    expected = [original[1], original[2], original[0], *original[3:]]
    verify_order(expected)
    assert actions == [{"type":"party", "uids":expected}]
    finger("touchStart", center(cards.nth(2)))
    finger("touchEnd")
    expect(dialog).to_contain_text("이상해씨")
    touch.send("Emulation.setTouchEmulationEnabled", {"enabled":False})
    touch.detach()
    page.remove_listener("request", record)
    print("PASS: Six-member party reorder, clicks, touch, Escape, no-op, keyboard focus and announcement, pending and paused, 320/520px light/dark.")


def check_wild_levels(page, base):
    page.set_viewport_size({"width": 390, "height": 680})
    page.emulate_media(reduced_motion="reduce")
    page.goto(base + "?scene=wild-level&hour=11")
    expect(page.locator(".hero-title")).to_have_text("리자몽")
    expect(page.locator(".field-caption")).to_contain_text("Lv. 38")
    model = game_snapshot(page)
    assert model["state"]["encounter"]["level"] == 38
    assert abs(model["capture"]["ball"] - .185 * .769) < 1e-12
    for theme in ("light", "dark"):
        page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
        check_width(page)
        screenshot(page, "wild-level-" + theme)


def check_box(page, base):
    page.set_viewport_size({"width":390, "height":850})
    species_reads = []
    def track_reads(req):
        if req.method == "POST" and req.post_data_json["name"] == "dex.page":
            species_reads.append(int(req.post_data_json["input"]["query"]))
    page.on("request", track_reads)
    page.goto(base+"?scene=box")
    tab = page.get_by_role("navigation").get_by_role("button", name="파티")
    tab.click()
    snapshot = game_snapshot(page)
    state = snapshot["state"]
    boxed = [p for uid, p in state["box"].items() if uid not in state["party"]]
    total = len(boxed)
    catalog = json.loads((ROOT/"data/pokedex.json").read_text(encoding="utf-8"))
    cards = page.locator(".box-grid .member")
    ids = lambda: cards.evaluate_all("els => els.map(el=>el.dataset.uid)")
    next_page = page.locator('[data-action="box-next"]')
    form = page.locator("#box-tools")
    sort = form.get_by_label("보관함 정렬")
    search = form.get_by_label("포켓몬 이름 검색")
    toggle = page.locator("#box-toggle")
    reset = form.get_by_role("button", name="필터 초기화")
    expect(page.locator("#box-count")).to_have_text(f"{total}마리")
    expect(cards).to_have_count(18)
    assert set(species_reads) <= {state["box"][uid]["speciesId"] for uid in ids()}
    next_page.click()
    next_page.click()
    for width, columns in ((300,4), (360,5), (420,6), (600,4), (880,6), (390,6)):
        anchor = ids()[0]
        page.set_viewport_size({"width":width, "height":850})
        expect(cards).to_have_count(3*columns)
        rows = cards.evaluate_all("els => els.map(el=>el.offsetTop)")
        assert len(set(rows)) == 3 and all(rows.count(top) == columns for top in set(rows))
        party_rows = page.locator(".party-grid .member").evaluate_all("els => els.map(el=>el.offsetTop)")
        assert len(set(party_rows)) in (2, 3) and len({party_rows.count(top) for top in party_rows}) == 1
        assert anchor in ids(), (width, anchor, ids())
        check_width(page)

    # Compare against the captured members and the source dex, including equal-value recent-first ties.
    newest = sorted(boxed, key=lambda p: -p["caughtAt"])
    korean_names = page.evaluate("names=>names.sort(new Intl.Collator('ko').compare)",
                                 [row["name"] for row in catalog])
    name_rank = {name: i for i, name in enumerate(korean_names)}
    sorts = {
        "oldest":lambda p: p["caughtAt"],
        "levelHigh":lambda p: -p["level"], "levelLow":lambda p: p["level"],
        "dex":lambda p: p["speciesId"],
        "name":lambda p: name_rank[catalog[p["speciesId"]-1]["name"]],
        "iv":lambda p: (-p["ivRating"]["stars"], -p["ivRating"]["percent"]),
        "base":lambda p: -sum(catalog[p["speciesId"]-1]["stats"]),
        "recent":lambda p: -p["caughtAt"],
    }
    for key, order in sorts.items():
        sort.select_option(key)
        assert ids() == [p["uid"] for p in sorted(newest, key=order)[:18]], key
    toggle.click()
    expect(form.get_by_label("타입").locator("option")).to_have_count(19)
    expect(form.get_by_label("세대").locator("option")).to_have_count(10)
    for theme in ("light", "dark"):
        if theme == "dark":
            form.get_by_label("최소 개체치 별").select_option("2")
            sort.select_option("base")
        page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)", theme=="dark")
        check_width(page)
        screenshot(page, "box-"+theme, full_page=True)
    reset.click()
    sort.select_option("recent")

    def matches(expected):
        expect(page.locator("#box-count")).to_have_text(f"{len(expected)} / {total}마리")
        assert ids() == [p["uid"] for p in expected[:18]]

    form.get_by_label("타입").select_option("flying")
    matches([p for p in newest if "flying" in catalog[p["speciesId"]-1]["types"]])
    reset.click()
    form.get_by_label("세대").select_option("9")
    matches([p for p in newest if catalog[p["speciesId"]-1]["generation"] == 9])
    reset.click()
    form.get_by_label("이로치만").check()
    matches([p for p in newest if p["shiny"]])
    reset.click()
    search.fill("피카")
    pikachu = [p for p in newest if p["speciesId"] == 25]
    matches(pikachu)
    next_page.click()
    assert ids() == [p["uid"] for p in pikachu[18:]]
    expect(next_page).to_be_disabled()
    form.get_by_label("타입").select_option("electric")
    form.get_by_label("세대").select_option("1")
    form.get_by_label("이로치만").check()
    for stars in (1, 2, 3):
        form.get_by_label("최소 개체치 별").select_option(str(stars))
        filtered = [p for p in pikachu if p["shiny"] and p["ivRating"]["stars"] >= stars]
        matches(filtered)
    sort.select_option("oldest")
    toggle.click()
    page.reload()
    tab.click()
    expect(toggle).to_have_attribute("aria-expanded", "false")
    matches(sorted(filtered, key=lambda p: p["caughtAt"]))
    expect(sort).to_have_value("oldest")
    toggle.click()
    search.fill("없는포켓몬")
    matches([])
    expect(page.get_by_text("조건에 맞는 포켓몬이 없어요.")).to_be_visible()
    expect(search).to_be_focused()
    reset.click()
    expect(search).to_have_value("")
    expect(page.locator("#box-count")).to_have_text(f"{total}마리")
    expect(sort).to_have_value("oldest")

    page.add_init_script("""Object.defineProperty(window,'localStorage',{
      get() { throw new DOMException('Storage blocked','SecurityError'); }
    })""")
    page.reload()
    tab.click()
    expect(sort).to_have_value("recent")
    toggle.click()
    search.fill("피카")
    matches(pikachu)
    sort.select_option("oldest")
    matches(sorted(pikachu, key=lambda p: p["caughtAt"]))
    reset.click()
    expect(page.locator("#box-count")).to_have_text(f"{total}마리")
    print("PASS: Responsive box paging, all filters and sort orders, preferences and blocked storage.")


def check_weather_and_research(page, base):
    scenes = (
        ("field-clear-day", "clear", "day", "맑음"),
        ("field-rain-night", "rain", "night", "비"),
        ("field-partly-cloudy-dawn", "partlyCloudy", "dawn", "구름 조금"),
        ("field-cloudy-day", "cloudy", "day", "흐림"),
        ("field-windy-dawn", "windy", "dawn", "강풍"),
        ("field-snow-day", "snow", "day", "눈"),
        ("field-fog-dusk", "fog", "dusk", "안개"),
    )
    tabs = page.get_by_role("navigation")
    field = page.locator(".hero.wild")
    for dark, width in ((False, 360), (True, 420)):
        theme = "dark" if dark else "light"
        page.set_viewport_size({"width":width, "height":850})
        page.emulate_media(reduced_motion="reduce")
        for scene, weather, period, label in scenes:
            crops = []
            for variant in ("dawn", "day", "dusk", "night"):
                page.goto(base + "?scene=" + scene + ("" if variant==period else "&period=" + variant))
                page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
                expect(field).to_have_attribute("data-period", variant)
                expect(field).to_have_attribute("data-weather", weather)
                expect(field.locator(".field-label")).to_contain_text(label)
                state = game_snapshot(page)["state"]
                assert state["environment"]["weatherSource"] == "game"
                assert state["encounter"]["weather"] == state["environment"]["weather"] == weather
                assert state["encounter"]["timeOfDay"] == state["environment"]["timeOfDay"] == variant
                expect(field.locator(".field-boosts, #research")).to_have_count(0)
                assert not field.locator(".landscape").evaluate("e => e.getAnimations({subtree:true}).length")
                check_width(page)
                if variant == period and weather in ("rain", "snow", "fog"):
                    screenshot(page, scene.removeprefix("field-") + "-" + theme)
                frame = Image.open(BytesIO(field.screenshot(animations="disabled"))).convert("RGB")
                crops.append(frame.getpixel((frame.width//2, 8)))
            assert len(set(crops)) == 4, (weather, theme, crops)
        page.emulate_media(reduced_motion="no-preference")
        assert field.locator(".weather-layer").evaluate("e=>e.getAnimations({subtree:true}).length > 0")
        page.goto(base + "?scene=idle-rain-day")
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
        state = game_snapshot(page)["state"]
        expect(page.locator(".field-boosts .type")).to_have_count(len(state["environment"]["boostedTypes"]))
        page.get_by_role("button", name="조우 보너스 자세히 보기").press("Enter")
        expect(page.locator("#boost-list")).to_be_visible()
        for boost in state["environment"]["boosts"]:
            expect(page.locator("#boost-list")).to_contain_text(boost["label"])
        page.keyboard.press("Escape")
        expect(page.locator("#boost-list")).to_be_hidden()
        expect(page.locator("#home #research")).to_be_visible()
        expect(tabs.locator("[aria-current]")).to_have_text("탐험")
        research = page.locator("#research")
        expect(research.get_by_role("progressbar")).to_have_count(3)
        expect(research.locator(".counter")).to_have_text("2 / 3 달성")
        expect(research.locator(".claim-state")).to_have_count(1)
        check_width(page)
        screenshot(page, "research-list-" + theme, full_page=True)
        page.goto(base + "?scene=weather-settings")
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", dark)
        expect(page.locator("#city-results button")).to_have_count(2)
        expect(page.locator("#weather-source")).to_contain_text("서울")
        expect(page.locator("#city-results")).to_contain_text("경기도 · 대한민국")
        expect(page.locator(".privacy-note")).to_have_text("도시 이름과 좌표만 Open-Meteo로 보냅니다")
        check_width(page)
        screenshot(page, "weather-settings-" + theme, full_page=True)

    page.goto(base + "?scene=research-in-progress")
    claims = []
    def hold_claim(route):
        call = route.request.post_data_json
        if call["name"] == "game.action" and call["input"]["type"] == "research.claim":
            claims.append(route)
        else:
            route.continue_()
    page.route("**/fixture/*", hold_claim)
    claim = page.locator("#research .claim-button")
    with page.expect_request(lambda req: req.method == "POST" and req.post_data_json["name"] == "game.action"):
        claim.press("Enter")
    expect(claim).to_be_disabled()
    claim.evaluate("el=>el.click()")
    assert len(claims) == 1
    claims.pop().abort()
    expect(claim).to_be_enabled()
    expect(page.locator("#event-toast")).to_contain_text("완료하지 못했어요")
    page.unroute("**/fixture/*", hold_claim)
    initial = game_snapshot(page)
    reward = next(task["reward"]["coins"] for task in initial["state"]["research"]["tasks"] if task["done"] and not task["claimed"])
    claim.click()
    expect(page.locator("#research .claim-state")).to_have_count(2)
    expect(page.locator("#event-toast")).to_contain_text("보상을 받았어요")
    wallet = game_snapshot(page)
    assert wallet["state"]["lastResult"]["kind"] == "research.claim"
    assert wallet["shop"]["balance"] == initial["shop"]["balance"] + reward
    expect(claim).to_have_count(0)
    page.goto(base + "?scene=research-ready")
    original = game_snapshot(page)
    for index, task in enumerate(original["state"]["research"]["tasks"]):
        expect(page.locator(".research-bonus button")).to_have_count(0)
        button = page.get_by_role("button", name=task["title"]+" 보상 받기", exact=True)
        before = game_snapshot(page)
        button.click()
        expect(button).to_have_count(0)
        after = game_snapshot(page)
        assert after["state"]["lastResult"]["kind"] == "research.claim"
        assert after["state"]["research"]["bonus"]["available"] == (index == 2)
        assert after["shop"]["balance"] == before["shop"]["balance"] + task["reward"].get("coins", 0)
        for ball, count in before["state"]["items"].items():
            assert after["state"]["items"][ball] == count + task["reward"].get("balls", {}).get(ball, 0)
    before = game_snapshot(page)["state"]
    page.locator(".research-bonus button").click()
    expect(page.locator("#research .claim-state")).to_have_count(4)
    after = game_snapshot(page)["state"]
    assert after["research"]["bonus"]["claimed"] and not after["research"]["bonus"]["available"]
    for ball, count in before["research"]["bonus"]["reward"]["balls"].items():
        assert after["items"][ball] == before["items"][ball] + count
    page.goto(base + "?scene=research-last-claim")
    expect(page.locator(".research-bonus button")).to_have_count(0)
    page.locator(".research-task .claim-button").click()
    expect(page.locator("#event-toast")).to_contain_text("달성 보너스가 열렸어요")
    expect(page.locator(".research-bonus button")).to_be_enabled()
    page.locator(".research-bonus button").press("Enter")
    expect(page.locator("#research .claim-state")).to_have_count(4)
    page.goto(base + "?scene=research-all-done")
    expect(page.locator("#research .counter")).to_have_text("3 / 3 달성")
    page.locator(".research-bonus button").click()
    expect(page.locator(".research-bonus")).to_contain_text("오늘의 보상을 모두 받았어요")
    expect(page.locator(".research-bonus button")).to_have_count(0)
    page.goto(base + "?scene=research-bonus-claimed")
    expect(page.locator("#research .claim-state")).to_have_count(4)
    page.goto(base + "?scene=research-empty")
    expect(page.locator("#research .empty")).to_contain_text("첫 파트너")
    tabs.get_by_role("button", name="탐험").click()
    expect(page.locator(".start-grid")).to_be_visible()

    page.goto(base + "?scene=weather-settings")
    results = page.locator("#city-results button")
    expect(results).to_have_count(2)
    observed = game_snapshot(page)["state"]["environment"]
    assert (observed["weatherSource"], observed["weather"]) == ("real", "snow")
    with page.expect_request(lambda req: req.method == "POST" and req.post_data_json["name"] == "weather.set") as selected:
        results.nth(1).press("Enter")
    assert selected.value.post_data_json["input"] == {"mode":"real","city":{"name":"광주","lat":37.41,"lon":127.26}}
    expect(page.locator("#weather-source")).to_contain_text("선택한 도시 · 광주")
    expect(page.locator("#weather-source")).to_contain_text("게임 날씨")
    tabs.get_by_role("button", name="탐험").click()
    fallback = game_snapshot(page)["state"]
    assert fallback["settings"]["weather"]["mode"] == "real"
    assert (fallback["environment"]["weatherSource"], fallback["environment"]["weather"]) == ("game", "clear")
    expect(field).to_have_attribute("data-weather", fallback["environment"]["weather"])
    expect(field.locator(".field-label")).to_contain_text("게임 날씨")
    expect(page.locator("#explore-settings")).to_have_attribute("open","")
    query = page.locator("#city-query")
    searches = []
    delayed = []
    def record_search(route):
        call = route.request.post_data_json
        if call["name"] != "weather.search":
            route.continue_()
            return
        term = call["input"]["query"]
        searches.append(term)
        if term == "광주":
            delayed.append(route)
        else:
            route.continue_()
    page.route("**/fixture/*", record_search)
    query.fill("서")
    expect(page.locator("#city-message")).to_contain_text("두 글자 이상")
    page.wait_for_timeout(350)
    assert not searches
    query.fill("오프")
    query.fill("오프라인")
    expect(page.locator("#city-message")).to_contain_text("네트워크 연결")
    assert searches == ["오프라인"]
    page.locator("#city-retry").click()
    expect(page.locator("#city-retry")).to_be_visible()
    assert searches == ["오프라인", "오프라인"]
    with page.expect_request(lambda req: req.method == "POST" and req.post_data_json["name"] == "weather.search"):
        query.fill("광주")
    query.fill("없는도시")
    expect(page.locator("#city-message")).to_contain_text("검색 결과가 없어요")
    with page.expect_response(lambda res: res.request.method == "POST" and res.request.post_data_json.get("input") == {"query":"광주"}):
        delayed.pop().continue_()
    expect(results).to_have_count(0)
    expect(page.locator("#city-message")).to_contain_text("검색 결과가 없어요")
    page.unroute("**/fixture/*", record_search)
    page.get_by_role("button", name="게임 날씨").click()
    expect(page.locator("#city-picker")).to_be_hidden()
    assert game_snapshot(page)["state"]["settings"]["weather"]["mode"] == "game"
    page.goto(base + "?scene=research-in-progress")
    page.locator('#explore-settings summary').click()
    page.get_by_role("button", name="실제 날씨").click()
    expect(query).to_be_focused()
    query.fill("광주")
    expect(results).to_have_count(2)
    page.get_by_role("button", name="게임 날씨").click()
    expect(query).to_be_hidden()
    for kind in ("research", "bonus", "bigTask", "streak"):
        page.goto(base + "?scene=toast-" + kind)
        expect(page.locator("#event-toast")).to_have_attribute("data-kind", kind)
        expect(page.locator("#event-toast strong")).to_be_visible()
        state = game_snapshot(page)["state"]
        if kind in ("bigTask", "streak"):
            assert state["counters"]["successes"] == 33
            boost = next(boost for boost in state["environment"]["boosts"] if boost["kind"] == kind)
            expect(page.locator("#event-toast")).to_contain_text(boost["label"])
        else:
            assert state["lastResult"]["kind"] == ("research.claim" if kind=="bonus" else "research")
    page.goto(base + "?scene=field-rain-night")
    page.get_by_role("button", name="볼 던지기").click()
    expect(page.locator("#event-toast")).to_contain_text("포획 성공")
    assert game_snapshot(page)["state"]["lastResult"]["kind"] == "research"
    expect(page.locator("#event-toast")).to_contain_text("리서치 달성!")
    print("PASS: Seven weather effects in four time palettes, both themes, reduced motion, research claims, city search and field notifications.")


def check_friendship_and_report(page, base):
    tabs = page.get_by_role("navigation")
    menu = page.locator(".trainer-links")
    for theme, width in (("light", 360), ("dark", 420)):
        page.set_viewport_size({"width":width, "height":820})
        page.emulate_media(reduced_motion="reduce")

        def visit(scene):
            page.goto(base + "?scene=" + scene)
            page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme=="dark")

        for scene, key in (("buddy-caught","caught"), ("buddy-failure","failure"), ("buddy-night","night"),
                           ("buddy-friendship","friendship"), ("buddy-night-wild","night")):
            visit(scene)
            snapshot = game_snapshot(page)["state"]
            reaction = snapshot["buddyView"]["reaction"]
            assert reaction["key"] == key
            wild = scene.endswith("-wild")
            bubble = page.locator("#party-reaction" if wild else "#home-reaction")
            if wild:
                expect(bubble).to_be_hidden()
                page.get_by_role("button", name="동행의 말 듣기").press("Enter")
            expect(bubble).to_be_visible()
            expect(bubble).to_have_text(reaction["text"])
            expect(bubble).to_have_attribute("aria-live","polite")
            assert not bubble.evaluate("e=>e.getAnimations().length")
            line = bubble.locator("p")
            assert line.evaluate("e=>e.clientHeight<=2*parseFloat(getComputedStyle(e).lineHeight)+1")
            assert line.evaluate("e=>getComputedStyle(e).webkitLineClamp==='2'")
            art = page.locator("#buddy-idle-art" if wild else "#buddy-art")
            a, b = art.bounding_box(), bubble.bounding_box()
            assert b["y"] + b["height"] <= a["y"] + 1
            if scene=="buddy-caught":
                expect(page.locator("#buddy-art canvas")).to_be_visible()
                check_width(page)
                screenshot(page, "buddy-bubble-" + theme)
            if scene=="buddy-night" and width==360:
                # Exercise wrapping with the actual line in a narrower text column.
                line.evaluate("e=>e.style.maxWidth='7em'")
                assert line.evaluate("e=>e.clientHeight>1.5*parseFloat(getComputedStyle(e).lineHeight)")
                assert line.evaluate("e=>e.clientHeight<=2*parseFloat(getComputedStyle(e).lineHeight)+1")

        for index, name in enumerate(("처음 만난 사이","알아가는 중","친한 사이","단짝","최고의 파트너")):
            visit("tier-" + str(index))
            state = game_snapshot(page)["state"]
            member, tier = state["box"][state["buddy"]], state["buddyView"]["tier"]
            assert tier["name"] == name
            dialog = page.get_by_role("dialog")
            expect(dialog.locator(".tier-badge")).to_have_text(name)
            expect_member_meters(dialog, member)
            expect(dialog.locator(".tier-next")).to_have_text("최고 단계" if tier["next"] is None else f'다음 친밀도 단계까지 {tier["next"]-member["friendship"]}')
            if index==3:
                check_width(page)
                screenshot(page, "party-friendship-" + theme)
            dialog.press("Escape")
            if index==3:
                partner=state["box"][state["party"][1]]
                page.locator('#party [data-uid="'+partner["uid"]+'"]').first.press("Enter")
                expect(dialog.locator(".tier-badge")).to_have_text(partner["friendshipTier"]["name"])
                dialog.press("Escape")
            tabs.get_by_role("button", name="트레이너").press("Enter")
            expect(page.locator("#trainer-reaction")).to_have_text(state["buddyView"]["reaction"]["text"])
            expect(page.locator("#trainer-tier .tier-badge")).to_have_text(name)

        visit("report-this-week")
        report = page.locator("#report")
        expect(report).to_be_visible()
        expect(menu.get_by_role("button",name="주간 리포트")).to_have_attribute("aria-pressed","true")
        data = game_snapshot(page)["state"]["weeklyReport"]
        current, last = data["current"], data["previous"]
        assert current["totals"]["newDex"]>0 and current["totals"]["researchClaimed"]>0
        card = page.locator("#report-current")
        expect(card.get_by_role("heading", name=current["topTool"]["title"])).to_be_visible()
        for label, field in (("포획","catches"),("작업 성공","successes"),("야생 조우","encounters"),
                             ("새 도감","newDex"),("리서치 수령","researchClaimed"),("작업 실패","failures")):
            expect(card.get_by_text(label,exact=True).locator("+ dd")).to_have_text(f'{current["totals"][field]:,}')
        expect(card.locator(".week-best")).to_contain_text("✦ " + current["bestCatch"]["name"])
        expect_shiny_art(card.locator(".week-best img"), f'sprites/dex-shiny/{current["bestCatch"]["speciesId"]}.png')
        chips=card.locator(".week-types .type")
        expect(chips).to_have_count(3)
        assert {row["type"] for row in current["topTypes"]}=={"water","electric","fire"}
        assert set(chips.all_text_contents())=={"물","전기","불꽃"}
        expect(card.locator(".week-days li")).to_have_count(7)
        expect(card.locator(".week-days .active")).to_have_count(current["totals"]["activeDays"])
        expect(card.locator(".week-delta")).to_contain_text("직전 주 대비")
        expect(report.locator(".week-chart li")).to_have_count(8)
        expect(report.locator(".week-chart li i")).to_have_count(16)
        check_width(page)
        screenshot(page, "weekly-report-" + theme, full_page=True)
        report.locator(".week-history summary").press("Enter")
        table = report.get_by_role("table")
        expect(table).to_be_visible()
        expect(table.locator("tbody tr")).to_have_count(8)
        row = table.get_by_role("row",name=re.compile(last["week"]))
        expect(row.locator("td")).to_have_text([str(last["totals"]["catches"]), str(last["totals"]["successes"])])
        visit("report-last-week")
        expect(page.locator("#report-last-card")).to_be_visible()
        expect(page.locator("#report-last-card")).to_contain_text(last["topTool"]["title"])
        visit("report-empty")
        expect(page.locator("#report-current")).to_contain_text("이번 주 첫 기록을 기다려요")
        expect(page.locator("#report-previous")).to_be_hidden()
        expect(page.locator("#report .week-best")).to_have_count(0)
        check_width(page)

    for scene, kind in (("toast-friendship","friendship"), ("toast-pickup","pickup"),
                        ("toast-research-auto","research.auto"), ("toast-weekly","weekly")):
        # Start a new preview session with its own saved results.
        page.evaluate("sessionStorage.clear()")
        visit(scene)
        toast = page.locator("#event-toast")
        expect(toast).to_have_attribute("data-kind",kind)
        expect(toast).to_contain_text(game_snapshot(page)["state"]["lastResult"]["message"])
        if kind=="weekly":
            page.locator('#home [data-action="buddy-detail"]').press("Enter")
            expect(page.get_by_role("dialog").get_by_role("button",name="리포트 보기")).to_be_visible()
            toast.get_by_role("button",name="리포트 보기").press("Enter")
            expect(page.locator("#report")).to_be_visible()
            expect(page.locator("#report-previous summary")).to_be_focused()
            expect(page.locator("#report-last-card")).to_be_visible()
            page.reload()
            expect(page.locator("#home .hero-title")).to_be_visible()
            expect(toast).to_be_empty()

    visit("buddy-failure")
    page.emulate_media(reduced_motion="no-preference")
    expect(page.locator("#home-reaction p")).to_be_visible()
    assert game_snapshot(page)["state"]["lastResult"]["kind"]=="failure"
    expect(page.locator("#event-toast")).to_be_empty()
    page.evaluate("""() => {
      window.bubblePops=0;
      const slot=document.querySelector('#home-reaction'), animate=slot.animate;
      slot.animate=(...args)=>{window.bubblePops++;return animate.apply(slot,args)};
    }""")
    updated=page.evaluate("() => window.orca.plugin.request('fixture.done')")
    assert updated["state"]["lastResult"]["kind"]=="success"
    expect(page.locator("#home-reaction")).to_have_text(updated["state"]["buddyView"]["reaction"]["text"])
    expect(page.locator("#home .outcome")).to_have_count(0)
    expect(page.locator("#event-toast")).to_be_empty()
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(350)
    assert page.evaluate("window.bubblePops===1")
    print("PASS: Korean buddy reactions, tier progress, weekly cards and chart, keyboard toast navigation, and both panel themes.")


def check_friend_profiles(page, base):
    dialog = page.get_by_role("dialog")
    page.emulate_media(reduced_motion="reduce")
    for theme in ("light", "dark"):
        for width in (320, 360, 520):
            page.set_viewport_size({"width":width, "height":850})

            def visit(scene):
                page.goto(base + "?scene=mp-" + scene)
                page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")

            def capture(name):
                check_width(page)
                assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth")
                screenshot(page, "mp-" + name + "-" + theme + "-" + str(width))

            visit("friends")
            friend = page.get_by_role("button", name="솔바람 프로필 보기")
            friend.focus()
            friend.press("Enter")
            expect(dialog).to_be_visible()
            expect(dialog.get_by_role("heading", name="트레이너 프로필")).to_be_visible()
            expect(dialog.locator(".trainer-title.tier-bronze")).to_have_text("그린 빌더")
            expect(dialog.locator(".mp-profile-head")).to_contain_text("친구가 된 날")
            expect(dialog.locator(".mp-presence")).to_have_text("온라인")
            expect(dialog.locator(".trainer-portrait img")).to_be_visible()
            expect(dialog.locator(".mp-profile-badges")).to_contain_text("6/8")
            expect(dialog.locator(".mp-profile-badges div span")).to_have_count(8)
            expect(dialog.locator(".mp-profile-badges .earned")).to_have_count(6)
            for label, count in [("챔피언 승리","3회"), ("전설 격파","2명"), ("도감 포획","247종"),
                                 ("이로치 포획","8종"), ("업적 달성","14개"), ("어나니머스 승리","12회")]:
                expect(dialog.locator(".mp-profile-stats div").filter(has_text=label)).to_contain_text(count)
            party = dialog.locator(".mp-profile-party li")
            expect(party).to_have_count(6)
            for text in ("리자몽", "Lv.72", "동행", "이로치", "메가 가능"):
                expect(party.first).to_contain_text(text)
            expect(party.nth(1)).to_contain_text("코어의 모습")
            expect(dialog.locator(".mp-profile-party img")).to_have_count(6)
            expect(party.first.locator("source")).to_have_attribute("srcset", "../sprites/dex-shiny/6.png")
            page.wait_for_function("document.querySelector('.mp-profile-party img')?.currentSrc.endsWith('/sprites/dex-shiny/6.png')")
            expect(dialog.locator(".mp-totals")).to_contain_text("2승 2패 1무")
            expect(dialog.get_by_role("button", name="솔바람 · 교환 신청")).to_be_enabled()
            capture("profile")
            dialog.get_by_text("최근 10경기", exact=True).click()
            expect(dialog.locator(".mp-history li:visible")).to_have_count(10)
            page.keyboard.press("Escape")
            expect(friend).to_be_focused()
            screenshot(page, f"mp-tiered-friends-{theme}-{width}")
            sender = page.get_by_role("button", name="봄꽃 프로필 보기")
            sender.click()
            expect(dialog.locator(".trainer-title.tier-rainbow")).to_have_text("관동 박사")
            expect(dialog).to_contain_text("요청을 받은 날")
            expect(dialog).to_contain_text("친구가 되면")
            expect(dialog.locator('[data-action="mp-challenge"]')).to_have_count(0)
            page.keyboard.press("Escape")
            visit("profile-fallback")
            expect(dialog.get_by_text("아직 공개된 정보가 없어요.", exact=True)).to_have_count(2)
            expect(dialog.locator(".mp-profile-head")).to_contain_text("여울")
            expect(dialog.locator(".mp-presence")).to_have_text("오프라인")
            expect(dialog.locator(".trainer-title")).to_have_class("trainer-title")
            expect(dialog.locator('[data-action="mp-challenge"]')).to_be_disabled()
            expect(dialog.locator('[data-action="mp-invite-trade"]')).to_be_disabled()
            expect(dialog).to_contain_text("아직 함께한 배틀이 없어요.")
            capture("profile-fallback")
            visit("profile")
            if theme == "light":
                dialog.get_by_role("button", name="솔바람 · 대전 신청").click()
                expect(dialog.get_by_role("heading", name="대전 규칙")).to_be_visible()
            else:
                dialog.get_by_role("button", name="솔바람 · 교환 신청").click()
                expect(page.locator(".mp-invite")).to_contain_text("수락 대기 중")
    print("PASS: Friend and request profiles, keyboard focus, six public party slots, fallback, records and invites at 320/360/520px in both themes.")


def check_friend_megas(page, base):
    board = page.locator("#battle")
    field = board.locator(".battle-field")
    def shot(locator, name):
        if SHOTS:
            directory = SHOTS / "friend-mega"
            directory.mkdir(parents=True, exist_ok=True)
            locator.screenshot(path=directory / (name + ".png"), animations="allow")
    def artwork(side, tail):
        page.wait_for_function("""([side,tail]) => {
          const img=document.querySelector('#battle .fighter-art.'+side+' img');
          return img?.currentSrc.endsWith(tail) && img.complete && img.naturalWidth>0;
        }""", arg=[side, tail])
    for theme in ("light", "dark"):
        page.set_viewport_size({"width": 390 if theme=="light" else 320, "height": 840})
        for motion in ("normal", "reduced"):
            page.emulate_media(reduced_motion="reduce" if motion=="reduced" else "no-preference")
            for shiny in (True, False):
                page.goto(base+"?scene=mp-mega"+("&shiny" if shiny else ""))
                page.evaluate("dark=>document.documentElement.classList.toggle('dark',dark)",theme=="dark")
                choices = board.get_by_role("group",name="이번 턴 메가진화")
                button = choices.locator('[data-stone="x"]')
                expect(button).to_be_enabled(timeout=15000)
                expect(choices.locator('[data-stone="y"]')).to_be_enabled()
                poster = "-still" if motion=="reduced" else ""
                artwork("ally",f"/battle-back{'-shiny' if shiny else ''}/6{poster}.webp")
                shot(field,f"{'shiny' if shiny else 'regular'}-{motion}-{theme}")
                if shiny:
                    continue
                button.click()
                expect(button).to_have_attribute("aria-pressed","true")
                expect(board.locator('[data-move="dragon"]')).to_be_enabled()
                if motion=="reduced":
                    shot(board,f"choices-{theme}")
                board.locator('[data-action="battle-guard"]').click()
                expect(board.get_by_role("button",name="메가진화 사용 완료")).to_be_disabled(timeout=15000)
                expect(board.locator(".fighter-plate.ally strong")).to_contain_text("메가리자몽X")
                expect(board.locator(".fighter-plate.foe strong")).to_contain_text("메가루카리오Z")
                artwork("ally",f"/mega/back/normal/6-x{poster}.webp")
                artwork("foe",f"/mega/normal/10310{poster}.webp")
                check_width(page)
                shot(board,f"mega-{motion}-{theme}")
                if motion=="reduced":
                    board.locator('[data-action="mp-forfeit"]').click()
                    page.locator('[data-action="mp-end"]').click()
                    expect(board.locator(".mp-mega-history li")).to_have_count(2)
                    page.evaluate("navigate('multiplayer')")
                    page.locator('[data-action="mp-records"][data-uid="trainer-sol"]').click()
                    rows = page.locator("#detail .mp-mega-history li")
                    expect(rows).to_have_count(2)
                    expect(rows.first).to_contain_text("메가리자몽X")
                    expect(rows.last).to_contain_text("메가루카리오Z")
                    expect(rows.first).to_contain_text("특성")
    check_friend_mega_ko(page,base)
    print("PASS: Friend Mega choices, both evolutions, final-turn playback, history, and rear-facing artwork in both motion settings and themes.")

def check_friend_mega_ko(page, base):
    board = page.locator("#battle")
    page.emulate_media(reduced_motion="no-preference")
    page.goto(base+"?scene=mp-mega")
    expect(board.locator('[data-stone="x"]')).to_be_enabled(timeout=15000)
    page.evaluate("""()=>{
      window.seenMegaFlash=false;
      new MutationObserver(changes=>{
        if(changes.some(c=>[...c.addedNodes].some(n=>n.nodeType===1 && (n.matches('.fx-mega') || n.querySelector('.fx-mega')))))
          window.seenMegaFlash=true;
      }).observe(document.getElementById('battle'),{childList:true,subtree:true});
      return orca.plugin.request('fixture.mp',{event:'mega-ko'});
    }""")
    expect(board.locator(".battle-result")).to_contain_text("승리",timeout=18000)
    assert page.evaluate("window.seenMegaFlash"), "The end frame interrupted the final Mega Evolution"
    expect(board.locator(".mp-mega-history li")).to_have_count(2)

def check_hall(page, base):
    for theme, width in (("light", 390), ("dark", 320)):
        page.set_viewport_size({"width": width, "height": 800})
        page.emulate_media(reduced_motion="reduce")
        def visit(scene):
            page.goto(base + "?scene=mp-hall-" + scene)
            page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
        def shot(name, selector):
            target = page.locator(selector)
            expect(target).to_be_visible()
            check_width(page)
            if SHOTS:
                SHOTS.mkdir(parents=True, exist_ok=True)
                target.screenshot(path=SHOTS / f"hall-{name}-{theme}.png", animations="disabled")
        visit("champion")
        page.get_by_role("button", name="전당 등록", exact=True).click()
        party = page.locator('#detail .mp-profile-party')
        expect(party.locator("li")).to_have_count(6)
        gap = party.evaluate("el => el.nextElementSibling.getBoundingClientRect().top - el.getBoundingClientRect().bottom")
        assert gap >= 8, f"Hall registration copy is only {gap}px below the party"
        shot("registration", "#detail")
        page.get_by_role("button", name="전당 등록하기").click()
        expect(page.locator("#detail")).not_to_be_visible()
        page.evaluate("navigate('multiplayer')")
        page.locator('[data-section="profile"]').click()
        expect(page.locator(".hall-card")).to_contain_text("방어 0승 0패")
        visit("list")
        page.locator('[data-action="mp-peer"][data-uid="trainer-sol"]').first.click()
        expect(page.locator("#detail .hall-card")).to_contain_text("방어 3승 1패")
        dialog=page.locator("#detail")
        dialog.get_by_role("button", name="솔바람 파티에 도전하기").click()
        expect(page.get_by_role("heading", name="출전 팀 선택")).to_be_visible()
        assert game_snapshot(page)["battle"] is None
        page.get_by_role("button", name="목록으로", exact=True).click()
        expect(dialog.locator(".hall-card")).to_be_visible()
        dialog.get_by_role("button", name="닫기", exact=True).click()
        page.locator('[data-section="hall"]').click()
        cards=page.locator("#mp-content .hall-card")
        expect(cards).to_have_count(2)
        expect(cards.first).to_contain_text("솔바람")
        levels = ["Lv.72", "Lv.69", "Lv.66", "Lv.63", "Lv.60", "Lv.57"]
        expect(cards.first.locator(".mp-profile-party small").filter(has_text="Lv.")).to_have_text(levels)
        expect(page.locator("#mp-content")).to_contain_text("내 포켓몬은 현재 레벨로 출전해요.")
        shot("list", "#mp-content")
        state = game_snapshot(page)["state"]
        cards.first.get_by_role("button", name="도전하기").click()
        board=page.locator("#battle")
        expect(board.get_by_role("heading", name="출전 팀 선택")).to_be_visible()
        expect(board.locator(".hall-team-preview")).to_contain_text("솔바람")
        expect(board.locator(".hall-team-preview")).to_contain_text("그린 빌더")
        expect(board.locator(".hall-team-preview .mp-profile-party small").filter(has_text="Lv.")).to_have_text(levels)
        expect(board.locator(".battle-stakes")).to_contain_text("각 파티에 처음 이기면 120P")
        assert game_snapshot(page)["battle"] is None
        chosen=board.locator('.team-choice[aria-pressed="true"]')
        assert chosen.evaluate_all("es=>es.map(e=>e.dataset.uid)")==state["party"][:3]
        for choice in chosen.all()[::-1]:
            choice.click()
        start=board.get_by_role("button",name="배틀 시작")
        expect(start).to_be_disabled()
        order=[state["party"][i] for i in [3,0,2]]
        for i,uid in enumerate(order):
            choice=board.locator(f'.team-choice[data-uid="{uid}"]')
            choice.press("Enter")
            expect(choice.locator("b")).to_have_text(str(i+1))
            expect(choice).to_contain_text(f'Lv. {state["box"][uid]["level"]}')
        shot("picker", "#battle")
        start.press("Enter")
        expect(board.locator(".hall-picked li")).to_have_count(3)
        revealed = game_snapshot(page)["battle"]["defenders"]
        expect(board.locator(".hall-picked li strong")).to_have_text([p["name"] for p in revealed])
        expect(page.locator("#battle .fighter-plate.foe")).to_contain_text(f'Lv.{revealed[0]["level"]}')
        assert all("Lv."+str(p["level"]) in levels for p in revealed)
        expect(page.locator("#battle .fighter-plate.ally")).to_contain_text(f'Lv.{state["box"][order[0]]["level"]}')
        assert [p["uid"] for p in game_snapshot(page)["battle"]["members"]]==order
        page.locator('[data-action="battle-guard"]').first.click()
        expect(page.locator('#battle [data-action="battle-guard"]')).to_contain_text("1회 남음")
        assert game_snapshot(page)["battle"]["phase"] == "turn"
        shot("battle", "#battle")
        visit("notice")
        expect(page.locator(".hall-notice")).to_contain_text("새 도전 2건 · 1승 1패")
        shot("defense", ".hall-notice")
        page.locator(".hall-notice button").click()
        expect(page.locator(".hall-notice")).to_have_count(0)
    print("PASS: Hall registration, friends-first discovery, local battle and defense receipts in both themes.")

def check_league_roster(page, base):
    def shot(locator, name):
        check_width(page)
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            locator.screenshot(path=SHOTS / (name + ".png"), animations="disabled")
    for width, theme in [(390, "light"), (320, "dark")]:
        page.set_viewport_size({"width": width, "height": 800})
        page.goto(base + "?scene=battle&league=1")
        page.evaluate("dark => document.documentElement.classList.toggle('dark',dark)", theme == "dark")
        page.locator('.tabs [data-nav="battle"]').click()
        run = page.locator("#league-run")
        expect(run).to_contain_text("리그 도전 중 · 2/5 연승")
        expect(run.locator(".league-run-card li")).to_have_count(len(game_snapshot(page)["state"]["party"]))
        shot(run, f"league-arena-{theme}-{width}")
        page.locator('.tabs [data-nav="party"]').click()
        banner = page.locator(".league-party-banner")
        expect(banner).to_contain_text("리그 도전 중 · 파티 잠김")
        shot(page.locator("#party-roster"), f"league-party-{theme}-{width}")
        page.locator("#party-roster .member").first.click()
        expect(page.get_by_role("button", name="보관함으로 보내기")).to_be_disabled()
        page.keyboard.press("Escape")
        banner.get_by_role("button").click()
        run.get_by_role("button", name="리그 포기").click()
        dialog = page.get_by_role("dialog")
        expect(dialog).to_contain_text("현재 연승 기록이 초기화")
        shot(dialog, f"league-forfeit-{theme}-{width}")
        dialog.get_by_role("button", name="취소").click()
        expect(run).to_contain_text("2/5 연승")
        run.get_by_role("button", name="리그 포기").click()
        dialog.get_by_role("button", name="리그 포기").click()
        expect(run.locator(".league-run-card")).to_have_count(0)
        expect(run).to_contain_text("0 / 5 연승")


def check_arena_hall(page, base):
    hall = page.get_by_role("region", name="명예의 전당")
    battle_tab = page.locator('.tabs [data-nav="battle"]')
    calls = []
    def observe(req):
        if req.method == "POST" and "/fixture/" in req.url:
            calls.append(req.post_data_json["name"])
    def visit(scene, width, theme):
        page.set_viewport_size({"width": width, "height": 800})
        page.emulate_media(reduced_motion="reduce")
        page.goto(base + "?scene=mp-" + scene)
        page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
        battle_tab.click()
    def shot(name):
        check_width(page)
        if SHOTS:
            folder = SHOTS / "arena-hall"
            folder.mkdir(parents=True, exist_ok=True)
            hall.screenshot(path=folder / (name + ".png"), animations="disabled")
    page.on("request", observe)
    try:
        for width, theme in [(390, "light"), (320, "dark")]:
            calls.clear()
            visit("hall-arena", width, theme)
            expect(hall.locator("xpath=preceding-sibling::*[1]")).to_contain_text("사천왕과 챔피언")
            expect(hall.locator("xpath=following-sibling::*[1]")).to_contain_text("전설의 트레이너")
            spotlight = hall.locator(".hall-spotlight")
            expect(spotlight.get_by_role("button", name="봄꽃 파티에 도전하기")).to_be_enabled()
            expect(spotlight).to_contain_text("관동 박사")
            expect(spotlight).to_contain_text("방어 12승 3패")
            expect(spotlight.locator(".trainer-portrait img")).to_be_visible()
            expect(spotlight.locator(".mp-profile-party img")).to_have_count(6)
            expect(spotlight.locator(".mp-profile-party small").filter(has_text="Lv.")).to_have_text(["Lv.72", "Lv.69", "Lv.66", "Lv.63", "Lv.60", "Lv.57"])
            expect(hall.locator(".hall-own")).to_contain_text("방어 4승 3패")
            podium = hall.get_by_role("button", name=re.compile("전당 랭킹 전체 보기"))
            places = podium.locator(".hall-place")
            expect(places).to_have_count(3)
            expect(places.first.locator(".hall-podium-party img")).to_have_count(6)
            first, second, third = places.locator("b").evaluate_all("es=>es.map(e=>[e.offsetLeft,e.offsetHeight])")
            assert second[0] < first[0] < third[0] and first[1] > second[1] > third[1]
            shot(f"signed-in-{theme}-{width}")
            podium.focus()
            page.evaluate("renderBattle()")
            expect(podium).to_be_focused()
            daily_reads = ("hall.today", "hall.ranking", "hall.entry")
            assert all(calls.count(name) == 1 for name in daily_reads)
            podium.press("Enter")
            ranking = page.get_by_role("tab", name="랭킹", exact=True)
            expect(ranking).to_have_attribute("aria-selected", "true")
            expect(page.locator("#hall-results .hall-card")).to_have_count(8)
            page.locator("#hall-results .hall-card").first.get_by_role("button",name="도전하기").click()
            expect(page.get_by_role("heading", name="출전 팀 선택")).to_be_visible()
            page.get_by_role("button", name="목록으로", exact=True).click()
            expect(ranking).to_have_attribute("aria-selected", "true")
            battle_tab.click()
            hall.get_by_role("button", name="명예의 전당 전체 보기").press("Enter")
            expect(ranking).to_have_attribute("aria-selected", "true")
            page.get_by_role("tab", name="오늘의 도전자").click()
            expect(page.locator("#hall-results .hall-card")).to_have_count(3)
            battle_tab.click()
            assert all(calls.count(name) == 1 for name in daily_reads)
            page.evaluate("() => { const now=Date.now(); Date.now=()=>now+86400000; }")
            page.wait_for_function("() => document.querySelector('#arena-hall')?.dataset.day===hallToday()")
            expect(spotlight).to_be_visible()
            assert all(calls.count(name) == 2 for name in daily_reads)

        for scene in ("account", "verify", "offline", "active"):
            calls.clear()
            visit(scene, 320, "dark")
            account = hall.get_by_role("button", name=re.compile("멀티플레이 계정 보기"))
            expect(account).to_be_visible()
            expect(hall.locator(".hall-silhouette")).to_be_visible()
            expect(hall.locator(".hall-spotlight")).to_have_count(0)
            if scene == "account":
                shot("locked-dark-320")
                account.press("Enter")
                expect(page.locator("#mp-login")).to_be_visible()
            assert not any(name.startswith("hall.") for name in calls), calls

        visit("hall-empty", 320, "light")
        expect(hall).to_contain_text("오늘은 도전할 파티가 아직 없어요.")
        expect(hall).to_contain_text("방어 5회 이상인 파티가 아직 없어요.")
        expect(hall).to_contain_text("리그를 우승하면 우승 파티를 전당에 올릴 수 있어요.")

        pending = []
        def delay_today(route):
            if route.request.post_data_json["name"] == "hall.today" and not pending:
                pending.append(route)
            else:
                route.continue_()
        page.route("**/fixture/*", delay_today)
        try:
            visit("hall-list", 320, "light")
            expect(hall.get_by_role("status")).to_contain_text("불러오는 중")
            pending[0].fulfill(status=503, body="전당 조회 실패")
            retry = hall.get_by_role("button", name="다시 시도")
            expect(retry).to_be_visible()
            before = calls.count("hall.today")
            page.evaluate("renderBattle()")
            assert calls.count("hall.today") == before
            retry.press("Enter")
            challenge = hall.get_by_role("button", name="솔바람 파티에 도전하기")
            expect(challenge).to_be_enabled()
            expect(hall.get_by_role("button", name="명예의 전당 전체 보기")).to_be_focused()
            assert calls.count("hall.today") == before + 1
        finally:
            page.unroute("**/fixture/*", delay_today)
        challenge.press("Enter")
        start=page.locator("#battle").get_by_role("button",name="배틀 시작")
        expect(start).to_be_enabled()
        page.evaluate("window.orca.plugin.request('fixture.mp',{event:'hall-reregister'})")
        start.click()
        expect(page.locator("#event-toast")).to_contain_text("전당 등록이 바뀌었어요")
        expect(page.locator(".hall-team-preview")).to_contain_text("Lv.73")
        assert game_snapshot(page)["battle"] is None
        start.click()
        expect(page.locator('#battle [data-action="battle-guard"]').first).to_be_visible()
        assert game_snapshot(page)["battle"]["opponentName"] == "솔바람"
        page.evaluate("""async () => {
            const req=window.orca.plugin.request;
            let {battle}=await req('game.get');
            for (let i=0; i<150 && ['turn','intro'].includes(battle.phase); i++)
                ({battle}=await req('game.action',{type:'battle.act',id:battle.id,seq:battle.seq,action:{type:'auto'}}));
        }""")
        page.get_by_role("button", name="결과 닫기").click()
        expect(challenge).to_be_enabled()
        assert calls.count("hall.today") == before + 2

        visit("hall-champion", 320, "light")
        page.get_by_role("button", name="결과 닫기").click()
        register = hall.get_by_role("button", name="전당 등록", exact=True)
        expect(register).to_be_visible()
        before = calls.count("hall.today")
        register.click()
        page.get_by_role("button", name="전당 등록하기").click()
        expect(hall.locator(".hall-own")).to_contain_text("방어 0승 0패")
        assert calls.count("hall.today") == before + 1
    finally:
        page.remove_listener("request", observe)
    print("PASS: Arena Hall spotlight, podium, daily cache, registration, battle results, offline locks and retry at 320–390px.")

def check_hall_discovery(page, base):
    calls=[]
    def observe(req):
        if req.method=="POST" and "/fixture/" in req.url:
            calls.append(req.post_data_json["name"])
    page.on("request",observe)
    try:
        for theme in ("light","dark"):
            def visit(scene,width):
                page.set_viewport_size({"width":width,"height":780})
                page.emulate_media(reduced_motion="reduce" if theme=="light" else "no-preference")
                page.goto(base+"?scene=mp-hall-"+scene)
                page.evaluate("d=>document.documentElement.classList.toggle('dark',d)",theme=="dark")
                page.locator('[data-section="hall"]').click()
            def shot(name):
                check_width(page)
                if SHOTS:
                    folder=SHOTS/"hall-discovery"
                    folder.mkdir(parents=True,exist_ok=True)
                    page.screenshot(path=folder/f"{name}-{theme}.png",animations="disabled")
            visit("discovery",390)
            tabs=page.get_by_role("tablist",name="전당 탐색")
            results=page.get_by_role("tabpanel")
            cards=results.locator(".hall-card")
            def select(name):
                tab=tabs.get_by_role("tab",name=name,exact=True)
                tab.click()
                expect(tab).to_have_attribute("aria-selected","true")
                expect(results).to_have_attribute("aria-busy","false")
                assert tabs.locator('[tabindex="0"]').count()==1
                return tab
            expect(cards.first).to_contain_text("솔바람")
            card_shape="e=>[getComputedStyle(e).padding,getComputedStyle(e).borderRadius]"
            entry_shape=cards.first.evaluate(card_shape)
            shot("friends")
            select("오늘의 도전자")
            expect(cards).to_have_count(3)
            expect(cards.first).to_contain_text("비슷한 전력")
            expect(results.get_by_text("비슷한 전력",exact=True)).to_have_count(1)
            shot("today")
            select("랭킹")
            expect(cards).to_have_count(8)
            expect(cards.first).to_contain_text("1위")
            expect(cards.first).to_contain_text("승률 80%")
            shot("ranking")
            results.get_by_role("button",name="더 보기").click()
            expect(cards).to_have_count(10)
            expect(cards.last).to_contain_text("10위")
            select("최근")
            expect(cards).to_have_count(8)
            shot("recent")
            count=calls.count("hall.today")
            select("오늘의 도전자")
            assert calls.count("hall.today")==count
            page.get_by_role("button",name="새로고침",exact=True).click()
            expect(cards).to_have_count(3)
            assert calls.count("hall.today")==count+1
            page.set_viewport_size({"width":300,"height":760})
            selected=select("친구")
            selected.press("End")
            last=tabs.get_by_role("tab",name="최근",exact=True)
            expect(last).to_be_focused()
            expect(last).to_have_attribute("aria-selected","true")
            assert page.locator("#mp-menu button").evaluate_all("buttons=>buttons.every(b=>b.scrollWidth<=b.clientWidth+1)")
            assert tabs.evaluate("e=>e.scrollWidth>e.clientWidth && e.scrollLeft>0")
            def inset(tab):
                return tab.evaluate("""b=>{
                    const list=b.parentElement.getBoundingClientRect(), box=b.getBoundingClientRect();
                    return Math.min(box.left-list.left,list.right-box.right);
                }""")
            assert inset(last)>=7
            # The pointer stays over another tab when keyboard navigation scrolls the strip.
            hover=tabs.get_by_role("tab",name="오늘의 도전자")
            x,y=hover.evaluate("""b=>{
                const box=b.getBoundingClientRect(), strip=b.parentElement.getBoundingClientRect();
                return [(Math.max(box.left,strip.left)+Math.min(box.right,strip.right))/2,box.top+box.height/2];
            }""")
            page.mouse.move(x,y)
            assert hover.evaluate("b=>b.matches(':hover')")
            styles=tabs.get_by_role("tab").evaluate_all("""buttons=>buttons.map(b=>{
                const css=getComputedStyle(b);
                return {selected:b.getAttribute('aria-selected')==='true',fill:css.backgroundColor,line:css.borderBottomColor};
            })""")
            clear="rgba(0, 0, 0, 0)"
            assert all(s["fill"]==clear and (s["line"]!=clear)==s["selected"] for s in styles), styles
            assert last.evaluate("""b=>{
                const css=getComputedStyle(b);
                return b.matches(':focus-visible') && css.outlineStyle!=='none' &&
                    parseFloat(css.outlineWidth)>0 && parseFloat(css.outlineOffset)+parseFloat(css.outlineWidth)<=0;
            }""")
            shot("narrow")
            last.press("ArrowRight")
            expect(tabs.get_by_role("tab",name="친구",exact=True)).to_be_focused()
            assert inset(tabs.get_by_role("tab",name="친구",exact=True))>=7
            visit("empty",390)
            for tab,message in [("친구","아직 등록된 친구 파티가 없어요."),("오늘의 도전자","오늘은 도전할 파티가 아직 없어요."),
                                ("최근","최근 등록된 우승 파티가 없어요."),("랭킹","방어 5회 이상인 파티가 아직 없어요.")]:
                select(tab)
                empty=results.get_by_role("status")
                expect(empty).to_have_text(message)
                assert empty.evaluate(card_shape)==entry_shape
                expect(empty).to_have_css("text-align","center")
                expect(empty).to_have_css("font-size",page.locator("body").evaluate("e=>getComputedStyle(e).fontSize"))
                if tab=="랭킹":
                    shot("empty-ranking")
    finally:
        page.remove_listener("request",observe)
    print("PASS: Hall discovery tabs, cache and refresh, paged rankings and keyboard horizontal scrolling at 300px in both themes.")

def check_trade_animation(page, base):
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    page.clock.install(time=now)
    page.clock.pause_at(now + timedelta(seconds=1))
    page.set_viewport_size({"width": 390, "height": 760})
    scene = page.locator(".mp-trade-scene")
    result = page.locator(".mp-trade-result")
    confirm = page.locator('[data-action="mp-confirm-trade"]')

    def seek(ms):
        scene.evaluate("(s,ms)=>s.getAnimations({subtree:true}).forEach(a=>{a.pause();a.currentTime=ms})", ms)

    def shot(name):
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            page.locator("#multiplayer").screenshot(path=SHOTS / f"trade-{name}.png", animations="allow")

    def begin(query, reduced=False):
        page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
        page.goto(base + "?scene=mp-trade&" + query)
        expect(confirm).to_be_enabled()
        page.evaluate("async()=>{await refreshMultiplayer();await mp.directoryJob}")
        confirm.press("Enter")
        if "deferReceipt" in query:
            expect(result).to_be_visible()
            expect(result).to_contain_text("교환이 확정됐어요")
            expect(scene).to_have_count(0)
            page.evaluate("orca.plugin.request('fixture.mp',{event:'apply-receipt'})")
        expect(scene).to_be_visible()
        expect(result).to_be_hidden()

    begin("sendBall=ultraBall&receiveBall=quickBall&noEvolution&deferReceipt")
    expect(scene).to_have_attribute("data-phase", "recall")
    expect(scene.locator(".outgoing .ultraBall")).to_have_count(1)
    expect(scene.locator(".incoming .quickBall")).to_have_count(1)
    page.clock.run_for(950)
    expect(scene).to_have_attribute("data-phase", "cross")
    def ball_x(side):
        return scene.locator(f".{side} .pokeball").bounding_box()["x"]
    seek(0)
    assert ball_x("outgoing") < ball_x("incoming")
    seek(1100)
    assert ball_x("incoming") < ball_x("outgoing")
    seek(500)
    check_width(page)
    shot("crossing")
    page.evaluate("document.documentElement.classList.add('dark')")
    shot("crossing-dark")
    # A worker refresh, including a game snapshot, preserves the running scene.
    old_scene = scene.element_handle()
    page.evaluate("async()=>{await refreshMultiplayer();await refresh()}")
    assert old_scene.evaluate("s=>s.isConnected")
    page.clock.run_for(1100)
    expect(scene).to_have_attribute("data-phase", "arrival")
    expect(scene.locator(".mp-arrival img")).to_have_attribute("data-sprite", "147")
    expect(scene.locator(".mp-opening .quickBall")).to_have_count(2)
    expect(scene.locator(".shiny-fx")).to_have_count(0)
    seek(850)
    page.evaluate("document.documentElement.classList.remove('dark')")
    shot("received")
    page.clock.run_for(1400)
    expect(result).to_be_visible()
    expect(scene).to_have_count(0)
    # Exercise Orca's durable marker even in a fresh frame storage session.
    page.evaluate("sessionStorage.clear()")
    page.reload()
    expect(result).to_be_visible()
    expect(scene).to_have_count(0)

    begin("shiny&sendBall=ball&receiveBall=masterBall&images=data")
    page.clock.run_for(2050)
    expect(scene.locator(".mp-arrival .shiny-fx i")).to_have_count(8)
    expect(scene.locator(".mp-opening .masterBall")).to_have_count(2)
    expect_shiny_art(scene.locator(".mp-arrival img"), "sprites/dex-shiny/366.png")
    seek(460)
    shot("shiny")
    page.clock.run_for(1400)
    expect(scene.locator(".evolution-scene")).to_be_visible()
    expect(scene.locator(".evolution-before")).to_have_attribute("data-sprite", "366")
    expect(scene.locator(".evolution-after")).to_have_attribute("data-sprite", re.compile("367|368"))
    seek(1380)
    shot("evolution")
    scene.get_by_role("button", name="건너뛰기").press("Enter")
    expect(result).to_be_visible()
    expect(result.get_by_role("button")).to_be_focused()
    page.clock.run_for(3000)
    expect(page.locator(".evolution-scene")).to_have_count(0)

    page.set_viewport_size({"width": 320, "height": 720})
    begin("shiny&receiveBall=greatBall", reduced=True)
    expect(scene).to_have_attribute("data-phase", "fade")
    expect(scene.locator(".mp-traveler").first).to_be_hidden()
    expect(scene.locator(".shiny-fx i")).to_have_count(0)
    expect(scene.locator(".mp-arrival")).to_have_css("animation-name", "mp-trade-fade")
    seek(210)
    check_width(page)
    shot("reduced")
    scene.locator(".mp-transfer").evaluate("s=>s.click()")
    expect(result).to_be_visible()
    page.clock.run_for(3200)
    expect(page.locator(".evolution-scene")).to_have_count(0)
    print("PASS: Trade recall, crossing, release, shiny stars, evolution, skip, reduced motion and once-only playback.")


def check_multiplayer(page, base):
    scenarios = 0
    for theme, width in (("light", 320), ("dark", 320), ("dark", 360)):
        page.set_viewport_size({"width": width, "height": 780})
        page.emulate_media(reduced_motion="reduce")

        def visit(scene):
            page.goto(base + "?scene=mp-" + scene)
            page.evaluate("dark => document.documentElement.classList.toggle('dark', dark)", theme == "dark")
            expect(page.locator(".tabs button")).to_have_count(5)

        def shot(name, selector):
            nonlocal scenarios
            target = page.locator(selector)
            expect(target).to_be_visible()
            check_width(page)
            if SHOTS:
                SHOTS.mkdir(parents=True, exist_ok=True)
                target.screenshot(path=SHOTS / f"mp-{name}-{theme}-{width}.png", animations="disabled")
            scenarios += 1

        def act(action, scope=None):
            return (scope if scope is not None else page).locator(f'button[data-action="mp-{action}"]')

        def frame(event, **extra):
            page.evaluate("payload => orca.plugin.request('fixture.mp', payload)", {"event": event, **extra})

        def deadline(selector, seconds):
            remaining = page.locator(selector).evaluate("node => Number(node.dataset.deadline) - Date.now()")
            assert 0 < remaining <= 1000 * seconds, remaining

        def same_row(buttons):
            boxes = [button.bounding_box() for button in buttons.all()]
            assert len(boxes) >= 2 and all(boxes)
            assert max(box["y"] for box in boxes) - min(box["y"] for box in boxes) <= 1, boxes
            assert all(0 <= box["x"] and box["x"] + box["width"] <= width for box in boxes), boxes

        visit("account")
        email, password = page.get_by_label("이메일", exact=True), page.get_by_label("비밀번호", exact=True)
        shot("account", "#multiplayer")
        email.fill("player@example.test")
        password.fill("invalid")
        page.get_by_role("button", name="로그인", exact=True).click()
        expect(page.locator("#event-toast")).to_have_text("이메일 또는 비밀번호를 확인해 주세요.")
        password.fill("preview-password")
        page.get_by_role("button", name="가입하기").click()
        expect(act("verify")).to_be_visible()
        shot("verify", "#multiplayer")
        act("verify").click()
        expect(page.locator("#event-toast")).to_contain_text("다시 보냈어요")
        act("verified").click()
        page.get_by_label("트레이너 이름").fill("단풍")
        page.get_by_role("button", name="등록하기").click()
        act("section").filter(has_text="내 프로필").click()
        expect(act("section").filter(has_text="내 프로필")).to_have_attribute("aria-pressed", "true")
        job = page.get_by_role("combobox", name="직업", exact=True)
        expect(job.locator("option")).to_have_count(36)
        job.select_option("backend")
        page.locator('[data-action="mp-look"][data-variant="2"]').click()
        expect(page.locator('.mp-look[aria-pressed=true] img')).to_have_attribute("src", re.compile(r"backend/v2-idle.png$"))
        greeting = page.locator('#mp-profile [name=greeting]')
        greeting.fill("가" * 31)
        expect(greeting).to_have_value("가" * 30)
        expect(page.locator('[data-count=greeting]')).to_have_text("30/30")
        greeting.fill("마지막까지 즐겁게!")
        page.get_by_label("트레이너 이름").fill("가을")
        page.get_by_role("button", name="프로필 저장").click()
        expect(page.locator("#event-toast")).to_contain_text("저장했어요")
        expect(greeting).to_have_value("마지막까지 즐겁게!")
        expect(page.locator(".mp-account-bar strong")).to_have_text("가을")
        shot("own-profile", "#multiplayer")
        act("copy").click()
        expect(page.locator("#event-toast")).to_contain_text("친구 코드")
        page.locator('#multiplayer [data-nav="battle"]').click()
        page.locator(".friends-entry").click()
        expect(page.locator(".mp-directory")).to_be_visible()
        act("signout").click()
        email.fill("player@example.test")
        password.fill("preview-password")
        page.get_by_role("button", name="로그인", exact=True).click()
        expect(act("signout")).to_be_visible()

        visit("friends")
        page.get_by_label("친구 코드", exact=True).fill("ABCD-EFGH")
        find = page.get_by_role("button", name="친구 찾기")
        find.click()
        expect(page.locator("#detail")).to_contain_text("가을빛 님에게 친구 요청을 보낼까요?")
        page.keyboard.press("Escape")
        assert not page.evaluate("() => orca.plugin.request('fixture.mp', {})").get("requestSent")
        find.click()
        page.get_by_role("button", name="친구 요청 보내기").click()
        expect(page.locator("#event-toast")).to_contain_text("친구 요청을 보냈어요")
        expect(act("challenge").last).to_be_disabled()
        expect(act("challenge").first).to_be_enabled()
        for name in ("솔바람", "여울", "봄꽃"):
            expect(page.locator(".mp-list").get_by_text(name, exact=True)).to_be_visible()
        expect(page.locator(".mp-list li").filter(has_text="솔바람").locator(".trainer-title")).to_have_text("그린 빌더")
        expect(page.locator(".mp-list li").filter(has_text="봄꽃").locator(".trainer-title")).to_have_text("관동 박사")
        expect(page.locator(".mp-list .trainer-title.tier-bronze")).to_have_text("그린 빌더")
        expect(page.locator(".mp-list .trainer-title.tier-rainbow")).to_have_text("관동 박사")
        expect(page.locator(".mp-list .trainer-title:not([class*='tier-'])")).to_have_text("옛 칭호")
        expect(page.locator("#mp-content")).not_to_contain_text("trainer-")
        expect(page.locator(".mp-list .trainer-portrait img")).to_have_count(3)
        for row in page.locator(".mp-list li").filter(has=act("challenge")).all():
            same_row(row.locator(".mp-row-actions button"))
            expect(row.get_by_role("button", name=re.compile("교환 신청"))).to_have_count(1)
            expect(row.get_by_role("button", name=re.compile("전적"))).to_have_count(1)
        expect(act("invite-trade").last).to_be_disabled()
        expect(act("records").last).to_be_enabled()
        account = page.locator(".mp-account-bar")
        own_title = account.locator(".trainer-title")
        expect(account.locator("strong")).to_have_text("단풍")
        expect(own_title).to_have_text("주니어 개발자")
        expect(own_title).to_have_class(re.compile("tier-bronze"))
        expect(account.locator(".mp-presence")).to_have_text("온라인")
        title_box = own_title.bounding_box()
        logout_box = account.get_by_role("button", name="로그아웃").bounding_box()
        assert title_box and logout_box and title_box["x"] + title_box["width"] <= logout_box["x"]
        assert logout_box["x"] + logout_box["width"] <= width
        shot("friends", "#multiplayer")
        if theme=="light":
            page.locator('.tabs [data-nav="trainer"]').click()
            page.get_by_role("button",name="업적",exact=True).click()
            page.get_by_role("button",name="칭호 해제",exact=True).click()
            expect(page.locator("#trainer-name .trainer-title")).to_have_count(0)
            page.locator('.tabs [data-nav="battle"]').click()
            page.locator(".friends-entry").click()
            expect(account.locator("strong")).to_have_text("단풍")
            expect(own_title).to_have_count(0)
            expect(account.get_by_role("button",name="로그아웃")).to_be_visible()
        act("friend-answer").filter(has_text="수락" if theme=="light" else "거절").click()
        expect(act("friend-answer")).to_have_count(0)
        act("records").first.click()
        expect(page.locator(".mp-history li")).to_have_count(10)
        expect(page.locator(".mp-totals")).to_contain_text("2승 2패 1무")
        expect(page.locator("#detail h3 .mp-trainer")).to_contain_text("솔바람")
        expect(page.locator("#detail .trainer-portrait img")).to_have_attribute("src", re.compile(r"backend/v2-idle.png$"))
        shot("records", "#detail")
        page.keyboard.press("Escape")
        act("challenge").first.click()
        expect(page.locator("#mp-rule")).to_have_value("fifty")
        page.locator("#mp-rule").select_option("free")
        act("invite-battle").click()
        expect(page.locator(".mp-invite")).to_contain_text("3 대 3 · 자유")
        act("challenge").first.click()
        expect(page.locator("#mp-rule")).to_have_value("free")
        page.keyboard.press("Escape")
        visit("invite")
        expect(page.locator(".mp-invite")).to_contain_text("솔바람")
        expect(page.locator(".mp-invite")).to_contain_text("Lv.50 맞춤")
        deadline(".mp-invite .mp-clock", 60)
        shot("invite", ".mp-invite")
        act("answer").filter(has_text="거절").click()
        expect(page.locator(".mp-invite")).to_have_count(0)
        visit("invite")
        clock = page.locator(".mp-invite .mp-clock")
        clock.evaluate("node => { const until=Number(node.dataset.deadline); Date.now=()=>until+1; }")
        expect(page.locator(".mp-invite")).to_be_hidden()

        visit("invite")
        act("answer").filter(has_text="수락").click()
        expect(page.locator("#battle h3")).to_contain_text("출전 팀 선택")
        expect(act("team")).to_be_disabled()
        expect(act("pick")).to_have_count(4)
        for i in range(3):
            act("pick").nth(i).click()
        shot("team", "#battle")
        expect(page.locator(".battle-quote .trainer-title.tier-bronze")).to_have_text("그린 빌더")
        page.evaluate("""() => {
          window.friendIntroTier = null;
          const observer = new MutationObserver(() => {
            const title = document.querySelector('.caption-text .trainer-title');
            if (title) { window.friendIntroTier = title.className; observer.disconnect(); }
          });
          observer.observe(document.querySelector('#battle'), {subtree:true, childList:true});
        }""")
        act("team").click()
        expect(page.locator(".battle-arena")).to_be_visible()
        expect(page.locator("#battle")).not_to_have_attribute("aria-busy", "true", timeout=10000)
        page.wait_for_function("window.friendIntroTier?.includes('tier-bronze')")
        # Replay the first full-HP guards from a relay running the previous engine.
        if theme=="light":
            page.evaluate("""() => {
              window.legacyGuards=0;
              const request=orca.plugin.request;
              orca.plugin.request=async(...args)=>{
                const frame=await request(...args);
                if(args[0]==='battle.current') for(const e of frame?.events ?? []) {
                  if(e.kind==='guard') { delete e.heal; delete e.hp; window.legacyGuards++; }
                }
                return frame;
              };
            }""")
        page.locator('[data-action=battle-guard]').click()
        expect(page.locator("#battle .mp-clock")).to_have_class(re.compile("urgent"))
        deadline("#battle .mp-clock", 10)
        if theme=="light":
            assert page.evaluate("window.legacyGuards>=2")
            for track in page.locator("#battle .hp-track").all():
                assert track.get_attribute("aria-valuenow")==track.get_attribute("aria-valuemax")
        expect(page.locator(".battle-log li").filter(has_text="상대 · 시간 초과")).to_have_count(1)
        opponent = page.locator(".battle-heading>span")
        expect(opponent).to_have_attribute("title", "솔바람")
        expect(opponent.locator(".trainer-title.tier-bronze")).to_have_text("그린 빌더")
        assert opponent.evaluate("""n => n.scrollWidth <= n.clientWidth &&
            n.getBoundingClientRect().right <= document.querySelector('#battle').getBoundingClientRect().right""")
        shot("arena", "#battle")
        frame("replace")
        bench = page.locator("#battle .battle-bench")
        replacements = bench.locator('[data-action="battle-replace"]')
        expect(bench).to_have_count(1)
        expect(replacements).to_have_count(2)
        expect(replacements.locator("img")).to_have_count(2)
        expect(page.locator("#battle .battle-moves")).to_have_count(0)
        same_row(replacements)
        deadline("#battle .mp-turn .mp-clock", 15)
        shot("replacement", "#battle")
        new_slot = replacements.last.get_attribute("data-slot")
        replacements.last.click()
        expect(replacements).to_have_count(0)
        expect(bench.locator('[data-slot="'+new_slot+'"]')).to_have_count(0)
        frame("grace")
        expect(page.locator("#battle .mp-banner.mp-warning")).to_contain_text("재접속 유예")
        shot("grace", "#battle")
        act("forfeit").click()
        act("end").click()
        expect(page.locator(".battle-result")).to_contain_text("기권 · 보상 없음")
        expect(page.locator(".battle-quote")).to_contain_text("다음에도 같이 겨루자!")
        shot("result", "#battle")
        act("battle-back").click()
        expect(page.locator(".board-head")).to_be_visible()
        expect(page.locator("#battle .mp-rooms")).to_have_count(0)
        for reason, result, label in (("ko","win","상대 팀 전멸"), ("timeout","lose","시간 초과"),
                                      ("disconnect","win","연결 종료"), ("time","draw","제한 시간 종료")):
            visit("arena")
            expect(page.locator(".battle-arena")).to_be_visible()
            if reason == "ko":
                act("battle-back").click()
                rooms = page.locator("#battle .mp-rooms")
                room = act("room",rooms).filter(has_text="대전 이어가기")
                entry = page.locator("#battle-tab .friends-entry")
                expect(entry).to_be_visible()
                expect(rooms.get_by_role("heading",name="친구 배틀")).to_be_visible()
                expect(rooms.get_by_role("button")).to_have_count(1)
                expect(room).to_be_visible()
                expect(room.locator(".trainer-title.tier-bronze")).to_have_text("그린 빌더")
                room_id = room.get_attribute("data-room")
                shot("arena-list", "#battle .mp-rooms")
                entry.scroll_into_view_if_needed()
                assert entry.bounding_box()["y"] < rooms.bounding_box()["y"]
                screenshot(page, f"mp-arena-entries-{theme}-{width}")
                room.click()
                expect(page.locator(".battle-arena")).to_be_visible()
                battle = page.evaluate("id => orca.plugin.request('battle.current',{roomId:id})", room_id)
                view = battle["view"]
                for move, factor in view["moveHints"].items():
                    hint = "없음" if factor == 0 else "별로" if factor < 1 else "굉장" if factor > 1 else "보통"
                    expect(page.locator(f'.typed-move[data-move="{move}"] small')).to_have_text("효과 "+hint)
                ultimate = page.locator("#battle .ultimate-button")
                expect(ultimate.locator("small")).to_have_text(f'{view["gauge"]}/100')
                expect(page.locator("#battle .battle-charge")).to_have_count(0)
                reserves = bench.get_by_role("button")
                expect(reserves).to_have_count(2)
                same_row(reserves)
                first_slot = reserves.first.get_attribute("data-slot")
                reserves.first.click()
                expect(bench.locator('[data-slot="'+first_slot+'"]')).to_have_count(0)
            frame("end", reason=reason, result=result)
            expect(page.locator(".battle-result")).to_contain_text(label + " · 보상 없음")

        visit("friends")
        act("invite-trade").first.click()
        expect(page.locator(".mp-invite")).to_contain_text("수락 대기 중")
        frame("accept")
        act("cancel-trade").click()
        expect(page.locator("#mp-content")).to_contain_text("교환이 취소됐어요")

        visit("trade-invite")
        act("answer").filter(has_text="수락").click()
        selection = page.locator("#mp-offer-select")
        expect(selection.locator("option:disabled").filter(has_text="암호화됨")).to_have_count(1)
        expect(selection.locator("option:disabled").filter(has_text="동행 중 · 마지막 파티원")).to_have_count(1)
        value = selection.locator("option:enabled").nth(1).get_attribute("value")
        selection.select_option(value)
        act("offer").click()
        expect(act("confirm-trade")).to_be_enabled()
        same_row(page.locator(".mp-trade-actions button"))
        offers = page.locator(".mp-offer")
        expect(offers).to_have_count(2)
        frame_id = act("confirm-trade").get_attribute("data-room")
        state = page.evaluate("roomId => orca.plugin.request('trade.current', {roomId})", frame_id)
        for index, side in enumerate(("ally", "foe")):
            total = sum(state["offers"][side]["ivs"])
            stars = sum(total >= cutoff for cutoff in (93, 124, 155))
            expect(offers.nth(index).get_by_role("img", name=re.compile(f"개체치 평가.*별 3개 중 {stars}개"))).to_be_visible()
        assert abs(offers.first.bounding_box()["width"] - offers.last.bounding_box()["width"]) <= 1
        shot("trade-offered", "#multiplayer")
        expect(page.locator(".mp-highlight")).to_contain_text("헌테일 또는 분홍장이로 진화해요")
        deadline("#mp-content .mp-clock", 120)
        act("confirm-trade").click()
        expect(act("confirm-trade")).to_be_disabled()
        expect(page.locator(".mp-offer").first).to_contain_text("확정 완료")
        expect(page.locator(".mp-offer").last).to_contain_text("확정 전")
        expect(page.locator("#mp-content h3").filter(has_text="교환")).to_contain_text("솔바람과 교환")
        expect(page.locator("#mp-content h3 .trainer-portrait img")).to_be_visible()
        expect(page.locator("#mp-content h3 .trainer-title.tier-bronze")).to_have_text("그린 빌더")
        shot("trade", "#multiplayer")
        frame("friend-confirm")
        expect(page.locator(".evolution-scene")).to_be_visible()
        shot("evolution", ".evolution-scene")
        expect(page.locator(".evolution-scene")).to_be_hidden()
        expect(page.locator(".mp-trade-result")).to_contain_text("교환을 마쳤어요")
        shot("trade-result", "#multiplayer")

        visit("pending")
        act("section").filter(has_text="교환").click()
        shot("pending", "#mp-content")
        act("pending").click()
        act("claim").click()
        expect(page.locator("#detail")).to_contain_text("다른 PC")
        act("claim-confirm").click()
        expect(act("room")).to_have_count(1)
        act("room").click()
        expect(page.locator(".mp-trade-scene")).to_be_visible()
        page.get_by_role("button", name="건너뛰기").click()
        expect(page.locator(".mp-trade-result")).to_contain_text("교환을 마쳤어요")

        visit("active")
        expect(page.locator("#pc-banner")).to_contain_text("다른 PC에서 플레이 중")
        expect(page.locator("#pc-banner")).to_contain_text("이 기기의 연결이 종료됐어요")
        shot("active-pc", "#pc-banner")
        page.locator("#pc-banner [data-action=sync-reclaim]").click()
        picker = page.locator('#sync [data-action=resolve][data-choice=cloud]')
        expect(picker).to_be_enabled()
        shot("conflict", "#sync")
        picker.click()
        page.locator('[data-action=confirm-resolve]').click()
        expect(page.locator("#sync-state")).to_contain_text("선택한 기록을 저장했습니다.")
        visit("verify")
        act("verified").click()
        expect(page.get_by_role("button", name="등록하기")).to_be_visible()
        visit("offline")
        expect(page.locator("#sync-pill")).to_contain_text("오프라인으로 진행 중")
        expect(page.locator("#mp-content")).to_contain_text("인터넷 연결 후 멀티플레이를 이용해 주세요.")
        shot("offline", "#multiplayer")
    print(f"PASS: {scenarios} multiplayer screen checks across both themes, account/friend/battle/trade/recovery flows.")


def run(page, base):
    page.clock.install()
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
    expect_idle_art(page, 1, "이상해씨")
    expect(page.locator("#home .field-companion .buddy-idle")).to_have_count(1)
    expect(page.locator(".ring-stage .buddy-idle, #home .buddy-battle")).to_have_count(0)
    check_idle_frames(page)
    expect(page.locator("#wild-countdown")).to_contain_text("남음")
    expect(page.locator(".ball-option").first).to_have_accessible_name(re.compile("기본 14%"))
    expect(page.locator('.ball-option[data-ball="greatBall"]')).to_have_accessible_name(re.compile("기본 21%"))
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
    dialog.locator('[data-detail="odds"] summary').click()
    expect(dialog).to_contain_text("코어의 모습")
    expect(dialog).to_contain_text("95%")
    for label, odds in (("하이퍼볼", ["61.5%", "28%", "95%"]),
                        ("퀵볼 · 첫 투구", ["68.5%", "42%", "95%"]),
                        ("퀵볼 · 재시도", ["47.75%", "14%", "81.5%"]),
                        ("마스터볼", ["100%", "100%", "100%"])):
        expect(dialog.get_by_text(label, exact=True).locator("+ dd")).to_have_text(odds)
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
    expect(page.locator(".pager")).to_contain_text("21")
    query.fill("없는포켓몬")
    expect(page.get_by_text("조건에 맞는 포켓몬이 없어요.", exact=False)).to_be_visible()
    tab("탐험")
    click("슈퍼볼", False)
    expect(page.locator('[data-ball="greatBall"]')).to_have_attribute("aria-pressed", "true")
    page.evaluate("""document.addEventListener('click',event => {
      if (event.target.closest('[data-action=throw]')) document.body.dataset.atThrow=
        document.getElementById('live-timing').textContent+' '+document.getElementById('live-chance').textContent;
    }, {capture:true})""")
    page.get_by_role("button", name="볼 던지기").focus()
    page.keyboard.press("Enter")
    result = page.locator("#event-toast")
    expect(result).to_contain_text("포획 성공!")
    expect(result).to_contain_text("메테노")
    text = result.inner_text()
    timing, percent = map(float, re.search(r"타이밍 ([\d.]+)배 · 적용 확률 ([\d.]+)%", text).groups())
    roll = game_snapshot(page)["state"]["lastResult"]
    assert abs(roll["chance"]*100 - min(95, 21 * timing)) < 1e-8
    formatted = page.evaluate("""n => new Intl.NumberFormat('ko-KR',{style:'percent',maximumFractionDigits:1}).format(n)""",roll["chance"])
    expect(result).to_contain_text("적용 확률 "+formatted)
    before = page.locator("body").get_attribute("data-at-throw")
    assert list(map(float, re.findall(r"[\d.]+", before))) == [timing,percent], before
    assert game_snapshot(page)["state"]["items"]["greatBall"] == 2
    expect(page.locator("#home .outcome")).to_have_count(0)
    expect_battle_art(page, 1, "이상해씨")
    expect(page.locator("#home .buddy-idle")).to_have_count(0)
    assert idle_reads == [1]
    page.remove_listener("request", count_strips)
    tab("파티")
    expect(page.get_by_role("progressbar")).to_have_attribute("value", "84500")
    click("메테노", False)
    icon = dialog.locator(".member-title").get_by_role("img", name="슈퍼볼")
    expect(icon).to_be_visible()
    expect(icon).to_have_class(re.compile(r"\bgreatBall\b"))
    check_candy_themes(page, "caught-great-ball")
    page.keyboard.press("Escape")
    click("이상해씨", False)
    expect(dialog.locator(".member-title").get_by_role("img", name="몬스터볼")).to_be_visible()
    expect(dialog.locator(".candy h3")).to_have_text("이상해씨 계열 사탕")
    expect(dialog.locator('[data-action="evolve-preview"]')).to_have_count(0)
    page.evaluate("() => window.orca.plugin.request('fixture.done')")
    expect(dialog).to_have_accessible_name("이상해풀")
    check_evolution_scene(page, 1, 2, "이상해씨 → 이상해풀")
    expect(dialog.locator("#companion-manifest")).to_have_value("pets/2.codex-pet/pet.json")
    expect(dialog.locator(".evolution-scene")).to_contain_text("이상해풀")
    expect(dialog.locator(".evolution-scene")).to_contain_text("진화")
    page.keyboard.press("Escape")
    expect(page.locator(".evolution-scene")).to_have_count(0)
    tab("탐험")
    expect_battle_art(page, 2, "이상해풀")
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
    tab("트레이너")
    click("저장 및 계정", exact=True)
    visit("drive-import")
    page.locator("#sync-pill").click()
    click("Drive 백업 가져오기")
    expect(page.locator("#sync-pill")).to_have_text("동기화 완료")
    expect(page.get_by_role("button", name="Drive 백업 가져오기")).to_have_count(0)
    visit("conflict")
    page.locator("#sync-pill").click()
    click("클라우드 · 두 번째 PC")
    expect(dialog).to_contain_text("두 번째 PC")
    click("취소")
    click("클라우드 · 두 번째 PC")
    click("이 기록 사용")
    expect(page.locator("#sync-pill")).to_have_text("동기화 완료")
    check_width(page)
    visit("locked")
    tab("도감")
    query.fill("150")
    page.locator('.dex-item[data-id="150"]').click()
    expect(dialog).to_have_accessible_name("???")
    expect(dialog).to_contain_text("500번째 기회부터")
    expect(dialog.locator("dt", has_text="조우 가능한 호출").locator("+ dd")).to_have_text("0%")
    page.keyboard.press("Escape")
    check_themes(page, base)
    check_shop(page, base)
    check_shop_items(page, base)
    check_growth_meters(page, base)
    check_candy(page, base)
    page.add_init_script("""(() => {
      window.evolutionAppearances = [];
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node.matches?.('.evolution-scene')) window.evolutionAppearances.push(node.dataset.event);
        }
      }).observe(document, {childList:true, subtree:true});
    })()""")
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
    page.emulate_media(reduced_motion="reduce")
    click("진화하기")
    expect(page.locator("#party .member", has_text="야도란")).to_contain_text("동행")
    check_evolution_scene(page, 79, 80, "야돈 → 야도란", reduced=True)
    check_evolution_replays(page)
    page.emulate_media(reduced_motion="no-preference")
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
    check_battle_hero(page, base)
    print("PASS: PMD encounter thumbnail, native import paths, battle hero selection, evolution, restore, reload, reduced motion, asset fallback, stale responses and caching.")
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
                party = browser.new_page(locale="ko-KR", has_touch=True)
                party.on("pageerror", lambda exc: errors.append(str(exc)))
                check_party_reorder(party, url)
                party.close()
                training = browser.new_page(locale="ko-KR")
                training.on("pageerror", lambda exc: errors.append(str(exc)))
                check_onboarding(training, url)
                check_training(training, url)
                training.close()
                shiny = browser.new_page(locale="ko-KR")
                shiny.on("pageerror", lambda exc: errors.append(str(exc)))
                check_battle_backs(shiny, url)
                check_shiny_cues(shiny, url)
                shiny.close()
                check_achievements(page, url)
                origin = browser.new_page(locale="ko-KR", timezone_id="Asia/Seoul")
                origin.on("pageerror", lambda exc: errors.append(str(exc)))
                check_trade_origin(origin, url)
                origin.close()
                multiplayer = browser.new_page(locale="ko-KR")
                multiplayer.on("pageerror", lambda exc: errors.append(str(exc)))
                check_friend_megas(multiplayer, url)
                check_receipt_team(multiplayer, url)
                check_hall(multiplayer, url)
                check_arena_hall(multiplayer, url)
                check_league_roster(multiplayer, url)
                check_hall_discovery(multiplayer, url)
                check_friend_profiles(multiplayer, url)
                check_multiplayer(multiplayer, url)
                multiplayer.close()
                trade = browser.new_page(locale="ko-KR")
                trade.on("pageerror", lambda exc: errors.append(str(exc)))
                check_trade_animation(trade, url)
                trade.close()
                run(page, url)
                page.close()
                battle = browser.new_page(locale="ko-KR")
                battle.on("pageerror", lambda exc: errors.append(str(exc)))
                check_auto_battle_handoff(battle, url)
                check_trainer_battle(battle, url)
                check_ultimate_controls(battle, url)
                check_replacement_picker(battle, url)
                check_mega_battle(battle, url)
                legend_mega = browser.new_page(locale="ko-KR")
                legend_mega.on("pageerror", lambda exc: errors.append(str(exc)))
                check_legend_mega(legend_mega, url)
                legend_mega.close()
                check_arceus_battle(battle, url)
                check_legend_board(battle, url)
                check_anonymous(battle, url)
                battle.close()
                motion = browser.new_page(locale="ko-KR")
                motion.on("pageerror", lambda exc: errors.append(str(exc)))
                check_battle_forms(browser, url)
                check_battle_presentation(motion, url)
                motion.close()
                field = browser.new_page(locale="ko-KR")
                field.on("pageerror", lambda exc: errors.append(str(exc)))
                check_regional(field, url)
                check_dex_evolution(field, url)
                check_stats(field, url)
                check_tab_homes(field, url)
                check_ability_cards(field, url)
                check_season(field, url)
                check_explore_journal(field, url)
                check_auto_catch(field, url)
                check_sidebar_layout(field, url)
                check_field_guide(field, url)
                check_wild_levels(field, url)
                check_weather_and_research(field, url)
                check_friendship_and_report(field, url)
                field.close()
                box = browser.new_page(locale="ko-KR")
                box.on("pageerror", lambda exc: errors.append(str(exc)))
                check_box(box, url)
                box.close()
                capture = browser.new_page(locale="ko-KR", viewport={"width":320, "height":760})
                capture.on("pageerror", lambda exc: errors.append(str(exc)))
                capture.clock.install()
                check_capture_scenes(capture, url)
                assert not errors, errors
                print("PASS: Shop earnings, prices, guarded purchases, saved inventory and explicit Master Ball selection. Five painted projectiles, actual 100% Master catch, retries, double input and reduced motion.")
                browser.close()
        finally:
            server.terminate()
