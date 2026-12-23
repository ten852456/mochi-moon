// Three UI checks (branch feat/ux-titles-rewards-demo-keys), in Node with no browser:
// 1. titles show how they are earned: the profile's title picker (shared/rank.ts TitleDef.how, earned ✓ and locked 🔒)
//    and the stardust titles (records.ts TITLES) with the stardust each takes
// 2. the end of a Tower climb and of the Knight demo show what that run earned (the climb's server rewards; the demo's
//    coins, floors and skills, counted from the same fights and loot the scene played)
// 3. the demo's skills are picked by tap only: no number-key pick, no key badge, no focus highlight
// 4. each Tower floor shows the rewards it really gave (stardust a floor on chain, eggs on their floor, the scene's loot)
// Part of npm test.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { setLangValue } from '../src/shared/i18n';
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

// ---------- a Ranked score on chain reads the same on the profile, the leaderboard and the wallet panel ----------
{
  const { bestRunText, runOfScore } = await import('../src/web/features/chain/runScore');
  const { leaderboardPage } = await import('../src/web/features/records/pages');
  setLangValue('en');
  // the row of season 7's board (onchain/docs/DEVNET-LAYOUT8.md): score 59287, 5 wins, 8 losses
  check('score: 59287 = 5 wins, 8 losses, day 13', JSON.stringify(runOfScore(59287)) === '{"wins":5,"losses":8,"day":13}');
  check('score: a perfect run', bestRunText(10 * 10_000 + 100 * 100 + 90) === '10W · 0L · day 10', bestRunText(110_090));
  // every result a run can end with reads back exactly (program lib.rs run_score)
  let wrong = '';
  for (let w = 0; w <= 10; w++) for (let l = 0; l <= 16; l++) for (let d = 1; d <= 30; d++) {
    const r = runOfScore(w * 10_000 + (100 - l) * 100 + (100 - d));
    if (r.wins !== w || r.losses !== l || r.day !== d) wrong ||= `${w}/${l}/${d} read as ${r.wins}/${r.losses}/${r.day}`;
  }
  check('score: every wins / losses / day reads back exactly', !wrong, wrong);
  check('score: no finished Ranked run', bestRunText(0) === 'none yet');
  const lb = { entries: [{ rank: 1, name: 'Mochi#1A2B', score: 59287, wins: 5, losses: 8, day: 13, me: true }], chain: { note: 'from the chain' } };
  const html = leaderboardPage('moon', lb, false, []);
  check('leaderboard on chain: wins, losses and day, never the raw score or Moon Points', !/59,?287|Moon Points/.test(html) && html.includes('<b>5</b><span>W</span><em>8</em><span>L</span><span>day 13</span>'));
  const server = leaderboardPage('moon', { entries: [{ rank: 1, name: 'A', score: 340, pts: 340 }], moon: { on: true, start: 1 } }, false, []);
  check('leaderboard on the server: Moon Points as before', server.includes('<b>340</b>'));
}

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

// ---------- 4. the Tower's floors: each cleared floor's real rewards (the scene's loot and the floor panel) ----------
{
  const TL = await import('../src/shared/towerLoot');
  const TWs = await import('../src/sim/tower');
  const floors = TWs.floorsFor(7, 20_000, 2);
  const all = floors.map((f) => ({ n: f.n, kind: f.kind, cleared: true }));
  check('tower floors: bosses on F5, F10, F15, F20', all.filter((f) => f.kind !== 'normal').map((f) => f.n).join() === '5,10,15,20');
  const base = TL.floorLootBase(all, { ore: 2, oreFloors: 15, dust: true });
  const tot = TL.lootTotal(base);
  check('chain: a little stardust a floor (1, a boss 3): 28 for all 20, as climb.rs climb_dust', tot.stardust === 28 && base[4].stardust === 3 && base[3].stardust === 1, String(tot.stardust));
  check('chain: ore 2 a floor up to F15 (30)', tot.ore === 30 && base[15].ore === 0);
  // the server: eggs on the floor they rolled on, gear on its floor, light shards in the zone the climb stopped in
  const seven = all.slice(0, 7).concat([{ n: 8, kind: 'normal', cleared: false }]);
  const sv = TL.serverFloorLoot(seven, { moonstone: 0, firstClear: [5], gear: [{ floor: 5 }], light: { zone: 1, shards: 3 } }, new Map([[6, { got: ['tower'], missed: 0 }], [2, { got: [], missed: 1 }]]), { ore: 2, oreFloors: 19, firstMoon: [10, 20], top: 20, zoneFloors: 5 });
  const at = (n: number) => sv.find((e) => e.n === n)!;
  check('server: only cleared floors, no stardust off chain', sv.length === 7 && TL.lootTotal(sv).stardust === 0);
  check('server: the egg on F6, the full-bag loss on F2', at(6).eggs.length === 1 && at(2).missed === 1 && TL.lootTotal(sv).eggs === 1);
  check('server: the F5 boss drop and first clear on F5', at(5).gear === 1 && at(5).first && !at(4).first);
  check('server: light shards on F6, F7 (zone 2), the damage share on F7', at(6).shards === 1 && at(7).shards === 2 && TL.lootTotal(sv).shards === 3);
  // Moonstone: the F10 first clear on F10, the weekly top floor on F20
  const moon = TL.floorLootBase(all, { ore: 2, oreFloors: 15, dust: true });
  TL.addClears(moon, [10, 15, 20], { firstMoon: [10, 20], top: 20, total: 3 });
  check('Moonstone on its floors: F10 1, F20 2 (first clear + weekly)', moon[9].moonstone === 1 && moon[19].moonstone === 2 && moon[14].moonstone === 0 && moon[14].first);
  // the chain client: the egg rolls replayed exactly as the program rolls them (climb.rs test egg_rolls_match_the_browser)
  const RNG = await import('../src/sim/rng');
  const h = RNG.hashSeed('tower-eggs', 3_000_000_123, 7);
  const r = new RNG.Rng(h);
  check('chain egg rolls: the browser seed and rolls = the program (pinned in climb.rs)', h === 3_058_075_991 && Math.round(r.next() * 2 ** 32) === 3_509_421_464 && Math.round(r.next() * 2 ** 32) === 3_040_203_307);
  // the panel after a floor is won
  const panel = TU.floorGotHTML(5, base[4]);
  check('floor panel: the floor and its rewards', has(panel, 'F5') && has(panel, '+2') && has(panel, '+3') && has(panel, 'aria-live'));
  check('floor panel: a floor that gave nothing says so', /No reward on this floor|ชั้นนี้ไม่มีรางวัล/.test(TU.floorGotHTML(16, { ...base[15], stardust: 0 })));
  check('end card: the chain climb\'s stardust', TU.rewardChips({ rewards: { ore: 0, moonstone: 0, firstClear: [], stardust: 28 } } as never).some((x) => x.includes('+28')));
  // the scene drops exactly the floor's rewards, never a fixed picture
  const scene = fs.readFileSync('src/web/features/tower/towerScene.ts', 'utf8');
  check('scene: the loot comes from the floor\'s rewards (no fixed shards or boss gems)', /rewards\.floors\?\.find/.test(scene) && !/BOSS_DROPS|GIFT_FLOOR/.test(scene) && /if \(!items\.length\) return;/.test(scene));
  const ui = fs.readFileSync('src/web/app/ui.ts', 'utf8');
  check('climb view: the floor panel shows on a won floor of a counted climb', /onLoot: \(n, loot\)/.test(ui) && /c\.counted \|\| c\.taster \? \{ n, loot \}/.test(ui) && /\$\{done\}\$\{got\}/.test(ui));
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

// ---------- names: a player is never shown as a wallet address ----------
{
  const { namelessTag } = await import('../src/web/features/chain/chain');
  const { profilePage } = await import('../src/web/features/records/pages');
  setLangValue('en');
  const key = '5tLDg7c2cY7m1Q9sPq3uXh8w4nRkZbVtJeAoFNXi';
  check('names: no name yet reads as a player, not an address', namelessTag(key) === 'Player FNXi', namelessTag(key));
  const p = { runs: 1, wins: 5, losses: 8, stardust: 0, bestWins: 5, last: [], local: true };
  const page = (naming?: 'rename' | 'choose' | 'fixed') => profilePage(p, 'Mochi#1A2B', false, undefined, '', naming);
  check('profile: the claimed name is the title', page('fixed').includes('Mochi#1A2B</h2>'));
  check('profile: a claimed name is for good, no rename box', !/data-a="(rename|chainName)"/.test(page('fixed')));
  check('profile: a wallet with no name can choose one', page('choose').includes('data-a="chainName"') && !page('choose').includes('data-a="rename"'));
  check('profile: the server game still renames', page().includes('data-a="rename"') && !page().includes('data-a="chainName"'));
}

if (fails) {
  console.error(`ux: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('ux: title conditions, run-end rewards (Tower, demo) and the demo without keyboard picks');
// the web modules leave timers running (polls, the clock): the checks are done
process.exit(0);
