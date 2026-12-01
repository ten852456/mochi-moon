// The story (docs/design/STORY.md): the prologue shown once before the guided tutorial, and the four Tower zone intros
// shown the first time a climb reaches F1, F6, F11 and F16. Words live here and, for the narration, in
// tools/assets/story-voice-lines.json (tests/story-check.ts keeps the two the same).
// Display only: nothing here touches a fight, a run or the town.

/** where the camera looks at the start or end of a panel: shift in % of the stage, scale */
export interface Cam {
  x: number;
  y: number;
  s: number;
}
export type StoryFx = 'lanterns' | 'embers' | 'petals' | 'stars' | 'dust' | 'wisps' | 'goo' | 'sparks';

export interface Panel {
  id: string;
  /** image file in assets/img/story/ (webp) */
  img: string;
  th: string;
  en: string;
  /** narration clip assets/voice/<th|en>/story/<voice>.ogg|mp3 (missing = silent, subtitles only) */
  voice: string;
  /** how long the panel stays before moving on by itself */
  ms: number;
  cam: [Cam, Cam];
  /** a light particle layer that drifts against the camera (dropped on the low tier and with reduced motion) */
  fx?: StoryFx;
  /** colour of the soft glow layer that breathes over the image */
  glow?: string;
}

export interface Zone extends Panel {
  /** the first floor of the zone: its intro plays when a climb first reaches it */
  floor: number;
  /** boss monster id in src/sim/monsters.ts (its name is shown from there) */
  boss: string;
  /** the floor that boss stands on */
  bossFloor: number;
  name: { th: string; en: string };
  /** the tag line under the zone name */
  tag: { th: string; en: string };
  accent: string;
}

const cam = (x: number, y: number, s: number): Cam => ({ x, y, s });

export const PROLOGUE: Panel[] = [
  {
    id: 'festival',
    img: 'story-festival',
    th: 'กาลครั้งหนึ่ง เมืองเทศกาลจันทร์สว่างไสวทุกค่ำคืน มีโคมนับพันดวง และกระต่ายจันทร์ตำโมจิไม่เคยหยุด',
    en: 'Long ago, the moon-festival town glowed every night: a thousand lanterns, and the Moon Rabbit pounding mochi without end.',
    voice: 'p1_festival',
    ms: 7600,
    cam: [cam(-4, 2, 1.18), cam(4, -1, 1.08)],
    fx: 'lanterns',
    glow: '#ffd572',
  },
  {
    id: 'eclipse',
    img: 'story-eclipse',
    th: 'จนคืนหนึ่ง คราสมืดกลืนดวงจันทร์ ลมเย็นพัดโคมดับไปทีละดวง',
    en: 'Then one night, the Dark Eclipse swallowed the moon, and a cold wind blew the lanterns out one by one.',
    voice: 'p2_eclipse',
    ms: 7000,
    cam: [cam(0, 3, 1.06), cam(0, -3, 1.22)],
    fx: 'embers',
    glow: '#7a4fd6',
  },
  {
    id: 'ruins',
    img: 'story-ruins',
    th: 'พอรุ่งเช้า เมืองเหลือแต่ซาก ลานตัดไม้ เหมือง และศาลเจ้าพังหมด',
    en: 'By morning the town lay in ruins: the lumber yard, the mine and the shrine, all broken.',
    voice: 'p3_ruins',
    ms: 7000,
    cam: [cam(5, 0, 1.16), cam(-5, 1, 1.16)],
    fx: 'dust',
  },
  {
    id: 'heroes',
    img: 'story-heroes',
    th: 'แต่ฮีโร่โมจิไม่ยอมแพ้ พวกเขาสัญญาว่าจะนำแสงจันทร์กลับมา',
    en: 'But the mochi heroes did not give up. They swore to bring the moonlight back.',
    voice: 'p4_heroes',
    ms: 7000,
    cam: [cam(0, -4, 1.04), cam(0, 2, 1.2)],
    fx: 'sparks',
    glow: '#ffe3a3',
  },
  {
    id: 'rebuild',
    img: 'story-rebuild',
    th: 'กลางวัน พวกเขาช่วยกันซ่อมเมือง ด้วยไม้ แร่ และคริสตัล',
    en: 'By day they rebuild the town together, with wood, ore and crystal.',
    voice: 'p5_rebuild',
    ms: 7000,
    cam: [cam(-5, 1, 1.14), cam(5, -1, 1.14)],
    fx: 'dust',
  },
  {
    id: 'arena',
    img: 'story-arena',
    th: 'กลางคืน พวกเขาประลองกันในสนามประลองใต้แสงจันทร์ เพื่อพิสูจน์ฝีมือให้ดวงจันทร์เห็น',
    en: 'By night they fight in the Moon Arena, to prove their strength to the Moon.',
    voice: 'p6_arena',
    ms: 7400,
    cam: [cam(0, 2, 1.08), cam(0, 0, 1.24)],
    fx: 'sparks',
    glow: '#ffb3c7',
  },
  {
    id: 'tower',
    img: 'story-tower',
    th: 'และบนยอดหอเวท แสงจันทร์ที่ถูกขโมยไปยังรออยู่ ต้องปีนผ่านมอนสเตอร์ทีละชั้น',
    en: 'And at the top of the Tower, the stolen moonlight waits, past monsters floor by floor.',
    voice: 'p7_tower',
    ms: 7400,
    cam: [cam(0, 6, 1.18), cam(0, -6, 1.18)],
    fx: 'wisps',
    glow: '#9ccbff',
  },
  {
    id: 'hope',
    img: 'story-hope',
    th: 'ทุกท้ายซีซั่น เงามืดจะกลับมาอีก แต่ถ้าทั้งเมืองช่วยกัน แสงจันทร์จะไม่มีวันดับ ถึงตาคุณแล้ว!',
    en: 'Each season the darkness returns, but when the whole town stands together, the moon never goes out. Your turn!',
    voice: 'p8_hope',
    ms: 8600,
    cam: [cam(0, 0, 1.22), cam(0, -2, 1.04)],
    fx: 'lanterns',
    glow: '#ffd572',
  },
];

export const ZONES: Zone[] = [
  {
    id: 'garden',
    floor: 1,
    boss: 'bigslime',
    bossFloor: 5,
    img: 'zone-garden',
    name: { th: 'สวนเมือกจันทร์', en: 'Moon Slime Garden' },
    tag: { th: 'ชั้น 1–5', en: 'Floors 1–5' },
    th: 'ก้าวเข้าสู่สวนเมือกจันทร์... ที่ที่แม่สไลม์ยักษ์ครองบัลลังก์ด้วยความหนึบไร้เทียมทาน!',
    en: 'Step into the Moon Slime Garden... where Big Mama Slime rules with an unstoppable wobble!',
    voice: 'z1_garden',
    ms: 6000,
    cam: [cam(0, 3, 1.04), cam(0, -1, 1.18)],
    fx: 'goo',
    glow: '#a6eaa0',
    accent: '#8fe08a',
  },
  {
    id: 'gate',
    floor: 6,
    boss: 'golem',
    bossFloor: 10,
    img: 'zone-gate',
    name: { th: 'ประตูหินผา', en: 'Cliffstone Gate' },
    tag: { th: 'ชั้น 6–10', en: 'Floors 6–10' },
    th: 'พันปีแล้วที่โกเลมเฝ้าประตูไม่เคยให้ใครผ่าน... จนถึงวันนี้!',
    en: 'For a thousand years the Gate Golem has let no one pass... until today!',
    voice: 'z2_gate',
    ms: 6000,
    cam: [cam(0, -3, 1.2), cam(0, 2, 1.06)],
    fx: 'dust',
    glow: '#7fe3ff',
    accent: '#9ce8ff',
  },
  {
    id: 'lanterns',
    floor: 11,
    boss: 'wraith',
    bossFloor: 15,
    img: 'zone-lanterns',
    name: { th: 'หอโคมวิญญาณ', en: 'Spirit Lantern Hall' },
    tag: { th: 'ชั้น 11–15', en: 'Floors 11–15' },
    th: 'โคมทุกดวงที่นี่จำฮีโร่ที่ล้มได้ทุกคน... และวิญญาณตะเกียงกำลังรอดวงต่อไป',
    en: 'Every lantern here remembers a fallen hero... and the Lantern Wraith wants one more.',
    voice: 'z3_lanterns',
    ms: 6000,
    cam: [cam(-3, 2, 1.1), cam(3, -2, 1.22)],
    fx: 'wisps',
    glow: '#ff6a5a',
    accent: '#ffb07a',
  },
  {
    id: 'summit',
    floor: 16,
    boss: 'hydra',
    bossFloor: 20,
    img: 'zone-summit',
    name: { th: 'ยอดจันทรา', en: 'Moon Summit' },
    tag: { th: 'ชั้น 16–20 · ชั้นสุดท้าย', en: 'Floors 16–20 · the last' },
    th: 'ยอดสุดของหอเวท แสงจันทร์ที่ถูกขโมยขดอยู่ในสามหัวของไฮดราจันทรา จงนำมันกลับคืนมา!',
    en: 'The top of the Tower. The stolen moonlight lies coiled in the three heads of the Moon Hydra. Take it back!',
    voice: 'z4_summit',
    ms: 6600,
    cam: [cam(0, 5, 1.24), cam(0, -2, 1.06)],
    fx: 'stars',
    glow: '#9ccbff',
    accent: '#ffe3a3',
  },
];

/** the zone a climb enters on floor n (only the first floor of a zone has an intro) */
export const zoneStartingAt = (n: number) => ZONES.find((z) => z.floor === n);
