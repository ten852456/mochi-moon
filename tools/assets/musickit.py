"""Building blocks for Mochi Moon's music (docs/design/MUSIC.md): phone-friendly voices, a score with stems that logs
every note for the self-check (music_check.py), humanising, and two-pass linear levelling with the OST export.

Rules from the research (music-research.md, kept in MUSIC.md):
- bass in MIDI 45-57 with strong 2nd / 3rd harmonics; kick body 120-180 Hz plus a click; everything high-passed at 60 Hz;
- melody at MIDI 72 or above; the bell's 5.4x partial is dropped above MIDI 84; bells, hats and shakers go through a
  -4 dB dip at 2.5-4 kHz (the "bright" and "perc" stems);
- melody, bass and kick in the centre (the mix sounds the same in mono);
- melody timing +-8-15 ms, drums +-3 ms, velocity +-10 %; a phrase rises towards its peak note and is quieter at the cadence;
- levels: measured (EBU R128), then one linear gain: no dynamic processing in the game files.
"""
import json
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

from synth import CACHE, SR, Track, adsr, env, hz, noise, pad as synth_pad, reverb, sine, soften

OST = CACHE / "ost"


# ------------------------------------------------------------------ voices
def pbell(m, d=1.4, decay=3.0):
    """a soft bell; above MIDI 84 its 5.4x partial is left out (it lands in the ear's most sensitive band)"""
    e, t = env(d, 0.002, decay)
    f = hz(m)
    s = sine(f, t) + 0.4 * sine(f * 2.76, t) * np.exp(-t * 6)
    if m <= 84:
        s += 0.15 * sine(f * 5.4, t) * np.exp(-t * 12)
    return e * s


def marimba(m, d=0.5):
    e, t = env(d, 0.002, 9)
    f = hz(m)
    return e * (sine(f, t) + 0.25 * sine(f * 4, t) * np.exp(-t * 30))


def pluck(m, d=0.4, bright=0.3, decay=8.0):
    e, t = env(d, 0.003, decay)
    f = hz(m)
    return e * (sine(f, t) + bright * sine(2 * f, t) * np.exp(-t * 6) + 0.1 * sine(3 * f, t) * np.exp(-t * 10))


def fold(m, lo, hi):
    while m < lo:
        m += 12
    while m > hi:
        m -= 12
    return m


def pbass(m, d=0.6, decay=4.0):
    """bass a phone can play: folded into MIDI 45-57, with strong 2nd and 3rd harmonics"""
    m = fold(m, 45, 57)
    e, t = env(d, 0.004, decay)
    f = hz(m)
    return e * (0.45 * sine(f, t) + 0.7 * sine(2 * f, t) + 0.45 * sine(3 * f, t) * np.exp(-t * 3) + 0.15 * sine(4 * f, t) * np.exp(-t * 6))


def pkick(d=0.25):
    """a kick for phone speakers: a 180 -> 120 Hz body and a short click, no sub"""
    e, t = env(d, 0.001, 16)
    f = 120 + 60 * np.exp(-t * 30)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.3 * np.sin(4 * np.pi * np.cumsum(f) / SR)
    click = noise(min(d, 0.012), 300, hp=True)
    out = e * body
    out[: len(click)] += 0.5 * click
    return out


def ptom(d=0.6, f0=220, f1=140, decay=6.0):
    """a low-mid tom / taiko (150-240 Hz body, harmonics, a skin noise): its body never goes under 150 Hz"""
    f1 = max(f1, 150)
    f0 = max(f0, f1 + 40)
    e, t = env(d, 0.001, decay)
    f = f1 + (f0 - f1) * np.exp(-t * 14)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return e * (np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph)) + 0.2 * noise(d, 35, lp=4)[: len(e)]


def snare(d=0.18):
    e, t = env(d, 0.001, 22)
    return 0.6 * noise(d, 18, lp=2) + 0.45 * e * sine(200, t)


def hat(d=0.05):
    return noise(d, 70, hp=True) * 0.5


def shaker(d=0.07):
    return noise(d, 40, hp=True, a=0.012) * 0.45


def crash(d=2.0):
    return noise(d, 2.2, hp=True, a=0.002) * 0.6


def swell(d, curve=2.5, lp=8, seed=7):
    x = np.random.default_rng(seed).standard_normal(int(SR * d))
    x = np.convolve(x, np.ones(lp) / lp, mode="same")
    return x * (np.arange(len(x)) / len(x)) ** curve / (np.max(np.abs(x)) + 1e-9)


def pad(m, d, a=0.4, r=0.6, det=0.12):
    return synth_pad(fold(m, 52, 84) if m < 52 else m, d, a, r, det)


def soft_lead(m, d):
    """flute-ish: a sine with a little vibrato"""
    e, t = adsr(d, 0.04, min(0.25, d * 0.5))
    f = hz(m) * (1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / 0.3))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return e * (np.sin(ph) + 0.18 * np.sin(2 * ph) + 0.05 * np.sin(3 * ph))


def strings(m, d):
    """string-like: slow attack, a few detuned saw-ish partials"""
    e, t = adsr(d, min(0.35, d * 0.4), min(0.5, d * 0.4))
    out = np.zeros_like(t)
    for c in (-0.08, 0.0, 0.08):
        f = hz(m) * 2 ** (c / 12) * (1 + 0.003 * np.sin(2 * np.pi * 5 * t))
        ph = 2 * np.pi * np.cumsum(f) / SR
        out += sum(np.sin(k * ph) / k for k in range(1, 6))
    return e * out / 4


def brass(m, d):
    e, t = adsr(d, 0.06, min(0.3, d * 0.4))
    f = hz(m)
    idx = 1.5 * np.minimum(1, t / 0.12)
    return e * np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t))


def fm(m, d=0.5, ratio=1.0, index=1.5, decay=6.0):
    e, t = env(d, 0.004, decay)
    f = hz(m)
    return e * np.sin(2 * np.pi * f * t + index * np.exp(-t * decay * 0.7) * sine(f * ratio, t))


def gong(m, d=4.0):
    e, t = adsr(d, 0.01, d * 0.8)
    e *= np.exp(-t * 0.9)
    f = hz(fold(m, 55, 67))
    s = sum(g * sine(f * r, t) * np.exp(-t * k) for r, g, k in ((1, 1, 0), (1.48, 0.5, 0.6), (2.03, 0.35, 0.9), (2.71, 0.25, 1.4)))
    return e * s * (1 + 0.12 * np.sin(2 * np.pi * 3.1 * t))


# ------------------------------------------------------------------ filters (FFT, whole signal)
def _fir(x, gain_of_f):
    X = np.fft.rfft(x)
    X *= gain_of_f(np.fft.rfftfreq(len(x), 1 / SR))
    return np.fft.irfft(X, len(x))


def highpass(x, fc=60.0):
    return _fir(x, lambda f: (f / fc) ** 2 / np.sqrt(1 + (f / fc) ** 4))


def dip(x, lo=2500.0, hi=4000.0, db=-4.0):
    """a smooth -4 dB dip over 2.5-4 kHz (where the ear is most sensitive)"""
    g = 10 ** (db / 20)
    c = np.sqrt(lo * hi)
    w = np.log2(hi / lo)

    def f_(f):
        oct_ = np.log2(np.maximum(f, 1) / c)
        return 1 - (1 - g) * np.exp(-0.5 * (oct_ / (w / 2)) ** 2)
    return _fir(x, f_)


# ------------------------------------------------------------------ the score
STEMS = ("bed", "melody", "perc", "bright")


class Score:
    """stems of stereo tracks; every note is logged (time, kind, midi) for music_check.py"""

    def __init__(self, dur, seed=1, loop=False):
        import synth
        synth.rng = np.random.default_rng(seed)  # the noise voices (hats, shakers, crashes) come out the same every build
        self.dur = dur
        self.loop = loop  # a seamless loop: note tails and the reverb tail wrap around to the start
        self.st = {k: Track(dur, stereo=True) for k in STEMS}
        self.rng = np.random.default_rng(seed)
        self.events = []
        self.phrases = []
        self.bars = []

    def add(self, stem, sig, t, gain=1.0, pan=0.0, kind="note", m=None, jitter=0.0, vel=0.1):
        if jitter:
            t += self.rng.uniform(-jitter, jitter)
        if vel:
            gain *= self.rng.uniform(1 - vel, 1 + vel)
        t = t % self.dur if self.loop else max(0.0, t)
        self.st[stem].add(sig, t, gain, pan=pan, wrap=self.loop)
        if t < self.dur:
            self.events.append((round(t, 4), kind, None if m is None else int(m)))

    def phrase(self, notes, t0, spb, voice, gain, chord_end=None, stem="melody", pan=0.0, jitter=0.012, cut=None, log=True,
               arc=True):
        """play realised notes [(beat, midi, len)]; the phrase rises to its peak note and eases at the cadence"""
        if not notes:
            return
        peak = max(range(len(notes)), key=lambda i: notes[i][1])
        played = []
        for i, (b, m, length) in enumerate(notes):
            t = t0 + b * spb
            if cut is not None and t >= cut - 0.05:
                continue
            if arc:
                shape = (0.85 + 0.25 * i / max(1, peak)) if i <= peak else (1.1 - 0.3 * (i - peak) / max(1, len(notes) - 1 - peak))
            else:
                shape = 1.0
            self.add(stem, voice(m, length * spb + 0.12), t, gain * shape, pan, "melody" if log else "line", m, jitter)
            played.append((round(t, 4), int(m), round(length * spb, 4)))
        if log and played:
            self.phrases.append({"notes": played, "end_chord": sorted(chord_end) if chord_end is not None else None})

    def envelope(self, stem, points):
        """a slow level curve on one stem: points = [(seconds, gain)], linear between them"""
        tr = self.st[stem]
        t = np.arange(tr.n) / SR
        g = np.interp(t, [p[0] for p in points], [p[1] for p in points])
        tr.L *= g
        tr.R *= g

    def drum(self, sig, t, gain, pan=0.0, stem="perc"):
        self.add(stem, sig, t, gain, pan, "drum", jitter=0.003)

    def bar(self, t):
        self.bars.append(round(t, 4))

    def mix(self, rev=(2.2, 0.28), fade_out=0.0):
        """-> (L, R): bright and perc stems dipped at 2.5-4 kHz, reverb, 60 Hz high-pass, gentle high cut"""
        L = np.zeros(self.st["bed"].n)
        R = np.zeros_like(L)
        for k, tr in self.st.items():
            l, r = tr.L, tr.R
            if k in ("bright", "perc"):
                l, r = dip(l), dip(r)
            L += l
            R += r
        n = len(L)
        secs, wet = rev
        L = soften(highpass(reverb(L, secs, wet, 2.2, wrap=self.loop)[:n]))
        R = soften(highpass(reverb(R, secs * 1.08, wet, 2.0, wrap=self.loop)[:n]))
        if fade_out:
            k = int(SR * fade_out)
            L[-k:] *= np.linspace(1, 0, k)
            R[-k:] *= np.linspace(1, 0, k)
        return L, R

    def meta(self, **extra):
        return {"events": sorted(self.events), "phrases": self.phrases, "bars": self.bars, "loop": self.loop, **extra}


# ------------------------------------------------------------------ levels
def channels(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0",
                          str(path)], capture_output=True, text=True).stdout.strip()
    return int(out or 2)


def measure(path):
    """(integrated LUFS, true peak dBTP, loudness range LU) by ffmpeg's EBU R128 meter. A mono file is measured as it
    plays: the same signal on both speakers (dual mono)."""
    af = "ebur128=peak=true" if channels(path) != 1 else "pan=stereo|c0=c0|c1=c0,ebur128=peak=true"
    out = subprocess.run(["ffmpeg", "-nostats", "-i", str(path), "-af", af, "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    i = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", out)[-1])
    tp = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", out)[-1])
    lra = float(re.findall(r"LRA:\s+(-?[\d.]+) LU", out)[-1])
    return i, tp, lra


def write_wav(path, L, R, gain=1.0):
    """16-bit wav; L is R (the same array) writes a mono file, so no encoder ever has to downmix"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = (L[:, None] if L is R else np.stack([L, R], axis=1)) * gain
    pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(data.shape[1])
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def limit(L, R, ceiling, look=0.005, release=0.08):
    """a look-ahead peak limiter (for the OST export only): gain = min over the look-ahead, smoothed release"""
    a = np.maximum(np.abs(L), np.abs(R))
    g = np.minimum(1.0, ceiling / np.maximum(a, 1e-9))
    k = max(1, int(SR * look))
    from numpy.lib.stride_tricks import sliding_window_view  # sliding minimum over the look-ahead window
    pad_ = np.concatenate([g, np.ones(k)])
    gmin = sliding_window_view(pad_, k + 1).min(axis=1)[: len(g)]
    out = np.empty_like(gmin)
    coef = np.exp(-1 / (SR * release))
    cur = 1.0
    for i in range(len(gmin)):  # attack at once, release slowly
        cur = gmin[i] if gmin[i] < cur else coef * cur + (1 - coef) * gmin[i]
        out[i] = cur
    return L * out, R * out


def encode_to(wav, out_base, q_ogg, mp3_kbps, ar=SR, ch=2, mp3_ar=None):
    """ogg (Vorbis, quality q_ogg) + mp3 (CBR) at a sample rate and channel count; no level change"""
    from synth import ffmpeg
    out_base = Path(out_base)
    out_base.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg("-i", wav, "-ar", ar, "-ac", ch, "-c:a", "libvorbis", "-q:a", q_ogg, out_base.with_suffix(".ogg"))
    ffmpeg("-i", wav, "-ar", mp3_ar or ar, "-ac", ch, "-c:a", "libmp3lame", "-b:a", f"{mp3_kbps}k", out_base.with_suffix(".mp3"))


def level(name, L, R, out_base, target=-20.0, tp_max=-1.5, q_ogg=1, mp3_kbps=64, meta=None, ost=True, ar=SR, ch=2, mp3_ar=None):
    """Two-pass linear levelling: measure, one gain to the target loudness (or less, to keep the true peak under tp_max),
    encode ogg + mp3, measure the encoded files and lower the gain if an encoder overshoots. Writes the meta for
    music_check.py next to the cache wav, and an OST copy at -14 LUFS / -1 dBTP (limited) in tools/assets/.cache/ost/."""
    out_base = Path(out_base)
    if ch == 1:  # mono files: fold to mono here, so the level is measured on what will be heard
        L = R = (L + R) / 2
    peak = max(np.max(np.abs(L)), np.max(np.abs(R))) + 1e-9
    L, R = (L / peak * 0.5,) * 2 if L is R else (L / peak * 0.5, R / peak * 0.5)
    wav = CACHE / "music" / "build" / f"{name}.wav"
    write_wav(wav, L, R)
    i, tp, _ = measure(wav)
    g_db = min(target - i, tp_max - 0.3 - tp)
    rows = []
    for _ in range(4):
        write_wav(wav, L, R, 10 ** (g_db / 20))
        encode_to(wav, out_base, q_ogg, mp3_kbps, ar, ch, mp3_ar)
        res = {ext: measure(out_base.with_suffix("." + ext)) for ext in ("ogg", "mp3")}
        worst = max(r[1] for r in res.values())
        if worst <= tp_max:
            break
        g_db -= worst - tp_max + 0.1
    rows = {ext: {"lufs": r[0], "tp": r[1], "lra": r[2], "kb": out_base.with_suffix("." + ext).stat().st_size // 1024}
            for ext, r in res.items()}
    if meta is not None:
        meta = {**meta, "name": name, "seconds": len(L) / SR, "levels": rows, "gain_db": g_db}
        (CACHE / "music" / "build" / f"{name}.json").write_text(json.dumps(meta))
    if ost:
        g = 10 ** ((g_db + (-14.0 - rows["ogg"]["lufs"])) / 20)
        sL, sR = L, R
        if meta is not None and meta.get("loop"):  # a loop: two passes and an 8 s fade, to listen to on its own
            sL, sR = np.tile(L, 2), np.tile(R, 2)
            k = int(SR * 8)
            sL[-k:] *= np.linspace(1, 0, k)
            sR[-k:] *= np.linspace(1, 0, k)
        oL, oR = limit(sL * g, sR * g, 10 ** (-1.6 / 20))
        OST.mkdir(parents=True, exist_ok=True)
        ow = OST / f"{name}.wav"
        write_wav(ow, oL, oR)
        oi, otp, _ = measure(ow)
        if oi < -14.5:  # the limiter took some loudness: one more pass
            g2 = 10 ** ((-14.0 - oi) / 20)
            oL, oR = limit(oL * g2, oR * g2, 10 ** (-1.6 / 20))
            write_wav(ow, oL, oR)
    o = rows["ogg"]
    print(f"{name:10s} {len(L) / SR:5.1f}s  ogg {o['lufs']:.1f} LUFS {o['tp']:.1f} dBTP {o['kb']} KB | "
          f"mp3 {rows['mp3']['lufs']:.1f} LUFS {rows['mp3']['tp']:.1f} dBTP {rows['mp3']['kb']} KB")
    return rows
