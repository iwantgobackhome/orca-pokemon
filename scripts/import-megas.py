"""Rebuild the Generation VI Mega form catalog from the local PokéAPI CSVs.

pokemon_types.csv comes from the same 7764ee08de86ac11031ae2b883b598599af2b960
PokéAPI revision as the other CSVs. The ordinary Pokédex import has default
species types only. Form IDs, not species IDs, select types here.
"""
import csv
import json
import re
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
TYPES = "normal fighting flying poison ground rock bug ghost steel fire water grass electric psychic ice dragon dark fairy".split()


def rows(name):
    with (DATA / "source" / (name + ".csv")).open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def by_slot(name, slot, field):
    groups = defaultdict(dict)
    for row in rows(name):
        values = groups[int(row["pokemon_id"])]
        index = int(row[slot])
        if index in values:
            raise ValueError(f"Duplicate slot in {name}: {row}")
        values[index] = int(row[field])
    return groups


def catalog():
    names = {r["id"]: r["name"] for r in json.loads((DATA / "pokedex.json").read_bytes())}
    supported = json.loads((DATA / "abilities.json").read_bytes())["names"]
    abilities = {int(r["id"]): r["identifier"] for r in rows("abilities")}
    slots = by_slot("pokemon_abilities", "slot", "ability_id")
    types = by_slot("pokemon_types", "slot", "type_id")
    stats = by_slot("pokemon_stats", "stat_id", "base_stat")
    forms = []
    for row in rows("pokemon"):
        number = int(row["id"])
        match = re.fullmatch(r".+-mega(?:-([xy]))?", row["identifier"])
        if not 10033 <= number <= 10090 or not match:
            continue
        species = int(row["species_id"])
        suffix = match.group(1) or ""
        ability = abilities[slots[number][1]]
        forms.append(dict(pokemonId=number, speciesId=species, stone=suffix or "mega",
                          name="메가" + names[species] + suffix.upper(),
                          types=[TYPES[t - 1] for _, t in sorted(types[number].items())],
                          stats=[stats[number][i] for i in range(1, 7)],
                          ability=ability if ability in supported else None))
    if len(forms) != 48 or len({r["speciesId"] for r in forms}) != 46:
        raise ValueError("Expected 48 Generation VI forms and 46 species")
    return sorted(forms, key=lambda r: (r["speciesId"], r["stone"]))


if __name__ == "__main__":
    records = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in catalog()]
    (DATA / "megas.json").write_bytes(("[\n" + ",\n".join(records) + "\n]\n").encode())
