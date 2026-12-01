"""Story panels (features/story): raw Codex PNGs -> src/web/public/assets/img/story/*.webp, each at most 100 KB.

Raw PNGs (1536x1024) go in tools/assets/.cache/raw/story/<name>.png (names in NAMES below; prompts in
tools/assets/prompts/story-*.txt). Each panel is kept as wide as the budget allows: the largest width whose webp still
fits in 100 KB at quality >= 52 (else 960 px at the quality that fits). Needs Python 3 + Pillow.

    python tools/assets/story_images.py
"""
from io import BytesIO
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
RAW = HERE / '.cache' / 'raw' / 'story'
OUT = HERE.parent.parent / 'src' / 'web' / 'public' / 'assets' / 'img' / 'story'
NAMES = [
    'story-festival', 'story-eclipse', 'story-ruins', 'story-heroes', 'story-rebuild', 'story-arena', 'story-tower',
    'story-hope', 'zone-garden', 'zone-gate', 'zone-lanterns', 'zone-summit',
]
BUDGET = 100 * 1024
WIDTHS = [1280, 1152, 1024, 960]


def encode(im: Image.Image, q: int) -> bytes:
    b = BytesIO()
    im.save(b, 'WEBP', quality=q, method=6)
    return b.getvalue()


def fit(src: Image.Image) -> tuple[bytes, int, int]:
    for w in WIDTHS:
        im = src.resize((w, round(src.height * w / src.width)), Image.LANCZOS) if w != src.width else src
        for q in range(80, 49, -4):
            data = encode(im, q)
            if len(data) <= BUDGET:
                return data, w, q
    im = src.resize((WIDTHS[-1], round(src.height * WIDTHS[-1] / src.width)), Image.LANCZOS)
    for q in range(56, 20, -4):
        data = encode(im, q)
        if len(data) <= BUDGET:
            return data, WIDTHS[-1], q
    raise SystemExit('cannot fit the budget')


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    for n in NAMES:
        src = Image.open(RAW / f'{n}.png').convert('RGB')
        data, w, q = fit(src)
        (OUT / f'{n}.webp').write_bytes(data)
        total += len(data)
        print(f'{n:16} {w}px q{q} {len(data) // 1024} KB')
    print(f'total {total // 1024} KB')


if __name__ == '__main__':
    main()
