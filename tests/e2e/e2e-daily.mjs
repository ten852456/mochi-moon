// Moon Gift, the daily reward (features/town/dailyGift.ts, server routes/daily.ts), in a real browser.
// A new player opens the town: the Today card has the Moon Gift row with its dot and a Claim button, and Today's
// count includes it. One tap claims: the week window opens with day 1 stamped and what it paid, the wood is in the
// town, the row turns done with tomorrow's gift. A reload keeps it claimed, a second claim through the API is refused,
// Escape closes the window and "see the week" opens it again. The window fits an upright phone.
// Usage: node e2e-daily.mjs <baseUrl> <outDir>   on a fresh server (VP=phone,desk picks viewports). See README.md.
import { BASE, ok, session, summary } from './lib.mjs';

const VPS = {
  phone: { label: 'phone-390x844', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  desk: { label: 'pc-1280x800', opts: { viewport: { width: 1280, height: 800 } } },
};
const vps = (process.env.VP ?? 'phone,desk').split(',').map((k) => VPS[k]).filter(Boolean);
const get = (u) => fetch(BASE + u).then((r) => r.json());
const post = async (u, b) => {
  const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return [r.status, await r.json().catch(() => ({}))];
};

for (const vp of vps) {
  const pid = `e2e-daily-${vp.label}-${Date.now()}`;
  const s = await session(vp, { keys: { 'mochi.pid': pid, 'mochi.lang': 'en' } });
  try {
    await s.open();
    await s.waitView('town');
    ok(`${vp.label}: the Moon Gift row is in Today`, await s.waitFor('.tn-today [data-a="giftClaim"]', 8000));
    ok(`${vp.label}: it has its dot`, await s.has('.tn-today .dg-ri .dg-dot'));
    const row = await s.text('.tn-today');
    ok(`${vp.label}: the row says day 1/7 and the wood`, /Moon Gift: day 1\/7/.test(row) && /\+40/.test(row), row.slice(0, 200));
    await s.shot('gift-row');
    const wood0 = (await get('/api/farm?playerId=' + pid)).res.wood;
    await s.tap('.tn-today [data-a="giftClaim"]', 50);
    ok(`${vp.label}: the claim opens the week window with day 1's stamp animation`, await s.waitFor('.dg-box .dg-t.just .dg-stamp', 3000));
    await s.p.waitForTimeout(400);
    await s.shot('gift-stamping');
    await s.p.waitForTimeout(1800);
    ok(`${vp.label}: day 1 stays stamped once the town is fetched again`, (await s.visible('.dg-box')) && (await s.count('.dg-t.got')) === 1);
    ok(`${vp.label}: the window says what it paid`, /\+40/.test(await s.text('.dg-paid')));
    ok(`${vp.label}: the chest is day 7`, await s.has('.dg-t.chest .dg-chest'));
    const box = await s.p.locator('.dg-box').boundingBox();
    const vw = s.p.viewportSize();
    ok(`${vp.label}: the window fits the screen`, !!box && box.x >= 0 && box.x + box.width <= vw.width + 1 && box.y >= 0, JSON.stringify(box));
    await s.shot('gift-claimed');
    const farm = await get('/api/farm?playerId=' + pid);
    ok(`${vp.label}: the wood is in the town`, farm.res.wood === wood0 + 40, `${wood0} → ${farm.res.wood}`);
    await s.p.keyboard.press('Escape');
    await s.p.waitForTimeout(500);
    ok(`${vp.label}: Escape closes the window`, !(await s.visible('.dg-box')));
    ok(`${vp.label}: the row is done and says tomorrow's gift`, /Moon Gift claimed/.test(await s.text('.tn-today')) && !(await s.has('.tn-today [data-a="giftClaim"]')));
    const [st] = await post('/api/daily', { playerId: pid });
    ok(`${vp.label}: a second claim the same day is refused`, st === 409, st);
    s.clean('daily claim');
    await s.open();
    // leaving the page aborts its last usage beacon: not a failure of this page
    s.bad.splice(0, s.bad.length, ...s.bad.filter((b) => !/^failed \/api\/events/.test(b)));
    await s.waitView('town');
    await s.waitFor('.tn-today .dg-link', 8000);
    ok(`${vp.label}: after a reload it stays claimed`, !(await s.has('[data-a="giftClaim"]')));
    await s.tap('.tn-today .dg-link', 800);
    ok(`${vp.label}: "see the week" opens the window (no claim button, the countdown)`, (await s.visible('.dg-box')) && !(await s.has('.dg-box [data-a="giftClaim"]')) && (await s.has('.dg-next [data-left-at]')));
    await s.shot('gift-week');
    await s.tap('.dg-box .actions [data-a="giftClose"]', 500);
    ok(`${vp.label}: Nice! closes it`, !(await s.visible('.dg-box')));
    await s.fits('town');
    s.clean('daily');
  } finally {
    await s.close();
  }
}
summary('e2e-daily.json');
