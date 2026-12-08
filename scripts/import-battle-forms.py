"""Import the battle-only alternates from the same snapshot as the default Pokédex."""
import csv
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
LABELS = {
    "darmanitan-galar-zen": "달마모드",
    "castform-sunny": "태양의 모습", "castform-rainy": "빗방울의 모습", "castform-snowy": "설운의 모습",
    "darmanitan-zen": "달마모드", "aegislash-blade": "블레이드폼", "wishiwashi-school": "군집의 모습",
    "minior-red": "코어의 모습", "mimikyu-busted": "들킨 모습", "eiscue-noice": "나이스페이스",
    "palafin-hero": "마이티폼", "terapagos-terastal": "테라스탈폼",
}


def rows(table):
    with (DATA / "source" / f"{table}.csv").open(encoding="utf8", newline="") as source:
        return list(csv.DictReader(source))


def main():
    stats, types = rows("pokemon_stats"), rows("pokemon_types")
    names = {r["id"]: r["identifier"] for r in rows("types")}
    forms = {}
    for row in rows("pokemon"):
        name, number = row["identifier"], row["id"]
        if name not in LABELS or row["is_default"] != "0":
            continue
        def values(records, order, field):
            return [r[field] for r in sorted(records, key=lambda r: int(r[order])) if r["pokemon_id"] == number]
        forms[number] = dict(speciesId=int(row["species_id"]), name=LABELS[name],
                             stats=list(map(int, values(stats, "stat_id", "base_stat"))),
                             types=[names[t] for t in values(types, "slot", "type_id")])
        assert len(forms[number]["stats"]) == 6 and forms[number]["types"]
    assert len(forms) == len(LABELS)
    (DATA / "battle-forms.json").write_bytes((json.dumps(forms, indent=2, ensure_ascii=False) + "\n").encode())


if __name__ == "__main__":
    main()
