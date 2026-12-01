// Tower v2 monsters (docs/design/TOWER_MONSTERS.md). Mock first set: names, moves and numbers are placeholders for the
// owner to change; numbers are first guesses [I] for the harness (tools/sim/tower.ts) to tune.
// Units: HP and damage are shares of a hero's base HP on the Tower fight day (hpFor(TOWER_DAY)), so monsters scale with
// the same HP table as heroes. Times are seconds. The fight turns them into integers (towerFight.ts).
import type { Line } from './types';

export type MonsterKind = 'normal' | 'mini' | 'grand';
/** front = the front hero standing; back = the back hero standing; all = every hero standing (at AOE_SHARE each) */
export type MoveTarget = 'front' | 'back' | 'all';

export interface MoveFx {
  target: MoveTarget;
  /** damage per hit, share of a hero's base HP */
  hit?: number;
  times?: number;
  /** [damage per second as a share of a hero's base HP, seconds] */
  burn?: [number, number];
  poison?: [number, number];
  freeze?: number;
  /** [slow share, seconds] */
  slow?: [number, number];
  /** on itself: shield as a share of its own max HP */
  shield?: number;
  /** on itself: heal as a share of its own max HP */
  heal?: number;
  /** on itself: thorns (share of a hero's base HP reflected per hit) for some seconds */
  thorns?: [number, number];
  /** a move of its own gets more hits per use from now on (Hydra: a new head) */
  addTimes?: { move: string; n: number };
}

export interface MonsterMove extends MoveFx {
  id: string;
  name: { th: string; en: string };
  /** cooldown, seconds */
  cd: number;
  /** first use after this many seconds (default: its cooldown) */
  first?: number;
}

export interface MonsterUlt extends MoveFx {
  id: string;
  name: { th: string; en: string };
  /**
   * timed: fires when its cooldown ends, after a wind-up; a stagger interrupts the wind-up and any stagger restarts the
   * cooldown. hp: fires once at each HP share in `at` (highest first), at once, and a stagger cannot stop it.
   */
  kind: 'timed' | 'hp';
  cd?: number;
  windup?: number;
  at?: number[];
}

export interface MonsterDef {
  id: string;
  name: { th: string; en: string };
  kind: MonsterKind;
  /** floors a normal monster can be drawn on [from, to]; bosses stand on their fixed floors */
  floors: [number, number];
  /** max HP, share of a hero's base HP (before the floor scale) */
  hp: number;
  /** lines that fill its stagger bar faster / slower (they never change damage) */
  weak: Line[];
  resist: Line[];
  /** dodge charges at the start */
  dodge?: number;
  moves: MonsterMove[];
  ults?: MonsterUlt[];
  /** placeholder look: an emoji and a colour, until there is art */
  look: { icon: string; color: string };
}

const n = (th: string, en: string) => ({ th, en });

export const MONSTERS: MonsterDef[] = [
  // ---------- normal ----------
  {
    id: 'slime', name: n('สไลม์ฟู', 'Puff Slime'), kind: 'normal', floors: [1, 9], hp: 1.6, weak: ['hit'], resist: ['poison'],
    look: { icon: '🟢', color: '#8fd694' },
    moves: [
      { id: 'bounce', name: n('เด้งใส่', 'Bounce'), cd: 1.6, target: 'front', hit: 0.05 },
      { id: 'splat', name: n('กระเซ็น', 'Splat'), cd: 6, target: 'all', hit: 0.04 },
    ],
  },
  {
    id: 'bat', name: n('ค้างคาวจันทร์', 'Moon Bat'), kind: 'normal', floors: [1, 9], hp: 1.3, weak: ['wind'], resist: ['hit'], dodge: 2,
    look: { icon: '🦇', color: '#9b8fd6' },
    moves: [
      { id: 'bite', name: n('กัด', 'Bite'), cd: 1.0, target: 'front', hit: 0.03 },
      { id: 'screech', name: n('กรีดร้อง', 'Screech'), cd: 8, first: 4, target: 'all', slow: [0.3, 2] },
    ],
  },
  {
    id: 'spore', name: n('เห็ดสปอร์', 'Spore Cap'), kind: 'normal', floors: [1, 14], hp: 1.7, weak: ['burn'], resist: ['poison'],
    look: { icon: '🍄', color: '#d68fb4' },
    moves: [
      { id: 'bonk', name: n('โป๊ก', 'Bonk'), cd: 2, target: 'front', hit: 0.04 },
      { id: 'spores', name: n('ปล่อยสปอร์', 'Spore Cloud'), cd: 5, first: 3, target: 'all', poison: [0.006, 6] },
    ],
  },
  {
    id: 'imp', name: n('อิมป์ถ่านไฟ', 'Ember Imp'), kind: 'normal', floors: [1, 14], hp: 1.5, weak: ['ice'], resist: ['burn'],
    look: { icon: '😈', color: '#e8875c' },
    moves: [
      { id: 'fireball', name: n('ลูกไฟ', 'Fireball'), cd: 2.2, target: 'front', hit: 0.05, burn: [0.008, 4] },
      { id: 'hop', name: n('กระโดดข้าม', 'Hop'), cd: 7, first: 5, target: 'back', hit: 0.07 },
    ],
  },
  {
    id: 'boneknight', name: n('อัศวินกระดูก', 'Bone Knight'), kind: 'normal', floors: [6, 19], hp: 2.0, weak: ['hit'], resist: ['dodge'],
    look: { icon: '💀', color: '#d8d2c0' },
    moves: [
      { id: 'slash', name: n('ฟัน', 'Slash'), cd: 1.8, target: 'front', hit: 0.07 },
      { id: 'guard', name: n('ตั้งการ์ด', 'Guard'), cd: 9, first: 4, target: 'front', shield: 0.06 },
    ],
  },
  {
    id: 'wisp', name: n('ภูตน้ำค้าง', 'Frost Wisp'), kind: 'normal', floors: [11, 19], hp: 1.8, weak: ['burn'], resist: ['ice'],
    look: { icon: '❄️', color: '#9fd8ef' },
    moves: [
      { id: 'chill', name: n('ลมเย็น', 'Chill'), cd: 2, target: 'front', hit: 0.05, slow: [0.3, 2] },
      { id: 'hail', name: n('ลูกเห็บ', 'Hail'), cd: 9, first: 5, target: 'all', hit: 0.04, freeze: 0.8 },
    ],
  },
  {
    id: 'thornbeast', name: n('อสูรหนาม', 'Thorn Beast'), kind: 'normal', floors: [11, 19], hp: 2.2, weak: ['poison'], resist: ['shield'],
    look: { icon: '🦔', color: '#7fae6b' },
    moves: [
      { id: 'maul', name: n('ตะปบ', 'Maul'), cd: 3, target: 'front', hit: 0.12 },
      { id: 'bristle', name: n('ขนพอง', 'Bristle'), cd: 10, first: 2, target: 'front', thorns: [0.01, 6] },
    ],
  },
  // ---------- mini bosses ----------
  {
    id: 'bigslime', name: n('แม่สไลม์ยักษ์', 'Big Mama Slime'), kind: 'mini', floors: [5, 5], hp: 3.5, weak: ['ice', 'hit'], resist: ['poison', 'burn'],
    look: { icon: '🟩', color: '#5fbf6a' },
    moves: [
      { id: 'bounce', name: n('เด้งใส่', 'Bounce'), cd: 1.5, target: 'front', hit: 0.06 },
      { id: 'splat', name: n('กระเซ็น', 'Splat'), cd: 6, target: 'all', hit: 0.04 },
    ],
    ults: [{ id: 'bodyslam', name: n('ทับทั้งตัว', 'Body Slam'), kind: 'timed', cd: 10, windup: 2.5, target: 'all', hit: 0.14 }],
  },
  {
    id: 'wraith', name: n('วิญญาณตะเกียง', 'Lantern Wraith'), kind: 'mini', floors: [15, 15], hp: 3.5, weak: ['wind', 'gold'], resist: ['ice', 'dodge'],
    look: { icon: '🏮', color: '#f0c65a' },
    moves: [
      { id: 'claw', name: n('ข่วน', 'Claw'), cd: 1.6, target: 'front', hit: 0.07 },
      { id: 'wail', name: n('โหยหวน', 'Wail'), cd: 6, first: 4, target: 'back', hit: 0.08, poison: [0.006, 4] },
    ],
    ults: [{ id: 'soullantern', name: n('ตะเกียงวิญญาณ', 'Soul Lantern'), kind: 'hp', at: [0.5], target: 'all', heal: 0.15, slow: [0.4, 3] }],
  },
  // ---------- grand bosses ----------
  {
    id: 'golem', name: n('โกเลมเฝ้าประตู', 'Gate Golem'), kind: 'grand', floors: [10, 10], hp: 4.5, weak: ['hit', 'ice'], resist: ['burn', 'poison'],
    look: { icon: '🗿', color: '#a89c8a' },
    moves: [
      { id: 'punch', name: n('ต่อย', 'Punch'), cd: 2, target: 'front', hit: 0.09 },
      { id: 'stomp', name: n('กระทืบ', 'Stomp'), cd: 7, first: 4, target: 'all', hit: 0.05 },
    ],
    ults: [
      { id: 'quake', name: n('แผ่นดินไหว', 'Earthquake'), kind: 'timed', cd: 12, windup: 3, target: 'all', hit: 0.18 },
      { id: 'harden', name: n('หินแกร่ง', 'Harden'), kind: 'hp', at: [0.4], target: 'front', shield: 0.25 },
    ],
  },
  {
    id: 'hydra', name: n('ไฮดราจันทรา', 'Moon Hydra'), kind: 'grand', floors: [20, 20], hp: 3.6, weak: ['burn', 'wind'], resist: ['hit', 'shield'],
    look: { icon: '🐉', color: '#6b8fd6' },
    moves: [
      { id: 'bite', name: n('กัด', 'Bite'), cd: 1.4, target: 'front', hit: 0.06 },
      { id: 'spit', name: n('พ่นพิษ', 'Venom Spit'), cd: 6, first: 3, target: 'all', poison: [0.01, 6] },
    ],
    ults: [
      { id: 'triplebite', name: n('งับสามหัว', 'Triple Bite'), kind: 'timed', cd: 10, windup: 2.5, target: 'front', hit: 0.12, times: 3 },
      { id: 'regrow', name: n('งอกหัวใหม่', 'Regrow'), kind: 'hp', at: [0.66, 0.33], target: 'front', heal: 0.1, addTimes: { move: 'bite', n: 1 } },
    ],
  },
];
export const MONSTERS_BY_ID: Record<string, MonsterDef> = Object.fromEntries(MONSTERS.map((m) => [m.id, m]));

/** the boss of a floor (F5 / F15 mini, F10 / F20 grand), or undefined for a normal floor */
export const BOSS_OF: Record<number, string> = { 5: 'bigslime', 10: 'golem', 15: 'wraith', 20: 'hydra' };
/** normal monsters that can stand on floor n */
export const normalsFor = (floor: number) => MONSTERS.filter((m) => m.kind === 'normal' && floor >= m.floors[0] && floor <= m.floors[1]);
