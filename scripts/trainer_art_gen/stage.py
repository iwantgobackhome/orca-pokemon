"""Capture the real 360 CSS-pixel battle intro with each pilot opponent."""
import argparse
import base64
import json
import subprocess
from datetime import datetime, timedelta, timezone
from io import BytesIO

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from build import PILOT, ROOT


def opponents():
    jobs = json.loads((ROOT / "data/trainers.json").read_text("utf-8"))["jobs"]
    front = next(job for job in jobs if job["name"] == "프론트엔드 개발자")
    yield "frontend", "오늘의 트레이너", front["name"], front["lines"]["greeting"]
    yield "sre", "오늘의 트레이너", "SRE / 온콜 엔지니어", "교대까지 한 판 할 시간은 있어요."
    league = json.loads((ROOT / "data/league.json").read_text("utf-8"))
    for key, row in (("samju", league[0]), ("byeolmoa", league[-1])):
        yield key, row["title"], row["name"], row["lines"]["greeting"]


def capture(page, url):
    # Advance to the same greeting frame used in the panel's visual fixture.
    now = datetime.now(timezone.utc)
    page.clock.install(time=now)
    page.clock.pause_at(now + timedelta(seconds=1))
    page.goto(url + "?scene=battle-fire")
    page.locator('.tabs [data-nav="battle"]').click()
    page.locator("#battle .gym-card").first.click()
    with page.expect_response(lambda r: r.request.method == "POST" and r.request.post_data_json["name"] == "game.action"):
        page.locator('[data-action="battle-start"]').first.evaluate("el => el.click()")
    bubble = page.locator("#battle .intro-bubble")
    for _ in range(120):
        if bubble.count():
            break
        page.clock.run_for(50)
    expect(bubble).to_be_visible()
    page.locator(".battle-field").evaluate("el => el.getAnimations({subtree:true}).filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a => a.finish())")

    for theme, period in (("light", "day"), ("dark", "night")):
        frames = []
        for key, title, name, greeting in opponents():
            data = base64.b64encode((PILOT / "panel" / f"{key}-idle.png").read_bytes()).decode("ascii")
            # Only the frozen preview DOM changes. Keep actual field geometry,
            # caption, speech bubble, sidebar chrome and CSS portrait placement.
            page.evaluate("""async ([theme, period, title, name, greeting, png]) => {
                document.documentElement.classList.toggle('dark', theme === 'dark');
                const board = document.querySelector('#battle');
                const el = selector => board.querySelector(selector);
                const arena = el('.battle-arena');
                arena.dataset.period = period;
                arena.dataset.weather = 'clear';
                el('.battle-heading h2').textContent = title;
                el('.battle-heading span').textContent = name;
                el('.intro-bubble').textContent = '“' + greeting + '”';
                el('.caption-text').textContent = greeting;
                const image = el('.intro-trainer img');
                image.src = 'data:image/png;base64,' + png;
                await image.decode();
                window.scrollTo(0, 0);
            }""", [theme, period, title, name, greeting, data])
            rect = page.locator(".battle-field").bounding_box()
            height = round(rect["y"] + rect["height"]) + 12
            image = page.screenshot(clip={"x": 0, "y": 0, "width": 360, "height": height})
            frames.append(Image.open(BytesIO(image)).convert("RGB"))

        # Adjacent 360px screenshots stay pixel-for-pixel at native panel size.
        gap = 12
        height = max(frame.height for frame in frames)
        paper = (244, 245, 247) if theme == "light" else (25, 29, 35)
        result = Image.new("RGB", (720 + gap, height * 2 + gap), paper)
        for index, frame in enumerate(frames):
            result.paste(frame, ((index % 2) * (360 + gap), (index // 2) * (height + gap)))
        result.save(ROOT / f"docs/media/preview/trainer-pilot-stage-{theme}.png", optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", default="chrome", help="installed Chrome or msedge")
    args = parser.parse_args()
    with subprocess.Popen(["node", "tests/panel-preview.mjs"], cwd=ROOT, stdout=subprocess.PIPE, text=True) as server:
        try:
            url = server.stdout.readline().strip().split("?")[0]
            if not url.startswith("http://127.0.0.1:"):
                raise RuntimeError("Panel fixture did not start")
            with sync_playwright() as pw:
                with pw.chromium.launch(channel=args.channel) as browser:
                    page = browser.new_page(locale="ko-KR", viewport={"width": 360, "height": 730},
                                            reduced_motion="no-preference")
                    capture(page, url)
        finally:
            server.terminate()
