"""Rebuild regional form art with Pillow 12.3.0, or check shipped hashes with --verify.

Run python scripts/build-regional-forms.py --update-index to regenerate both JSON
indexes. The default build checks the result against them. Use --offline after
priming the source cache once. Run build-battle-sizes.py to update field sizes.
"""
import argparse
import csv
import importlib
import io
import json
import os
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from pathlib import Path

from PIL import Image

import buddy_sources as art
from buddy_pmd import rear_idle, render_pmd

forms = importlib.import_module("build-battle-forms")
battle = forms.battle
ROOT = battle.ROOT
INDEX = ROOT / "data/regional-art.json"
SOURCES = ROOT / "data/regional-art-sources.json"
TRACKER = art.PMD.rsplit("/", 1)[0] + "/tracker.json"
POKEMON = f"{art.RAW}/PokeAPI/sprites/{art.POKEAPI_REV}/sprites/pokemon"
COLLECTIONS = json.loads(battle.INDEX.read_bytes())["sources"]
REGIONS = {"alola", "galar", "hisui", "paldea"}
EXCLUDED = {"totem", "gmax", "cap", "starter"}
# These forms have no Scarlet/Violet renders in the pinned collection.
SWORD_SHIELD = {10115, 10162, 10163, 10166, 10168, 10173, 10174, 10175,
                10176, 10177, 10178, 10179, 10180}
# The Let's Go collection has full-resolution Switch renders of both Alolan rats.
LETS_GO = {"baseUrl": POKEMON + "/versions/generation-vii/lets-go-pikachu-lets-go-eevee", "extension": "gif"}
# SpriteCollab names standard Darmanitan and Combat Breed simply by region.
PMD_NAMES = {10178: "Galar_Zen", 10251: "Paldea_Blaze", 10252: "Paldea_Aqua"}
VIEWS = (("battle", False, False), ("back", False, True),
         ("shiny", True, False), ("shinyBack", True, True))


def catalog():
    result = {}
    with (ROOT / "data/source/pokemon.csv").open(encoding="utf8", newline="") as source:
        for row in csv.DictReader(source):
            parts = set(row["identifier"].split("-"))
            regions = REGIONS & parts
            if regions and not EXCLUDED & parts:
                region, = regions
                result[row["id"]] = dict(speciesId=int(row["species_id"]),
                                         identifier=row["identifier"], region=region)
    return result


def portrait(data):
    with Image.open(io.BytesIO(data), formats=["PNG"]) as image:
        rgba = image.convert("RGBA")
        rgba.thumbnail((160, 160), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        rgba.quantize(128, Image.Quantize.FASTOCTREE).save(output, format="PNG", optimize=True)
        return output.getvalue()


def panel_art(number, read, write):
    if number in (10091, 10092):
        collection = LETS_GO
    else:
        collection = COLLECTIONS["sword-shield" if number in SWORD_SHIELD else "sv"]
    panel = {}
    for key, suffix, subdir in (("dex", "", ""), ("dexShiny", "-shiny", "shiny/")):
        data = read(f"{POKEMON}/other/official-artwork/{subdir}{number}.png")
        panel[key] = write(f"sprites/dex{suffix}/forms/{number}.png", portrait(data))
    for key, shiny, back in VIEWS:
        subdir = ("back/" if back else "") + ("shiny/" if shiny else "")
        suffix = ("-back" if back else "") + ("-shiny" if shiny else "")
        data = read(f"{collection['baseUrl']}/{subdir}{number}.{collection['extension']}")
        loop = battle.render_back(data)[0] if back else battle.render(data)[0]
        path = f"sprites/battle{suffix}/forms/{number}"
        panel[key] = write(path + ".webp", loop)
        with Image.open(io.BytesIO(loop)) as image:
            write(path + "-still.webp", forms.save_image(image.convert("RGBA")))
    return panel


def desk_art(number, form, group_tree, read, write):
    group_name = PMD_NAMES.get(number, form["region"].title())
    group_id, regular = next((key, group) for key, group in group_tree.items()
                             if group["name"] == group_name)
    base = f"{art.PMD}/{form['speciesId']:04}/{group_id}"
    desk, credits, missing = {}, {}, {}
    for front, back, group, url, suffix in (
        ("battle", "back", regular, base, ""),
        ("shiny", "shinyBack", regular["subgroups"]["0001"], base + "/0001", "-shiny"),
    ):
        desk[front] = desk[back] = None
        if "Idle" not in group["sprite_files"]:
            missing[front] = missing[back] = f"No Idle in {group_name}{suffix}; use base species"
            continue

        @cache
        def fetch(name):
            return read(url + "/" + name)

        atlas = render_pmd({"kind": "pmd-idle", "base": url}, fetch)
        name = f"pets/battle-forms/{number}{suffix}"
        desk[front] = write(name + ".webp", forms.save_image(atlas))
        rear = rear_idle(fetch)
        if rear is None:
            missing[back] = f"No directional Idle in {group_name}{suffix}; use base species"
        else:
            desk[back] = write(name + "-back.webp", forms.save_image(rear))
        credits[url + "/credits.txt"] = fetch("credits.txt").decode("utf-8-sig").splitlines()
    return desk if any(desk.values()) else None, credits, missing


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--update-index", action="store_true")
    mode.add_argument("--verify", action="store_true", help="Check the installed art without source downloads")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--cache", type=Path, default=Path(os.getenv("LOCALAPPDATA") or Path.home()) /
                        "orca-pokemon/art-cache")
    args = parser.parse_args()
    entries = catalog()
    if args.verify:
        index = json.loads(INDEX.read_bytes())
        sources = json.loads(SOURCES.read_bytes())["forms"]
        if entries.keys() != index.keys() or entries.keys() != sources.keys():
            raise ValueError("Regional identifiers differ from pokemon.csv")
        for number, row in index.items():
            if any(row[k] != v for k, v in entries[number].items()):
                raise ValueError(f"Incorrect regional identity: {number}")
            files = set(row["panel"].values()) | {p for p in (row["desk"] or {}).values() if p}
            files.update(row["panel"][key].replace(".webp", "-still.webp") for key, _, _ in VIEWS)
            if files != sources[number]["outputs"].keys():
                raise ValueError(f"Regional asset list differs: {number}")
            for rel, digest in sources[number]["outputs"].items():
                if battle.sha256((ROOT / rel).read_bytes()) != digest:
                    raise ValueError(f"Regional asset differs: {rel}")
        print(f"Verified {len(entries)} regional forms.")
        return

    def cached(url):
        path = art.cache_path(url, args.cache)
        if not path.exists() and not args.offline and os.getenv("ORCA_POKEMON_ART_OFFLINE") != "1":
            art._store(path, art._download(url))
        return path.read_bytes()

    tracker_data = cached(TRACKER)
    tracker = json.loads(tracker_data)
    expected = {} if args.update_index else json.loads(SOURCES.read_bytes())["forms"]

    def build(item):
        number, form = item
        inputs, outputs = {}, {}

        def read(url):
            data = cached(url)
            inputs[url] = battle.sha256(data)
            if not args.update_index and inputs[url] != expected[number]["inputs"].get(url):
                raise ValueError(f"Source mismatch: {url}")
            return data

        def write(rel, data):
            outputs[rel] = battle.sha256(data)
            if not args.update_index and outputs[rel] != expected[number]["outputs"].get(rel):
                raise ValueError(f"Rebuilt asset differs: {rel}")
            battle.write_atomic(ROOT / rel, data)
            return rel

        panel = panel_art(int(number), read, write)
        group_tree = tracker[f"{form['speciesId']:04}"]["subgroups"]
        desk, credits, missing = desk_art(int(number), form, group_tree, read, write)
        print(f"{number} {form['identifier']}", flush=True)
        provenance = dict(inputs=inputs, outputs=outputs, credits=credits, deskFallback=missing)
        return number, dict(**form, panel=panel, desk=desk), provenance

    with ThreadPoolExecutor(args.jobs) as pool:
        results = list(pool.map(build, entries.items()))
    manifest = {"tracker": TRACKER, "trackerSha256": battle.sha256(tracker_data),
                "forms": {number: sources for number, _, sources in results}}
    for path, data in ((INDEX, {number: row for number, row, _ in results}), (SOURCES, manifest)):
        if args.update_index:
            battle.write_atomic(path, json_bytes(data))
        elif json.loads(path.read_bytes()) != data:
            raise ValueError(f"Regional art differs from {path.name}")


if __name__ == "__main__":
    main()
