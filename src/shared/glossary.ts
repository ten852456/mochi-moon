// Glossary (v5.1 build plan task 15, "one noun, one thing"): every word a player meets, said once, in Thai and English.
// `s1` marks the words of session 1 (the first-steps path); the design target is 12 or fewer
// (tests/glossary-check.ts). Later words are revealed with the building that uses them.
export interface Term {
  id: string;
  th: string;
  en: string;
  defTh: string;
  defEn: string;
  /** met in session 1 (town → first runs → first Seal → the 1-floor Tower taster) */
  s1?: true;
}

export const GLOSSARY: Term[] = [
  { id: 'hero', th: 'ฮีโร่', en: 'Hero', defTh: 'ตัวละครที่คุณเลือกเล่นในสนามประลอง และส่งไปทำงานในเมือง', defEn: 'The character you play in the Arena and send to work in town', s1: true },
  { id: 'skill', th: 'skill', en: 'Skill', defTh: 'การ์ดที่ซื้อในร้านระหว่างรอบ ตอนสู้ทำงานเองตามเวลา', defEn: 'A card you buy in the shop during a run; in a fight it fires on its own timer', s1: true },
  { id: 'arena', th: 'สนามประลอง', en: 'Arena', defTh: 'ที่เล่นรอบ: ชนะ 10 ครั้งก่อนเลือดหมด ทุกคนเท่ากัน ของนอกรอบไม่เข้ามา', defEn: 'Where runs are played: win 10 fights before your HP runs out; equal for everyone, nothing from outside a run enters', s1: true },
  { id: 'ticket', th: 'ตั๋ว', en: 'Ticket', defTh: 'ใช้เล่นแรงค์ ฟรีวันละ 1 ใบ ทำเพิ่มจากไม้ได้', defEn: 'Pays for a Ranked run; 1 free a day, more are made from wood', s1: true },
  { id: 'wood', th: 'ไม้', en: 'Wood', defTh: 'ได้จากลานตัดไม้ ใช้อัปเกรดเมือง ทำตั๋วและของใช้', defEn: 'From the lumber yard; pays for upgrades, tickets and supplies', s1: true },
  { id: 'ore', th: 'แร่', en: 'Ore', defTh: 'ได้จากเหมืองและหอเวท ใช้อัปเกรดและทำ Kit', defEn: 'From the mine and the Tower; pays for upgrades and Kit', s1: true },
  { id: 'crystal', th: 'คริสตัล', en: 'Crystal', defTh: 'ของหายากจากศาลเจ้า ใช้รับฮีโร่ ตรา C และ Crack', defEn: 'The scarce one, from the shrine; pays for heroes, C Seals and Crack', s1: true },
  { id: 'stardust', th: 'ผงดาว', en: 'Stardust', defTh: 'ได้จากจบรอบ ใช้รับตราและรับฮีโร่ใหม่ ขายไม่ได้', defEn: 'Earned by finishing runs; pays for Seals and new heroes; cannot be sold', s1: true },
  { id: 'seal', th: 'ตรา', en: 'Seal', defTh: 'ได้จากรอบที่ชนะ 3+ ใส่ให้ฮีโร่ 1 ตัว ทำงานในหอเวทเท่านั้น', defEn: 'Earned by a run with 3+ wins; one per hero; works only in the Tower', s1: true },
  { id: 'book', th: 'สมุดฮีโร่', en: 'Hero Book', defTh: 'เก็บ build ที่ดีที่สุดของฮีโร่แต่ละตัว ใช้เป็นทีมในหอเวท', defEn: 'Keeps the best build of each hero: your Tower team', s1: true },
  { id: 'tower', th: 'หอเวท', en: 'Tower', defTh: 'ปีน 20 ชั้นด้วยทีม 3 ตัว ตรา Kit และของใช้ทำงานที่นี่', defEn: 'Climb 20 floors with a team of 3; Seals, Kit and supplies work here', s1: true },
  { id: 'kit', th: 'Kit', en: 'Kit', defTh: 'ของที่ทำในโรงช่าง เพิ่มเลือดและพลังในหอเวท สึกเมื่อใช้', defEn: 'Made in the Workshop; more HP and damage in the Tower; wears out' },
  { id: 'ration', th: 'ข้าวปั้น', en: 'Ration', defTh: 'ของใช้ในหอเวท ฟื้นเลือดฮีโร่ที่เลือดเหลือน้อย', defEn: 'A Tower supply: heals a hero who is low' },
  { id: 'heart', th: 'หัวใจสำรอง', en: 'Spare Heart', defTh: 'ของใช้ในหอเวท ปลุกฮีโร่ขึ้นมาเมื่อทีมล้มหมด', defEn: 'A Tower supply: brings a hero back when the team falls' },
  { id: 'moonstone', th: 'หินจันทร์', en: 'Moonstone', defTh: 'ได้จากหอเวท F20 สัปดาห์ละไม่เกิน 2 ใช้ Crack ทำให้ตราเรืองแสง และขายในตลาดได้', defEn: 'From Tower F20, at most 2 a week; pays for Crack and a Seal glow, and sells in the market' },
  { id: 'crack', th: 'Crack', en: 'Crack', defTh: 'เพิ่มค่าตรา C ทีละ 1 เห็นโอกาสก่อนจ่าย ถึงค่า 10 เป็น Bright', defEn: 'Raises a C Seal’s roll by 1 at a time, odds shown first; roll 10 makes it Bright' },
  { id: 'market', th: 'ตลาด', en: 'Market', defTh: 'ซื้อขายหินจันทร์ Kit และตราที่ขายได้กับผู้เล่นอื่น (รอบทดสอบใช้เงินทดสอบ)', defEn: 'Trade Moonstone, Kit and tradable Seals with other players (test money in the playtest)' },
];

export const S1_MAX = 12;
