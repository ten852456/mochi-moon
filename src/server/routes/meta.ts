// Meta progression: POST /api/run/finish (stardust reward), GET /api/profile, GET /api/leaderboard.
// playerId is a random id the client keeps: it is untrusted and works like a password, so it is never returned in lists.
import { HEROES_BY_ID } from '../../sim/heroes';
import { WIN_TARGET } from '../../sim/run';
import type { Build } from '../../sim/types';
import { lineOf } from '../game/match';
import { SEASON, db, save, type FinishedRun, type Player } from '../store';
import { MAX_DAY, cleanId, cleanName, intIn, relicOfferCheck, spendCheck, validateBuild } from '../game/validate';
import { recordOf } from './fight';
import { bad, type Res } from '../http/http';
import { allow } from './site';
import { onRunFinished, refundRankedTicket } from './farm';
import { eventRunReward } from './event';
import { cleanEvent } from '../../sim/events';
import { recordRunVersion, runCarries } from '../../shared/runVersion';
import { onVaultRunEnd } from './vault';
import { ledgerAdd } from '../game/ledger';
import { bkDay, stardustMult } from '../../sim/farm';
import * as RK from '../../shared/rank';
import { boardIds, boardSize, cardOf, moonGate, moonOf, multNow, onRankedFinish, placeOf, rankView, streakOf, titlesOf } from '../game/rank';
import { ev } from './telemetry';
import { towerFairTop } from './tower';
import { FLAWLESS_BONUS, STARDUST_BY_WINS, runStardust, sealWinsFor } from '../../shared/rewards';
import { rulesOf, type RulesId } from '../../sim/rules';


/** ผงดาว by wins: the table lives in src/shared/rewards.ts (the wiki page reads it too) */
export { FLAWLESS_BONUS, STARDUST_BY_WINS };

const LB_SIZE = 50;
const RECENT = 20;

function newPlayer(id: string, name: string): Player {
  const now = Date.now();
  return { id, name, stardust: 0, runs: 0, wins: 0, losses: 0, createdAt: now, updatedAt: now };
}
const publicPlayer = (p: Player) => ({
  name: p.name, stardust: p.stardust, runs: p.runs, wins: p.wins, losses: p.losses, best: p.best ?? null,
});
const runRow = (r: FinishedRun) => ({
  runId: r.runId, name: r.name, hero: r.hero, line: r.line ?? null, wins: r.wins, losses: r.losses, day: r.day,
  stardust: r.stardust, season: r.season, finishedAt: r.finishedAt, ...(r.rules ? { rules: r.rules } : {}),
});
const better = (a: Pick<FinishedRun, 'wins' | 'losses' | 'day'>, b: Pick<FinishedRun, 'wins' | 'losses' | 'day'>) =>
  b.wins - a.wins || a.losses - b.losses || a.day - b.day;

/** look and name changes per IP per hour: a class or office on one Wi-Fi still fits */
const LOOKS_PER_IP = 100;
const NAMES_PER_IP = 100;

/** a run's stardust before the mode's multiplier, by its rules (src/shared/rewards.ts: Moon Sprint has its own table) */
export const rewardFor = (wins: number, losses: number, rules: RulesId = 'classic') => runStardust(rules, wins, losses);

/**
 * POST /api/run/finish. Two shapes:
 * - the run's own end (won, dead or given up): the client sends its result and final build, checked against the record;
 * - `{ playerId, runId, name, outdated: true }`: the client found a saved run from another run version that it
 *   cannot continue (src/shared/runVersion.ts). Nothing of the old save is trusted or even read: the run is settled
 *   from the server's own record as if it was given up right after its last fight (same stardust, eggs, Moon
 *   Points and history as a give-up). A Ranked run gets its ticket back when the server itself sees that the run is
 *   from a version it no longer carries and the run was not over yet, so a player cannot ask for a refund at will.
 */
export function handleFinish(body: any): Res {
  const playerId = cleanId(body?.playerId);
  const runId = cleanId(body?.runId);
  const outdated = body?.outdated === true;
  let day = outdated ? 1 : intIn(body?.day, 1, MAX_DAY);
  const wins = outdated ? 0 : intIn(body?.wins, 0, WIN_TARGET);
  const losses = outdated ? 0 : intIn(body?.losses, 0, MAX_DAY);
  let hero = outdated ? '' : String(body?.hero ?? '');
  if (!playerId || !runId || day === null || wins === null || losses === null || (!outdated && !HEROES_BY_ID[hero])) return bad('bad request');
  // one fight per day: the run ends after day `day`'s fight, or during day `day` when conceded before fighting
  if (!outdated && wins + losses !== day && wins + losses !== day - 1) return bad('wins + losses do not match day');

  const done = db.runs.find((r) => r.runId === runId);
  if (done) {
    if (done.playerId !== playerId) return bad('run belongs to another player', 403);
    const p = db.players[playerId] ?? newPlayer(playerId, done.name);
    return { status: 200, json: { already: true, reward: { stardust: done.stardust, wins: done.wins, capped: !!done.capped, mode: done.mode ?? 'ranked', rules: rulesOf(done).id, target: rulesOf(done).winTarget, ...(done.receipt ?? {}) }, run: runRow(done), player: publicPlayer(p), ...(done.moon ? { moon: done.moon } : {}) } };
  }
  const track = Object.hasOwn(db.tracks, runId) ? db.tracks[runId] : undefined;
  // an old save may be of a run that never fought (the server first sees a run at its day-1 fight): a plain answer
  if (!track) return outdated ? { status: 200, json: { none: true } } : bad('unknown run', 404);
  if (track.playerId !== playerId) return bad('run belongs to another player', 403);
  if (track.finished) return bad('run already finished', 409);

  // the run's rules are the server's record of them (Moon Sprint: its own win target, reward table and Seal rule)
  const rules = rulesOf(track);
  // Only fights the server ran count: a client can't claim wins it never fought.
  const days = Object.values(track.days);
  const seenWins = days.filter((d) => d === 1).length;
  const seenLosses = days.length - seenWins;
  // the claim must match the fights the server ran (and `day` is the last fought day or the next one), BEFORE the build
  // is looked at (security review: relic checks first were an offer oracle through /finish)
  if (!outdated && (wins + losses !== days.length || (day !== days.length && day !== days.length + 1))) return bad('result does not match the fights on record', 409);
  let build: Build | string;
  if (outdated) {
    // closed by an update: the build, hero and day of the last fight the server ran (already checked back then).
    // The hero or its skills need not be in the game any more (an update may have removed them), and a very old
    // record may have no build: the run is still paid for its wins.
    hero = track.hero ?? track.build?.hero ?? '';
    if (!hero || !days.length) return bad('implausible build');
    build = track.build ?? { hero, skills: [] };
    day = days.length;
  } else {
    // the final build: valid for the run's record, its hero, relics that follow the server's offers, and paid for by the
    // run's ledger. Every rejection here gets the same error (no oracle).
    build = validateBuild(body?.build, day, recordOf(track).slice(0, day - 1), track.lastChoice, rules);
    if (
      typeof build === 'string' || build.hero !== hero || (track.hero && track.hero !== hero) ||
      relicOfferCheck(track, build, day) || !spendCheck(track, build, day, recordOf(track).slice(0, day - 1), track.lastChoice).length
    ) return bad('implausible build');
  }
  const countedWins = seenWins;
  const countedLosses = seenLosses;
  const capped = !outdated && countedWins < wins;
  // a guided-tutorial win (day 1 against a training bot) earns no stardust: player ids are free to make, so it must not be farmable
  const tutorialWin = track.tutorial && track.days[1] === 1 ? 1 : 0;
  const base = rewardFor(countedWins - tutorialWin, countedLosses, rules.id);
  // arena modes: casual pays less (and less again after a few casual runs a day), ranked a bonus
  const mode = track.mode ?? 'ranked';
  const mult = stardustMult(mode, track.casualNth ?? 1);
  const reward = { ...base, stardust: Math.round(base.stardust * mult), mult };

  const name = cleanName(body?.name, playerId);
  const player = (db.players[playerId] ??= newPlayer(playerId, name));
  const run: FinishedRun = {
    runId, playerId, name, hero, line: HEROES_BY_ID[build.hero] ? lineOf(build) : undefined, wins: countedWins, losses: countedLosses, day, build,
    stardust: reward.stardust, ...(capped ? { capped } : {}), mode, ...(rules.id === 'sprint' ? { rules: 'sprint' as const } : {}), season: SEASON, finishedAt: Date.now(),
  };
  // telemetry: the titles held before this run changes anything (compared after it for title_earned)
  const titles0 = mode === 'ranked' ? titlesOf(playerId) : [];
  db.runs.push(run);
  if (track) track.finished = run.finishedAt;

  player.name = name;
  player.stardust += reward.stardust;
  ledgerAdd('stardust', 'mint', reward.stardust);
  // the Daily Event reward (routes/event.ts): the day's first Casual / Sprint run with 3+ wins under an event (the
  // event the server recorded for the run; a tutorial win does not count; a run closed by an update does not either)
  const eventPaid = !outdated && mode === 'casual' ? eventRunReward(playerId, cleanEvent(track.event), countedWins - tutorialWin, run.finishedAt) : null;
  if (eventPaid) {
    player.stardust += eventPaid.stardust;
    ledgerAdd('stardust', 'mint', eventPaid.stardust);
  }
  const { eggs, kinds, missed, ticket } = onRunFinished(playerId, countedWins, mode);
  // v5.1 account store: line rank and the Hero Book Save (outside the run, never in a Ranked build)
  // the Seal tray offer counts the same wins as the stardust (a guided-tutorial win does not count)
  const { rank, saved, offer, core } = onVaultRunEnd(playerId, { runId, hero, build, wins: countedWins, losses: countedLosses, mode, rules: rules.id }, sealWinsFor(rules.id, countedWins - tutorialWin, countedLosses));
  // the ticket of a Ranked run the update cut short comes back (unless its 7+ wins already returned one): only when
  // the server's own record says the run is from a version it no longer carries, and the run was not over
  const refund = outdated && !track.over && mode === 'ranked' && !ticket && !runCarries(recordRunVersion(track)) && refundRankedTicket(playerId);
  const receipt = { ...(outdated ? { outdated: true as const } : {}), ...(refund ? { refund: true as const } : {}), ...(outdated && eggs ? { eggs } : {}), ...(outdated && ticket ? { ticket: true as const } : {}), ...(rank ? { lineRank: rank } : {}), ...(saved ? { saved: true as const } : {}), ...(offer ? { seal: offer } : {}), ...(core ? { lightCore: true as const } : {}), ...(kinds.length ? { eggKinds: kinds } : {}), ...(missed ? { eggsMissed: missed } : {}), ...(eventPaid ? { eventReward: eventPaid } : {}) };
  if (Object.keys(receipt).length) run.receipt = receipt; // a retried /finish (lost answer) shows the same receipt
  player.runs++;
  player.wins += countedWins;
  player.losses += countedLosses;
  player.updatedAt = run.finishedAt;
  // profile stats (any mode) and, for a Ranked run, Moon Points (the same wins as the stardust: a tutorial win does not count)
  // the 10-win count is Classic's crown (a Moon Sprint ends at 5 wins and is counted by its own events)
  if (rules.id === 'classic' && countedWins >= WIN_TARGET) player.tenWins = (player.tenWins ?? 0) + 1;
  // the tutorial's day-1 win is left out of the streak (not subtracted from it: W-L-W-W-W is 3)
  const streakDays = tutorialWin ? Object.fromEntries(Object.entries(track.days).filter(([d]) => d !== '1')) : track.days;
  player.bestStreak = Math.max(player.bestStreak ?? 0, streakOf(streakDays));
  // null before MOON_START: Moon Points are off, the run moves nothing
  const moon = mode === 'ranked' ? onRankedFinish(player, countedWins - tutorialWin, run.finishedAt) ?? undefined : undefined;
  if (moon) run.moon = moon; // a retried /finish shows the same points
  // telemetry: a new step or tier, and every title this run earned
  if (moon?.up) ev('rank_up', playerId, { tier: moon.up.to.tier, step: moon.up.to.step, ...(moon.frame ? { frame: moon.frame } : {}) });
  if (moon) for (const t of titlesOf(playerId)) if (!titles0.includes(t)) ev('title_earned', playerId, { title: t, from: 'ranked' });
  if (mode === 'ranked' && (!player.best || better(run, player.best) < 0)) {
    player.best = { runId, hero, wins: run.wins, losses: run.losses, day, finishedAt: run.finishedAt };
  }
  save();
  return { status: 200, json: { already: false, reward: { ...reward, wins: countedWins, capped, mode, rules: rules.id, target: rules.winTarget, ...(track.t0 ? { secs: Math.max(0, Math.round((run.finishedAt - track.t0) / 1000)) } : {}), ...(eggs ? { eggs } : {}), ...(ticket ? { ticket } : {}), ...receipt }, run: runRow(run), player: publicPlayer(player), ...(moon ? { moon } : {}) } };
}

export function handleProfile(q: URLSearchParams): Res {
  const playerId = cleanId(q.get('playerId'));
  if (!playerId) return bad('bad request');
  const p = db.players[playerId] ?? newPlayer(playerId, cleanName('', playerId));
  const recent = db.runs.filter((r) => r.playerId === playerId).slice(-RECENT).reverse().map(runRow);
  return { status: 200, json: { known: !!db.players[playerId], player: publicPlayer(p), recent, rank: rankView(playerId, Date.now()) } };
}

/** Calendar day in Thailand (UTC+7), e.g. "2026-11-19". */
/** Calendar day in Thailand (UTC+7): the same day key as the farm's free tickets and caps */
export const bangkokDate = bkDay;

export function handleLeaderboard(q: URLSearchParams): Res {
  const period = q.get('period') ?? 'season';
  if (period === 'moon') {
    // before MOON_START the Ranked tab is the season's best Ranked runs (the board it was before Moon Points), with
    // the "Moon Points start next season" line
    const g = moonGate(Date.now());
    if (!g.on) {
      const r = handleLeaderboard(new URLSearchParams({ period: 'season', ...(q.get('playerId') ? { playerId: q.get('playerId')! } : {}) }));
      return { status: r.status, json: { ...(r.json as object), period: 'moon', moon: g } };
    }
    return moonBoard(cleanId(q.get('playerId')));
  }
  if (period === 'tower') return towerBoard(cleanId(q.get('playerId')));
  if (period !== 'season' && period !== 'day') return bad('period must be moon, tower, season or day');
  const me = cleanId(q.get('playerId'));
  const today = bangkokDate(Date.now());
  // one row per player: their best run in the period (a player's other runs would only push others down)
  const best = new Map<string, FinishedRun>();
  for (const r of db.runs) {
    // the leaderboard is Ranked only (casual runs are practice)
    if (r.mode === 'casual' || r.season !== SEASON || (period === 'day' && bangkokDate(r.finishedAt) !== today)) continue;
    const cur = best.get(r.playerId);
    if (!cur || better(r, cur) < 0 || (better(r, cur) === 0 && r.finishedAt < cur.finishedAt)) best.set(r.playerId, r);
  }
  const ranked = [...best.values()].sort((a, b) => better(a, b) || a.finishedAt - b.finishedAt);
  const row = (r: FinishedRun, i: number) => ({
    rank: i + 1, ...runRow(r), runs: db.players[r.playerId]?.runs ?? 1, card: lbCard(r.playerId, r.name), ...(me && r.playerId === me ? { you: true } : {}),
  });
  const rows = ranked.slice(0, LB_SIZE).map(row);
  const myIdx = me ? ranked.findIndex((r) => r.playerId === me) : -1;
  const mine = myIdx >= LB_SIZE ? row(ranked[myIdx], myIdx) : undefined;
  return {
    status: 200,
    json: { period, season: SEASON, ...(period === 'day' ? { date: today } : {}), players: ranked.length, rows, ...(mine ? { me: mine } : {}) },
  };
}

// ---------- Moon Points board, Tower tab, name cards ----------
/** a board row's look: title, tier and frame (no badges: the rows stay small) */
const lbCard = (playerId: string, name: string) => {
  const c = cardOf(playerId, name);
  // `off` (Moon Points not counting yet) goes along, so the rows show no tier then
  return { title: c.title, tier: c.tier, step: c.step, frame: c.frame, ...(c.off ? { off: c.off } : {}) };
};
/** places that win a title, widest first: the pinned own row shows how far the next one is */
const GOALS = [...RK.TOP_TITLES].reverse();
function moonBoard(me: string | null): Res {
  const ids = boardIds();
  const row = (id: string, i: number) => {
    const p = db.players[id];
    return { rank: i + 1, name: p.name, pts: moonOf(p)?.pts ?? 0, hero: p.best?.hero ?? null, card: cardOf(id, p.name), ...(id === me ? { you: true } : {}) };
  };
  const rows = ids.slice(0, LB_SIZE).map(row);
  const place = me ? placeOf(me) : null;
  let mine: (ReturnType<typeof row> & { goal?: { place: number; title: RK.TitleId; need: number } }) | undefined;
  if (me && place) {
    mine = row(me, place - 1);
    // the next title place above me: the points to pass whoever holds it now (+1: a tie goes to who got there first)
    const goal = GOALS.find(([n]) => place > n && ids.length >= n);
    if (goal) mine.goal = { place: goal[0], title: goal[1], need: Math.max(1, (moonOf(db.players[ids[goal[0] - 1]])?.pts ?? 0) - mine.pts + 1) };
  }
  return {
    status: 200,
    json: { period: 'moon', moon: moonGate(Date.now()), season: SEASON, mult: multNow(Date.now()), table: RK.MOON_TABLE, players: boardSize(), rows, ...(mine ? { me: mine } : {}) },
  };
}
function towerBoard(me: string | null): Res {
  const t = towerFairTop(me ?? '');
  const rows = t.rows.map((r, i) => ({ rank: i + 1, name: r.name, floor: r.floor, team: r.team, card: lbCard(r.id, r.name), ...(r.id === me ? { you: true } : {}) }));
  const mine = me && t.mine && !rows.some((r) => r.you) ? { rank: t.place, name: db.players[me]?.name ?? 'player', floor: Math.floor(t.mine / 1e6), card: lbCard(me, db.players[me]?.name ?? 'player') } : undefined;
  return { status: 200, json: { period: 'tower', season: SEASON, players: t.players, rows, ...(mine ? { me: mine } : {}) } };
}

/** GET /api/rank?playerId=…: Moon Points, the points table and today's boost (the Ranked ticket card) */
export function handleRank(q: URLSearchParams): Res {
  const now = Date.now();
  const playerId = cleanId(q.get('playerId'));
  const moon = moonGate(now);
  // before MOON_START: no points to show (the Ranked card says when they start)
  if (!playerId || !moon.on) return { status: 200, json: { moon, season: SEASON, mult: multNow(now), table: RK.MOON_TABLE } };
  const v = rankView(playerId, now);
  return { status: 200, json: { moon, season: SEASON, mult: v.mult, table: RK.MOON_TABLE, pts: v.pts, tier: v.tier, step: v.step, checkpoint: v.checkpoint, next: v.next, place: v.place } };
}

/**
 * POST /api/profile/look {playerId, title?, badges?}: the title shown ('' = none) and up to 3 badges. Only titles and
 * badges the player has earned are kept; a player the server does not know is refused (random ids make no records).
 */
export function handleLook(body: any, ip: string): Res {
  const playerId = cleanId(body?.playerId);
  if (!playerId) return bad('bad request');
  if (!allow('lkip:' + ip, LOOKS_PER_IP, 3_600_000)) return bad('too many changes, try again later', 429);
  if (!Object.hasOwn(db.players, playerId)) return bad('unknown player', 404);
  if (!allow('lk:' + playerId, 30, 3_600_000)) return bad('too many changes, try again later', 429);
  const p = db.players[playerId];
  const now = Date.now();
  const v = rankView(playerId, now);
  // validate the whole look first: a refused request changes nothing (Codex review)
  let title: RK.TitleId | '' | undefined;
  if (body?.title !== undefined) {
    if (body.title === '' || body.title === null) title = '';
    else if (RK.isTitle(body.title) && v.titles.includes(body.title)) title = body.title;
    else return bad('title not earned');
  }
  let badges: RK.BadgeId[] | undefined;
  if (body?.badges !== undefined) {
    if (!Array.isArray(body.badges) || body.badges.length > RK.BADGE_SLOTS) return bad('bad badges');
    const ids = [...new Set(body.badges as unknown[])];
    if (!ids.every((b) => RK.isBadge(b) && v.badges.some((x) => x.id === b))) return bad('badge not earned');
    badges = ids as RK.BadgeId[];
  }
  if (title !== undefined) p.title = title;
  if (badges !== undefined) p.badges = badges;
  p.updatedAt = now;
  save();
  return { status: 200, json: { rank: rankView(playerId, now) } };
}

// ---------- rename (profile page) ----------
/**
 * POST /api/profile/name {playerId, name}: the player's new name, also on their finished runs and saved builds, so the
 * leaderboard and fights show it at once. Only a player the server already knows (a profile, a run being played or a
 * saved build) is written; for anyone else the cleaned name just comes back (the browser keeps it and sends it with the
 * next fight), so random ids can never create records. Limits: 5 per player and 20 per IP per hour.
 */
export function handleRename(body: any, ip: string): Res {
  const playerId = cleanId(body?.playerId);
  if (!playerId) return bad('bad request');
  // the IP limit first: random ids from one IP stop here before they can add any per-player key
  if (!allow('rnip:' + ip, NAMES_PER_IP, 3_600_000)) return bad('too many name changes, try again later', 429);
  const name = cleanName(body?.name, playerId);
  const known =
    Object.hasOwn(db.players, playerId) ||
    db.snapshots.some((sn) => sn.playerId === playerId) ||
    Object.values(db.tracks).some((t) => t.playerId === playerId);
  if (!known) return { status: 200, json: { name, stored: false } };
  // per-player limit only for players the server knows (their ids are not free to invent)
  if (!allow('rn:' + playerId, 5, 3_600_000)) return bad('too many name changes, try again later', 429);
  const p = (db.players[playerId] ??= newPlayer(playerId, name));
  p.name = name;
  p.updatedAt = Date.now();
  for (const r of db.runs) if (r.playerId === playerId) r.name = name;
  for (const sn of db.snapshots) if (sn.playerId === playerId) sn.name = name;
  save(); // debounced: many renames in a burst write the file once
  return { status: 200, json: { name, stored: true, player: publicPlayer(p) } };
}
