"""The game's music with recorded instruments (the synth versions in music.py / story_music.py were sines made for
phone speakers; the owner found them "only like xylophone, no drum, guitar or the orchestra thing", 2026-12-09).

Every piece is written here as MIDI from the main theme (theme.py) and rendered with FluidSynth through the MuseScore
General soundfont (MIT licence: recorded drums, guitars, strings, brass, woodwinds, choir, percussion). Then: a seamless
loop (the tail wrapped onto the start) or a one-shot, a 110 Hz high-pass (phone speakers) and a high shelf (the first
render was too sharp), levelled and encoded by musickit.level, checked by music_check.py.

Needs (not in the repo, see docs/design/MUSIC.md):
- FluidSynth 2.x on PATH or in FLUIDSYNTH (official Windows build: github.com/FluidSynth/fluidsynth/releases)
- tools/assets/.cache/sf/MuseScore_General.sf3 (ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/)

Run: python tools/assets/music_sf.py [names]   then   python tools/assets/music_check.py [names]

- battle          the Arena: 160 bpm, A minor, rock-orchestral (guitars, power kit, strings, brass, choir, timpani)
- tower_<zone>    the Tower climb, one per 5-floor zone, all on the theme with the same form (I the door, A the theme,
                  C the climb: the cell a step higher every two bars, S the summit a third higher):
                  garden 132 bpm A major (flute, clarinet, marimba, pizzicato, acoustic guitar, light kit),
                  gate 136 bpm A minor (trombones, horns, war drums, low strings, distortion guitars, choir),
                  lanterns 126 bpm A harmonic minor (shakuhachi, koto, celesta, tremolo strings, wood blocks, taiko),
                  summit 150 bpm A harmonic minor (brass, horns, trumpets, strings, choir, guitars, war drums)
- town            72 bpm C major, A A2 B A'' (flute, clarinet, vibraphone, celesta over harp, strings, acoustic bass)
- shop            92 bpm C major with a swing (electric piano, upright bass, brushes, vibraphone)
- victory         120 bpm, the theme at half speed on trumpet and horns, strings, timpani, bVI - bVII - I
- defeat          a 4.6 s one-shot: the cell in C minor on oboe and piano, i - bVI - iv
- <zone> stingers story/garden|gate|lanterns|summit: the zone intro's hit, in that zone's instruments, ending on A
"""
import os
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

import theme as T
from musickit import _fir, highpass, level
from music import A2_RE, A_RE, BASS_WALKS, FRAGS, SHOP, SHOP_MEL, VICTORY, fit_to_chord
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

    def __init__(self, bpm, bars, seed, loop=True):
        self.loop = loop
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
        return {"events": sorted(self.events, key=lambda e: (e[0], e[1], -1 if e[2] is None else e[2])), "phrases": self.phrases, "bars": self.bars, "loop": self.loop, **extra}


def tame(x, fc=3000.0, db=-6.0, top=9000.0):
    """the owner found the first render too sharp: a smooth high shelf (-6 dB above ~3 kHz) and a gentle cut above 9 kHz"""
    g = 10 ** (db / 20)
    return _fir(x, lambda f: (g + (1 - g) / (1 + (f / fc) ** 2)) / np.sqrt(1 + (f / top) ** 4))


def render(song, name, tail_beats=8, fade=0.0, ring=0.0):
    """MIDI -> FluidSynth wav -> a seamless loop (the tail after the loop end is added onto the start), or a one-shot
    with its tail kept and a fade"""
    build = CACHE / "music" / "build"
    build.mkdir(parents=True, exist_ok=True)
    mid, wav = build / f"{name}.mid", build / f"{name}_sf.wav"
    song.write(mid, tail_beats)
    subprocess.run([fluidsynth(), "-ni", "-q", "-r", str(SR), "-g", "0.5", "-C", "0", "-F", str(wav), "-T", "wav", str(SF), str(mid)], check=True,
                   capture_output=True)
    with wave.open(str(wav)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2).astype(np.float64) / 32768
    n = int(round((song.dur + (0 if song.loop else ring)) * SR))
    x = np.concatenate([x, np.zeros((max(0, n - len(x)), 2))])
    L, R = np.zeros(n), np.zeros(n)
    L[: min(n, len(x))] += x[:n, 0]
    R[: min(n, len(x))] += x[:n, 1]
    if song.loop:
        tail = x[n:]
        k = min(len(tail), n)
        L[:k] += tail[:k, 0]
        R[:k] += tail[:k, 1]
    elif fade:
        k = int(SR * fade)
        L[-k:] *= np.linspace(1, 0, k)
        R[-k:] *= np.linspace(1, 0, k)
    # phone speakers: the research rule keeps under 25 % of the energy below 150 Hz (a real kick and bass have lots)
    L, R = (tame(highpass(highpass(c, 110), 110)) for c in (L, R))
    if song.loop:
        # the loop point: the last bar eases (a fader ride) towards the level of the first beat, so the loop comes
        # round without a jump (music_check's seam: one beat each side within 1 dB)
        beat = int(SR * song.spb)
        rms = lambda a, b: np.sqrt(np.mean((L[a:b] ** 2 + R[a:b] ** 2) / 2)) + 1e-9
        ratio = float(np.clip(rms(0, beat) / rms(n - beat, n), 0.4, 2.5))
        ramp = np.ones(n)
        k = 4 * beat
        ramp[n - k:] = np.linspace(1, ratio, k)
        ramp[n - beat:] = ratio
        L *= ramp
        R *= ramp
    return L, R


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
        s.drum(CRASH, b0, 92 * lvl if not build else 60)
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
                    s.drum(RIDE, tb + k, 58)
            else:
                for k in range(4):
                    s.drum(KICK, tb + k, 112)
                    if k in (1, 3):
                        s.drum(SNARE, tb + k, 112)
                    s.drum(OPEN_HAT if k % 2 else HAT, tb + k + 0.5, 54)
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



# ------------------------------------------------------------------ the Tower: one piece per zone (5 floors each)
# chords as (degree, scale) on A. Phrase endings: A ends on the tonic (bar 3), A2 a third higher on the 5th (bar 7),
# the climb's cell on degree 4, 5, 6, 7 (bars 1, 3, 5, 7), the summit's A on the 3rd (bar 3) and A2 on the 3rd (bar 7)
MI, MII, MIII, MIV, MV, MVI, MB7 = (0, "major"), (1, "major"), (2, "major"), (3, "major"), (4, "major"), (5, "major"), (6, "mixolydian")
H_AM, H_E, H_F, H_DM, H_C, H_G, H_BB, H_EM = (0, "minor"), (4, "harmonic"), (5, "minor"), (3, "minor"), (2, "minor"), (6, "minor"), (1, "phrygian"), (4, "minor")
HARMONIC = [
    ("I", [H_AM, H_F, H_BB, H_E, H_DM, H_C, H_F, H_E], 0.75),
    ("A", [H_AM, H_G, H_DM, H_F, H_BB, H_E, H_F, H_C], 1.0),
    ("C", [H_AM, H_C, H_G, H_F, H_DM, H_E, H_F, H_DM], 0.88),
    ("S", [H_F, H_G, H_AM, H_C, H_DM, H_BB, H_E, H_AM], 1.12),
]
ZONE = {
    # F1-5: a playful garden, A major: flute and clarinet, marimba and pizzicato, acoustic guitar, a light kit
    "garden": dict(bpm=132, mode="major", seed=91, sections=[
        ("I", [MI, MIV, MVI, MV, MII, MIV, MB7, MV], 0.75),
        ("A", [MI, MV, MVI, MIV, MII, MIII, MIV, MI], 1.0),
        ("C", [MIV, MI, MV, MII, MVI, MIII, MB7, MIV], 0.88),
        ("S", [MIV, MV, MIII, MVI, MII, MB7, MV, MI], 1.1)],
        lead=73, double=71, ost=12, ost2=45, pad=48, choir=None, bass=32, kit=0, taiko=0, timp=False, bell=9,
        guitar=("strum", 25), intro_call=71),
    # F6-10: the stone gate, A minor: trombones and horns, war drums, low strings, distortion guitars, choir
    "gate": dict(bpm=136, mode="minor", seed=92, sections=[
        ("I", [H_AM, H_F, H_BB, H_E, H_DM, H_C, H_F, H_E], 0.75),
        ("A", [H_AM, H_G, H_DM, H_F, H_BB, H_EM, H_F, H_C], 1.0),
        ("C", [H_AM, H_C, H_G, H_F, H_DM, H_EM, H_F, H_DM], 0.88),
        ("S", [H_F, H_G, H_AM, H_C, H_DM, H_BB, H_E, H_AM], 1.12)],
        lead=57, double=60, ost=48, ost2=None, pad=48, choir=52, bass=58, kit=16, taiko=1.0, timp=True, bell=None,
        guitar=("chug", 30), intro_call=58),
    # F11-15: the lantern hall, A harmonic minor: shakuhachi and koto, celesta, tremolo strings, choir, light taiko
    "lanterns": dict(bpm=126, mode="harmonic", seed=93, sections=HARMONIC,
                     lead=77, double=107, ost=107, ost2=46, pad=44, choir=52, bass=42, kit=48, taiko=0.6, timp=True, bell=8,
                     guitar=None, intro_call=60, wood=True),
    # F16-20: the summit, A harmonic minor: brass and horns, trumpets on top, full strings and choir, guitars, war drums
    "summit": dict(bpm=150, mode="harmonic", seed=94, sections=HARMONIC,
                   lead=61, double=60, ost=48, ost2=None, pad=49, choir=52, bass=42, kit=16, taiko=1.0, timp=True, bell=14,
                   guitar=("chug", 30), intro_call=60, trumpet=56),
}
Z_LEAD, Z_DOUBLE, Z_OST, Z_OST2, Z_PAD, Z_CHOIR, Z_BASS, Z_TAIKO, Z_BELL, Z_GTR, Z_TIMP, Z_TRUMPET, Z_CALL = 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13
TAMBOURINE, MARACAS, WOOD_HI, WOOD_LO = 54, 70, 76, 77


def tower_zone(zone):
    c = ZONE[zone]
    mode = c["mode"]
    s = Song(c["bpm"], 32, seed=c["seed"])
    for ch, key in ((Z_LEAD, "lead"), (Z_DOUBLE, "double"), (Z_OST, "ost"), (Z_OST2, "ost2"), (Z_PAD, "pad"), (Z_CHOIR, "choir"),
                    (Z_BASS, "bass"), (Z_BELL, "bell"), (Z_TRUMPET, "trumpet"), (Z_CALL, "intro_call")):
        if c.get(key) is not None:
            s.program(ch, c[key])
    s.program(Z_TAIKO, 116)
    s.program(Z_TIMP, 47)
    if c["guitar"]:
        s.program(Z_GTR, c["guitar"][1])
    s.program(DRUMS, c["kit"], 128)
    light = zone == "garden"
    taiko = ((0, 1.0), (0.75, 0.55), (1.5, 0.7), (2, 0.9), (3, 0.6), (3.5, 0.8))
    seen = {}
    bar = 0
    for name, chords, lvl in c["sections"]:
        b0 = bar * 4
        intro, climb, summit = name == "I", name == "C", name == "S"
        voiced = [[T.midi(d + st, 57, sc) for st in (0, 2, 4)] for d, sc in chords]
        s.drum(CRASH, b0, (70 if light else 88) * lvl)
        if c["timp"]:
            s.note(Z_TIMP, T.midi(chords[0][0], 45, chords[0][1]), b0, 2, 110, "drum")
        if c["bell"] is not None:
            s.note(Z_BELL, 81 if not light else 93, b0, 2, 80 * lvl, "chime")
        if intro:  # the door: one hit of the whole band
            s.drum(KICK, b0, 115)
            s.chord(Z_PAD, voiced[0], b0, 1.5, 110, "stab")
            if c["guitar"] and c["guitar"][0] == "chug":
                s.chord(Z_GTR, power_chord(45), b0, 1.5, 95, "stab")
        for i, ((deg, sc), ch) in enumerate(zip(chords, voiced)):
            tb = b0 + i * 4
            s.bar(tb)
            inv = seen.get((deg, sc), 0)
            seen[(deg, sc)] = inv + 1
            root = T.midi(deg + 2 * (inv % 3), 45, sc)
            s.chord(Z_PAD, ch, tb, 4, (50 if light else 58) * lvl)
            if c["choir"] is not None:
                s.chord(Z_CHOIR, [n + 12 for n in ch], tb, 4, (42 if not summit else 66) * lvl)
            # the ostinato: 8ths (16ths in the climb and the summit), one note walks through the scale bar by bar
            top = T.midi((5 - 4 * (bar + i)) % 7, 69, mode)
            pat = [0, 0, 1, 0, 2, 0, 1, 2]
            st = 0.25 if (climb or summit) and not light else 0.5
            for k in range(int(4 / st)):
                p = pat[(k + i) % 8]
                n = top if p == 2 and k % 2 == 0 else ch[p] + 12
                s.note(Z_OST, n, tb + k * st, st * 0.6, (80 if k % 2 == 0 else 62) * lvl, "arp", jitter=0.002)
            if c.get("ost2") is not None and not intro:  # a second colour on the off-beats
                for k in (1, 3, 5, 7):
                    s.note(Z_OST2, ch[(k + i) % 3] + 12, tb + k / 2, 0.3, 58 * lvl, "arp", jitter=0.002, log=False)
            # bass on the strong hits, walking
            walk = BASS_WALKS[(bar + i) % len(BASS_WALKS)]
            for b in (0, 1.5, 2, 3):
                off = max((o for o in walk if o[0] <= b), key=lambda o: o[0])[1]
                s.note(Z_BASS, root + off, tb + b, 0.5 if light else 0.9, 88 * lvl, "bass", jitter=0.002)
            # drums
            if c["taiko"]:
                for b, g in taiko:
                    s.note(Z_TAIKO, 50, tb + b, 0.5, 118 * g * c["taiko"] * lvl, "drum", jitter=0.002)
            if not intro or light:
                s.drum(KICK, tb, (80 if light else 100) * lvl)
                s.drum(KICK, tb + 2, (72 if light else 90) * lvl)
                s.drum(SNARE, tb + 1, (60 if light else 78) * lvl)
                s.drum(SNARE, tb + 3, (66 if light else 92) * lvl)
            if light:
                for k in range(4):
                    s.drum(TAMBOURINE, tb + k + 0.5, 48 * lvl)
            if c.get("wood"):
                for b in (0.5, 1.75, 2.5, 3.25):
                    s.drum(WOOD_HI if b < 2 else WOOD_LO, tb + b, 62 * lvl)
            # guitars
            if c["guitar"] and c["guitar"][0] == "strum" and not intro:
                for k, b in enumerate((0, 1, 1.5, 2.5, 3)):  # an acoustic strum pattern
                    s.chord(Z_GTR, [ch[0] - 12, ch[1] - 12, ch[2] - 12, ch[0]], tb + b, 0.5, (70 if k in (0, 2) else 55) * lvl, "strum")
            elif c["guitar"] and (summit or name == "A") and i != 7:
                for b in (0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5):
                    s.chord(Z_GTR, power_chord(root), tb + b, 0.2, 64 * lvl, "chug", jitter=0.002)
            if climb and i >= 6:  # a snare roll into the summit
                st2 = 0.5 if i == 6 else 0.25
                for k in range(int(4 / st2)):
                    s.drum(SNARE, tb + k * st2, 40 + 55 * k * st2 / 4)
                if c["timp"]:
                    s.note(Z_TIMP, 45, tb, 4, 85, "drum", log=False)
        if intro:  # a low call of the cell, then a step higher (under the melody range: not logged as melody)
            for k, sh in enumerate((0, 1)):
                s.phrase(Z_CALL, T.realise(T.transpose(T.CELL, sh), 69, mode), b0 + k * 16 + 4, 88, log=False)
        if name in ("A", "S"):
            for k, ph in enumerate(("A", "A2")):
                notes = T.stretch(T.PHRASES[ph][0], 0.5)
                if summit and k == 0 or not summit and k == 1:
                    notes = T.transpose(notes, 2)
                mel = T.realise(notes, 81, mode)
                last = voiced[3 if k == 0 else 7]
                s.phrase(Z_LEAD, mel, b0 + k * 16, 102 * lvl, {x % 12 for x in last})
                s.phrase(Z_DOUBLE, mel if light else [(b, m - 12, l) for b, m, l in mel], b0 + k * 16, 72 * lvl, log=False)
                if summit and c.get("trumpet") is not None:
                    s.phrase(Z_TRUMPET, mel, b0 + k * 16, 80, log=False)
                if summit and c["bell"] is not None and light:
                    s.phrase(Z_BELL, [(b, m + 12, l) for b, m, l in mel], b0 + k * 16, 60, log=False)
        if climb:
            for k in range(4):
                cell = T.realise(T.transpose(T.CELL, k), 81, mode)
                s.phrase(Z_LEAD, cell, b0 + k * 8, (92 + 6 * k) * lvl, {x % 12 for x in voiced[2 * k + 1]})
                s.phrase(Z_DOUBLE, cell if light else [(b, m - 12, l) for b, m, l in cell], b0 + k * 8, 68 * lvl, log=False)
        bar += len(chords)
    return s


# ------------------------------------------------------------------ the town (C major, 72 bpm, A A2 B A'')
TW_MEL, TW_HARP, TW_STR, TW_BASS, TW_BELL = 0, 1, 2, 3, 4


def town():
    s = Song(72, 32, seed=101)
    s.program(TW_HARP, 46)  # harp
    s.program(TW_STR, 49)  # slow strings
    s.program(TW_BASS, 32)  # acoustic bass
    s.program(TW_BELL, 8)  # celesta
    voices = {"A": 73, "A2": 71, "B": 11, "A''": 8}  # flute, clarinet, vibraphone, celesta
    form = [("A", T.A_CHORDS, 1.0), ("A2", [0, 2, 3, 4] + T.A2_CHORDS[4:], 0.92), ("B", T.B_CHORDS, 0.8), ("A''", A_RE, 1.0)]
    for k, (name, chords, lvl) in enumerate(form):
        ch_mel = 5 + k  # each section's melody voice on its own channel
        s.program(ch_mel, voices[name])
        b0 = k * 32
        notes = T.PHRASES["A" if name == "A''" else name][0]
        s.phrase(ch_mel, T.realise(notes, 72), b0, 84 * lvl, T.chord_pcs(chords[-1], 60))
        for i, deg in enumerate(chords):
            tb = b0 + i * 4
            s.bar(tb)
            chd = T.chord(deg, 60, seventh=i % 2 == 1)
            s.chord(TW_STR, chd, tb, 4, 44 * lvl)
            walk = BASS_WALKS[(k * 8 + i) % len(BASS_WALKS)]
            for b, off in walk:
                s.note(TW_BASS, T.chord(deg, 48)[0] + off, tb + b, 1.6, 70 * lvl, "bass")
            n = T.chord(deg, 72)
            for j, b in enumerate((1, 3)):  # a soft broken chord on beats 2 and 4, on the harp
                s.note(TW_HARP, n[(i + j) % 3], tb + b, 1.2, 52 * lvl, "arp")
    for j, m in enumerate((79, 81, 83)):  # the last bar walks up into bar 1
        s.note(TW_BELL, m, 31 * 4 + 1 + j, 1.2, 70, "line")
    return s


# ------------------------------------------------------------------ the shop (C major, 92 bpm, a light swing)
SH_KEYS, SH_BASS, SH_VIBE, SH_STR = 0, 1, 2, 3


def shop():
    s = Song(92, len(SHOP), seed=111)  # 24 bars
    s.program(SH_KEYS, 4)  # electric piano
    s.program(SH_BASS, 32)  # upright bass
    s.program(SH_VIBE, 11)  # vibraphone
    s.program(SH_STR, 49)
    s.program(DRUMS, 40, 128)  # brush kit
    swing = 0.16
    seen = {}
    for i, deg in enumerate(SHOP):
        tb = i * 4
        s.bar(tb)
        thin, lift = 8 <= i < 12, 16 <= i < 20
        lvl = 0.7 if thin else 1.15 if lift else 1.0
        chd = T.chord(deg, 60, seventh=True)
        s.chord(SH_STR, chd[:3], tb, 4, 28 * lvl)
        inv = seen.get(deg, 0)
        seen[deg] = inv + 1
        if not thin:
            top = chd[1:4] + [chd[(i % 3) + 1] + 12]  # the comp's top note moves bar to bar
            for b in (0, 1.5 + swing) + ((2.5 + swing,) if lift else ()):
                s.chord(SH_KEYS, [n + 12 for n in top[i % 2: i % 2 + 3]], tb + b, 0.6, 58 * lvl, "comp", jitter=0.004)
            for k in range(4):  # brushes: a tap on every beat, the swung off-beat lighter
                s.drum(SNARE, tb + k, 34 * lvl)
                s.drum(HAT, tb + k + 0.5 + swing, 30 * lvl)
        root = T.chord(deg, 48)[inv % 3]
        for b, off in BASS_WALKS[i % len(BASS_WALKS)]:
            s.note(SH_BASS, root + off, tb + b, 0.9, 74 * lvl, "bass")
        if i in SHOP_MEL:
            mel = T.realise(T.shift(fit_to_chord(FRAGS[SHOP_MEL[i]], deg), 0.5), 72)
            while min(m for _b, m, _l in mel) < 72:
                mel = [(x, m + 12, l) for x, m, l in mel]
            s.phrase(SH_VIBE, mel, tb, 70 * lvl, T.chord_pcs(deg, 60))
    return s


# ------------------------------------------------------------------ victory (120 bpm, 16 bars) and defeat (one-shot)
V_BRASS, V_HORN, V_STR, V_BASS, V_TIMP, V_GLOCK = 0, 1, 2, 3, 4, 5


def victory():
    s = Song(120, 16, seed=121)
    s.program(V_BRASS, 56)  # trumpet
    s.program(V_HORN, 60)  # horns
    s.program(V_STR, 48)
    s.program(V_BASS, 42)  # cello
    s.program(V_TIMP, 47)
    s.program(V_GLOCK, 9)
    s.program(DRUMS, 48, 128)
    slow = T.realise(T.stretch(T.PHRASES["A"][0], 2), 72)
    s.phrase(V_BRASS, slow, 0, 92, T.chord_pcs(0, 60))
    s.phrase(V_HORN, [(b, m - 12, l) for b, m, l in slow], 0, 70, log=False)
    for i, deg in enumerate(VICTORY):
        tb = i * 4
        s.bar(tb)
        lvl = 0.8 if i < 4 else 0.6 if 8 <= i < 10 else 1.0 if i < 12 else 1.1
        d, sc = deg if isinstance(deg, tuple) else (deg, "major")
        chd = [T.midi(d + st, 60, sc) for st in (0, 2, 4)]
        s.chord(V_STR, chd, tb, 4, 62 * lvl)
        for k in range(8):  # strings arpeggiate under the long theme notes
            s.note(V_STR, (chd + [chd[0] + 12])[[0, 1, 2, 3, 2, 1, 0, 1][k]] + 12, tb + k / 2, 0.45, 50 * lvl, "arp", jitter=0.003)
        s.note(V_BASS, chd[0] - 12, tb, 1.8, 80 * lvl, "bass")
        s.note(V_BASS, chd[0] - 5, tb + 2, 1.8, 72 * lvl, "bass")
        if lvl >= 1:
            s.drum(KICK, tb, 80 * lvl)
            s.drum(SNARE, tb + 1, 60 * lvl)
            s.drum(SNARE, tb + 3, 64 * lvl)
        if i % 4 == 0 and i:
            for j, m in enumerate(T.chord(0, 84)):
                s.note(V_GLOCK, m, tb + 2 + j * 0.25, 1, 60, "sparkle")
    for b, chd in ((56, (56, 60, 63)), (58, (58, 62, 65)), (60, (60, 64, 67))):  # bVI - bVII - I
        s.bar(b) if b in (56, 60) else None
        s.chord(V_HORN, chd, b, 2 if b < 60 else 4, 96, "stab")
        s.chord(V_BRASS, [n + 12 for n in chd], b, 2 if b < 60 else 4, 84, "stab")
        s.note(V_TIMP, chd[0] - 12, b, 1, 110, "drum")
        s.note(V_BASS, chd[0] - 12, b, 2, 90, "bass")
    s.drum(CRASH, 60, 80)
    return s


D_PIANO, D_STR, D_OBOE = 0, 1, 2


def defeat():
    s = Song(70, 1.35, seed=131, loop=False)  # about 4.6 s
    s.program(D_PIANO, 0)
    s.program(D_STR, 48)
    s.program(D_OBOE, 68)
    notes = [(0, 0, 0.5), (0.5, 1, 0.5), (1, 2, 1), (2, 5, 1), (3, 4, 0.5), (3.5, 3, 1.6)]  # C D Eb Ab G F: down onto iv
    s.phrase(D_OBOE, T.realise(notes, 72, "minor"), 0.05, 80, T.chord_pcs(3, 60, "minor"))
    s.phrase(D_PIANO, T.realise(notes, 60, "minor"), 0.05, 60, log=False)
    for b, deg, d in ((0, 0, 2), (2, 5, 1.5), (3.5, 3, 1.6)):  # i - bVI - iv
        s.chord(D_STR, T.chord(deg, 60, "minor"), 0.05 + b, d, 58)
        s.note(D_STR, T.chord(deg, 48, "minor")[0], 0.05 + b, d, 62, "bass")
    s.bar(0)
    return s


# ------------------------------------------------------------------ zone stingers (story/): the hit at STING_HIT s, ending on A
STING_HIT = 0.62  # story_music.STING_HIT: the zone name slams in at this time (story.css)


def stinger(zone):
    """the zone intro's stinger in the zone's own instruments: a lead-in, the hit at STING_HIT, the cell, settling on A"""
    c = ZONE[zone]
    mode = c["mode"]
    s = Song(60, {"garden": 0.9, "gate": 1.05, "lanterns": 1.1, "summit": 1.25}[zone], seed=141 + len(zone), loop=False)  # beats = seconds
    for ch, key in ((Z_LEAD, "lead"), (Z_DOUBLE, "double"), (Z_PAD, "pad"), (Z_CHOIR, "choir"), (Z_BASS, "bass"), (Z_BELL, "bell"),
                    (Z_TRUMPET, "trumpet")):
        if c.get(key) is not None:
            s.program(ch, c[key])
    s.program(Z_TAIKO, 116)
    s.program(Z_TIMP, 47)
    s.program(DRUMS, c["kit"], 128)
    home = [57, 61 if mode == "major" else 60, 64]
    if zone == "summit":  # a snare roll into the hit
        k = 0
        while 0.05 * k < STING_HIT - 0.02:
            s.drum(SNARE, 0.05 * k, 30 + 4 * k)
            k += 1
    elif zone == "gate":
        for t in (STING_HIT - 0.46, STING_HIT - 0.23):
            s.note(Z_TAIKO, 50, t, 0.5, 110, "drum")
    elif zone == "garden":
        for i, m in enumerate((76, 78, 80)):
            s.note(Z_LEAD, m, STING_HIT - 0.3 + i * 0.1, 0.12, 70, "line")
    else:
        s.note(Z_BELL, 93, 0.1, 0.6, 50, "fx")
    if zone != "gate":  # the gate's slam is stone (taiko, timpani, low brass): no cymbal
        s.drum(CRASH, STING_HIT, 70 if zone == "garden" else 95)
    s.drum(KICK, STING_HIT, 110)
    if c["timp"]:
        s.note(Z_TIMP, 45, STING_HIT, 1.5, 115, "drum")
    s.chord(Z_PAD, [n + 12 for n in home] if zone != "gate" else [53, 60, 65], STING_HIT, 1.2, 100, "stab")
    if c["choir"] is not None:
        s.chord(Z_CHOIR, [n + 12 for n in home], STING_HIT, 2.5, 80, "pad")
    sp = {"garden": 0.24, "gate": 0.36, "lanterns": 0.42, "summit": 0.3}[zone]
    cell = T.realise(T.CELL, 81, mode)
    s.phrase(Z_LEAD, [(STING_HIT + 0.45 + b * sp, m, l * sp) for b, m, l in cell], 0, 76 if zone == "gate" else 100, T.chord_pcs(0, 69, "major" if mode == "major" or zone == "summit" else mode))
    end = STING_HIT + 0.45 + 6 * sp
    s.chord(Z_PAD, home if zone != "summit" else [57, 61, 64, 69], end, 2.2, 90, "stab")
    s.note(Z_BASS, 45, end, 2.2, 95, "bass")
    if c["bell"] is not None:
        s.note(Z_BELL, 81, end, 1.5, 70, "fx")
    s.bar(0)
    return s


PIECES = {
    "battle": (arena, dict(q_ogg=0, mp3_kbps=64, ar=32000)),
    **{f"tower_{z}": ((lambda z=z: tower_zone(z)), dict(q_ogg=0, mp3_kbps=64, ar=32000)) for z in ZONE},
    "town": (town, dict(q_ogg=0, mp3_kbps=40, ar=32000, ch=1, mp3_ar=24000)),
    "shop": (shop, dict(q_ogg=0, mp3_kbps=48, ar=32000, ch=1)),
    "victory": (victory, dict(q_ogg=0, mp3_kbps=56, ar=32000)),
    "defeat": (defeat, dict(q_ogg=1, mp3_kbps=64)),
    **{z: ((lambda z=z: stinger(z)), dict()) for z in ZONE},
}
PROFILE = {"battle": "battle", "town": "town", "shop": "shop", "victory": "victory", "defeat": "defeat",
           **{f"tower_{z}": "battle" for z in ZONE}, **{z: "stinger" for z in ZONE}}

if __name__ == "__main__":
    if not SF.exists():
        sys.exit(f"missing soundfont: {SF} (see the header)")
    for name in sys.argv[1:] or PIECES:
        fn, opts = PIECES[name]
        song = fn()
        story = name in ZONE
        L, R = render(song, name, fade=0.4 if story else 0.5 if name == "defeat" else 0.0, ring=0.3 if name == "defeat" else 0.0)
        extra = {"hit": STING_HIT} if story else {}
        level(name, L, R, OUT / "music" / ("story/" + name if story else name), meta=song.meta(profile=PROFILE[name], bpm=song.bpm, **extra),
              **opts)
