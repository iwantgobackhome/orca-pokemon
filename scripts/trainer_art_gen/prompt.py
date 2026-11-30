"""Print the original Codex image-generation prompt and its reference filename."""
import argparse
import json
from pathlib import Path


HERE = Path(__file__).parent
STYLE_REFERENCE = ("The attached image is solely the studio style reference. Create the different original person "
                   "described here. Match its simple big eyes, apparent age-appropriate proportions, line weight "
                   "and flat animated shading, not its costume or face.")
FRAMING = ("Leave clear green space on all four sides. Make the silhouette compact enough that the full body, "
           "footwear, prop and hands fit easily inside a 2:3 portrait.")
ACTIONS = {
    "throw": "Shift weight forward and separate the throwing arm from the face. Secure the signature prop with the other arm, a sling or the belt, so both hands are physically plausible. Show one cartridge only.",
    "lose": "A rueful or disappointed smile, dropped head and shoulders. Lower the signature tool in one hand. Keep dignity and preserve the strong original silhouette.",
}
PILOT = {"frontend-v0": "frontend", "sre-v0": "sre", "gym-spout": "samju", "champion-release": "byeolmoa"}
RETAKES = {
    "contest-v0": "The large amber glass hourglass is the profession's identifying prop. Retain it upright in the left hand near the chest; tuck the squared paper under that arm. The right hand alone throws the small teal cartridge. Keep the glass and its gold frame easy to distinguish.",
    "contest-v1": "The large amber glass hourglass is the profession's identifying prop. Retain it upright in the left hand near the chest; tuck the squared paper under that arm. The right hand alone throws the small teal cartridge. Keep the glass and its gold frame easy to distinguish.",
    "devops-v0": "Keep the large folded turquoise deployment case under the left forearm, its large flat face and ivory cloud arrow visible to the viewer; pitch with the right hand only.",
    "ml-v1": "Keep the heatmap card held up and facing the viewer in the left hand at shoulder height. The shoulder bag stays at the hip, the other hand pitches the cartridge.",
    "ml-v2": "Keep the held square dark grid chart with its colorful cells clearly displayed in the left hand, distinct from the strapped amber graph bag. Pitch with the right hand.",
}


def prompt(actor, pose, first_attempt=False):
    spec = json.loads((HERE / "prompts.json").read_text("utf-8"))
    jobs = json.loads((HERE / "job-designs.json").read_text("utf-8"))
    league = json.loads((HERE / "league-designs.json").read_text("utf-8"))
    legends = json.loads((HERE.parents[1] / "data/legends.json").read_text("utf-8"))
    legend = next((row for row in legends if row["id"] == actor), None)
    frame = spec["poses"][pose]
    capsule = [spec["capsule"]] if pose == "throw" else []
    if legend:
        reference = "sprites/trainers/league/gym-spout/idle.png" if pose == "idle" else actor + "-idle.png"
        style = spec["style"].replace("Design a wholly original identity.", "")
        direction = ("Use the attached approved trainer solely as a style reference. Create a respectful stylized "
                     "caricature of the public figure described below." if pose == "idle" else ACTIONS[pose])
        parts = [style, legend["design"], frame, *capsule, direction, FRAMING]
    elif actor in PILOT:
        key = PILOT[actor]
        if pose == "lose" and pose not in spec["directions"][key]:
            raise ValueError(f"No defeat pose for {actor}")
        reference = None if pose == "idle" else key + "-idle.png"
        parts = [spec["style"], spec["characters"][key], frame, *capsule]
        if pose != "idle":
            parts.append(spec["directions"][key][pose])
    elif actor in league:
        reference = "samju-idle.png" if pose == "idle" else actor + "-idle.png"
        parts = ([spec["style"], STYLE_REFERENCE, league[actor], frame, FRAMING] if pose == "idle" else
                 [spec["style"], league[actor], frame, *capsule, ACTIONS[pose], FRAMING])
    else:
        key, sep, variant = actor.rpartition("-v")
        if not sep or variant not in ("0", "1", "2") or pose == "lose":
            raise ValueError(f"Unknown daily actor or pose: {actor} {pose}")
        for index, row in enumerate(jobs):
            if row["id"] == key:
                break
        else:
            raise ValueError(f"Unknown job: {key}")
        desc = row["job"] + ". " + row["design"]
        if pose == "idle":
            reference = ("frontend", "sre", "samju")[index % 3] + "-idle.png"
            identity = "Portray this distinct person: " + row["variants"][int(variant)] + "."
            parts = [spec["style"], STYLE_REFERENCE, desc, identity, frame, FRAMING]
        else:
            reference = actor + "-idle.png"
            parts = [spec["style"], desc, "Identity and outfit locked to the attached idle reference.",
                     frame, *capsule, ACTIONS[pose], FRAMING]
            if actor in RETAKES and not first_attempt:
                parts.append(RETAKES[actor])
    return reference, "\n".join(parts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("actor", help="e.g. frontend-v1 or gym-thread")
    parser.add_argument("pose", choices=("idle", "throw", "lose"))
    parser.add_argument("--first-attempt", action="store_true", help="omit the retake's prop correction")
    args = parser.parse_args()
    reference, text = prompt(args.actor, args.pose, args.first_attempt)
    print("Reference:", reference or "(none)", "\n")
    print(text)
