// Moon Points, tiers, checkpoints, titles (src/shared/rank.ts) and the server's board (src/server/game/rank.ts).
// Part of npm test. The server part runs on an empty temporary store (never real data).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as RK from '../src/shared/rank';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const THAI = /[฀-๿]/;

// ---------- the points table ----------
check('the table covers 0..10 wins with no gaps or overlaps', (() => {
  for (let w = 0; w <= 10; w++) if (RK.MOON_TABLE.filter((r) => w >= r.min && w <= r.max).length !== 1) return false;
  return true;
})());
check('table: 0-2 −30, 3-4 0, 5-6 +40, 7-9 +80, 10 +150',
  [0, 2, 3, 4, 5, 6, 7, 9, 10].map(RK.basePoints).join() === '-30,-30,0,0,40,40,80,80,150');
check('past the table = its last row', RK.basePoints(12) === 150 && RK.basePoints(-1) === -30);
check('boost: ×2 at the start, ×1.5 half way, ×1 after', RK.seasonMult(0) === 2 && RK.seasonMult(7 * 86_400_000) === 1.5 && RK.seasonMult(30 * 86_400_000) === 1);
check('boost: positive points only', RK.runPoints(10, 2) === 300 && RK.runPoints(1, 2) === -30 && RK.runPoints(3, 2) === 0 && RK.runPoints(5, 1.5) === 60);

// ---------- tiers ----------
const name = (pts: number, place?: number) => RK.rankName(RK.rankOf(pts, place), (_th, en) => en);
check('0 = Crescent I, 199 = Crescent I, 200 = Crescent II, 599 = Crescent III', name(0) === 'Crescent I' && name(199) === 'Crescent I' && name(200) === 'Crescent II' && name(599) === 'Crescent III');
check('600 Half Moon I, 1200 Waxing Moon I, 1340 Waxing Moon I, 1400 Waxing Moon II, 1800 Full Moon I', name(600) === 'Half Moon I' && name(1200) === 'Waxing Moon I' && name(1340) === 'Waxing Moon I' && name(1400) === 'Waxing Moon II' && name(1800) === 'Full Moon I');
check('2400+ = Blood Moon (no steps)', name(2400) === 'Blood Moon' && name(9000) === 'Blood Moon' && RK.rankOf(2400).next === null);
check('next step: 1340 → Waxing II at 1400', JSON.stringify(RK.rankOf(1340).next) === JSON.stringify({ tier: 'waxing', step: 2, at: 1400 }));
check('next tier: Full III → Blood at 2400', JSON.stringify(RK.rankOf(2300).next) === JSON.stringify({ tier: 'blood', step: 0, at: 2400 }));
check('rank order rises with points', (() => {
  let last = -1;
  for (let p = 0; p <= 2600; p += 50) {
    const o = RK.rankOrder(RK.rankOf(p));
    if (o < last) return false;
    last = o;
  }
  return true;
})());

// ---------- the top-30 tier ----------
check('top 30 with blood-moon points = Moon Sovereign', RK.rankOf(2500, 1).tier === 'king' && RK.rankOf(2500, 30).tier === 'king');
check('place 31 stays Blood Moon', RK.rankOf(2500, 31).tier === 'blood');
check('top 30 without blood-moon points is not Sovereign', RK.rankOf(2300, 1).tier === 'full');

// ---------- checkpoints ----------
{
  let s = { pts: 0, peak: 0 };
  s = RK.applyRun(s.pts, s.peak, -30);
  check('points never go below 0', s.pts === 0);
  s = RK.applyRun(590, 590, 40);
  check('crossing 600 sets the Half Moon checkpoint', s.pts === 630 && RK.checkpointOf(s.peak) === 600);
  s = RK.applyRun(s.pts, s.peak, -30);
  s = RK.applyRun(s.pts, s.peak, -30);
  check('a loss cannot drop below the checkpoint', s.pts === 600, `(${s.pts})`);
  s = RK.applyRun(1390, 1390, 40); // Waxing II
  s = RK.applyRun(s.pts, s.peak, -30);
  s = RK.applyRun(s.pts, s.peak, -30);
  check('a step (II) is not a checkpoint: only the tier start', s.pts === 1370 && RK.checkpointOf(s.peak) === 1200, `(${s.pts})`);
  check('at 1210 a −30 stops at 1200', RK.applyRun(1210, 1430, -30).pts === 1200);
}

// ---------- titles and badges ----------
{
  const f: RK.Feats = { towerClears: [5, 10], peak: 1250, place: 80, tenWins: 2, bestStreak: 7, towerBest: 12 };
  const t = RK.titlesEarned(f);
  check('titles: F5, F10, Half, Waxing, top 100 and top 1000', JSON.stringify(t) === JSON.stringify(['tower5', 'tower10', 'tierHalf', 'tierWaxing', 'top1000', 'top100']), JSON.stringify(t));
  const k = RK.titlesEarned({ ...f, peak: 2600, place: 3 });
  check('a top-3 blood moon holds Blood, Sovereign and top 10', ['tierBlood', 'tierKing', 'top10'].every((x) => k.includes(x as RK.TitleId)));
  check('no points this season = no place titles', RK.titlesEarned({ ...f, peak: 0, place: 1 }).every((x) => !x.startsWith('top')));
  const b = RK.badgesEarned(f);
  check('badges: tier, tower F12, x2, streak 7, #80', b.map((x) => x.v).join() === 'waxing-1,F12,x2,7,#80', b.map((x) => x.v).join());
}

// ---------- the "starts next season" line ----------
{
  const en = (_th: string, e: string) => e;
  const th = (t: string) => t;
  check('Moon Points off, no MOON_START: the line has no date', RK.moonOffText(null, en) === 'Moon Points start next season' && RK.moonOffText(null, th) === 'แต้มจันทร์เริ่มนับซีซั่นหน้า');
  const d = Date.parse('2027-01-15T00:00:00+07:00');
  check('MOON_START set: the line shows its date (Thailand time)', RK.moonOffText(d, en) === 'Moon Points start next season (15 Jan 2027)' && RK.moonOffText(d, th).startsWith('แต้มจันทร์เริ่มนับซีซั่นหน้า (15'), `${RK.moonOffText(d, en)} · ${RK.moonOffText(d, th)}`);
}

// ---------- English text ----------
for (const t of RK.TIERS) if (!t.name.en || THAI.test(t.name.en)) check(`tier ${t.id} English`, false);
for (const t of RK.TITLES) if (!t.name.en || THAI.test(t.name.en) || THAI.test(t.how.en)) check(`title ${t.id} English`, false);
for (const [id, b] of Object.entries(RK.BADGE_INFO)) if (!b.name.en || THAI.test(b.name.en)) check(`badge ${id} English`, false);

// ---------- the server: board order, the top-30 tier, frames ----------
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'mochi-rank-'));
const store = await import('../src/server/store');
const G = await import('../src/server/game/rank');
{
  const now = Date.parse('2026-12-01T12:00:00Z');
  const start = now - 30 * 86_400_000;
  process.env.MOON_START = new Date(start).toISOString(); // Moon Points on, and past the boost: plain numbers
  const mk = (id: string, pts: number, t: number) => {
    store.db.players[id] = { id, name: id, stardust: 0, runs: 1, wins: 0, losses: 0, createdAt: t, updatedAt: t, moon: { season: store.SEASON, pts, peak: pts, runs: 1, frames: [], t, since: start } };
  };
  for (let i = 0; i < 40; i++) mk('p' + i, 3000 - i * 10, now);
  mk('tie-late', 2990, now + 5); // same points as p1, later: below it
  G.moonChanged();
  check('board: best points first, a tie goes to who got there first', G.placeOf('p0') === 1 && G.placeOf('p1') === 2 && G.placeOf('tie-late') === 3);
  check('server card: place 30 is Sovereign, 31 is Blood Moon', G.cardOf('p28').tier === 'king' && G.cardOf('p29').tier === 'blood', `${G.placeOf('p28')} ${G.placeOf('p29')}`);

  const p = store.db.players.p39;
  p.moon = undefined;
  const r1 = G.onRankedFinish(p, 10, now)!;
  check('a 10-win run pays 150 after the boost', r1.delta === 150 && r1.after === 150 && r1.mult === 1);
  p.moon!.pts = 590;
  p.moon!.peak = 590;
  const r2 = G.onRankedFinish(p, 5, now)!;
  check('crossing a tier: rank up + first-time frame', r2.up?.to.tier === 'half' && r2.frame === 'half' && p.moon!.frames.includes('half'));
  p.moon!.pts = 590;
  const r3 = G.onRankedFinish(p, 5, now)!;
  check('the frame is given once a season', r3.frame === undefined);
  const lose = G.onRankedFinish(p, 0, now)!;
  check('a lost run stops at the checkpoint', lose.after === 600 && lose.checkpoint === 600, JSON.stringify(lose));
  p.moon!.pts = 2950;
  p.moon!.peak = 2950;
  const k1 = G.onRankedFinish(p, 5, now)!;
  check('entering the top 30 with Blood Moon points wins the Sovereign frame', k1.frame === 'king' && p.moon!.frames.includes('king'), JSON.stringify(k1));
  p.moon!.pts = 2400; // dropped out of the top 30
  G.moonChanged();
  check('…and keeps it after dropping out of the top 30', G.cardOf('p39').tier === 'blood' && G.cardOf('p39').frame === 'king');
  check("another player's finish gives the Sovereign frame to everyone in the top 30 (p28 never finished)", store.db.players.p28.moon!.frames.includes('king') && !store.db.players.p31.moon!.frames.includes('king'));
  p.moon!.season = 'old';
  check('another season counts as none', G.moonOf(p) === null && G.cardOf('p39').pts === 0);
  check('streak of a run: W W L W W W = 3', G.streakOf({ 1: 1, 2: 1, 3: 0, 4: 1, 5: 1, 6: 1 }) === 3);
}

// ---------- MOON_START: Moon Points start with the next season (owner decision 2026-12-01) ----------
{
  const M = await import('../src/server/routes/meta');
  const now = Date.now();
  const mkp = (id: string) => {
    store.db.players[id] = { id, name: id, stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now };
    return store.db.players[id];
  };
  const rankJson = (id: string) => M.handleRank(new URLSearchParams({ playerId: id })).json as Record<string, any>;

  // not set: off everywhere, no date
  delete process.env.MOON_START;
  const a = mkp('gate-a');
  const fileBefore = JSON.stringify(store.db.players.p0);
  check('MOON_START unset: a Ranked finish moves nothing and writes no record', G.onRankedFinish(a, 10, now) === null && a.moon === undefined);
  check("MOON_START unset: this season's old records count as none (left in the file as they were)", G.moonOf(store.db.players.p0) === null && G.boardSize() === 0 && JSON.stringify(store.db.players.p0) === fileBefore);
  const r0 = rankJson('p0');
  check('MOON_START unset: /api/rank says off with no date and sends no points', r0.moon?.on === false && r0.moon?.start === null && r0.pts === undefined, JSON.stringify(r0));
  const c0 = G.cardOf('p0');
  check('MOON_START unset: cards have no tier, place or tier titles (flagged off)', c0.off === true && c0.place === null && c0.pts === 0 && !G.rankView('p0', now).titles.some((t) => t.startsWith('tier') || t.startsWith('top')));
  store.db.tower.p0 = { season: store.SEASON, day: 0, bank: 0, practice: 0, firstClears: [5, 10] } as (typeof store.db.tower)[string];
  check('MOON_START unset: Tower titles still work', G.rankView('p0', now).titles.join() === 'tower5,tower10', G.rankView('p0', now).titles.join());
  store.db.runs.push({ runId: 'gate-run', playerId: 'gate-a', name: 'gate-a', hero: 'knight', wins: 7, losses: 2, day: 9, stardust: 0, mode: 'ranked', season: store.SEASON, finishedAt: now } as (typeof store.db.runs)[number]);
  const lb = M.handleLeaderboard(new URLSearchParams({ period: 'moon', playerId: 'gate-a' })).json as Record<string, any>;
  check("MOON_START unset: the Ranked tab is the season's best Ranked runs, flagged off", lb.period === 'moon' && lb.moon?.on === false && lb.rows?.[0]?.wins === 7 && lb.rows?.[0]?.you === true, JSON.stringify(lb).slice(0, 200));
  const today = M.handleLeaderboard(new URLSearchParams({ period: 'day' })).json as Record<string, any>;
  check('MOON_START unset: board rows (Ranked and Today tabs) carry the off flag, so they show no tier', lb.rows?.[0]?.card?.off === true && today.rows?.[0]?.card?.off === true, JSON.stringify(today.rows?.[0]?.card));

  // set, still ahead: off, with the date
  const later = now + 3 * 86_400_000;
  process.env.MOON_START = new Date(later).toISOString();
  check('MOON_START ahead: still off, nothing written', G.onRankedFinish(a, 10, now) === null && a.moon === undefined);
  const r1 = rankJson('gate-a');
  check('MOON_START ahead: /api/rank gives the start date for the message', r1.moon?.on === false && r1.moon?.start === later);
  check('MOON_START ahead: the profile view carries it too', G.rankView('gate-a', now).moon.start === later && G.rankView('gate-a', now).moon.on === false);

  // passed: points count from it, everyone from 0, the boost runs from MOON_START
  process.env.MOON_START = new Date(now).toISOString();
  const r = G.onRankedFinish(a, 10, now);
  check('MOON_START passed: points count, the boost starts ×2 at MOON_START', r !== null && r.mult === 2 && r.after === 300 && a.moon?.since === now, JSON.stringify(r));
  check('MOON_START passed: the old records (made before it) still count as none', G.moonOf(store.db.players.p0) === null && G.placeOf('gate-a') === 1 && G.boardSize() === 1);
  const old = store.db.players.p1;
  const r2 = G.onRankedFinish(old, 5, now);
  check('MOON_START passed: a player with an old record starts again from 0', r2 !== null && r2.before === 0 && r2.after === 80 && old.moon?.since === now, JSON.stringify(r2));
  const lb2 = M.handleLeaderboard(new URLSearchParams({ period: 'moon' })).json as Record<string, any>;
  check('MOON_START passed: the Ranked tab is the Moon Points board', lb2.moon?.on === true && lb2.rows?.[0]?.pts === 300 && lb2.players === 2);
  check('MOON_START passed: board rows are not flagged off', lb2.rows?.[0]?.card?.off === undefined);
  check('MOON_START passed: cards are not flagged off', G.cardOf('gate-a').off === undefined && rankJson('gate-a').pts === 300);
  delete process.env.MOON_START;
}

if (fails) {
  console.error(`rank: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('rank: Moon Points, tiers, checkpoints, titles and the board behave');
