"""The game's music loops, rebuilt on the main theme (theme.py) and the rules in musickit.py (docs/design/MUSIC.md).

Seamless loops (note tails and the reverb tail wrap around to the start):
- town    32 bars A A2 B A'' at 72 bpm (107 s), C major: bell / flute / marimba melody, pad, soft bass, no drums. The
          last A is re-harmonised (A''), and the last bar walks up into bar 1. audio.ts plays it twice, then fades to
          `ambient` for 30-120 s (research: pauses help), then back.
- ambient 24 s night bed for those gaps: wind, a few crickets, a distant chime. No melody.
- shop    24 bars at 92 bpm with a light swing: a calm bed on a slowly moving progression, only short rotating
          fragments of the cell; a thin middle and a fuller lift so it breathes.
- battle  the Arena. 32 bars at 152 bpm, A minor: a drop (the theme twice as fast over a dance-floor beat, a rolling
          16th bass and off-beat stabs), a build-up (snare roll that speeds up, a riser), a second drop a third higher
          with brass, a riff section that turns on bII - V back to bar 1. audio.ts keeps its place.
- tower   the Tower climb. 32 bars at 140 bpm, A harmonic minor: taiko, a string ostinato, the theme in brass; a
          climb section where the cell rises a step every two bars; a summit a third higher. Keeps its place too.
- victory 16 bars at 120 bpm: phrase A slowed down (twice as long), a chord change every bar, ending bVI - bVII - I.
One-shot: defeat (4.5 s): the cell in C minor, slow, falling onto iv. It takes the place of the `lose` SFX at a lost KO.

Run: python tools/assets/music.py [names] -> src/web/public/assets/music/<name>.ogg + .mp3, OST copies in
tools/assets/.cache/ost/. Then python tools/assets/music_check.py.
"""
import sys

import numpy as np

import theme as T
from musickit import (Score, brass, crash, fm, gong, hat, highpass, level, marimba, pad, pbass, pbell, pkick, pluck, ptom, shaker,
                      snare, soft_lead, strings, swell)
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


def pump_chord(sc, ch, tb, spb, gain, beats=4):
    """the bar's chord as one pad stroke per beat that swells in after the kick (a side-chain feel without a compressor)"""
    for k in range(beats):
        for j, n in enumerate(ch):
            sc.add("bed", pad(n, spb * 0.92, a=0.07, r=0.1), tb + k * spb + 0.02, gain, pan=(j - 1.5) * 0.25, kind="pad", m=n, vel=0)


def clap(d=0.16):
    """a clap: three quick noise bursts and a short tail, on top of the snare"""
    out = np.zeros(int(SR * d))
    for k, g in ((0, 0.6), (0.011, 0.7), (0.022, 1.0)):
        x = snare(d - k) * g
        i = int(SR * k)
        out[i: i + len(x)] += x[: len(out) - i]
    return out * 0.6


def battle():
    """Arena: 152 bpm, A minor, a dance-floor beat (kick on every beat, open hats on the off-beats, clap on 2 and 4),
    a rolling 16th bass, chord stabs on the off-beats, the theme as a biting lead. A drop, a build-up that snaps into
    the second drop (theme a third higher, brass on top), then a riff section that turns on bII - V back to bar 1."""
    bpm = 152
    spb = 60 / bpm
    key, mode = 81, "minor"
    total = sum(len(c) for _n, c, _l in BATTLE)
    sc = Score(total * 4 * spb, seed=33, loop=True)
    colour = Colourist(["tri", "sus4", "7", "add9"])
    lead = lambda m, L: fm(m, L, ratio=2, index=1.6, decay=4)  # an octave-ratio FM lead: more bite than the old one
    roll16 = (0, 0.75, 1, 1.5, 2, 2.75, 3, 3.5)  # the rolling bass: x..x x.x. x..x x.x. (16ths)
    bar = 0
    for name, chords, lvl in BATTLE:
        t0 = bar * 4 * spb
        build, full, theme, drive = name == "B", name == "A3", name in ("A", "A3"), name == "D"
        voiced = [colour(d, 69, sc_, plain=theme and i in (3, 7) or build and i == 7) for i, (d, sc_) in enumerate(chords)]
        for i, ((deg, scale), ch) in enumerate(zip(chords, voiced)):
            tb = t0 + i * 4 * spb
            sc.bar(tb)
            rise = (i / 7) if build else 0  # the build-up grows bar by bar
            pump_chord(sc, ch, tb, spb, (0.03 + 0.02 * rise) * lvl)
            root = T.midi(deg, 45, scale)
            # bass: the rolling 16ths in the drops and the drive, long notes that start to move in the build-up
            hits = roll16 if not build else ((0, 2) if i < 4 else (0, 1, 2, 3) if i < 6 else (0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5))
            walk = BASS_WALKS[(bar + i) % len(BASS_WALKS)]
            for k, b in enumerate(hits):
                off = max((o for o in walk if o[0] <= b), key=lambda o: o[0])[1]
                n = root + off + (12 if k % 4 == 3 else 0)
                d = 0.2 if not build else 4 / len(hits) * spb * 0.9
                sc.add("bed", pbass(n, d, 10 if not build else 5), tb + b * spb, 0.21 * lvl, kind="bass", m=n, jitter=0.002)
            if not build:  # chord stabs on the off-beats
                for b in (0.5, 1.5, 2.5, 3.5):
                    for j, n in enumerate((ch + [x + 12 for x in ch])[i % 3: i % 3 + 3]):
                        sc.add("bed", brass(n, 0.11), tb + b * spb, 0.045 * lvl, pan=(j - 1) * 0.35, kind="stab", m=n, vel=0.06)
            arp = [ch[0], ch[1], ch[2], ch[-1] + 12 if ch[-1] < ch[2] else ch[-1]]
            if build or drive:  # a pluck arp in the sections without the theme
                for k in range(8):
                    n = arp[(k * 3) % 4]
                    sc.add("bright", pluck(n, 0.16, decay=16), tb + k / 2 * spb, (0.03 + 0.03 * rise) * lvl, pan=0.3, kind="arp", m=n,
                           jitter=0.002)
            # drums
            if build:
                for k in (0, 2) if i < 6 else (0, 1, 2, 3):
                    if i < 7:
                        sc.drum(pkick(), tb + k * spb, 0.36 * lvl)
                step = 1 if i < 4 else 0.5 if i < 6 else 0.25  # the snare roll speeds up: quarters, eighths, sixteenths
                for k in range(int(4 / step)):
                    if i < 4 and k % 2 == 0:
                        continue
                    sc.drum(snare(0.12), tb + k * step * spb, (0.08 + 0.12 * rise) * lvl * (0.7 + 0.3 * k * step / 4))
            else:
                for k in range(4):
                    sc.drum(pkick(), tb + k * spb, 0.44 * lvl)
                    if k in (1, 3):
                        sc.drum(snare(), tb + k * spb, 0.16 * lvl)
                        sc.drum(clap(), tb + k * spb + 0.004, 0.12 * lvl, pan=-0.1)
                    sc.drum(hat(0.11), tb + (k + 0.5) * spb, (0.06 + (0.015 if full else 0)) * lvl, pan=0.25)
                if full or drive:  # a ghost hat before the off-beat drives it on
                    for k in (0.75, 2.75):
                        sc.drum(hat(0.04), tb + k * spb, 0.03 * lvl, pan=-0.25)
            if drive:
                for b in (1.75, 3.25):  # a tom answer in the riff section
                    sc.drum(ptom(0.3, 240, 170, 10), tb + b * spb, 0.13)
        if build:  # the riser over the last four bars, and the B phrase as a counter-melody over the whole build-up
            d = 16 * spb
            sc.add("bright", swell(d, curve=3, lp=10, seed=9), t0 + 4 * 4 * spb, 0.09, kind="fx")
            sc.phrase(T.realise(T.PHRASES["B"][0], key, "minor"), t0, spb, strings, 0.16, {x % 12 for x in voiced[-1]})
        if theme:
            for k, ph in enumerate(("A", "B") if full else ("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if k == 0 and full or k == 1 and not full:
                    notes = T.transpose(notes, 2)
                mel = T.realise(notes, key, mode)
                last = voiced[3 if k == 0 else 7]
                sc.phrase(mel, t0 + k * 16 * spb, spb, lead, 0.24 * lvl, {x % 12 for x in last}, jitter=0.004)
                if full:  # the second drop: brass doubles the lead an octave down, a bell an octave up
                    sc.phrase([(b, m - 12, l) for b, m, l in mel], t0 + k * 16 * spb, spb, brass, 0.06, stem="bed", log=False, jitter=0.004)
                    sc.phrase([(b, m + 12, l) for b, m, l in mel], t0 + k * 16 * spb, spb, lambda m, L: pbell(m, 0.5, 6), 0.035,
                              stem="bright", log=False, jitter=0.004)
        if drive:  # the riff: the cell's rhythm on the chord tones, brass, call and answer
            for i in range(0, 8, 2):
                ch = voiced[i]
                riff = [(0, ch[0] + 12, 0.5), (0.5, ch[1] + 12, 0.5), (1, ch[2] + 12, 0.75), (2, ch[0] + 24, 0.5), (2.5, ch[2] + 12, 1.5)]
                sc.phrase(riff, t0 + i * 4 * spb, spb, brass, 0.08, stem="bed", log=False, jitter=0.003)
        if not build:
            sc.drum(crash(1.6), t0, 0.07 * lvl, stem="bright")
        bar += len(chords)
    for b in (3, 3.25, 3.5, 3.75):  # the last beat: a tom fill back into bar 1
        sc.drum(ptom(0.25, 240, 180, 12), (total - 1) * 4 * spb + b * spb, 0.22)
    L, R = sc.mix((1.0, 0.12))
    return L, R, sc.meta(profile="battle", bpm=bpm)


# ------------------------------------------------------------------ tower
# A harmonic minor for the climb: the major V (E, with G#) gives it its old, high-up colour. Chords (degree, scale):
H_AM, H_E, H_F, H_DM, H_C, H_G, H_BB = (0, "minor"), (4, "harmonic"), (5, "minor"), (3, "minor"), (2, "minor"), (6, "minor"), (1, "phrygian")
TOWER = [  # (section, chords, level)
    ("I", [H_AM, H_F, H_BB, H_E, H_DM, H_C, H_F, H_E], 0.72),  # the door: taiko and the string ostinato, a low horn call
    ("A", [H_AM, H_G, H_DM, H_F, H_BB, H_E, H_F, H_C], 1.0),  # the theme in brass over the full drums
    ("C", [H_AM, H_C, H_G, H_F, H_DM, H_E, H_F, H_DM], 0.86),  # the climb: the cell one step higher every two bars
    ("S", [H_F, H_G, H_AM, H_C, H_DM, H_BB, H_E, H_AM], 1.14),  # the summit: the theme a third higher, bells, bII - V - i
]


def tower():
    """Tower: 140 bpm, A harmonic minor. Taiko and a 16th string ostinato under the theme in brass; a climb section
    where the cell rises one step every two bars; a summit with the theme a third higher; a gong opens each section."""
    bpm = 140
    spb = 60 / bpm
    key = 81
    total = sum(len(c) for _n, c, _l in TOWER)
    sc = Score(total * 4 * spb, seed=61, loop=True)
    colour = Colourist(["tri", "add9", "7", "6", "sus4", "9"])
    taiko = ((0, 0.5), (0.75, 0.25), (1.5, 0.35), (2, 0.45), (3, 0.3), (3.5, 0.4))  # (beat, gain) a war-drum groove
    seen = {}  # a chord that comes back stands on another of its notes in the bass (Am, Am/C, Am/E), so it sounds new
    bar = 0
    for name, chords, lvl in TOWER:
        t0 = bar * 4 * spb
        intro, climb, summit = name == "I", name == "C", name == "S"
        # the climb's cell ends on the odd bars: a plain triad there, so the cell's last note is in the chord
        voiced = [[T.midi(d + st, 69, sc_) for st in (0, 2, 4)] if climb and i % 2 == 1 else colour(d, 69, sc_, plain=i in (3, 7))
                  for i, (d, sc_) in enumerate(chords)]
        sc.add("bed", gong(57, 4.0), t0, 0.12 * lvl, kind="gong", m=57)
        if intro:  # the door: one hit of the whole band on bar 1, so the loop comes round without a drop in level
            sc.drum(pkick(), t0, 0.5)
            sc.drum(crash(1.4), t0, 0.07, stem="bright")
            for j, n in enumerate(voiced[0]):
                sc.add("bed", brass(n, 0.5), t0, 0.1, pan=(j - 1.5) * 0.3, kind="stab", m=n, vel=0)
        for i, ((deg, scale), ch) in enumerate(zip(chords, voiced)):
            tb = t0 + i * 4 * spb
            sc.bar(tb)
            for j, n in enumerate(ch):  # a choir-like pad, held
                sc.add("bed", pad(n, 4 * spb + 0.3, a=0.25, r=0.4), tb, 0.024 * lvl, pan=(j - 1.5) * 0.3, kind="pad", m=n, vel=0)
            inv = seen.get((deg, scale), 0)
            seen[(deg, scale)] = inv + 1
            root = T.midi(deg + 2 * (inv % 3), 45, scale)
            # the string ostinato: root, root, third, root, fifth, root, third, fifth in 8ths (16ths in the climb and summit)
            pat = [0, 0, 1, 0, 2, 0, 1, 2]
            step = 0.25 if (climb or summit) else 0.5
            # one note of the pattern walks through the scale bar by bar (a fifth down each bar), so no two bars match
            top = T.midi((5 - 4 * (bar + i)) % 7, 69, "harmonic")
            for k in range(int(4 / step)):
                v = top if pat[(k + i) % 8] == 2 and k % 2 == 0 else ch[pat[(k + i) % 8]]
                n = v - 12 if v - 12 >= 57 else v
                sc.add("bed", pluck(n, step * spb * 0.9, bright=0.5, decay=12), tb + k * step * spb, 0.036 * lvl, pan=-0.3, kind="arp", m=n,
                       jitter=0.002)
            walk = BASS_WALKS[(bar + i) % len(BASS_WALKS)]
            for k, b in enumerate((0, 1.5, 2, 3)):  # bass on the taiko's strong hits, walking
                n = root + max((o for o in walk if o[0] <= b), key=lambda o: o[0])[1]
                sc.add("bed", pbass(n, 0.4, 6), tb + b * spb, 0.2 * lvl, kind="bass", m=n, jitter=0.002)
            for b, g in taiko:
                sc.drum(ptom(0.5, 200, 150, 7), tb + b * spb, g * 0.4 * lvl)
            if not intro:
                sc.drum(pkick(), tb, 0.36 * lvl)
                sc.drum(pkick(), tb + 2 * spb, 0.3 * lvl)
                sc.drum(snare(), tb + 1 * spb, 0.12 * lvl)
                sc.drum(snare(), tb + 3 * spb, 0.15 * lvl)
                for k in range(4):
                    sc.drum(shaker(), tb + (k + 0.5) * spb, 0.035 * lvl, pan=0.25)
            if climb and i >= 6:  # a snare roll into the summit
                for k in range(8 if i == 6 else 16):
                    st = 0.5 if i == 6 else 0.25
                    sc.drum(snare(0.1), tb + k * st * spb, (0.06 + 0.1 * k * st / 4) * lvl)
        if intro:  # a low horn calls the cell twice, the second time a step higher (under the melody range: not logged)
            for k, s in enumerate((0, 1)):
                call = T.realise(T.shift(T.transpose(T.CELL, s), 0), key - 12, "harmonic")
                sc.phrase(call, t0 + (k * 16 + 4) * spb, spb, brass, 0.07, stem="bed", log=False, jitter=0.004)
        if name in ("A", "S"):
            for k, ph in enumerate(("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if summit and k == 0 or not summit and k == 1:
                    notes = T.transpose(notes, 2)
                mel = T.realise(notes, key, "harmonic")
                last = voiced[3 if k == 0 else 7]
                sc.phrase(mel, t0 + k * 16 * spb, spb, brass, 0.2 * lvl, {x % 12 for x in last}, jitter=0.004)
                sc.phrase(mel, t0 + k * 16 * spb, spb, strings, 0.06 * lvl, log=False, jitter=0.004)
                if summit:
                    sc.phrase([(b, m + 12, l) for b, m, l in mel], t0 + k * 16 * spb, spb, lambda m, L: pbell(m, 0.6, 5), 0.035,
                              stem="bright", log=False, jitter=0.004)
        if climb:  # the cell, one scale step higher every two bars: the climb
            for k in range(4):
                cell = T.realise(T.transpose(T.CELL, k), key, "harmonic")
                sc.phrase(cell, t0 + k * 8 * spb, spb, brass, (0.19 + 0.02 * k) * lvl, {x % 12 for x in voiced[2 * k + 1]}, jitter=0.004)
        bar += len(chords)
    L, R = sc.mix((1.6, 0.18))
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
    "tower": (tower, dict(q_ogg=0, mp3_kbps=56, ar=32000)),
    "victory": (victory, dict(q_ogg=0, mp3_kbps=56, ar=32000)),
    "defeat": (defeat, dict(q_ogg=1, mp3_kbps=64)),
}

if __name__ == "__main__":
    for name in sys.argv[1:] or PIECES:
        fn, opts = PIECES[name]
        L, R, meta = fn()
        level(name, L, R, OUT / "music" / name, meta=meta, **opts)
