# Music: how it is made and why

Added 2026-12-01 with the story music. All of Mochi Moon's music is synthesised in code (numpy, no samples): the
loops by `tools/assets/music.py` (to be reworked on these rules next), the story by `tools/assets/story_music.py`,
both on `synth.py` + `musickit.py`. The owner's goal: music that feels good, never annoys over long play, and is good
enough to be an OST.

## What the research says (2026-12-01)

Marked **(own)** where it is our suggestion and not a source.

**What was wrong with the old generator:**
- A random 2-bar motif repeated for 16-24 bars: no phrase ending, no B section, and no shared theme between tracks.
- The same density from the first bar to the last.
- Every track starts at offset 0, so players only ever hear the first 10-30 s of `battle`.
- Bass and kick under 100 Hz, which phone speakers cannot play.
- A one-pass `loudnorm` that changes the dynamics inside a track.

**Principles:**
- **Repetition fatigue.** About 2 repeats are fine, 3-5 start to feel repetitive, more is the worst case. Fixes: make
  the music as long as a session in that state, reorder sections, drop the melody on some passes, fade to silence
  after a few loops, never play the same file twice in a row. Martins,
  https://gamedeveloper.com/audio/rethinking-the-audio-loop-in-games; Phillips on "repetition fatigue",
  https://lareviewofbooks.org/article/better-work/
- **Harsh highs.** The ear is most sensitive at 1-5 kHz, so busy bells, hats and shakers there tire it.
  https://en.wikipedia.org/wiki/Equal-loudness_contour
- **Hide the loop point** with long silences between short phrases, and phrases that slip out of phase (Breath of the
  Wild). https://gamedeveloper.com/audio/breaking-the-loop-a-look-at-the-cinematic-music-of-breath-of-the-wild
- **Memorable melodies** have a common shape (rise, then fall) plus one surprise (a leap or repeated notes):
  "interesting, but not too complicated". https://research.gold.ac.uk/19405
- **One theme everywhere.**
  - Phillips reuses a 5-note fragment of the main theme in menus and stingers:
    https://gamedeveloper.com/audio/variation-and-fragmentation-in-game-music-game-composers-and-the-importance-of-themes-pt-3-
  - Undertale reuses its main melody across many tracks:
    https://www.gamedeveloper.com/audio/an-examination-of-leitmotifs-and-their-use-to-shape-narrative-in-undertale-part-1-of-2
  - Hisaishi builds whole scores on one melody:
    https://digitalcc.coloradocollege.edu/record/4039/files/Music_Grench_TheJoeHisaishiExperience.pdf
- **Variety by recombination** (Koji Kondo: rhythm, balance, interactivity; Ocarina of Time joins randomly chosen
  phrases). https://www.gamedeveloper.com/game-platforms/gdc-koji-kondo-s-interactive-musical-landscapes
- **Cozy and idle pacing.**
  - Minecraft / C418: "the pause in between actually helps": https://daily.redbullmusicacademy.com/2015/08/c418-interview
  - Stardew Valley: several songs per season at random, ambient sound in the gaps: https://stardewvalley.net/dev-update-16/
  - Animal Crossing: one track per hour, with weather colours:
    https://www.dazeddigital.com/music/article/48988/1/going-deep-on-the-blissful-brilliance-animal-crossings-soundtrack-new-horizons
- **Adaptive music.**
  - Vertical layering:
    https://www.gamedeveloper.com/game-platforms/pure-vertical-layering-for-game-music-composers-from-spyder-to-sackboy-gdc-2021-
  - Hybrid re-sequencing with a "success" layer:
    https://www.gamedeveloper.com/game-platforms/hybrid-horizontal-vertical-structure-for-game-music-composers-from-spyder-to-sackboy-gdc-2021-
  - Stingers consonant with the key underneath, in several variants: https://online.berklee.edu/takenote/?p=14985
- **Loudness.**
  - Mobile −18 LUFS ±2: ITU BS.2434, https://www.itu.int/dms_pub/itu-r/opb/rep/R-REP-BS.2434-2018-PDF-E.pdf
  - Sony ASWG: a −1 dBTP ceiling.
  - GANG/IESD says −16 for mobile: https://www.audiogang.org/wp-content/uploads/2015/04/IESD-Mix-Ref-Levels-v03.02.pdf
  - Streaming / OST: −14 LUFS, −1 dBTP. https://support.spotify.com/us/artists/article/loudness-normalization/
- **Phone speakers** are weak below about 200 Hz and nearly silent below 100 Hz: move bass energy up and add
  harmonics. https://blog.landr.com/make-bass-audible-phone-speakers

**Mood recipes** (tempos and voices are own suggestions):
- Sources:
  - Royal Road progression: https://en.wikipedia.org/wiki/Royal_road_progression
  - Lydian "wonder": https://flypaper.soundfly.com/write/how-john-williams-implies-modality-within-diatonic-harmony-in-yodas-theme/
  - Anime key shifts: https://www.mtosmt.org/issues/mto.26.32.1/mto.26.32.1.li.html

| State | Mode / chords | Tempo | Voices |
|---|---|---|---|
| Cozy town | Major pentatonic melody; I–vi–IV–V or IVmaj7–V–iii–vi, one chord per 2 bars | 66–80 | soft bell, marimba, pad; no drums |
| Thinking shop | Major with maj7/9; ii–V–I; melody sparse or absent | 85–100, light swing | pluck, marimba, brushed shaker |
| Battle | Dorian or minor pentatonic; i–bVII–bVI–bVII | 128–150 | FM lead, pluck arp, kick, snare |
| Boss | Aeolian / harmonic minor; i–bVI–bIII–V; a key shift for phase 2 | 140–160 | low-mid toms, octave lead |
| Victory | Major / Lydian; the motif slowed; ends bVI–bVII–I | 120 | a 4–8 s one-shot |
| Defeat | The motif in minor, slow, ends on IV or vi | 70 | 3–5 s |
| Prologue | Motif alone → harmonised → full theme → quiet end | 80 | bell solo, then pad and strings |
| Zone stingers | Motif fragment re-harmonised per zone; ends on the tonic of the next track | — | 3–6 s |

## What we chose

**One theme** (`tools/assets/theme.py`, written by hand as data):
- **The cell:** C D E A G. It rises by step, leaps a 4th, and falls back a step.
- **Three 8-bar phrases,** with one chord per bar:
  - A: I V vi V | I IV V I. The cell, an answer, the cell with a wider leap, repeated notes (the surprise), and a
    stepwise fall to the tonic.
  - A2: the same start, then a climb to the high tonic, ending open on the 3rd.
  - B: IV IV vi vi | ii ii V V. It peaks on the high D and stops on the dominant.
- **Melody numbers:** 79–91 % stepwise, a leap in every phrase, every phrase ends on a long chord tone, range
  MIDI 72–86.
- **Variations** are functions: transpose, invert, twice as fast / slow, fragment, and realise in major, Lydian, minor,
  Dorian or harmonic minor.
- **Keys:**
  - town, prologue, victory: C major;
  - battle: A Dorian (the relative key), so the zone stingers end on A, the tonic of the Tower climb's music;
  - ruins, eclipse, defeat: C minor;
  - the Tower: C harmonic minor.

**Sound for phone speakers** (`tools/assets/musickit.py`):
- **Bass:** folded into MIDI 45–57, with its 2nd and 3rd harmonics louder than the fundamental.
- **Kick:** a 180→120 Hz body plus a click. Toms and taiko never go under 150 Hz.
- **Mix:** everything high-passed at 60 Hz.
- **Melody** at MIDI 72 or above.
- **Bells:** the 5.4× partial is dropped above MIDI 84. Bells, hats and shakers go through a −4 dB dip at 2.5–4 kHz.
- **Centre:** melody, bass and kick are in the middle, so the mix sounds the same in mono.

**Humanising:**
- Melody timing ±12 ms, bass ±4 ms, drums ±3 ms, and velocity ±10 %.
- Each phrase grows towards its peak note and eases at the cadence.

**Loudness** (two-pass linear):
- The composer measures the mix (EBU R128 via ffmpeg) and applies one gain: to the target, or less, to keep the true
  peak under −1.5 dBTP. It then encodes and measures the ogg and mp3 again, lowering the gain if an encoder overshot.
- There is no dynamic processing in the game files.
- Game music sits at −20 LUFS, about 4 dB under the SFX, for a whole-game mix near −18.
- OST copies (−14 LUFS, −1.6 dBTP, look-ahead limited) are written to `tools/assets/.cache/ost/` (not committed).

## The story music (phase 1)

The prologue follows the recipe: the motif alone, then harmonised, then the full theme, then a quiet end. Each
section is cut to its panel and has its own reverb:

| Panel | Music | Theme use |
|---|---|---|
| festival (7.6 s, 126 bpm) | the cell alone on a bell, then a marimba band with light drums joins | the cell; the cell a third up |
| eclipse (7 s) | a boom (a 150+ Hz tom and a gong), a C minor cluster, a falling wind, lanterns going out as falling plucks, a heartbeat | the cell inverted (C B♭ A♭ E♭ F) on strings |
| ruins (7 s, 60 bpm) | a slow music box over a soft minor pad | the cell in C minor |
| the oath (7 s, 96 bpm) | brass and strings, an arpeggio that climbs, a drum roll into the next panel | the cell in a rising sequence |
| rebuild (7 s, 104 bpm) | a soft flute over a marimba ostinato and hammer taps | phrase A, bars 1–3 |
| arena (7.4 s, 130 bpm) | an FM lead, phone kick, snare, hats, i–♭VII–♭VI–♭VII, a drier reverb (1.2 s / 0.14) | phrase A twice as fast in A Dorian |
| tower (7.4 s) | strings over i–♭VI–♭III–♭VI–V in C harmonic minor, a heartbeat, cold glass, a riser | the cell's first 4 notes, slowed |
| hope (8.6 s + 4 s ring) | a flute and bell, pads and strings; the last Cadd9 chord rings out | the cell, then the cadence home to C |

Zone stingers (the hit at 0.62 s, on the zone name's slam; all end on A):

| Zone | Music |
|---|---|
| สวนเมือกจันทร์ Moon Slime Garden | a boing, a bright A Lydian stab, the cell bouncing on marimba with little slides, rising to A |
| ประตูหินผา Cliffstone Gate | two big toms, the slam on F (♭VI), the cell in low brass with toms, settling on an A power chord |
| หอโคมวิญญาณ Spirit Lantern Hall | a reversed swell into a gong, the cell on glass bells in A harmonic minor sinking back to A, a ghost voice, diminished → A minor |
| ยอดจันทรา Moon Summit | a snare roll into an A minor slam, then ♭VI–♭VII–I (F G A major) in brass with the cell, a choir-like pad and bells |

## The self-check (`python tools/assets/music_check.py`)

Thresholds are the research's (own, built on its sources). The story ones are ours: prologue centroid < 2 kHz and
≤ 8 onsets/s; stingers < 2.5 kHz and ≤ 12 onsets/s. Numbers for the story music, 2026-12-01:

| Check | prologue | garden | gate | lanterns | summit |
|---|---|---|---|---|---|
| loudness (ogg) | −20.1 LUFS | −20.1 | −20.0 | −20.1 | −20.1 |
| true peak (worst of ogg / mp3) | −3.4 dBTP | −7.1 | −5.9 | −6.6 | −7.5 |
| spectral centroid | 595 Hz | 823 | 290 | 578 | 316 |
| 2–5 kHz share | 1.7 % | 0.2 % | 1.4 % | 0.4 % | 0.9 % |
| < 150 Hz share | 2.6 % | 5.4 % | 8.2 % | 0.3 % | 5.7 % |
| 150–400 Hz vs < 100 Hz | ×763 | ×303 | ×979 | ×4317 | ×1184 |
| onsets per second | 2.95 | 5.83 | 2.38 | 2.95 | 4.2 |
| LRA | 6.9 LU | short | short | short | short |
| quietest vs loudest 4-bar block | 5.7 dB | – | – | – | – |
| near-duplicate bars (chroma > 0.95) | 4 / 26 | – | – | – | – |
| exact melody repeat before bar 9 | none | – | – | – | – |
| melody stepwise | 75 % | 86 % | 75 % | 88 % | 75 % |
| phrases with a leap / ending on a chord tone | 9/9, 9/9 | 1/1, 1/1 | 1/1, 1/1 | 1/1, 1/1 | 1/1, 1/1 |
| melody lowest note | MIDI 72 | 81 | 81 | 81 | 81 |
| size ogg / mp3 | 351 / 431 KB | 27 / 28 | 35 / 33 | 33 / 34 | 44 / 39 |

The loop seam check applies to the loops (phase 2). Nobody on the team has listened yet: the numbers say "not harsh,
not boomy, not too busy, in tune with the theme", not "beautiful". The owner's ear is the last check.
