// Mochi Moon promo engine: real game captures only. Shot recipes adapted from video-shotcraft cards
// (crash-zoom-punch, impact-feedback anime-impact, shot-transitions whip-pan / flash-cut, blur-slide,
// slam-entrance score-slam, trailer-grammar trailer-bumper black beat). Parameters follow the demo sources.
import type React from 'react';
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
export type Caption = { words: string[]; gold?: number[]; at?: number; pos?: 'top' | 'bottom' | 'mid'; size?: number; sub?: string; fast?: boolean };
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
  card?: 'end' | 'black';
  /** the core loop bar (pick → shop → auto-battle) with this step lit */
  loop?: number;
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
  const top = { top: H > 1600 ? 0.13 : 0.06, mid: 0.42, bottom: H > 1600 ? 0.66 : 0.72 }[c.pos ?? 'top'];
  // blur-slide: one progress p drives y, blur and opacity together; 4f between words, 14f per word (short film)
  return (
    <div style={{ position: 'absolute', left: W * 0.06, right: W * 0.06, top: H * top, textAlign: 'center', fontFamily: 'Mitr', fontWeight: 700, fontSize: size, lineHeight: 1.22, color: COLORS.cream }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: size * 0.28 }}>
        {c.words.map((w, i) => {
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lists, never reordered
          if (w === '/') return <div key={i} style={{ flexBasis: '100%', height: 0 }} />;
          const p = c.fast ? ramp(f, at + i, 5, EASE.snappy) : ramp(f, at + i * 4, 14, EASE.out);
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
        <div style={{ marginTop: size * 0.3, fontWeight: 500, fontSize: size * 0.48, opacity: ramp(f, at + c.words.length * 4 + 4, 12, EASE.out), WebkitTextStroke: `${size * 0.06}px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>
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
/** the core loop, readable with the sound off: three steps, the current one lit and popped */
const LoopBar: React.FC<{ step: number; f: number; W: number; H: number }> = ({ step, f, W, H }) => {
  const size = Math.round(H * (H > 1600 ? 0.026 : 0.03));
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: H * (H > 1600 ? 0.8 : 0.84), display: 'flex', justifyContent: 'center', alignItems: 'center', gap: W * 0.012, fontFamily: 'Mitr', fontWeight: 700, fontSize: size }}>
      {LOOP.map((t, i) => {
        const on = i === step;
        const pop = on ? 1 + 0.12 * (1 - ramp(f, 0, 10, EASE.out)) : 1;
        return (
          <div key={t} style={{ display: 'flex', alignItems: 'center', gap: W * 0.012 }}>
            <div style={{ whiteSpace: 'nowrap', transform: `scale(${pop.toFixed(3)})`, padding: `${size * 0.25}px ${size * 0.6}px`, borderRadius: 999, background: on ? COLORS.gold : 'rgba(27,16,53,.78)', color: on ? COLORS.ink : 'rgba(255,246,230,.7)', boxShadow: on ? `0 ${size * 0.12}px 0 #b07a1a` : 'none', border: on ? 'none' : '2px solid rgba(255,246,230,.25)' }}>
              {i + 1} {t}
            </div>
            {i < LOOP.length - 1 && <div style={{ color: COLORS.cream, opacity: 0.8, WebkitTextStroke: `3px ${COLORS.ink}`, paintOrder: 'stroke fill' }}>›</div>}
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

const ShotView: React.FC<{ s: Shot; end: { cta: string; note: string; line: string } }> = ({ s, end }) => {
  const f = useCurrentFrame();
  const { width: W, height: H } = useVideoConfig();
  if (s.card === 'black') return <AbsoluteFill style={{ background: '#000' }} />;
  if (s.card === 'end') return <EndCard f={f} W={W} H={H} {...end} />;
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
      {s.loop !== undefined && <LoopBar step={s.loop} f={f} W={W} H={H} />}
      {s.caption && <CaptionView c={s.caption} f={f} W={W} H={H} />}
    </AbsoluteFill>
  );
};

export const Film: React.FC<{ shots: Shot[]; music: string; musicFrom: number; musicVol?: number; end: { cta: string; note: string; line: string }; bgm?: boolean }> = ({ shots, music, musicFrom, musicVol = 0.85, end, bgm = true }) => {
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
