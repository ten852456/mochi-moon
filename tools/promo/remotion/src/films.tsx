// The two directions. Timelines are written in beats of the game's own music (battle.mp3 160 bpm from bar 12,
// town.mp3 72 bpm from bar 0; grids measured with librosa: phase 0.02 s / 0.025 s, 100% / 81% onset match).
import { type Shot, TALL, WIDE } from './engine';

const B160 = 11.25; // frames per beat at 160 bpm, 30 fps
const b = (n: number) => Math.round(n * B160);
const w = (f: string) => WIDE(`rec/wide-${f}.mp4`);
const t = (f: string) => TALL(`rec/tall-${f}.mp4`);
// framings in source px of the 2560×1440 fight captures
const BAND = { x: 1240, y: 600, z: 0.62 }; // both fighters
const ARENA = { x: 0, y: 0, w: 2560, h: 1100 }; // the fight stage without the buttons under it
const ROOM = { x: 20, y: 200, w: 2330, h: 1180 }; // the Tower room without the site header and the side bar
const FOE = { x: 1720, y: 700 };

/** Direction A: hype action trailer (battle.mp3, music from 18.02 s: two build bars, the drop lands on the black beat's end) */
export const HYPE: Shot[] = [
  {
    id: 'A1-hook-ult', dur: b(7), src: w('promo-witch'), clip: ARENA, t0: 7.55,
    cam: [{ f: 0, ...BAND }, { f: 30, x: 1200, y: 640, z: 0.66 }],
    punch: { at: 32, to: { x: 1760, y: 640, z: 1.3 } },
    caption: { words: ['ท่าไม้ตาย', '/', 'ยุคน้ำแข็ง!'], gold: [2], at: 4, pos: 'top' },
    sfx: [{ f: 0, file: 'sfx/fight_start.mp3', v: 0.7 }, { f: 37, file: 'sfx/freeze.mp3', v: 0.9 }],
  },
  { id: 'A2-black', dur: b(8) - b(7), card: 'black' },
  {
    id: 'A3-drop-308', dur: b(12) - b(8), src: w('promo-pyro'), clip: ARENA, t0: 12.95, enter: 'flash',
    cam: [{ f: 0, x: 1500, y: 640, z: 0.8 }],
    punch: { at: 12, to: { ...FOE, y: 560, z: 1.25 } },
    caption: { words: ['ไฟลุก', '−308!'], gold: [1], at: 2, pos: 'top' },
    sfx: [{ f: 0, file: 'sfx/burn.mp3', v: 0.9 }, { f: 18, file: 'sfx/ko.mp3', v: 0.8 }],
  },
  {
    id: 'A4-pick', dur: b(15) - b(12), src: t('pick'), t0: 0.55, enter: 'flash',
    cam: [{ f: 0, x: 540, y: 1120, z: 1.12 }, { f: 34, x: 540, y: 1100, z: 1.18 }],
    caption: { words: ['10', 'ฮีโร่', '/', '10', 'สายสกิล'], gold: [0, 3], at: 2, pos: 'top' },
    sfx: [{ f: 2, file: 'sfx/wish.mp3', v: 0.6 }],
  },
  {
    id: 'A5-shop', dur: b(18) - b(15), src: t('shop'), t0: 0.15, enter: 'whip',
    cam: [{ f: 0, x: 430, y: 1080, z: 1.25 }],
    caption: { words: ['จัดบิลด์', '/', 'จาก', '43', 'สกิล'], gold: [3], at: 2, pos: 'top' },
    sfx: [{ f: 10, file: 'sfx/buy.mp3', v: 0.8 }],
  },
  {
    id: 'A6-zone', dur: b(24) - b(18), src: t('tower'), t0: 4.3, enter: 'flash',
    cam: [{ f: 0, x: 540, y: 960, z: 1.0 }, { f: 67, x: 540, y: 900, z: 1.06 }],
    caption: { words: ['ปีนหอคอย', '4', 'โซน'], gold: [1], at: 30, pos: 'bottom' },
    sfx: [{ f: 0, file: 'sfx/unlock.mp3', v: 0.7 }],
  },
  {
    id: 'A7-slime-boss', dur: b(30) - b(24), src: w('tower'), clip: ROOM, t0: 62.6, enter: 'whip',
    cam: [{ f: 0, x: 1350, y: 820, z: 0.72 }, { f: 67, x: 1500, y: 860, z: 0.8 }],
    caption: { words: ['บอสทุก', '5', 'ชั้น'], gold: [1], at: 6, pos: 'top' },
    sfx: [{ f: 6, file: 'sfx/hit.mp3', v: 0.7 }],
  },
  {
    id: 'A8-golem', dur: b(36) - b(30), src: w('tower'), clip: ROOM, t0: 140.2, enter: 'whip',
    cam: [{ f: 0, x: 1450, y: 900, z: 0.78 }, { f: 67, x: 1600, y: 880, z: 0.95 }],
    caption: { words: ['โกเลมเฝ้าประตู', '/', 'F10'], gold: [2], at: 6, pos: 'top' },
    sfx: [{ f: 10, file: 'sfx/crit.mp3', v: 0.7 }],
  },
  {
    id: 'A9-payoff-ko', dur: b(44) - b(36), src: w('promo-assassin'), clip: ARENA, t0: 16.35, enter: 'flash',
    cam: [{ f: 0, x: 1350, y: 580, z: 0.7 }, { f: 22, x: 1500, y: 560, z: 0.85 }],
    impact: 22,
    caption: { words: ['เลือดเหลือ', '5', '/', 'ยังชนะ!'], gold: [1], at: 40, pos: 'top' },
    sfx: [{ f: 22, file: 'sfx/ko.mp3', v: 1 }, { f: 60, file: 'sfx/win.mp3', v: 0.8 }],
  },
  { id: 'A10-end', dur: b(52) - b(44), card: 'end', sfx: [{ f: 12, file: 'sfx/champion.mp3', v: 0.7 }] },
];

const B72 = 25; // frames per beat at 72 bpm, 30 fps
const c = (n: number) => n * B72;

/** Direction B: cute / cozy "one day in Mochi Moon" (town.mp3 from 0) */
export const COZY: Shot[] = [
  {
    id: 'B1-town-morning', dur: c(3), src: t('town'), t0: 0.2,
    cam: [{ f: 0, x: 540, y: 1000, z: 1.12 }, { f: 75, x: 520, y: 960, z: 1.2 }],
    caption: { words: ['หนึ่งวันใน', '/', 'Mochi', 'Moon'], gold: [2, 3], at: 6, pos: 'top' },
  },
  {
    id: 'B2-moon-town', dur: c(2), src: t('town'), t0: 4.6, enter: 'dip',
    cam: [{ f: 0, x: 540, y: 1000, z: 1.0 }, { f: 50, x: 540, y: 980, z: 1.06 }],
    caption: { words: ['เมืองเล็กๆ', '/', 'บนดวงจันทร์'], gold: [2], at: 4, pos: 'bottom' },
  },
  {
    id: 'B3-pick', dur: c(2), src: t('pick'), t0: 0.55,
    cam: [{ f: 0, x: 540, y: 1120, z: 1.12 }],
    caption: { words: ['เลือกเพื่อนร่วมทาง'], at: 4, pos: 'top' },
  },
  {
    id: 'B4-shop', dur: c(2), src: t('shop'), t0: 0.15,
    cam: [{ f: 0, x: 430, y: 1080, z: 1.25 }],
    caption: { words: ['เก็บสกิล', '/', 'วันละนิด'], gold: [2], at: 4, pos: 'top' },
    sfx: [{ f: 12, file: 'sfx/buy.mp3', v: 0.6 }],
  },
  {
    id: 'B5-arena', dur: c(3), src: w('promo-witch'), clip: ARENA, t0: 7.35, enter: 'dip',
    cam: [{ f: 0, ...BAND }, { f: 75, x: 1300, y: 640, z: 0.7 }],
    caption: { words: ['ออกไปประลอง', '/', 'ในอารีน่า'], gold: [2], at: 8, pos: 'top' },
    sfx: [{ f: 30, file: 'sfx/freeze.mp3', v: 0.6 }],
  },
  {
    id: 'B6-win', dur: c(2), src: w('promo-witch'), clip: ARENA, t0: 17.6,
    cam: [{ f: 0, x: 1280, y: 600, z: 0.7 }, { f: 50, x: 1280, y: 560, z: 0.78 }],
    sfx: [{ f: 8, file: 'sfx/win.mp3', v: 0.7 }],
  },
  {
    id: 'B7-tower-zone', dur: c(3), src: t('tower'), t0: 4.3, enter: 'dip',
    cam: [{ f: 0, x: 540, y: 960, z: 1.0 }, { f: 75, x: 540, y: 900, z: 1.06 }],
    caption: { words: ['ผจญภัย', '/', 'ในหอคอย'], gold: [2], at: 34, pos: 'bottom' },
  },
  {
    id: 'B8-home', dur: c(2), src: t('town'), t0: 10.4, enter: 'dip',
    cam: [{ f: 0, x: 540, y: 1000, z: 1.1 }, { f: 50, x: 560, y: 1000, z: 1.16 }],
    caption: { words: ['แล้วกลับบ้าน', '/', 'มาพักผ่อน'], gold: [2], at: 4, pos: 'top' },
  },
  { id: 'B9-end', dur: c(4), card: 'end', sfx: [{ f: 12, file: 'sfx/stardust.mp3', v: 0.7 }] },
];

const ROOM3 = { x: 20, y: 200, w: 2330, h: 1180 };
const ARENA3 = { x: 0, y: 0, w: 2560, h: 1100 };
/** a variety beat: 2 beats (0.75 s), one capture, a 1–3 word label that lands at once */
const beat = (id: string, src: ReturnType<typeof t>, t0: number, cam: { x: number; y: number; z: number }, label: string[], gold: number[] = [], clip?: Shot['clip']): Shot => ({
  id, dur: 0, src, t0, clip, enter: 'cut',
  cam: [{ f: 0, ...cam }, { f: 23, ...cam, z: cam.z * 1.05 }],
  caption: { words: label, gold, at: 0, pos: 'top', fast: true },
});

/**
 * Round 3 (owner: keep the hype; say plainly what kind of game it is; show depth and variety). Genre line from the
 * landing page (src/web/landing/landing.ts: "auto-battler สุดน่ารัก กับเมือง idle บนดวงจันทร์"); the loop from the
 * README / page description: pick a hero, buy skills day by day, your build fights on its own.
 */
const H3: Shot[] = [
  // hook + genre: the ultimate, and the genre on screen from the first frames
  {
    id: 'C1-hook-genre', dur: b(7), src: w('promo-witch'), clip: ARENA3, t0: 7.55,
    cam: [{ f: 0, x: 1240, y: 600, z: 0.62 }, { f: 30, x: 1200, y: 640, z: 0.66 }],
    punch: { at: 32, to: { x: 1760, y: 640, z: 1.3 } },
    caption: { words: ['auto-battler', '/', 'สุดน่ารัก'], gold: [0], at: 2, pos: 'top' },
    sfx: [{ f: 0, file: 'sfx/fight_start.mp3', v: 0.7 }, { f: 37, file: 'sfx/freeze.mp3', v: 0.9 }],
  },
  // the core loop, readable with the sound off: 1 pick → 2 shop → 3 auto-battle (the drop lands on step 3)
  {
    id: 'C2-loop-pick', dur: b(11) - b(7), src: t('pick'), t0: 0.55, enter: 'flash', loop: 0,
    cam: [{ f: 0, x: 540, y: 1120, z: 1.12 }, { f: 45, x: 540, y: 1100, z: 1.18 }],
    caption: { words: ['เลือกฮีโร่'], at: 2, pos: 'top' },
    sfx: [{ f: 2, file: 'sfx/wish.mp3', v: 0.6 }],
  },
  {
    id: 'C3-loop-shop', dur: b(16) - b(11), src: t('shop'), t0: 0.15, enter: 'whip', loop: 1,
    cam: [{ f: 0, x: 430, y: 1080, z: 1.25 }],
    caption: { words: ['ซื้อสกิล', '/', 'จัดบิลด์'], gold: [2], at: 2, pos: 'top' },
    sfx: [{ f: 12, file: 'sfx/buy.mp3', v: 0.8 }],
  },
  {
    id: 'C4-loop-fight', dur: b(21) - b(16), src: w('promo-pyro'), clip: ARENA3, t0: 12.95, enter: 'flash', loop: 2,
    cam: [{ f: 0, x: 1500, y: 640, z: 0.8 }],
    punch: { at: 12, to: { x: 1720, y: 560, z: 1.25 } },
    caption: { words: ['บิลด์สู้เอง!'], gold: [0], at: 2, pos: 'top' },
    sfx: [{ f: 0, file: 'sfx/burn.mp3', v: 0.9 }, { f: 18, file: 'sfx/ko.mp3', v: 0.8 }],
  },
  // depth: one hero, two builds, two different fights (same opponent, same seed)
  {
    id: 'C5-depth-split', dur: b(29) - b(21), enter: 'flash',
    split: [
      { src: w('promo-pairA'), t0: 5.6, clip: ARENA3, cam: [{ f: 0, x: 1240, y: 560, z: 0.62 }, { f: 90, x: 1240, y: 560, z: 0.7 }], label: 'สายน้ำแข็ง', color: '#4aa8ff' },
      { src: w('promo-pairB'), t0: 5.6, clip: ARENA3, cam: [{ f: 0, x: 1240, y: 560, z: 0.62 }, { f: 90, x: 1240, y: 560, z: 0.7 }], label: 'สายพิษ', color: '#3fbf6a' },
    ],
    caption: { words: ['ฮีโร่เดียว', 'คนละบิลด์'], gold: [1], at: 6, pos: 'mid' },
    sfx: [{ f: 0, file: 'sfx/hit.mp3', v: 0.6 }],
  },
  {
    id: 'C6-depth-skills', dur: b(33) - b(29), src: t('book'), t0: 3.0, enter: 'whip',
    cam: [{ f: 0, x: 540, y: 820, z: 1.08 }, { f: 45, x: 540, y: 800, z: 1.14 }],
    caption: { words: ['43', 'สกิล', '·', '10', 'สาย'], gold: [0, 3], at: 2, pos: 'top' },
  },
  {
    id: 'C7-depth-gear', dur: b(37) - b(33), src: t('gear'), t0: 1.4, enter: 'whip',
    cam: [{ f: 0, x: 540, y: 900, z: 1.15 }, { f: 45, x: 540, y: 880, z: 1.22 }],
    caption: { words: ['ทีมหอคอย', '/', '+', 'อุปกรณ์'], gold: [3], at: 2, pos: 'top' },
  },
  // variety: two beats each, one label
  { ...beat('V1-modes', t('moon'), 1.6, { x: 540, y: 1000, z: 1.0 }, ['3', 'โหมดอารีน่า'], [0]), dur: b(39) - b(37), enter: 'flash' },
  { ...beat('V2-zone1', t('tower'), 4.6, { x: 540, y: 900, z: 1.0 }, ['หอคอย', '4', 'โซน'], [1]), dur: b(41) - b(39) },
  { ...beat('V3-boss', w('tower'), 63.4, { x: 1500, y: 860, z: 0.8 }, ['บอส', 'F5'], [1], ROOM3), dur: b(43) - b(41) },
  { ...beat('V4-zone2', t('tower'), 75.4, { x: 540, y: 900, z: 1.0 }, ['โซนใหม่'], [0]), dur: b(45) - b(43) },
  { ...beat('V5-golem', w('tower'), 141.5, { x: 1600, y: 880, z: 0.85 }, ['บอส', 'F10'], [1], ROOM3), dur: b(47) - b(45) },
  { ...beat('V6-town', t('town'), 0.6, { x: 540, y: 1000, z: 1.12 }, ['เมืองของคุณ']), dur: b(49) - b(47) },
  { ...beat('V7-market', t('market'), 1.6, { x: 540, y: 900, z: 1.02 }, ['ตลาด']), dur: b(51) - b(49) },
  { ...beat('V8-event', t('event'), 0.4, { x: 540, y: 1300, z: 1.02 }, ['กติกาเปลี่ยน', 'ทุกวัน'], [1]), dur: b(53) - b(51) },
  { ...beat('V9-gift', t('gift'), 1.3, { x: 540, y: 820, z: 1.04 }, ['ของขวัญรายวัน']), dur: b(55) - b(53) },
  // payoff + end card (kept from v2)
  {
    id: 'C8-payoff-ko', dur: b(63) - b(55), src: w('promo-assassin'), clip: ARENA3, t0: 16.35, enter: 'flash',
    cam: [{ f: 0, x: 1350, y: 580, z: 0.7 }, { f: 22, x: 1500, y: 560, z: 0.85 }],
    impact: 22,
    caption: { words: ['เลือดเหลือ', '5', '/', 'ยังชนะ!'], gold: [1], at: 40, pos: 'top' },
    sfx: [{ f: 22, file: 'sfx/ko.mp3', v: 1 }, { f: 60, file: 'sfx/win.mp3', v: 0.8 }],
  },
  { id: 'C9-end', dur: b(71) - b(63), card: 'end', sfx: [{ f: 12, file: 'sfx/champion.mp3', v: 0.7 }] },
];
export const HYPE3 = H3;
