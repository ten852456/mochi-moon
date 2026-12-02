"""Review sheet of every skill icon + archetype emblem at 128, 64 and 40 px on the dark UI colour and on light.
Usage: python tools/assets/contact_sheet.py <out.png>
       python tools/assets/contact_sheet.py <out.png> --stages   town landmark looks: full size, then at the map's real
       size (92 px wide, and 184 px for a 2x screen) on the dark UI colour and on the town's moon ground"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

IMG = Path(__file__).resolve().parents[2] / "src/web/public/assets/img"


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    out = Path(args[0]) if args else Path("icons-contact-sheet.png")
    icons = sorted((IMG / "skills").glob("*.webp")) + sorted((IMG / "arch").glob("*.webp"))
    cols, cell = 8, 250
    rows = (len(icons) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell, rows * cell), "#1d1838")
    d = ImageDraw.Draw(sheet)
    for i, p in enumerate(icons):
        x, y = (i % cols) * cell, (i // cols) * cell
        if p.parent.name == "arch":
            d.rectangle((x, y, x + cell - 1, y + cell - 1), fill="#2b2455")
        d.rectangle((x + 140, y + 140, x + 245, y + 205), fill="#f4eefc")  # light-background check
        ic = Image.open(p).convert("RGBA")
        sheet.paste(ic, (x + 6, y + 6), ic)
        for s, (ox, oy) in ((64, (x + 140, y + 10)), (40, (x + 150, y + 85)), (40, (x + 150, y + 152))):
            small = ic.resize((s, s), Image.LANCZOS)
            sheet.paste(small, (ox, oy), small)
        small = ic.resize((32, 32), Image.LANCZOS)
        sheet.paste(small, (x + 205, y + 157), small)
        d.text((x + 8, y + 215), f"{p.parent.name}/{p.stem}", fill="#ffffff")
    sheet.save(out)
    print(out)


def stages(out: Path):
    looks = ["", "-ruin", "-repaired", "-gold", "-moon"]
    rows = [b for b in ("lumber", "mine", "shrine")]
    cell_w, cell_h = 380, 640
    sheet = Image.new("RGB", (cell_w * len(looks), cell_h * len(rows)), "#1d1838")
    d = ImageDraw.Draw(sheet)
    for r, b in enumerate(rows):
        for c, look in enumerate(looks):
            p = IMG / f"td-{b}{look}.webp"
            x, y = c * cell_w, r * cell_h
            if not p.exists():
                d.text((x + 10, y + 10), f"td-{b}{look}: none", fill="#9a92ba")
                continue
            im = Image.open(p).convert("RGBA")
            sheet.paste(im, (x + 10, y + 10), im)
            d.rectangle((x + 10, y + 420, x + 370, y + 620), fill="#a096cc")  # moon ground check
            for w, ox, oy, bg in ((92, 20, 430, None), (184, 130, 430, None), (92, 20, 530, "#1d1838")):
                small = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
                if bg:
                    d.rectangle((x + ox, y + oy, x + ox + w, y + oy + small.height), fill=bg)
                sheet.paste(small, (x + ox, y + oy), small)
            d.text((x + 10, y + 624), f"td-{b}{look or ' (complete)'} {im.width}x{im.height} {p.stat().st_size // 1024} KB", fill="#ffffff")
    sheet.save(out)
    print(out)


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--stages" in sys.argv:
        stages(Path(args[0]) if args else Path("stages-contact-sheet.png"))
    else:
        main()
