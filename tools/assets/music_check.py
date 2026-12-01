"""Numeric self-check for the synthesised music (docs/design/MUSIC.md, thresholds from the 2026-12-01 research).

Reads each piece's encoded file (src/web/public/assets/music/...) and the note log the composer wrote next to its cache
wav (tools/assets/.cache/music/build/<name>.json), and reports:
  spectral centroid, 2-5 kHz share, < 150 Hz share (and 150-400 Hz vs < 100 Hz), note onsets per second,
  dynamics (quietest vs loudest 4-bar block, LRA), repetition (near-duplicate bars by chroma, early exact melody repeats),
  melody (stepwise share, a leap per phrase, phrase endings on chord tones, lowest note), bass range, true peak, loop seam
  (the level one beat before vs one beat after the loop point).
Usage: python tools/assets/music_check.py [names...]   (default: every piece with a note log). Exit 1 on a failed check.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
BUILD = HERE / ".cache" / "music" / "build"
ASSETS = HERE.parent.parent / "src" / "web" / "public" / "assets" / "music"
SR = 44100

# thresholds per kind of piece: research numbers for town / shop / battle; the story ones are our own
PROFILES = {
    "town": {"centroid": 1500, "hi": 0.15, "onsets": 3},
    "shop": {"centroid": 2000, "hi": 0.15, "onsets": 5},
    "battle": {"centroid": 2500, "hi": 0.2, "onsets": 12},
    "victory": {"centroid": 2500, "hi": 0.2, "onsets": 8},
    "defeat": {"centroid": 2000, "hi": 0.15, "onsets": 5},
    "prologue": {"centroid": 2000, "hi": 0.15, "onsets": 8},
    "stinger": {"centroid": 2500, "hi": 0.2, "onsets": 12},
    "ambient": {"centroid": 3000, "hi": 0.3, "onsets": 3},
}


def decode(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, dtype="<f4").reshape(-1, 2)
    return x


def spectrum_stats(mono):
    n, hop = 4096, 2048
    win = np.hanning(n)
    f = np.fft.rfftfreq(n, 1 / SR)
    tot = np.zeros(len(f))
    cents, weights = [], []
    for i in range(0, len(mono) - n, hop):
        p = np.abs(np.fft.rfft(mono[i: i + n] * win)) ** 2
        e = p.sum()
        if e < 1e-9:
            continue
        tot += p
        cents.append((f * p).sum() / e)
        weights.append(e)
    band = lambda lo, hi: tot[(f >= lo) & (f < hi)].sum() / tot.sum()
    return {
        "centroid_hz": float(np.average(cents, weights=weights)),
        "share_2_5k": float(band(2000, 5000)),
        "share_below_150": float(band(0, 150)),
        "e_150_400_over_below_100": float(band(150, 400) / max(band(0, 100), 1e-12)),
    }


def chroma(seg, n=4096, hop=2048):
    """a bar's chroma the usual way (like librosa chroma_stft): per-frame power folded into 12 pitch classes (0 = C),
    each frame scaled to its loudest class, averaged over the bar, then unit length"""
    if len(seg) < n:
        return None
    f = np.fft.rfftfreq(n, 1 / SR)
    ok = (f > 60) & (f < 5000)
    pc = ((np.round(12 * np.log2(f[ok] / 440.0)) + 9) % 12).astype(int)
    win = np.hanning(n)
    acc = np.zeros(12)
    for i in range(0, len(seg) - n + 1, hop):
        p = np.abs(np.fft.rfft(seg[i: i + n] * win)) ** 2
        c = np.bincount(pc, weights=p[ok], minlength=12)
        if c.max() > 1e-12:
            acc += c / c.max()
    return acc / (np.linalg.norm(acc) + 1e-12)


def rms_db(seg):
    return 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-12)


def check(name):
    meta = json.loads((BUILD / f"{name}.json").read_text())
    prof = PROFILES[meta["profile"]]
    sub = "story/" if meta["profile"] in ("prologue", "stinger") else ""
    x = decode(ASSETS / f"{sub}{name}.ogg")
    mono = x.mean(axis=1)
    dur = len(mono) / SR
    res = {"name": name, "profile": meta["profile"], "seconds": round(dur, 1)}
    fails = []

    def chk(key, ok, value):
        res[key] = value
        if ok is not None and not bool(ok):  # numpy comparisons give np.bool_, which is never `is False`
            fails.append(key)

    sp = spectrum_stats(mono)
    chk("centroid_hz", sp["centroid_hz"] < prof["centroid"], round(sp["centroid_hz"]))
    chk("share_2_5k", sp["share_2_5k"] < prof["hi"], round(sp["share_2_5k"], 3))
    chk("share_below_150", sp["share_below_150"] < 0.25, round(sp["share_below_150"], 3))
    chk("e_150_400_vs_below_100", sp["e_150_400_over_below_100"] > 1, round(sp["e_150_400_over_below_100"], 1))

    times = sorted({round(t / 0.03) for t, _k, _m in meta["events"]})
    rate = len(times) / dur
    chk("onsets_per_s", rate <= prof["onsets"], round(rate, 2))

    lv = meta["levels"]
    tp = max(v["tp"] for v in lv.values())
    chk("true_peak_dbtp", tp <= -1.5, tp)
    res["lufs_ogg"] = lv["ogg"]["lufs"]
    res["kb_ogg"], res["kb_mp3"] = lv["ogg"]["kb"], lv["mp3"]["kb"]
    long = dur >= 20
    chk("lra_lu", lv["ogg"]["lra"] >= 4 if long else None, lv["ogg"]["lra"])

    bars = [b for b in meta["bars"] if b < dur] + [dur]
    if long and len(bars) > 8:
        blocks = [rms_db(mono[int(bars[i] * SR): int(bars[min(i + 4, len(bars) - 1)] * SR)]) for i in range(0, len(bars) - 1, 4)]
        blocks = [b for b in blocks if b > -80]
        chk("block_range_db", max(blocks) - min(blocks) >= 3, round(float(max(blocks) - min(blocks)), 1))
        cs = [chroma(mono[int(a * SR): int(b * SR)]) for a, b in zip(bars, bars[1:])]
        cs = [c for c in cs if c is not None]
        dup = sum(1 for i, c in enumerate(cs) if any(float(c @ d) > 0.95 for j, d in enumerate(cs) if j != i))
        chk("near_duplicate_bars", dup / len(cs) < 0.5, f"{dup}/{len(cs)}")
    else:
        res["block_range_db"] = res["near_duplicate_bars"] = "n/a (short)"

    # melody: logged phrases
    phrases = meta["phrases"]
    notes = [n for p in phrases for n in p["notes"]]
    if notes:
        steps = leaps_ok = ends_ok = 0
        ivs = 0
        for p in phrases:
            ms = [m for _t, m, _l in p["notes"]]
            iv = [abs(b - a) for a, b in zip(ms, ms[1:])]
            ivs += len(iv)
            steps += sum(i <= 2 for i in iv)
            leaps_ok += any(i >= 5 for i in iv) or len(ms) < 4
            if p["end_chord"] is None or ms[-1] % 12 in p["end_chord"]:
                ends_ok += 1
        chk("melody_stepwise", steps / max(1, ivs) >= 0.7, f"{100 * steps / max(1, ivs):.0f}%")
        chk("phrases_with_a_leap", leaps_ok == len(phrases), f"{leaps_ok}/{len(phrases)}")
        chk("phrases_end_on_chord_tone", ends_ok == len(phrases), f"{ends_ok}/{len(phrases)}")
        chk("melody_lowest_midi", min(m for _t, m, _l in notes) >= 72, min(m for _t, m, _l in notes))
        if long and len(bars) > 9:
            def bar_of(t):
                return max(0, np.searchsorted(bars, t, side="right") - 1)
            seq = {}
            for t, m, _l in notes:
                seq.setdefault(bar_of(t), []).append(m)
            early = [b for b in seq if b < 8 and any(seq[a] == seq[b] for a in seq if a < b)]
            chk("exact_melody_repeat_before_bar_9", not early, "none" if not early else f"bars {early}")
    bass = [m for _t, k, m in meta["events"] if k == "bass" and m is not None]
    if bass:
        from musickit import fold  # the voice folds every bass note into 45-57
        folded = [fold(m, 45, 57) for m in bass]
        chk("bass_midi_range", 45 <= min(folded) and max(folded) <= 57, f"{min(folded)}-{max(folded)}")
    if meta.get("loop"):
        # one beat before the loop point vs one beat after it (a 100 ms window across any bar line mostly reads the
        # downbeat's attack: inside these loops ordinary bar lines "jump" a median ~6.5 dB that way)
        bar_s = float(np.median(np.diff(meta["bars"]))) if len(meta["bars"]) > 1 else 2.0
        k = int(SR * bar_s / 4)
        seam = float(abs(rms_db(mono[-k:]) - rms_db(mono[:k])))
        chk("loop_seam_db", seam < 1, round(seam, 2))
    res["failed"] = fails
    return res


def main():
    names = sys.argv[1:] or sorted(p.stem for p in BUILD.glob("*.json") if p.stem != "cues" and p.stem != "check")
    out = [check(n) for n in names]
    keys = [k for k in out[0] if k not in ("name", "failed")]
    for r in out:
        print(f"\n{r['name']} ({r['profile']}, {r['seconds']} s){'  FAILED: ' + ', '.join(r['failed']) if r['failed'] else '  all checks pass'}")
        for k in keys:
            if k in r and k not in ("profile", "seconds"):
                print(f"  {k:34s} {r[k]}{'  <-- fails' if k in r['failed'] else ''}")
    (BUILD / "check.json").write_text(json.dumps(out, indent=1, default=float))
    sys.exit(1 if any(r["failed"] for r in out) else 0)


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    main()
