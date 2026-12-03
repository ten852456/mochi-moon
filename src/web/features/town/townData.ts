// Landmarks in the town. pos = the plot's centre tile on the isometric map (townIso.ts: tile (0, 0) is the plaza).
// open = has a working screen in this POC; the rest describe what the vision doc plans.
export interface BuildingInfo {
  id: string;
  name: string;
  /** isometric town: the plot's centre tile [gx, gy]; each plot is the 3×3 tiles round it */
  pos: [number, number];
  open: boolean;
  desc: string;
  future?: string;
}



export const BUILDINGS: BuildingInfo[] = [
  {
    id: 'mine', name: 'เหมือง', pos: [-4, 0], open: true,
    desc: 'ส่งฮีโร่ว่างมาขุดแร่ ผลิตต่อแม้ปิดเกม · แร่ใช้ทำตั๋ว อัปเกรดเมือง และเติมอนุสาวรีย์',
  },
  {
    id: 'shrine', name: 'ศาลเจ้า', pos: [-3, -3], open: true,
    desc: 'ฮีโร่ว่างมาภาวนาจนได้คริสตัลจันทร์ (ทุก 12 ชม.) · คริสตัลใช้ปลดล็อกฮีโร่และอัปเกรดขั้นสูง',
  },
  {
    id: 'lumber', name: 'ลานตัดไม้', pos: [0, -4], open: true,
    desc: 'ส่งฮีโร่ว่างมาตัดไม้ ผลิตต่อแม้ปิดเกม · ไม้ใช้ทำตั๋ว อัปเกรดเมือง และเติมอนุสาวรีย์',
  },
  {
    id: 'tower', name: 'หอเวท', pos: [-1, 3], open: true,
    desc: 'ปีนหอ 20 ชั้นด้วยทีม 3 ตัวจากสมุดฮีโร่ ตรา อุปกรณ์ และของใช้ทำงานที่นี่เท่านั้น ไม่เข้าสนามประลอง',
  },
  {
    id: 'hall', name: 'หอฮีโร่', pos: [-5, 3], open: true,
    desc: 'ที่พักของฮีโร่ทุกตัวในคลัง ฮีโร่ตัวเดียวกันแรงเท่ากันทุกคน · ดูโปรไฟล์ ผงดาว และประวัติรอบที่เล่นของคุณได้ที่นี่',
  },
  {
    id: 'board', name: 'ป้ายประกาศ', pos: [3, -5], open: true,
    desc: 'กระดานผู้นำของนักสู้โมจิ ทั้งซีซั่นและวันนี้ · เร็วๆ นี้: คำสั่งประจำวันจากผู้ปกครอง arena',
    future: 'กฎประจำวันที่หมุนเวียน 20–30 แบบ เปลี่ยนว่าฮีโร่และแนว build ไหนเด่นในวันนั้น',
  },
  {
    id: 'market', name: 'ตลาด', pos: [3, -1], open: true,
    desc: 'ตลาดหินจันทร์ (รอบทดสอบ): ซื้อขายหินจันทร์ อุปกรณ์ และตราที่ขายได้กับผู้เล่นอื่นด้วยเงินทดสอบ',
  },
  {
    id: 'arena', name: 'สนามประลอง', pos: [3, 3], open: true,
    desc: 'ทางเดียวที่จะได้ของจากผู้ปกครอง ชนะ 10 ครั้งก่อนเลือดหมด',
  },
  {
    id: 'hatch', name: 'ห้องฟักไข่', pos: [-1, 7], open: true,
    desc: 'ลากไข่งานใส่เครื่องฟักแล้วรอเวลา · ข้างในมีชิ้นส่วนชุดของฮีโร่',
  },
  {
    id: 'wardrobe', name: 'ห้องเปลี่ยนชุด', pos: [7, -1], open: true,
    desc: 'ลองชุดให้ฮีโร่ของคุณหน้ากระจก · เพื่อความสวยเท่านั้น ไม่มีผลกับการต่อสู้',
  },
];

export const BUILDING_BY_ID: Record<string, BuildingInfo> = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));
