"""Mochi Moon's main theme (leitmotif) as data, and the ways the music is built from it (docs/design/MUSIC.md).

Notes are (beat, scale degree, length in beats). Degree 0 is the tonic, 7 the tonic an octave up; the scale and key are
chosen when a phrase is realised, so one theme serves C major (town, prologue, victory), A Dorian (battle) and the
minor colours (ruins, the Tower, defeat).

- CELL: the 5-note core: rises by step, leaps a 4th, falls back by a step (C D E A G in C).
- PHRASES: 8-bar phrases (A, A2, B) with one chord per bar (diatonic degree; 0 = I). Every phrase ends on a long chord
  tone; A ends on the tonic. Town is A A2 B A (32 bars).
- transforms: transpose (by scale steps), invert, faster / slower, fragment, realise in another mode.
"""
SCALES = {
    "major": (0, 2, 4, 5, 7, 9, 11),
    "lydian": (0, 2, 4, 6, 7, 9, 11),
    "minor": (0, 2, 3, 5, 7, 8, 10),
    "dorian": (0, 2, 3, 5, 7, 9, 10),
    "harmonic": (0, 2, 3, 5, 7, 8, 11),
    "phrygian": (0, 1, 3, 5, 7, 8, 10),
    "mixolydian": (0, 2, 4, 5, 7, 9, 10),
}

CELL = [(0, 0, 1), (1, 1, 1), (2, 2, 1), (3, 5, 1), (4, 4, 2)]

# A: the cell, an answer that turns on V, the cell again with a wider leap (E to B), repeated notes (the surprise),
# and a stepwise fall to the tonic
A = [(0, 0, 1), (1, 1, 1), (2, 2, 1), (3, 5, 1), (4, 4, 3), (7, 3, 1),
     (8, 2, 1), (9, 3, 1), (10, 4, 1), (11, 2, 1), (12, 1, 4),
     (16, 0, 1), (17, 1, 1), (18, 2, 1), (19, 6, 1), (20, 5, 1), (21, 5, 1), (22, 5, 2),
     (24, 4, 1), (25, 3, 1), (26, 2, 1), (27, 1, 1), (28, 0, 4)]
A_CHORDS = [0, 4, 5, 4, 0, 3, 4, 0]
# A2: the same start, a new second half that climbs to the high tonic and stops on the 3rd (an open ending)
A2 = A[:11] + [(16, 2, 1), (17, 3, 1), (18, 4, 1), (19, 7, 1), (20, 6, 2), (22, 5, 2),
               (24, 4, 2), (26, 1, 2), (28, 2, 4)]
A2_CHORDS = [0, 4, 5, 4, 0, 5, 4, 0]
# B: the middle: starts on IV, moves through vi and ii, peaks on the high D and stops on the dominant
B = [(0, 5, 1.5), (1.5, 4, 0.5), (2, 3, 2), (4, 4, 1), (5, 5, 1), (6, 6, 1), (7, 7, 1),
     (8, 6, 1), (9, 5, 1), (10, 2, 2), (12, 1, 1), (13, 2, 3),
     (16, 3, 1), (17, 4, 1), (18, 5, 2), (20, 6, 1), (21, 7, 1), (22, 8, 2),
     (24, 7, 1), (25, 6, 1), (26, 5, 1), (27, 6, 1), (28, 4, 4)]
B_CHORDS = [3, 3, 5, 5, 1, 1, 4, 4]
PHRASES = {"A": (A, A_CHORDS), "A2": (A2, A2_CHORDS), "B": (B, B_CHORDS)}


def transpose(notes, steps):
    return [(b, d + steps, l) for b, d, l in notes]


def invert(notes, axis=None):
    """mirror the contour around the first note (or a given degree)"""
    ax = notes[0][1] if axis is None else axis
    return [(b, 2 * ax - d, l) for b, d, l in notes]


def stretch(notes, f):
    """f = 0.5: twice as fast (battle); f = 2: twice as slow (victory)"""
    return [(b * f, d, l * f) for b, d, l in notes]


def shift(notes, beats):
    return [(b + beats, d, l) for b, d, l in notes]


def fragment(notes, n):
    return notes[:n]


def midi(degree, key=72, scale="major"):
    sc = SCALES[scale]
    o, i = divmod(degree, 7)
    return key + 12 * o + sc[i]


def realise(notes, key=72, scale="major"):
    """-> [(beat, midi, length)]"""
    return [(b, midi(d, key, scale), l) for b, d, l in notes]


def chord(degree, key=60, scale="major", seventh=False, ninth=False):
    """diatonic triad on a scale degree (+7th, +9th), as midi notes"""
    steps = [0, 2, 4] + ([6] if seventh else []) + ([8] if ninth else [])
    return [midi(degree + s, key, scale) for s in steps]


def chord_pcs(degree, key=60, scale="major"):
    return {m % 12 for m in chord(degree, key, scale, seventh=True)}
