"""Story music (features/story, docs/design/STORY.md, docs/design/MUSIC.md), built from the main theme (theme.py) with
the phone-friendly voices and rules in musickit.py. Numpy only, no samples.

- music/story/prologue.ogg + .mp3: one 63 s score. Its eight sections start exactly where the prologue's panels change
  (PANEL_MS = the panel times in src/web/features/story/storyData.ts; tests/story-check.ts compares them). Recipe
  (research): the motif alone, then harmonised, then the full theme, then a quiet end on the tonic.
- music/story/<zone>.ogg + .mp3: four zone-intro stingers (3.6-5 s): a fragment of the motif re-harmonised per zone,
  the hit at HIT s (when the zone name slams in, story.css), ending on A, the tonic of the battle music the Tower plays.

Levels: musickit.level (two-pass linear, -20 LUFS, true peak <= -1.5 dBTP), OST copies at -14 LUFS in .cache/ost/.
Self-check: python tools/assets/music_check.py. Run: python tools/assets/story_music.py (needs ffmpeg).
"""
import json
import sys

import numpy as np

import theme as T
from musickit import (CACHE, Score, brass, crash, fm, gong, hat, level, marimba, pad, pbass, pbell, pkick, pluck, ptom,
                      shaker, snare, soft_lead, strings, swell)
from synth import OUT, SR, adsr, hz, noise, sweep

# panel times (ms) of the prologue, in order: festival, eclipse, ruins, heroes, rebuild, arena, tower, hope
PANEL_MS = [7600, 7000, 7000, 7000, 7000, 7400, 7400, 8600]
CUES = [sum(PANEL_MS[:i]) / 1000 for i in range(len(PANEL_MS))]
SCORE_LEN = sum(PANEL_MS) / 1000 + 4.0
HIT = 0.62
MEL = 72  # the melody's key note (C5): no melody note under MIDI 72
# mix gain and reverb (seconds, wet) per section: the cinematic parts wetter, the arena drier
SECTION = {
    "festival": (1.0, (1.6, 0.22)), "eclipse": (1.0, (3.0, 0.34)), "ruins": (1.2, (2.8, 0.32)), "oath": (0.95, (2.0, 0.26)),
    "rebuild": (0.95, (1.5, 0.2)), "arena": (0.95, (1.2, 0.14)), "tower": (1.0, (2.8, 0.3)), "hope": (0.85, (2.6, 0.3)),
}


def pads(sc, prog, t0, spb, gain, key=60, scale="major", a=0.4, r=0.7, cut=None):
    """prog = [(beat, degree, beats)]: a soft pad chord (with its 7th) per entry"""
    for b, deg, beats in prog:
        t = t0 + b * spb
        d = beats * spb + 0.35
        if cut is not None:
            d = min(d, cut - t + 0.6)
        for i, n in enumerate(T.chord(deg, key, scale, seventh=True)):
            sc.add("bed", pad(n, d, a=a, r=r), t, gain, pan=(i - 1.5) * 0.25, kind="pad", m=n, vel=0.04)


def basses(sc, prog, t0, spb, gain, key=48, scale="major", pattern=((0, 0),), decay=4.0):
    for b, deg, beats in prog:
        root = T.chord(deg, key, scale)[0]
        for off, step in pattern:
            if off < beats:
                sc.add("bed", pbass(root + step, 0.7, decay), t0 + (b + off) * spb, gain, kind="bass", m=root + step, jitter=0.004)


def bars(sc, t0, spb, beats):
    for b in beats:
        sc.bar(t0 + b * spb)


# ------------------------------------------------------------------ the eight sections (t = 0 at each panel change)
def festival(sc, d):
    """bright, festive: the cell alone on a bell, then the band joins with the cell a third higher"""
    spb = d / 16  # 126 bpm: the panel holds 16 beats
    sc.phrase(T.realise(T.CELL, MEL), 0, spb, lambda m, L: pbell(m, 1.3, 2.6), 0.32, T.chord_pcs(4, 60), stem="bright")
    second = T.realise(T.shift(T.transpose(T.CELL, 2), 8) + [(14, 4, 2)], MEL)
    sc.phrase(second, 0, spb, lambda m, L: marimba(m, 0.55), 0.48, T.chord_pcs(4, 60), cut=d)
    sc.phrase(second, 0, spb, lambda m, L: pbell(m + 12, 0.8, 4), 0.06, stem="bright", log=False, cut=d)
    prog = [(0, 0, 4), (4, 4, 4), (8, 0, 4), (12, 4, 4)]
    pads(sc, prog[1:], 0, spb, 0.06, cut=d)
    basses(sc, prog[2:], 0, spb, 0.24, pattern=((0, 0), (1, 7), (2, 0), (3, 7)))
    for k in range(8, 16):
        if k % 2 == 0:
            sc.drum(pkick(), k * spb, 0.5)
        else:
            sc.drum(snare(0.14), k * spb, 0.12)
        sc.drum(shaker(), (k + 0.5) * spb, 0.05, pan=-0.2)
    sc.drum(ptom(0.5, 240, 170, 7), 8 * spb, 0.3)
    bars(sc, 0, spb, (0, 4, 8, 12))


def eclipse(sc, d):
    """sudden, dark: a boom, a C minor cluster, the cell upside down on strings, lanterns going out"""
    sc.drum(ptom(2.4, 180, 120, 1.4), 0, 0.5)  # a deep boom a phone can still play
    sc.add("bed", gong(48, 4.5), 0, 0.25, kind="gong", m=48)
    sc.drum(crash(3.0), 0, 0.2, stem="bright")
    for i, n in enumerate((48, 55, 60, 63, 68)):  # C minor with a flat sixth
        sc.add("bed", pad(n, d + 0.3, a=0.1, r=1.6, det=0.25), 0.05, 0.065, pan=(i - 2) * 0.25, kind="pad", m=n, vel=0)
    spb = 0.9
    inv = T.realise(T.invert(T.transpose(T.CELL, 7)), MEL, "minor")  # C Bb Ab Eb F
    sc.phrase(inv, 1.2, spb, strings, 0.34, T.chord_pcs(3, 60, "minor"))
    sc.phrase([(b, m - 12, l) for b, m, l in inv], 1.2, spb, strings, 0.08, log=False)
    s, _ = sweep(1400, 220, d * 0.75)  # a cold wind falling
    e, t = adsr(d * 0.75, 1.2, 1.5)
    sc.add("bright", s * e * (0.6 + 0.4 * np.sin(2 * np.pi * 0.7 * t)), 0.4, 0.03, pan=-0.4, kind="fx")
    for i, m in enumerate((84, 81, 79, 76, 74, 72)):  # lanterns going out one by one
        sc.add("bright", pluck(m, 0.6, decay=7), 0.9 + i * 0.6 + i * i * 0.03, 0.1 * (1 - i * 0.12), pan=0.5 - i * 0.18, kind="fx", m=m)
    for t_ in (5.4, 5.75, 6.4, 6.75):  # a slow heartbeat
        sc.drum(ptom(0.4, 170, 125, 9), t_, 0.3)
    bars(sc, 0, 1, (0, 1.2 + 3 * spb))


def ruins(sc, d):
    """sad, sparse: the cell in C minor on a slow music box"""
    spb = 1.0
    sc.phrase(T.realise(T.CELL, MEL, "minor"), 0.3, spb, lambda m, L: pbell(m, 2.2, 1.6), 0.26, T.chord_pcs(0, 60, "minor"),
              stem="bright")
    prog = [(0, 0, 2), (2, 5, 2), (4, 0, 3)]
    pads(sc, prog, 0.3, spb, 0.08, scale="minor", a=0.8, r=1.4, cut=d)
    basses(sc, prog, 0.3, spb, 0.16, scale="minor", decay=1.6)
    sc.add("bed", noise(d, 0.4, lp=40, a=2.0), 0, 0.025, pan=-0.3, kind="fx")
    bars(sc, 0.3, spb, (0, 2, 4))


def oath(sc, d):
    """rising: the cell climbs a step at a time, harmonised, into a drum roll"""
    spb = 0.625  # 96 bpm
    frag = T.fragment(T.CELL, 4)
    seq = frag + T.shift(T.transpose(frag, 1), 4) + [(8, 2, 1), (9, 3, 1), (10, 4, 1), (11, 7, 2.5)]
    mel = T.realise(seq, MEL)  # C D E A, D E F B, E F G C'
    sc.phrase(mel, 0, spb, brass, 0.2, T.chord_pcs(0, 60))
    sc.phrase([(b, m - 12, l) for b, m, l in mel], 0, spb, strings, 0.1, log=False)
    prog = [(0, 3, 4), (4, 4, 4), (8, 5, 3), (11, 0, 2)]
    for k, (b, deg, beats) in enumerate(prog):
        pads(sc, [(b, deg, beats)], 0, spb, 0.05 + 0.015 * k)
        n = T.chord(deg, 72 + 12 * (k // 2))
        for j in range(beats * 2):  # an arpeggio that climbs
            sc.add("bright", pluck(n[j % 3], 0.3, decay=10), (b + j / 2) * spb, 0.04 + 0.01 * k, pan=-0.3, kind="arp", m=n[j % 3])
    basses(sc, prog, 0, spb, 0.24, pattern=((0, 0), (2, 0)))
    k = 0
    while 7.5 + k * 0.25 < d / spb:  # a drum roll that grows into the next panel
        sc.drum(ptom(0.3, 230, 160, 10), (7.5 + k * 0.25) * spb, 0.1 + 0.025 * k)
        k += 1
    sc.drum(crash(1.4), d - 0.02, 0.1, stem="bright")
    bars(sc, 0, spb, (0, 4, 8))


def rebuild(sc, d):
    """warm, busy: phrase A (bars 1-3) on a soft flute over a marimba ostinato and hammer taps"""
    spb = 60 / 104
    sc.phrase(T.realise(T.A[:10], MEL), 0, spb, soft_lead, 0.22, T.chord_pcs(5, 60), cut=d)
    prog = [(0, 0, 4), (4, 4, 4), (8, 5, 4)]
    pads(sc, prog, 0, spb, 0.05, cut=d)
    basses(sc, prog, 0, spb, 0.22, pattern=((0, 0), (1, 7), (2, 0), (3, 7)))
    for b, deg, beats in prog:
        n = T.chord(deg, 72)
        for j in range(beats * 2):
            sc.add("bright", marimba([n[0], n[2], n[1], n[2]][j % 4], 0.3), (b + j / 2) * spb, 0.09, pan=-0.25, kind="arp", m=n[j % 3])
        for j in range(beats):
            sc.drum(marimba(96, 0.06), (b + j + 0.5) * spb, 0.05, pan=0.35, stem="bright")
    bars(sc, 0, spb, (0, 4, 8))


def arena(sc, d):
    """energetic: the theme twice as fast in A minor over i - bVII - bVI - bVII (Am G F G), drier reverb"""
    spb = d / 16  # 130 bpm
    key, mode = 81, "minor"  # natural minor, so the melody has F, not F#, over the F chord
    half = T.stretch(T.A[:11], 0.5)
    mel = T.realise(half + T.shift(T.transpose(half, 2), 8), key, mode)
    sc.phrase(mel, 0, spb, lambda m, L: fm(m, L, ratio=1, index=1.2, decay=3), 0.3, {7, 11, 2}, cut=d)
    triads = [(0, (57, 60, 64)), (4, (55, 59, 62)), (8, (53, 57, 60)), (12, (55, 59, 62))]
    for b, notes in triads:
        for i, n in enumerate(notes):
            sc.add("bed", pad(n + 12, 4 * spb + 0.3, a=0.2, r=0.4), b * spb, 0.04, pan=(i - 1) * 0.3, kind="pad", m=n + 12, vel=0)
        for j in range(8):
            sc.add("bed", pbass(notes[0] + (12 if j % 4 == 3 else 0), 0.25, 9), (b + j / 2) * spb, 0.24, kind="bass", m=notes[0],
                   jitter=0.003)
    for k in range(16):
        sc.drum(pkick(), k * spb, 0.45)
        if k % 2 == 1:
            sc.drum(snare(), k * spb, 0.2)
        sc.drum(hat(), (k + 0.5) * spb, 0.07, pan=0.25)
    for b in (14.5, 15, 15.5):
        sc.drum(ptom(0.25, 240, 180, 12), b * spb, 0.2)
    sc.drum(crash(1.6), 0, 0.08, stem="bright")
    bars(sc, 0, spb, (0, 4, 8, 12))


def tower(sc, d):
    """ominous: a slow fragment in C harmonic minor over i - bVI - bIII - bVI - V, a heartbeat, cold glass, a riser"""
    spb = 0.6
    mel = T.realise(T.stretch(T.fragment(T.CELL, 4), 2) + [(8, 4, 3)], MEL, "harmonic")  # C D Eb Ab ... G
    sc.phrase(mel, 0.3, spb, strings, 0.3, T.chord_pcs(4, 60, "harmonic"))
    sc.phrase([(b, m - 12, l) for b, m, l in mel], 0.3, spb, brass, 0.08, log=False)
    prog = [(0, 0, 2), (2, 5, 2), (4, 2, 2), (6, 5, 2), (8, 4, 4)]
    pads(sc, prog, 0.3, spb, 0.07, scale="harmonic", a=0.5, r=0.6, cut=d)
    basses(sc, prog, 0.3, spb, 0.2, scale="harmonic", decay=2.0)
    for k in range(int(d / 1.2)):
        sc.drum(ptom(0.4, 170, 120, 8), k * 1.2, 0.3)
        sc.drum(ptom(0.35, 170, 120, 9), k * 1.2 + 0.3, 0.18)
    for t_ in (1.0, 3.4):
        sc.add("bright", pbell(86, 2.4, 1.5), t_, 0.04, pan=0.4, kind="fx", m=86)
        sc.add("bright", pbell(87, 2.4, 1.5), t_ + 0.03, 0.03, pan=-0.4, kind="fx", m=87)
    sc.add("bright", swell(2.6), d - 2.6, 0.08, kind="fx", vel=0)
    bars(sc, 0.3, spb, (0, 4, 8))


def hope(sc, d):
    """resolved: the cell, then the cadence home to C; the last chord rings out"""
    spb = 0.55  # 109 bpm
    notes = [(0, 0, 1), (1, 1, 1), (2, 2, 1), (3, 5, 1), (4, 4, 3), (7, 3, 1), (8, 4, 1), (9, 3, 1), (10, 2, 1), (11, 1, 1), (12, 0, 6)]
    mel = T.realise(notes, MEL)
    sc.phrase(mel, 0, spb, soft_lead, 0.22, T.chord_pcs(0, 60))
    sc.phrase(mel, 0, spb, lambda m, L: pbell(m, 1.6, 2.4), 0.07, stem="bright", log=False)
    prog = [(0, 0, 4), (4, 3, 4), (8, 4, 4)]
    pads(sc, prog, 0, spb, 0.08)
    basses(sc, prog + [(12, 0, 1)], 0, spb, 0.24, pattern=((0, 0), (2, 0)), decay=3)
    for i, n in enumerate(T.chord(0, 60, ninth=True)):
        sc.add("bed", pad(n, 5.0, a=0.2, r=3.2), 12 * spb, 0.09, pan=(i - 1.5) * 0.25, kind="pad", m=n, vel=0)
        sc.add("bed", strings(n, 4.5), 12 * spb, 0.05, pan=(1.5 - i) * 0.25, kind="pad", m=n, vel=0)
    for i, m in enumerate((96, 91, 88, 84, 79)):
        sc.add("bright", pbell(m, 1.4, 3), 12 * spb + 0.1 + i * 0.09, 0.04, pan=0.4 - i * 0.2, kind="fx", m=m)
    bars(sc, 0, spb, (0, 4, 8, 12))


PARTS = [("festival", festival), ("eclipse", eclipse), ("ruins", ruins), ("oath", oath), ("rebuild", rebuild),
         ("arena", arena), ("tower", tower), ("hope", hope)]


def prologue():
    n = int(SR * SCORE_LEN)
    L, R = np.zeros(n), np.zeros(n)
    meta = {"events": [], "phrases": [], "bars": [], "sections": []}
    ends = CUES[1:] + [SCORE_LEN - 0.5]
    for k, ((name, fn), t0, t1) in enumerate(zip(PARTS, CUES, ends)):
        d = t1 - t0
        sc = Score(d + 3.0, seed=100 + k)
        fn(sc, d)
        gain, rev = SECTION[name]
        l, r = sc.mix(rev)
        i = int(round(t0 * SR))
        m = min(len(l), n - i)
        L[i: i + m] += l[:m] * gain
        R[i: i + m] += r[:m] * gain
        sm = sc.meta()
        meta["events"] += [(round(t + t0, 4), kd, mm) for t, kd, mm in sm["events"] if t < d]
        meta["phrases"] += [{**p, "notes": [(round(a + t0, 4), b, c) for a, b, c in p["notes"]]} for p in sm["phrases"]]
        meta["bars"] += [round(b + t0, 4) for b in sm["bars"] if b < d]
        meta["sections"].append({"name": name, "start": t0, "end": t1})
    k = int(SR * 1.0)
    L[-k:] *= np.linspace(1, 0, k)
    R[-k:] *= np.linspace(1, 0, k)
    meta["events"].sort()
    meta["bars"] = sorted(set(meta["bars"]))
    return L, R, meta


# ------------------------------------------------------------------ zone stingers: the hit at HIT s, ending on A
def garden(sc):
    """playful, bouncy: a boing, a bright A lydian stab, the cell bouncing on marimba in A major"""
    s, _ = sweep(220, 880, 0.5)
    sc.add("bright", s * adsr(0.5, 0.02, 0.1)[0], HIT - 0.5, 0.12, kind="fx")
    for i, m in enumerate((76, 78, 80)):
        sc.add("melody", marimba(m, 0.3), HIT - 0.3 + i * 0.1, 0.2, kind="line", m=m)
    for m in T.chord(0, 69, "lydian", ninth=True):
        sc.add("bed", pluck(m, 1.0, bright=0.4, decay=3), HIT, 0.12, kind="stab", m=m)
    sc.drum(pkick(), HIT, 0.5)
    cell = T.realise(T.CELL + [(6, 5, 0.5), (6.5, 6, 0.5), (7, 7, 2)], 81, "major")  # A B C# F# E, F# G# A
    sc.phrase(cell, HIT + 0.45, 0.24, lambda m, L: marimba(m, 0.35), 0.24, T.chord_pcs(0, 69, "major"))
    for b, m, _l in cell:  # a little slide up into each bounce
        s, _ = sweep(hz(m - 12), hz(m), 0.06)
        sc.add("bright", s * adsr(0.06, 0.005, 0.04)[0], HIT + 0.45 + b * 0.24 - 0.05, 0.03, kind="fx")
    for m in T.chord(0, 57, "major"):
        sc.add("bed", pad(m, 2.4, a=0.05, r=1.4), HIT + 1.9, 0.06, kind="pad", m=m)
    sc.bar(0)


def gate(sc):
    """heavy, stone drums: two big hits, the slam on F (bVI), the cell in low brass, the stone settles on A"""
    for t, g in ((HIT - 0.46, 0.5), (HIT - 0.23, 0.55)):
        sc.drum(ptom(0.7, 200, 130, 5), t, g)
    sc.drum(ptom(2.0, 190, 120, 1.8), HIT, 0.9)
    sc.drum(noise(0.5, 9, lp=4), HIT, 0.18)
    sc.drum(crash(2.2), HIT, 0.08, stem="bright")
    for m in (53, 60, 65):
        sc.add("bed", brass(m, 1.1), HIT, 0.12, kind="stab", m=m)
    cell = T.realise(T.CELL, 81, "minor")  # A B C F E
    sc.phrase(cell, HIT + 0.9, 0.36, brass, 0.16, T.chord_pcs(0, 69, "minor"))
    sc.phrase([(b, m - 12, l) for b, m, l in cell], HIT + 0.9, 0.36, brass, 0.1, log=False)
    for t, g in ((HIT + 0.9, 0.35), (HIT + 1.62, 0.35), (HIT + 2.34, 0.55)):
        sc.drum(ptom(0.8, 190, 125, 4), t, g)
    for m in (57, 64, 69):
        sc.add("bed", brass(m, 1.6), HIT + 2.34, 0.12, kind="stab", m=m)
    sc.bar(0)


def lanterns(sc):
    """eerie: a reversed swell into a gong, the cell on glass bells (A harmonic minor) sinking back to A, a ghost voice"""
    sc.add("bright", swell(HIT, curve=3), 0, 0.12, kind="fx", vel=0)
    sc.add("bed", gong(57, 4.0), HIT, 0.4, kind="gong", m=57)
    sc.drum(ptom(0.6, 160, 115, 6), HIT, 0.35)
    cell = T.realise(T.CELL + [(6, 3, 0.5), (6.5, 2, 0.5), (7, 1, 0.5), (7.5, 0, 2)], 81, "harmonic")  # A B C F E, D C B A
    sc.phrase(cell, HIT + 0.3, 0.42, lambda m, L: pbell(m, 2.0, 1.8), 0.16, T.chord_pcs(0, 69, "harmonic"), stem="bright")
    d = 2.6
    e, t = adsr(d, 0.4, 1.2)
    f = hz(81) * (1 + 0.02 * np.sin(2 * np.pi * 4.5 * t)) * (1 - 0.05 * t / d)
    sc.add("melody", e * np.sin(2 * np.pi * np.cumsum(f) / SR), HIT + 0.6, 0.04, pan=-0.2, kind="fx")
    for i, m in enumerate((57, 60, 63, 66)):  # diminished, then A minor
        sc.add("bed", pad(m, 1.6, a=0.2, r=0.8, det=0.3), HIT, 0.06, pan=(i - 1.5) * 0.3, kind="pad", m=m)
    for i, m in enumerate((57, 60, 64)):
        sc.add("bed", pad(m, 2.2, a=0.4, r=1.4), HIT + 1.6, 0.07, pan=(i - 1) * 0.3, kind="pad", m=m)
    sc.bar(0)


def summit(sc):
    """epic: a snare roll into the slam on A minor, then bVI - bVII - I up to A major, the cell in brass"""
    k = 0
    while HIT - 0.6 + k * 0.05 < HIT - 0.02:
        sc.drum(snare(0.1), HIT - 0.6 + k * 0.05, 0.04 + 0.01 * k)
        k += 1
    sc.add("bright", swell(0.6, curve=2), HIT - 0.6, 0.08, kind="fx", vel=0)
    sc.drum(ptom(1.8, 200, 125, 2.0), HIT, 0.85)
    sc.drum(crash(2.6), HIT, 0.12, stem="bright")
    for m in (57, 60, 64, 69):
        sc.add("bed", brass(m, 0.85), HIT, 0.12, kind="stab", m=m)
    cell = T.realise(T.fragment(T.CELL, 4), 81, "minor") + [(4, 88, 2)]  # A B C F ... E
    sc.phrase(cell, HIT + 0.85, 0.3, brass, 0.16, T.chord_pcs(0, 69, "major"))
    for t0, notes in ((HIT + 0.85, (53, 57, 60)), (HIT + 1.45, (55, 59, 62)), (HIT + 2.05, (57, 61, 64, 69))):  # F G A
        for m in notes:
            sc.add("bed", brass(m, 0.6 if notes[0] != 57 else 2.6), t0, 0.1, kind="stab", m=m)
        sc.drum(ptom(0.7, 210, 140, 4), t0, 0.45)
        sc.add("bed", pbass(notes[0], 0.6, 4), t0, 0.22, kind="bass", m=notes[0])
    for i, n in enumerate(T.chord(0, 69, "major", ninth=True)):
        sc.add("bed", pad(n, 2.6, a=0.15, r=1.6), HIT + 2.05, 0.07, pan=(i - 1.5) * 0.25, kind="pad", m=n)
    for i, m in enumerate((93, 88, 85, 81)):
        sc.add("bright", pbell(m, 1.3, 3), HIT + 2.05 + i * 0.08, 0.05, pan=0.4 - i * 0.25, kind="fx", m=m)
    sc.drum(crash(2.0), HIT + 2.05, 0.08, stem="bright")
    sc.bar(0)


ZONES = {"garden": (garden, 3.6), "gate": (gate, 4.2), "lanterns": (lanterns, 4.4), "summit": (summit, 5.0)}

if __name__ == "__main__":
    L, R, meta = prologue()
    level("prologue", L, R, OUT / "music" / "story" / "prologue", q_ogg=0, mp3_kbps=56,
          meta={**meta, "profile": "prologue", "cues": CUES})
    for name, (build, dur) in ZONES.items() if "--zones" in sys.argv else ():  # the zone stingers come from music_sf.py now
        sc = Score(dur, seed=len(name))
        build(sc)
        L, R = sc.mix((1.8, 0.28), fade_out=0.4)
        level(name, L, R, OUT / "music" / "story" / name, meta={**sc.meta(), "profile": "stinger", "hit": HIT})
    (CACHE / "music" / "build" / "cues.json").write_text(json.dumps(CUES))
