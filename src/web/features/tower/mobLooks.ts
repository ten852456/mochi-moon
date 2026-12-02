// The looks of the Tower's 7 common monsters: 4 each (docs/design/TOWER_MONSTERS.md "Looks"). A look is a name, a
// palette and at most one small extra; the body, the rig, the moves, the weak and resisted lines stay the monster's.
// One table (LOOKS) and one helper (mobLook: monster, floor, the tower's floors), used wherever a monster is shown or
// named, so a floor shows the same monster in the list, the scene, the log, the result and the card.
// No Phaser and no canvas here: the art (mobArt.ts) paints from these palettes, the tests read them.
// Colours must not lie about the element: nothing weak to burn looks made of fire, nothing weak to ice looks frozen.
// Display only: the fight never sees a look.
import { MONSTERS_BY_ID } from '../../../sim/monsters';

interface Text { th: string; en: string }
const n = (th: string, en: string): Text => ({ th, en });

export interface SlimePal { light: number; base: number; dark: number; puff: number; puffDark: number }
export interface BatPal { light: number; base: number; dark: number; wing: number; membrane: number; belly: number; gold: number; ear: number; eye?: number }
export interface SporePal { light: number; base: number; dark: number; spot: number; stem: number; stemDark: number; gill: number; spore: number }
export interface ImpPal { light: number; base: number; dark: number; horn: number; hornDark: number; wing: number; wingLight: number; flame: number; core: number; glow: number }
export interface BonePal { base: number; dark: number; iron: number; ironDark: number; ironLight: number; plume: number; plumeDark: number; field: number; gold: number; blade: number; eye: number }
export interface WispPal { light: number; base: number; mid: number; dark: number; crest: number; shard: number; shardDark: number; aura: number; eye: number }
export interface ThornPal { light: number; base: number; dark: number; muzzle: number; muzzleDark: number; spike: number; tip: number; petal: number; gold: number }
export interface MobPals { slime: SlimePal; bat: BatPal; spore: SporePal; imp: ImpPal; boneknight: BonePal; wisp: WispPal; thornbeast: ThornPal }
export type MobId = keyof MobPals;

/** the one part a look adds or redraws (mobArt.ts) */
export type Extra =
  | 'leaf' | 'pebbles' | 'moon' // slime (the thorn beast has a moon too)
  | 'flower' | 'stars' // bat
  | 'moss' | 'ghost' | 'crescents' // spore
  | 'cracks' | 'lantern' | 'gem' // imp
  | 'soul' | 'crystals' | 'rust' // bone knight
  | 'swirl' | 'snowcap' | 'star' // wisp
  | 'rose' | 'pearls'; // thorn beast

export interface Look<P> {
  name: Text;
  /** the zone it belongs to (0 = F1-5 … 3 = F16-20); none = the spare, for a second meeting */
  zone?: number;
  pal: P;
  extra?: Extra;
}
interface Family<P> {
  /** the word every look's name keeps */
  word: Text;
  /** the first look is the monster itself: its own name and colours */
  looks: [Look<P>, Look<P>, Look<P>, Look<P>];
}

const own = (id: MobId): Text => MONSTERS_BY_ID[id].name;

export const LOOKS: { [K in MobId]: Family<MobPals[K]> } = {
  // F1-9: two looks in each of its zones
  slime: {
    word: n('สไลม์', 'Slime'),
    looks: [
      { name: own('slime'), zone: 0, pal: { light: 0xd4f7cf, base: 0x8fd694, dark: 0x4f9e5f, puff: 0xfff4e4, puffDark: 0xc9e8d6 } },
      { name: n('สไลม์น้ำค้าง', 'Dew Slime'), zone: 0, extra: 'leaf', pal: { light: 0xe2f8ff, base: 0x7cc7ee, dark: 0x3d7fb8, puff: 0x9be07a, puffDark: 0x4f9e4a } },
      { name: n('สไลม์ดินเผา', 'Clay Slime'), zone: 1, extra: 'pebbles', pal: { light: 0xf6e2b8, base: 0xd0a468, dark: 0x8a6238, puff: 0xb9b4c4, puffDark: 0x7d7890 } },
      { name: n('สไลม์หินจันทร์', 'Moonstone Slime'), zone: 1, extra: 'moon', pal: { light: 0xffffff, base: 0xcabcf6, dark: 0x7a66c2, puff: 0xffd572, puffDark: 0xd9b45e } },
    ],
  },
  // F1-9
  bat: {
    word: n('ค้างคาว', 'Bat'),
    looks: [
      { name: own('bat'), zone: 0, pal: { light: 0xcbc2f2, base: 0x9b8fd6, dark: 0x5e4f9e, wing: 0x6a5aa8, membrane: 0x8f80d4, belly: 0xfff4e4, gold: 0xffd572, ear: 0xffb3c7 } },
      { name: n('ค้างคาวกลีบดอกไม้', 'Petal Bat'), zone: 0, extra: 'flower', pal: { light: 0xffe0ea, base: 0xf09abc, dark: 0xb0557f, wing: 0xb85c8a, membrane: 0xf7b2cc, belly: 0xfff4e4, gold: 0xff8fae, ear: 0xffe6ee } },
      { name: n('ค้างคาวถ้ำ', 'Cave Bat'), zone: 1, pal: { light: 0xd8c4ae, base: 0xa5886c, dark: 0x654a38, wing: 0x6e5240, membrane: 0xb08e6e, belly: 0xe8dcc8, gold: 0x8a6a4c, ear: 0xe0a58a, eye: 0xffc64a } },
      { name: n('ค้างคาวราตรี', 'Midnight Bat'), zone: 1, extra: 'stars', pal: { light: 0x7f9ae6, base: 0x4c64b8, dark: 0x29366f, wing: 0x8fa6ee, membrane: 0x33458c, belly: 0xdfe6ff, gold: 0xffd572, ear: 0x9fb4ff } },
    ],
  },
  // F1-14: one look per zone and a spare; weak to burn, so nothing here glows like a flame
  spore: {
    word: n('เห็ด', 'Spore'),
    looks: [
      { name: own('spore'), zone: 0, pal: { light: 0xf8c8de, base: 0xd68fb4, dark: 0x9a4f7e, spot: 0xfff4e4, stem: 0xfff0dc, stemDark: 0xe0c8b0, gill: 0xb87a9c, spore: 0xc8f08c } },
      { name: n('เห็ดมอสผา', 'Mossy Spore'), zone: 1, extra: 'moss', pal: { light: 0xd8d0c0, base: 0xa39a8c, dark: 0x605a58, spot: 0x8ecb6a, stem: 0xe4dccb, stemDark: 0xb8ad98, gill: 0x7d7468, spore: 0xc8f08c } },
      { name: n('เห็ดวิญญาณ', 'Ghost Spore'), zone: 2, extra: 'ghost', pal: { light: 0xe6fff8, base: 0x86d9cc, dark: 0x3b8f90, spot: 0xf2fffb, stem: 0xe9fbff, stemDark: 0xb4dbe2, gill: 0x5fb0b0, spore: 0xb0fff0 } },
      { name: n('เห็ดจันทร์เสี้ยว', 'Crescent Spore'), extra: 'crescents', pal: { light: 0x9aa0ee, base: 0x5c62c4, dark: 0x33367f, spot: 0xfff0c0, stem: 0xf2ecff, stemDark: 0xc4bade, gill: 0x8a80c8, spore: 0xc8f08c } },
    ],
  },
  // F1-14: it burns and is weak to ice, so every look keeps its flame and stays warm
  imp: {
    word: n('อิมป์', 'Imp'),
    looks: [
      { name: own('imp'), zone: 0, pal: { light: 0xffc49a, base: 0xe8875c, dark: 0xa84a32, horn: 0xffe3a3, hornDark: 0xc8a060, wing: 0x7a3456, wingLight: 0xa64a6e, flame: 0xffb347, core: 0xfff1b0, glow: 0xff8a3a } },
      { name: n('อิมป์หินไฟ', 'Cinder Imp'), zone: 1, extra: 'cracks', pal: { light: 0xc2b0b8, base: 0x8c7a86, dark: 0x564656, horn: 0xe8875c, hornDark: 0xa84a32, wing: 0x4a2030, wingLight: 0x8a3a3a, flame: 0xff8a3a, core: 0xffe08a, glow: 0xff6a2a } },
      { name: n('อิมป์โคมไฟ', 'Lantern Imp'), zone: 2, extra: 'lantern', pal: { light: 0xfff0b8, base: 0xf2c04e, dark: 0xb07a26, horn: 0xd8483e, hornDark: 0x8c2a2e, wing: 0x8c2a2e, wingLight: 0xd8483e, flame: 0xffc64a, core: 0xfff6cc, glow: 0xffa83a } },
      { name: n('อิมป์ทับทิม', 'Ruby Imp'), extra: 'gem', pal: { light: 0xff9a9a, base: 0xd23a52, dark: 0x7e1c38, horn: 0xfff4e4, hornDark: 0xd8b8a0, wing: 0x4a1a4a, wingLight: 0x7c2f72, flame: 0xff7a6a, core: 0xffe0c0, glow: 0xff4a4a } },
    ],
  },
  // F6-19
  boneknight: {
    word: n('อัศวินกระดูก', 'Bone Knight'),
    looks: [
      { name: own('boneknight'), zone: 1, pal: { base: 0xe8e2d0, dark: 0xb8ae96, iron: 0x8a87a0, ironDark: 0x5a566e, ironLight: 0xc4c2d6, plume: 0xb084e0, plumeDark: 0x7a52b0, field: 0x5a3f8a, gold: 0xffd572, blade: 0xdde4f2, eye: 0x9cecff } },
      { name: n('อัศวินกระดูกวิญญาณ', 'Spirit Bone Knight'), zone: 2, extra: 'soul', pal: { base: 0xd4f2e2, dark: 0x92c4ae, iron: 0x3f8f86, ironDark: 0x235a58, ironLight: 0x86d6c6, plume: 0x7dffd0, plumeDark: 0x2f9e86, field: 0x1d5a5c, gold: 0xb8ffe0, blade: 0xd6fff2, eye: 0x7dffc0 } },
      { name: n('อัศวินกระดูกเงิน', 'Silver Bone Knight'), zone: 3, extra: 'crystals', pal: { base: 0xf4f6ff, dark: 0xbcc4e0, iron: 0xd4dcf2, ironDark: 0x8a96bc, ironLight: 0xffffff, plume: 0xa8d0ff, plumeDark: 0x5a86c8, field: 0x2a4a9a, gold: 0xfff0b8, blade: 0xffffff, eye: 0xffd572 } },
      { name: n('อัศวินกระดูกสนิม', 'Rusty Bone Knight'), extra: 'rust', pal: { base: 0xdcc8a0, dark: 0xa48c62, iron: 0xa86a48, ironDark: 0x6a3c2a, ironLight: 0xd29a70, plume: 0xd86a5a, plumeDark: 0x943a36, field: 0x7a2a34, gold: 0xc89a5a, blade: 0xd8b294, eye: 0xffb35c } },
    ],
  },
  // F11-19: weak to burn, resists ice: cold in every look
  wisp: {
    word: n('ภูต', 'Wisp'),
    looks: [
      { name: own('wisp'), zone: 2, pal: { light: 0xffffff, base: 0xbfe8f7, mid: 0x9fd8ef, dark: 0x5aa0c8, crest: 0xffffff, shard: 0xd8f4ff, shardDark: 0x7ac0e0, aura: 0x9fe6ff, eye: 0x1f3a6a } },
      { name: n('ภูตหมอก', 'Mist Wisp'), zone: 2, extra: 'swirl', pal: { light: 0xffffff, base: 0xcfcbe6, mid: 0xb6b0d8, dark: 0x7c74a8, crest: 0xf4f0ff, shard: 0xe6e2f6, shardDark: 0xa29ac8, aura: 0xc8c2f0, eye: 0x33285e } },
      { name: n('ภูตหิมะ', 'Snow Wisp'), zone: 3, extra: 'snowcap', pal: { light: 0xa8ccff, base: 0x5f93ea, mid: 0x5a8ae0, dark: 0x2c4fa4, crest: 0xffffff, shard: 0xffffff, shardDark: 0x9cb8e8, aura: 0x6fa0ff, eye: 0x10204e } },
      { name: n('ภูตแสงเหนือ', 'Aurora Wisp'), zone: 3, extra: 'star', pal: { light: 0xf0fff8, base: 0x86ecc8, mid: 0x9a8cf0, dark: 0x6a58cc, crest: 0xd8c8ff, shard: 0xc8b4ff, shardDark: 0x7a62d0, aura: 0x6fe8c8, eye: 0x1c2a5e } },
    ],
  },
  // F11-19: weak to poison (violet in the game), so no look wears violet
  thornbeast: {
    word: n('อสูรหนาม', 'Beast'),
    looks: [
      { name: own('thornbeast'), zone: 2, pal: { light: 0xc0e0a0, base: 0x7fae6b, dark: 0x4a7a40, muzzle: 0xf4e6c8, muzzleDark: 0xcdb894, spike: 0x3f6a3a, tip: 0xe8f0c0, petal: 0xffb3c7, gold: 0xffd572 } },
      { name: n('อสูรหนามกุหลาบ', 'Rose Beast'), zone: 2, extra: 'rose', pal: { light: 0xf6c2b4, base: 0xd07a74, dark: 0x8a4048, muzzle: 0xffeadc, muzzleDark: 0xe0b8a4, spike: 0x4f7a44, tip: 0xff9aa8, petal: 0xe8455e, gold: 0x9e2440 } },
      { name: n('อสูรหนามจันทร์', 'Moonlit Beast'), zone: 3, extra: 'moon', pal: { light: 0xa8c4ec, base: 0x5f86c4, dark: 0x34508c, muzzle: 0xeef2ff, muzzleDark: 0xb8c4e4, spike: 0x263a72, tip: 0xffe3a3, petal: 0xfff6dc, gold: 0xffd572 } },
      { name: n('อสูรหนามมุก', 'Pearl Beast'), zone: 3, extra: 'pearls', pal: { light: 0xffffff, base: 0xeee0cc, dark: 0xb89c80, muzzle: 0xfffaf2, muzzleDark: 0xe0cdb8, spike: 0xc8a46a, tip: 0xfff6dc, petal: 0xffffff, gold: 0xffd9c8 } },
    ],
  },
};

/** what the helper needs to know of a tower: today's floors, or the floors a climb's log holds (it starts at F1) */
export type TowerFloors = readonly { n: number; monster: string }[];
/** one look of one monster, ready to name and to paint */
export interface MobLook {
  id: string;
  /** which look (0 = the monster's own; a boss has only that) */
  v: number;
  name: Text;
  /** the family word (common monsters only) */
  family: Text | null;
}

const isMob = (id: string): id is MobId => Object.hasOwn(LOOKS, id);
/** one look by its number */
export function lookAt(id: string, v: number): MobLook {
  if (!isMob(id)) return { id, v: 0, name: MONSTERS_BY_ID[id]?.name ?? n(id, id), family: null };
  return { id, v, name: LOOKS[id].looks[v].name, family: LOOKS[id].word };
}
const zoneAt = (floor: number) => Math.floor((floor - 1) / 5);

/**
 * The look a monster wears on a floor of this tower. Each meeting, from F1 up, takes the first look not met yet: the
 * zone's own looks, then the spare, then the others; once all four were met, the one met longest ago. Only the floors
 * below count, so a climb's log (the bottom of the tower) and the whole tower give the same look.
 */
export function mobLook(id: string, floor: number, tower: TowerFloors): MobLook {
  if (!isMob(id)) return lookAt(id, 0);
  const looks = LOOKS[id].looks;
  /** the floor each look was last met on (0 = not yet) */
  const met = [0, 0, 0, 0];
  const pick = (f: number) => {
    const rank = (v: number) => (looks[v].zone === zoneAt(f) ? 0 : looks[v].zone === undefined ? 1 : 2);
    return [0, 1, 2, 3].sort((a, b) => met[a] - met[b] || rank(a) - rank(b) || a - b)[0];
  };
  const below = tower.filter((f) => f.monster === id && f.n < floor).sort((a, b) => a.n - b.n);
  for (const f of below) met[pick(f.n)] = f.n;
  return lookAt(id, pick(floor));
}
