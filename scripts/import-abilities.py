"""Build the species battle ability catalog offline from the pinned PokeAPI CSVs."""
import csv
import json
from collections import defaultdict
from pathlib import Path


data = Path(__file__).resolve().parents[1] / "data"
supported = set("""
levitate water-absorb storm-drain volt-absorb lightning-rod flash-fire sap-sipper earth-eater
blaze torrent overgrow swarm thick-fat heatproof solid-rock filter multiscale shadow-shield
sturdy dry-skin adaptability tinted-lens huge-power pure-power scrappy sniper
intimidate regenerator speed-boost moxie
stance-change shields-down zen-mode schooling disguise ice-face zero-to-hero forecast tera-shift
innards-out mega-sol dragonize snow-warning mold-breaker piercing-drill shell-armor eelevate
bulletproof protean fire-mane fairy-aura contrary tough-claws berserk defiant electric-surge
sharpness aura-guard unseen-fist trace iron-fist spicy-spray thermal-exchange water-compaction special-order
chlorophyll swift-swim slush-rush technician static flame-body poison-point guts clear-body inner-focus
own-tempo oblivious hyper-cutter weak-armor natural-cure shed-skin limber leaf-guard battle-armor
hydration ice-body rain-dish beast-boost super-luck water-veil competitive rattled justified fluffy
simple synchronize quick-feet immunity poison-heal marvel-scale flare-boost toxic-boost rough-skin
iron-barbs magic-guard white-smoke
""".split())


def rows(name):
    with (data / "source" / (name + ".csv")).open(encoding="utf-8", newline="") as file:
        yield from csv.DictReader(file)


defaults = {r["id"]: int(r["species_id"]) for r in rows("pokemon") if r["is_default"] == "1"}
keys = {r["id"]: r["identifier"] for r in rows("abilities")}
names = {keys[r["ability_id"]]: r["name"] for r in rows("ability_names")
         if r["local_language_id"] == "3" and keys[r["ability_id"]] in supported}
# Champions Regulation M-D postdates the pinned CSVs. Mega Tatsugiri's three forms:
# https://pokemonkorea.co.kr/pokedex/view/1240 and /1241, /1242.
names.setdefault("special-order", "특상")
slots = defaultdict(list)
for row in rows("pokemon_abilities"):
    species = defaults.get(row["pokemon_id"])
    if species is not None:
        slots[species].append(dict(key=keys[row["ability_id"]], slot=int(row["slot"]), hidden=row["is_hidden"] == "1"))

if set(slots) != set(range(1, 1026)) or set(names) != supported:
    raise ValueError("Incomplete species or Korean ability data")

lines = []
for species, abilities in sorted(slots.items()):
    abilities.sort(key=lambda a: a["slot"])
    if len({a["slot"] for a in abilities}) != len(abilities):
        raise ValueError(f"Duplicate ability slot for species {species}")
    battle = next((a["key"] for a in sorted(abilities, key=lambda a: a["hidden"]) if a["key"] in supported), None)
    lines.append(f'    "{species}": ' + json.dumps(dict(slots=abilities, battle=battle), separators=(",", ":")))

header = json.dumps(dict(sorted(names.items())), ensure_ascii=False, indent=2).replace("\n", "\n  ")
output = '{\n  "names": ' + header + ',\n  "species": {\n' + ",\n".join(lines) + "\n  }\n}\n"
(data / "abilities.json").write_bytes(output.encode("utf-8"))
