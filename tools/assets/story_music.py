"""Story music (features/story, docs/design/STORY.md), synthesised like music.py (numpy only, no samples):

- music/story/prologue.ogg + .mp3: one 63 s score, stereo. Its eight sections start exactly where the prologue's
  panels change (CUES, from the panel times in src/web/features/story/storyData.ts; tests/story-check.ts compares them).
- music/story/<zone>.ogg + .mp3: four zone-intro stingers (3.5-5 s). The hit lands at HIT s, when the zone name slams in
  (story.css: the name's slam starts at 0.3 s and peaks at about 0.63 s).

Levels: two-pass to a target loudness (score -20 LUFS like the loops, stingers -18), true peak <= -1.5 dBTP before
encoding; the encoded files are measured again and printed. Run: python tools/assets/story_music.py (needs ffmpeg).
"""
import json
import re
import subprocess
import wave

import numpy as np

from synth import (CACHE, OUT, SR, Track, adsr, bell, encode, fm, hat, hz, kick, marimba, noise, pad, pluck, reverb, shaker,
                   sine, snare, soften, sweep)

# panel times (ms) of the prologue, in order: festival, eclipse, ruins, heroes, rebuild, arena, tower, hope
PANEL_MS = [7600, 7000, 7000, 7000, 7000, 7400, 7400, 8600]
CUES = [sum(PANEL_MS[:i]) / 1000 for i in range(len(PANEL_MS))]
SCORE_LEN = sum(PANEL_MS) / 1000 + 4.0
HIT = 0.62
Q = {"M": (0, 4, 7), "m": (0, 3, 7), "M7": (0, 4, 7, 11), "m7": (0, 3, 7, 10), "sus": (0, 5, 7), "add9": (0, 4, 7, 14),
     "5": (0, 7, 12)}

# the main theme (C major, in beats): heard bright at the festival, in minor in the ruins, heroic in the arena,
# and whole at the end
THEME = [(0, 76, 1), (1, 79, 1), (2, 81, 1.5), (3.5, 79, 0.5), (4, 76, 1), (5, 74, 1), (6, 72, 2),
         (8, 76, 1), (9, 79, 1), (10, 84, 1.5), (11.5, 83, 0.5), (12, 81, 1), (13, 79, 1), (14, 76, 2)]


def chord(root, q):
    return [root + i for i in Q[q]]


def soft_lead(m, d):
    """flute-ish: a sine with a little vibrato and breath"""
    e, t = adsr(d, 0.04, min(0.25, d * 0.5))
    f = hz(m) * (1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / 0.3))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return e * (np.sin(ph) + 0.18 * np.sin(2 * ph) + 0.05 * np.sin(3 * ph))


def brass(m, d):
    """a soft FM horn: the index swells with the attack"""
    e, t = adsr(d, 0.06, min(0.3, d * 0.4))
    f = hz(m)
    idx = 1.6 * np.minimum(1, t / 0.12)
    return e * np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t))


def taiko(d=1.0, f0=110, f1=42, decay=5.0):
    e, t = adsr(d, 0.002, d * 0.9)
    e *= np.exp(-t * decay)
    f = f1 + (f0 - f1) * np.exp(-t * 18)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR)
    return e * body + 0.25 * noise(d, 30, lp=6)[: len(e)]


def gong(m, d=4.0):
    e, t = adsr(d, 0.01, d * 0.8)
    e *= np.exp(-t * 0.9)
    f = hz(m)
    s = sum(g * sine(f * r, t) * np.exp(-t * k) for r, g, k in ((1, 1, 0), (1.48, 0.5, 0.6), (2.03, 0.35, 0.9), (2.71, 0.25, 1.4), (3.9, 0.12, 2)))
    return e * s * (1 + 0.15 * np.sin(2 * np.pi * 3.1 * t))


def swell(d, lp=8, curve=2.5):
    """noise that grows to its end (a reverse-cymbal riser)"""
    x = np.random.default_rng(7).standard_normal(int(SR * d))
    x = np.convolve(x, np.ones(lp) / lp, mode="same")
    ramp = (np.arange(len(x)) / len(x)) ** curve
    return x * ramp / (np.max(np.abs(x)) + 1e-9)


def crash(d=2.5):
    return noise(d, 1.8, hp=True, a=0.002) * 0.8


# ------------------------------------------------------------------ the prologue score
# mix gain per section (linear), so no panel's music jumps out: the sparse ruins up a little, the full ending down
SECTION_GAIN = {"festival": 1.0, "eclipse": 1.0, "ruins": 1.2, "oath": 0.9, "rebuild": 0.9, "arena": 1.0, "tower": 1.0,
                "hope": 0.78}

def melody(tr, notes, t0, spb, voice, gain, pan=0.1, trans=0, cut=None):
    for b, m, length in notes:
        t = t0 + b * spb
        if cut is not None and t >= cut - 0.05:
            continue
        tr.add(voice(m + trans, length * spb + 0.15), t, gain, pan=pan)


def chords_pad(tr, prog, t0, spb, gain, oct=-12, a=0.5, r=0.8, cut=None):
    for b, root, q, beats in prog:
        t = t0 + b * spb
        d = beats * spb + 0.4
        if cut is not None:
            d = min(d, cut - t + 0.5)
        for i, n in enumerate(chord(root + oct, q)):
            tr.add(pad(n, d, a=a, r=r), t, gain, pan=(i - 1) * 0.3)


def festival(tr, t0, end):
    spb = (end - t0) / 16  # the whole theme fits the panel: 126 bpm
    prog = [(0, 60, "M", 4), (4, 57, "m7", 4), (8, 65, "M7", 4), (12, 67, "M", 4)]
    chords_pad(tr, prog, t0, spb, 0.07, cut=end)
    melody(tr, THEME, t0, spb, lambda m, d: marimba(m, 0.5), 0.3, 0.1, cut=end)
    melody(tr, THEME, t0, spb, lambda m, d: bell(m + 12, 0.9, 4), 0.07, -0.2, cut=end)
    for b, root, q, beats in prog:
        for k in range(beats * 2):  # bright arpeggio in eighths
            n = chord(root + 12, q)
            tr.add(pluck(n[k % len(n)], 0.2, decay=14), t0 + (b + k / 2) * spb, 0.06, pan=0.35)
        for k in range(beats):  # bouncy bass: root, fifth
            tr.add(pluck(root - 24 + (7 if k % 2 else 0), 0.4, bright=0.2, decay=6), t0 + (b + k) * spb, 0.28)
    for k in range(16):
        tr.add(kick(0.3), t0 + k * spb, 0.42 if k % 2 == 0 else 0.0)
        if k % 2 == 1:
            tr.add(snare(0.15), t0 + k * spb, 0.16, pan=0.05)
        for h in (0, 0.5):
            tr.add(shaker(), t0 + (k + h) * spb, 0.06, pan=-0.25)
    for k in (0, 8):  # festival drum: two small taiko hits
        tr.add(taiko(0.6, 160, 70, 7), t0 + k * spb, 0.35)


def eclipse(tr, t0, end):
    d = end - t0
    tr.add(taiko(2.2, 95, 30, 1.6), t0, 0.9)  # the moon goes dark: a deep boom
    tr.add(crash(3.0), t0, 0.25)
    for i, n in enumerate((36, 43, 48, 51, 56)):  # C minor with a flat sixth, low and wide
        tr.add(pad(n, d + 0.3, a=0.08, r=1.6, det=0.25), t0, 0.12, pan=(i - 2) * 0.25)
    s, _ = sweep(1400, 180, d * 0.8)  # a cold wind falling
    e, t = adsr(d * 0.8, 1.2, 1.5)
    tr.add(s * e * (0.6 + 0.4 * np.sin(2 * np.pi * 0.7 * t)), t0 + 0.4, 0.04, pan=-0.4)
    tr.add(noise(d, 0.6, lp=30, a=1.5), t0 + 0.6, 0.06, pan=0.4)
    for i, m in enumerate((84, 81, 79, 76, 74, 72, 69)):  # lanterns going out one by one
        tr.add(pluck(m, 0.6, decay=7), t0 + 0.9 + i * 0.55 + i * i * 0.03, 0.12 * (1 - i * 0.11), pan=0.5 - i * 0.15)
    for t in (2.2, 4.4):  # a tritone bell, cold
        tr.add(bell(78, 2.0, 2.4), t0 + t, 0.08, pan=0.3)
        tr.add(bell(72, 2.0, 2.4), t0 + t + 0.02, 0.08, pan=-0.3)
    for t in (5.4, 5.75, 6.4, 6.75):  # a slow heartbeat into the morning
        tr.add(kick(0.4, 90, 40), t0 + t, 0.3)


def ruins(tr, t0, end):
    spb = 1.0  # 60 bpm, sparse
    prog = [(0, 57, "m", 2), (2, 53, "M", 2), (4, 50, "m", 2), (6, 52, "M", 1.4)]
    chords_pad(tr, prog, t0, spb, 0.08, a=0.7, r=1.2, cut=end)
    sad = [(0, 72, 1), (1, 76, 1), (2, 77, 1.5), (3.5, 76, 0.5), (4, 72, 1), (5, 71, 1), (6, 69, 1.2)]  # the theme in minor
    melody(tr, sad, t0, spb, lambda m, d: bell(m, 2.2, 1.8), 0.2, 0.15, cut=end)
    for b, root, q, beats in prog:
        tr.add(pluck(root - 24, 1.6, bright=0.1, decay=2), t0 + b * spb, 0.2)
    tr.add(noise(end - t0, 0.4, lp=40, a=2.0), t0, 0.035, pan=-0.3)


def oath(tr, t0, end):
    spb = 0.625  # 96 bpm
    prog = [(0, 53, "M", 2), (2, 55, "M", 2), (4, 57, "m", 2), (6, 53, "M", 2), (8, 55, "sus", 2), (10, 55, "M", 1.3)]
    for k, (b, root, q, beats) in enumerate(prog):
        g = 0.05 + 0.015 * k  # rising
        for i, n in enumerate(chord(root - 12, q)):
            tr.add(pad(n, beats * spb + 0.4, a=0.3, r=0.6), t0 + b * spb, g, pan=(i - 1) * 0.3)
        for j in range(int(beats * 2)):  # an arpeggio that climbs an octave each chord
            n = chord(root + 12 * (k // 2), q)
            tr.add(pluck(n[j % len(n)] + (12 if j >= 2 else 0), 0.3, decay=10), t0 + (b + j / 2) * spb, 0.05 + 0.01 * k, pan=-0.3)
        tr.add(pluck(root - 24, 1.0, bright=0.15, decay=3), t0 + b * spb, 0.3)
    vow = [(0, 76, 1), (1, 79, 1), (2, 81, 2), (4, 84, 2), (6, 83, 1), (7, 81, 1), (8, 79, 3)]
    melody(tr, vow, t0, spb, brass, 0.22, 0.05, cut=end)
    roll_from = 7.5  # a drum roll that grows into the next panel
    k = 0
    while roll_from + k * 0.25 < (end - t0) / spb:
        b = roll_from + k * 0.25
        tr.add(taiko(0.35, 120, 60, 9), t0 + b * spb, 0.12 + 0.03 * k)
        k += 1
    tr.add(crash(1.5), end - 0.02, 0.12)


def rebuild(tr, t0, end):
    spb = 60 / 104
    prog = [(0, 60, "M", 3), (3, 64, "m", 3), (6, 65, "M", 3), (9, 67, "M", 3.2)]
    chords_pad(tr, prog, t0, spb, 0.06, cut=end)
    for b, root, q, beats in prog:
        n = chord(root, q)
        for j in range(int(beats * 2)):  # busy marimba ostinato
            tr.add(marimba([n[0], n[2], n[1], n[2]][j % 4] + 12, 0.35), t0 + (b + j / 2) * spb, 0.12, pan=-0.25)
        for j in range(int(beats)):
            tr.add(pluck(root - 24 + (7 if j == 1 else 0), 0.35, bright=0.25, decay=8), t0 + (b + j) * spb, 0.26)
            tr.add(marimba(96, 0.08), t0 + (b + j + 0.5) * spb, 0.07, pan=0.4)  # hammer taps
    work = [(b, m, length) for b, m, length in THEME if b < 8] + [(8, 79, 1), (9, 81, 1), (10, 79, 2)]
    melody(tr, work, t0, spb, soft_lead, 0.2, 0.15, cut=end)
    for k in range(12):
        tr.add(shaker(), t0 + (k + 0.5) * spb, 0.05, pan=-0.3)


def arena(tr, t0, end):
    spb = (end - t0) / 16  # 130 bpm
    prog = [(0, 57, "m", 4), (4, 53, "M", 4), (8, 60, "M", 4), (12, 55, "M", 4)]
    chords_pad(tr, prog, t0, spb, 0.05, cut=end)
    for b, root, q, beats in prog:
        for j in range(beats * 2):  # driving FM bass in eighths
            tr.add(fm(root - 24 + (12 if j % 4 == 3 else 0), 0.22, ratio=1, index=1.8, decay=9), t0 + (b + j / 2) * spb, 0.26)
        for j in range(beats * 4):
            n = chord(root + 12, q)
            tr.add(pluck(n[j % len(n)], 0.12, decay=20), t0 + (b + j / 4) * spb, 0.035, pan=0.35)
    hero = [(0, 76, .5), (.5, 76, .5), (1, 79, 1), (2, 81, 2), (4, 84, 1), (5, 83, 1), (6, 79, 2),
            (8, 76, .5), (8.5, 79, .5), (9, 81, 1), (10, 84, 1), (11, 86, 1), (12, 88, 2), (14, 86, 1), (15, 84, 1)]
    melody(tr, hero, t0, spb, lambda m, d: fm(m, d, ratio=1, index=1.3, decay=3), 0.2, 0.08, cut=end)
    for k in range(16):
        tr.add(kick(0.3), t0 + k * spb, 0.6)
        if k % 2 == 1:
            tr.add(snare(0.2), t0 + k * spb, 0.3, pan=0.05)
        tr.add(hat(), t0 + (k + 0.5) * spb, 0.09, pan=0.25)
    for b in (14.5, 15, 15.25, 15.5, 15.75):  # fill into the Tower
        tr.add(snare(0.12), t0 + b * spb, 0.18)
    tr.add(crash(2.0), t0, 0.12)


def tower(tr, t0, end):
    d = end - t0
    for i, n in enumerate((38, 45, 50, 53, 58)):  # D minor with a flat sixth: a low, uneasy drone
        tr.add(pad(n, d + 0.4, a=0.6, r=0.8, det=0.2), t0, 0.11, pan=(i - 2) * 0.2)
    for k in range(int(d / 1.2)):  # heartbeat
        tr.add(kick(0.45, 80, 36), t0 + k * 1.2, 0.34)
        tr.add(kick(0.4, 80, 36), t0 + k * 1.2 + 0.3, 0.22)
    for i, m in enumerate((50, 53, 52, 46, 45)):  # a low horn, slow
        tr.add(brass(m, 1.5), t0 + 0.5 + i * 1.3, 0.2, pan=-0.1)
    for t in (1.0, 3.4):  # cold glass high up (the stolen moonlight)
        tr.add(bell(86, 2.5, 1.5), t0 + t, 0.05, pan=0.4)
        tr.add(bell(87, 2.5, 1.5), t0 + t + 0.03, 0.04, pan=-0.4)
    tr.add(swell(2.6), end - 2.6, 0.12)  # rising into the last panel
    s, _ = sweep(150, 900, 2.6)
    tr.add(s * adsr(2.6, 1.8, 0.1)[0], end - 2.6, 0.05)


def hope(tr, t0):
    spb = 60 / 90
    prog = [(0, 60, "M", 2), (2, 55, "M", 2), (4, 57, "m", 2), (6, 53, "M", 2), (8, 55, "sus", 2), (10, 55, "M", 2)]
    chords_pad(tr, prog, t0, spb, 0.09)
    for i, n in enumerate(chord(48, "add9")):  # the last chord rings out
        tr.add(pad(n, 4.6, a=0.2, r=3.0), t0 + 12 * spb, 0.11, pan=(i - 1.5) * 0.25)
    tr.add(pluck(36, 4.0, bright=0.1, decay=1), t0 + 12 * spb, 0.3)
    for b, root, q, beats in prog:
        tr.add(pluck(root - 24, 1.2, bright=0.15, decay=3), t0 + b * spb, 0.28)
        for j in range(int(beats * 2)):
            n = chord(root + 12, q)
            tr.add(bell(n[j % len(n)], 0.8, 4), t0 + (b + j / 2) * spb, 0.04, pan=0.3)
    whole = [(0, 76, 1), (1, 79, 1), (2, 81, 1.5), (3.5, 79, 0.5), (4, 76, 1), (5, 74, 1), (6, 72, 2), (8, 76, 1), (9, 79, 1),
             (10, 84, 2), (12, 84, 4)]
    melody(tr, whole, t0, spb, soft_lead, 0.22, 0.05)
    melody(tr, whole, t0, spb, lambda m, d: bell(m, 1.6, 2.5), 0.08, -0.15)
    for i, m in enumerate((96, 91, 88, 84, 79)):  # a sparkle over the last chord
        tr.add(bell(m, 1.5, 3), t0 + 12 * spb + 0.1 + i * 0.09, 0.06, pan=0.4 - i * 0.2)
    for k in range(12):
        tr.add(shaker(), t0 + (k + 0.5) * spb, 0.035, pan=-0.25)


def prologue():
    tr = Track(SCORE_LEN, stereo=True)
    ends = CUES[1:] + [SCORE_LEN]
    parts = (festival, eclipse, ruins, oath, rebuild, arena, tower, lambda t, a, b: hope(t, a))
    for fn, name, t0, t1 in zip(parts, SECTION_GAIN, CUES, ends):
        # each section is drawn on its own (with 3 s for tails) and mixed in at its cue with its own gain
        tmp = Track(t1 - t0 + 3.0, stereo=True)
        fn(tmp, 0.0, t1 - t0)
        i = int(round(t0 * SR))
        k = min(tmp.n, tr.n - i)
        tr.L[i: i + k] += tmp.L[:k] * SECTION_GAIN[name]
        tr.R[i: i + k] += tmp.R[:k] * SECTION_GAIN[name]
    n = tr.n
    L = soften(reverb(tr.L, 2.2, 0.28, 2.2))[:n]
    R = soften(reverb(tr.R, 2.4, 0.28, 2.0))[:n]
    k = int(SR * 1.0)  # fade the very end
    for x in (L, R):
        x[-k:] *= np.linspace(1, 0, k)
    return L, R


# ------------------------------------------------------------------ zone stingers (the hit at HIT s)
def stinger(build, dur):
    tr = Track(dur, stereo=True)
    build(tr)
    n = tr.n
    L = soften(reverb(tr.L, 1.8, 0.3, 2.4))[:n]
    R = soften(reverb(tr.R, 2.0, 0.3, 2.2))[:n]
    k = int(SR * 0.4)
    for x in (L, R):
        x[-k:] *= np.linspace(1, 0, k)
    return L, R


def garden(tr):
    """playful, bouncy: a boing up, a bright stab, bouncing slime notes"""
    s, t = sweep(220, 880, 0.5)
    tr.add(s * adsr(0.5, 0.02, 0.1)[0], HIT - 0.5, 0.18)
    for i, m in enumerate((72, 76, 79, 84)):
        tr.add(marimba(m, 0.4), HIT - 0.36 + i * 0.09, 0.22, pan=-0.3 + i * 0.2)
    for m in chord(72, "add9"):
        tr.add(pluck(m, 1.2, bright=0.5, decay=3), HIT, 0.16)
    tr.add(kick(0.3, 180, 60), HIT, 0.5)
    tr.add(bell(96, 1.2, 3), HIT + 0.02, 0.08)
    for i, m in enumerate((67, 72, 67, 76, 79, 84)):  # bounce, bounce
        tr.add(marimba(m, 0.35), HIT + 0.5 + i * 0.22 * (1 - i * 0.06), 0.2 * (1 - i * 0.08), pan=0.3 - i * 0.12)
        s, _ = sweep(hz(m - 12), hz(m), 0.08)
        tr.add(s * adsr(0.08, 0.005, 0.05)[0], HIT + 0.5 + i * 0.22 * (1 - i * 0.06), 0.05)
    for m in chord(60, "M"):
        tr.add(pad(m, 2.2, a=0.05, r=1.4), HIT, 0.07)


def gate(tr):
    """heavy, stone drums: two big hits before, the slam, the stone settles"""
    for t, g in ((HIT - 0.46, 0.55), (HIT - 0.23, 0.6)):
        tr.add(taiko(0.8, 100, 40, 5), t, g)
    tr.add(taiko(2.2, 90, 28, 1.8), HIT, 1.0)
    tr.add(noise(0.6, 9, lp=4), HIT, 0.25)  # stone crunch
    tr.add(crash(2.4), HIT, 0.12)
    for m in chord(38, "5"):  # D power chord, low brass
        tr.add(brass(m, 2.6), HIT, 0.16)
    for t, g in ((HIT + 1.3, 0.45), (HIT + 1.65, 0.35), (HIT + 2.3, 0.5)):
        tr.add(taiko(0.9, 85, 36, 4), t, g)
    tr.add(brass(41, 1.8), HIT + 2.3, 0.14)


def lanterns(tr):
    """eerie: a reversed swell into a low gong, detuned glass, a wavering ghost note"""
    tr.add(swell(HIT, curve=3), 0, 0.18)
    tr.add(gong(45, 4.0), HIT, 0.45)
    tr.add(kick(0.6, 70, 34), HIT, 0.4)
    for t, (a, b) in ((HIT + 0.05, (84, 90)), (HIT + 0.9, (83, 89)), (HIT + 1.8, (86, 80))):  # tritones
        tr.add(bell(a, 2.2, 1.6), t, 0.07, pan=0.4)
        tr.add(bell(b, 2.2, 1.6) * 1.0, t + 0.03, 0.06, pan=-0.4)
    d = 2.8
    e, t = adsr(d, 0.4, 1.2)
    f = hz(69) * (1 + 0.02 * np.sin(2 * np.pi * 4.5 * t)) * (1 - 0.06 * t / d)  # a sliding ghost voice
    tr.add(e * np.sin(2 * np.pi * np.cumsum(f) / SR), HIT + 0.6, 0.06, pan=-0.2)
    for i, m in enumerate((45, 48, 51, 56)):  # diminished pad
        tr.add(pad(m, 3.6, a=0.2, r=1.6, det=0.3), HIT, 0.07, pan=(i - 1.5) * 0.3)
    tr.add(noise(3.4, 0.8, lp=40, a=0.6), HIT, 0.05)


def summit(tr):
    """epic: a snare roll into the slam, a big D minor stab that turns to Bb, C, D major, bells over all"""
    k = 0
    while HIT - 0.6 + k * 0.05 < HIT - 0.02:
        tr.add(snare(0.1), HIT - 0.6 + k * 0.05, 0.05 + 0.012 * k)
        k += 1
    tr.add(swell(0.6, curve=2), HIT - 0.6, 0.12)
    tr.add(taiko(2.0, 110, 30, 2.0), HIT, 0.9)
    tr.add(crash(3.0), HIT, 0.2)
    for m in chord(50, "m") + [62, 38]:
        tr.add(brass(m, 0.9), HIT, 0.14)
    for t0, root, q in ((HIT + 0.9, 46, "M"), (HIT + 1.5, 48, "M"), (HIT + 2.1, 50, "M")):  # Bb, C, D: rising
        for m in chord(root, q) + [root + 12]:
            tr.add(brass(m, 0.6 if root != 50 else 2.6), t0, 0.12)
        tr.add(taiko(0.8, 110, 45, 4), t0, 0.5)
        tr.add(pluck(root - 12, 0.6, decay=4), t0, 0.25)
    for i, n in enumerate(chord(62, "add9")):  # choir-ish pad on the final D
        tr.add(pad(n, 2.6, a=0.15, r=1.6), HIT + 2.1, 0.08, pan=(i - 1.5) * 0.25)
    for i, m in enumerate((86, 90, 93, 98, 102)):
        tr.add(bell(m, 1.4, 3), HIT + 2.1 + i * 0.08, 0.06, pan=0.4 - i * 0.2)
    tr.add(crash(2.2), HIT + 2.1, 0.12)


ZONES = {"garden": (garden, 3.6), "gate": (gate, 4.2), "lanterns": (lanterns, 4.4), "summit": (summit, 5.0)}


# ------------------------------------------------------------------ levels
def sections(L, R):
    """how loud each panel's part of the score is (LUFS), so no part jumps out"""
    names = ["festival", "eclipse", "ruins", "oath", "rebuild", "arena", "tower", "hope"]
    ends = CUES[1:] + [len(L) / SR]
    row = []
    for n, a, b in zip(names, CUES, ends):
        f = CACHE / "music" / "story" / f"sec-{n}.wav"
        write_stereo(f, L[int(a * SR):int(b * SR)], R[int(a * SR):int(b * SR)], 1.0)
        row.append(f"{n} {measure(f)[0]:.1f}")
    print("  sections (LUFS, before the gain):", " | ".join(row))


def measure(path):
    """integrated loudness (LUFS) and true peak (dBTP) by ffmpeg's EBU R128 meter"""
    out = subprocess.run(["ffmpeg", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    i = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", out)[-1])
    tp = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", out)[-1])
    return i, tp


def write_stereo(path, L, R, gain):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = np.stack([L, R], axis=1) * gain
    pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def level(name, L, R, target, out_base, q_ogg=1, mp3_kbps=64):
    """scale to the target loudness, keep the true peak at -1.5 dBTP or under, encode, check the encoded files.
    When the peak ceiling (big drum hits) keeps it under the target, a gentle tanh soft-clip lowers the crest first."""
    peak = max(np.max(np.abs(L)), np.max(np.abs(R))) + 1e-9
    L, R = L / peak * 0.5, R / peak * 0.5
    wav = CACHE / "music" / "story" / f"{name}.wav"
    write_stereo(wav, L, R, 1.0)
    i, tp = measure(wav)
    if target - i > -1.5 - tp + 0.5:
        L, R = (np.tanh(3 * x) / np.tanh(1.5) * 0.5 for x in (L, R))
        write_stereo(wav, L, R, 1.0)
        i, tp = measure(wav)
    g_db = min(target - i, -1.5 - tp)
    write_stereo(wav, L, R, 10 ** (g_db / 20))
    encode(wav, out_base, mono=False, q_ogg=q_ogg, mp3_kbps=mp3_kbps, norm=False)
    rows = []
    for ext in ("ogg", "mp3"):
        f = out_base.with_suffix("." + ext)
        ii, tt_ = measure(f)
        rows.append(f"{ext} {ii:.1f} LUFS {tt_:.1f} dBTP {f.stat().st_size // 1024} KB")
        assert tt_ <= -1.0, f"{f} peaks at {tt_} dBTP"
    print(f"{name:9s} {len(L) / SR:5.1f}s  " + " | ".join(rows))


if __name__ == "__main__":
    L, R = prologue()
    level("prologue", L, R, -20.0, OUT / "music" / "story" / "prologue", q_ogg=0, mp3_kbps=56)
    sections(L, R)
    for name, (build, dur) in ZONES.items():
        L, R = stinger(build, dur)
        level(name, L, R, -18.0, OUT / "music" / "story" / name)
    (CACHE / "music" / "story" / "cues.json").write_text(json.dumps(CUES))
