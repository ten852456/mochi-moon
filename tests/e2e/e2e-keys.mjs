// Keyboard-only play (src/web/ui/hotkeys.ts): a whole run at 1280x720 without the mouse, then the key caps hidden on
// an upright touch phone. Usage (fresh local server, see README.md): node e2e-keys.mjs <baseUrl> <outDir>
//
// Town: Enter = Play → hero pick: 1-3 pick a hero, Enter = Start → shop: 1-5 buy (an upgrade with two branches opens
// the branch picker: 1 / 2, A / B or ← / → highlight, Enter takes it, Esc closes), Space = fight → fight: Space =
// skip → result: Enter = next day (a held Enter does not also act on the next screen) → relic 1-3, last chance 1-3,
// mark 1-9 → run end: Enter skips the reveal, Enter = play again (the same hero, straight to the day-1 shop).
import { VIEWPORTS, ok, session, summary } from './lib.mjs';

const runOf = (s) => s.p.evaluate(() => JSON.parse(localStorage.getItem('arena.run.v7') || 'null'));
const key = async (s, k, wait = 500) => {
  await s.p.keyboard.press(k);
  await s.p.waitForTimeout(wait);
};
/** caps on screen (the CSS shows them only with a fine pointer) */
const capsShown = (s) => s.p.evaluate(() => [...document.querySelectorAll('#panel .kb-hint')].filter((k) => getComputedStyle(k).display !== 'none' && k.getClientRects().length).map((k) => k.textContent));

async function desktop() {
  const vp = VIEWPORTS.desktop;
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' } });
  try {
    await s.open();
    await s.waitView('town');
    await s.p.waitForTimeout(800);
    ok(`${L}: town: the big Play button shows its key (⏎)`, (await s.text('.tn-play .kb-hint')) === '⏎', await s.text('.tn-play'));
    await s.shot('town-keys');
    await key(s, 'Enter', 1400);
    ok(`${L}: town: Enter = Play opens the hero pick`, await s.waitView('title'));
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(900);
    // typing in the name box never picks a hero
    await s.p.locator('#name').focus();
    await key(s, '2', 300);
    ok(`${L}: hero pick: a digit typed in the name box picks nothing`, !(await s.has('.pickv.has-focus')));
    await s.p.locator('#name').press('Backspace');
    await s.p.evaluate(() => document.activeElement?.blur());
    const caps = await capsShown(s);
    ok(`${L}: hero pick: the cards show their keys`, ['1', '2', '3'].every((c) => caps.includes(c)), caps.join(' '));
    await s.shot('pick-keys');
    // the mode moon answers M (its cap is hidden: the moon is round); Esc keeps the mode
    ok(`${L}: hero pick: the mode moon is on M`, (await s.count('.amm-moon[data-key="m"]')) === 1);
    await key(s, 'm', 1400);
    ok(`${L}: hero pick: M opens the mode cards`, (await s.count('.amm-card')) >= 2);
    await key(s, 'Escape', 1400);
    ok(`${L}: hero pick: Esc closes them and keeps the mode`, (await s.count('.amm-card')) === 0 && (await s.view()) === 'title');
    await key(s, '1', 900);
    ok(`${L}: hero pick: 1 opens the first hero, Start takes the focus`, (await s.has('.pickv.has-focus')) && (await s.p.evaluate(() => document.activeElement?.matches('.pk-start'))));
    await key(s, 'Escape', 700);
    ok(`${L}: hero pick: Esc goes back to the three cards`, !(await s.has('.pickv.has-focus')) && (await s.view()) === 'title');
    await key(s, '2', 900);
    await s.shot('pick-focused');
    await key(s, 'Enter', 1800);
    ok(`${L}: hero pick: Enter = Start opens the day-1 shop`, await s.waitView('shop'));

    let fights = 0;
    let relics = 0;
    let lastDay = 0;
    const seen = { branch: false, branchKeys: false, splash: false, lc: false, mark: false, held: null };
    for (let guard = 0; guard < 120; guard++) {
      const v = await s.view();
      if (v === 'over') break;
      if (v === 'relic') {
        relics++;
        if (await s.has('.day-splash:not(.out)')) await key(s, 'Enter', 500);
        if (relics === 1) {
          const rc = await capsShown(s);
          ok(`${L}: relic: the 3 relics show 1-3, skip shows X`, ['1', '2', '3', 'X'].every((c) => rc.includes(c)), rc.join(' '));
          await s.shot('relic-keys');
        }
        await key(s, '1', 900);
        ok(`${L}: relic: 1 takes the first relic`, (await s.view()) !== 'relic' || relics > 3);
        continue;
      }
      if (v === 'lastchance') {
        seen.lc = true;
        await s.shot('lastchance-keys');
        await key(s, '3', 900);
        continue;
      }
      if (v === 'mark') {
        seen.mark = true;
        await key(s, '1', 900);
        continue;
      }
      if (v === 'fighting') {
        await key(s, 'Space', 1200);
        continue;
      }
      if (v === 'result') {
        await key(s, 'Enter', 900);
        continue;
      }
      if (v !== 'shop') {
        await s.p.waitForTimeout(600);
        continue;
      }
      const r = await runOf(s);
      if (await s.has('.day-splash:not(.out)')) {
        await key(s, 'Enter', 450);
        if (!seen.splash) ok(`${L}: shop: Enter closes the day card`, !(await s.has('.day-splash:not(.out)')));
        seen.splash = true;
      }
      if (r.day !== lastDay) {
        lastDay = r.day;
        // buy with the number keys: every card the shop lets you buy, the branch picker by keys
        for (let i = 0; i < 8; i++) {
          const idx = await s.p.evaluate(() => {
            return [...document.querySelectorAll('.shopv .card.offer[data-tip^="s:"]')].slice(0, 5).findIndex((c) => {
              const b = c.querySelector('button.buy');
              return b && !b.disabled;
            });
          });
          if (idx < 0) break;
          const g0 = (await runOf(s)).gold;
          await key(s, String(idx + 1), 600);
          if (await s.has('.bp-modal')) {
            if (!seen.branch) {
              seen.branch = true;
              ok(`${L}: branch picker: opens from its number key, the first branch highlighted`, await s.p.evaluate(() => !!document.activeElement?.closest('.bp-opt')));
              await key(s, 'Escape', 500);
              ok(`${L}: branch picker: Esc closes it, nothing bought`, !(await s.has('.bp-modal')) && (await runOf(s)).gold === g0);
              await key(s, String(idx + 1), 600);
              await s.shot('branch-keys');
            }
            await key(s, 'ArrowRight', 300);
            const second = await s.p.evaluate(() => document.activeElement === document.querySelectorAll('.bp-opt button.buy')[1]);
            await key(s, 'b', 200);
            await key(s, '1', 200);
            const first = await s.p.evaluate(() => document.activeElement === document.querySelectorAll('.bp-opt button.buy')[0]);
            await key(s, '2', 300);
            const v2 = await s.p.evaluate(() => document.activeElement?.dataset.v);
            await key(s, 'Enter', 700);
            const after = await runOf(s);
            const pass = second && first && !(await s.has('.bp-modal')) && after.gold < g0 && after.skills.some((k) => k.v === v2);
            if (!seen.branchKeys) ok(`${L}: branch picker: → / 1 / 2 highlight, Enter takes the highlighted branch`, pass, `→ ${second}, 1 ${first}, took ${v2}, gold ${g0} → ${after.gold}`);
            seen.branchKeys = true;
            if (await s.has('.bp-modal')) await key(s, 'Escape', 300);
          }
          if ((await runOf(s)).gold === g0) break; // nothing more to buy
        }
        if (fights === 0) {
          ok(`${L}: shop: the number keys bought cards`, (await runOf(s)).skills.length > 0);
          await s.shot('shop-keys');
        }
      }
      await key(s, 'Space', 700);
      if ((await s.view()) === 'shop') await key(s, 'Space', 700); // the first press may only point at a card you can still buy
      if (!(await s.waitView('fighting', 5000))) {
        ok(`${L}: shop: Space starts the fight`, false, await s.view());
        break;
      }
      fights++;
      if (fights === 1) {
        await s.p.waitForTimeout(1200);
        ok(`${L}: fight: the skip button shows Space`, (await capsShown(s)).includes('Space'));
        await s.shot('fight-keys');
      }
      await key(s, 'Space', 1200);
      if (fights === 1) ok(`${L}: fight: Space skips to the result`, await s.waitView('result', 6000), await s.view());
      else await s.waitView('result', 6000);
      if (fights === 1) {
        await s.p.waitForTimeout(600);
        ok(`${L}: result: the next-day button shows ⏎`, (await s.text('.rv-next .kb-hint')) === '⏎');
        await s.shot('result-keys');
        // a held Enter: the first press goes to the next day, its repeats do nothing on the next screen
        const before = await runOf(s);
        await s.p.keyboard.down('Enter');
        await s.p.waitForTimeout(250);
        for (let i = 0; i < 4; i++) {
          await s.p.keyboard.down('Enter'); // repeat
          await s.p.waitForTimeout(60);
        }
        await s.p.keyboard.up('Enter');
        await s.p.waitForTimeout(600);
        const after = await runOf(s);
        const v2 = await s.view();
        seen.held = ['shop', 'relic', 'lastchance', 'over'].includes(v2) && after.gold === before.gold && after.skills.length === before.skills.length;
        ok(`${L}: result: Enter goes on (a held Enter does not also act on the next screen)`, seen.held, `${v2}, gold ${before.gold} → ${after.gold}`);
      } else await key(s, 'Enter', 900);
    }
    ok(`${L}: run: reaches the run end by keys`, await s.waitView('over', 8000), `${fights} fights, ${relics} relics, last chance ${seen.lc}, mark ${seen.mark}`);
    ok(`${L}: run: a branch came up and was taken by keys`, seen.branchKeys, seen.branchKeys ? '' : 'no two-branch upgrade offered this run');
    await s.p.waitForTimeout(1500);
    await key(s, 'Escape', 900); // skips the staged reveal (Esc never starts a new run)
    await s.p.waitForTimeout(2500);
    ok(`${L}: run end: still on the run end after Esc`, (await s.view()) === 'over', await s.view());
    await s.shot('run-end-keys');
    ok(`${L}: run end: Play again shows its key`, await s.visible('.re-again .re-kbd, .re-again .kb-hint'));
    const ended = await runOf(s);
    await key(s, 'Enter', 1400);
    if ((await s.view()) === 'over') await key(s, 'Enter', 1400); // the reveal was still going
    const next = await runOf(s);
    ok(`${L}: run end: Enter = play again starts the same hero in the day-1 shop`, (await s.view()) === 'shop' && next?.hero === ended?.hero && next?.id !== ended?.id && next?.day === 1 && next?.wins === 0, `${await s.view()} ${ended?.hero} → ${next?.hero} day ${next?.day}`);
    s.clean('keyboard run');
  } finally {
    await s.close();
  }
}

/** the concede question by keys (Esc = no, Enter = yes), and the caps' absence on an upright touch phone */
async function phone() {
  const vp = VIEWPORTS.phone;
  const L = vp.label;
  const s = await session(vp);
  try {
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 5000);
    await s.p.waitForTimeout(800);
    await s.tap('.pk-card', 900);
    await s.tap('.pk-start', 1800);
    await s.waitView('shop');
    await s.p.waitForTimeout(800);
    const caps = await capsShown(s);
    ok(`${L}: shop: no key caps on a touch screen`, caps.length === 0, caps.join(' '));
    await s.shot('shop-no-keys');
    await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
    ok(`${L}: concede: the question opens`, await s.has('.concede-box'));
    await key(s, 'Escape', 500);
    ok(`${L}: concede: Esc = keep playing`, !(await s.has('.concede-box')) && (await s.view()) === 'shop');
    await s.tap('.concede-btn[data-a="concede"], [data-a="concede"]', 500);
    await s.p.evaluate(() => document.activeElement?.blur());
    await key(s, 'Enter', 1200);
    ok(`${L}: concede: Enter = yes, give up`, await s.waitView('over', 5000), await s.view());
    s.clean('touch');
  } finally {
    await s.close();
  }
}

/** the Tower window by keys: its caps, an explain card (Enter opens, Esc closes only the card), Esc closes the window */
async function towerKeys() {
  const vp = VIEWPORTS.desktop;
  const L = vp.label;
  const s = await session(vp, { keys: { 'mochi.lang': 'en' } });
  try {
    const heroes = ['knight', 'assassin', 'pyro'];
    const stub = (url, change) =>
      s.p.route(url, async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const r = await route.fetch();
        const j = await r.json().catch(() => null);
        if (!j || typeof j !== 'object') return route.fulfill({ response: r });
        change(j);
        await route.fulfill({ response: r, json: j });
      });
    await stub('**/api/farm?*', (j) => { j.owned = heroes; });
    await stub('**/api/vault?*', (j) => { for (const hero of heroes) (j.saves ??= {})[hero] = { hero, runId: 'e2e-' + hero, build: { hero, skills: [] }, wins: 3, losses: 2, mode: 'casual', at: Date.now() }; });
    await s.open();
    await s.waitView('town');
    await s.p.waitForTimeout(900);
    await key(s, 't', 1800);
    ok(`${L}: tower: T opens the Tower with a team of three`, (await s.count('.tw-card .tw-who')) === 3, await s.text('.tw'));
    const caps = await capsShown(s);
    ok(`${L}: tower: the climb bar shows Enter, P and A`, ['⏎', 'P', 'A'].every((c) => caps.includes(c)), caps.join(' '));
    await s.shot('tower-keys');
    await s.p.locator('.tw-card .it-stat').first().focus();
    await key(s, 'Enter', 400);
    ok(`${L}: tower: Enter on a stat opens its card, no climb starts`, (await s.visible('#ix-card')) && (await s.view()) === 'town');
    await key(s, 'Escape', 400);
    ok(`${L}: tower: Esc closes the card first`, !(await s.visible('#ix-card')) && (await s.has('.town-box')));
    await key(s, 'Escape', 600);
    ok(`${L}: tower: the next Esc closes the window`, !(await s.has('.town-box')));
    s.clean('tower keys');
  } finally {
    await s.close();
  }
}

await desktop();
await towerKeys();
await phone();
summary('e2e-keys.json');
