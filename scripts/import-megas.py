"""Rebuild the Mega form catalog from the local PokéAPI CSVs.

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

# Champions Regulation M-D, December 2026. No published ability yet for the
# other five form IDs. Prefer future CSV entries over this supplement.
# https://www.serebii.net/pokemonchampions/megaabilities.shtml
MISSING_ABILITIES = {
    10301: None, 10311: "water-compaction", 10312: None, 10317: None,
    10318: None, 10319: None, 10322: "special-order", 10323: "special-order",
    10324: "special-order",
}
INDIVIDUAL_FORMS = {
    10296: "영원의꽃", 10314: "수컷", 10326: "암컷",
    10317: "일반", 10318: "500년 전의 색",
    10322: "젖힌모습", 10323: "늘어진모습", 10324: "뻗은모습",
}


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
        match = re.fullmatch(r".+-mega(?:-([xyz]))?", row["identifier"])
        if not match:
            continue
        species = int(row["species_id"])
        suffix = match.group(1) or ""
        ability = abilities[slots[number][1]] if 1 in slots[number] else MISSING_ABILITIES[number]
        individual = INDIVIDUAL_FORMS.get(number)
        forms.append(dict(pokemonId=number, speciesId=species, stone=suffix or "mega",
                          name="메가" + names[species] + suffix.upper() + (f"({individual})" if individual else ""),
                          types=[TYPES[t - 1] for _, t in sorted(types[number].items())],
                          stats=[stats[number][i] for i in range(1, 7)],
                          ability=ability if ability in supported else None,
                          **({"form": individual} if individual else {})))
    if len(forms) != 97:
        raise ValueError(f"Expected 97 Mega forms, found {len(forms)}")
    return sorted(forms, key=lambda r: (r["speciesId"], r["stone"], r["pokemonId"]))


if __name__ == "__main__":
    records = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in catalog()]
    (DATA / "megas.json").write_bytes(("[\n" + ",\n".join(records) + "\n]\n").encode())
    print(f"{len(records)} Mega forms")
