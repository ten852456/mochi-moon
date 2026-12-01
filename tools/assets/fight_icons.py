"""Fight status icons + the redone line / skill badges (2026-12-01, feat/ui-fight-status).

  python tools/assets/fight_icons.py prompts   # write tools/assets/prompts/fight-*.txt (one Codex run each)
  python tools/assets/fight_icons.py           # raw PNGs → webp badges

Raw PNGs (Codex image generation, see docs/ops/ASSETS.md) go to tools/assets/.cache/raw/fight/<group>/<id>.png,
group = status | line | skills. Output: src/web/public/assets/img/status/<id>.webp (64 px: they are shown at
16-28 px), line/<id>.webp and skills/<id>.webp (128 px, same as the rest of the set).
"""
import sys
from pathlib import Path

from icon_prompts import STYLE
from images import badge, save_max

ROOT = Path(__file__).resolve().parent
RAW = ROOT / ".cache" / "raw" / "fight"
OUT = ROOT.parents[1] / "src" / "web" / "public" / "assets" / "img"

# status chips in the fight: one bold silhouette each, readable at 20 px
STATUS = [
    ("poison", "soft violet #c49cff", "one big fat purple poison droplet with two small round bubbles rising from it"),
    ("dodge", "pastel mint #b6f0c8", "one big bold bright mint-green curved dash arrow swooshing around to the side (a dodge arc), thick and saturated, with two short speed lines"),
    ("wound", "coral red #ff7b5c", "one big pink-red heart cracked clean in two by a bold zig-zag crack, the halves slightly apart"),
    ("burn", "warm orange #ffb070", "one big bold orange and yellow flame (a simple teardrop fire shape, nothing under it)"),
    ("delay", "lime green #d8f5a2", "one bold lime-green wind gust curling round into a big backward (counter-clockwise) rewind arrow"),
    ("slow", "icy blue #9ccbff", "one big cute snail seen from the side with a bold spiral shell (no face)"),
    ("freeze", "icy cyan #9df0ff", "one chunky pale-blue ice cube block with a white shine and a few frost corners"),
    ("power", "warm gold #ffd98f", "one bold flexed arm showing a big round biceps muscle, cream coloured, with a small up arrow"),
    ("charge", "warm gold #ffd98f", "one big bold yellow lightning bolt"),
    ("thorns", "rose pink #ff9ed2", "one round green ball covered in big sharp cream spikes all around, like a chestnut burr"),
    ("haste", "sunny yellow #ffd36e", "two big bold cream forward chevrons (a fast-forward symbol pointing right) with speed lines"),
    ("ironwill", "steel lavender #c6c1e8", "one sturdy grey steel heart with rivets around its edge and a white shine"),
]

LINES = [
    ("dodge", "pastel mint #b6f0c8", "a cute round cream mochi ball leaning to the side to dodge, with two bold mint afterimage outlines of itself behind it and a big curved swoosh"),
    ("heal", "pastel pink #ffb3d9", "a big puffy pink heart with a bold white plus sign on it"),
    ("burn", "warm orange #ffb070", "a big bold orange and red flame with a yellow core"),
    ("poison", "soft violet #c49cff", "a round glass potion flask filled with bubbling purple poison, a drop running down the side"),
    ("wind", "lime green #d8f5a2", "a bold lime-green whirlwind / small tornado swirl with two leaves caught in it"),
]

SKILLS = [
    ("venom", "soft violet #c49cff", "a cute green snake head seen from the side with its mouth open, two white fangs, a fat purple venom drop falling (no other face details than one eye)"),
    ("plague", "soft violet #c49cff", "a puffy purple poison cloud bursting open with a few bubbles flying out"),
    ("sidestep", "pastel mint #b6f0c8", "a cute running boot stepping to the side, leaving a bold mint afterimage of itself"),
    ("tailwind", "lime green #d8f5a2", "a single green leaf riding forward on two bold wind streams with speed lines (no snail, no snowflake)"),
    ("mend", "pastel pink #ffb3d9", "a pink heart with a white sticking-plaster bandage across it"),
    ("blaze", "warm orange #ffb070", "a round fireball flying to the right with a long flame tail"),
    ("scorch", "warm orange #ffb070", "three bold claw-scratch marks made of orange fire"),
    ("icelance", "icy cyan #9df0ff", "a big chunky ice spear with a wide crystal arrowhead pointing diagonally up to the right, thick shaft, frost sparkles"),
    ("glacier", "icy cyan #9df0ff", "a chunky pale-blue glacier: three icy crystal peaks rising from a block of ice"),
]

STATUS_NOTE = """
For THIS set (tiny status icons shown at 20 px in a fight): keep the ring thinner (about 7% of the radius) and make the
symbol much bigger, filling about 75% of the inner disc; one single bold silhouette, no small extras, no stars."""


def item(i, ring, symbol):
    return f"{i}. Ring colour {ring}. Symbol: {symbol}."


def prompts():
    runs = [
        ("fight-status-1", STATUS[:6], STYLE + STATUS_NOTE),
        ("fight-status-2", STATUS[6:], STYLE + STATUS_NOTE),
        ("fight-lines", LINES, STYLE),
        ("fight-skills-1", SKILLS[:5], STYLE),
        ("fight-skills-2", SKILLS[5:], STYLE),
    ]
    # second pass after the contact sheet: status dodge too faint at 20 px, line dodge a blob, venom and ice lance
    # unreadable at 32 px (each is one run of its own, prompt file fight-redo-<group>.txt)
    redo = {"status": [STATUS[1]], "line": [LINES[0]], "skills": [SKILLS[0], SKILLS[7]]}
    for g, rows in redo.items():
        runs.append((f"fight-redo-{g}", rows, STYLE + STATUS_NOTE if g == "status" else STYLE))
    for name, rows, style in runs:
        text = f"Generate {len(rows)} images. {style}\n" + "\n".join(item(i + 1, r, s) for i, (_, r, s) in enumerate(rows)) + "\n"
        (ROOT / "prompts" / f"{name}.txt").write_text(text, encoding="utf-8")
        print(name, ", ".join(x[0] for x in rows))


def build():
    for group, rows, size, kb in (("status", STATUS, 64, 6), ("line", LINES, 128, 16), ("skills", SKILLS, 128, 16)):
        for sid, _, _ in rows:
            src = RAW / group / f"{sid}.png"
            if not src.exists():
                print("missing", src)
                continue
            (OUT / group).mkdir(parents=True, exist_ok=True)
            save_max(badge(src, size), sid, kb, q=90, out=OUT / group)
            print(group, sid)


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
    prompts() if "prompts" in sys.argv[1:] else build()
