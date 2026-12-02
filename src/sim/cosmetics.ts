// Hero cosmetics (design: claude.ai doc "Mochi Moon: Cosmetics and Eggs", owner decisions 2026-12-02).
// Looks only: nothing here is read by a fight, a run or the Tower engine. The work egg (farm.ts) drops a part in one
// colour; a hero the player owns wears parts in the Dressing Room for stardust. Every part comes in 16 colours and
// each colour is its own drop with its own rarity. The class's signature parts (headgear, weapon and, for some
// classes, more) keep their shape; only their colour changes. The art for every id lives in src/web/art/.

export type CosSlot = 'outfit' | 'back' | 'charm' | 'face' | 'ears' | 'fur' | 'aura' | 'headgear' | 'weapon';
export const COS_SLOTS: CosSlot[] = ['outfit', 'back', 'charm', 'face', 'ears', 'fur', 'aura', 'headgear', 'weapon'];
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary'];

/** colours per part; colour n (1..16) has the rarity COLOUR_RARITY[n - 1] [I] */
export const COLOURS = 16;
export const COLOUR_RARITY: Rarity[] = [
  'common', 'common', 'common', 'common', 'common', 'common', 'common',
  'rare', 'rare', 'rare', 'rare', 'rare',
  'epic', 'epic', 'epic',
  'legendary',
];

export interface CosPart {
  id: string;
  slot: CosSlot;
  th: string;
  en: string;
  /** set on a class part: that hero's signature part (shape fixed, colours only; colour 1 is owned by everyone) */
  cls?: string;
}

/** Parts the egg drops; any owned hero may wear one in a slot its class does not lock. */
export const PARTS: CosPart[] = [
  { id: 'tunic', slot: 'outfit', th: 'เสื้อทูนิก', en: 'Tunic' },
  { id: 'robe', slot: 'outfit', th: 'ชุดคลุม', en: 'Robe' },
  { id: 'plate', slot: 'outfit', th: 'เกราะอก', en: 'Breastplate' },
  { id: 'vest', slot: 'outfit', th: 'เสื้อกั๊ก', en: 'Vest' },
  { id: 'scarf', slot: 'outfit', th: 'ผ้าพันคอ', en: 'Scarf coat' },
  { id: 'strap', slot: 'outfit', th: 'สายคาดนักรบ', en: 'Battle strap' },
  { id: 'bellcollar', slot: 'outfit', th: 'ปลอกคอกระดิ่ง', en: 'Bell collar' },
  { id: 'kimono', slot: 'outfit', th: 'กิโมโน', en: 'Kimono' },
  { id: 'hoodie', slot: 'outfit', th: 'เสื้อฮู้ด', en: 'Hoodie' },
  { id: 'cape', slot: 'back', th: 'ผ้าคลุมหลัง', en: 'Cape' },
  { id: 'wings', slot: 'back', th: 'ปีกนางฟ้า', en: 'Fairy wings' },
  { id: 'bow', slot: 'back', th: 'โบว์ใหญ่', en: 'Big bow' },
  { id: 'orb', slot: 'charm', th: 'ลูกแก้ว', en: 'Orb' },
  { id: 'lantern', slot: 'charm', th: 'โคมไฟ', en: 'Lantern' },
  { id: 'flower', slot: 'charm', th: 'ดอกไม้', en: 'Flower' },
  { id: 'face_sleepy', slot: 'face', th: 'หน้าง่วง', en: 'Sleepy smile' },
  { id: 'face_sparkle', slot: 'face', th: 'ตาวิบวับ', en: 'Sparkle grin' },
  { id: 'face_happy', slot: 'face', th: 'ยิ้มแมว', en: 'Happy cat' },
  { id: 'face_brave', slot: 'face', th: 'หน้าเท่', en: 'Brave fang' },
  { id: 'face_dot', slot: 'face', th: 'ตากลมแป๋ว', en: 'Button eyes' },
  { id: 'bunny', slot: 'ears', th: 'หูกระต่าย', en: 'Bunny ears' },
  { id: 'perky', slot: 'ears', th: 'หูตั้ง', en: 'Perky ears' },
  { id: 'tipped', slot: 'ears', th: 'หูพับปลาย', en: 'Tipped ears' },
  { id: 'floppy', slot: 'ears', th: 'หูตก', en: 'Floppy ears' },
  { id: 'fox', slot: 'ears', th: 'หูจิ้งจอก', en: 'Fox ears' },
  { id: 'fur', slot: 'fur', th: 'สีขน', en: 'Fur' },
  { id: 'sparkles', slot: 'aura', th: 'ประกายดาว', en: 'Sparkles' },
  { id: 'embers', slot: 'aura', th: 'ประกายไฟ', en: 'Embers' },
  { id: 'frost', slot: 'aura', th: 'เกล็ดน้ำแข็ง', en: 'Frost' },
  { id: 'coins', slot: 'aura', th: 'เหรียญทอง', en: 'Coins' },
  { id: 'shine', slot: 'aura', th: 'แสงวิบวับ', en: 'Shine' },
  { id: 'petals', slot: 'aura', th: 'กลีบซากุระ', en: 'Petals' },
];

/**
 * Slots each class keeps for its signature parts (owner 2026-12-02: headgear and weapon for every class, more where the
 * class needs it). Matches each class's iconic parts in src/web/art/chibi.ts (tests/cosmetics-check.ts compares them).
 */
export const CLASS_LOCKS: Record<string, CosSlot[]> = {
  knight: ['headgear', 'weapon', 'charm'],
  thornguard: ['headgear', 'weapon', 'charm', 'back'],
  assassin: ['headgear', 'weapon', 'charm'],
  duelist: ['headgear', 'weapon', 'back'],
  berserker: ['headgear', 'weapon'],
  pyro: ['headgear', 'weapon', 'charm'],
  witch: ['headgear', 'weapon', 'back'],
  luckycat: ['headgear', 'weapon', 'ears', 'charm'],
  sage: ['headgear', 'weapon', 'ears', 'back'],
  chrono: ['headgear', 'weapon', 'back'],
};
/** heroes whose headgear slot is bare: it stays locked, but there is nothing to colour */
export const BARE: Partial<Record<string, CosSlot[]>> = { luckycat: ['headgear'], sage: ['ears'] };

const SLOT_TH: Record<CosSlot, [string, string]> = {
  outfit: ['ชุด', 'Outfit'], back: ['ด้านหลัง', 'Back'], charm: ['ของถือ', 'Charm'], face: ['หน้า', 'Face'], ears: ['หู', 'Ears'],
  fur: ['สีขน', 'Fur'], aura: ['ออร่า', 'Aura'], headgear: ['หมวก', 'Headgear'], weapon: ['อาวุธ', 'Weapon'],
};
export const slotName = (s: CosSlot) => SLOT_TH[s];

export const classPartId = (hero: string, slot: CosSlot) => `cls_${hero}_${slot}`;
/** class parts: one per hero per locked slot that has something to colour */
export const CLASS_PARTS: CosPart[] = Object.entries(CLASS_LOCKS).flatMap(([hero, slots]) =>
  slots
    .filter((s) => !BARE[hero]?.includes(s))
    .map((slot) => ({ id: classPartId(hero, slot), slot, cls: hero, th: `${SLOT_TH[slot][0]}ประจำคลาส`, en: `Class ${SLOT_TH[slot][1].toLowerCase()}` })),
);
const BY_ID: Record<string, CosPart> = Object.fromEntries([...PARTS, ...CLASS_PARTS].map((p) => [p.id, p]));
export const partById = (id: string): CosPart | undefined => (Object.hasOwn(BY_ID, id) ? BY_ID[id] : undefined);

/** a variant = one part in one colour: "kimono#7" */
export const variantId = (part: string, n: number) => `${part}#${n}`;
export function parseVariant(id: unknown): { part: CosPart; n: number } | null {
  if (typeof id !== 'string') return null;
  const m = /^([a-z_]{1,40})#(\d{1,2})$/.exec(id);
  if (!m) return null;
  const part = partById(m[1]);
  const n = Number(m[2]);
  return part && n >= 1 && n <= COLOURS ? { part, n } : null;
}
export const rarityOf = (n: number): Rarity => COLOUR_RARITY[n - 1];

/** colour 1 of a class part is the class colour: everyone has it */
export const owns = (cosmetics: readonly string[], id: string) => {
  const v = parseVariant(id);
  return !!v && ((!!v.part.cls && v.n === 1) || cosmetics.includes(id));
};

/** May `hero` wear this variant in `slot`? (ownership is checked apart) */
export function fits(hero: string, slot: CosSlot, id: string): boolean {
  const v = parseVariant(id);
  if (!v || v.part.slot !== slot || !Object.hasOwn(CLASS_LOCKS, hero)) return false;
  const locked = CLASS_LOCKS[hero].includes(slot);
  return locked ? v.part.cls === hero : !v.part.cls;
}

/** What a hero wears: slot → variant id. A missing slot = the class default. */
export type Wear = Partial<Record<CosSlot, string>>;

/** Stardust for saving a look [I]: a slot whose part changes, a slot whose colour changes. */
export const WEAR_COST = { part: 30, colour: 10 };
export function wearCost(before: Wear, after: Wear): number {
  let n = 0;
  for (const s of COS_SLOTS) {
    const a = before[s] ? parseVariant(before[s]) : null;
    const b = after[s] ? parseVariant(after[s]) : null;
    // a class part in colour 1 is the class default
    const pa = a && !(a.part.cls && a.n === 1) ? a : null;
    const pb = b && !(b.part.cls && b.n === 1) ? b : null;
    if ((pa?.part.id ?? '') !== (pb?.part.id ?? '')) n += pa?.part.cls || pb?.part.cls ? WEAR_COST.colour : WEAR_COST.part;
    else if (pa && pb && pa.n !== pb.n) n += WEAR_COST.colour;
  }
  return n;
}

// ---------- the work egg ----------

/** Egg types: the arena's 3-win and 10-win eggs, and the Tower's eggs (a monster or a boss dropped it). */
export type EggKind = 3 | 10 | 'tower' | 'boss';
export const EGG_KINDS: EggKind[] = [3, 10, 'tower', 'boss'];
/** rarity odds by egg type [I] */
export const EGG_TABLE: Record<EggKind, Record<Rarity, number>> = {
  3: { common: 0.7, rare: 0.25, epic: 0.05, legendary: 0 },
  10: { common: 0.4, rare: 0.4, epic: 0.16, legendary: 0.04 },
  tower: { common: 0.5, rare: 0.35, epic: 0.13, legendary: 0.02 },
  boss: { common: 0.2, rare: 0.4, epic: 0.3, legendary: 0.1 },
};
/**
 * Tower drops (owner 2026-12-02): every floor a counted climb clears may drop an egg: a Tower egg from a monster,
 * a Boss egg from a boss (F5 / F10 / F15 / F20). The chance grows with the floor and stops at 25%. [I]
 */
export const TOWER_DROP_MAX = 0.25;
export const towerDropChance = (floor: number, boss: boolean) => Math.min(TOWER_DROP_MAX, (boss ? 0.05 : 0.01) + 0.01 * floor);
/** Epic or better by this egg without one; Legendary by this egg without one */
export const PITY_EPIC = 10;
export const PITY_LEGEND = 40;
/** a variant already owned turns into stardust [I] */
export const DUPE_STARDUST: Record<Rarity, number> = { common: 20, rare: 60, epic: 150, legendary: 400 };

/** Everything an egg can give a player who owns these heroes: every part's colours, and the class parts of owned heroes (colour 1 excluded). */
export function eggPool(owned: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of PARTS) for (let n = 1; n <= COLOURS; n++) out.push(variantId(p.id, n));
  for (const p of CLASS_PARTS) if (owned.includes(p.cls!)) for (let n = 2; n <= COLOURS; n++) out.push(variantId(p.id, n));
  return out;
}
