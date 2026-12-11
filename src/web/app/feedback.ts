// Player feedback and the announcement banner, inside the game.
// - a feedback button in the header opens a small form; on phones the header sits behind the gear, so the same form
//   is also one tap away in the settings panel (soundPanel.ts) and on the town's gear row
// - screens without the header or its gear (a fight or a Tower climb playing) and the screens a session ends on (a
//   fight's result, the run end) carry their own small button (feedbackBtnHTML): one tap, and the game goes on under
//   the form
// - the form sends where the player is (screen, run day, hero, wins): no screenshot, nothing the player did not type
// - the run-end page gets a one-tap "how was this run?" row at the bottom (never on top of the run-end buttons)
// - /api/announce, when switched on in /admin, shows a slim banner under the header
// Everything is plain DOM (no alert/confirm dialogs) and fails quietly when offline.
import { L, getLang } from '../../shared/i18n';
import { SIM_VERSION } from '../../sim/combat';
import { deviceKind, track, visitorId } from './track';
import { icon } from '../ui/icons';
import { esc } from '../ui/html';
import { holdToBuy } from '../features/shop/buyMode';
import './feedback.css';
import { openLayer } from '../ui/layers';

declare const __APP_VERSION__: string;
/** the build (package.json version), so a report says which release it is about */
const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

interface Ctx {
  screen: string;
  runId?: string;
  hero?: string;
  wins?: number;
  /** the run day (1-based) */
  day?: number;
  /** the hero's name as the player sees it: for the form's own line only, never sent */
  heroName?: string;
}

/** the open run, as the game shell knows it (ui.ts sets this; the landing page has none) */
let runContext: () => Omit<Ctx, 'screen'> = () => ({});
export function setFeedbackContext(f: () => Omit<Ctx, 'screen'>) {
  runContext = f;
}
/** where the player is right now: the screen on show and the open run, if any */
export function feedbackContext(): Ctx {
  let run: Omit<Ctx, 'screen'> = {};
  try {
    run = runContext();
  } catch {
    /* feedback still goes out without the run */
  }
  return { ...run, screen: document.body.dataset.view || 'game' };
}

async function send(rating: number | undefined, text: string, { heroName: _shown, ...ctx }: Ctx): Promise<boolean> {
  try {
    const r = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rating, text, ...ctx, lang: getLang(), device: deviceKind(), ver: `${VERSION}-sim${SIM_VERSION}`, v: visitorId() }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.6l2.85 5.95 6.5.82-4.78 4.5 1.23 6.45L12 17.2l-5.8 3.12 1.23-6.45-4.78-4.5 6.5-.82z"/></svg>';

/** Five star buttons. Our own SVG (not the ★ character): the game swaps emoji-like characters for its icons, and
 * fonts draw ★ off-centre, so the stars sit exactly in the middle of their buttons whatever the font. */
function stars(label: string) {
  return `<div class="fb-stars" role="radiogroup" aria-label="${label}">${[1, 2, 3, 4, 5]
    .map((n) => `<button type="button" class="fb-star" data-n="${n}" role="radio" aria-checked="false" aria-label="${n} / 5" data-sfx="none">${STAR_SVG}</button>`)
    .join('')}</div>`;
}

function bindStars(root: HTMLElement, onPick: (n: number) => void) {
  const all = [...root.querySelectorAll<HTMLButtonElement>('.fb-star')];
  const paint = (n: number, cls: string) => all.forEach((x) => x.classList.toggle(cls, Number(x.dataset.n) <= n));
  for (const b of all) {
    const n = Number(b.dataset.n);
    b.addEventListener('mouseenter', () => paint(n, 'hover'));
    b.addEventListener('mouseleave', () => paint(0, 'hover'));
    b.addEventListener('click', () => {
      paint(n, 'on');
      all.forEach((x) => x.setAttribute('aria-checked', String(Number(x.dataset.n) === n)));
      onPick(n);
    });
  }
}

/** The feedback form (a small sheet over the page). */
export function openFeedback(ctx: Ctx = feedbackContext(), afterRun = false) {
  document.querySelector('.fb-sheet')?.remove();
  track('feedback_open', { screen: ctx.screen });
  const el = document.createElement('div');
  el.className = 'fb-sheet';
  el.innerHTML = `<form class="fb-card" novalidate>
    <button type="button" class="fb-x" aria-label="${L('ปิด', 'Close')}" data-sfx="none"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <h3>${afterRun ? L('run นี้สนุกแค่ไหน?', 'How was this run?') : L('บอกเราหน่อย', 'Tell us what you think')}</h3>
    <p class="fb-sub">${afterRun ? L('กดดาวเดียวก็พอ อยากเล่าเพิ่มก็พิมพ์ได้', 'One tap on a star is enough. Add a few words if you like.') : L('ทุกข้อความมีคนอ่านจริง ช่วยให้เกมดีขึ้นมาก', 'A real person reads every message. It helps a lot.')}</p>
    ${stars(L('ให้คะแนน', 'Rating'))}
    ${afterRun ? buyEaseHTML() : ''}
    <textarea maxlength="1000" rows="${afterRun ? 2 : 4}" placeholder="${L('ชอบอะไร ติดตรงไหน อยากให้มีอะไรเพิ่ม…', 'What did you like? Where did you get stuck? What should we add?')}"></textarea>
    <input class="fb-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p class="fb-msg" role="status"></p>
    <p class="fb-ctx">${ctxLine(ctx)} · <a href="/playtest" target="_blank" rel="noopener">${L('ลองอะไรดี · ปัญหาที่รู้แล้ว', 'What to try · known issues')}</a></p>
    <div class="fb-row">${afterRun ? `<button type="button" class="fb-later" data-sfx="none">${L('ไว้ทีหลัง', 'Not now')}</button>` : '<span></span>'}<button type="submit" class="fb-send" data-sfx="none">${L('ส่ง', 'Send')}</button></div>
  </form>`;
  document.body.appendChild(el);
  let rating: number | undefined;
  bindStars(el, (n) => (rating = n));
  // "was buying easy?" (run end only): the owner compares tap-to-buy with hold-to-buy from these answers
  let ease = '';
  el.querySelectorAll<HTMLButtonElement>('.fb-ease button').forEach((b) =>
    b.addEventListener('click', () => {
      ease = b.dataset.ease!;
      el.querySelectorAll<HTMLButtonElement>('.fb-ease button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );
  const close = () => {
    el.remove();
    done();
  };
  el.querySelector('.fb-x')!.addEventListener('click', close);
  el.querySelector('.fb-later')?.addEventListener('click', close);
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });
  const form = el.querySelector('form')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const words = form.querySelector('textarea')!.value.trim();
    // the answer rides in the text (the feedback store keeps rating + text): "[buy: easy · tap]" first, then the words
    // (always in English, so the admin page can count them whatever the player's language)
    const text = ease ? `[buy: ${EASE[ease]?.[1] ?? ease} · ${holdToBuy() ? 'hold' : 'tap'}]${words ? ` ${words}` : ''}` : words;
    const msg = form.querySelector<HTMLElement>('.fb-msg')!;
    if ((form.querySelector('.fb-hp') as HTMLInputElement).value) return close();
    if (!rating && !text) {
      msg.textContent = L('ให้ดาวหรือพิมพ์สักนิดก่อนนะ', 'Pick a star or write a few words first');
      return;
    }
    const btn = form.querySelector<HTMLButtonElement>('.fb-send')!;
    btn.disabled = true;
    const ok = await send(rating, text, ctx);
    if (ok) {
      form.innerHTML = `<h3>${L('ขอบคุณมาก!', 'Thank you!')}</h3><p class="fb-sub">${L('ได้รับแล้ว', 'Got it.')}</p>`;
      setTimeout(close, 1400);
    } else {
      btn.disabled = false;
      msg.textContent = L('ส่งไม่สำเร็จ ลองอีกครั้ง', 'Could not send. Try again.');
    }
  });
  const done = openLayer(el, close, { focus: el.querySelector<HTMLButtonElement>('.fb-star') ?? undefined });
}

/**
 * A small feedback button for a screen's own markup. Any element with `data-fb` opens the form (one listener on the
 * page, set in mountFeedback), so a screen only has to place it. `label`: the word next to the icon.
 */
export function feedbackBtnHTML(cls = '', label = false): string {
  const t = L('ส่งความเห็น', 'Send feedback');
  return `<button type="button" class="fb-quick ${cls}" data-fb data-sfx="none" aria-label="${t}" title="${t}">💬${label ? ` ${L('ความเห็น', 'Feedback')}` : ''}</button>`;
}

/** the screen ids the form sends (body[data-view], plus 'run_end' and 'game'), as the player knows them [Thai, English] */
const SCREEN_NAMES: Record<string, [string, string]> = {
  town: ['เมือง', 'the town'], title: ['เลือกฮีโร่', 'the hero pick'], shop: ['ร้านค้า', 'the shop'],
  relic: ['เลือกของวิเศษ', 'the relic pick'], fighting: ['ไฟต์', 'a fight'], result: ['ผลไฟต์', 'a fight result'],
  lastchance: ['โอกาสสุดท้าย', 'last chance'], mark: ['เลือกตรา', 'the mark pick'], over: ['จบรอบ', 'the run end'],
  run_end: ['จบรอบ', 'the run end'], replay: ['รีเพลย์', 'a replay'], replayDone: ['รีเพลย์', 'a replay'],
  profile: ['โปรไฟล์', 'the profile'], leaderboard: ['อันดับ', 'the leaderboard'], towerClimb: ['ปีนหอเวท', 'a Tower climb'],
  game: ['เกม', 'the game'],
};
/** a screen id as a name the player knows (an unknown id stays as it is) */
export function screenName(id: string): string {
  const n = SCREEN_NAMES[id];
  return n ? L(n[0], n[1]) : id;
}

/** what goes out with the words, said plainly (no screenshot, no personal data) */
function ctxLine(ctx: Ctx) {
  const bits = [L('หน้า', 'screen') + ' ' + esc(screenName(ctx.screen))];
  if (ctx.day) bits.push(L(`วันที่ ${ctx.day}`, `day ${ctx.day}`));
  if (ctx.hero) bits.push(esc(ctx.heroName ?? ctx.hero));
  return L('ส่งไปด้วย: ', 'Sent with it: ') + bits.join(', ') + L(' (ไม่มีภาพหน้าจอ)', ' (no screenshot)');
}

/** answers to "was buying easy?" [Thai, English label] */
const EASE: Record<string, [string, string]> = { easy: ['ง่าย', 'easy'], ok: ['พอได้', 'okay'], hard: ['ยาก', 'hard'] };
function buyEaseHTML() {
  return `<div class="fb-ease" role="group" aria-label="${L('ซื้อของในร้านสะดวกไหม', 'Was buying easy?')}">
    <span class="fb-ease-q">${L('ซื้อของในร้านสะดวกไหม?', 'Was buying easy?')}</span>
    ${Object.entries(EASE).map(([k, [th, en]]) => `<button type="button" data-ease="${k}" aria-pressed="false" data-sfx="none">${L(th, en)}</button>`).join('')}
  </div>`;
}

const ASK_KEY = 'mochi.fb.asked';
const ASK_EVERY = 20 * 3600_000;
const asked = new Set<string>();
/**
 * After a run ends: once the run-end reveal has played, a small sheet asks how the run was (stars + optional words).
 * At most once every 20 hours per browser, never twice for one run, and "Not now" just closes it.
 */
export function askAfterRun(ctx: { runId: string; hero: string; wins: number; day?: number; heroName?: string }, revealing: () => boolean) {
  if (asked.has(ctx.runId)) return;
  asked.add(ctx.runId);
  let last = 0;
  try {
    last = Number(localStorage.getItem(ASK_KEY)) || 0;
  } catch {
    /* no storage: ask */
  }
  if (Date.now() - last < ASK_EVERY) return;
  const started = Date.now();
  const tick = () => {
    // wait for the staged reveal (max 9 s), then a short beat so the result sinks in first
    if (revealing() && Date.now() - started < 9000) return void setTimeout(tick, 400);
    setTimeout(() => {
      if (document.querySelector('.fb-sheet')) return;
      try {
        localStorage.setItem(ASK_KEY, String(Date.now()));
      } catch {
        /* fine */
      }
      openFeedback({ screen: 'run_end', ...ctx }, true);
    }, 1200);
  };
  setTimeout(tick, 600);
}

/** Header feedback button + the announcement banner. */
export function mountFeedback() {
  const header = document.querySelector('header');
  if (header && !header.querySelector('.fb-open')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fb-open small';
    b.dataset.sfx = 'none';
    // the bulb alone did not say what it was (playtest 2026-12-11): a word beside it, and the full name on hover
    const label = () => {
      b.innerHTML = `${icon('bulb')}<span class="fb-open-t">${L('ความเห็น', 'Feedback')}</span>`;
      b.title = L('ส่งความเห็นหรือแจ้งปัญหา (คนทำเกมอ่านทุกข้อความ)', 'Send feedback or report a problem (the team reads every message)');
      b.setAttribute('aria-label', L('ส่งความเห็น', 'Send feedback'));
    };
    label();
    // the language switch sets <html lang>: the word follows it
    new MutationObserver(label).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    b.addEventListener('click', () => openFeedback());
    header.appendChild(b);
  }
  // the screens' own feedback buttons (feedbackBtnHTML)
  document.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.closest?.('[data-fb]')) openFeedback();
  });
  void fetch('/api/announce')
    .then((r) => (r.ok ? r.json() : null))
    .then((a: { on: boolean; th?: string; en?: string; at?: number } | null) => {
      if (!a?.on) return;
      const text = getLang() === 'en' ? a.en || a.th : a.th || a.en;
      if (!text) return;
      const key = 'mochi.announce.' + a.at;
      try {
        if (localStorage.getItem(key)) return;
      } catch {
        /* show it */
      }
      const bar = document.createElement('div');
      bar.className = 'announce';
      bar.setAttribute('role', 'status');
      bar.innerHTML = `<span></span><button type="button" aria-label="${L('ปิด', 'Close')}" data-sfx="none">×</button>`;
      bar.querySelector('span')!.textContent = text;
      bar.querySelector('button')!.addEventListener('click', () => {
        bar.remove();
        try {
          localStorage.setItem(key, '1');
        } catch {
          /* fine */
        }
      });
      document.body.appendChild(bar);
    })
    .catch(() => {});
}
