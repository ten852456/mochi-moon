// How big the canvas text really is on screen (CSS px), per screen and viewport, with "Large text" off and on.
// Reads window.__sceneText() (src/web/app/textProbe.ts) while the town, a fight and a Tower climb are on screen.
// Usage: ADMIN_TOKEN=<the server's> node text-size.mjs <baseUrl> <outDir>   (server with TEST_TOOLS=on; VP=desktop,land,phone;
// BIG=0,1; ONLY=town|fight|tower; FLOOR=<px>, 0 = measure only). Writes screenshots, text-size.json and text-size.md
// (the table), and fails when a text a player reads is under FLOOR px or two standing canvas texts overlap.
import fs from 'node:fs';
import path from 'node:path';
import { BASE, OUT, VIEWPORTS, ok, only, session, summary } from './lib.mjs';

const TOKEN = process.env.ADMIN_TOKEN ?? '';
/** smallest canvas text allowed on screen, CSS px (sceneText.ts TEXT_FLOOR; 0.3 px of slack for rounding) */
const FLOOR = Number(process.env.FLOOR ?? 11);
const vps = (process.env.VP ?? 'desktop,land,phone').split(',').map((k) => VIEWPORTS[k]).filter(Boolean);
const bigs = (process.env.BIG ?? '0,1').split(',').map((b) => b === '1');
const rid = () => 'ts' + Math.random().toString(36).slice(2, 12);
const table = [];

async function testPlayer(pid) {
  if (!TOKEN) return false;
  const r = await fetch(BASE + '/api/admin/test-player', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ playerId: pid }) });
  return r.status === 200;
}

/** read the canvas texts every `step` ms for `ms`: one frame per read, added to `frames` */
async function record(s, frames, ms, step = 150) {
  const end = Date.now() + ms;
  do {
    frames.push(await s.p.evaluate(() => window.__sceneText?.() ?? []).catch(() => []));
    if (Date.now() < end) await s.p.waitForTimeout(step);
  } while (Date.now() < end);
}

/** one kind of text: the font size and the words, numbers folded ("-12" and "-7" are one kind) */
const kindOf = (r) => `${r.font}|${r.text.replace(/\d+/g, '#')}`;
const at = (r) => `${Math.round(r.x / 4)},${Math.round(r.y / 4)}`;

/**
 * What the frames say. Per kind of text: the size it is read at (the largest seen: a pop-up number grows in, a
 * standing text never changes). Standing overlaps: two texts on top of each other at the same places in 12 frames
 * (or half of a short recording): pop-up numbers cross each other for a moment by design, and the knock-out's slow
 * motion holds the last one in place for a second. `keep` drops frames and rows that are not judged.
 */
function analyse(frames, keep = (rows) => rows) {
  const kinds = new Map();
  const over = new Map();
  let prev = null;
  for (const all of frames) {
    const rows = keep(all, prev);
    prev = all;
    for (const r of rows) {
      const k = kindOf(r);
      const x = kinds.get(k);
      if (!x) kinds.set(k, { ...r, max: r.px, n: 1 });
      else {
        x.max = Math.max(x.max, r.px);
        x.n++;
      }
    }
    for (let i = 0; i < rows.length; i++)
      for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i];
        const b = rows[j];
        const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        // text boxes carry empty line padding (Thai marks): only a real overlap counts
        if (w <= 3 || h <= Math.min(a.h, b.h) * 0.45) continue;
        const k = `"${a.text}" × "${b.text}" @${at(a)}/${at(b)}`;
        over.set(k, (over.get(k) ?? 0) + 1);
      }
  }
  // a pop-up caught in one or two frames only was still growing in: not enough to know its size
  return { kinds: [...kinds.values()].filter((r) => r.n >= 3), over: [...over].filter(([, n]) => n >= Math.min(12, Math.ceil(frames.length / 2))).map(([k]) => k.replace(/ @.*$/, '')) };
}

function report(vp, big, screen, res) {
  const tag = `${vp.label}${big ? ' large' : ''}: ${screen}`;
  const small = res.kinds.filter((r) => r.max < FLOOR - 0.3);
  ok(`${tag}: canvas text is on screen`, res.kinds.length > 0, `${res.kinds.length} kinds`);
  if (FLOOR) ok(`${tag}: no canvas text under ${FLOOR}px`, small.length === 0, small.map((r) => `"${r.text}" ${r.max}px`).join(', '));
  ok(`${tag}: no standing canvas texts overlap`, res.over.length === 0, [...new Set(res.over)].slice(0, 4).join(', '));
  // the table: one row per font size, the range of sizes on screen and two examples
  const by = new Map();
  for (const r of res.kinds) {
    const x = by.get(r.font) ?? { font: r.font, lo: r.max, hi: r.max, eg: [] };
    x.lo = Math.min(x.lo, r.max);
    x.hi = Math.max(x.hi, r.max);
    if (x.eg.length < 2) x.eg.push(r.text.trim());
    by.set(r.font, x);
  }
  for (const r of [...by.values()].sort((a, b) => a.lo - b.lo)) table.push({ vp: vp.label, big, screen, font: r.font, text: r.eg.join(' , '), px: r.lo, max: r.hi });
}

const keys = (pid, big, more = {}) => ({ keys: { 'mochi.pid': pid, 'mochi.bigText': big ? '1' : '0', ...more } });

async function town(vp, big, pid) {
  const s = await session(vp, keys(pid, big));
  try {
    await s.open();
    await s.waitView('town');
    // heroes at work: the map shows the worker counts
    await s.tap('[data-a="farmFill"]', 600);
    await s.p.waitForTimeout(3500);
    await s.shot(`town${big ? '-large' : ''}`);
    let frames = [];
    await record(s, frames, 1500);
    report(vp, big, 'town', analyse(frames));
    if (!big) {
      // the setting works at once: the map's names grow when Large text is switched on, and go back when it is off
      const names = async () => Math.max(0, ...(await s.p.evaluate(() => window.__sceneText?.() ?? [])).filter((r) => r.scene === 'town').map((r) => r.px));
      const flip = async (on) => {
        await s.p.evaluate((v) => {
          if (!document.querySelector('.vol-panel input[data-bigtext]')) document.querySelector('.vol-btn')?.click();
          const cb = document.querySelector('.vol-panel input[data-bigtext]');
          if (!cb) return;
          cb.checked = v;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }, on);
        await s.p.waitForTimeout(400);
      };
      const off = await names();
      await flip(true);
      const on = await names();
      await flip(false);
      const back = await names();
      await s.p.evaluate(() => document.querySelector('.vol-panel .vol-x')?.click());
      ok(`${vp.label}: town: switching Large text on makes the map's text larger at once, off puts it back`, on > off * 1.1 && Math.abs(back - off) < 0.2, `${off} → ${on} → ${back} px`);
    }
    // the farthest zoom: the whole town on screen, the smallest the map's text gets
    for (let i = 0; i < 6; i++) await s.tap('.tn-zoom [data-zoom="out"]', 350);
    await s.p.waitForTimeout(900);
    await s.shot(`town-far${big ? '-large' : ''}`);
    frames = [];
    await record(s, frames, 1200);
    report(vp, big, 'town (farthest zoom)', analyse(frames));
    s.clean(`text size town${big ? ' large' : ''}`);
  } finally {
    await s.close();
  }
}

async function fight(vp, big, pid) {
  const s = await session(vp, keys(pid, big));
  try {
    await s.open();
    await s.waitView('town');
    await s.tap('.tn-play[data-a="enterArena"]', 1200);
    await s.waitFor('.pk-card', 6000);
    await s.p.waitForTimeout(700);
    await s.tap('.pk-card', 800);
    await s.tap('.pk-start', 1800);
    await s.waitView('shop');
    if (await s.has('.day-splash')) await s.tap('.day-splash .ds-card', 500);
    for (let i = 0; i < 4; i++) {
      const b = s.p.locator('.card.offer:not(.cant):not(.sold)').first();
      if (!(await b.count())) break;
      await (s.touch ? b.tap({ timeout: 3000 }) : b.click({ timeout: 3000 })).catch(() => {});
      await s.p.waitForTimeout(450);
    }
    await s.tap('[data-a="fight"]', 600);
    if ((await s.view()) === 'shop') await s.tap('[data-a="fight"]', 600);
    await s.waitView('fighting', 6000);
    const frames = [];
    await record(s, frames, 350, 100);
    await s.shot(`fight-vs${big ? '-large' : ''}`);
    await record(s, frames, 4500, 120);
    await s.shot(`fight${big ? '-large' : ''}`);
    await record(s, frames, 6000, 120);
    await s.shot(`fight-late${big ? '-large' : ''}`);
    report(vp, big, 'fight', analyse(frames));
    s.clean(`text size fight${big ? ' large' : ''}`);
  } finally {
    await s.close();
  }
}

async function tower(vp, big, pid) {
  const s = await session(vp, keys(pid, big, { 'mm.story.zones.v1': '["garden","cave","spire","crown"]' }));
  try {
    await s.open();
    await s.waitView('town');
    await s.waitFor('.tn-nav', 6000);
    await s.tap('.tn-n-tower[data-a="goto"]', 2000);
    await s.waitFor('[data-a="towerTaster"], [data-a="towerClimb"]', 6000);
    if (!(await s.tap('[data-a="towerTaster"]:not([disabled])', 1500))) {
      await s.tap('[data-a="towerAuto"]', 700);
      await s.tap('[data-a="towerClimb"][data-i="practice"]:not([disabled])', 1500);
    }
    if (await s.has('.st-skip')) await s.tap('.st-skip', 900);
    const frames = [];
    await record(s, frames, 4000);
    await s.shot(`tower${big ? '-large' : ''}`);
    await record(s, frames, 8000);
    await s.shot(`tower-late${big ? '-large' : ''}`);
    // the camera dives into a room and pulls back out: only frames where it stands still are read. In a room
    // (its closest zoom) every text counts; in the tower view only what is drawn on the outer wall and over it
    // (depth 20 to 29: the rooms' own texts are behind the wall there, the team panel belongs to a room).
    const tw = (rows) => rows.filter((r) => r.scene === 'tower');
    const room = Math.max(0, ...frames.flatMap((f) => tw(f).map((r) => r.cam)));
    const still = (rows, prev) => !!prev && tw(rows).length > 0 && tw(prev)[0]?.cam === tw(rows)[0].cam;
    report(vp, big, 'tower (a room)', analyse(frames, (rows, prev) => (still(rows, prev) && tw(rows)[0].cam >= room * 0.97 ? tw(rows) : [])));
    report(vp, big, 'tower (whole tower)', analyse(frames, (rows, prev) => (still(rows, prev) && tw(rows)[0].cam <= room * 0.35 ? tw(rows).filter((r) => r.depth >= 20 && r.depth < 30) : [])));
    s.clean(`text size tower${big ? ' large' : ''}`);
  } finally {
    await s.close();
  }
}

for (const vp of vps)
  for (const big of bigs) {
    const pid = rid();
    ok(`${vp.label}: the test player is set up`, await testPlayer(pid), TOKEN ? '' : 'ADMIN_TOKEN is not set');
    if (only('town')) await town(vp, big, pid);
    if (only('fight')) await fight(vp, big, pid);
    if (only('tower')) await tower(vp, big, pid);
  }

const md = ['| viewport | Large text | screen | font (world px) | examples | on screen (CSS px) |', '|---|---|---|---|---|---|'];
for (const r of table) md.push(`| ${r.vp} | ${r.big ? 'on' : 'off'} | ${r.screen} | ${r.font} | ${String(r.text).replace(/\|/g, '/').replace(/\n/g, ' ')} | ${r.px}${r.max > r.px + 0.2 ? `–${r.max}` : ''} |`);
fs.writeFileSync(path.join(OUT, 'text-size.md'), md.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'text-size.json'), JSON.stringify(table, null, 1));
console.log('\n' + md.join('\n'));
summary('text-size-checks.json');
