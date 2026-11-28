"""Build data/egg-groups.json from the vendored PokeAPI CSVs, offline.

Source: https://github.com/PokeAPI/pokeapi/tree/7764ee08de86ac11031ae2b883b598599af2b960/data/v2/csv
"""

import csv
import json
from collections import defaultdict
from pathlib import Path


data = Path(__file__).resolve().parents[1] / "data"
with (data / "source/egg_groups.csv").open(encoding="utf-8", newline="") as file:
    names = {int(row["id"]): row["identifier"] for row in csv.DictReader(file)}

groups = defaultdict(list)
with (data / "source/pokemon_egg_groups.csv").open(encoding="utf-8", newline="") as file:
    for row in csv.DictReader(file):
        groups[int(row["species_id"])].append(names[int(row["egg_group_id"])])

if set(groups) != set(range(1, 1026)) or any(len(g) != len(set(g)) for g in groups.values()):
    raise ValueError("Expected distinct egg groups for each of the 1,025 species")

lines = [f'  "{species}": {json.dumps(groups[species])}' for species in sorted(groups)]
(data / "egg-groups.json").write_bytes(("{\n" + ",\n".join(lines) + "\n}\n").encode("utf-8"))
