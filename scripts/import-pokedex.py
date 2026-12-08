"""Regenerate the private local catalog. Python standard library + Pillow for image import."""

import argparse
import csv
import json
import re
import shutil
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
IDS = set(range(1, 1026))
TYPES = set("normal fire water electric grass ice fighting poison ground flying psychic bug rock ghost dragon dark steel fairy".split())
GENERATIONS = "I II III IV V VI VII VIII IX".split()
EVOLUTION_STONES = {
    "80": "태양의돌", "81": "달의돌", "82": "불꽃의돌", "83": "천둥의돌", "84": "물의돌",
    "85": "리프의돌", "107": "빛의돌", "108": "어둠의돌", "109": "각성의돌", "885": "얼음의돌",
}


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def indexed(path, key):
    entries = rows(path)
    result = {int(row[key]): row for row in entries}
    if len(entries) != len(IDS) or set(result) != IDS:
        raise ValueError(f"{path.name}: expected one row per national number 1–1025")
    return result


REGIONS = {"alola": "알로라", "galar": "가라르", "hisui": "히스이", "paldea": "팔데아"}
BREEDS = {"combat": "컴뱃종", "blaze": "블레이즈종", "aqua": "워터종"}


def regional_identity(identifier):
    match = re.fullmatch(r"[a-z-]+?-(alola|galar|hisui|paldea)(?:-standard|-(combat|blaze|aqua)-breed)?", identifier)
    if not match or "totem" in identifier:
        return None
    region, breed = match.groups()
    name = REGIONS[region] + "의 모습" + (" · " + BREEDS[breed] if breed else "")
    return region, name


def regional_data(source):
    by_species = defaultdict(list)
    stats, types, abilities = defaultdict(dict), defaultdict(dict), defaultdict(list)
    type_keys = {r["id"]: r["identifier"] for r in rows(source / "types.csv")}
    ability_keys = {r["id"]: r["identifier"] for r in rows(source / "abilities.csv")}
    supported = json.loads((source.parent / "abilities.json").read_bytes())["names"]
    for r in rows(source / "pokemon_stats.csv"):
        stats[r["pokemon_id"]][int(r["stat_id"])] = int(r["base_stat"])
    for r in rows(source / "pokemon_types.csv"):
        types[r["pokemon_id"]][int(r["slot"])] = type_keys[r["type_id"]]
    for r in rows(source / "pokemon_abilities.csv"):
        key = ability_keys[r["ability_id"]]
        if key in supported:
            abilities[r["pokemon_id"]].append((int(r["is_hidden"]), int(r["slot"]), key))
    for row in rows(source / "pokemon.csv"):
        identity = regional_identity(row["identifier"])
        if not identity:
            continue
        region, name = identity
        pid = row["id"]
        by_species[int(row["species_id"])].append(dict(name=name, region=region, artId=int(pid),
            types=[types[pid][i] for i in sorted(types[pid])], stats=[stats[pid][i] for i in range(1, 7)],
            abilities=[key for _, _, key in sorted(abilities[pid])], baseExp=int(row["base_experience"])))
    return by_species


def apply_regions(catalog, source):
    regional = regional_data(source)
    for species in catalog:
        if forms := regional.get(species["id"]):
            species["regionalForms"] = [dict(form, captureRate=species["captureRate"]) for form in forms]


def evolution_graph(canonical, source):
    form_names = {r["id"]: identity[1] for r in rows(source / "pokemon_forms.csv")
                  if (identity := regional_identity(r["identifier"]))}
    methods = defaultdict(list)
    for row in rows(source / "pokemon_evolution.csv"):
        methods[int(row["evolved_species_id"])].append(row)
    graph = defaultdict(list)
    for child, species in sorted(canonical.items()):
        if not species["evolves_from_species_id"]:
            continue
        variants = defaultdict(list)
        for row in methods[child]:
            variants[form_names.get(row["required_pokemon_form_id"]), form_names.get(row["evolved_pokemon_form_id"])].append(row)
        for (before, after), candidates in sorted(variants.items(), key=lambda pair: tuple(x or "" for x in pair[0])):
            rule = evolution_rule(child, candidates)
            if before:
                rule["fromForm"] = before
            if after:
                rule["toForm"] = after
            graph[int(species["evolves_from_species_id"])].append(rule)
    return graph


def evolution_rule(child, candidates):
    row = min(candidates, key=lambda m: (
        m["is_default"] != "1", bool(m["evolved_pokemon_form_id"]), int(m["id"])
    ))
    level = int(row["minimum_level"] or 0)
    friendship = int(row["minimum_happiness"] or 0)
    if not level and not friendship:
        level, friendship = 20, 80
    rule = {"to": child, "level": min(level or 1, 100), "friendship": friendship}
    if row["evolution_trigger_id"] == "3" and row["trigger_item_id"] in EVOLUTION_STONES:
        rule["originalItem"] = EVOLUTION_STONES[row["trigger_item_id"]]
    # A species can have other methods in addition to trading (e.g. Feebas).
    trade = next((m for m in candidates if m["evolution_trigger_id"] == "2"), None)
    if trade:
        rule["trade"] = True
        if trade["trade_species_id"]:
            rule["tradeWith"] = int(trade["trade_species_id"])
    return rule


def default_pokemon(source):
    defaults = [row for row in rows(source / "pokemon.csv") if row["is_default"] == "1"]
    species_by_pokemon = {int(row["id"]): int(row["species_id"]) for row in defaults}
    if len(defaults) != len(IDS) or set(species_by_pokemon.values()) != IDS:
        raise ValueError("Expected exactly one default Pokémon per species")
    return defaults


def growth_data(source, canonical):
    rates = {1: "slow", 2: "medium-fast", 3: "fast", 4: "medium-slow", 5: "erratic", 6: "fluctuating"}
    return {int(row["species_id"]): {
        "growthRate": rates[int(canonical[int(row["species_id"])]["growth_rate_id"])],
        "baseExp": int(row["base_experience"]),
    } for row in default_pokemon(source)}


def default_stats(source):
    species_by_pokemon = {int(row["id"]): int(row["species_id"]) for row in default_pokemon(source)}
    stats = {number: {} for number in IDS}
    for row in rows(source / "pokemon_stats.csv"):
        number = species_by_pokemon.get(int(row["pokemon_id"]))
        if number is None:
            continue
        stat, value = int(row["stat_id"]), int(row["base_stat"])
        if stat not in range(1, 7) or stat in stats[number] or not 1 <= value <= 255:
            raise ValueError(f"Invalid or duplicate base stat at {number}: {row}")
        stats[number][stat] = value
    for number, values in stats.items():
        if len(values) != 6:
            raise ValueError(f"Expected six base stats for species {number}")
    # PokeAPI stat IDs 1–6 are HP, Attack, Defense, Sp. Atk, Sp. Def, Speed.
    return {number: [values[stat] for stat in range(1, 7)] for number, values in stats.items()}


def capture(row):
    raw = row["capture_rate"].strip()
    if int(row["national_number"]) == 774:
        match = re.fullmatch(r"(\d+)\s*\(Meteorite\)\s*(\d+)\s*\(Core\)", raw)
        if not match:
            raise ValueError(f"Unrecognized Minior capture rates: {raw}")
        rates = list(map(int, match.groups()))
        if rates != [30, 255]:
            raise ValueError(f"Unexpected Minior rates: {rates}")
        return {"captureRate": rates[0], "forms": [
            {"name": name, "captureRate": rate} for name, rate in zip(("유성의 모습", "코어의 모습"), rates)
        ]}
    rate = int(raw)
    if not 0 <= rate <= 255:
        raise ValueError(f"Out-of-range capture rate: {raw}")
    form_names = {
        670: ("빨간 꽃", "노란 꽃", "오렌지색 꽃", "파란 꽃", "하얀 꽃", "영원의꽃"),
        678: ("수컷", "암컷"),
        801: ("일반", "500년 전의 색"),
        978: ("젖힌모습", "늘어진모습", "뻗은모습"),
    }.get(int(row["national_number"]), ())
    return {"captureRate": rate, **({"forms": [{"name": name, "captureRate": rate} for name in form_names]} if form_names else {})}


def build(downloads):
    korean = indexed(downloads / "Pokedex_1-1025_KO.csv", "도감번호")
    stats = indexed(downloads / "archive" / "pokemon_utf8.csv", "national_number")
    source = ROOT / "data" / "source"
    canonical = indexed(source / "pokemon_species.csv", "id")
    graph = evolution_graph(canonical, source)
    base_stats = default_stats(source)
    growth = growth_data(source, canonical)
    catalog = []
    for number in sorted(IDS):
        names, row, species = korean[number], stats[number], canonical[number]
        en = names["영어이름"].strip()
        name = names["한국어이름"].strip()
        generation = int(names["세대"])
        if (not re.search("[가-힣]", name) or en.replace("’", "'") != row["english_name"]
                or GENERATIONS[generation - 1] != row["gen"] or generation != int(species["generation_id"])):
            raise ValueError(f"Inconsistent identity at {number}: {name}, {en}")
        types = [t for t in [row["primary_type"], row["secondary_type"]] if t]
        if not types or not set(types) <= TYPES:
            raise ValueError(f"Unknown types at {number}: {types}")
        sublegendary = row["is_sublegendary"] == "1"
        mythical = "1" in (row["is_mythical"], species["is_mythical"])
        legendary = row["is_legendary"] == "1" or (species["is_legendary"] == "1" and not sublegendary)
        catalog.append({
            "id": number, "name": name, "en": en, "generation": generation,
            "types": types, **capture(row), "sublegendary": sublegendary,
            "legendary": legendary, "mythical": mythical, "special": sublegendary or legendary or mythical,
            "baseStage": not species["evolves_from_species_id"], "evolvesTo": graph[number],
            "stats": base_stats[number], **growth[number],
        })
    apply_regions(catalog, source)
    return catalog


def write_catalog(path, catalog):
    lines = [json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in catalog]
    path.write_bytes(("[\n" + ",\n".join(lines) + "\n]\n").encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=Path.home() / "Downloads")
    parser.add_argument("--output", type=Path, default=ROOT)
    parser.add_argument("--original-images", action="store_true", help="copy original PNGs without Pillow")
    refresh = parser.add_mutually_exclusive_group()
    refresh.add_argument("--stats-only", action="store_true", help="refresh base stats in an existing output catalog")
    refresh.add_argument("--evolutions-only", action="store_true", help="refresh evolutions in an existing output catalog")
    refresh.add_argument("--growth-only", action="store_true", help="refresh growth rates and default base experience")
    refresh.add_argument("--regional-only", action="store_true", help="refresh regional forms and form-specific evolutions")
    args = parser.parse_args()
    catalog_path = args.output / "data" / "pokedex.json"
    if args.stats_only or args.evolutions_only or args.growth_only or args.regional_only:
        catalog = json.loads(catalog_path.read_bytes())
        if [row["id"] for row in catalog] != sorted(IDS):
            raise ValueError("Expected the national catalog in order")
        source = ROOT / "data" / "source"
        if args.growth_only:
            growth = growth_data(source, indexed(source / "pokemon_species.csv", "id"))
            for row in catalog:
                row.update(growth[row["id"]])
            write_catalog(catalog_path, catalog)
            return
        if args.regional_only:
            apply_regions(catalog, source)
        if args.evolutions_only or args.regional_only:
            field, values = "evolvesTo", evolution_graph(indexed(source / "pokemon_species.csv", "id"), source)
        else:
            field, values = "stats", default_stats(source)
        for row in catalog:
            row[field] = values[row["id"]]
        write_catalog(catalog_path, catalog)
        print(f"Refreshed {field} for {len(catalog)} species")
        return
    catalog = build(args.downloads)
    image_dir = args.downloads / "archive" / "small_images"
    if (image_dir / "small_images").is_dir():
        image_dir = image_dir / "small_images"
    images = {int(p.stem): p for p in image_dir.glob("*.png") if p.stem.isdecimal()}
    if set(images) != IDS:
        raise ValueError("Incomplete sprite set")
    if not args.original_images:
        from PIL import Image
    target = args.output / "sprites" / "dex"
    target.mkdir(parents=True, exist_ok=True)
    for number, path in sorted(images.items()):
        output = target / f"{number}.png"
        if args.original_images:
            shutil.copyfile(path, output)
        else:
            with Image.open(path) as source:
                rgba = source.convert("RGBA")
                rgba.thumbnail((160, 160), Image.Resampling.LANCZOS)
                rgba.quantize(colors=128, method=Image.Quantize.FASTOCTREE).save(output, optimize=True)
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    write_catalog(catalog_path, catalog)
    print(f"{len(catalog)} species, {sum(len(s['evolvesTo']) for s in catalog)} evolution edges, "
          f"{sum(s['special'] for s in catalog)} special, "
          f"{sum(p.stat().st_size for p in target.glob('*.png')):,} bytes of PNGs")


if __name__ == "__main__":
    main()
