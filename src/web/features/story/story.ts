/**
 * Story player (docs/design/STORY.md): the prologue before the first guided game and the Tower zone intros.
 *
 * One full-screen HTML overlay above the game. Each panel is one painted image (assets/img/story/*.webp, fetched only
 * when the story plays, the next one while the current one shows) moved like a camera with transforms only: a slow pan
 * and zoom, a crossfade to the next panel, a breathing glow, and a light particle layer that drifts against the camera
 * so it reads as a nearer layer. Thai / English subtitles; narration clips when they exist (silent otherwise).
 * - Skip at any time (button, Esc); tap, Space, Enter or → for the next panel; panels also move on by themselves.
 * - Low graphics tier: no particles, glow or speed lines. Reduced motion: no pan, zoom, shake or particles; fades only.
 * Display only: nothing here touches a fight, a run or the town.
 */
import { L } from '../../../shared/i18n';
import { onLang } from '../../i18n/lang';
import { perf } from '../../app/perf';
import { track } from '../../app/track';
import { reducedMotion } from '../../ui/calm';
import { storyMusicEnd, storyMusicStart, storyScore, storyStinger, storyVoice, stopVoice } from '../../art/audio';
import { MONSTERS_BY_ID } from '../../../sim/monsters';
import { PROLOGUE, ZONES, zoneStartingAt, type Cam, type Panel, type Zone } from './storyData';
import './story.css';

export const PROLOGUE_KEY = 'mm.story.prologue.v1';
export const ZONES_KEY = 'mm.story.zones.v1';

const imgUrl = (f: string) => `${import.meta.env.BASE_URL}assets/img/story/${f}.webp`;
const still = reducedMotion;
const FADE = 700;
/** particles per panel on the high tier (medium gets ~60 %, low none) */
const FX_MAX = 16;

/**
 * Whose story it is: '' = this browser (the server game), else a suffix (chain mode: the wallet, setStoryScope) so a
 * new wallet in a browser that already saw the story gets it again (a new wallet is a new player)
 */
let scope = '';
export const setStoryScope = (wallet: string) => {
  scope = wallet ? ':' + wallet : '';
};
function read(key: string): string | null {
  try {
    return localStorage.getItem(key + scope);
  } catch {
    return null;
  }
}
function write(key: string, v: string) {
  try {
    localStorage.setItem(key + scope, v);
  } catch {
    /* storage blocked: the story is offered again next visit */
  }
}
export const prologueSeen = () => !!read(PROLOGUE_KEY);
export function seenZones(): Zone[] {
  let ids: unknown = [];
  try {
    ids = JSON.parse(read(ZONES_KEY) ?? '[]');
  } catch {
    /* a broken value: nothing seen */
  }
  return ZONES.filter((z) => Array.isArray(ids) && ids.includes(z.id));
}
function markZone(id: string) {
  const ids = seenZones().map((z) => z.id);
  if (!ids.includes(id)) write(ZONES_KEY, JSON.stringify([...ids, id]));
}

// ---------- the overlay ----------
type End = 'done' | 'skipped';
interface Show {
  /** the score that runs under the panels (the prologue), or none (a zone intro plays its own stinger) */
  score: string | null;
  /** where each panel's music starts in the score (s): the panel times added up */
  cues: number[];
  panels: Panel[];
  zone: boolean;
  i: number;
  timer: number;
  /** the layer showing the current panel (two layers crossfade) */
  front: 0 | 1;
  resolve: (e: End) => void;
  anims: Animation[];
}
let root: HTMLElement | null = null;
let show: Show | null = null;

export const storyActive = () => !!root;
// the subtitles and the zone card follow the language switch (a no-op while nothing plays)
onLang(() => paintText());

/** keep a shift inside what the zoom leaves around the image, so no edge ever shows */
function camT(c: Cam): string {
  const m = ((c.s - 1) / 2) * 100 - 0.5;
  const x = Math.max(-m, Math.min(m, c.x));
  const y = Math.max(-m, Math.min(m, c.y));
  return `translate3d(${x}%, ${y}%, 0) scale(${c.s})`;
}

const loaded = new Map<string, Promise<void>>();
/** fetch and decode a panel image once; resolves on error too (the panel then shows its colour wash) */
function preload(f: string): Promise<void> {
  let p = loaded.get(f);
  if (!p) {
    const im = new Image();
    im.decoding = 'async';
    im.src = imgUrl(f);
    p = (im.decode ? im.decode() : new Promise<void>((res, rej) => ((im.onload = () => res()), (im.onerror = rej)))).catch(() => undefined);
    loaded.set(f, p);
  }
  return p;
}
const within = (p: Promise<void>, ms: number) => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);

function particles(fx: Panel['fx']): string {
  const p = perf();
  if (!fx || still() || p.tier === 'low') return '';
  const n = Math.round(FX_MAX * (p.tier === 'medium' ? 0.6 : 1));
  let out = '';
  for (let k = 0; k < n; k++) {
    // a spread that looks random but is the same every time (no flicker between panels of the same kind)
    const x = (k * 61.8 + 7) % 100;
    const d = 5 + ((k * 37) % 50) / 10;
    const delay = -((k * 1.37) % d);
    const sz = 0.6 + ((k * 13) % 10) / 10;
    out += `<i style="--x:${x.toFixed(1)}%;--d:${d.toFixed(2)}s;--dl:${delay.toFixed(2)}s;--sz:${sz.toFixed(2)}"></i>`;
  }
  return `<div class="st-fx fx-${fx}" aria-hidden="true">${out}</div>`;
}

function zoneCard(z: Zone): string {
  const boss = MONSTERS_BY_ID[z.boss];
  const bossName = boss ? L(boss.name.th, boss.name.en) : z.boss;
  return `<div class="st-zone" style="--accent:${z.accent}">
    <small class="st-ztag">${L(z.tag.th, z.tag.en)}</small>
    <h2 class="st-zname">${L(z.name.th, z.name.en)}</h2>
    <p class="st-boss"><span>👑 ${L('บอส', 'Boss')}</span> ${bossName} <em>F${z.bossFloor}</em></p>
  </div>`;
}

function paintText() {
  if (!root || !show) return;
  const p = show.panels[show.i];
  const sub = root.querySelector<HTMLElement>('.st-sub p')!;
  sub.textContent = L(p.th, p.en);
  root.querySelector('.st-skip')!.textContent = L('ข้าม ⏭', 'Skip ⏭');
  root.setAttribute('aria-label', show.zone ? L('ฉากเปิดโซน', 'Zone intro') : L('เรื่องเล่า', 'Story'));
  const zc = root.querySelector('.st-zone');
  if (zc && show.zone) zc.outerHTML = zoneCard(p as Zone);
}

async function showPanel(k: number) {
  if (!root || !show) return;
  const s = show;
  clearTimeout(s.timer);
  for (const a of s.anims) a.cancel();
  s.anims = [];
  if (k >= s.panels.length) return end('done');
  s.i = k;
  const p = s.panels[k];
  const next = s.panels[k + 1];
  // the image for this panel, the next one in the background
  await within(preload(p.img), 2500);
  if (show !== s || s.i !== k) return;
  if (next) void preload(next.img);

  const layers = root.querySelectorAll<HTMLElement>('.st-layer');
  const inL = layers[s.front ^ 1];
  const outL = layers[s.front];
  s.front = (s.front ^ 1) as 0 | 1;
  const img = inL.querySelector('img')!;
  img.src = imgUrl(p.img);
  inL.style.setProperty('--glow', p.glow ?? 'transparent');
  inL.querySelector('.st-fxwrap')!.innerHTML = particles(p.fx);
  inL.classList.add('on');
  outL.classList.remove('on');

  const calm = still();
  const life = p.ms + FADE;
  if (!calm) {
    s.anims.push(img.animate([{ transform: camT(p.cam[0]) }, { transform: camT(p.cam[1]) }], { duration: life, easing: 'ease-in-out', fill: 'forwards' }));
    // the particle layer drifts the other way: a cheap parallax
    const fxw = inL.querySelector<HTMLElement>('.st-fxwrap')!;
    const dx = (p.cam[1].x - p.cam[0].x) * -1.2;
    const dy = (p.cam[1].y - p.cam[0].y) * -1.2;
    s.anims.push(fxw.animate([{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${dx}%, ${dy}%, 0)` }], { duration: life, easing: 'ease-in-out', fill: 'forwards' }));
  } else img.style.transform = camT({ x: 0, y: 0, s: 1.04 });

  root.classList.toggle('zone', s.zone);
  const zc = root.querySelector('.st-zone');
  if (s.zone) {
    if (zc) zc.outerHTML = zoneCard(p as Zone);
    else root.querySelector('.st-stage')!.insertAdjacentHTML('beforeend', zoneCard(p as Zone));
    // restart the slam-in
    root.classList.remove('slam');
    void root.offsetWidth;
    root.classList.add('slam');
  }

  const sub = root.querySelector<HTMLElement>('.st-sub')!;
  sub.classList.remove('in');
  void sub.offsetWidth;
  paintText();
  sub.classList.add('in');
  root.querySelectorAll('.st-dots i').forEach((d, j) => d.classList.toggle('on', j === k));
  // music: the zone's stinger (its hit lands on the name's slam), or the score kept in step with this panel
  if (s.zone) storyStinger(p.id);
  else if (s.score) storyScore(s.score, s.cues[k]);
  storyVoice(p.voice);
  s.timer = window.setTimeout(() => void showPanel(k + 1), p.ms);
}

function end(how: End) {
  if (!root || !show) return;
  const s = show;
  clearTimeout(s.timer);
  for (const a of s.anims) a.cancel();
  stopVoice();
  storyMusicEnd(how === 'done' ? 1.4 : 0.8);
  window.removeEventListener('keydown', onKey, true);
  const r = root;
  root = null;
  show = null;
  r.classList.add('out');
  setTimeout(() => r.remove(), still() ? 0 : 450);
  // which story, how it ended and on which panel (0 = skipped on the start card)
  track('story', { action: how === 'done' ? 'watched' : 'skipped', panel: s.i + 1, src: s.zone ? s.panels[0].id : 'prologue' });
  s.resolve(how);
}

function onKey(e: KeyboardEvent) {
  if (!root || !show) return;
  const k = e.key;
  if (k === 'Escape') end('skipped');
  else if (k === ' ' || k === 'Enter' || k === 'ArrowRight') {
    // the start card's own buttons handle Enter / Space themselves
    if (root.querySelector('.st-start')) return;
    void showPanel(show.i + 1);
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * Play panels in the overlay. `startCard`: first a small card with Watch / Skip (it is also the tap that lets the
 * narration play on a first visit). Resolves when the story ends or is skipped.
 */
export function playStory(panels: Panel[], opts: { zone?: boolean; startCard?: boolean } = {}): Promise<End> {
  if (root || !panels.length) return Promise.resolve('skipped');
  return new Promise<End>((resolve) => {
    const zone = !!opts.zone;
    root = document.createElement('div');
    root.className = `st-root${zone ? ' zone' : ''}${perf().tier === 'low' ? ' lite' : ''}`;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    const layer = `<div class="st-layer"><img alt="" draggable="false"><div class="st-glow"></div><div class="st-fxwrap"></div></div>`;
    root.innerHTML = `<div class="st-stage">${layer}${layer}<div class="st-vig"></div>${zone ? '<div class="st-lines" aria-hidden="true"></div><div class="st-flash" aria-hidden="true"></div>' : ''}</div>
      <div class="st-sub" aria-live="polite"><p></p></div>
      <div class="st-bar">${panels.length > 1 ? `<span class="st-dots" aria-hidden="true">${panels.map(() => '<i></i>').join('')}</span>` : '<span></span>'}
        <button type="button" class="st-skip small ghost" data-sfx="none"></button></div>`;
    const score = !zone && panels === PROLOGUE ? 'prologue' : null;
    const cues = panels.map((_, k) => panels.slice(0, k).reduce((t, p) => t + p.ms, 0) / 1000);
    show = { panels, zone, score, cues, i: -1, timer: 0, front: 1, resolve, anims: [] };
    // the game's music loop waits while the story plays; its own music starts loading now
    storyMusicStart(zone ? panels.map((p) => p.id) : score ? [score] : []);
    root.querySelector('.st-skip')!.addEventListener('click', (e) => {
      e.stopPropagation();
      end('skipped');
    });
    root.querySelector('.st-stage')!.addEventListener('click', () => show && !root?.querySelector('.st-start') && void showPanel(show.i + 1));
    root.querySelector('.st-sub')!.addEventListener('click', () => show && void showPanel(show.i + 1));
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(root);
    void preload(panels[0].img);
    if (!opts.startCard) return void showPanel(0);
    // the start card: watch or skip
    root.classList.add('waiting');
    root.insertAdjacentHTML(
      'beforeend',
      `<div class="st-start"><b>🌙 ${L('เรื่องเล่าแห่งโมจิมูน', 'The tale of Mochi Moon')}</b>
        <p>${L('ทำไมเมืองถึงพัง และฮีโร่โมจิสู้เพื่ออะไร (1 นาที)', 'Why the town lies in ruins, and what the mochi heroes fight for (1 min)')}</p>
        <div class="st-start-btns"><button type="button" class="ghost" data-s="skip">${L('ข้าม', 'Skip')}</button><button type="button" class="primary" data-s="go">${L('▶ ดูเรื่อง', '▶ Watch')}</button></div></div>`,
    );
    const card = root.querySelector<HTMLElement>('.st-start')!;
    card.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-s]');
      if (!b) return;
      e.stopPropagation();
      if (b.dataset.s === 'skip') return end('skipped');
      card.remove();
      root?.classList.remove('waiting');
      void showPanel(0);
    });
    card.querySelector<HTMLElement>('[data-s="go"]')?.focus({ preventScroll: true });
  });
}

/** The prologue; remembered as seen however it ends. */
export function playPrologue(opts: { startCard?: boolean } = {}): Promise<End> {
  write(PROLOGUE_KEY, '1');
  return playStory(PROLOGUE, opts);
}

/** The intro of the zone that starts on floor n, the first time a climb reaches it (else resolves at once). */
export function zoneIntro(n: number): Promise<void> {
  const z = zoneStartingAt(n);
  if (!z || root || seenZones().some((s) => s.id === z.id)) return Promise.resolve();
  markZone(z.id);
  return playStory([z], { zone: true }).then(() => undefined);
}

/** Replay one zone intro (the help menu). */
export const replayZone = (id: string) => {
  const z = ZONES.find((x) => x.id === id);
  return z ? playStory([z], { zone: true }) : Promise.resolve<End>('skipped');
};
