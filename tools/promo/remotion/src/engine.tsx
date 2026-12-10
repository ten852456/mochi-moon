// Mochi Moon promo engine: real game captures only. Shot recipes adapted from video-shotcraft cards
// (crash-zoom-punch, impact-feedback anime-impact, shot-transitions whip-pan / flash-cut, blur-slide,
// slam-entrance score-slam, trailer-grammar trailer-bumper black beat). Parameters follow the demo sources.
import React from 'react';
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { EASE, bezier, mix, ramp } from './Polish';

export const FPS = 30;
export const COLORS = { ink: '#2a1748', night: '#1b1035', gold: '#ffd166', cream: '#fff6e6', pink: '#ff8fb8' };

export const fontFace = `
@font-face{font-family:Mitr;font-weight:500;src:url(${staticFile('fonts/Mitr-Medium.ttf')})}
@font-face{font-family:Mitr;font-weight:600;src:url(${staticFile('fonts/Mitr-SemiBold.ttf')})}
@font-face{font-family:Mitr;font-weight:700;src:url(${staticFile('fonts/Mitr-Bold.ttf')})}`;

export type Src = { file: string; w: number; h: number };
export const WIDE = (file: string): Src => ({ file, w: 2560, h: 1440 });
export const TALL = (file: string): Src => ({ file, w: 1080, h: 1920 });

/** camera key: source point (x, y) at the frame centre, zoom = output px per source px */
export type Cam = { f: number; x: number; y: number; z: number };
export type Caption = { words: string[]; gold?: number[]; at?: number; pos?: 'top' | 'bottom' | 'mid'; size?: number; sub?: string; fast?: boolean;
  /** a solid backing plate behind the text (never fights the game's own headings) */
  plate?: boolean;
  /** readable on frame 0: no fade, only a small bounce */
  instant?: boolean;
  /** place the caption at this share of the height instead of pos */
  y?: number };
/** a sticker of the game's own art: centre (x, y) as shares of the frame, width as a share of the width */
export type Sticker = { img: string; x: number; y: number; w: number; at?: number; rot?: number; flip?: boolean };
/** a half of a split screen: its own capture, start and camera */
export type Half = { src: Src; t0?: number; rate?: number; clip?: Shot['clip']; cam?: Cam[]; label: string; color: string };
export type Shot = {
  id: string;
  dur: number;
  src?: Src;
  /** seconds into the source */
  t0?: number;
  rate?: number;
  /** the part of the source that is game (source px): the rest (site header, fight buttons, side bar) is cut away */
  clip?: { x: number; y: number; w: number; h: number };
  cam?: Cam[];
  /** crash-zoom-punch (impact variant): at frame `at` the camera crash-pushes 6f to `to`, lands with a shake */
  punch?: { at: number; to: Omit<Cam, 'f'> };
  /** impact-feedback anime-impact: 3 frames of negative + speed lines + RGB split at this frame (once per film) */
  impact?: number;
  /** freeze the source at this shot frame (speed-ramp-freeze, hold) */
  freezeAt?: number;
  caption?: Caption;
  enter?: 'cut' | 'whip' | 'flash' | 'dip';
  card?: 'end' | 'black' | 'end2';
  /** cute stickers of the game's own art that pop in (with a small sparkle burst) and bob */
  stickers?: Sticker[];
  /** the core loop bar (pick → shop → auto-battle) with this step lit */
  loop?: number;
  /** the loop bar's three labels (default: Thai) */
  loopLabels?: string[];
  /** split screen: two captures stacked (top / bottom), each with its own label (depth: one hero, two builds) */
  split?: [Half, Half];
  sfx?: { f: number; file: string; v?: number }[];
};

const inCubic = bezier(0.55, 0.055, 0.675, 0.19);

const camAt = (s: Shot, f: number): Omit<Cam, 'f'> => {
  const keys = s.cam ?? [{ f: 0, x: (s.src?.w ?? 0) / 2, y: (s.src?.h ?? 0) / 2, z: 1 }];
  let c = keys[0];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (f >= b.f) c = b;
    else if (f > a.f) {
      const p = EASE.smooth((f - a.f) / (b.f - a.f));
      c = { f, x: mix(a.x, b.x, p), y: mix(a.y, b.y, p), z: Math.exp(mix(Math.log(a.z), Math.log(b.z), p)) };
      break;
    }
  }
  if (s.punch && f >= s.punch.at) {
    // 6f strong ease-in in log-zoom space, target point converges to the frame centre; no bounce (impact variant)
    const p = inCubic(Math.min(1, (f - s.punch.at) / 6));
    const t = s.punch.to;
    return { x: mix(c.x, t.x, p), y: mix(c.y, t.y, p), z: Math.exp(mix(Math.log(c.z), Math.log(t.z), p)) };
  }
  return c;
};

/** shake after the punch lands: 14px·e^(−t/1.8), cos phase so the first frame drops (crash-impact demo) */
const shakeAt = (s: Shot, f: number) => {
  const hit = s.punch ? s.punch.at + 6 : s.impact !== undefined ? s.impact + 3 : -1;
  const t = f - hit;
  if (hit < 0 || t < 0) return { x: 0, y: 0, r: 0 };
  const env = 14 * Math.exp(-t / 1.8);
  if (env < 0.15) return { x: 0, y: 0, r: 0 };
  return { x: env * 0.55 * Math.sin(t * 2.4 + 0.6), y: env * Math.cos(t * 2.9), r: env * 0.025 * Math.sin(t * 3.7 + 1.9) };
};

const rnd = (i: number) => {
  const x = Math.sin(i * 127.3) * 43758.5453;
  return x - Math.floor(x);
};

const SpeedLines: React.FC<{ phase: number; w: number; h: number }> = ({ phase, w, h }) => {
  const cx = w / 2, cy = h / 2, R = Math.hypot(w, h);
  const wedge = (i: number, n: number, k: number, r0: number, rv: number, wMin: number, wVar: number) => {
    const ang = ((i + 0.5) / n) * Math.PI * 2 + (rnd(k) - 0.5) * 0.24;
    const r = r0 + rnd(k + 1) * rv;
    const hw = (wMin + rnd(k + 2) * wVar) / R;
    return `${cx + Math.cos(ang) * r},${cy + Math.sin(ang) * r * 1.2} ${cx + Math.cos(ang - hw) * R},${cy + Math.sin(ang - hw) * R} ${cx + Math.cos(ang + hw) * R},${cy + Math.sin(ang + hw) * R}`;
  };
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0 }}>
      <title>speed lines</title>
      <defs>
        <radialGradient id="sl" cx={cx} cy={cy} r={w * 0.75} gradientUnits="userSpaceOnUse">
          <stop offset="0.38" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="1" />
        </radialGradient>
        <mask id="slm"><rect width={w} height={h} fill="url(#sl)" /></mask>
      </defs>
      <g mask="url(#slm)">
        {Array.from({ length: 34 }, (_, i) => ({ i, pts: wedge(i, 34, i * 13 + phase * 101, w * 0.3, w * 0.2, 9, 22) })).map(({ i, pts }) => (
          <polygon key={`a${pts}`} points={pts} fill={i % 5 === 0 ? '#0d0e12' : '#f4f2ee'} />
        ))}
        {Array.from({ length: 22 }, (_, i) => wedge(i + 0.37, 22, i * 29 + phase * 57 + 7, w * 0.38, w * 0.24, 2, 4)).map((pts) => (
          <polygon key={`b${pts}`} points={pts} fill="#f4f2ee" opacity={0.85} />
        ))}
      </g>
    </svg>
  );
};

/** the source drawn with the camera: (x, y) of the source at the frame centre, zoom z */
const Framed: React.FC<{ s: Shot; f: number; W: number; H: number }> = ({ s, f, W, H }) => {
  const src = s.src!;
  const c0 = camAt(s, f);
  // shots are framed for 9:16; on a shorter canvas an upright source keeps its top edge (titles stay in frame)
  const c = src.h > src.w && H < 1920 ? { ...c0, y: c0.y - (1920 - H) / 2 / c0.z } : c0;
  const left = W / 2 - c.x * c.z;
  const top = H / 2 - c.y * c.z;
  const startFrom = Math.round((s.t0 ?? 0) * FPS);
  const k = s.clip ?? { x: 0, y: 0, w: src.w, h: src.h };
  const video = (
    <div style={{ position: 'absolute', left: left + k.x * c.z, top: top + k.y * c.z, width: k.w * c.z, height: k.h * c.z, overflow: 'hidden' }}>
      <OffthreadVideo
        src={staticFile(src.file)}
        startFrom={startFrom}
        playbackRate={s.rate ?? 1}
        muted
        style={{ width: src.w * c.z, height: src.h * c.z, position: 'absolute', left: -k.x * c.z, top: -k.y * c.z }}
      />
    </div>
  );
  // the background: the same frame covering the canvas, blurred and dimmed, so a wide band never sits on black
  const bz = Math.max(W / src.w, H / src.h) * 1.05;
  const needBg = left + k.x * c.z > 1 || top + k.y * c.z > 1 || left + (k.x + k.w) * c.z < W - 1 || top + (k.y + k.h) * c.z < H - 1;
  return (
    <>
      {needBg && (
        <OffthreadVideo
          src={staticFile(src.file)}
          startFrom={startFrom}
          playbackRate={s.rate ?? 1}
          muted
          style={{ width: src.w * bz, height: src.h * bz, position: 'absolute', left: W / 2 - (src.w * bz) / 2, top: H / 2 - (src.h * bz) / 2, filter: 'blur(28px) brightness(0.55) saturate(1.2)' }}
        />
      )}
      {needBg ? (
        <div
          style={{
            position: 'absolute', inset: 0,
            WebkitMaskImage: `linear-gradient(180deg, transparent ${(((top + k.y * c.z) / H) * 100).toFixed(1)}%, #000 ${(((top + k.y * c.z + 28) / H) * 100).toFixed(1)}%, #000 ${(((top + (k.y + k.h) * c.z - 28) / H) * 100).toFixed(1)}%, transparent ${(((top + (k.y + k.h) * c.z) / H) * 100).toFixed(1)}%)`,
          }}
        >
          {video}
        </div>
      ) : (
        video
      )}
    </>
  );
};

export const CaptionView: React.FC<{ c: Caption; f: number; W: number; H: number }> = ({ c, f, W, H }) => {
  const at = c.at ?? 2;
  const size = c.size ?? Math.round(H * 0.058);
  const top = c.y ?? { top: H > 1600 ? 0.13 : 0.07, mid: 0.42, bottom: H > 1600 ? 0.66 : 0.72 }[c.pos ?? 'top'];
  const bounce = c.instant ? 1 + 0.08 * Math.exp(-f / 3) * Math.cos(f * 0.9) : 1;
  // blur-slide: one progress p drives y, blur and opacity together; 4f between words, 14f per word (short film)
  return (
    <div style={{ position: 'absolute', left: W * 0.06, right: W * 0.06, top: H * top, textAlign: 'center', fontFamily: 'Mitr', fontWeight: 700, fontSize: size, lineHeight: 1.22, color: COLORS.cream }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: size * 0.28, ...(c.plate ? { opacity: c.instant ? 1 : c.fast ? ramp(f, at, 4, EASE.out) : ramp(f, at, 8, EASE.out), width: 'fit-content', margin: '0 auto', background: 'rgba(27,16,53,.86)', borderRadius: size * 0.42, padding: `${size * 0.1}px ${size * 0.45}px ${size * 0.16}px`, boxShadow: `0 0 0 ${size * 0.06}px rgba(255,209,102,.55), 0 ${size * 0.15}px ${size * 0.4}px rgba(0,0,0,.35)`, transform: `scale(${bounce.toFixed(4)})` } : {}) }}>
        {c.words.map((w, i) => {
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lists, never reordered
          if (w === '/') return <div key={i} style={{ flexBasis: '100%', height: 0 }} />;
          const p = c.instant ? 1 : c.fast ? ramp(f, at + i, 5, EASE.snappy) : ramp(f, at + i * 4, 14, EASE.out);
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed lists, never reordered
              key={i}
              style={{
                display: 'inline-block', opacity: p, transform: `translateY(${((1 - p) * size * 0.38).toFixed(1)}px)`,
                filter: p >= 0.999 || c.fast ? undefined : `blur(${((1 - p) * 18).toFixed(1)}px)`,
                color: c.gold?.includes(i) ? COLORS.gold : COLORS.cream,
                WebkitTextStroke: `${(size * 0.13).toFixed(1)}px ${COLORS.ink}`, paintOrder: 'stroke fill',
                textShadow: `0 ${size * 0.07}px 0 ${COLORS.ink}, 0 ${size * 0.12}px ${size * 0.3}px rgba(20,8,40,.55)`,
              }}
            >
              {w}
            </span>
          );
        })}
      </div>
      {c.sub && (
        <div style={{ marginTop: size * 0.3, fontWeight: 500, fontSize: size * 0.48, opacity: c.instant ? 1 : ramp(f, at + c.words.length * 4 + 4, 12, EASE.out), color: COLORS.gold, WebkitTextStroke: `${size * 0.06}px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>
          {c.sub}
        </div>
      )}
    </div>
  );
};

/** end card: the game's title art, the logo slams in (score-slam: 2.6x → 1, 6f ease-in, ring + shake), CTA rises */
const EndCard: React.FC<{ f: number; W: number; H: number; cta: string; note: string; line: string }> = ({ f, W, H, cta, note, line }) => {
  const slam = ramp(f, 6, 6, bezier(0.55, 0.055, 0.675, 0.19));
  const settle = f >= 12 ? 1 + 0.06 * Math.exp(-(f - 12) / 3) * Math.cos((f - 12) * 0.9) : mix(2.6, 1, slam);
  const blur = f < 12 ? (1 - slam) * 10 : 0;
  const t = f - 12;
  const env = t >= 0 ? 18 * Math.exp(-t / 2) : 0;
  const sy = env > 0.2 ? env * Math.cos(t * 2.9) : 0;
  const ring = ramp(f, 12, 16, EASE.out);
  const tall = H > 1600;
  const logoW = W * 0.86;
  const logoTop = H * (tall ? 0.24 : 0.14);
  return (
    <AbsoluteFill style={{ background: COLORS.night, transform: `translateY(${sy.toFixed(1)}px)` }}>
      <Img src={staticFile('bg-title.webp')} style={{ position: 'absolute', height: H, left: '50%', transform: `translateX(-50%) scale(${(1.08 + 0.03 * ramp(f, 0, 90, EASE.smooth)).toFixed(4)})`, filter: 'brightness(0.62)' }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(27,16,53,.25), rgba(27,16,53,.82) 70%)' }} />
      {f >= 12 && f < 30 && (
        <div style={{ position: 'absolute', left: W / 2 - (logoW / 2) * (1 + ring), top: logoTop + logoW * 0.25 - logoW * 0.5 * ring, width: logoW * (1 + ring), height: logoW * (1 + ring) * 0.5, borderRadius: '50%', border: `${6 * (1 - ring) + 1}px solid rgba(255,209,102,${(1 - ring).toFixed(2)})`, boxShadow: `0 0 40px rgba(255,209,102,${(0.6 * (1 - ring)).toFixed(2)})` }} />
      )}
      <Img src={staticFile('logo.webp')} style={{ position: 'absolute', width: logoW, left: (W - logoW) / 2, top: logoTop, transform: `scale(${settle.toFixed(4)})`, filter: blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : undefined, opacity: f < 6 ? 0 : 1 }} />
      {f >= 12 && f < 14 && <AbsoluteFill style={{ background: '#fff', opacity: f === 12 ? 0.7 : 0.25 }} />}
      <div style={{ position: 'absolute', left: 0, right: 0, top: H * (tall ? 0.53 : 0.57), textAlign: 'center', fontFamily: 'Mitr' }}>
        <CaptionView c={{ words: line.split(' '), at: 20, pos: 'top', size: Math.round(H * (tall ? 0.045 : 0.05)) }} f={f} W={W} H={0} />
        <div style={{ marginTop: H * (tall ? 0.09 : 0.1), display: 'inline-block', opacity: ramp(f, 30, 10, EASE.out), transform: `translateY(${((1 - ramp(f, 30, 14, EASE.overshoot)) * 40).toFixed(1)}px) scale(${(1 + 0.03 * Math.sin(Math.max(0, f - 50) * 0.25) * ramp(f, 50, 10, EASE.out)).toFixed(4)})`, background: COLORS.gold, color: COLORS.ink, borderRadius: 999, padding: `${H * 0.012}px ${W * 0.08}px`, fontSize: H * (tall ? 0.04 : 0.045), fontWeight: 700, boxShadow: `0 ${H * 0.006}px 0 #b07a1a, 0 ${H * 0.02}px ${H * 0.04}px rgba(0,0,0,.35)` }}>
          {cta}
        </div>
        <div style={{ marginTop: H * 0.022, fontSize: H * (tall ? 0.024 : 0.028), fontWeight: 500, color: COLORS.cream, opacity: ramp(f, 38, 12, EASE.out), WebkitTextStroke: `${H * 0.003}px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>{note}</div>
      </div>
    </AbsoluteFill>
  );
};

export const LOOP = ['เลือกฮีโร่', 'ซื้อสกิล', 'สู้อัตโนมัติ'];
const LOOP_ICON = ['stickers/hero-witch.png', 'stickers/chest.png', 'stickers/hero-assassin.png'];
/** a 4-point sparkle */
const Spark: React.FC<{ x: number; y: number; r: number; o: number }> = ({ x, y, r, o }) => (
  <svg width={r * 2} height={r * 2} viewBox="-10 -10 20 20" style={{ position: 'absolute', left: x - r, top: y - r, opacity: o, overflow: 'visible' }}>
    <title>sparkle</title>
    <path d="M0 -10 Q1.5 -1.5 10 0 Q1.5 1.5 0 10 Q-1.5 1.5 -10 0 Q-1.5 -1.5 0 -10Z" fill={COLORS.gold} stroke="#fff" strokeWidth="1" />
  </svg>
);

/** stickers pop in (overshoot 8f), wobble once, then bob; a small sparkle burst on the pop (one per sticker) */
const Stickers: React.FC<{ list: Sticker[]; f: number; W: number; H: number }> = ({ list, f, W, H }) => (
  <>
    {list.map((k) => {
      const at = k.at ?? 0;
      const p = ramp(f, at, 9, EASE.overshoot);
      if (f < at) return null;
      const t = f - at;
      const bob = Math.sin(t * 0.22) * H * 0.004;
      const rot = (k.rot ?? 0) + 8 * Math.exp(-t / 4) * Math.sin(t * 0.9);
      const cx = k.x * W, cy = k.y * H, w = k.w * W;
      return (
        <React.Fragment key={`${k.img}-${k.x}-${k.y}`}>
          <Img src={staticFile(k.img)} style={{ position: 'absolute', width: w, left: cx - w / 2, top: cy - w / 2 + bob, transform: `scale(${(k.flip ? -1 : 1) * p}, ${p}) rotate(${rot.toFixed(2)}deg)`, filter: `drop-shadow(0 ${H * 0.006}px 0 ${COLORS.ink}) drop-shadow(0 0 ${H * 0.004}px #fff)` }} />
          {t < 14 &&
            [0, 1, 2, 3, 4, 5].map((j) => {
              const a = (j / 6) * Math.PI * 2 + 0.4;
              const d = w * (0.45 + 0.45 * EASE.out(t / 14));
              return <Spark key={j} x={cx + Math.cos(a) * d} y={cy + Math.sin(a) * d * 0.8} r={W * 0.018 * (1 - t / 16)} o={1 - t / 14} />;
            })}
        </React.Fragment>
      );
    })}
  </>
);

/** the core loop, readable with the sound off: three steps, the current one lit and popped */
const LoopBar: React.FC<{ step: number; f: number; W: number; H: number; labels?: string[] }> = ({ step, f, W, H, labels = LOOP }) => {
  const size = Math.round(H * (H > 1600 ? 0.021 : 0.026));
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: H * (H > 1600 ? 0.71 : 0.88), display: 'flex', justifyContent: 'center', alignItems: 'center', gap: W * 0.006, fontFamily: 'Mitr', fontWeight: 700, fontSize: size }}>
      {labels.map((t, i) => {
        const on = i === step;
        const pop = on ? 1 + 0.12 * (1 - ramp(f, 0, 10, EASE.out)) : 1;
        return (
          <div key={t} style={{ display: 'flex', alignItems: 'center', gap: W * 0.006 }}>
            <div style={{ whiteSpace: 'nowrap', transform: `scale(${pop.toFixed(3)})`, padding: `${size * 0.25}px ${size * 0.45}px`, borderRadius: 999, background: on ? COLORS.gold : 'rgba(27,16,53,.78)', color: on ? COLORS.ink : 'rgba(255,246,230,.7)', boxShadow: on ? `0 ${size * 0.12}px 0 #b07a1a` : 'none', border: on ? 'none' : '2px solid rgba(255,246,230,.25)' }}>
              <Img src={staticFile(LOOP_ICON[i])} style={{ height: size * 1.25, verticalAlign: 'middle', marginRight: size * 0.2, marginTop: -size * 0.2 }} />
              {i + 1} {t}
            </div>
            {i < labels.length - 1 && <div style={{ color: COLORS.cream, opacity: 0.8, WebkitTextStroke: `3px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>›</div>}
          </div>
        );
      })}
    </div>
  );
};

/** split screen: each half is a framed capture in its own box, with its label chip */
const Split: React.FC<{ s: Shot; f: number; W: number; H: number }> = ({ s, f, W, H }) => {
  const h = H / 2;
  return (
    <>
      {s.split!.map((half, k) => {
        const sub: Shot = { id: `${s.id}-${k}`, dur: s.dur, src: half.src, t0: half.t0, rate: half.rate, clip: half.clip, cam: half.cam };
        const lp = ramp(f, 4 + k * 4, 8, EASE.overshoot);
        return (
          <div key={half.label} style={{ position: 'absolute', left: 0, top: k * h, width: W, height: h, overflow: 'hidden', borderTop: k ? `6px solid ${COLORS.night}` : undefined }}>
            <Framed s={sub} f={f} W={W} H={h} />
            <div style={{ position: 'absolute', left: W * 0.05, [k ? 'bottom' : 'top']: h * 0.06, transform: `scale(${lp.toFixed(3)})`, transformOrigin: 'left center', padding: `${H * 0.006}px ${W * 0.035}px`, borderRadius: 999, background: half.color, color: '#fff', fontFamily: 'Mitr', fontWeight: 700, fontSize: Math.round(H * 0.034), WebkitTextStroke: `${H * 0.003}px ${COLORS.ink}`, paintOrder: 'stroke fill', boxShadow: '0 6px 18px rgba(0,0,0,.35)' }}>
              {half.label}
            </div>
          </div>
        );
      })}
    </>
  );
};

/**
 * end card v4 (about 2 s): logo slam at 3f, the heroes and bosses group photo pops up under it, the line, the button,
 * and the real address under the button; everything stays above the Reels caption zone (y < 0.82 H on 9:16)
 */
const EndCard2: React.FC<{ f: number; W: number; H: number; cta: string; note: string; line: string; url?: string }> = ({ f, W, H, cta, note, line, url }) => {
  const tall = H > 1600;
  const slam = ramp(f, 1, 5, bezier(0.55, 0.055, 0.675, 0.19));
  const settle = f >= 6 ? 1 + 0.06 * Math.exp(-(f - 6) / 3) * Math.cos((f - 6) * 0.9) : mix(2.4, 1, slam);
  const t = f - 6;
  const sy = t >= 0 && t < 14 ? 16 * Math.exp(-t / 2) * Math.cos(t * 2.9) : 0;
  const logoW = W * (tall ? 0.74 : 0.6);
  const logoTop = H * (tall ? 0.11 : 0.05);
  const grp = ramp(f, 8, 10, EASE.overshoot);
  const grpW = W * (tall ? 0.62 : 0.42);
  const grpTop = H * (tall ? 0.29 : 0.3);
  const u = H * (tall ? 0.034 : 0.04);
  const btnTop = H * (tall ? 0.6 : 0.68);
  return (
    <AbsoluteFill style={{ background: COLORS.night, transform: `translateY(${sy.toFixed(1)}px)` }}>
      <Img src={staticFile('bg-title.webp')} style={{ position: 'absolute', height: H, left: '50%', transform: 'translateX(-50%) scale(1.1)', filter: 'brightness(0.6)' }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(27,16,53,.2), rgba(27,16,53,.85) 75%)' }} />
      {f >= 6 && f < 8 && <AbsoluteFill style={{ background: '#fff', opacity: f === 6 ? 0.6 : 0.2 }} />}
      <Img src={staticFile('logo.webp')} style={{ position: 'absolute', width: logoW, left: (W - logoW) / 2, top: logoTop, transform: `scale(${settle.toFixed(4)})`, opacity: f < 1 ? 0 : 1 }} />
      <Img src={staticFile('stickers/group.png')} style={{ position: 'absolute', width: grpW, left: (W - grpW) / 2, top: grpTop + (1 - grp) * H * 0.05, transform: `scale(${grp.toFixed(3)})`, transformOrigin: '50% 100%', filter: `drop-shadow(0 ${H * 0.006}px 0 ${COLORS.ink})` }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: btnTop - u * 2.1, textAlign: 'center', fontFamily: 'Mitr', fontWeight: 700, fontSize: u * 1.15, color: COLORS.cream, WebkitTextStroke: `${u * 0.12}px ${COLORS.ink}`, paintOrder: 'stroke fill', opacity: ramp(f, 12, 6, EASE.out) }}>{line}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: btnTop, textAlign: 'center', fontFamily: 'Mitr' }}>
        <div style={{ display: 'inline-block', transform: `scale(${ramp(f, 14, 8, EASE.overshoot).toFixed(3)})`, background: COLORS.gold, color: COLORS.ink, borderRadius: 999, padding: `${u * 0.3}px ${W * 0.08}px`, fontSize: u * 1.2, fontWeight: 700, boxShadow: `0 ${u * 0.15}px 0 #b07a1a, 0 ${u * 0.5}px ${u}px rgba(0,0,0,.35)` }}>{cta}</div>
        {url && (
          <div style={{ marginTop: u * 0.7, opacity: ramp(f, 18, 6, EASE.out) }}>
            <div style={{ display: 'inline-block', background: 'rgba(27,16,53,.88)', border: '2px solid rgba(255,209,102,.7)', borderRadius: u * 0.5, padding: `${u * 0.25}px ${u * 0.6}px`, fontSize: u * 0.78, fontWeight: 600, color: COLORS.cream, letterSpacing: 0.3 }}>{url}</div>
            <div style={{ marginTop: u * 0.35, fontSize: u * 0.66, fontWeight: 500, color: COLORS.cream, WebkitTextStroke: `${u * 0.08}px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>{note || 'ไม่ต้องโหลด · มือถือและคอม · ลิงก์ในโพสต์'}</div>
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

const ShotView: React.FC<{ s: Shot; end: { cta: string; note: string; line: string; url?: string } }> = ({ s, end }) => {
  const f = useCurrentFrame();
  const { width: W, height: H } = useVideoConfig();
  if (s.card === 'black') return <AbsoluteFill style={{ background: '#000' }} />;
  if (s.card === 'end') return <EndCard f={f} W={W} H={H} {...end} />;
  if (s.card === 'end2') return <EndCard2 f={f} W={W} H={H} {...end} />;
  const sh = shakeAt(s, f);
  const impact = s.impact !== undefined && f >= s.impact && f < s.impact + 3;
  // whip-pan in: the shot arrives from the right over 8f with a directional smear (sharp after)
  const whip = s.enter === 'whip' ? 1 - ramp(f, 0, 8, EASE.snappy) : 0;
  const tf = s.freezeAt !== undefined && f >= s.freezeAt ? s.freezeAt : f;
  return (
    <AbsoluteFill style={{ background: COLORS.night, overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          transform: `translate(${(sh.x + whip * W * 0.9).toFixed(2)}px, ${sh.y.toFixed(2)}px) rotate(${sh.r.toFixed(3)}deg)`,
          filter: impact ? 'invert(1) grayscale(1) contrast(1.45)' : whip > 0.02 ? `blur(${(whip * 24).toFixed(1)}px)` : undefined,
        }}
      >
        {s.split ? (
          <Split s={s} f={f} W={W} H={H} />
        ) : s.freezeAt !== undefined && f >= s.freezeAt ? (
          <Freeze frame={tf}>
            <Framed s={s} f={tf} W={W} H={H} />
          </Freeze>
        ) : (
          <Framed s={s} f={f} W={W} H={H} />
        )}
      </AbsoluteFill>
      {impact && (
        <>
          <SpeedLines phase={f - s.impact!} w={W} h={H} />
          <AbsoluteFill style={{ background: 'rgba(255,40,80,.18)', mixBlendMode: 'screen', transform: `translateX(${(f - s.impact!) % 2 ? 8 : -8}px)` }} />
        </>
      )}
      {s.enter === 'flash' && f < 4 && <AbsoluteFill style={{ background: '#fff', opacity: [0.9, 0.6, 0.3, 0.1][f] }} />}
      {s.enter === 'dip' && f < 10 && <AbsoluteFill style={{ background: COLORS.night, opacity: 1 - ramp(f, 0, 10, EASE.out) }} />}
      {s.caption && (
        // a soft scrim behind the caption's band: busy game screens stay readable
        <AbsoluteFill style={{ opacity: ramp(f, (s.caption.at ?? 2) - 2, 10, EASE.out), background: s.caption.pos === 'bottom' ? 'linear-gradient(0deg, rgba(27,16,53,.55) 0%, rgba(27,16,53,0) 42%)' : s.caption.pos === 'mid' ? 'none' : 'linear-gradient(180deg, rgba(27,16,53,.55) 0%, rgba(27,16,53,0) 34%)' }} />
      )}
      {s.loop !== undefined && <LoopBar step={s.loop} f={f} W={W} H={H} labels={s.loopLabels} />}
      {s.stickers && <Stickers list={s.stickers} f={f} W={W} H={H} />}
      {s.caption && <CaptionView c={s.caption} f={f} W={W} H={H} />}
    </AbsoluteFill>
  );
};

export const Film: React.FC<{ shots: Shot[]; music: string; musicFrom: number; musicVol?: number; end: { cta: string; note: string; line: string; url?: string }; bgm?: boolean }> = ({ shots, music, musicFrom, musicVol = 0.85, end, bgm = true }) => {
  const { durationInFrames } = useVideoConfig();
  let from = 0;
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <style>{fontFace}</style>
      {shots.map((s) => {
        const el = (
          <Sequence key={s.id} from={from} durationInFrames={s.dur} name={s.id}>
            <ShotView s={s} end={end} />
            {(s.sfx ?? []).map((x) => (
              <Sequence key={`${x.f}-${x.file}`} from={x.f} layout="none">
                <Audio src={staticFile(x.file)} volume={x.v ?? 0.8} />
              </Sequence>
            ))}
          </Sequence>
        );
        from += s.dur;
        return el;
      })}
      {bgm && <Audio src={staticFile(music)} startFrom={Math.round(musicFrom * FPS)} volume={(f) => musicVol * Math.min(1, (durationInFrames - f) / 24)} />}
    </AbsoluteFill>
  );
};

export const totalOf = (shots: Shot[]) => shots.reduce((a, s) => a + s.dur, 0);
