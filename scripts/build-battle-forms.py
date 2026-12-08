"""Build the panel and desk form art using the existing battle and PMD encoders."""
import argparse
import importlib
import io
import json
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError

from PIL import Image
import buddy_sources
from buddy_pmd import rear_idle, render_pmd

battle = importlib.import_module("build-battle")
ROOT = battle.ROOT
INDEX = ROOT / "data/battle-form-sources.json"
CACHE = Path(tempfile.gettempdir()) / "orca-battle-form-art"


def source(url):
    path = buddy_sources.cache_path(url, CACHE)
    if not path.exists():
        battle.write_atomic(path, battle.download(url))
    return path.read_bytes()


def save_image(image):
    out = io.BytesIO()
    image.save(out, format="WEBP", lossless=True, method=4)
    return out.getvalue()


def build(item):
    number, form = item
    species = str(form["speciesId"])
    sources = json.loads(battle.INDEX.read_bytes())
    family = sources["species"][species]["source"]
    base = sources["sources"][family]["baseUrl"]
    files, inputs, credits = {}, {}, {}

    def write(rel, data):
        battle.write_atomic(ROOT / rel, data)
        files[rel] = battle.sha256(data)

    def read(url):
        data = source(url)
        inputs[url] = battle.sha256(data)
        return data

    for shiny in (False, True):
        suffix = "-shiny" if shiny else ""
        for rear in (False, True):
            facing = "-back" if rear else ""
            subdir = ("back/" if rear else "") + ("shiny/" if shiny else "")
            url = f"{base}/{subdir}{number}.webp"
            # In SWSH Zen Mode is motionless. BW has four animated pixel views.
            if number == "10017":
                url = f"{buddy_sources.BW}/{subdir}{number}.gif"
            # SV's shiny Terastal back is byte-identical to its regular back.
            # The same pinned sprite repository includes a distinct shiny rear PNG.
            if number == "10276" and shiny and rear:
                url = f"{buddy_sources.RAW}/PokeAPI/sprites/{buddy_sources.POKEAPI_REV}/sprites/pokemon/{subdir}{number}.png"
            try:
                data = read(url)
            except HTTPError as exc:
                if exc.code != 404:
                    raise
                continue
            if url.endswith(".gif"):
                encoded = battle.render(data, pixel_art=True, pixel_side=128 if rear else 172)[0]
            elif url.endswith(".png"):
                with Image.open(io.BytesIO(data)) as image:
                    rgba = image.convert("RGBA")
                    encoded = save_image(rgba.crop(rgba.getbbox()))
            elif rear:
                encoded = battle.render_back(data)[0]
            else:
                try:
                    encoded = battle.render(data)[0]
                except ValueError as exc:
                    if "pose" not in str(exc):
                        raise
                    encoded = battle.render_back(data, side=172)[0]
            write(f"sprites/battle{facing}{suffix}/forms/{number}.webp", encoded)
            with Image.open(io.BytesIO(encoded)) as image:
                write(f"sprites/battle{facing}{suffix}/forms/{number}-still.webp", save_image(image.convert("RGBA")))

    # Each selected species' first SpriteCollab subgroup is its battle alternate.
    # Castform additionally has Rainy (0002) and Snowy (0003).
    group = {"10014": 2, "10015": 3}.get(number, 1)
    pmd = f"{buddy_sources.PMD}/{int(species):04}/{group:04}"
    for shiny in (False, True):
        url = pmd + ("/0001" if shiny else "")
        def read_pmd(name):
            return read(f"{url}/{name}")
        try:
            atlas = render_pmd({"kind": "pmd-idle", "base": url}, read_pmd)
        except HTTPError as exc:
            if exc.code != 404:
                raise
            continue
        suffix = "-shiny" if shiny else ""
        write(f"pets/battle-forms/{number}{suffix}.webp", save_image(atlas))
        rear = rear_idle(read_pmd)
        if rear is not None:
            write(f"pets/battle-forms/{number}{suffix}-back.webp", save_image(rear))
        credit_url = f"{url}/credits.txt"
        credits[credit_url] = read(credit_url).decode("utf-8-sig").splitlines()
    return number, dict(inputs=inputs, credits=credits, outputs=files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--update-index", action="store_true")
    args = parser.parse_args()
    forms = json.loads((ROOT / "data/battle-forms.json").read_bytes())
    # Regional battle transformations are built and verified with their regional family artwork.
    regional = json.loads((ROOT / "data/regional-art.json").read_bytes())
    forms = {number: row for number, row in forms.items() if number not in regional}
    if args.verify:
        recorded = json.loads(INDEX.read_bytes())
        assert set(forms) == set(recorded)
        for number, row in recorded.items():
            for directory in ("battle", "battle-shiny", "battle-back", "battle-back-shiny"):
                for suffix in ("", "-still"):
                    rel = f"sprites/{directory}/forms/{number}{suffix}.webp"
                    if rel not in row["outputs"]:
                        raise ValueError(f"Missing form view: {rel}")
            for rel, digest in row["outputs"].items():
                if battle.sha256((ROOT / rel).read_bytes()) != digest:
                    raise ValueError(f"Form art mismatch: {rel}")
        return
    with ThreadPoolExecutor(max_workers=6) as pool:
        result = dict(pool.map(build, forms.items()))
    if args.update_index:
        INDEX.write_bytes((json.dumps(result, indent=2) + "\n").encode())
    elif result != json.loads(INDEX.read_bytes()):
        raise ValueError("Rebuilt art differs from recorded sources or outputs")


if __name__ == "__main__":
    main()
