/**
 * Graphics quality: three tiers (high / medium / low), picked automatically from the device or set by the player.
 *
 * Layers a tier controls:
 * - render:   frame cap (low = 30 fps) and canvas scale (low = 1.5× instead of 2×, applied on the next load)
 * - fight fx: how many particles a skill spawns, the victory confetti
 * - arena:    falling petals, bunnies hopping in the stands
 * - town:     the hover glow on buildings (a WebGL shader per building); how many townsfolk, moon motes and particles
 *             the living town runs (townLife.ts). The town also caps itself at 30 fps while it is on screen
 *             (capScene): its motion is slow, so the extra frames only cost battery. A fight and the Tower cap
 *             themselves at 60 on faster screens (120 / 144 Hz): the same motion for half or a third of the work.
 * - page:     the DOM night sky, glass blur, purely decorative looping CSS animations (html[data-perf])
 *
 * Auto mode: phones start at medium (low if the browser reports ≤ 2 GB memory or data saver), computers start at
 * high (medium for ≤ 4 cores or ≤ 4 GB). While playing, a watchdog drops one tier when the frame rate stays low,
 * and remembers that for a week so the next visit starts at the tier that ran well.
 * prefers-reduced-motion is separate (fx.ts / idle.ts) and still wins: no particles at any tier.
 */
import type Phaser from 'phaser';
import { deviceKind, flushTracking, track } from './track';

export type Tier = 'high' | 'medium' | 'low';
export type PerfMode = 'auto' | Tier;
export const TIERS: Tier[] = ['high', 'medium', 'low'];

export interface Profile {
  tier: Tier;
  /** frame cap, 0 = the display's rate */
  fps: number;
  /** canvas pixels per world unit (view.ts ZOOM); read once at boot */
  zoom: number;
  /** canvas pixels a fight may use (its canvas fills the arena slot at up to 2 px per CSS px) */
  fightPx: number;
  /** particle count multiplier for skill effects */
  fx: number;
  /** falling petals in the arena (of 12) */
  petals: number;
  /** bunnies in the stands hop */
  hops: boolean;
  /** glow shader on hovered town buildings */
  hoverGlow: boolean;
  /** confetti pieces multiplier */
  confetti: number;
  /** frame cap for the calm scenes that ask for 30 or less (the town) */
  calmFps: number;
  /** seconds without a tap, key or scroll on a calm screen before the game rests (see rest below) */
  restAfter: number;
}

export const PROFILES: Record<Tier, Profile> = {
  high: { tier: 'high', fps: 0, zoom: 2, fightPx: 3_000_000, fx: 1, petals: 12, hops: true, hoverGlow: true, confetti: 1, calmFps: 30, restAfter: 90 },
  medium: { tier: 'medium', fps: 0, zoom: 2, fightPx: 1_000_000, fx: 0.6, petals: 6, hops: true, hoverGlow: false, confetti: 0.6, calmFps: 30, restAfter: 60 },
  low: { tier: 'low', fps: 30, zoom: 1.5, fightPx: 300_000, fx: 0.25, petals: 0, hops: false, hoverGlow: false, confetti: 0.2, calmFps: 20, restAfter: 30 },
};

const MODE_KEY = 'mochi.perf';
const LEARNED_KEY = 'mochi.perf.learned';
const WEEK = 7 * 24 * 3600 * 1000;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* private mode: the choice lasts this visit only */
  }
}

// ------------------------------------------------------------------ device check

export interface Device {
  mobile: boolean;
  cores: number | null;
  memory: number | null;
  saveData: boolean;
  /** the tier auto mode starts from on this device (before anything learned from the frame rate) */
  tier: Tier;
}

type Nav = Navigator & {
  deviceMemory?: number;
  userAgentData?: { mobile?: boolean };
  connection?: { saveData?: boolean };
};

const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;

export function detectDevice(): Device {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Nav;
  const ua = nav.userAgent ?? '';
  const iPadOS = /Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
  const touchOnly = mq('(pointer: coarse)') && !mq('(any-pointer: fine)');
  const mobile = nav.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || iPadOS || touchOnly;
  const cores = nav.hardwareConcurrency || null;
  const memory = nav.deviceMemory ?? null;
  const saveData = nav.connection?.saveData === true;
  let tier: Tier;
  if (saveData) tier = 'low';
  else if (mobile) tier = memory !== null && memory <= 2 ? 'low' : 'medium';
  else if ((cores !== null && cores <= 2) || (memory !== null && memory <= 2)) tier = 'low';
  else if ((cores !== null && cores <= 4) || (memory !== null && memory <= 4)) tier = 'medium';
  else tier = 'high';
  return { mobile, cores, memory, saveData, tier };
}

export const device = detectDevice();

/**
 * Texture pixels per world unit for art a fight shows close up (the arena floor, the fighters), from the tier and the
 * screen this page loaded on: a fight draws about 2.5 canvas px per unit on a phone or laptop, 4 on a full-HD screen.
 */
export function artRes(): 2 | 3 | 4 {
  if (bootProfile.tier === 'low') return 2;
  const big = typeof screen !== 'undefined' && screen.width * Math.min(2, window.devicePixelRatio || 1) >= 1700;
  return bootProfile.tier === 'high' && big ? 4 : 3;
}

// ------------------------------------------------------------------ mode + current tier

function readMode(): PerfMode {
  const m = read(MODE_KEY);
  return m === 'high' || m === 'medium' || m === 'low' ? m : 'auto';
}

/** a lower tier the watchdog found on this device in the last week */
function readLearned(): Tier | null {
  try {
    const o = JSON.parse(read(LEARNED_KEY) ?? 'null') as { tier?: Tier; at?: number } | null;
    if (o?.tier && TIERS.includes(o.tier) && Date.now() - (o.at ?? 0) < WEEK) return o.tier;
  } catch {
    /* ignore */
  }
  return null;
}

const lower = (a: Tier, b: Tier): Tier => (TIERS.indexOf(a) >= TIERS.indexOf(b) ? a : b);

function autoTier(): Tier {
  const learned = readLearned();
  return learned ? lower(device.tier, learned) : device.tier;
}

let mode = readMode();
let current: Tier = mode === 'auto' ? autoTier() : mode;
/** the tier the page loaded with: the canvas scale only changes on the next load */
export const bootProfile: Profile = PROFILES[current];

const listeners = new Set<(p: Profile) => void>();

export const perfMode = () => mode;
export const perfTier = () => current;
export const perf = (): Profile => PROFILES[current];

/** Run fn now and on every tier change; returns an unsubscribe. */
export function onPerf(fn: (p: Profile) => void) {
  listeners.add(fn);
  fn(perf());
  return () => listeners.delete(fn);
}

function apply(t: Tier) {
  if (t === current) return;
  current = t;
  paintDom();
  const p = perf();
  for (const fn of listeners) fn(p);
}

/** Player's choice from the settings panel. 'auto' forgets what the watchdog learned. */
export function setPerfMode(m: PerfMode) {
  mode = m;
  write(MODE_KEY, m === 'auto' ? null : m);
  if (m === 'auto') write(LEARNED_KEY, null);
  watchdog.reset();
  apply(m === 'auto' ? autoTier() : m);
}

/** true when the canvas scale of the current tier differs from the one the page loaded with */
export const needsReload = () => perf().zoom !== bootProfile.zoom;

function paintDom() {
  if (typeof document !== 'undefined') document.documentElement.dataset.perf = current;
}
paintDom();

// ------------------------------------------------------------------ frame cap + watchdog

let game: Phaser.Game | null = null;
/** frames the game actually stepped (Phaser's actualFps counts every rAF tick, even the ones the cap skips) */
let stepped = 0;

/**
 * The value for Phaser's fps.limit. Phaser only steps when the time since the last step reaches 1000 / limit and
 * then forgets the remainder, so a limit of exactly 30 on a 60 Hz screen sometimes needs 3 ticks (20 fps):
 * aim a little higher and two 60 Hz ticks (or four 120 Hz ones) always pass.
 */
export const loopLimit = (p: Profile) => (p.fps ? p.fps + 2 : 0);

/** the cap the scenes on screen ask for (the town: 30; a fight and the Tower: 60), 0 = none */
let sceneCap = 0;
/** each scene's cap while it is on screen (capScene) */
const sceneCaps = new Map<string, number>();
const RATES = [60, 75, 90, 120, 144, 165, 180, 240];
/**
 * The screen's refresh rate, rounded to a common one: from the shortest time between two rAF ticks this last second
 * (a busy phone misses ticks, so an average would read a 120 Hz screen as 90). 60 until the loop has run.
 */
let shortestTick = Infinity;
let screenHz = 60;
function displayHz() {
  return screenHz;
}
function readHz() {
  if (shortestTick < Infinity) {
    const f = 1000 / shortestTick;
    screenHz = f < 40 ? 60 : RATES.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a));
  }
  shortestTick = Infinity;
}
/**
 * Phaser's fps.limit for a scene cap. 30: as loopLimit (a little higher, see there). 60 and up only matters on
 * screens faster than ~100 Hz (120 / 144 Hz phones and monitors draw a fight two or three times as often for the
 * same motion): step every n-th screen tick, with the limit half a tick early so timing jitter never skips one.
 */
function sceneLimit(fps: number) {
  if (fps <= 30) return fps + 2;
  const hz = displayHz();
  const ticks = Math.round(hz / fps);
  return ticks < 2 ? 0 : Math.round((hz / (ticks - 0.5)) * 10) / 10;
}
/** the tighter of the tier's cap and the scene's cap (a calm scene: the tier's calmFps at most); resting: REST_FPS */
const capOf = (p: Profile) => {
  const a = loopLimit(p);
  const want = sceneCap && sceneCap <= 30 ? Math.min(sceneCap, p.calmFps) : sceneCap;
  const b = want ? sceneLimit(want) : 0;
  const c = a && b ? Math.min(a, b) : a || b;
  return resting ? Math.min(c || Infinity, REST_FPS + 2) : c;
};

// ------------------------------------------------------------------ rest
//
// A long session's cost is heat: a phone left on the town (a farm game is often left open) or a result screen keeps
// drawing the map and the night sky's loops for nobody, warms up and then slows itself down. After the tier's
// restAfter seconds without a tap, key, scroll or mouse move on a calm screen, the game rests: the loop steps at
// REST_FPS and html[data-rest] pauses the decorative CSS loops (perf.css). Any input ends it at once. A fight, a replay
// and a Tower climb play without input, so they never rest (and a rest ends when one starts).

const REST_FPS = 12;
const NO_REST = new Set(['fighting', 'replay', 'towerClimb', 'lastchance']);
let resting = false;
let lastInput = 0;
/** the screen at the last check: a new screen counts as input (a result after a fight watched hands-off is fresh) */
let lastView = '';

function setRest(on: boolean) {
  if (on === resting) return;
  resting = on;
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-rest', on);
  applyFps(perf());
}

function restTick() {
  const view = document.body.dataset.view ?? '';
  if (view !== lastView) {
    lastView = view;
    lastInput = performance.now();
  }
  const busy = NO_REST.has(view);
  if (resting && busy) setRest(false);
  else if (!resting && !busy && !document.hidden && performance.now() - lastInput > perf().restAfter * 1000) setRest(true);
}

function watchInput() {
  lastInput = performance.now();
  const wake = () => {
    lastInput = performance.now();
    if (resting) setRest(false);
  };
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'])
    addEventListener(e, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
  });
}

/** The cap of the scenes running now: the highest any of them asks for, none if one of them asks for none. */
function runningCap() {
  const running = game?.scene.getScenes(true) ?? [];
  let cap = 0;
  for (const sc of running) {
    const c = sceneCaps.get(sc.sys.settings.key);
    if (!c) return 0;
    cap = Math.max(cap, c);
  }
  return cap;
}

/**
 * A scene's frame cap while it is on screen (call it in create()): the town 30, a fight and the Tower 60. The UI keeps
 * one scene awake and sleeps the rest (main.ts show()); the cap follows whichever is awake. The tier's own cap still
 * applies when lower.
 */
export function capScene(scene: Phaser.Scene, fps: number) {
  sceneCaps.set(scene.sys.settings.key, fps);
  const again = () => {
    const c = runningCap();
    if (c === sceneCap) return;
    sceneCap = c;
    applyFps(perf());
  };
  for (const e of ['create', 'wake', 'sleep', 'shutdown']) scene.events.on(e, again);
  again();
}

function applyFps(p: Profile) {
  const loop = game?.loop;
  if (!loop) return;
  const limit = capOf(p);
  if (loop.fpsLimit === limit) return;
  loop.fpsLimit = limit;
  loop.hasFpsLimit = limit > 0;
  (loop as unknown as { _limitRate: number })._limitRate = limit > 0 ? 1000 / limit : 0;
  // the step function is picked when the loop starts: restart it so the new cap takes effect
  if (loop.running) {
    loop.sleep();
    loop.wake(true);
  }
}

/** When auto mode's frame rate stays under this for the whole window, drop one tier. */
const SLOW_FPS = 42;
const WINDOW = 6; // one sample per second
const WARMUP_MS = 8000;

const watchdog = {
  samples: [] as number[],
  since: 0,
  reset() {
    this.samples = [];
    this.since = performance.now();
  },
  tick() {
    if (!game || mode !== 'auto' || current === 'low' || document.hidden || !game.loop.running) return this.reset();
    if (performance.now() - this.since < WARMUP_MS) return;
    this.samples.push(game.loop.actualFps);
    if (this.samples.length < WINDOW) return;
    if (this.samples.length > WINDOW) this.samples.shift();
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[WINDOW >> 1];
    if (median >= SLOW_FPS) return;
    const next = TIERS[TIERS.indexOf(current) + 1];
    write(LEARNED_KEY, JSON.stringify({ tier: next, at: Date.now() }));
    this.reset();
    apply(next);
  },
};

// ------------------------------------------------------------------ field metrics (the admin page's frame-time table)
//
// What real devices do: per scene on screen and graphics tier, the time between game frames (p50 / p95, from a
// histogram of 1 ms buckets, so nothing grows with play time) and how many long tasks (> 50 ms on the main thread)
// happened. Nothing is sent per frame: when the page is hidden or left (the only moment a phone reliably tells us),
// each scene + tier measured for at least MIN_SECS since the last send becomes one `perf_summary` event and starts
// over; a page sends at most MAX_SUMMARIES. The event carries no more about the person than the other usage events
// (device class, tier); the heap size is the page's own JavaScript memory, where the browser tells it.
// Note for reading the numbers: the town caps itself at 30 fps and so does the low tier, so ~33 ms is their best.

const BINS = 1000;
const MIN_SECS = 5;
const MAX_SUMMARIES = 12;
interface Sample {
  screen: string;
  tier: Tier;
  bins: Uint32Array;
  frames: number;
  ms: number;
  longtasks: number;
}

/** the value below which `fraction` of the counted frames fall, in ms (the bucket's number) */
export function binPercentile(bins: ArrayLike<number>, frames: number, fraction: number): number {
  let n = 0;
  for (let i = 0; i < bins.length; i++) {
    n += bins[i];
    if (n >= frames * fraction) return i;
  }
  return bins.length - 1;
}

function fieldMetrics(g: Phaser.Game) {
  const samples = new Map<string, Sample>();
  let last = 0;
  let sent = 0;
  let cur: Sample | null = null;
  /**
   * The scene the player is looking at: the UI keeps one of town / combat / tower awake (main.ts show()). A scene
   * being built in the background is awake for a moment too; it was added later, so the first awake one is the shown.
   */
  const shownScene = () => {
    for (const s of g.scene.scenes) if (s.sys.isActive()) return s.sys.settings.key;
    return '';
  };
  const bucket = () => {
    const screen = shownScene();
    if (!screen) return null;
    const tier = current;
    if (cur && cur.screen === screen && cur.tier === tier) return cur;
    const key = `${screen}|${tier}`;
    let s = samples.get(key);
    if (!s) samples.set(key, (s = { screen, tier, bins: new Uint32Array(BINS + 1), frames: 0, ms: 0, longtasks: 0 }));
    cur = s;
    return s;
  };
  g.events.on('poststep', () => {
    if (document.hidden) {
      last = 0;
      return;
    }
    const now = performance.now();
    const s = last ? bucket() : null;
    if (s) {
      const dt = now - last;
      s.bins[Math.min(BINS, Math.round(dt))]++;
      s.frames++;
      s.ms += dt;
    }
    last = now;
  });
  // a hidden page stops stepping: the gap until it is back is not a frame
  document.addEventListener('visibilitychange', () => {
    last = 0;
  });
  let longtaskSeen = false;
  try {
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver((list) => {
        if (document.hidden) return;
        const s = bucket();
        if (s) s.longtasks += list.getEntries().length;
      }).observe({ entryTypes: ['longtask'] });
      longtaskSeen = true;
    }
  } catch {
    /* a browser without long-task timing: the summary leaves the count out */
  }
  const send = () => {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
    let any = false;
    for (const s of samples.values()) {
      if (s.ms < MIN_SECS * 1000 || sent >= MAX_SUMMARIES) continue;
      sent++;
      any = true;
      track('perf_summary', {
        screen: s.screen,
        tier: s.tier,
        device: deviceKind(),
        p50: binPercentile(s.bins, s.frames, 0.5),
        p95: binPercentile(s.bins, s.frames, 0.95),
        secs: Math.round(s.ms / 1000),
        ...(longtaskSeen ? { longtasks: s.longtasks } : {}),
        ...(mem ? { mem: Math.round(mem / 1048576) } : {}),
      });
      s.bins.fill(0);
      s.frames = s.ms = s.longtasks = 0;
    }
    if (any) flushTracking(true);
  };
  addEventListener('pagehide', send);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send();
  });
}

/** true while setStageShown put the game loop to sleep (only that call wakes it) */
let stageSlept = false;
/**
 * The arena is drawn nowhere on screen (a phone's shop: no stage slot): the game loop sleeps until it is shown again,
 * so a drag in the shop does not share the frame with an arena no one sees. The watchdog skips a sleeping loop.
 */
export function setStageShown(on: boolean) {
  const loop = game?.loop;
  if (!loop) return;
  if (!on && loop.running && !stageSlept) {
    loop.sleep();
    stageSlept = true;
  } else if (on && stageSlept) {
    stageSlept = false;
    loop.wake(true);
  }
}

/** Hook the game loop: frame cap for the tier, and the auto-mode watchdog. */
export function attachPerf(g: Phaser.Game) {
  game = g;
  fieldMetrics(g);
  g.events.on('poststep', () => {
    stepped++;
    // the tick this step ran on: one screen refresh (rawDelta is the time since the tick before, stepped or not)
    const d = g.loop.rawDelta;
    if (d > 2 && d < shortestTick) shortestTick = d;
  });
  onPerf(applyFps);
  watchdog.reset();
  watchInput();
  setInterval(() => {
    watchdog.tick();
    restTick();
    // a 60 cap depends on the screen's rate, known once the loop has run a second (and a window can change screens)
    readHz();
    if (sceneCap > 30 && !document.hidden) applyFps(perf());
  }, 1000);
  document.addEventListener('visibilitychange', () => watchdog.reset());
}

/** Run `f` when the page has nothing else to do (at the latest after 2 s). */
export function whenIdle(f: (d?: { timeRemaining(): number }) => void) {
  const w = window as unknown as { requestIdleCallback?: (f: (d?: { timeRemaining(): number }) => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(f, { timeout: 2000 });
  else setTimeout(f, 200);
}

/** For the console / tests: what was detected and what is running. */
export function perfInfo() {
  const keys = game ? Object.keys(game.textures.list) : [];
  return {
    mode, tier: current, boot: bootProfile.tier, device, learned: readLearned(), fps: game ? Math.round(game.loop.actualFps) : null, stepped, sceneCap, resting,
    /** textures in memory, and how many of them are hero looks (chibi.ts keeps a limited number) */
    textures: keys.length,
    chibi: keys.filter((k) => k.startsWith('chibi_')).length,
    /** per scene: running or not, game objects (containers counted with what they hold), tweens and timers alive */
    scenes: game ? Object.fromEntries(game.scene.getScenes(false).map((sc) => [sc.sys.settings.key, sceneCounts(sc)])) : {},
  };
}

function sceneCounts(sc: Phaser.Scene) {
  let objects = 0;
  /** Graphics drawn each frame and their commands: Phaser 3 turns every command into triangles again every frame */
  let graphics = 0;
  let commands = 0;
  const walk = (list: Phaser.GameObjects.GameObject[]) => {
    for (const o of list) {
      objects++;
      const cmd = (o as unknown as { commandBuffer?: unknown[]; visible?: boolean }).commandBuffer;
      if (cmd && (o as unknown as { visible: boolean }).visible) {
        graphics++;
        commands += cmd.length;
      }
      const sub = (o as unknown as { list?: Phaser.GameObjects.GameObject[] }).list;
      if (sub) walk(sub);
    }
  };
  walk(sc.sys.displayList?.list ?? []);
  const sys = sc.sys as unknown as { tweens?: { getTweens?: () => unknown[] }; time?: { getAll?: () => unknown[] } };
  return { on: sc.sys.isActive() && !sc.sys.isSleeping(), visible: sc.sys.isVisible(), objects, graphics, commands, tweens: sys.tweens?.getTweens?.().length ?? 0, timers: sys.time?.getAll?.().length ?? 0 };
}
if (typeof window !== 'undefined') (window as unknown as { __perf: typeof perfInfo }).__perf = perfInfo;
