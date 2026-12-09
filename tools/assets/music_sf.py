"""Battle music with recorded instruments: the Arena (`battle`) and the Tower climb (`tower`).

The synth voices in musickit.py are sines (made for phone speakers), so they cannot sound like a drum kit, a guitar
or an orchestra. These two pieces are written here as MIDI from the same main theme (theme.py) and rendered with
FluidSynth through the MuseScore General soundfont (MIT licence: recorded drums, distorted guitars, strings, brass,
choir, timpani, taiko). Then the usual path: a seamless loop (the tail is wrapped onto the start), levelled and
encoded by musickit.level, checked by music_check.py.

Needs (not in the repo, see docs/design/MUSIC.md):
- FluidSynth 2.x on PATH or in FLUIDSYNTH (official Windows build: github.com/FluidSynth/fluidsynth/releases)
- tools/assets/.cache/sf/MuseScore_General.sf3 (ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/)

Run: python tools/assets/music_sf.py [battle] [tower]   then   python tools/assets/music_check.py battle tower

- battle  160 bpm, A minor, 32 bars, rock-orchestral: A a drop (the theme twice as fast on overdriven guitar over
          palm-muted chugs, bass guitar in eighths, a power drum kit), B a build-up (strings and the B phrase, a snare
          roll that speeds up, timpani), A3 the peak in double time (theme a third higher, brass doubling, orchestra
          hits), D a riff for guitars and brass that turns on bII - V back to bar 1.
- tower   140 bpm, A harmonic minor, 32 bars, epic orchestral: I the door (taiko, timpani, low horns call the cell),
          A the theme on horns and strings over spiccato strings, C the climb (the cell a step higher every two
          bars, a snare roll), S the summit (theme a third higher on brass and choir, bells, guitars underneath).
"""
import os
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

import theme as T
from musickit import highpass, level
from synth import CACHE, OUT, SR

SF = CACHE / "sf" / "MuseScore_General.sf3"
PPQ = 480
DRUMS = 9
# General MIDI drum notes
KICK, SNARE, CLAP, HAT, OPEN_HAT, CRASH, RIDE, SPLASH = 36, 38, 39, 42, 46, 49, 51, 55
TOM_LO, TOM_MID, TOM_HI = 43, 47, 50


def fluidsynth():
    exe = os.environ.get("FLUIDSYNTH") or shutil.which("fluidsynth")
    if not exe:
        local = Path.home() / ".local" / "fluidsynth"
        found = sorted(local.glob("**/bin/fluidsynth.exe")) if local.exists() else []
        exe = str(found[-1]) if found else None
    if not exe:
        sys.exit("FluidSynth not found: set FLUIDSYNTH or put it on PATH (see the header)")
    return exe


# ------------------------------------------------------------------ a small MIDI writer
def _vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append(0x80 | (n & 0x7F))
        n >>= 7
    return bytes(reversed(out))


class Song:
    """notes in beats; every note is also logged in seconds for music_check.py (same meta as musickit.Score)"""

    def __init__(self, bpm, bars, seed):
        self.bpm, self.spb, self.bars_n = bpm, 60 / bpm, bars
        self.beats = bars * 4
        self.dur = self.beats * self.spb
        self.ev = []  # (tick, order, bytes)
        self.events, self.phrases, self.bars = [], [], []
        self.rng = np.random.default_rng(seed)
        self.programs = {}

    def program(self, ch, prog, bank=0):
        self.programs[ch] = (prog, bank)

    def note(self, ch, m, beat, length, vel, kind="note", jitter=0.0, log=True):
        if jitter:
            beat += self.rng.uniform(-jitter, jitter) / self.spb
        beat = max(0.0, beat)
        vel = int(np.clip(vel * self.rng.uniform(0.92, 1.08), 1, 127))
        on, off = int(round(beat * PPQ)), int(round((beat + max(length, 0.05)) * PPQ))
        self.ev.append((on, 1, bytes([0x90 | ch, int(m), vel])))
        self.ev.append((off, 0, bytes([0x80 | ch, int(m), 0])))
        if log and beat < self.beats:
            self.events.append((round(beat * self.spb, 4), kind, None if ch == DRUMS else int(m)))

    def drum(self, m, beat, vel):
        self.note(DRUMS, m, beat, 0.25, vel, "drum", jitter=0.003)

    def chord(self, ch, notes, beat, length, vel, kind="pad", jitter=0.0):
        for k, m in enumerate(notes):
            self.note(ch, m, beat + k * 0.004, length, vel, kind, jitter)

    def phrase(self, ch, notes, beat0, vel, chord_end=None, log=True, kind="melody"):
        """realised notes [(beat, midi, len)]: rises to its peak note, eases at the cadence (like musickit.Score.phrase)"""
        peak = max(range(len(notes)), key=lambda i: notes[i][1])
        played = []
        for i, (b, m, length) in enumerate(notes):
            shape = (0.85 + 0.2 * i / max(1, peak)) if i <= peak else (1.05 - 0.2 * (i - peak) / max(1, len(notes) - 1 - peak))
            self.note(ch, m, beat0 + b, length * 0.95, vel * shape, kind if log else "line", jitter=0.006)
            played.append((round((beat0 + b) * self.spb, 4), int(m), round(length * self.spb, 4)))
        if log:
            self.phrases.append({"notes": played, "end_chord": sorted(chord_end) if chord_end is not None else None})

    def bar(self, beat):
        self.bars.append(round(beat * self.spb, 4))

    def write(self, path, tail_beats):
        head = []
        tempo = int(60_000_000 / self.bpm)
        head.append((0, -2, b"\xff\x51\x03" + tempo.to_bytes(3, "big")))
        for ch, (prog, bank) in self.programs.items():
            head.append((0, -1, bytes([0xB0 | ch, 0, bank])))
            head.append((0, -1, bytes([0xC0 | ch, prog])))
        evs = sorted(head + self.ev, key=lambda e: (e[0], e[1]))
        end = int((self.beats + tail_beats) * PPQ)
        data, last = bytearray(), 0
        for t, _o, b in evs:
            data += _vlq(t - last) + b
            last = t
        data += _vlq(max(0, end - last)) + b"\xff\x2f\x00"
        Path(path).write_bytes(b"MThd" + (6).to_bytes(4, "big") + (0).to_bytes(2, "big") + (1).to_bytes(2, "big") + PPQ.to_bytes(2, "big")
                              + b"MTrk" + len(data).to_bytes(4, "big") + bytes(data))

    def meta(self, **extra):
        return {"events": sorted(self.events, key=lambda e: (e[0], e[1], -1 if e[2] is None else e[2])), "phrases": self.phrases, "bars": self.bars, "loop": True, **extra}


def render(song, name, tail_beats=8):
    """MIDI -> FluidSynth wav -> a seamless loop: the tail after the loop end is added onto the start"""
    build = CACHE / "music" / "build"
    build.mkdir(parents=True, exist_ok=True)
    mid, wav = build / f"{name}.mid", build / f"{name}_sf.wav"
    song.write(mid, tail_beats)
    subprocess.run([fluidsynth(), "-ni", "-q", "-r", str(SR), "-g", "0.5", "-C", "0", "-F", str(wav), "-T", "wav", str(SF), str(mid)], check=True,
                   capture_output=True)
    with wave.open(str(wav)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2).astype(np.float64) / 32768
    n = int(round(song.dur * SR))
    L, R = np.zeros(n), np.zeros(n)
    L[: min(n, len(x))] += x[:n, 0]
    R[: min(n, len(x))] += x[:n, 1]
    tail = x[n:]
    k = min(len(tail), n)
    L[:k] += tail[:k, 0]
    R[:k] += tail[:k, 1]
    # phone speakers: the research rule keeps under 25 % of the energy below 150 Hz (a real kick and bass have lots)
    return highpass(highpass(L, 110), 110), highpass(highpass(R, 110), 110)


# ------------------------------------------------------------------ helpers
def walk_bass(song, ch, root, beat, hits, vel, length=0.45):
    for k, b in enumerate(hits):
        n = root + (12 if k % 4 == 3 else 7 if k % 4 == 2 else 0)
        song.note(ch, n, beat + b, length, vel * (1.1 if b == int(b) else 0.9), "bass", jitter=0.002)


def power_chord(root):
    """root, fifth, octave in the guitar's low range"""
    while root > 52:
        root -= 12
    while root < 40:
        root += 12
    return [root, root + 7, root + 12]


# ------------------------------------------------------------------ the Arena
AM, G, F, EM, DM, E, C = (0, "minor"), (6, "minor"), (5, "minor"), (4, "minor"), (3, "minor"), (4, "harmonic"), (2, "minor")
BB = (1, "phrygian")
ARENA = [
    ("A", [AM, G, F, AM, C, G, DM, AM], 1.0),
    ("B", [F, F, G, G, DM, DM, EM, E], 0.7),
    ("A3", [F, G, C, AM, DM, F, G, AM], 1.12),
    ("D", [DM, G, C, F, BB, EM, AM, E], 0.92),
]
LEAD, GTR, BASS, STR, BRASS, TIMP, HIT, CHOIR, OST = 0, 1, 2, 3, 4, 5, 6, 7, 10


def arena():
    s = Song(160, 32, seed=71)
    s.program(LEAD, 29)  # overdriven guitar
    s.program(GTR, 30)  # distortion guitar
    s.program(BASS, 34)  # picked bass
    s.program(STR, 48)  # string ensemble
    s.program(BRASS, 61)  # brass section
    s.program(TIMP, 47)  # timpani
    s.program(HIT, 55)  # orchestra hit
    s.program(CHOIR, 52)  # choir aahs
    s.program(OST, 48)  # strings played short: the ostinato
    s.program(DRUMS, 16, 128)  # power kit
    seen = {}  # a chord that comes back stands on another of its notes in the bass and guitars (Am, Am/C, Am/E)
    bar = 0
    for name, chords, lvl in ARENA:
        b0 = bar * 4
        build, full, theme, drive = name == "B", name == "A3", name in ("A", "A3"), name == "D"
        voiced = [[T.midi(d + st, 57, sc) for st in (0, 2, 4)] for d, sc in chords]
        s.drum(CRASH, b0, 110 * lvl if not build else 70)
        if not build:
            s.chord(HIT, voiced[0], b0, 1, (120 if bar == 0 else 100) * lvl, "stab")
            s.note(TIMP, T.midi(chords[0][0], 45, chords[0][1]), b0, 1, 110, "drum")
        for i, ((deg, sc), ch) in enumerate(zip(chords, voiced)):
            tb = b0 + i * 4
            s.bar(tb)
            rise = i / 7 if build else 0
            inv = seen.get((deg, sc), 0)
            seen[(deg, sc)] = inv + 1
            root = T.midi(deg + 2 * (inv % 3), 45, sc)
            if not build:  # spiccato strings in eighths; one note walks through the scale bar by bar (no two bars alike)
                top = T.midi((5 - 4 * (bar + i)) % 7, 69, "minor")
                for k in range(8):
                    p = (0, 1, 2, 1, 0, 2, 1, 2)[(k + i) % 8]
                    n = top if p == 2 and k % 2 == 0 else ch[p] + 12
                    s.note(OST, n, tb + k / 2, 0.3, (100 if k % 2 == 0 else 80) * lvl, "arp", jitter=0.002)
            # strings hold the chord (an octave up in the second drop)
            s.chord(STR, [n + (12 if full else 0) for n in ch], tb, 4, (55 + 40 * rise) * lvl)
            if full or drive:
                s.chord(CHOIR, ch, tb, 4, 50 * lvl)
            # bass guitar
            if build:
                hits = (0, 2) if i < 4 else (0, 1, 2, 3) if i < 6 else tuple(k / 2 for k in range(8))
            else:
                hits = tuple(k / 2 for k in range(8))
            walk_bass(s, BASS, root, tb, hits, (80 + 30 * rise) * lvl, 0.4 if not build else 4 / len(hits) * 0.9)
            # rhythm guitar: palm-muted eighths with a push, the first hit of every other bar rings
            gch = power_chord(root)
            if not build:
                for k, b in enumerate((0, 0.5, 1, 1.75, 2.5, 3, 3.5)):
                    ring = k == 0 and (drive or i % 2 == 0)
                    s.chord(GTR, gch, tb + b, 1.5 if ring else 0.2, (84 if ring else 54) * lvl, "chug", jitter=0.002)
            elif i >= 6:
                st = 0.5 if i == 6 else 0.25
                for k in range(int(4 / st)):
                    s.chord(GTR, gch, tb + k * st, st * 0.8, 60 + 40 * k * st / 4, "chug", jitter=0.002)
            # drums
            if build:
                for k in (0, 2) if i < 6 else (0, 1, 2, 3):
                    if i < 7:
                        s.drum(KICK, tb + k, 95)
                st = 1 if i < 4 else 0.5 if i < 6 else 0.25
                for k in range(int(4 / st)):
                    if i < 4 and k % 2 == 0:
                        continue
                    s.drum(SNARE, tb + k * st, 50 + 60 * rise * (0.7 + 0.3 * k * st / 4))
                if i >= 4:
                    s.note(TIMP, root, tb, 4, 60 + 50 * rise, "drum", log=False)
            elif full:  # double time: kick on the beat, snare on every off-beat
                for k in range(4):
                    s.drum(KICK, tb + k, 115)
                    s.drum(SNARE, tb + k + 0.5, 105)
                    s.drum(RIDE, tb + k, 80)
            else:
                for k in range(4):
                    s.drum(KICK, tb + k, 112)
                    if k in (1, 3):
                        s.drum(SNARE, tb + k, 112)
                    s.drum(OPEN_HAT if k % 2 else HAT, tb + k + 0.5, 68)
                if drive:
                    s.drum(TOM_MID, tb + 1.75, 95)
                    s.drum(TOM_LO, tb + 3.25, 95)
        if build:
            s.phrase(STR, T.realise(T.PHRASES["B"][0], 81, "minor"), b0, 80, {x % 12 for x in voiced[-1]})
        if theme:
            for k, ph in enumerate(("A", "B") if full else ("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if k == 0 and full or k == 1 and not full:
                    notes = T.transpose(notes, 2)
                mel = T.realise(notes, 81, "minor")
                last = voiced[3 if k == 0 else 7]
                s.phrase(LEAD, mel, b0 + k * 16, 108 * lvl, {x % 12 for x in last})
                if full:
                    s.phrase(BRASS, [(b, m - 12, l) for b, m, l in mel], b0 + k * 16, 95, log=False)
        if drive:  # the riff: guitars and brass in unison, call and answer
            for i in range(0, 8, 2):
                ch = voiced[i]
                riff = [(0, ch[0] + 12, 0.5), (0.5, ch[1] + 12, 0.5), (1, ch[2] + 12, 0.75), (2, ch[0] + 24, 0.5), (2.5, ch[2] + 12, 1.5)]
                s.phrase(BRASS, riff, b0 + i * 4, 100, log=False)
                s.phrase(LEAD, riff, b0 + i * 4, 90, log=False)
        bar += len(chords)
    for k, b in enumerate((3, 3.25, 3.5, 3.75)):  # a tom fill back into bar 1
        s.drum((TOM_HI, TOM_MID, TOM_MID, TOM_LO)[k], 31 * 4 + b, 78)
    return s


# ------------------------------------------------------------------ the Tower
H_AM, H_E, H_F, H_DM, H_C, H_G, H_BB = (0, "minor"), (4, "harmonic"), (5, "minor"), (3, "minor"), (2, "minor"), (6, "minor"), (1, "phrygian")
TOWER = [
    ("I", [H_AM, H_F, H_BB, H_E, H_DM, H_C, H_F, H_E], 0.75),
    ("A", [H_AM, H_G, H_DM, H_F, H_BB, H_E, H_F, H_C], 1.0),
    ("C", [H_AM, H_C, H_G, H_F, H_DM, H_E, H_F, H_DM], 0.88),
    ("S", [H_F, H_G, H_AM, H_C, H_DM, H_BB, H_E, H_AM], 1.12),
]
HORN, SPIC, CELLO, TAIKO, BELL = 0, 1, 2, 4, 8


def tower():
    s = Song(140, 32, seed=81)
    s.program(HORN, 60)  # french horns
    s.program(SPIC, 48)  # strings, played short (spiccato)
    s.program(CELLO, 42)  # cello
    s.program(STR, 49)  # slow strings
    s.program(BRASS, 61)
    s.program(TIMP, 47)
    s.program(TAIKO, 116)  # taiko drum
    s.program(CHOIR, 52)
    s.program(BELL, 14)  # tubular bells
    s.program(GTR, 30)
    s.program(DRUMS, 48, 128)  # orchestra kit
    taiko = ((0, 1.0), (0.75, 0.55), (1.5, 0.7), (2, 0.9), (3, 0.6), (3.5, 0.8))
    seen = {}
    bar = 0
    for name, chords, lvl in TOWER:
        b0 = bar * 4
        intro, climb, summit = name == "I", name == "C", name == "S"
        voiced = [[T.midi(d + st, 57, sc) for st in (0, 2, 4)] for d, sc in chords]
        s.drum(CRASH, b0, 100 * lvl)
        s.note(TIMP, T.midi(chords[0][0], 45, chords[0][1]), b0, 2, 115, "drum")
        s.note(BELL, 81, b0, 3, 90 * lvl, "chime")
        for i, ((deg, sc), ch) in enumerate(zip(chords, voiced)):
            tb = b0 + i * 4
            s.bar(tb)
            inv = seen.get((deg, sc), 0)
            seen[(deg, sc)] = inv + 1
            root = T.midi(deg + 2 * (inv % 3), 45, sc)
            s.chord(STR, ch, tb, 4, 60 * lvl)
            s.chord(CHOIR, [n + 12 for n in ch], tb, 4, (45 if not summit else 70) * lvl)
            # spiccato strings: an ostinato in 8ths (16ths in the climb and summit), one note walks through the scale
            top = T.midi((5 - 4 * (bar + i)) % 7, 69, "harmonic")
            pat = [0, 0, 1, 0, 2, 0, 1, 2]
            st = 0.25 if (climb or summit) else 0.5
            for k in range(int(4 / st)):
                p = pat[(k + i) % 8]
                n = top if p == 2 and k % 2 == 0 else ch[p] + 12
                s.note(SPIC, n, tb + k * st, st * 0.6, (78 if k % 2 == 0 else 62) * lvl, "arp", jitter=0.002)
            for k, b in enumerate((0, 1.5, 2, 3)):
                s.note(CELLO, root + (7 if k == 2 else 0), tb + b, 0.9, 90 * lvl, "bass", jitter=0.002)
            for b, g in taiko:
                s.note(TAIKO, 50, tb + b, 0.5, 120 * g * lvl, "drum", jitter=0.002)
            if not intro:
                s.drum(KICK, tb, 100 * lvl)
                s.drum(KICK, tb + 2, 90 * lvl)
                s.drum(SNARE, tb + 1, 80 * lvl)
                s.drum(SNARE, tb + 3, 95 * lvl)
            if summit and i == 7:  # the last bar eases off into the loop's quiet door
                pass
            elif summit:  # guitars underneath the summit
                for b in (0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5):
                    s.chord(GTR, power_chord(root), tb + b, 0.2, 70, "chug", jitter=0.002)
            if climb and i >= 6:
                st2 = 0.5 if i == 6 else 0.25
                for k in range(int(4 / st2)):
                    s.drum(SNARE, tb + k * st2, 50 + 60 * k * st2 / 4)
                s.note(TIMP, 45, tb, 4, 90, "drum", log=False)
        if intro:  # the door: one hit of the whole band on bar 1
            s.drum(KICK, b0, 120)
            s.chord(BRASS, voiced[0], b0, 1.5, 115, "stab")
            s.chord(GTR, power_chord(T.midi(0, 45)), b0, 1.5, 100, "stab")
        if intro:  # low horns call the cell, then a step higher (under the melody range: not logged as melody)
            for k, sh in enumerate((0, 1)):
                s.phrase(HORN, T.realise(T.transpose(T.CELL, sh), 69, "harmonic"), b0 + k * 16 + 4, 90, log=False)
        if name in ("A", "S"):
            for k, ph in enumerate(("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if summit and k == 0 or not summit and k == 1:
                    notes = T.transpose(notes, 2)
                mel = T.realise(notes, 81, "harmonic")
                last = voiced[3 if k == 0 else 7]
                s.phrase(HORN, mel, b0 + k * 16, 105 * lvl, {x % 12 for x in last})
                s.phrase(STR, mel, b0 + k * 16, 70 * lvl, log=False)
                if summit:
                    s.phrase(BRASS, [(b, m - 12, l) for b, m, l in mel], b0 + k * 16, 95, log=False)
        if climb:
            for k in range(4):
                cell = T.realise(T.transpose(T.CELL, k), 81, "harmonic")
                s.phrase(HORN, cell, b0 + k * 8, (95 + 6 * k) * lvl, {x % 12 for x in voiced[2 * k + 1]})
        bar += len(chords)
    return s


PIECES = {"battle": (arena, dict(q_ogg=0, mp3_kbps=64, ar=32000)), "tower": (tower, dict(q_ogg=0, mp3_kbps=64, ar=32000))}

if __name__ == "__main__":
    if not SF.exists():
        sys.exit(f"missing soundfont: {SF} (see the header)")
    for name in sys.argv[1:] or PIECES:
        fn, opts = PIECES[name]
        song = fn()
        L, R = render(song, name)
        level(name, L, R, OUT / "music" / name, meta=song.meta(profile="battle", bpm=song.bpm), **opts)
