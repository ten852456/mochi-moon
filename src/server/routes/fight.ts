// POST /api/fight and GET /api/scout.
import { randomInt, randomUUID } from 'node:crypto';
import { SIM_VERSION, simulate } from '../../sim/combat';
import { RUN_VERSION, damageFor, markKindFor } from '../../sim/run';
import { RULES, rulesOf } from '../../sim/rules';
import { RUN_VERSION_UNSTAMPED, recordRunVersion, runCarries } from '../../shared/runVersion';
import { HEROES_BY_ID } from '../../sim/heroes';
import { LINES, type Build, type Line } from '../../sim/types';
import { aiBuildFor, avoidMirror, candidates, lineOf, closest, streakOf, tierFor, tutorialOpponent } from '../game/match';
import { PER_DAY_CAP, SPRINT_PER_DAY_CAP, db, save, type BotTier, type FightRec, type RunTrack, type Snapshot } from '../store';
import { startRunGate, type RunStart } from './farm';
import { recordDefense } from './defense';
import { sprintSeedOf, takeSprintStart } from './sprint';
import { MAX_DAY, cleanId, cleanName, cleanRating, eventCheck, intIn, relicOfferCheck, serverRelicOffer, spendCheck, validateBuild, type RunRecord } from '../game/validate';
import { cleanEvent, eventFightOpts } from '../../sim/events';
import { claimEvent } from './event';

import { cardOf } from '../game/rank';
import { bad, type Res } from '../http/http';
export type { Res } from '../http/http';

const expected = (ra: number, rb: number) => 1 / (1 + Math.pow(10, (rb - ra) / 400));

/** A run's results before today, day 1 first (1 = won, 0 = lost, 2 = draw), for validateBuild. */
export const recordOf = (t?: RunTrack): RunRecord =>
  t ? Object.keys(t.days).map(Number).sort((a, b) => a - b).map((d) => (t.days[d] === 1 ? 1 : t.days[d] === 2 ? 2 : 0)) : [];

/**
 * Reveal the build's hidden marks with the server's rolls (sim v20, security review). Once the run has a server seed:
 * - a newly gained mark must arrive hidden (`markHidden`); one with an explicit kind is refused with one error that does
 *   not depend on the kind (otherwise accept / reject would reveal the roll);
 * - the server, not the client's label, decides each hidden mark's source from the ledger: the last chance's free mark
 *   first (when a way still has it), then the run's wish marks in order. It keeps the first assignment that the run can
 *   own and has paid for (validateBuild + spendCheck).
 * Returns the build with kinds filled in (or null when a gained mark was explicit) and what it revealed.
 */
export function resolveMarks(
  raw: unknown, prev: RunTrack | undefined, day: number,
): { build: unknown; revealed: { idx: number; mark: string }[] } | null {
  const skills = (raw as { skills?: unknown })?.skills;
  if (!Array.isArray(skills) || prev?.relicSeed === undefined) return { build: raw, revealed: [] };
  const seed = prev.relicSeed;
  // an explicit mark is only allowed where yesterday's build already had that same mark on that same branch line
  for (const k of skills as { id?: unknown; v?: unknown; mark?: unknown; markHidden?: unknown }[]) {
    if (!k || typeof k !== 'object' || k.mark === undefined) continue;
    const p = prev.build?.skills.find((x) => x.id === k.id);
    const kept = !!p && p.mark === k.mark && typeof k.v === 'string' && k.v.startsWith(p.v) && k.v.length >= p.v.length;
    if (!kept) return null;
  }
  const hidden = (skills as { markHidden?: unknown }[]).map((k, idx) => (k && typeof k === 'object' && k.markHidden !== undefined ? idx : -1)).filter((i) => i >= 0);
  if (!hidden.length) return { build: raw, revealed: [] };
  const fill = (freeFirst: boolean, wishFrom: number) => {
    const b = JSON.parse(JSON.stringify(raw)) as { skills: { mark?: string; markHidden?: unknown }[] };
    let w = wishFrom;
    const revealed: { idx: number; mark: string }[] = [];
    hidden.forEach((idx, j) => {
      const k = b.skills[idx];
      k.mark = markKindFor(seed, freeFirst && j === 0 ? 'last' : w++);
      delete k.markHidden;
      revealed.push({ idx, mark: k.mark });
    });
    return { build: b, revealed };
  };
  const rec = recordOf(prev);
  const candidates: { build: unknown; revealed: { idx: number; mark: string }[] }[] = [];
  // ways that still have the free last-chance mark (their own ledger), then plain wish marks
  // right after the death the mark way has no ledger of its own yet: spendCheck starts it from the shared 'none:0'
  // one, so the free mark is tried from there too (otherwise the last chance's mark got a wish roll and was refused)
  const markLedgers = Object.entries(prev.ledger ?? {}).filter(([key]) => key.startsWith('mark:')).map(([, L]) => L);
  if (!markLedgers.length && prev.ledger?.['none:0']) markLedgers.push(prev.ledger['none:0']);
  for (const L of markLedgers) if (L.freeMarks < 1) candidates.push(fill(true, L.wishMarks));
  const wishFroms = [...new Set(Object.values(prev.ledger ?? {}).map((L) => L.wishMarks).concat(prev.wishMarks ?? 0))];
  for (const w of wishFroms) candidates.push(fill(false, w));
  if (prev.ghost && !prev.ledger) candidates.unshift(fill(true, prev.wishMarks ?? 0));
  for (const c of candidates) {
    const v = validateBuild(c.build, day, rec, prev.lastChoice, rulesOf(prev));
    if (typeof v !== 'string' && spendCheck(prev, v, day, rec, prev.lastChoice).length) return c;
  }
  return candidates.at(-1) ?? { build: raw, revealed: [] };
}

/** `relicSeed`: the seed a Moon Sprint's day-1 offer was dealt from (routes/sprint.ts); a new run's own otherwise */
function trackOf(runId: string, playerId: string, name: string, relicSeed?: number): RunTrack {
  const t = (db.tracks[runId] ??= { name, snaps: [], opps: [], days: {}, t: Date.now(), t0: Date.now() });
  t.name = name;
  t.playerId ??= playerId; // the run belongs to the player who started it
  t.relicSeed ??= relicSeed ?? randomInt(0, 2 ** 32 - 1); // server-only: the run's relic offers (never sent)
  t.rv = RUN_VERSION; // a new run, or an older one this version carries on (checked in handleFight)
  t.t = Date.now();
  return t;
}

/**
 * Tracks saved before the server mirrored the run (no `hp` yet): replay the recorded days with the same rules
 * to rebuild HP / last chance / over. A track whose days are not exactly 1..n can't be trusted and is closed.
 */
function syncLegacy(t: RunTrack) {
  if (t.hp !== undefined) return;
  const days = Object.keys(t.days).map(Number).sort((a, b) => a - b);
  if (days.some((d, i) => d !== i + 1)) {
    t.over = true;
    return;
  }
  const rules = rulesOf(t);
  let hp = rules.startHp;
  let ghost = false;
  let wins = 0;
  for (const d of days) {
    if (t.days[d] === 1) wins++;
    else hp -= damageFor(d);
    if (wins >= rules.winTarget) return void Object.assign(t, { hp, ghost, over: true });
    if (hp <= 0) {
      if (ghost) return void Object.assign(t, { hp, ghost, over: true });
      ghost = true;
      hp = 1;
    }
  }
  Object.assign(t, { hp, ghost });
}

export function handleFight(body: any, ip = '?'): Res {
  const runId = cleanId(body?.runId);
  // a fight always belongs to a player: runs are bound to the playerId that started them
  const playerId = cleanId(body?.playerId);
  const day = intIn(body?.day, 1, MAX_DAY);
  if (!runId || day === null || !playerId) return bad('bad request');
  const prev = Object.hasOwn(db.tracks, runId) ? db.tracks[runId] : undefined;
  // who and when first (security review: relic checks before these were an offer oracle on any run id / future day)
  // runIds are public (leaderboard, replays): only the run's owner may fight its days
  if (prev && prev.playerId !== playerId) return { status: 403, json: { error: 'not your run' } };
  if (prev?.finished) return { status: 409, json: { error: 'run already finished' } };
  // a run from a run version this build does not carry takes no more fights: its rolls and prices may have changed.
  // The current client closes it on load (POST /api/run/finish { outdated: true }); an open old tab is told to reload.
  // The client says which run version it plays (`rv`; clients from before this field were all RUN_VERSION_UNSTAMPED):
  // a tab left open across an update is refused too, before a new run of its old rules is started or a ticket taken.
  const clientRv = body?.rv === undefined ? RUN_VERSION_UNSTAMPED : body.rv;
  if (!runCarries(clientRv) || (prev && !runCarries(recordRunVersion(prev)))) return { status: 409, json: { error: 'this run is from before a game update: reload the page to close it', code: 'run_outdated' } };
  if (prev) syncLegacy(prev);
  if (prev?.over) return { status: 409, json: { error: 'run is over' } };
  // days are fought one by one in order: no skipping ahead, no repeating a day
  const fought = prev ? Object.keys(prev.days).length : 0;
  if ((prev && Object.hasOwn(prev.days, day)) || day !== fought + 1) return { status: 409, json: { error: fought >= day ? 'day already fought' : 'days must be fought in order' } };
  // sim v20: reveal hidden marks with the server's rolls (the kind is decided here, never by the client)
  // run rules (src/sim/rules.ts): the run's first fight says them once (`rules: 'sprint'` = a Moon Sprint) and the
  // server's record keeps them; from day 2 on only the record counts. Moon Sprint is Casual only: it never reaches
  // Ranked (arena equality), and the guided first run is a Classic run. Refused before anything is spent.
  const askedRules = body?.rules;
  if (askedRules !== undefined && askedRules !== 'classic' && askedRules !== 'sprint') return bad('bad rules');
  const rules = prev ? rulesOf(prev) : askedRules === 'sprint' ? RULES.sprint : RULES.classic;
  if (!prev && rules.id === 'sprint' && body?.mode === 'ranked') return { status: 400, json: { error: 'Moon Sprint is a Casual run: Ranked plays the Classic rules', code: 'sprint_casual_only' } };
  const resolved = resolveMarks(body?.build, prev, day);
  if (!resolved) return bad('bad mark');
  const revealed = resolved.revealed;
  // the build must be one this run could own today, judged from the run's own record (results of earlier days)
  const build = validateBuild(resolved.build, day, recordOf(prev), prev?.lastChoice, rules);
  if (typeof build === 'string') return bad(build);
  // the hero is bound to the run on its first fight: no switching hero (or counter-picking from /api/scout) mid-run
  if (prev?.hero && build.hero !== prev.hero) return bad('hero does not match this run');
  // day by day, the run pays for every change of its build: the running total must fit what its record earned
  // relics: only kept ones, plus on a relic day one of the 3 the server offered (security review)
  // a Moon Sprint's day-1 relic was dealt before this first fight (routes/sprint.ts): checked against that seed, which
  // then becomes the run's. No seed dealt (the client never asked) = no relic on day 1.
  const sprintSeed = !prev && rules.id === 'sprint' ? sprintSeedOf(playerId) : undefined;
  const relicErr = relicOfferCheck(prev ?? (sprintSeed !== undefined ? { relicSeed: sprintSeed, hero: build.hero } : undefined), build, day);
  if (relicErr) return bad(relicErr);
  const ways = spendCheck(prev, build, day, recordOf(prev), prev?.lastChoice);
  if (!ways.length) return bad('implausible: this run could not have paid for this build');
  // spendCheck re-checks marks and the build's cost per way, so the ways left are the ones that allow ALL of it;
  // the last chance's choice is pinned down as soon as only one way still fits (supply, awaken or mark: never two)
  const way = ways.reduce((a, b) => (b.spent < a.spent ? b : a));
  const opts = new Set(ways.map((w) => w.opt));
  const name = cleanName(body?.name, playerId ?? runId);
  // matchmaking and AI difficulty use the server's own rating for this run, never the client's
  const rating = prev?.rating ?? 1000;
  // Each day of a run is fought once (checked above): a finished run, or a day already on record, cannot be re-fought
  // (otherwise a client could retry a lost day until it wins and inflate the run-end reward).
  const streak = streakOf(prev);

  // Guided tutorial: the very first fight of a brand-new run, once per player, is against a training AI
  // (an easy bot with one skill, a fight the player wins). The server decides everything; the client only asks.
  const tutorial = body?.tutorial === true && day === 1 && !prev && !Object.hasOwn(db.tutorials, playerId);
  if (tutorial && rules.id === 'sprint') return { status: 400, json: { error: 'the guided first run is a Classic run', code: 'sprint_casual_only' } };
  // Daily Event (src/sim/events.ts): a Casual or Moon Sprint run plays under the event of the day it started, which its
  // first fight names (claimEvent: today's or yesterday's real event, else none) and its record keeps from then on.
  // Never Ranked (arena equality: the Ranked fight stays the plain one, as on chain) and never the guided first fight.
  const event = prev ? cleanEvent(prev.event) : tutorial || body?.tutorial === true || body?.mode === 'ranked' ? null : claimEvent(body?.event);
  const evErr = eventCheck(event, build);
  if (evErr) return bad(evErr);
  // Farm (docs/design/FARM.md): day 1 of a new run uses a free run or a ticket. Casual: the hero must be owned or in
  // today's rotation; Ranked (v5.1): body.seed must be the offer seed the server issued this player, and the hero one it offers. The tutorial run is free. Nothing is spent when the gate says no.
  // Arena modes: Casual is free, Ranked costs a ticket (body.mode === 'ranked'; anything else is casual).
  let start: RunStart | null = null;
  if (!prev && day === 1) {
    const gate = startRunGate(playerId, build.hero, tutorial, ip, body?.mode === 'ranked' ? 'ranked' : 'casual', body?.seed);
    if ('status' in gate) return gate;
    start = gate;
  }
  // Matchmaking: same day, closest rating, widening window, never the same opponent twice in a run. No counter-picking.
  const { pool, window } = tutorial ? { pool: [] as Snapshot[], window: null } : candidates({ day, rating, runId, playerId, track: prev, rules: rules.id });
  let seed = randomInt(0, 2 ** 32 - 1);
  let opp: { snap?: Snapshot; name: string; build: Build; rating: number; ai: boolean; tier?: BotTier };
  let result: ReturnType<typeof simulate> | null = null;
  if (tutorial) {
    db.tutorials[playerId] = Date.now();
    const t = tutorialOpponent(build, day);
    seed = t.seed;
    result = t.result;
    opp = { name: `AI · ${HEROES_BY_ID[t.build.hero].name}`, build: t.build, rating, ai: true, tier: 'easy' };
  } else if (pool.length) {
    // no mirror match on days 1–2, fewer later: prefer the candidates of another hero when there are any
    const all = closest(pool);
    const other = all.filter((s) => s.build.hero !== build.hero);
    const near = other.length && avoidMirror(day, build.hero, Math.random()) ? other : all;
    const snap = near[randomInt(0, near.length)];
    opp = { snap, name: snap.name, build: snap.build, rating: snap.rating, ai: false };
  } else {
    const tier = tierFor(day, rating, streak);
    const aiB = aiBuildFor(day, randomInt(0, 2 ** 32 - 1), tier, avoidMirror(day, build.hero, Math.random()), rules.id);
    opp = { name: `AI · ${HEROES_BY_ID[aiB.hero].name}`, build: aiB, rating, ai: true, tier };
  }

  // the event's rule goes to both sides alike (the opponent's saved build fights under today's rule too)
  result ??= simulate(build, opp.build, seed, day, eventFightOpts(event, build, opp.build));
  delete result.left; // a start state also returns the Tower's carry-over: not part of an Arena fight
  const won = result.winner === 0;
  /** the id of this day's saved build (made below): the owner of the build it met may ask for a rematch against it */
  const snapId = randomUUID();
  const score = won ? 1 : result.winner === -1 ? 0.5 : 0;
  // the tutorial fight is a fixed easy win: it never moves rating (fresh player ids would otherwise farm it)
  const newRating = tutorial ? rating : Math.round(rating + 32 * (score - expected(rating, opp.rating)));
  if (opp.snap) {
    opp.snap.rating = Math.round(opp.snap.rating + 32 * (1 - score - expected(opp.snap.rating, rating)));
    if (won) opp.snap.defLosses++;
    else opp.snap.defWins++; // owner loses nothing
    // the owner is told when they come back (routes/defense.ts); a draw is no result for them
    if (result.winner !== -1) recordDefense(opp.snap.playerId, { won: !won, day, hero: opp.snap.build.hero, opp: name, oppHero: build.hero, snap: snapId });
  }

  // What this run has met and how each day went (no repeats, streak for the AI tier, verified wins at run end).
  const track = trackOf(runId, playerId, name, sprintSeed);
  if (sprintSeed !== undefined) takeSprintStart(playerId);
  track.hero ??= build.hero;
  if (start) {
    track.mode = start.mode;
    // the mark is written once, with the mode the gate really gave (Casual), and only for a Moon Sprint
    if (rules.id === 'sprint' && start.mode === 'casual') track.rules = 'sprint';
    if (start.shiny) track.shiny = true;
    if (start.casualNth) track.casualNth = start.casualNth;
    if (event && start.mode === 'casual') track.event = event;
  }
  track.build = build;
  track.spent = way.spent;
  track.paidSlots = way.paidSlots;
  track.wishMarks = way.wishMarks;
  track.freeMarks = way.freeMarks;
  // every way that still fits keeps its OWN ledger (security review: never one way's marks with another's gold)
  track.ledger = Object.fromEntries(ways.map((w) => [w.key, { spent: w.spent, paidSlots: w.paidSlots, wishMarks: w.wishMarks, freeMarks: w.freeMarks }]));
  if (opts.size === 1 && way.opt !== 'none') track.lastChoice = way.opt;
  track.rating = newRating;
  track.days[day] = won ? 1 : result.winner === -1 ? 2 : 0;
  if (tutorial) track.tutorial = true;
  // same rules as the client (run.ts recordResult): a loss costs HP by day, the first death is the last chance
  // at 1 HP, the second ends the run, the rules' win target ends it too. A modified client can't fight past its end.
  track.hp ??= rules.startHp;
  // a draw (near-even double KO) costs no HP, like run.ts recordResult
  if (!won && result.winner !== -1) track.hp -= damageFor(day);
  const winsSoFar = Object.values(track.days).filter((d) => d === 1).length;
  if (winsSoFar >= rules.winTarget) track.over = true;
  else if (track.hp <= 0) {
    if (!track.ghost) {
      track.ghost = true;
      track.hp = 1;
    } else track.over = true;
  }
  if (opp.snap) {
    track.snaps.push(opp.snap.id);
    track.opps.push(opp.snap.runId);
    track.snaps = track.snaps.slice(-40);
    track.opps = track.opps.slice(-40);
  }

  // Save this player's build for this day so others can fight it.
  const existing = db.snapshots.findIndex((s) => s.runId === runId && s.day === day);
  const snap: Snapshot = {
    id: snapId, runId, ...(playerId ? { playerId } : {}), name, day, build, rating: newRating, v: SIM_VERSION,
    defWins: 0, defLosses: 0, createdAt: Date.now(), ...(track.shiny ? { shiny: true as const } : {}),
  };
  if (existing >= 0) db.snapshots[existing] = snap;
  else db.snapshots.push(snap);
  // each rules' pool has its own cap per day, so Sprint builds never push a Classic build out
  const sameDay = db.snapshots.filter((s) => s.day === day && rulesOf(s.build).id === rules.id);
  if (sameDay.length > (rules.id === 'sprint' ? SPRINT_PER_DAY_CAP : PER_DAY_CAP)) {
    const oldest = sameDay.sort((a, b) => a.createdAt - b.createdAt)[0];
    db.snapshots.splice(db.snapshots.indexOf(oldest), 1);
  }

  const fight: FightRec = {
    id: randomUUID().slice(0, 8), day, seed,
    a: { name, build }, b: { name: opp.name, build: opp.build, ai: opp.ai, ...(opp.tier ? { tier: opp.tier } : {}) },
    winner: result.winner, v: SIM_VERSION, createdAt: Date.now(), ...(event ? { event } : {}),
  };
  db.fights.push(fight);
  save();

  return {
    status: 200,
    json: {
      fightId: fight.id, seed, day,
      /** the name the server used for you (store it when you had none) */
      name,
      opponent: {
        name: opp.name, ai: opp.ai, ...(opp.tier ? { tier: opp.tier } : {}),
        line: lineOf(opp.build), build: opp.build, rating: opp.rating, ...(opp.snap?.shiny ? { shiny: true } : {}),
      },
      mode: track.mode ?? 'ranked', ...(track.rules ? { rules: track.rules } : {}), ...(track.shiny ? { shiny: true } : {}),
      // the Daily Event this fight was fought under (the run's): the browser replays it with the same rule
      ...(event ? { event } : {}),
      match: { window, pool: pool.length },
      ...(tutorial ? { tutorial: true } : {}),
      // hidden marks this fight revealed: list index → kind (the server's roll)
      ...(revealed.length ? { revealed } : {}),
      // tomorrow is a relic day: the 3 relics the server will accept (the client shows these) and the free rerolls
      ...relicFields(serverRelicOffer(track, build.hero, day + 1, build.relics, build.skills), !!track.over),
      result, won, rating: newRating,
      // name cards for the VS intro (cosmetic: title, rank, badges); an AI opponent has none
      cards: { me: cardOf(playerId, name), opp: opp.snap?.playerId ? cardOf(opp.snap.playerId, opp.name) : null },
    },
  };
}

/** fight response fields for tomorrow's relic offer: nextRelics (the offer) and nextRelicsRe (its rerolls) */
const relicFields = (offers: string[][], over: boolean) =>
  over || !offers[0]?.length ? {} : { nextRelics: offers[0], ...(offers.length > 1 ? { nextRelicsRe: offers.slice(1) } : {}) };

/** Today's arena: line mix of the builds this run could meet (no builds, no names). */
export function handleScout(q: URLSearchParams): Res {
  const day = intIn(Number(q.get('day')), 1, MAX_DAY);
  const runId = q.get('runId') ? cleanId(q.get('runId')) : '';
  const playerId = q.get('playerId') ? cleanId(q.get('playerId')) : undefined;
  if (day === null || runId === null || playerId === null) return bad('bad request');
  const rating = cleanRating(q.get('rating'));
  const prev = runId ? db.tracks[runId] : undefined;
  // a run on record is scouted by its own rules; before its first fight the client says which it is about to start
  const rules = prev ? rulesOf(prev).id : q.get('rules') === 'sprint' ? 'sprint' : 'classic';
  const { pool, window } = candidates({ day, rating, runId, playerId, track: prev, rules });
  const counts = Object.fromEntries(LINES.map((a) => [a, 0])) as Record<Line, number>;
  for (const s of pool) counts[lineOf(s.build)]++;
  const total = pool.length;
  const pct = Object.fromEntries(LINES.map((a) => [a, total ? Math.round((100 * counts[a]) / total) : 0])) as Record<Line, number>;
  const top = total ? LINES.reduce((b, a) => (counts[a] > counts[b] ? a : b)) : null;
  return {
    status: 200,
    json: {
      day, total, window, counts, pct, top,
      /** no player builds to meet: the next fight is against an AI of this tier */
      ai: total === 0 ? { tier: tierFor(day, rating, streakOf(prev)) } : null,
    },
  };
}
