// Three UI checks (branch feat/ux-titles-rewards-demo-keys), in Node with no browser:
// 1. titles show how they are earned: the profile's title picker (shared/rank.ts TitleDef.how, earned ✓ and locked 🔒)
//    and the stardust titles (records.ts TITLES) with the stardust each takes
// 2. the end of a Tower climb and of the Knight demo show what that run earned (the climb's server rewards; the demo's
//    coins, floors and skills, counted from the same fights and loot the scene played)
// 3. the demo's skills are picked by tap only: no number-key pick, no key badge, no focus highlight
// Part of npm test.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import type { TitleId } from '../src/shared/rank';

// the web modules import their CSS (Vite bundles it): in Node a .css import is an empty module,
// and Vite's import.meta.env (BASE_URL, DEV …) is given its production values
// Phaser needs a canvas: the HTML builders checked here never run it, so it is an inert stand-in (any property, any call)
const INERT = 'const f = function () {}; const p = new Proxy(f, { get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : p), apply: () => p, construct: () => p }); export default p;';
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'phaser' || spec.startsWith('phaser/')) return { url: `data:text/javascript,${encodeURIComponent(INERT)}`, format: 'module', shortCircuit: true };
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const r = next(url, ctx);
    if (!url.includes('/src/web/') || r.source == null) return r;
    const src = String(r.source).replace(/import\.meta\.env\b/g, '({ BASE_URL: "/", DEV: false, PROD: true, MODE: "production" })');
    return { ...r, source: src };
  },
});

const g = globalThis as Record<string, unknown>;
g.location ??= new URL('http://localhost/play/');
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
g.sessionStorage ??= g.localStorage;
g.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// a do-nothing DOM for modules that touch it when they load (towerUI's imports); the checks only build HTML strings
const el = (): Record<string, unknown> => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, appendChild() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
g.document ??= { ...el(), body: el(), documentElement: el(), head: el(), createElement: el, getElementById: () => null, fonts: { ready: Promise.resolve() } };
g.window ??= g;
g.addEventListener ??= () => {};
g.navigator ??= { userAgent: 'node' };

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const has = (html: string, s: string) => html.includes(s);
const escTxt = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ---------- 1. title conditions ----------
const RK = await import('../src/shared/rank');
const R = await import('../src/web/features/records/records');
const P = await import('../src/web/features/records/pages');
{
  const lad = R.stardustLadder(250);
  check('stardust titles: every one, with its stardust total', lad.length === R.TITLES.length && lad.every((x, i) => x.at === R.TITLES[i].at));
  check('stardust titles: reached up to the total, the one held now marked', lad.filter((x) => x.got).length === 3 && lad.findIndex((x) => x.now) === 2, JSON.stringify(lad.map((x) => [x.at, x.got, x.now])));
  check('stardust titles: 0 holds the first one', R.stardustLadder(0).filter((x) => x.now).length === 1 && R.stardustLadder(0)[0].now);

  const earned: TitleId[] = ['tower5', 'tierHalf'];
  const card = { name: 'Tester', title: 'tower5', tier: 'crescent', step: 1, pts: 0, place: null, badges: [], frame: null };
  const profile = {
    name: 'Tester', runs: 3, wins: 12, losses: 4, bestWins: 6, stardust: 250, last: [], local: false,
    rank: { season: 's1', mult: 1, pts: 0, peak: 0, runs: 3, tier: 'crescent', step: 1, checkpoint: 0, next: null, place: null, players: 1, titles: earned, title: 'tower5', badges: [], picked: null, stats: { runs: 3, tenWins: 0, bestStreak: 4, towerBest: 6 }, card },
  } as unknown as Parameters<typeof P.profilePage>[0];
  const html = P.profilePage(profile, 'Tester', false);
  const missing = RK.TITLES.filter((t) => !has(html, escTxt(t.how.th)) && !has(html, escTxt(t.how.en)));
  check('profile: every title shows how it is earned', !missing.length, missing.map((t) => t.id).join(', '));
  const btn = (id: string) => html.match(new RegExp(`<button class="rk-tt got[^"]*"[^>]*data-i="${id}"[^>]*>[\\s\\S]*?</button>`))?.[0] ?? '';
  check('profile: an earned title is a button with ✓ and its condition', has(btn('tower5'), '✓') && has(btn('tierHalf'), '✓') && has(btn('tower5'), 'rk-how'));
  const locked = html.match(/<span class="rk-tt locked"[\s\S]*?<\/span><\/span>|<span class="rk-tt locked"[^>]*>[\s\S]*?<\/small><\/span>/g) ?? [];
  check('profile: every locked title shows 🔒 and its condition', locked.length === RK.TITLES.length - earned.length && locked.every((x) => has(x, '🔒') && has(x, 'rk-how')), `${locked.length} locked`);
  check('profile: the earned count', /\b2\/14\b/.test(html) || has(html, `2/${RK.TITLES.length}`));
  const dust = html.match(/<ol class="rk-dust">[\s\S]*?<\/ol>/)?.[0] ?? '';
  check('profile: the stardust titles list every name with its stardust', (dust.match(/<li/g) ?? []).length === R.TITLES.length && R.TITLES.slice(1).every((t) => has(dust, String(t.at))));
  check('profile: the next stardust title and what it takes', has(html, `${450 - 250}`));
}

// ---------- 2a. the Tower climb's rewards on its last screen ----------
const TU = await import('../src/web/features/tower/towerUI');
{
  const base = { climb: { reached: 6, floors: [{ n: 6, cleared: false }] }, counted: true, taster: false, team: { heroes: [] }, floorsFull: [] };
  const c = { ...base, rewards: { ore: 37, moonstone: 2, firstClear: [5], eggs: ['tower'], eggsMissed: 1 } } as unknown as Parameters<typeof TU.climbDoneHTML>[0];
  const done = TU.climbDoneHTML(c);
  check('climb end: reached floor', has(done, 'F6'));
  check('climb end: the ore and moonstone the server gave', has(done, '+37') && has(done, '+2'));
  check('climb end: first clears, eggs and a full bag', has(done, 'F5') && has(done, 'tw-egg') && has(done, 'tw-egg-miss'));
  check('climb end: a button to the full result', has(done, 'data-a="tcBack"'));
  check('climb end: the result page shows the same chips', TU.rewardChips(c).length === 5);
  const gearClimb = { ...base, rewards: { ore: 0, moonstone: 0, firstClear: [], gear: [{ floor: 5, slot: 'weapon', parts: 3 }, { floor: 20, choice: 'c1', tier: 3 }], light: { zone: 0, shards: 4 } } } as unknown as Parameters<typeof TU.climbDoneHTML>[0];
  const gd = TU.climbDoneHTML(gearClimb);
  check('climb end: equipment drops and light shards', has(gd, '+3') && has(gd, 'T3') && has(gd, '+4'), String((gd.match(/tw-rw/g) ?? []).length));
  check('climb end: the result page leaves equipment to its own block', TU.rewardChips(gearClimb).length === 0 && TU.rewardChips(gearClimb, true).length === 3);
  const practice = { ...base, counted: false, rewards: { ore: 0, moonstone: 0, firstClear: [] } } as unknown as Parameters<typeof TU.climbDoneHTML>[0];
  check('climb end: practice says it gives nothing', !has(TU.climbDoneHTML(practice), 'tw-rw') && /Practice|ฝึก/.test(TU.climbDoneHTML(practice)));
  const ui = fs.readFileSync('src/web/app/ui.ts', 'utf8');
  check('climb end: the card sits on the scene, not in the drawer (closed on phones)', /fv-arena">\$\{stageSlot\(false, 'fv-slot'\)\}\$\{ctl\}\$\{done\}/.test(ui) && /t\.mode === 'tower' \? TU\.climbDoneHTML\(c\)/.test(ui));
}

// ---------- 2b. the demo's rewards on its last screen ----------
const D = await import('../src/web/features/demo/demoSim');
{
  // a whole demo: every pick the first of its offer, every floor played
  let s = D.newDemo(12345);
  while (!s.done) {
    if (s.offer) s = D.pickSkill(s, s.offer[0]);
    s = D.afterFloor(s);
  }
  const r = D.demoRewards(s);
  const fights = D.FLOORS.map((_, f) => D.fightOut(f, D.picksFor(f, s.picks)).end);
  const cleared = D.FLOORS.filter((_, f) => fights[f] === 'clear').map((x) => x.n);
  check('demo end: the floors it cleared are the fights the scene played', JSON.stringify(r.cleared) === JSON.stringify(cleared), `${r.cleared.join(',')} (boss ${fights[D.BOSS_FLOOR]})`);
  check('demo end: the boss is not counted (the Knight falls there)', !r.cleared.includes(D.FLOORS[D.BOSS_FLOOR].n));
  check('demo end: the coins are what the loot dropped', r.coins === r.cleared.reduce((a, n) => a + D.demoCoins(n), 0) && r.coins > 0, String(r.coins));
  check('demo end: the skills learned', r.skills[0] === D.STARTER.id && r.skills.length === 1 + s.picks.length);
  const mid = D.demoRewards(D.afterFloor(D.pickSkill(D.newDemo(7), D.newDemo(7).offer![0])));
  check('demo: part-way, only the floors played so far', mid.cleared.length <= 1);
  const scene = fs.readFileSync('src/web/features/tower/towerScene.ts', 'utf8');
  check('demo: the scene drops demoCoins(n) coins (the same count)', /add\(demoCoins\(n\), 'coin'/.test(scene));
  const ui = fs.readFileSync('src/web/features/demo/demoUi.ts', 'utf8');
  check('demo end: the fall card shows the rewards', /rewardsHTML\(demoRewards\(state\)\)/.test(ui) && /Demo rewards stay in the demo/.test(ui));
}

// ---------- 3. no keyboard pick or highlight in the demo ----------
{
  const ui = fs.readFileSync('src/web/features/demo/demoUi.ts', 'utf8');
  const css = fs.readFileSync('src/web/features/demo/demo.css', 'utf8');
  const onKey = ui.slice(ui.indexOf('function onKey('), ui.indexOf("document.addEventListener('keydown', onKey"));
  check('demo keys: the number keys pick nothing', onKey.length > 0 && !/pick\(/.test(onKey));
  check('demo keys: no number badge on the skills', !/<kbd>/.test(ui) && !/dm-skill kbd/.test(css));
  check('demo keys: skills are out of the tab order', /class="dm-skill \$\{s\.kind\}"[^>]*tabindex="-1"/.test(ui));
  check('demo keys: the pick card takes the focus, not a skill', /\.dm-pop \.dm-pick/.test(ui) && /card\.focus\(/.test(ui));
  check('demo keys: no focus highlight on a skill', !/dm-skill:focus-visible/.test(css) && /#demo \.dm-skill:focus,#demo \.dm-pick:focus\{outline:none\}/.test(css));
  check('demo keys: a mouse hover still lights a skill', /#demo \.dm-skill:hover\{/.test(css));
  // outside the demo the shop's keys are untouched
  const shop = fs.readFileSync('src/web/app/ui.ts', 'utf8');
  check('outside the demo: the shop keys are still bound', /shopKey\(e\)/.test(shop));
}

// ---------- 5. Arena on chain: Start and the rolls wait visibly for a slow RPC ----------
{
  const ui = fs.readFileSync('src/web/app/ui.ts', 'utf8');
  check('chain: a roll (reroll, wish, …) redraws as soon as it is sent', /async function chainRollUi[\s\S]*?busy = true;\r?\n {2}render\(\);/.test(ui));
  check('chain: Start redraws as soon as it is sent', /async function chainStart[\s\S]*?busy = true;\r?\n {2}render\(\);/.test(ui));
  check('chain: every render marks Start and the rolls disabled while busy', /markChainWait\(\);\r?\n {2}IC\.keepItemCard/.test(ui) && /\['start', \.\.\.Object\.keys\(CHAIN_ROLL\)\]/.test(ui) && /el\.disabled = true/.test(ui));
  // a Sprint opens on its day-1 relic pick, on chain as off chain (the chain's run decides the screen)
  check('chain: after the hero pick the screen follows the run\'s phase (a Sprint\'s day-1 relic)', /heroVoice\(hero, 'pick', true\);[\s\S]{0,160}view = phaseView\(run!\);/.test(ui) && !/heroVoice\(hero, 'pick', true\);\s*view = 'shop';/.test(ui));
  check('the shop never shows while the run is in another phase (relic, last chance, mark)', /if \(view === 'shop' && run && runActive\(\) && run\.phase !== 'shop'\) view = phaseView\(run\);/.test(ui));
  // a wallet approval slower than a blockhash lasts (~36 s on devnet) is asked again, not a failed connect
  const ch = fs.readFileSync('src/web/features/chain/chain.ts', 'utf8');
  const stale = /blockhash not found|block height exceeded/i;
  check('chain: an expired blockhash is recognised (preflight and confirm wording)', stale.test('Transaction simulation failed: Blockhash not found') && stale.test('Signature x has expired: block height exceeded.') && !stale.test('custom program error: 0x1771'));
  check('chain: the setup and owner sends ask the wallet again when the approval ran out of time', /signedTee = \(await sendOwnerPlan\(/.test(ch) && /return \(await sendOwnerPlan\(groups, groups\.length\)\)\.sigs;/.test(ch) && /instanceof StaleSign\) \|\| round >= 2/.test(ch) && /groups = groups\.slice\(i\);/.test(ch));
  check('chain: the setup approval says how long the player has', /approve within 30 s/.test(ch));
  const hk = fs.readFileSync('src/web/ui/hotkeys.ts', 'utf8');
  check('key caps the page adds are marked, so the DOM patch never stacks caps', /kb\.dataset\.deco = '1'/.test(hk));
}

if (fails) {
  console.error(`ux: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('ux: title conditions, run-end rewards (Tower, demo) and the demo without keyboard picks');
// the web modules leave timers running (polls, the clock): the checks are done
process.exit(0);
