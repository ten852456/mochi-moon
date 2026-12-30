// The showcase's path through the town (server switch SHOWCASE, rules in src/shared/showcase.ts): one step after the
// other until every place was used once, with Knight Mochi's words for each. guild.ts shows the current step as its goal
// card, on the map and on the pages. A step is done when the town says so, so a reload goes on at the same place.
import { L } from '../../../shared/i18n';
import * as G from '../../../shared/roster';
import { swapBlock } from '../../../shared/heroRitual';
import { SHOW_PICKS, SHOW_WINS } from '../../../shared/showcase';
import { STARTERS } from '../../../sim/farm';
import type { api, RosterView } from '../../app/api';

type Farm = Awaited<ReturnType<typeof api.farm>>;
/** `did`: something this browser saw the player do ("v-board" = opened the Leaderboard) */
export interface Now { r: RosterView; f: Farm; heroes: G.Hero[]; did: (k: string) => boolean; nm: (h: G.Hero) => string; /** the open page */ page?: string | null; free: (h: G.Hero) => boolean }
export interface Step { id: string; go: string; t: string; btn: string; say: string[] }
interface Rule extends Step { done: (n: Now) => boolean }

const open = () => L('พาไป', 'Show me');
/** the main path, in order */
const path = (n: Now): Rule[] => [
  {
    id: 'pick', go: 'guild', btn: open(), t: L('เลือกฮีโร่ที่กิลด์', 'Pick heroes at the Guild'),
    done: ({ r }) => !!r.wins || (r.got >= SHOW_PICKS && r.heroes.some((h) => !h.st)),
    say: [L('สวัสดี! เราคืออัศวินโมจิ', 'Hi! I am Knight Mochi.'), L('คราสมืดทำเมืองเราพัง มาสร้างใหม่ด้วยกันนะ', 'The Dark Eclipse broke our town. Help me rebuild it!'), L(`เริ่มที่กิลด์ เลือกฮีโร่ ${SHOW_PICKS} ตัว`, `First, the Guild. Pick ${SHOW_PICKS} heroes.`)],
  },
  {
    id: 'repair', go: 'lumber', btn: open(), t: L('ซ่อมลานตัดไม้', 'Repair the Lumber Yard'),
    done: ({ r, f }) => !!r.wins || f.lv.lumber > 0,
    say: [L('ฮีโร่ใหม่มี 0 ดาว แต่ช่วยงานในเมืองได้', 'New heroes have 0 stars, but they can work in town.'), L('มาซ่อมลานตัดไม้กัน', 'Let us repair the Lumber Yard.')],
  },
  {
    id: 'work', go: 'lumber', btn: open(), t: L('ส่งฮีโร่ไปตัดไม้ แล้วเก็บ', 'Send a hero to cut wood, then collect'),
    done: ({ r, f }) => !!r.wins || f.res.wood > 0,
    say: [L('แตะฮีโร่ ให้มาทำงาน แล้วกดเก็บ', 'Tap a hero to put them to work. Then collect.'), L('พวกเขาทำงานต่อ แม้คุณปิดเกม', 'They keep working, even when the game is closed.')],
  },
  {
    id: 'arena', go: 'arena', btn: L('ไปสนามประลอง', 'Go to the Arena'), t: L('ชิงดาวดวงแรก', 'Win a first star'),
    done: ({ r }) => !!r.wins,
    say: [L('ฮีโร่ได้ดาวดวงแรกที่สนามประลอง', 'Heroes win their first star in the Arena.'), L(`เลือก skill วางบนช่องหกเหลี่ยม แล้วชนะ ${SHOW_WINS} ไฟต์`, `Pick skills, put them on hexagons, and win ${SHOW_WINS} fights.`), L('แต่ถ้าแพ้หมด ฮีโร่จะหายไปตลอดกาล!', 'But a hero who runs out of hearts is gone forever!')],
  },
  {
    id: 'train', go: 'training', btn: L('ไปลานฝึก', 'Go to training'), t: L('ส่งฮีโร่ของคุณไปฝึก', 'Send your hero to training'),
    done: ({ r, heroes }) => r.five || heroes.some((h) => h.at !== undefined || h.st > 1),
    say: [L('เก่งมาก! เพื่อนของเรา 3 ตัวย้ายมาอยู่ด้วย พร้อมของขวัญ', 'Well done! Three of my friends moved in, and they brought gifts.'), L('ลานฝึกเปิดแล้ว ส่งฮีโร่ของคุณไปซ้อมกับหุ่น', 'The Training Ground is open. Send your own hero to a dummy.'), L('เลเวล 10 ได้ดาวใหม่ ที่ 3 และ 5 ดาวได้พรสวรรค์', 'Level 10 gives a new star. Stars 3 and 5 give a trait.')],
  },
  {
    id: 'climb', go: 'tower', btn: L('ไปหอคอย', 'Open the Tower'), t: L('ส่งเพื่อน 3 ตัวขึ้นหอคอย', 'Send my three friends up the Tower'),
    done: ({ r }) => r.tower.runs > 0,
    say: [L('ระหว่างฝึก ส่งเพื่อน 3 ตัวขึ้นหอคอย', 'While your hero trains, send my three friends up the Tower.'), L('แตะ + บนเวทีเพื่อเลือกฮีโร่ แล้วกดเริ่ม', 'Tap each + on the stage to choose a hero, then Start.'), L('พวกเขาปีนเอง คุณไปทำอย่างอื่นได้', 'They climb by themselves. You can go and do other things.')],
  },
  {
    id: 'hatch', go: 'hatch', btn: L('ไปห้องฟักไข่', 'Open the Hatchery'), t: L('ฟักไข่ของคุณ', 'Hatch your egg'),
    done: ({ f }) => f.cosmetics.length > 0 || (!f.eggs.length && !f.machines.some(Boolean)),
    say: [L('คุณได้ไข่จากสนามประลอง!', 'You won an egg in the Arena!'), L('ใส่เครื่องฟัก แล้วเปิดดูว่าข้างในมีอะไร', 'Put it in a machine, then open it to see what is inside.')],
  },
  {
    id: 'dress', go: 'wardrobe', btn: L('ไปห้องเปลี่ยนชุด', 'Open the Dressing Room'), t: L('แต่งตัวฮีโร่', 'Dress up a hero'),
    done: ({ f, did }) => did('did-dress') || !f.cosmetics.length,
    say: [L('ในไข่มีชุด! ลองใส่ให้ฮีโร่ดู', 'Eggs hold clothes! Try them on a hero.'), L('ชุดสวยอย่างเดียว ไม่มีผลกับพลัง', 'Clothes are only for looks. They never change a fight.')],
  },
  {
    id: 'call', go: 'guild', btn: open(), t: L('เรียกฮีโร่แบบใหม่', 'Call a new hero type'),
    done: ({ f }) => f.owned.length > STARTERS.length,
    say: [L('กิลด์เรียกฮีโร่แบบใหม่ได้ ครั้งแรกฟรี!', 'The Guild can call new hero types. The first is free!')],
  },
  {
    id: 'home', go: 'tower', btn: L('ไปหอคอย', 'Open the Tower'), t: L('ดูเพื่อนๆ ปีนหอคอย', 'Watch my friends climb'),
    done: ({ r }) => !r.tower.climb && r.tower.runs > 0,
    say: [L('ไปดูไฟต์สดในหอคอยกัน มีบอสทุก 5 ชั้น', 'Let us watch the fights in the Tower. Every 5th floor has a boss.')],
  },
  {
    id: 'board', go: 'board', btn: open(), t: L('ดูกระดานผู้นำ', 'See the Leaderboard'),
    done: ({ did }) => did('v-board'),
    say: [L('ทีมที่ปีนได้สูงสุดอยู่บนกระดานผู้นำ', 'The teams that climbed highest are on the Leaderboard.')],
  },
  {
    // the first team fell before the boss: once more, with stronger heroes
    id: 'again', go: 'tower', btn: L('ไปหอคอย', 'Open the Tower'), t: L('ชนะบอสชั้น 5', 'Beat the boss on floor 5'),
    done: ({ r }) => r.tower.top >= 5,
    say: [L('ต้องชนะบอสชั้น 5 เพื่อเปิดตลาด ลองทีมที่แข็งแรงขึ้น', 'The floor 5 boss opens the Market. Try a stronger team.')],
  },
  {
    id: 'hall', go: 'hall', btn: L('ไปหอฮีโร่', 'Open the Hero Hall'), t: L('ขยายหอฮีโร่', 'Make the Hero Hall bigger'),
    done: ({ r }) => r.heroes.length < r.cap || !r.next,
    say: [L('หอฮีโร่เต็มแล้ว ขยายให้มีที่สำหรับเพื่อนใหม่', 'The Hero Hall is full. Make it bigger for new friends.')],
  },
  {
    id: 'market', go: 'market', btn: L('ไปตลาด', 'Open the Market'), t: L('ซื้อฮีโร่ที่ตลาด', 'Buy a hero at the Market'),
    done: ({ did, r }) => did('did-buy') || !!r.five && did('did-ritual'),
    say: [L('ชนะบอสแล้ว ตลาดเปิด!', 'You beat the boss, so the Market is open!'), L('ซื้อฮีโร่ที่มีดาวด้วยผงดาว หรือขายของคุณเอง', 'Buy trained heroes with stardust, or sell your own.')],
  },
  {
    id: 'five', go: 'training', btn: L('ไปลานฝึก', 'Go to training'), t: L('ฝึกฮีโร่ให้ถึง 5 ดาว', 'Train your hero to 5 stars'),
    done: ({ r }) => r.five,
    say: [L('ใกล้แล้ว! ฝึกฮีโร่ให้ครบ 5 ดาว', 'Almost there! Train your hero to 5 stars.')],
  },
  {
    id: 'ritual', go: 'ritual', btn: L('ไปแท่นพิธี', 'Go to the Ritual'), t: L('ย้ายพรสวรรค์ที่แท่นพิธี', 'Move a trait at the Ritual'),
    done: ({ did, heroes }) => did('did-ritual') || did('v-ritual') && !anySwap(heroes),
    say: [L('5 ดาว! แท่นพิธีตื่นขึ้นแล้ว', 'Five stars! The Ritual circle woke up.'), L('ฮีโร่ตัวหนึ่งสละตัวเอง เพื่อมอบพรสวรรค์ให้อีกตัว', 'One hero gives themself up to pass a trait to another.')],
  },
];

/** a hero who can take a star now: not one who is up in the Tower or for sale */
export const readyHero = (n: Pick<Now, 'r' | 'heroes'>) => n.heroes.find((h) => G.starReady(h) && !h.sale && !n.r.tower.climb?.team.some((x) => x.n === h.n));
/** what cannot wait: a star to take, a team at the door. They come between the steps of the path */
function now(n: Now): Step | null {
  // after the first 5-star hero the Ritual is next: other stars can wait
  const star = n.r.five ? undefined : readyHero(n);
  // they wait at their dummy, or in the Hero Hall when they left it
  const at = star?.at !== undefined ? { go: 'training', btn: L('ไปลานฝึก', 'Go to training') } : { go: 'hall', btn: L('ไปหอฮีโร่', 'Open the Hero Hall') };
  if (star && star.st === 1)
    return { id: 'star', ...at, t: L(`${n.nm(star)} พร้อมขึ้นดาวใหม่`, `${n.nm(star)} is ready for a new star`), say: [L('เลเวล 10 แล้ว! ไปรับดาวใหม่กัน', 'Level 10 already! Let us take the new star.'), L('ดาวใหม่ใช้ไม้และแร่ แล้วฮีโร่แข็งแรงขึ้นมาก', 'A new star costs wood and ore, and makes a hero much stronger.')] };
  if (star) return { id: 'star2', ...at, t: L(`${n.nm(star)} พร้อมขึ้นดาวใหม่`, `${n.nm(star)} is ready for a new star`), say: [] };
  if (n.r.tower.climb?.over) return { id: 'back', go: 'tower', btn: L('รับกลับบ้าน', 'Bring them home'), t: L('เพื่อนๆ ปีนเสร็จแล้ว', 'My friends are done climbing'), say: [] };
  return null;
}
export const RESTART = 'restart';
/** the step the player is at, and how far along the path that is */
export function step(n: Now): Step & { at: number; of: number } {
  const all = path(n);
  // the second try at the Tower is no step of its own unless it is needed
  const list = all.filter((s) => s.id !== 'again' || (n.r.tower.runs > 0 && !n.r.tower.climb && !s.done(n)));
  const i = list.findIndex((s) => !s.done(n));
  const at = i < 0 ? list.length : i;
  // a step the player is in the middle of is finished first
  const busy = i >= 0 && n.page === list[i].go && !['home', 'five'].includes(list[i].id);
  const urgent = n.r.wins && !busy ? now(n) : null;
  const s = urgent ?? callBack(n, list[i]?.id) ?? (i < 0 ? {
    id: 'end', go: RESTART, btn: L('เริ่มเกมใหม่', 'Start a new game'), t: L('คุณเห็นครบทั้งเมืองแล้ว!', 'You have seen the whole town!'),
    say: [L('แท่นพิธีเสร็จแล้ว และคุณเห็นครบทุกที่แล้ว!', 'That was the Ritual, and the last place in town!'), L('ในเกมจริง ทุกอย่างนี้ใช้เวลาหลายวัน', 'In the real game, all of this takes many days.'), L('ขอบคุณที่ช่วยเรา เล่นต่อได้เลย!', 'Thank you for your help. You can go on playing!')],
  } : list[i]);
  return { id: s.id, go: s.go, t: s.t, btn: s.btn, say: s.say, at, of: list.length };
}

const fits = (to: G.Hero, from: G.Hero) => [0, 1, 2].some((i) => !swapBlock(to, from, i));
/** The step needs a hero who is busy with something else: they are called back first. */
function callBack(n: Now, id: string | undefined): Step | null {
  const l = n.heroes.filter((h) => h.st > 0);
  const me = own(l);
  const h = (id === 'train' || id === 'five') && me && me.at === undefined && !n.free(me) ? me
    : id === 'ritual' && !anySwap(l.filter(n.free)) ? l.find((a) => !n.free(a) && l.some((b) => a !== b && (fits(a, b) || fits(b, a))))
    : (id === 'climb' || id === 'again') && !n.r.tower.climb && l.filter(n.free).length < G.TOWER_TEAM ? l.find((a) => !n.free(a) && (a !== me || id === 'again'))
    : undefined;
  // up in the Tower: they come home by themselves
  if (!h || n.r.tower.climb?.team.some((x) => x.n === h.n)) return null;
  const at = h.sale ? { go: 'market', btn: L('ไปตลาด', 'Open the Market') } : { go: 'hall', btn: L('ไปหอฮีโร่', 'Open the Hero Hall') };
  return { id: `free-${G.keyOf(h)}`, ...at, t: L(`${n.nm(h)} ไม่ว่าง เรียกกลับมาก่อน`, `${n.nm(h)} is busy. Call them back first`), say: [] };
}
/** two of them have something to swap (if not, the Ritual step is only a look around) */
const anySwap = (l: G.Hero[]) => l.some((a) => l.some((b) => a !== b && fits(a, b)));
/** the player's own trained hero: older than the friends, who came after */
const own = (heroes: G.Hero[]) => heroes.filter((h) => h.st > 0).sort((a, b) => a.n - b.n)[0];
/**
 * What to tap at the step's own place: selectors, the first one on the page is lit; `also` is allowed too.
 * `slot`: a hero is being picked for the Tower's stage (who stands there already, who is open in the book).
 */
export function hot(id: string, heroes: G.Hero[], slot: { team: (string | null)[]; open: string | null } | null): { hot: string[]; also: string } {
  const me = own(heroes);
  const mine = me ? G.keyOf(me) : '';
  const on = ':not([disabled])';
  if (id.startsWith('free-')) {
    const k = id.slice(5);
    return { hot: [`[data-a="farmRecall"][data-i="${k}"]`, `[data-a="gtRest"][data-i="${k}"]`, `[data-a="hmBack"][data-i="${k}"]`, `[data-a="gtHero"][data-i="${k}"]`, '[data-a="hmTab"][data-i="sell"]'], also: '' };
  }
  switch (id) {
    case 'pick': return { hot: ['[data-a="gtPick"]'], also: '[data-a="gtLook"], .gp-side' };
    case 'repair': return { hot: [`[data-a="farmUpgrade"]${on}`], also: '' };
    case 'work': return { hot: [`[data-a="farmCollect"]${on}`, `[data-a="farmSend"]${on}`], also: '' };
    case 'arena': return { hot: ['[data-a="gtRun"]', `[data-a="gtStart"]${on}`, '.gp-side [data-a="farmRecall"]', '[data-a="gtChoose"]:not([data-busy])', '[data-a="gtChoose"]'], also: '[data-a="gtChoose"]' };
    case 'train': case 'five': return me?.at === undefined ? { hot: [`[data-a="gtTrain"][data-i="${mine}"]${on}`], also: '' } : { hot: [], also: '' };
    case 'star': case 'star2': return { hot: [`[data-a="gtStar"]${on}`], also: '' };
    case 'back': return { hot: ['[data-a="twHome"]'], also: '' };
    case 'climb': case 'again': {
      if (!slot) return { hot: [`[data-a="twGo"]${on}`, '.sp:not([data-drag])'], also: '.sp' };
      // the first team is the friends: the player's own hero goes on training
      const no = [...slot.team, id === 'climb' ? mine : null].filter(Boolean);
      const others = `[data-a="gtHero"]:not([data-busy])${no.map((k) => `:not([data-i="${k}"])`).join('')}`;
      return { hot: slot.open && no.includes(slot.open) ? [others] : ['[data-a="twHero"]', others], also: others };
    }
    case 'hatch': return { hot: [`[data-a="farmHatch"]${on}`, '.hm-want[data-a="farmIncubate"]', '[data-a="farmEggPick"]'], also: '' };
    case 'dress': return { hot: ['[data-a="wrRandom"]'], also: '[data-a^="wr"]' };
    case 'call': return { hot: [`[data-a="gtCall"]${on}`, '[data-a="gtTab"][data-i="call"]'], also: '[data-a="gtLookCall"]' };
    case 'hall': return { hot: [`[data-a="gtHall"]${on}`], also: '' };
    case 'market': return { hot: [`[data-a="hmBuy"]${on}`, '[data-a="hmLook"]'], also: '[data-a="hmLook"]' };
    case 'ritual': {
      const placed = (side: string) => !!document.querySelector(`#panel .rt-${side} [data-a="rtPlace"]`);
      const [to, from] = [placed('to'), placed('from')];
      const also = '[data-a="rtHero"], [data-a="rtPlace"], [data-a="rtTrait"], .rt-ds, .rt-r';
      const card = (l: string[]) => l.map((k) => `[data-a="rtHero"][data-i="${k}"]${on}`).join(', ');
      if (to && from) return { hot: [`[data-a="rtGo"]${on}`, `[data-a="rtTrait"]${on}`, '.rt-from [data-a="rtPlace"]'], also };
      // only heroes that have something to give to (or take from) the one already there
      const k = document.querySelector<HTMLElement>('#panel [data-a="rtHero"][aria-pressed="true"]')?.dataset.i;
      const one = heroes.find((h) => G.keyOf(h) === k);
      const others = heroes.filter((h) => h.st > 0 && h !== one);
      const good = one ? others.filter((h) => (to ? fits(one, h) : fits(h, one))) : me ? [me] : [];
      const all = `[data-a="rtHero"][aria-pressed="false"]${on}`;
      // nobody fits: take the first one back
      return { hot: [...(good.length ? [card(good.map((h) => G.keyOf(h)))] : one ? ['[data-a="rtPlace"]'] : []), all], also };
    }
    default: return { hot: [], also: '' };
  }
}
