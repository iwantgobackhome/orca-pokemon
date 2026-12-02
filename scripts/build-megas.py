"""Build offline Mega battle loops and reduced-motion posters from pinned USUM fronts."""
import argparse
import importlib
import io
import json
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

battle = importlib.import_module("build-battle")
shiny = importlib.import_module("build-shiny")
manifest = json.loads(battle.INDEX.read_bytes())
source = manifest["sources"]["usum"]["baseUrl"]
root = battle.ROOT / "sprites" / "mega"


def read_source(number, variant):
    filename = f'{number}.{manifest["sources"]["usum"]["extension"]}'
    cache = battle.ROOT / ".orca" / "mega-sources" / manifest["sourceRevision"] / variant / filename
    if not cache.exists():
        url = source + ("/shiny/" if variant == "shiny" else "/") + filename
        battle.write_atomic(cache, battle.download(url))
    return cache.read_bytes()


def save_art(folder, key, data):
    battle.inspect(data)
    with Image.open(io.BytesIO(data)) as image:
        still = io.BytesIO()
        image.convert("RGBA").save(still, "WEBP", quality=85, method=4)
    battle.write_atomic(folder / (key + ".webp"), data)
    battle.write_atomic(folder / (key + "-still.webp"), still.getvalue())


def build(form):
    number = form["pokemonId"]
    key = f'{form["speciesId"]}-{form["stone"]}'
    normal = read_source(number, "normal")
    save_art(root / "normal", key, battle.render(normal)[0])
    color = read_source(number, "shiny")
    if color == normal:
        raise ValueError(f"Identical normal and shiny sources for {key}")
    matched = shiny.render_shiny_battle(color, root / "normal" / (key + ".webp"), lambda: normal)
    save_art(root / "shiny", key, matched)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    forms = json.loads((battle.ROOT / "data" / "megas.json").read_bytes())
    with ThreadPoolExecutor(args.jobs) as pool:
        list(pool.map(build, forms))
    print(f"{2 * len(forms)} loops and posters, {sum(p.stat().st_size for p in root.rglob('*.webp')):,} bytes")
