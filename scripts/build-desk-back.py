"""Build six native rear-facing idle cells for the desk's ally role (Pillow 12.3)."""
import argparse
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError

from PIL import Image
import buddy_sources as art
from buddy_pmd import ROWS, _sample, rear_idle

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "data/desk-back-sources.json"
# The eye colours in these rear poses have no matching colour change in the front idle strip.
SHINY_DETAILS = {935, 937}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def loop_strip(data, rendered):
    with Image.open(BytesIO(data)) as source:
        poses, durations = [], []
        for i in range(source.n_frames):
            source.seek(i)
            poses.append(source.convert("RGBA"))
            durations.append(max(1, source.info.get("duration", 100)))
    chosen = [poses[i] for i in _sample(durations, ROWS[0][1])]
    boxes = [f.getbbox() for f in chosen]
    area = (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))
    cells = [f.crop(area) for f in chosen]
    if rendered:
        for cell in cells:
            cell.thumbnail((64,64), Image.Resampling.LANCZOS)
    w,h = cells[0].size
    strip = Image.new("RGBA", (6*w,h))
    for i,f in enumerate(cells):
        strip.paste(f,(i*w,0))
    return strip


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path(os.environ.get("LOCALAPPDATA") or Path.home())/"orca-pokemon/art-cache")
    parser.add_argument("--offline", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--update-index", action="store_true", help="Record credited sources and their hashes")
    mode.add_argument("--verify", action="store_true", help="Check the installed rows against the index")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--output", type=Path, default=ROOT/"pets/battle-back")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("Use positive --jobs")
    if args.offline:
        os.environ["ORCA_POKEMON_ART_OFFLINE"] = "1"
    species = json.loads(art.INDEX.read_bytes())["species"]
    expected = {} if args.update_index else json.loads(INDEX.read_bytes())["species"]
    shiny_sources = json.loads((ROOT/"data/shiny-sources.json").read_bytes())["species"]
    args.output.mkdir(parents=True,exist_ok=True)
    shiny_dir = args.output.with_name(args.output.name+"-shiny")

    def build(item):
        n, entry = item
        path = args.output/f"{n}.webp"
        kind = entry["kind"]
        if args.verify:
            row = expected[n]
            if row.get("sha256"):
                data = path.read_bytes()
                if digest(data) != row["sha256"]:
                    raise ValueError(f"#{n}: desk WebP differs from manifest")
            elif path.exists():
                raise ValueError(f"#{n}: unexpected desk WebP for front fallback")
            if "shiny" in row and digest((shiny_dir/path.name).read_bytes()) != row["shiny"]["sha256"]:
                raise ValueError(f"#{n}: shiny rear differs from manifest")
            return n,row
        if not args.update_index and expected[n].get("reason") == "No back GIF at the recorded URL":
            return n,expected[n]
        row = {"companionKind":kind}
        strip = None
        if kind.startswith("pmd"):
            row.update(source="SpriteCollab",url=entry["base"],direction="NE",files={})
            def read(name):
                data = art.fetch(entry["base"]+"/"+name,args.cache)
                row["files"][name] = digest(data)
                return data
            strip = rear_idle(read)
            if strip is None:
                row["reason"] = "Idle has one direction"
        else:
            if kind == "pokepets-2d":
                url = f"{art.BW}/back/{n}.gif"
            elif kind == "pokeapi-3d":
                url = f"{art.SV}/back/{n}.webp"
            elif kind == "showdown-2d":
                url = entry["base"].replace("/gen5ani/", "/gen5ani-back/")
                if not args.update_index:
                    url = expected[n]["url"]
            else:
                name = entry["species"].split("-green-plumage")[0].replace("-","")
                url = f"https://play.pokemonshowdown.com/sprites/ani-back/{name}.gif"
            row.update(source="Showdown" if "pokemonshowdown" in url else "PokeAPI",url=url)
            def read_url(url):
                cached = art.cache_path(url,args.cache)
                if cached.exists() or args.offline:
                    return cached.read_bytes()
                data = art._download(url)
                art._store(cached,data)
                return data
            try:
                try:
                    data = read_url(url)
                except HTTPError as err:
                    if err.code != 404 or kind != "showdown-2d" or not args.update_index:
                        raise
                    url = url.replace("/gen5ani-back/","/gen5-back/").replace(".gif",".png")
                    row["url"] = url
                    data = read_url(url)
            except HTTPError as err:
                if err.code != 404 or not args.update_index:
                    raise
                row["reason"] = "No back GIF at the recorded URL"
            else:
                row["sourceSha256"] = digest(data)
                strip = loop_strip(data,kind.endswith("-3d"))
        if strip is not None:
            output = BytesIO()
            strip.save(output,format="WEBP",lossless=True,method=4)
            data = output.getvalue()
            row.update(sha256=digest(data),width=strip.width,height=strip.height,bytes=len(data))
        if int(n) in SHINY_DETAILS:
            source = shiny_sources[n]["idle"]
            def read_shiny(name):
                url = source["url"]+"/"+name
                cached = art.cache_path(url,args.cache)
                raw = cached.read_bytes() if cached.exists() or args.offline else art._download(url)
                if digest(raw) != source["files"][name]:
                    raise ValueError(f"#{n}: shiny PMD source differs from shiny-sources.json")
                if not cached.exists():
                    art._store(cached,raw)
                return raw
            shiny = rear_idle(read_shiny)
            output = BytesIO()
            shiny.save(output,format="WEBP",lossless=True,method=4)
            original = output.getvalue()
            row["shiny"] = {"source":"SpriteCollab","url":source["url"],"sha256":digest(original),"bytes":len(original)}
        if not args.update_index and row != expected[n]:
            raise ValueError(f"#{n}: source or output differs from desk back index")
        if strip is not None:
            art._store(path,data)
        if "shiny" in row:
            art._store(shiny_dir/path.name,original)
        return n,row
    with ThreadPoolExecutor(args.jobs) as pool:
        rows = dict(pool.map(build,species.items()))
    if args.update_index:
        metadata = {"pillow":Image.__version__, "credits":"See companion-sources.json and companion-credits for each artist and license. Pokémon and game graphics © Nintendo, Creatures and GAME FREAK. 3D renders distributed by PokéAPI and Pokémon Showdown."}
        header = json.dumps(metadata,ensure_ascii=False,indent=2)[:-2]
        entries = [f'    "{n}": '+json.dumps(row,ensure_ascii=False) for n,row in rows.items()]
        INDEX.write_text(header+',\n  "species": {\n'+',\n'.join(entries)+'\n  }\n}\n',encoding="utf8",newline="\n")
    if {p.stem for p in args.output.glob("*.webp")} != {n for n,r in rows.items() if "sha256" in r}:
        raise ValueError("Desk back inventory differs from the index")
    if {p.stem for p in shiny_dir.glob("*.webp")} != {n for n,r in rows.items() if "shiny" in r}:
        raise ValueError("Desk shiny back inventory differs from the index")
    print(f"Desk backs: {sum('sha256' in r for r in rows.values())}/{len(rows)}")


if __name__ == "__main__":
    main()
