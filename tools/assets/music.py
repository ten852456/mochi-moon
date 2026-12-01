"""The game's music loops, rebuilt on the main theme (theme.py) and the rules in musickit.py (docs/design/MUSIC.md).

Seamless loops (note tails and the reverb tail wrap around to the start):
- town    32 bars A A2 B A'' at 72 bpm (107 s), C major: bell / flute / marimba melody, pad, soft bass, no drums. The
          last A is re-harmonised (A''), and the last bar walks up into bar 1. audio.ts plays it twice, then fades to
          `ambient` for 30-120 s (research: pauses help), then back.
- ambient 24 s night bed for those gaps: wind, a few crickets, a distant chime. No melody.
- shop    24 bars at 92 bpm with a light swing: a calm bed on a slowly moving progression, only short rotating
          fragments of the cell; a thin middle and a fuller lift so it breathes.
- battle  32 bars at 136 bpm, A minor (i - bVII - bVI): the theme twice as fast (A, then A2 a third higher), a
          quieter breakdown with the B phrase as a counter-melody, the theme a third higher with a fuller kit, a drive
          section without melody that turns on E back to bar 1. audio.ts keeps its place within a run.
- victory 16 bars at 120 bpm: phrase A slowed down (twice as long), a chord change every bar, ending bVI - bVII - I.
One-shot: defeat (4.5 s): the cell in C minor, slow, falling onto iv. It takes the place of the `lose` SFX at a lost KO.

Run: python tools/assets/music.py [names] -> src/web/public/assets/music/<name>.ogg + .mp3, OST copies in
tools/assets/.cache/ost/. Then python tools/assets/music_check.py.
"""
import sys

import numpy as np

import theme as T
from musickit import (Score, brass, crash, fm, hat, highpass, level, marimba, pad, pbass, pbell, pkick, pluck, ptom, shaker,
                      snare, soft_lead, strings)
from synth import OUT, SR

MEL = 72


def pad_chord(sc, notes, t, d, gain, a=0.6, r=0.9):
    for j, n in enumerate(notes):
        sc.add("bed", pad(n, d + 0.4, a=a, r=r), t, gain, pan=(j - (len(notes) - 1) / 2) * 0.25, kind="pad", m=n, vel=0.04)


def bass_notes(sc, root, t, spb, gain, pattern=((0, 0), (2, 7)), decay=3.0, d=0.8):
    for off, step in pattern:
        sc.add("bed", pbass(root + step, d, decay), t + off * spb, gain, kind="bass", m=root + step, jitter=0.004)


# chord colours in scale steps from the root; a chord that comes back gets the next colour, so no two bars sound alike
COLOURS = {"7": (0, 2, 4, 6), "add9": (0, 2, 4, 8), "6": (0, 2, 4, 5), "sus4": (0, 3, 4, 6), "9": (0, 2, 4, 6, 8), "tri": (0, 2, 4)}


class Colourist:
    def __init__(self, cycle):
        self.cycle = cycle
        self.seen = {}

    def __call__(self, deg, key=60, scale="major", plain=False):
        """the chord on a degree in its next colour (plain = a 7th chord, for bars where a phrase ends)"""
        k = self.seen.get((deg, scale), 0)
        self.seen[(deg, scale)] = k + 1
        steps = COLOURS["7" if plain else self.cycle[k % len(self.cycle)]]
        return [T.midi(deg + st, key, scale) for st in steps]


# bass patterns (beat, semitones from the root) that rotate per bar
BASS_WALKS = [((0, 0), (2, 7)), ((0, 0), (2, 4)), ((0, 0), (3, -2)), ((0, 0), (2, 7), (3, 9))]


# ------------------------------------------------------------------ town
# A'' (the last A): the same melody over new chords: vi iii IV ii | I ii V I
A_RE = [5, 2, 3, 1, 0, 1, 4, 0]
# A2 opens on different chords from A: I iii IV V
A2_RE = [0, 2, 3, 4] + T.A2_CHORDS[4:]


def town():
    bpm = 72
    spb = 60 / bpm
    form = [("A", T.A_CHORDS, "bell", 1.0), ("A2", A2_RE, "flute", 0.92), ("B", T.B_CHORDS, "marimba", 0.8),
            ("A", A_RE, "bell", 1.0)]
    sc = Score(32 * 4 * spb, seed=11, loop=True)
    colour = Colourist(["7", "add9", "6", "sus4", "9"])
    for k, (name, chords, voice, lvl) in enumerate(form):
        notes = T.PHRASES[name][0]
        t0 = k * 32 * spb
        mel = T.realise(notes, MEL)
        if voice == "bell":
            sc.phrase(mel, t0, spb, lambda m, L: pbell(m, max(1.4, L), 2.2), 0.3 * lvl, T.chord_pcs(chords[-1], 60), stem="bright")
        elif voice == "flute":
            sc.phrase(mel, t0, spb, soft_lead, 0.21 * lvl, T.chord_pcs(chords[-1], 60))
        else:
            sc.phrase(mel, t0, spb, lambda m, L: marimba(m, 0.7), 0.28 * lvl, T.chord_pcs(chords[-1], 60))
        for i, deg in enumerate(chords):
            tb = t0 + i * 4 * spb
            sc.bar(tb)
            pad_chord(sc, colour(deg, plain=i == len(chords) - 1), tb, 4 * spb, 0.045 * lvl)
            bass_notes(sc, T.chord(deg, 48)[0], tb, spb, 0.15 * lvl, pattern=BASS_WALKS[(k * 8 + i) % len(BASS_WALKS)])
            n = T.chord(deg, 72)
            for j, b in enumerate((1, 3)):  # a soft broken chord on beats 2 and 4
                sc.add("bright", marimba(n[(i + j) % 3], 0.5), tb + b * spb, 0.05 * lvl, pan=-0.3, kind="arp", m=n[(i + j) % 3])
    # the last bar walks up into bar 1 (G A B -> C), so the loop point is a step, not a stop
    tb = 31 * 4 * spb
    for j, m in enumerate((79, 81, 83)):
        sc.add("bright", pbell(m, 1.4, 2.2), tb + (1 + j) * spb, 0.22, kind="line", m=m, jitter=0.01)
    L, R = sc.mix((2.8, 0.3))
    return L, R, sc.meta(profile="town", bpm=bpm)


def ambient():
    """night sounds for the gaps between town passes: wind, a few crickets, a distant chime (no melody)"""
    dur = 24.0
    sc = Score(dur, seed=12, loop=True)
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(5)
    x = rng.standard_normal(n)
    x = np.convolve(np.concatenate([x[-40:], x, x[:40]]), np.ones(40) / 40, mode="same")[40:-40]  # circular smoothing
    w = highpass(x, 200)  # wind, nothing a phone can't play
    # two slow gusts per loop; the curve is at its (flat) lowest right at the loop point, so the seam is smooth
    w *= (0.55 - 0.45 * np.cos(2 * np.pi * t / dur * 2)) / (np.max(np.abs(w)) + 1e-9)
    sc.add("bed", w, 0, 0.5, kind="fx")
    for c in range(9):  # crickets: short soft chirps around 5.6 kHz, in little groups
        t0 = 1.0 + c * (dur - 3.0) / 9 + rng.uniform(0, 1.0)  # never in the first or last second: the loop point stays smooth
        for k in range(3):
            d = 0.035
            tt = np.arange(int(SR * d)) / SR
            ch = np.sin(2 * np.pi * 5600 * tt) * np.sin(np.pi * tt / d) ** 2
            sc.add("bright", ch, t0 + k * 0.09, 0.025, pan=0.6 if c % 2 else -0.6, kind="fx")
    for t0, m in ((3.0, 88), (11.5, 91), (18.2, 84)):
        sc.add("bright", pbell(m, 3.0, 1.2), t0, 0.04, pan=0.3, kind="chime", m=m)
    L, R = sc.mix((3.0, 0.4))
    return L, R, sc.meta(profile="ambient")


# ------------------------------------------------------------------ shop
SHOP = [1, 4, 0, 5, 2, 5, 1, 4, 3, 2, 1, 4, 0, 3, 1, 4, 3, 4, 2, 5, 1, 4, 0, 0]  # 24 bars, one chord each (C major)
# short answers taken from the theme, one per melody bar (degrees, relative): the cell's start, the whole cell head,
# phrase A's answer (G F E), the cell upside down; fitted to each bar's chord so they end on a chord tone
FRAGS = {"cell3": [(0, 0, 1), (1, 1, 1), (2, 2, 1.5)], "cell4": [(0, 0, 1), (1, 1, 1), (2, 2, 1), (3, 5, 1)],
         "answer": [(0, 4, 1), (1, 3, 1), (2, 2, 1.5)], "down": [(0, 0, 1), (1, -1, 1), (2, -2, 1.5)],
         "rise": [(0, 2, 1), (1, 3, 1), (2, 4, 1.5)]}
SHOP_MEL = {0: "cell3", 2: "cell4", 4: "answer", 6: "down", 12: "rise", 16: "cell4", 18: "answer", 20: "down"}


def fit_to_chord(frag, deg):
    """move a fragment (in scale steps) as little as possible from the chord root so it ends on a chord tone"""
    last = frag[-1][1]
    tones = {deg % 7, (deg + 2) % 7, (deg + 4) % 7}
    s = min((x for x in range(deg - 3, deg + 4) if (last + x) % 7 in tones), key=lambda x: abs(x - deg))
    return T.transpose(frag, s)


def shop():
    bpm = 92
    spb = 60 / bpm
    swing = 0.06
    sc = Score(len(SHOP) * 4 * spb, seed=21, loop=True)
    colour = Colourist(["9", "6", "add9", "7", "sus4"])
    for i, deg in enumerate(SHOP):
        t0 = i * 4 * spb
        sc.bar(t0)
        thin = 8 <= i < 12  # bars 9-12: the bed alone
        lift = 16 <= i < 20  # bars 17-20: a fuller lift
        lvl = 0.7 if thin else 1.2 if lift else 1.0
        ch = colour(deg, plain=i in SHOP_MEL)
        pad_chord(sc, ch, t0, 4 * spb, 0.04 * lvl, a=0.3, r=0.6)
        if not thin:
            top = ch[1:4] + [ch[(i % 3) + 1] + 12]  # a soft comp, swung; its top note moves bar to bar
            for b in (0, 1.5 + swing) + ((2.5 + swing,) if lift else ()):
                for n in top[i % 2: i % 2 + 3]:
                    sc.add("bright", pluck(n + 12, 0.5, bright=0.2, decay=7), t0 + b * spb, 0.035 * lvl, pan=0.25, kind="comp", m=n + 12,
                           jitter=0.006)
            for k in range(8):  # brushed shaker
                sc.drum(shaker(), t0 + (k / 2 + (swing if k % 2 else 0)) * spb, (0.028 + (0.008 if k % 2 == 0 else 0)) * lvl, pan=-0.25)
        root = T.chord(deg, 48)[0]
        walk = BASS_WALKS[i % len(BASS_WALKS)]
        bass_notes(sc, root, t0, spb, 0.17 * lvl, pattern=walk if not lift else walk + ((1.5 + swing, 12),), decay=3)
        if i in SHOP_MEL:
            mel = T.realise(T.shift(fit_to_chord(FRAGS[SHOP_MEL[i]], deg), 0.5), MEL)
            while min(m for _b, m, _l in mel) < MEL:
                mel = [(x, m + 12, l) for x, m, l in mel]
            sc.phrase(mel, t0, spb, lambda m, L: marimba(m, 0.6), 0.17 * lvl, T.chord_pcs(deg, 60))
    L, R = sc.mix((1.8, 0.22))
    return L, R, sc.meta(profile="shop", bpm=bpm)


# ------------------------------------------------------------------ battle
# chords as (degree, scale) in A: Am G F Em Dm E(major, from harmonic minor) C
AM, G, F, EM, DM, E, C = (0, "minor"), (6, "minor"), (5, "minor"), (4, "minor"), (3, "minor"), (4, "harmonic"), (2, "minor")
BB = (1, "phrygian")  # Bb major: the flat-II (Neapolitan), a dramatic turn
BATTLE = [  # (section, chords, level): four different 8-bar sections; phrase endings land on chord tones
    ("A", [AM, G, F, AM, C, G, DM, AM], 1.0),  # the theme twice as fast: A, then A2
    ("B", [F, F, G, G, DM, DM, EM, E], 0.62),  # breakdown: half-time drums, the B phrase as a counter-melody
    ("A3", [F, G, C, AM, DM, F, G, AM], 1.12),  # the theme a third higher, then the B phrase twice as fast; fuller kit
    ("D", [DM, G, C, F, BB, EM, AM, E], 0.85),  # drive: no melody, eight different chords, bII then V back to bar 1
]


def battle():
    bpm = 136
    spb = 60 / bpm
    key, mode = 81, "minor"  # A natural minor: the melody agrees with the bVI / bVII chords (no F# against F)
    total = sum(len(c) for _n, c, _l in BATTLE)
    sc = Score(total * 4 * spb, seed=31, loop=True)
    colour = Colourist(["tri", "sus4", "7", "add9"])
    bar = 0
    for name, chords, lvl in BATTLE:
        t0 = bar * 4 * spb
        half, full, theme = name == "B", name == "A3", name in ("A", "A3")
        voiced = [colour(d, 69, sc_, plain=theme and i in (3, 7) or half and i == 7) for i, (d, sc_) in enumerate(chords)]
        for i, ((deg, scale), ch) in enumerate(zip(chords, voiced)):
            tb = t0 + i * 4 * spb
            sc.bar(tb)
            for j, n in enumerate(ch):
                sc.add("bed", pad(n, 4 * spb + 0.2, a=0.15, r=0.3), tb, 0.03 * lvl, pan=(j - 1.5) * 0.25, kind="pad", m=n, vel=0)
            root = T.midi(deg, 45, scale)
            walk = BASS_WALKS[(bar + i) % len(BASS_WALKS)]
            step = 1 if half else 0.5  # bass in eighths (quarters in the breakdown), with the bar's walking notes
            for k in range(int(4 / step)):
                b = k * step
                off = max((o for o in walk if o[0] <= b), key=lambda o: o[0])[1]
                n = root + off + (12 if k % 4 == 3 else 0)
                sc.add("bed", pbass(n, 0.5 if half else 0.25, 5 if half else 9), tb + b * spb, 0.2 * lvl, kind="bass", m=n, jitter=0.003)
            arp = [ch[0] - 12, ch[1] - 12, ch[2] - 12, ch[-1]]  # the pluck arp plays in every section
            for k in range(8):
                n = arp[(k * (3 if half else 1)) % 4]
                sc.add("bright", pluck(n, 0.18, decay=16), tb + k / 2 * spb, 0.035 * lvl, pan=0.3, kind="arp", m=n, jitter=0.003)
            for k in range(4):
                if not half or k % 2 == 0:
                    sc.drum(pkick(), tb + k * spb, 0.42 * lvl)
                if k in (1, 3) and not (half and k == 1):
                    sc.drum(snare(), tb + k * spb, 0.2 * lvl)
                if not half:
                    sc.drum(hat(), tb + (k + 0.5) * spb, (0.055 + (0.02 if full else 0)) * lvl, pan=0.25)
            if half:
                for b in (2.5, 3.5):
                    sc.drum(ptom(0.3, 230, 170, 10), tb + b * spb, 0.14)
        if theme:
            for k, ph in enumerate(("A", "B") if full else ("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if k == 0 and full or k == 1 and not full:  # a third higher: A2 in A (no exact repeat of A's opening
                    notes = T.transpose(notes, 2)         # before bar 9; it ends on E), the theme's return in A3 (ends on C)
                mel = T.realise(notes, key, mode)
                last = voiced[3 if k == 0 else 7]
                sc.phrase(mel, t0 + k * 16 * spb, spb, lambda m, L: fm(m, L, ratio=1, index=1.2, decay=3), 0.25 * lvl, {x % 12 for x in last})
                if full:  # the "success" layer: the lead doubled an octave up, quietly
                    sc.phrase([(b, m + 12, l) for b, m, l in mel], t0 + k * 16 * spb, spb, lambda m, L: pbell(m, 0.5, 6), 0.04,
                              stem="bright", log=False)
        if half:  # the B phrase as a counter-melody, at its own pace
            sc.phrase(T.realise(T.PHRASES["B"][0], key, "minor"), t0, spb, strings, 0.17, {x % 12 for x in voiced[-1]})
        if name != "D":
            sc.drum(crash(1.6), t0, 0.06 * lvl, stem="bright")
        bar += len(chords)
    for b in (3, 3.25, 3.5, 3.75):  # the last beat: a tom fill back into bar 1
        sc.drum(ptom(0.25, 240, 180, 12), (total - 1) * 4 * spb + b * spb, 0.18)
    L, R = sc.mix((1.2, 0.14))
    return L, R, sc.meta(profile="battle", bpm=bpm)


# ------------------------------------------------------------------ victory
# a chord every bar under the slowed theme, picked so neighbours differ (the theme holds a note across two bars):
# C Am Em Dm | C Em G Bb (bVII, borrowed) | Am Em F D (II, a secondary dominant) | G G, then bVI - bVII - I
VICTORY = [0, 5, 2, 1, 0, 2, 4, (6, "mixolydian"), 5, 2, 3, (1, "lydian"), 4, 4]


def victory():
    bpm = 120
    spb = 60 / bpm
    slow = T.stretch(T.PHRASES["A"][0], 2)  # the theme at half speed: 16 bars
    sc = Score(16 * 4 * spb, seed=41, loop=True)
    sc.phrase(T.realise(slow, MEL), 0, spb, brass, 0.13, T.chord_pcs(0, 60))
    sc.phrase(T.realise(slow, MEL), 0, spb, lambda m, L: pbell(m, 1.4, 2.5), 0.07, stem="bright", log=False)
    colour = Colourist(["7", "add9", "6", "9"])
    for i, deg in enumerate(VICTORY):
        t0 = i * 4 * spb
        sc.bar(t0)
        # a soft start, the band, a two-bar breath without drums, the band again, growing into the cadence
        lvl = 0.8 if i < 4 else 0.6 if 8 <= i < 10 else 1.0 if i < 12 else 1.1
        d, scale = deg if isinstance(deg, tuple) else (deg, "major")
        ch = colour(d, 60, scale)
        pad_chord(sc, ch, t0, 4 * spb, 0.075 * lvl, a=0.3, r=0.5)
        for k in range(8):  # a marimba arpeggio of the bar's chord keeps it moving under the long theme notes
            n = (ch + [ch[0] + 12])[[0, 1, 2, 3, 4, 3, 2, 1][k] % (len(ch) + 1)] + 12
            sc.add("bright", marimba(n, 0.35), t0 + k / 2 * spb, 0.1 * max(lvl, 0.7), pan=-0.3, kind="arp", m=n, jitter=0.004)
        bass_notes(sc, T.chord(d, 48, scale)[0], t0, spb, 0.18 * lvl, pattern=BASS_WALKS[i % len(BASS_WALKS)])
        if lvl >= 1:
            sc.drum(pkick(), t0, 0.35 * lvl)
            sc.drum(pkick(), t0 + 2 * spb, 0.3 * lvl)
            sc.drum(snare(0.16), t0 + spb, 0.12 * lvl)
            sc.drum(snare(0.16), t0 + 3 * spb, 0.12 * lvl)
            for k in range(4):
                sc.drum(shaker(), t0 + (k + 0.5) * spb, 0.04 * lvl, pan=-0.25)
        if i % 4 == 0 and i:
            for j, m in enumerate(T.chord(0, 84)):
                sc.add("bright", pbell(m, 1.2, 3), t0 + (2 + j * 0.25) * spb, 0.035, pan=0.4 - j * 0.3, kind="sparkle", m=m)
    for b, ch in ((14, (56, 60, 63)), (14.5, (58, 62, 65)), (15, (60, 64, 67))):  # bVI - bVII - I (Ab Bb C)
        t0 = b * 4 * spb
        if b == int(b):
            sc.bar(t0)
        d = (2 if b < 15 else 4) * spb
        for j, n in enumerate(ch):
            sc.add("bed", pad(n, d + 0.3, a=0.15, r=0.5), t0, 0.09, pan=(j - 1) * 0.3, kind="pad", m=n, vel=0)
            sc.add("bed", brass(n, d), t0, 0.09, pan=(j - 1) * 0.3, kind="stab", m=n, vel=0)
        sc.add("bed", pbass(ch[0], 0.9, 3), t0, 0.22, kind="bass", m=ch[0])
        sc.drum(ptom(0.5, 230, 170, 6), t0, 0.3)
    bar = 4 * spb  # the melody follows the same arc: soft, full, a breath, full, the cadence on top, easing into the loop
    for stem in ("melody", "bright"):
        sc.envelope(stem, [(0, 0.85), (4 * bar, 0.85), (4.5 * bar, 1.0), (8 * bar, 1.0), (8.5 * bar, 0.7), (10 * bar, 0.7),
                           (10.5 * bar, 1.0), (14 * bar, 1.15), (15 * bar, 1.0), (16 * bar, 0.75)])
    L, R = sc.mix((1.8, 0.22))
    return L, R, sc.meta(profile="victory", bpm=bpm)


# ------------------------------------------------------------------ defeat (one-shot)
def defeat():
    spb = 60 / 70
    sc = Score(4.6, seed=51)
    notes = [(0, 0, 0.5), (0.5, 1, 0.5), (1, 2, 1), (2, 5, 1), (3, 4, 0.5), (3.5, 3, 1.6)]  # C D Eb Ab G F: down onto iv
    sc.phrase(T.realise(notes, MEL, "minor"), 0.05, spb, lambda m, L: pbell(m, max(1.6, L), 1.8), 0.3, T.chord_pcs(3, 60, "minor"),
              stem="bright")
    sc.phrase(T.realise(notes, MEL - 12, "minor"), 0.05, spb, strings, 0.06, log=False)
    for b, deg, d in ((0, 0, 2), (2, 5, 1.5), (3.5, 3, 1.6)):  # i - bVI - iv
        pad_chord(sc, T.chord(deg, 60, "minor"), 0.05 + b * spb, d * spb + 0.2, 0.06, a=0.3, r=1.0)
        root = T.chord(deg, 48, "minor")[0]
        sc.add("bed", pbass(root, 1.6, 2), 0.05 + b * spb, 0.15, kind="bass", m=root)
    sc.bar(0)
    L, R = sc.mix((2.2, 0.3), fade_out=0.5)
    return L, R, sc.meta(profile="defeat")


# file formats: the calm long beds in mono (the mix is built to sound the same in mono; phone speakers are mono),
# battle / victory / defeat in stereo; sizes kept near the old files (MP3 is the fallback for browsers without Vorbis)
PIECES = {
    "town": (town, dict(q_ogg=0, mp3_kbps=32, ar=32000, ch=1, mp3_ar=24000)),
    "ambient": (ambient, dict(q_ogg=-1, mp3_kbps=24, ar=22050, ch=1, target=-30.0)),
    "shop": (shop, dict(q_ogg=0, mp3_kbps=40, ar=32000, ch=1)),
    "battle": (battle, dict(q_ogg=0, mp3_kbps=56, ar=32000)),
    "victory": (victory, dict(q_ogg=0, mp3_kbps=56, ar=32000)),
    "defeat": (defeat, dict(q_ogg=1, mp3_kbps=64)),
}

if __name__ == "__main__":
    for name in sys.argv[1:] or PIECES:
        fn, opts = PIECES[name]
        L, R, meta = fn()
        level(name, L, R, OUT / "music" / name, meta=meta, **opts)
