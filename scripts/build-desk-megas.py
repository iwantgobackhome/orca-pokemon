"""Build or verify the 48 Gen VI Mega forms streamed to PokeDesk (Pillow 12.3)."""
import argparse
import importlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError

from PIL import Image
import buddy_sources as art
from buddy_pmd import rear_idle, render_pmd

buddy = importlib.import_module("build-buddy")
rear = importlib.import_module("build-desk-back")
ROOT = buddy.ROOT
INDEX = ROOT / "data/desk-mega-sources.json"
OUTPUT = ROOT / "pets/battle-forms"
TRACKER = art.PMD.rsplit("/", 1)[0] + "/tracker.json"


def shiny_back(strip, normal_front, shiny_front):
    """Transfer the paired Showdown front palette when both back PNGs are identical."""
    with Image.open(BytesIO(normal_front)) as normal, Image.open(BytesIO(shiny_front)) as shiny:
        a, b = normal.convert("RGBA"), shiny.convert("RGBA")
    if a.size != b.size or a.getchannel("A").tobytes() != b.getchannel("A").tobytes():
        raise ValueError("Shiny front palette requires matching pixel poses")
    pairs = {src: dest for src, dest in zip(a.get_flattened_data(), b.get_flattened_data()) if src[3]}
    palette = {}
    for color in set(strip.get_flattened_data()):
        if color[3]:
            nearest = min(pairs, key=lambda src: sum((x-y)**2 for x, y in zip(src, color)))
            palette[color] = pairs[nearest]
    strip.putdata([palette.get(color, color) for color in strip.get_flattened_data()])
    return strip


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--update-index", action="store_true", help="Discover sources and record input/output hashes")
    mode.add_argument("--verify", action="store_true", help="Check all installed views offline")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--jobs", type=int, default=6)
    parser.add_argument("--cache", type=Path, default=Path(os.environ.get("LOCALAPPDATA") or Path.home())/"orca-pokemon/art-cache")
    args = parser.parse_args()
    forms = json.loads((ROOT / "data/megas.json").read_bytes())
    recorded = {} if args.update_index else json.loads(INDEX.read_bytes())["forms"]
    if not args.update_index and set(recorded) != {str(f["pokemonId"]) for f in forms}:
        raise ValueError("Mega source index does not match the battle catalog")

    def read(url):
        path = art.cache_path(url, args.cache)
        if path.exists() or args.offline or os.environ.get("ORCA_POKEMON_ART_OFFLINE") == "1":
            return path.read_bytes()
        data = art._download(url)
        art._store(path, data)
        return data

    tracker = {} if args.verify else json.loads(read(TRACKER))

    def build(form):
        number = str(form["pokemonId"])
        species = f"{form['speciesId']:04}"
        expected = recorded.get(number, {})
        if not args.verify:
            entry = tracker[species]
            name = {"mega": "Mega", "x": "Mega_X", "y": "Mega_Y"}[form["stone"]]
            group, normal = next((k, v) for k, v in entry["subgroups"].items() if v["name"] == name)
            slug = entry["name"].lower() + "-" + name.lower().replace("_", "")
        def save(filename, image, variant):
            output = BytesIO()
            image.save(output, format="WEBP", lossless=True, method=4)
            data = output.getvalue()
            digest = rear.digest(data)
            if not args.update_index and digest != expected[variant]["outputs"][filename]:
                raise ValueError(f"Rebuilt desk art differs: {filename}")
            art._store(OUTPUT / filename, data)
            return digest

        result = {}
        for variant in ("normal", "shiny"):
            shiny = variant == "shiny"
            stem = number + ("-shiny" if shiny else "")
            names = [stem + ".webp", stem + "-back.webp"]
            if args.verify:
                for filename in names:
                    if rear.digest((OUTPUT / filename).read_bytes()) != expected[variant]["outputs"][filename]:
                        raise ValueError(f"Mismatched desk art: {filename}")
                continue
            subgroup = normal["subgroups"].get("0001", {}) if shiny else normal
            if subgroup.get("sprite_complete", 0) > 0:
                url = f"{art.PMD}/{species}/{group}" + ("/0001" if shiny else "")
                @cache
                def pmd_file(filename):
                    return read(url + "/" + filename)
                # The desk battle animates row zero; keep the standard atlas layout.
                atlas = render_pmd({"kind": "pmd-idle", "base": url}, pmd_file, idle_only=True)
                strip = rear_idle(pmd_file)
                if strip is None:
                    raise ValueError(f"Missing directional idle: {url}")
                row = {"source": "SpriteCollab", "url": url,
                       "credits": pmd_file("credits.txt").decode("utf-8-sig").splitlines()}
            else:
                inputs, images = {}, []
                for facing in ("front", "back"):
                    suffix = ("-back" if facing == "back" else "") + ("-shiny" if shiny else "")
                    if args.update_index:
                        url = f"{art.SHOWDOWN}{suffix}/{slug}.gif"
                        try:
                            data = read(url)
                        except HTTPError as err:
                            if err.code != 404:
                                raise
                            url = url.replace("/gen5ani", "/gen5").removesuffix(".gif") + ".png"
                            data = read(url)
                    else:
                        url = expected[variant]["inputs"][facing]["url"]
                        data = read(url)
                    inputs[facing] = {"url": url, "sha256": rear.digest(data)}
                    if not args.update_index and inputs[facing] != expected[variant]["inputs"][facing]:
                        raise ValueError(f"Changed Showdown source: {url}")
                    images.append(rear.loop_strip(data, False) if facing == "back" else
                                  buddy.render_loop(data, pixel_art=True, allow_still=True))
                atlas, strip = images
                row = {"source": "Showdown", "inputs": inputs}
                normal_inputs = result.get("normal", {}).get("inputs", {})
                if shiny and normal_inputs.get("back", {}).get("sha256") == inputs["back"]["sha256"]:
                    strip = shiny_back(strip, read(normal_inputs["front"]["url"]), read(inputs["front"]["url"]))
                    row["backPalette"] = "paired Showdown front sprites"
            row["outputs"] = {names[0]: save(names[0], atlas, variant), names[1]: save(names[1], strip, variant)}
            result[variant] = row
        if not (args.verify or args.update_index) and result != expected:
            raise ValueError(f"Rebuilt desk art differs for Mega {number}")
        return number, result

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        results = dict(pool.map(build, forms))
    if args.update_index:
        index = {"tracker": TRACKER, "forms": results}
        INDEX.write_bytes((json.dumps(index, indent=2, ensure_ascii=False) + "\n").encode())


if __name__ == "__main__":
    main()
