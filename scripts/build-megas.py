"""Build Mega battle loops and reduced-motion posters from pinned USUM and Z-A sprites."""
import argparse
import importlib
import io
import json
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

battle = importlib.import_module("build-battle")
shiny = importlib.import_module("build-shiny")
manifest = json.loads(battle.INDEX.read_bytes())
root = battle.ROOT / "sprites" / "mega"


def read_source(number, variant, back):
    source = manifest["sources"]["za" if number >= 10278 else "usum"]
    filename = f'{number}.{source["extension"]}'
    facing = "back/" if back else ""
    cache = battle.ROOT / ".orca" / "mega-sources" / manifest["sourceRevision"] / facing / variant / filename
    if not cache.exists():
        url = source["baseUrl"] + "/" + facing + ("shiny/" if variant == "shiny" else "") + filename
        battle.write_atomic(cache, battle.download(url))
    return cache.read_bytes()


def save_art(folder, key, data):
    battle.inspect(data)
    with Image.open(io.BytesIO(data)) as image:
        still = io.BytesIO()
        image.convert("RGBA").save(still, "WEBP", quality=85, method=4)
    battle.write_atomic(folder / (key + ".webp"), data)
    battle.write_atomic(folder / (key + "-still.webp"), still.getvalue())


def build(form, back):
    number = form["pokemonId"]
    key = str(number) if number >= 10278 else f'{form["speciesId"]}-{form["stone"]}'
    folder = root / "back" if back else root
    normal = read_source(number, "normal", back)
    save_art(folder / "normal", key, battle.render(normal)[0])
    color = read_source(number, "shiny", back)
    if color == normal:
        raise ValueError(f"Identical normal and shiny sources for {key}")
    matched = shiny.render_shiny_battle(color, folder / "normal" / (key + ".webp"), lambda: normal)
    save_art(folder / "shiny", key, matched)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--back", action="store_true", help="Build rear views instead of fronts")
    parser.add_argument("--za", action="store_true", help="Only rebuild the Legends Z-A and DLC forms")
    args = parser.parse_args()
    forms = json.loads((battle.ROOT / "data" / "megas.json").read_bytes())
    if args.za:
        forms = [form for form in forms if form["pokemonId"] >= 10278]
    with ThreadPoolExecutor(args.jobs) as pool:
        list(pool.map(lambda form: build(form, args.back), forms))
    print(f"{2 * len(forms)} loops and posters, {sum(p.stat().st_size for p in root.rglob('*.webp')):,} bytes")
