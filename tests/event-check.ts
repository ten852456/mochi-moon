// Daily Event check (src/sim/events.ts, docs/design/daily-event.md): the event of a date, its effect in a fight, the
// Closed Line shop rule, and the server path (a Casual run keeps its event, Ranked never gets one, the claim is
// checked, a closed-line skill is refused, the fight record replays the same).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'event-check-'));
process.env.FARM_GATE = 'off';
const { simulate } = await import('../src/sim/combat');
const E = await import('../src/sim/events');
const { aiBuild } = await import('../src/sim/bot');
const { HEROES, HEROES_BY_ID } = await import('../src/sim/heroes');
const { SKILLS } = await import('../src/sim/skills');
const R = await import('../src/sim/run');
const { handleFight } = await import('../src/server/routes/fight');
const { claimEvent, eventDay, handleEventGet } = await import('../src/server/routes/event');
const { db } = await import('../src/server/store');
const { handleRankedOffer } = await import('../src/server/routes/ranked');
type Build = import('../src/sim/types').Build;
type DailyEvent = import('../src/sim/events').DailyEvent;

const bad: string[] = [];
const check = (name: string, ok: boolean) => {
  if (!ok) bad.push(name);
};

// ---------- the event of a date ----------
const DAYS = 400;
const evs = Array.from({ length: DAYS }, (_, d) => E.eventFor(d));
const once = JSON.stringify(E.eventFor(123));
check('same day, same event', once === JSON.stringify(E.eventFor(123)));
for (let d = 1; d < DAYS; d++) if (evs[d].kind === evs[d - 1].kind) bad.push(`day ${d}: ${evs[d].kind} two days in a row`);
for (let w = 0; w + 7 <= DAYS; w += 7) {
  const kinds = new Set(evs.slice(w, w + 7).map((e) => e.kind));
  if (kinds.size !== E.EVENT_KINDS.length) bad.push(`week from day ${w}: ${kinds.size} kinds, not every kind once`);
}
for (const e of evs) {
  if (e.kind === 'star' && !HEROES_BY_ID[e.hero ?? '']) bad.push(`day ${e.day}: star without a hero`);
  if (e.kind === 'closed' && !e.line) bad.push(`day ${e.day}: closed without a line`);
  if ((e.kind === 'star') !== !!e.hero || (e.kind === 'closed') !== !!e.line) bad.push(`day ${e.day}: stray field`);
}
// every hero is Hero of the Day some day, every line closed some day (over 400 days)
check('every hero gets a star day', HEROES.every((h) => evs.some((e) => e.hero === h.id)));
check('every line gets closed', ['hit', 'dodge', 'shield', 'heal', 'burn', 'poison', 'ice', 'wind', 'gold', 'time'].every((l) => evs.some((e) => e.line === l)));
// a stored or claimed event must be the real one of its day
const star = evs.find((e) => e.kind === 'star')!;
check('clean keeps a real event', JSON.stringify(E.cleanEvent(star)) === JSON.stringify(star));
check('clean refuses another hero', E.cleanEvent({ ...star, hero: HEROES.find((h) => h.id !== star.hero)!.id }) === null);
check('clean refuses another kind', E.cleanEvent({ ...star, kind: 'giant' }) === null);
check('clean refuses junk', E.cleanEvent({ day: 'x' }) === null && E.cleanEvent(null) === null && E.cleanEvent({ day: -1, kind: 'giant' }) === null);
// every event has text in both languages
for (const k of E.EVENT_KINDS) {
  const e = evs.find((x) => x.kind === k)!;
  const t = E.eventText(e, (id) => id); // hero names come in the player's language from the client
  if (!t.icon || !t.th.name || !t.th.fx || !t.en.name || !t.en.fx || /[฀-๿]/.test(t.en.name + t.en.fx)) bad.push(`text of ${k}`);
}

// ---------- the effect in a fight ----------
const ev = (kind: import('../src/sim/events').EventKind, extra: Partial<DailyEvent> = {}): DailyEvent => ({ kind, day: 0, ...extra });
const sum = (r: ReturnType<typeof simulate>, side: number, type: string, kind?: string) =>
  r.events.reduce((n, e) => {
    const x = e as unknown as { type: string; side: number; amount: number; blocked?: number; kind?: string };
    return x.type === type && x.side === side && (!kind || x.kind === kind) ? n + x.amount + (x.blocked ?? 0) : n;
  }, 0);
const first = (r: ReturnType<typeof simulate>, side: number, type: string, kind?: string) => {
  const e = r.events.find((x) => {
    const y = x as unknown as { type: string; side: number; kind?: string };
    return y.type === type && y.side === side && (!kind || y.kind === kind);
  }) as unknown as { amount: number; blocked?: number } | undefined;
  return e ? e.amount + (e.blocked ?? 0) : 0;
};
const fight = (a: Build, b: Build, e: DailyEvent | null, seed = 7, day = 6) => {
  const r = simulate(a, b, seed, day, E.eventFightOpts(e, a, b));
  delete r.left;
  return r;
};
const knight = aiBuild('knight', 6, ['shield'], 11);
const pyro = aiBuild('pyro', 6, ['burn'], 12);
const berserker = aiBuild('berserker', 6, ['heal'], 13);
const witch = aiBuild('witch', 6, ['ice'], 14);

// no event, a shop-only event, and a Hero of the Day nobody plays: the plain fight, bit for bit
const plain = JSON.stringify(simulate(knight, pyro, 7, 6));
check('no event = plain fight', JSON.stringify(fight(knight, pyro, null)) === plain);
check('closed line = plain fight', JSON.stringify(fight(knight, pyro, ev('closed', { line: 'ice' }))) === plain);
check('star of a hero not in the fight = plain fight', JSON.stringify(fight(knight, pyro, ev('star', { hero: 'witch' }))) === plain);
check('eventFightOpts is empty without an effect', Object.keys(E.eventFightOpts(ev('closed', { line: 'hit' }), knight, pyro)).length === 0);

// Hero of the Day: that side only
{
  const r0 = simulate(knight, pyro, 7, 6);
  const r = fight(knight, pyro, ev('star', { hero: 'knight' }));
  check('star: the hero side gets more max HP', Math.abs(r.maxHp[0] - (r0.maxHp[0] * E.EVENT_NUM.starHp) / 1e6) <= 1 && r.maxHp[0] > r0.maxHp[0]);
  check('star: the other side is unchanged', r.maxHp[1] === r0.maxHp[1]);
  const both = fight(knight, knight, ev('star', { hero: 'knight' }));
  check('star: a mirror buffs both sides alike', both.maxHp[0] === both.maxHp[1] && both.maxHp[0] > simulate(knight, knight, 7, 6).maxHp[0]);
}
// Giant Day: both sides +35% max HP
{
  const r0 = simulate(knight, pyro, 7, 6);
  const r = fight(knight, pyro, ev('giant'));
  check('giant: both sides more max HP', [0, 1].every((s) => Math.abs(r.maxHp[s] - (r0.maxHp[s] * E.EVENT_NUM.giantHp) / 1e6) <= 1 && r.maxHp[s] > r0.maxHp[s]));
}
// Shield Day: the first shield a skill gives is ×EVENT_NUM.shield (before anything has happened, nothing else changes it)
{
  const r0 = simulate(knight, witch, 7, 6);
  const r = fight(knight, witch, ev('shield'));
  const a = first(r0, 0, 'shield');
  const b = first(r, 0, 'shield');
  check(`shield: first shield ${a} → ${b}`, a > 0 && b > a && Math.abs(b - (a * E.EVENT_NUM.shield) / 1e6) <= 1.01);
}
// Ember Night: the first burn tick hurts ×EVENT_NUM.dot
{
  const r0 = simulate(pyro, knight, 7, 6);
  const r = fight(pyro, knight, ev('ember'));
  const a = first(r0, 1, 'damage', 'burn');
  const b = first(r, 1, 'damage', 'burn');
  const want = (a * E.EVENT_NUM.dot) / 1e6;
  check(`ember: first burn ${a} → ${b}`, a > 0 && b > a && b >= Math.floor(want) && b <= Math.ceil(want) + 1);
}
// Healing Moon: more healing over the fight
{
  const a = sum(simulate(berserker, pyro, 7, 6), 0, 'heal');
  const b = sum(fight(berserker, pyro, ev('bloom')), 0, 'heal');
  check(`bloom: heals ${a} → ${b}`, a > 0 && b > a);
}
// Sharp Moon: the first hit hurts more
{
  const a = first(simulate(knight, witch, 7, 6), 1, 'damage');
  const b = first(fight(knight, witch, ev('fury')), 1, 'damage');
  check(`fury: first hit ${a} → ${b}`, a > 0 && b > a);
}
// a fight under an event is as deterministic as any other
const ember1 = JSON.stringify(fight(pyro, berserker, ev('ember')));
check('same event fight twice = same', ember1 === JSON.stringify(fight(pyro, berserker, ev('ember'))));

// ---------- Closed Line: the shop ----------
{
  let seen = 0;
  const realClosed = evs.find((e) => e.kind === 'closed')!;
  const hero = HEROES.find((h) => h.line !== realClosed.line)!.id;
  const own = HEROES.find((h) => h.line === realClosed.line)!.id;
  for (let seed = 1; seed <= 40; seed++) {
    const s = R.newRun(hero, seed, `cl-${seed}`, undefined, undefined, realClosed);
    check('newRun keeps the event', s.event?.kind === 'closed');
    for (let day = 0; day < 6; day++) {
      for (const o of s.shop) if (o && SKILLS[o.id]?.line === realClosed.line) bad.push(`closed ${realClosed.line}: offered ${o.id} to ${hero}`);
      seen += s.shop.length;
      R.reroll(s);
      s.gold += 5;
    }
    // the hero of the closed line is not affected: its own line shows up
    const mine = R.newRun(own, seed, `co-${seed}`, undefined, undefined, realClosed);
    const plainRun = R.newRun(own, seed, `co-${seed}`);
    if (JSON.stringify(mine.shop) !== JSON.stringify(plainRun.shop)) bad.push(`closed: the ${own} shop changed on its own line's closed day`);
  }
  check('the closed-line shop was looked at', seen > 0);
  // a forged event is dropped: the run plays without one
  check('newRun drops a forged event', R.newRun(hero, 1, 'cl-x', undefined, undefined, { kind: 'closed', day: realClosed.day, line: 'gold' === realClosed.line ? 'hit' : 'gold' }).event === undefined);
  // no event: the shop is the one it always was
  check('no event: same shop as before', JSON.stringify(R.newRun(hero, 5, 'x').shop) === JSON.stringify(R.newRun(hero, 5, 'x', undefined, undefined, null).shop));
}

// ---------- server ----------
{
  const now = Date.now();
  const today = eventDay(now);
  const got = handleEventGet(undefined, '', now).json as { event: DailyEvent; day: number; endsAt: number; next: DailyEvent };
  check('GET /api/event: today', got.day === today && JSON.stringify(got.event) === JSON.stringify(E.eventFor(today)) && got.endsAt > now && got.endsAt - now <= 864e5);
  check('claim today', claimEvent(E.eventFor(today), now)?.day === today);
  check('claim yesterday (picked before midnight)', claimEvent(E.eventFor(today - 1), now)?.day === today - 1);
  check('claim two days ago refused', claimEvent(E.eventFor(today - 2), now) === null);
  check('claim tomorrow refused', claimEvent(E.eventFor(today + 1), now) === null);
  check('claim forged refused', claimEvent({ ...E.eventFor(today), kind: E.eventFor(today).kind === 'giant' ? 'fury' : 'giant' }, now) === null);

  const todayEv = E.eventFor(today);
  const b1 = (hero: string, skills: { id: string; v: string }[]) => ({ hero, skills });
  // a Casual run takes the event and keeps it; the fight record carries it and replays the same
  db.snapshots.length = 0;
  const r1 = handleFight({ runId: 'ev-run-1', playerId: 'ev-p1', day: 1, name: 'ev', build: b1('knight', [{ id: 'strike', v: '' }, { id: 'shield', v: '' }]), rv: R.RUN_VERSION, mode: 'casual', event: todayEv });
  check(`casual fight with today's event: ${r1.status} ${JSON.stringify(r1.json).slice(0, 120)}`, r1.status === 200 || closedHit(todayEv, ['strike', 'shield'], 'knight'));
  if (r1.status !== 200) console.log('event: today is a Closed Line on the knight\'s skills, the casual-run part was skipped');
  if (r1.status === 200) {
    const j = r1.json as { event?: DailyEvent; fightId: string; seed: number; result: unknown; opponent: { build: Build } };
    check('the answer names the event', j.event?.day === today);
    check('the run keeps the event', db.tracks['ev-run-1']?.event?.day === today);
    const rec = db.fights.find((f) => f.id === j.fightId)!;
    check('the fight record carries the event', rec.event?.day === today);
    const again = simulate(rec.a.build, rec.b.build, rec.seed, rec.day, E.eventFightOpts(E.cleanEvent(rec.event), rec.a.build, rec.b.build));
    delete again.left;
    check('the record replays the same fight', JSON.stringify(again) === JSON.stringify(j.result));
    // day 2: the event comes from the run's record (a different claim changes nothing)
    const r2 = handleFight({ runId: 'ev-run-1', playerId: 'ev-p1', day: 2, name: 'ev', build: b1('knight', [{ id: 'strike', v: '' }, { id: 'shield', v: '' }]), rv: R.RUN_VERSION, event: E.eventFor(today - 1) });
    check('day 2 keeps the run event', r2.status === 200 && (r2.json as { event?: DailyEvent }).event?.day === today);
  }
  // Ranked never gets an event (arena equality): a real Ranked start, from the offer the server issued
  const offer = handleRankedOffer({ playerId: 'ev-pr' }, '10.1.1.1').json as { seed: number; heroes: string[] };
  const rr = handleFight({ runId: 'ev-run-r', playerId: 'ev-pr', day: 1, name: 'ev', build: b1(offer.heroes[0], [{ id: 'strike', v: '' }]), rv: R.RUN_VERSION, mode: 'ranked', seed: offer.seed, event: todayEv });
  check(`ranked fight went through (${rr.status} ${JSON.stringify(rr.json).slice(0, 100)})`, rr.status === 200);
  check('ranked: no event in the answer', (rr.json as { event?: unknown }).event === undefined);
  check('ranked: no event on the run', db.tracks['ev-run-r']?.event === undefined);
  // the tutorial fight never gets one
  const rt = handleFight({ runId: 'ev-run-t', playerId: 'ev-pt', day: 1, name: 'ev', build: b1('knight', [{ id: 'strike', v: '' }]), rv: R.RUN_VERSION, mode: 'casual', tutorial: true, event: todayEv });
  check('tutorial: no event', rt.status === 200 && (rt.json as { event?: unknown }).event === undefined);
  // a forged claim gives no event (the run plays the plain fight)
  const rf = handleFight({ runId: 'ev-run-f', playerId: 'ev-pf', day: 1, name: 'ev', build: b1('knight', [{ id: 'strike', v: '' }]), rv: R.RUN_VERSION, mode: 'casual', event: { kind: 'giant', day: today - 5 } });
  check('forged claim: no event', rf.status === 200 && (rf.json as { event?: unknown }).event === undefined);

  // Closed Line: a build with a skill of the closed line is refused, the hero's own line is fine
  const closedDay = evs.find((e) => e.kind === 'closed' && Math.abs(e.day - today) > 3)!;
  db.tracks['ev-run-c'] = { name: 'ev', snaps: [], opps: [], days: {}, t: now, t0: now, playerId: 'ev-pc', event: closedDay, rv: R.RUN_VERSION, mode: 'casual' } as never;
  // a track needs its first fight on record to take day 2: fake day 1 as fought
  const line = closedDay.line!;
  const other = HEROES.find((h) => h.line !== line)!;
  const lineSkill = Object.values(SKILLS).find((d) => d.line === line && !d.hero)!.id;
  Object.assign(db.tracks['ev-run-c'], { days: { 1: 1 }, hero: other.id, hp: 10, build: b1(other.id, [{ id: 'strike', v: '' }]), spent: 3, relicSeed: 1 });
  const rc = handleFight({ runId: 'ev-run-c', playerId: 'ev-pc', day: 2, name: 'ev', build: b1(other.id, [{ id: 'strike', v: '' }, { id: lineSkill, v: '' }]), rv: R.RUN_VERSION });
  check(`closed line: a ${line} skill is refused (${rc.status} ${JSON.stringify(rc.json).slice(0, 100)})`, rc.status === 400 && /closed line/.test(JSON.stringify(rc.json)));
  check('closed line: the check names nothing for the line\'s own hero', E.closedSkills(closedDay, b1(HEROES.find((h) => h.line === line)!.id, [{ id: lineSkill, v: '' }])).length === 0);
}

/** today's event is a Closed Line that forbids one of these skills for this hero (the casual day-1 check above) */
function closedHit(e: DailyEvent, ids: string[], hero: string) {
  return E.closedSkills(e, { hero, skills: ids.map((id) => ({ id, v: '' })) }).length > 0;
}

if (bad.length) {
  console.error(`event: ${bad.length} problem(s)\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log(`event: ${DAYS} days drawn (every kind once a week, never twice in a row), effects, Closed Line shop and server checked`);
