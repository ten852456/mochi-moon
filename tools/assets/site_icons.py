"""Site icons: favicon.ico, PNG favicons, apple-touch-icon, Android / PWA icons (plain + maskable).

The mascot is the mochi that peeks over the logo (src/web/public/assets/img/logo.webp) with the logo's crescent moon,
redrawn flat in the logo's colours so it stays readable at 16 px (the logo itself is too wide for an icon).
Drawn at 4x and scaled down (smooth edges). Run from the repo root:

    python tools/assets/site_icons.py

Writes src/web/public/favicon.ico and src/web/public/icons/*.png (served at /favicon.ico and /icons/...).
"""

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
PUB = ROOT / "src/web/public"
OUT = PUB / "icons"

# the logo's colours
OUTLINE = (89, 39, 65, 255)
CREAM = (252, 241, 226, 255)
SHADE = (240, 214, 214, 255)
BLUSH = (255, 170, 190, 255)
MOUTH = (150, 50, 80, 255)
TONGUE = (255, 140, 165, 255)
MOON = (251, 224, 151, 255)
MOON_HI = (255, 244, 200, 255)
SKY_TOP = (58, 44, 110, 255)
SKY_BOTTOM = (33, 27, 68, 255)  # = the landing page's theme-color #211b44
STAR = (255, 236, 180, 255)


def sky(size: int, radius: float) -> Image.Image:
    """night-sky square (rounded when radius > 0)"""
    grad = Image.new("RGBA", (size, size))
    d = ImageDraw.Draw(grad)
    for y in range(size):
        t = y / (size - 1)
        d.line([(0, y), (size, y)], fill=tuple(round(SKY_TOP[i] + (SKY_BOTTOM[i] - SKY_TOP[i]) * t) for i in range(3)) + (255,))
    if radius <= 0:
        return grad
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out


def mascot(size: int, detail: bool) -> Image.Image:
    """the moon and the mochi on a transparent square of `size` (unit = size / 100)"""
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    u = size / 100
    ow = 4.2 * u  # outline width

    def box(cx, cy, rx, ry):
        return [(cx - rx) * u, (cy - ry) * u, (cx + rx) * u, (cy + ry) * u]

    # crescent moon, top right: a disc minus an offset disc (cut with a mask so the sky shows through)
    moon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    md = ImageDraw.Draw(moon)
    md.ellipse(box(72, 27, 19, 19), fill=OUTLINE)
    md.ellipse(box(72, 27, 19 - 4.2, 19 - 4.2), fill=MOON)
    if detail:
        md.ellipse(box(64, 21, 3.2, 5), fill=MOON_HI)
    cut = Image.new("L", (size, size), 0)
    ImageDraw.Draw(cut).ellipse(box(82, 18, 15, 15), fill=255)
    moon.paste((0, 0, 0, 0), (0, 0), cut)
    # outline back along the cut edge
    edge = Image.new("L", (size, size), 0)
    ed = ImageDraw.Draw(edge)
    ed.ellipse(box(82, 18, 15 + 4.2, 15 + 4.2), fill=255)
    ed.ellipse(box(82, 18, 15, 15), fill=0)
    inside = Image.new("L", (size, size), 0)
    ImageDraw.Draw(inside).ellipse(box(72, 27, 19, 19), fill=255)
    edge = ImageChops.multiply(edge, inside)
    moon.paste(OUTLINE, (0, 0), edge)
    im.alpha_composite(moon)

    if detail:
        for sx, sy, r in ((22, 20, 2.6), (40, 11, 1.8), (90, 52, 1.6)):
            d.polygon([((sx) * u, (sy - r * 2) * u), ((sx + r * 0.6) * u, (sy - r * 0.6) * u), ((sx + r * 2) * u, sy * u),
                       ((sx + r * 0.6) * u, (sy + r * 0.6) * u), (sx * u, (sy + r * 2) * u), ((sx - r * 0.6) * u, (sy + r * 0.6) * u),
                       ((sx - r * 2) * u, sy * u), ((sx - r * 0.6) * u, (sy - r * 0.6) * u)], fill=STAR)

    # the mochi: a soft dome, wider than tall, sitting low
    d.ellipse(box(47, 66, 38, 30), fill=OUTLINE)
    d.ellipse(box(47, 66, 38 - 4.2, 30 - 4.2), fill=CREAM)
    # bottom shade (the logo's pink-lilac underside)
    shade = Image.new("L", (size, size), 0)
    ImageDraw.Draw(shade).ellipse(box(47, 66, 38 - 4.2, 30 - 4.2), fill=255)
    cutoff = Image.new("L", (size, size), 0)
    ImageDraw.Draw(cutoff).ellipse(box(47, 60, 36, 27), fill=255)
    shade = ImageChops.subtract(shade, cutoff)
    im.paste(SHADE, (0, 0), shade)
    d = ImageDraw.Draw(im)
    if detail:
        d.ellipse(box(30, 50, 6, 4), fill=(255, 255, 255, 255))  # shine
    # closed happy eyes (^ ^)
    ew = 3.6 * u if detail else 5 * u
    for ex in (34, 60):
        pts = [((ex + 5.2 * math.cos(math.radians(a))) * u, (68 - 4.6 * math.sin(math.radians(a))) * u) for a in range(15, 166, 10)]
        d.line(pts, fill=OUTLINE, width=round(ew), joint="curve")
        for x, y in (pts[0], pts[-1]):
            d.ellipse([x - ew / 2, y - ew / 2, x + ew / 2, y + ew / 2], fill=OUTLINE)
    # blush
    d.ellipse(box(25, 74, 6, 3.6), fill=BLUSH)
    d.ellipse(box(69, 74, 6, 3.6), fill=BLUSH)
    # open smile with a tongue
    d.chord(box(47, 71, 7, 7.5), 0, 180, fill=MOUTH)
    if detail:
        d.chord(box(47, 76.5, 4.2, 2.6), 180, 360, fill=TONGUE)
    # the two little hands on the edge
    for hx in (27, 67):
        d.ellipse(box(hx, 92, 9, 6), fill=OUTLINE)
        d.ellipse(box(hx, 92, 9 - 3.6, 6 - 3.6), fill=CREAM)
    return im


def render(px: int, *, pad: float, radius: float, detail: bool, bg: bool = True) -> Image.Image:
    """an icon of `px` pixels: pad = share of the side left around the art (maskable icons need ~10% each side)"""
    big = px * 4 if px >= 64 else 512
    canvas = sky(big, radius * big) if bg else Image.new("RGBA", (big, big), (0, 0, 0, 0))
    inner = round(big * (1 - 2 * pad))
    art = mascot(inner, detail)
    off = (big - inner) // 2
    canvas.alpha_composite(art, (off, off + round(big * pad * 0.15)))
    return canvas.resize((px, px), Image.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    small = {s: render(s, pad=0.02, radius=0.22, detail=s >= 48) for s in (16, 32, 48)}
    for s, im in small.items():
        im.save(OUT / f"favicon-{s}.png", optimize=True)
    small[48].save(PUB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[small[16], small[32]])
    # iOS rounds the corners itself and shows transparency as black: full square
    render(180, pad=0.06, radius=0, detail=True).save(OUT / "apple-touch-icon.png", optimize=True)
    for s in (192, 512):
        render(s, pad=0.04, radius=0.22, detail=True).save(OUT / f"icon-{s}.png", optimize=True)
        # maskable: full square, the art inside the 80% safe circle
        render(s, pad=0.14, radius=0, detail=True).save(OUT / f"icon-maskable-{s}.png", optimize=True)
    print("wrote", PUB / "favicon.ico", "and", ", ".join(sorted(p.name for p in OUT.glob("*.png"))))


if __name__ == "__main__":
    main()
