"""Turns the pictures of landing_stills.mjs into the landing page's webp files.

    python tools/assets/landing_stills.py <stills dir>

group-wide / group-compact: the first screen (two widths each), heroes: one sheet of ten, monsters: one sheet of eleven
(bosses in bigger cells first, then the commons; landing.css and landing.ts know the cells).
"""
import os
import sys

from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '../../src/web/public/assets/img/site')
os.makedirs(OUT, exist_ok=True)
BOSSES = ['bigslime', 'golem', 'wraith', 'hydra']
MOBS = ['slime', 'bat', 'spore', 'imp', 'boneknight', 'wisp', 'thornbeast']


def load(name):
    return Image.open(os.path.join(SRC, name + '.png')).convert('RGBA')


def drop_faint(im, floor=80):
    """some rigs' added glows leave faint squares on a transparent canvas"""
    r, g, b, a = im.split()
    return Image.merge('RGBA', (r, g, b, a.point(lambda v: 0 if v <= floor else min(255, int((v - floor) * 255 / (255 - floor))))))


def save(im, name, w=None, q=80):
    if w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    out = os.path.join(OUT, name)
    im.save(out, quality=q, alpha_quality=85, method=6)
    print(name, im.size, os.path.getsize(out) // 1024, 'KB')


def cell(name, w, h):
    """a monster cut to its own outline, as big as fits, standing on the cell's floor"""
    im = load('mon-' + name)
    if name in ('wraith', 'wisp', 'hydra'):
        im = drop_faint(im)
    im = im.crop(im.getchannel('A').point(lambda v: 255 if v > 40 else 0).getbbox())
    k = min(w / im.width, h / im.height, 1)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    c = Image.new('RGBA', (w, h))
    c.paste(im, ((w - im.width) // 2, h - im.height))
    return c


save(load('group-wide'), 'group-wide.webp', 1600)
save(load('group-wide'), 'group-wide-l.webp', 1920)
save(load('group-compact'), 'group-compact.webp', 780)
save(load('heroes'), 'heroes.webp', 1120 * 2 * 3 // 4)
sheet = Image.new('RGBA', (4 * 280 + 7 * 160, 224))
for i, n in enumerate(BOSSES):
    sheet.paste(cell(n, 272, 220), (i * 280 + 4, 2))
for i, n in enumerate(MOBS):
    sheet.paste(cell(n, 152, 150), (4 * 280 + i * 160 + 4, 72))
save(sheet, 'monsters.webp')
logo = Image.open(os.path.join(OUT, '../logo.webp')).convert('RGBA')
save(logo.crop(logo.getchannel('A').point(lambda v: 255 if v > 40 else 0).getbbox()), 'logo.webp', 560)
save(Image.open(os.path.join(OUT, '../stardust.webp')).convert('RGBA'), 'icon.webp', 64)
