// Release notes and the "new version" notice. The version comes from package.json (vite define __APP_VERSION__);
// the server answers GET /api/version with the version it is running, so an open tab learns about a deploy.
// Add a NOTES entry (newest first) with every version bump: it is what players see in "What's new".
import { L, getLang } from '../../shared/i18n';
import { esc } from '../ui/html';
import { openLayer } from '../ui/layers';

declare const __APP_VERSION__: string;
export const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

export interface Note {
  v: string;
  date: string;
  th: string[];
  en: string[];
}

/** Newest first. Player-facing words only: what changed for them, not how. */
export const NOTES: Note[] = [
  {
    v: '0.0.18',
    date: '2026-12-24',
    th: [
      'อุปกรณ์หอคอยบนเชน (เริ่มซีซัน 10): บอสดรอปอาวุธ ชุดเกราะ และเครื่องราง ใส่ อัปเกรด สุ่มความสามารถใหม่ และซ่อมได้ Kit เดิมกลายเป็นอุปกรณ์',
      'หอคอยยากขึ้นตั้งแต่ชั้น 6 ชั้น 1-5 เหมือนเดิม กระดานหอคอยเริ่มใหม่',
      'ไข่จากรอบที่ชนะ 3 ครั้งฟักใน 15 นาที (เดิม 12 ชั่วโมง)',
      'รอบทั่วไปหรือ Moon Sprint รอบแรกของวันที่ชนะ 3 ครั้งขึ้นไปได้ไข่ 1 ฟอง (บนเชนเริ่มซีซัน 10)',
    ],
    en: [
      'Tower equipment on chain (from season 10): bosses drop weapons, armour and charms to wear, upgrade, reroll and repair. Your old Kits become equipment',
      'The Tower is harder from floor 6; floors 1-5 are the same. Tower boards start fresh',
      'The egg from a 3-win run hatches in 15 minutes (was 12 hours)',
      'The first Casual or Moon Sprint run of the day with 3+ wins gives an egg (on chain from season 10)',
    ],
  },
  {
    v: '0.0.17',
    date: '2026-12-23',
    th: [
      'ผู้เล่นใหม่: ลองสู้กับอัศวินได้เลยก่อนล็อกอิน แล้วเล่นต่อด้วยอีเมล Google หรือ Phantom',
      'ซีซัน 9 บนเชน: ไม่จำกัดจำนวนผู้เล่น คู่ต่อสู้มาจากรอบที่ผู้เล่นจริงไปถึงวันนั้น เจอบอทเฉพาะเมื่อยังไม่มีใครไปถึง',
      'เกมบนเชน: เล่นต่อได้แม้เน็ตช้าหรือหลุด',
      'กระดานผู้นำและโปรไฟล์บนเชนแสดงชื่อผู้เล่น พร้อมผลชนะ แพ้ และวันที่จบ',
      'หอคอยบนเชนให้ผงดาวทุกชั้น และดูรางวัลของแต่ละชั้นได้',
      'กราฟิกระดับต่ำเบาลง และเกมพักเองเมื่อไม่มีใครเล่น',
      'แก้ปัญหา: กดเก็บของหรือซ่อมในเมืองแล้วค้าง ไข่กลับมาในเครื่องฟัก และรอบแรกค้าง',
    ],
    en: [
      'New players: try fights with the Knight before you log in, then play on with email, Google or Phantom',
      'Season 9 on chain: no player limit. You meet runs of real players who reached that day, and a bot only when nobody has yet',
      'On-chain game: keep playing through a slow or dropped connection',
      'On-chain leaderboards and profile show player names, with wins, losses and the day a run ended',
      'The on-chain Tower pays stardust on every floor, and you can see what each floor gives',
      'The low graphics setting is lighter, and the game rests when nobody plays',
      'Fixed: Collect and Repair getting stuck in the town, an egg coming back to its machine, and a stuck first run',
    ],
  },
  {
    v: '0.0.16',
    date: '2026-12-15',
    th: [
      'มือถือและแท็บเล็ต: ตัวหนังสืออ่านง่ายขึ้น ปุ่มใหญ่ขึ้นกดง่าย ทุกหน้าจอพอดีจอแม้จอแคบแค่ 320 px',
      'ร้านค้าบนมือถือ: เลื่อนแถวการ์ดลื่นขึ้น การ์ดเล็กลง เห็นได้หลายใบพร้อมรูป',
      'รายการสกิลบนมือถือ: ลากจากขอบซ้ายเพื่อย้าย ปัดซ้ายเพื่อขาย แตะเพื่อเปิดต้นสกิล',
      'ป้ายแพ้ชนะหลังจบไฟต์เป็นภาพวาดใหม่',
    ],
    en: [
      'Phones and tablets: easier-to-read text, bigger buttons, and every screen fits, even 320 px wide',
      'Phone shop: the card row scrolls smoothly, with smaller cards so you see several at once, pictures included',
      'Phone skill list: drag from the left edge to move, slide left to sell, tap to open the skill tree',
      'New painted win and lose ribbons after a fight',
    ],
  },
  {
    v: '0.0.15',
    date: '2026-12-12',
    th: [
      'ยินดีต้อนรับกลับ: หายไปเกิน 2 ชม. เมืองจะบอกว่าผลิตอะไรไว้ให้ กดปุ่มเดียวเก็บทั้งหมดและรับของขวัญวันนี้',
      'แถบเป้าด้านบนของเมือง: เป้า 1-3 อันที่ใกล้สำเร็จที่สุด (อัปเกรดอาคาร หีบของขวัญ ฮีโร่ตัวใหม่ ไข่) กดแล้วพาไปที่นั่นเลย · % ฟื้นฟูเมืองอยู่ในปุ่มเล็กข้างๆ',
      'Moon Duel นับวันที่ดวลสะสม ขาดวันไหนก็ไม่เริ่มนับใหม่',
      'รางวัลอีเวนต์วันนี้: รอบทั่วไปหรือ Sprint แรกของวันที่ชนะ 3+ ได้ +20 ผงดาว และตราของอีเวนต์นั้น · ตราสะสมตลอด ไม่รีเซ็ต ครบ 7 แบบได้ฉายา',
      'สัปดาห์แรกของเมือง: หลังก้าวแรกมีเป้า 5 ข้อ ทำครบได้ฉาก "เมืองฟื้นแล้ว!" พร้อมฉายาใหม่ จากนั้นเล่นตามสบาย',
      'ความชำนาญของฮีโร่ได้ ✦ ทุก 10 เลเวล · อาคารหลัง Lv5 บอกว่าอีกกี่เลเวลถึงผลผลิต ×2 และหน้าตาทอง',
    ],
    en: [
      'Welcome back: after 2+ hours away the town tells you what it made for you; one button collects it all and claims today\'s gift',
      'A goal bar on top of the town: the 1-3 goals closest to done (a landmark level, the gift chest, a new hero, an egg), one tap takes you there · the town\'s restore % is the small button beside it',
      'Moon Duel counts your duel days; a missed day never resets it',
      'Daily Event reward: the day\'s first Casual or Sprint run with 3+ wins pays +20 stardust and that event\'s badge · badges never reset, all 7 earn a title',
      'The town\'s first week: after the First steps, 5 goals; finish them for "The town is restored!" and a new title, then play at your own pace',
      'Hero mastery earns a ✦ every 10 levels · landmarks past Lv5 say how many levels to output ×2 and the gold look',
    ],
  },
  {
    v: '0.0.14',
    date: '2026-12-12',
    th: [
      'ร้าน หน้าผลไฟต์ และเมือง ตอบสนองเร็วขึ้นบนมือถือ: กดซื้อ ล็อก สุ่มใหม่ ไม่หน่วง หน้าผลขึ้นไวขึ้น และเมืองที่เปิดทิ้งไว้ทำให้เครื่องทำงานเบาลง',
    ],
    en: [
      'The shop, the fight result and the town respond faster on phones: buying, locking and rerolling feel snappier, the result shows up sooner, and an open town is lighter on your device',
    ],
  },
  {
    v: '0.0.13',
    date: '2026-12-11',
    th: [
      'ไฟต์ลื่นขึ้น โดยเฉพาะบนมือถือ: กระตุกน้อยลงระหว่างสู้ และเครื่องทำงานเบาลง (จอ 120 Hz ขึ้นไปเล่นไฟต์ที่ 60 fps)',
    ],
    en: [
      'Fights run smoother, especially on phones: fewer hitches while fighting and less work for your device (screens at 120 Hz and up play fights at 60 fps)',
    ],
  },
  {
    v: '0.0.12',
    date: '2026-12-11',
    th: [
      'เมืองบนมือถือ: ปุ่มเล่นอยู่ตรงกลางแล้ว และบอกว่าพาไปไหน (สนามประลอง หรือ เล่นต่อ · วันที่ n)',
      'ปุ่มหอคอยกับฮีโร่อยู่สองข้างปุ่มเล่น เห็นชัดและกดง่ายขึ้น',
    ],
    en: [
      'Town on a phone: the Play button now sits in the middle and says where it goes (Arena, or Resume · Day n)',
      'The Tower and Heroes buttons sit on each side of Play, easier to see and tap',
    ],
  },
  {
    v: '0.0.11',
    date: '2026-12-11',
    th: [
      'ปุ่มมุมซ้ายบนพากลับได้ทุกหน้า: ในเมือง โลโก้ Mochi Moon พาไปหน้าแรกของเว็บ · ในร้านและหน้าผลไฟต์ ปุ่ม 🏠 เมือง พากลับเมือง (รอบยังรออยู่ เล่นต่อได้)',
      'ร้านบนมือถือแนวตั้ง: ปุ่มยอมแพ้ไม่ล้นขอบจอแล้ว',
    ],
    en: [
      'The top-left corner takes you back on every screen: in the town the Mochi Moon logo opens the home page · in the shop and after a fight the 🏠 Town button goes to the town (the run waits for you)',
      'Shop on an upright phone: Give up no longer runs off the edge of the screen',
    ],
  },
  {
    v: '0.0.10',
    date: '2026-12-11',
    th: [
      'ของขวัญจันทรา: กดรับของฟรีวันละครั้งในการ์ด "วันนี้" ครบ 7 วันได้หีบใหญ่ มีตั๋ว Ranked (วันไหนพลาดก็ไม่เริ่มนับใหม่)',
      'อีเวนต์วันนี้: ทุกวันมีกฎพิเศษหนึ่งข้อสำหรับรอบ Casual และ Sprint เช่น วันโล่ หรือฮีโร่ประจำวัน',
      'Moon Sprint: รอบสั้น ชนะ 5 ครั้ง ประมาณ 14 นาที · เลือกโหมดบนดวงจันทร์ในหน้าเลือกฮีโร่ (Sprint, Classic, Ranked แต่ละโหมดมีท้องฟ้าของตัวเอง)',
      'หอเวท: ยากขึ้นตั้งแต่ชั้น 6 ขึ้นไป · บอสแต่ละโซนบอกรางวัลชัดๆ ว่าปีนไปได้อะไร · ตราที่ใส่ให้ฮีโร่ที่มีสกิลสายเดียวกัน 2 ชิ้นขึ้นไปจะแรงขึ้น (🔗 x1.25 / x1.5)',
      'กระดานอันดับหอเวทและป้ายชั้นหอเวทในโปรไฟล์เริ่มนับใหม่ เพราะหอยากขึ้น · รางวัลผ่านชั้นครั้งแรกที่ได้ไปแล้วยังอยู่ครบ',
      'สมุดฮีโร่: กดดู build ที่เก็บไว้ได้ และก่อนแทนที่ build เดิมจะให้เทียบตัวเลขกันก่อน',
      'เมืองบนคอมไม่มีแผงข้างแล้ว: "วันนี้" กับ "งานว่าง" เป็นปุ่มเล็กมุมซ้ายบน แผนที่โล่ง · ร้านบนคอมเป็นคอลัมน์เดียว',
      'Moon Duel: วันละครั้ง ส่ง build ที่เซฟไว้ไปสู้กับผู้เล่นอื่น ได้ไม้ และ "ขณะที่คุณไม่อยู่" บอกว่า build ของคุณป้องกันได้แค่ไหน',
      'จบรอบกด "เล่นอีกรอบ" ได้ทันที · พักรอบไว้เล่นต่อทีหลังได้ · วิกิที่ /wiki · เพลงใหม่ในอารีน่าและหอเวท',
    ],
    en: [
      'Moon Gift: a free gift once a day in the Today card; day 7 is a big chest with a Ranked ticket (a missed day pauses the track, it never resets)',
      'Daily Event: one special rule a day for Casual and Sprint runs, such as Shield Day or Hero of the Day',
      'Moon Sprint: a short run, 5 wins in about 14 minutes · pick the mode on the moon above the heroes (Sprint, Classic, Ranked, each with its own sky)',
      'The Tower: harder from floor 6 up · each zone shows what its boss gives · a Seal gets stronger on a hero with 2+ skills of its line (🔗 x1.25 / x1.5)',
      'The Tower leaderboard and the Tower badge on profiles start again, because the Tower is harder · first-clear rewards you already got stay yours',
      'Hero Book: open a kept build to inspect it, and compare the numbers before you replace one',
      'The town on PC has no side panels: Today and Idle work are small buttons at the top left and the map stays clear · the PC shop is one column',
      'Moon Duel: once a day, send a saved build against another player for wood, and "While you were away" tells you how your defense did',
      'Play again in one tap after a run · leave a run and finish it later · a game wiki at /wiki · new music in the Arena and the Tower',
    ],
  },
  {
    v: '0.0.9',
    date: '2026-12-02',
    th: [
      'หอเวท: มอนสเตอร์ธรรมดาแต่ละตัวมี 4 แบบ ต่างสี ต่างชื่อ เจอแล้วไม่ซ้ำหน้ากัน',
      'หน้าแรกของเว็บใหม่: เบาและเปิดเร็วขึ้น มีฮีโร่กับบอสบนคืนพระจันทร์ อ่านสั้นลง',
    ],
    en: [
      'The Tower: each common monster now has 4 looks with their own colours and names, so you meet fewer repeats',
      'A new web front page: lighter and faster to open, with the heroes and bosses under the moon, and less to read',
    ],
  },
  {
    v: '0.0.8',
    date: '2026-12-02',
    th: [
      'แผนที่เมืองลากขึ้นให้พ้นปุ่มด้านล่างได้แล้ว เข้าห้องฟักไข่และห้องเปลี่ยนชุดได้สะดวกขึ้น',
      'ฉากสู้บนมือถือแนวตั้ง: ชื่อสกิลไม่ทับคำสถานะแล้ว · ภาพตอนน็อคไม่ตัดหูตัวที่ล้ม',
      'กดเล่นตอนเน็ตช้า จะขึ้นว่ากำลังเปิดสนามประลอง · หน้าแรกของเว็บเป็นภาพเมืองดวงจันทร์',
    ],
    en: [
      'The town map can be dragged up past the buttons at the bottom, so the Hatchery and the Dressing Room are easy to reach',
      'Fights on upright phones: the skill name no longer covers status words · the knock-out shot keeps the fallen fighter’s ears in view',
      'Tapping Play on a slow network now says the Arena is opening · the web front page shows the moon town',
    ],
  },
  {
    v: '0.0.7',
    date: '2026-12-02',
    th: [
      'เมืองเป็นพื้นดวงจันทร์ทั้งเมือง ซูมออกเห็นทั้งแผนที่และท้องฟ้าได้ (ล้อเมาส์ จีบนิ้ว หรือปุ่ม + − ) และลากแผนที่ลื่นขึ้น',
      'อาคารใหม่ในเมือง: ห้องฟักไข่ (ไข่งานย้ายมาที่นี่) และห้องเปลี่ยนชุด (ลองชุดดูได้ก่อน ยังใส่จริงไม่ได้)',
      'ฉากสู้ใหญ่ขึ้นเต็มจอ หลอดเลือดย้ายมาอยู่ขอบบนของฉาก',
      'หอเวท: มอนสเตอร์ทุกตัวมีร่างขยับได้ · จัดทีม ปีน และดูผลเป็นขั้นตอนชัดขึ้น · ไอเทมและค่าพลังบอกผลเป็นตัวเลข',
      'ร้าน: ซื้อแล้วการ์ดหายไปจากชั้น เลข 1-5 ตรงกับตำแหน่งที่เห็นเสมอ · แถบเลิกทำบนคอมไม่บังปุ่มซื้อ',
      'เปิดเกมเร็วขึ้น และในการสอนเล่น ปุ่มเริ่มไม่ขยับหนีนิ้วแล้ว',
    ],
    en: [
      'The whole town now stands on the moon. Zoom out to see the whole map and the sky (mouse wheel, pinch or the + − buttons), and panning is smoother',
      'New in town: the Hatchery (work eggs live there now) and the Dressing Room (try outfits on; wearing them comes later)',
      'Fights fill the screen: a bigger stage, with the HP bars on its top edge',
      'Magic Tower: every monster is animated · team, climb and result are clear steps · items and stats show their effect in numbers',
      'Shop: a bought card leaves the shelf and the keys 1-5 always match the place you see · on computers the Undo toast no longer covers buy buttons',
      'The game opens faster, and in the tutorial the Start button no longer moves away from your finger',
    ],
  },
  {
    v: '0.0.6',
    date: '2026-12-02',
    th: [
      'เล่นด้วยคีย์บอร์ดได้ทั้งรอบ: 1-5 ซื้อ · Space สู้ · Enter ไปวันถัดไป · เลือกทางอัปสกิลด้วย 1/2 หรือ ←/→ แล้ว Enter · ปุ่มมีป้ายบอกคีย์ (เฉพาะคอม) และดูรายการปุ่มทั้งหมดได้ใน "วิธีเล่น"',
      'สนามสู้: มีหลอดเลือดบนหัวฮีโร่และศัตรู ดูเลือดกับฉากสู้ได้พร้อมกัน (หลอดด้านบนยังอยู่)',
      'ภารกิจแรกในเมืองนับการซ่อมซากแห่งไหนก็ได้ ไม่ต้องเป็นลานตัดไม้ (ยังแนะนำลานตัดไม้อยู่)',
    ],
    en: [
      'Play a whole run with the keyboard: 1-5 buy · Space fights · Enter goes to the next day · pick an upgrade branch with 1/2 or ←/→ and Enter · buttons show their key (on computers), and "How to play" lists every key',
      'Fights: an HP bar over each fighter’s head, so you can watch HP and the action at once (the top bar stays)',
      'The first town quest counts any repaired landmark, not only the lumber yard (the lumber yard is still the suggested pick)',
    ],
  },
  {
    v: '0.0.5',
    date: '2026-12-02',
    th: [
      'เรื่องเปิดเกม 1 นาที: คืนที่คราสมืดกลืนดวงจันทร์ และเหล่าฮีโร่ที่กลับมาสร้างเมืองใหม่ · ข้ามได้ และดูซ้ำได้จาก "วิธีเล่น" · ฉากเปิดตัวทั้ง 4 โซนของหอเวท',
      'เมืองใหม่เริ่มจากซาก: ซ่อมอาคารเป็นภารกิจแรก · อาคารเปลี่ยนร่างตามเลเวล ร่างทองที่ Lv15 ร่างจันทราที่ Lv25 · มีฉากตอนอัปเลเวลและของบินเข้าแถบตอนเก็บ (เมืองเดิมของทุกคนยังอยู่ครบ)',
      'หน้าเมืองใหม่: แผนที่เต็มจอ ปุ่มเล่นใหญ่ แถบเมนูด้านล่างบนมือถือ การ์ด "วันนี้ทำอะไรได้บ้าง" แผงงาน idle และแถบฟื้นฟูเมือง',
      'ร้าน: แตะครั้งเดียวซื้อ มีปุ่มเลิกทำ (กลับไปกดค้างได้ในตั้งค่า) · บนมือถือปัดดูการ์ดได้ ลากเรียง skill ในแถว เห็นว่าโซ่ไหนต่อไหนหลุด · เส้นทางรอบบอกวันที่ชนะ แพ้ และวันเลือกของวิเศษ',
      'สนามสู้: สถานะทุกอย่างมี icon และชื่อ แตะเพื่ออ่านว่าโดนอะไรและแก้ยังไง · มีบอกว่าเกิดอะไรขึ้นและ skill ถัดไปของทั้งสองฝั่ง · หลังสู้บอกว่าทำไมแพ้หรือชนะ และควรลองซื้ออะไร',
      'แต้มจันทร์ 6 ขั้นและฉายา: แต้มเริ่มนับซีซั่นหน้า ทุกคนเริ่มที่ 0 พร้อมกัน · ฉายาจากหอเวทได้แล้วตั้งแต่วันนี้ · กระดานผู้นำใหม่ (แรงค์ วันนี้ หอเวท) และโปรไฟล์ที่เลือกฉายาและตราโชว์ได้',
      'เพลงใหม่ทั้งเกมจากธีมเดียวกัน: เมืองมีช่วงพักเป็นเสียงลมและจิ้งหรีด เพลงสู้เล่นต่อเนื่องระหว่างไฟต์ และมีเสียงตอนแพ้',
      'icon สถานะและสายใหม่ ไฟ พิษ หลบ และลม ไม่หน้าตาซ้ำกันแล้ว · กด Esc ปิดหน้าต่างได้ · ป้ายหมุนจอเล็กลง',
      'แก้: กดเล่นหลังโหลดหน้าใหม่จะเปิดผลของรอบที่จบแล้ว · เลือกระดับกราฟิกแล้วแถวตั้งค่าเสียงพากย์ไม่หายไป',
    ],
    en: [
      'A 1-minute prologue: the night the Dark Eclipse swallowed the moon, and the heroes who rebuild the town · skip it any time, replay it from "How to play" · intros for all 4 Tower zones',
      'New towns start in ruins: repairing them is your first job · landmarks change their look as they level, gold at Lv15 and moon at Lv25 · upgrade and collect moments (everyone’s existing town stays as it is)',
      'A new town screen: the map fills the screen, a big Play button, a bottom bar on phones, a "Today" card, an idle panel and a town restore bar',
      'Shop: one tap buys, with undo (hold-to-buy is back in Settings if you prefer) · on phones, swipe through the offers and drag skills in the row to see which chains form or break · a run path shows won and lost days and relic days',
      'Fights: every status has an icon and a name; tap it to see what it does and what counters it · a live "what happened" feed and both sides’ next skill · after a fight: why you won or lost and what to try in the shop',
      'Moon Points with 6 tiers, and titles: points start counting next season, everyone from 0 · Tower titles work from today · a new leaderboard (Ranked, Today, Tower) and a profile where you pick your title and badges',
      'New music across the game on one theme: the town pauses for wind and crickets, the battle music carries on between fights, and a defeat sting',
      'New status and line icons: burn, poison, dodge and wind no longer look alike · Esc closes windows · a smaller rotate-your-phone hint',
      'Fixes: Play after a reload opens the results of a finished run · picking a graphics level no longer hides the voice setting',
    ],
  },
  {
    v: '0.0.4',
    date: '2026-12-01',
    th: [
      'หอเวทเปิดแล้ว: ฮีโร่ 3 ตัวสู้มอนสเตอร์ด้วยกันชั้นละตัว 20 ชั้น จัดลำดับหน้า กลาง หลังเอง · บอสที่ชั้น 5, 10, 15, 20 มีท่าไม้ตายที่ตีให้สะดุดเพื่อหยุดได้',
      'บอสทั้ง 4 ตัวขยับได้จริง: แม่สไลม์ยักษ์ โกเลมเฝ้าประตู วิญญาณตะเกียง ไฮดราจันทรา (งอกหัวใหม่ได้)',
      'ปีนนับผลวันละ 1 ครั้ง (เก็บสะสมได้ 3) และฝึกปีนได้ · ดูไฟต์ทุกชั้นย้อนหลัง และลองดูว่าถ้าสลับตราจะไปได้ไกลแค่ไหน',
      'โรงช่างในหอเวท: ทำ Kit ข้าวปั้น และหัวใจสำรอง จากไม้ แร่ และคริสตัล',
      'ตรา: รวม 3 ใบเป็น 1 ใบที่ดีกว่า ละลายคืนผงดาวครึ่งหนึ่ง และ Crack ตรา C ทีละขั้นจนเป็น Bright · ในหอเวทตราทำงานเมื่อมอนสเตอร์สะดุด',
      'เมืองใหม่แบบมุมเฉียง: ฮีโร่เดินทำงานในเมือง มีชาวเมือง ลูกหมา โคมไฟ และกลางคืนตามเวลาจริง',
      'ผู้เล่นใหม่มีการ์ดก้าวแรกพาเล่น และลองปีนหอเวทฟรี 1 ชั้น',
      'เฉพาะฮีโร่ที่รับมาแล้วทำงานในเมืองได้ ฮีโร่หมุนเวียนฟรีใช้เล่นรอบอย่างเดียว · ฮีโร่ที่ทำงานอยู่ทำงานต่อระหว่างไปเล่นรอบ',
      'แถบด้านบนพอดีจอมือถือ',
    ],
    en: [
      'The Magic Tower opens: 3 heroes fight one monster per floor together, 20 floors, in the front / middle / back order you set · bosses on F5, F10, F15 and F20 have ultimates you can stop by staggering them',
      'All 4 bosses are animated: Big Mama Slime, Gate Golem, Lantern Wraith and Moon Hydra (it grows new heads)',
      '1 counted climb a day (banks up to 3) and practice climbs · watch every floor of a climb, and see how far it goes with a Seal moved',
      'The Workshop in the Tower: make Kit, Rations and Spare Hearts from wood, ore and crystal',
      'Seals: merge 3 into a better one, dissolve one for half its stardust, and Crack a C Seal one step at a time until it glows · in the Tower, Seals fire when the monster staggers',
      'A new town at an angle: heroes walk to work, with townsfolk, pups, lanterns and night by your clock',
      'New players get a first-steps card and a free 1-floor Tower climb',
      'Only adopted heroes work in town; the free rotation heroes are for runs · a working hero keeps working while it is in a run',
      'The top bar fits phone screens',
    ],
  },
  {
    v: '0.0.3',
    date: '2026-11-29',
    th: [
      'หน้าแรกของเว็บใหม่: ลูปของเกมตั้งแต่สนามประลอง เมือง จนถึงหอเวท และสิ่งที่ทำได้ในแต่ละไฟต์ รอบ วัน สัปดาห์ และซีซั่น',
      'หน้าแรกบอกชัดว่าสนามประลองเท่าเทียมเสมอ และเกมไม่ขายพลัง',
    ],
    en: [
      'New home page: the game loop from the Arena through the town to the Tower, and what you do in each fight, run, day, week and season',
      'The home page says it plainly: the Arena is always equal, and the game does not sell power',
    ],
  },
  {
    v: '0.0.2',
    date: '2026-11-28',
    th: [
      'แรงค์: สุ่มฮีโร่ 3 ตัวจากทั้ง 10 ตัวให้ทุกคน จะมีฮีโร่ตัวนั้นหรือไม่ก็เล่นได้ · เซิร์ฟเวอร์เป็นคนสุ่ม รีโหลดก็ได้ชุดเดิม',
      'ตรา: ชนะ 3+ ในรอบเดียว ได้ตราของสายฮีโร่ตัวนั้นเข้าถาดตรา (ชนะ 5+ และสายแรงค์ 30 ได้ตรา C) · รับได้วันละ 1 ใบด้วยผงดาว ตรา D 5 ใบแรกฟรี',
      'ถาดเต็ม ตราใหม่ไปรอในจดหมายตรา · ทิ้งข้อเสนอในถาดแล้วค่อยย้ายจดหมายเข้าถาด',
      'สมุดฮีโร่: เก็บ build ที่ดีที่สุดของฮีโร่แต่ละตัวไว้ใช้ในหอเวท · จบรอบแล้วเลือกได้ว่าจะแทนของเดิมไหม',
      'หน้าสรุปหลังจบรอบ: ผงดาว แรงค์สาย ตราที่ได้ และกดรับตราได้ทันที',
      'หอฮีโร่: ดูถาดตรา ตราที่มี ใส่ตราให้ฮีโร่ และสมุดฮีโร่ในที่เดียว',
      'รับฮีโร่ใหม่: ราคาผงดาวขึ้นทีละตัว 300 → 5,000 (+ คริสตัล 3)',
      'ศาลเจ้า: ทำคริสตัลได้ถึงเลเวล 5 · คริสตัลเป็นของหายากของเมือง',
    ],
    en: [
      'Ranked: 3 heroes drawn from all 10 for everyone, owned or not · the server draws them, so a reload shows the same 3',
      'Seals: 3+ wins in a run puts a Seal of that hero line in your Seal tray (C at 5+ wins and line rank 30) · claim 1 a day with stardust, the first 5 D Seals free',
      'A full tray sends new Seals to the Seal mailbox · delete an offer in the tray, then move a mail in',
      'Hero Book: keep your best build of each hero for the Tower · after a run, choose whether it replaces the old one',
      'Run-end receipt: stardust, line rank, the Seal you earned, and claim it right there',
      'Hero Hall: the Seal tray, your Seals, equipping them, and the Hero Book in one place',
      'Adopting heroes: the stardust price rises with each one, 300 → 5,000 (+ 3 crystal)',
      'Shrine: crystal up to level 5 · crystal is the scarce key of the town',
    ],
  },
  {
    v: '0.0.1',
    date: '2026-11-26',
    th: [
      'เมืองแบบมองจากด้านบน: เห็นทั้งเมืองในจอเดียว แตะฟองบนอาคารเพื่อเก็บของ',
      'ส่งฮีโร่ว่างไปทำงานที่เหมือง ศาลเจ้า และลานตัดไม้ ผลิตต่อแม้ปิดเกม',
      'สนามประลอง: แบบทั่วไปเล่นฟรีไม่จำกัด · แบบแรงค์ใช้ตั๋ว (ฟรีวันละ 1 ใบ, ชนะ 7+ ได้ตั๋วคืน)',
      'อาคารอัปเกรดได้ไม่จำกัดเลเวล และฮีโร่เก่งงานขึ้นเมื่อทำงานนาน (ความชำนาญ)',
      'ไข่งาน ของหายากระหว่างทำงาน ฮีโร่แสงจันทร์ และข่าวในเมือง',
      'อนุสาวรีย์ประจำซีซั่น: ร่วมกันเติมทรัพยากรเพื่อปกป้องเมือง',
      'โหลดเร็วขึ้นมาก: ไฟล์เกมเล็กลง 4 เท่า และเปิดครั้งต่อไปแทบไม่ต้องโหลดใหม่',
      'สมดุล: แพ้วันที่ 1–2 เสียเลือด 1 · ของวิเศษ 1 ใน 3 เข้ากับสายฮีโร่เสมอ · สุ่มร้านฟรีวันละ 1 ครั้ง · โบนัสชนะติดสูงสุด +2',
    ],
    en: [
      'Top-down town: the whole town on one screen; tap a bubble on a building to collect',
      'Send idle heroes to work at the mine, shrine and lumber yard; they keep working while the game is closed',
      'Arena: Casual is free and unlimited · Ranked uses a ticket (1 free a day, 7+ wins gives it back)',
      'Buildings level up without a cap, and heroes get better at a job the longer they do it (mastery)',
      'Work eggs, lucky finds while working, moonlit heroes and a town feed',
      'Season monument: pour resources together to protect the town',
      'Loads much faster: the game download is 4× smaller, and later visits reuse almost everything',
      'Balance: a loss on days 1–2 costs 1 HP · 1 of 3 relics always fits your hero line · 1 free shop reroll a day · win-streak gold up to +2',
    ],
  },
];

const SEEN_KEY = 'mochi.seenVersion';
let box: HTMLDivElement | null = null;

/** semver-ish compare: '0.0.10' > '0.0.9' */
export const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa.at(i) ?? 0) !== (pb.at(i) ?? 0)) return (pa.at(i) ?? 0) > (pb.at(i) ?? 0);
  return false;
};


export function openNotes(onlySince?: string) {
  const list = NOTES.filter((n) => !onlySince || newer(n.v, onlySince));
  close();
  box = document.createElement('div');
  box.className = 'modal rn-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', L('มีอะไรใหม่', "What's new"));
  box.innerHTML = `<div class="rn-box"><div class="rn-head"><b>${L('มีอะไรใหม่', "What's new")}</b><small>v${esc(VERSION)}</small><button class="rn-x small ghost">${L('ปิด ✕', 'Close ✕')}</button></div>
    <div class="rn-body">${list
      .map((n) => `<section><h3>v${esc(n.v)} <small>${esc(n.date)}</small></h3><ul>${(getLang() === 'th' ? n.th : n.en).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`)
      .join('')}</div></div>`;
  box.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t === box || t.closest('.rn-x')) close();
  });
  document.body.appendChild(box);
  layerDone = openLayer(box, close, { focus: box.querySelector<HTMLButtonElement>('.rn-x') ?? undefined });
  localStorage.setItem(SEEN_KEY, VERSION);
}

/** tells the layer stack the notes closed (Escape and Back close them through it) */
let layerDone: (() => void) | null = null;
function close() {
  box?.remove();
  box = null;
  layerDone?.();
  layerDone = null;
}

/** On load: show "What's new" once after an update (not on a player's very first visit). */
export function notesOnStart() {
  const seen = localStorage.getItem(SEEN_KEY);
  if (!seen) {
    localStorage.setItem(SEEN_KEY, VERSION);
    return;
  }
  if (newer(VERSION, seen)) openNotes(seen);
}

/** A version chip in the header (opens the notes), and a banner when the server runs a newer version. */
export function mountVersion() {
  const header = document.querySelector('header');
  if (header && !header.querySelector('.ver-chip')) {
    const b = document.createElement('button');
    b.className = 'ver-chip ghost small';
    b.textContent = `v${VERSION}`;
    b.title = L('มีอะไรใหม่', "What's new");
    b.addEventListener('click', () => openNotes());
    header.querySelector('small')?.after(b);
  }
  const check = () =>
    fetch('/api/version')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { version?: string } | null) => {
        if (!j?.version || !newer(j.version, VERSION) || document.querySelector('.ver-banner')) return;
        const bar = document.createElement('div');
        bar.className = 'ver-banner';
        bar.innerHTML = `${L(`มีเวอร์ชันใหม่ v${esc(j.version)}`, `New version v${esc(j.version)} is out`)} <button class="small">${L('โหลดใหม่', 'Reload')}</button>`;
        bar.querySelector('button')!.addEventListener('click', () => location.reload());
        document.body.appendChild(bar);
      })
      .catch(() => {});
  setTimeout(check, 5000);
  setInterval(check, 5 * 60_000);
}
