// Release notes and the "new version" notice. The version comes from package.json (vite define __APP_VERSION__);
// the server answers GET /api/version with the version it is running, so an open tab learns about a deploy.
// Add a NOTES entry (newest first) with every version bump: it is what players see in "What's new".
import { L, getLang } from '../../shared/i18n';
import { esc } from '../ui/html';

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
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
  box.querySelector<HTMLButtonElement>('.rn-x')?.focus();
  localStorage.setItem(SEEN_KEY, VERSION);
}

/** a modal dialog closes with Esc too */
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close();
}
function close() {
  box?.remove();
  box = null;
  document.removeEventListener('keydown', onKey);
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
