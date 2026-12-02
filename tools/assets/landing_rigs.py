"""Packs the frames of landing_rigs.mjs into one sprite strip per monster and clip (webp, alpha), for the landing page.

    python tools/assets/landing_rigs.py <frames dir>

Every strip is frames side by side; src/web/landing/landing.css knows how many. Idle plays there and back, so it has no seam.
"""
import glob
import os
import sys

from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '../../src/web/public/assets/img/site/rigs')
os.makedirs(OUT, exist_ok=True)


def drop_faint(im, floor=80):
    r, g, b, a = im.split()
    a = a.point(lambda v: 0 if v <= floor else min(255, int((v - floor) * 255 / (255 - floor))))
    return Image.merge('RGBA', (r, g, b, a))


ids = sorted({os.path.basename(f).split('-')[0] for f in glob.glob(os.path.join(SRC, '*-idle-*.png'))})
total = 0
for i in ids:
    for clip, pick in (('idle', range(0, 10, 2)), ('act', range(0, 10))):
        fs = [Image.open(os.path.join(SRC, f'{i}-{clip}-{n:02d}.png')).convert('RGBA') for n in pick]
        if i in ('wraith', 'wisp', 'hydra'):
            # their added glows leave faint squares on a transparent canvas: drop the faintest alpha
            fs = [drop_faint(f) for f in fs]
        w, h = fs[0].size
        strip = Image.new('RGBA', (w * len(fs), h))
        for n, f in enumerate(fs):
            strip.paste(f, (n * w, 0))
        out = os.path.join(OUT, f'{i}-{clip}.webp')
        strip.save(out, quality=78, alpha_quality=85, method=6)
        total += os.path.getsize(out)
        print(f'{i}-{clip}', len(fs), (w, h), os.path.getsize(out) // 1024, 'KB')
print('total', total // 1024, 'KB')
