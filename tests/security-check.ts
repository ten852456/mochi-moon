// Abuse cases for the server (run against a live server): npm run security  (BASE=http://host:port)
import { aiBuild, botDay, botRules, botShopTurn } from '../src/sim/bot';
import { HEROES_BY_ID } from '../src/sim/heroes';
import { RELICS, RELIC_DAYS } from '../src/sim/relics';
import { newRun, recordResult, toBuild, chooseLastChance, applyMark, sell, wish, wishKind, wishPrice } from '../src/sim/run';
import { lvOf } from '../src/sim/skills';
const BASE = process.env.BASE ?? 'http://localhost:8787';
const post = async (u: string, b: unknown) => { const r = await fetch(BASE + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()] as const; };
const build = aiBuild('knight', 1, ['shield'], 7);
const check = (name: string, ok: boolean, info = '') => console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
// 1 no playerId
check('fight without playerId → 400', (await post('/api/fight', { runId: 'sec-a', day: 1, rating: 1000, build }))[0] === 400);
// 2 fake finish (no track)
const fake = await post('/api/run/finish', { runId: 'sec-fake-' + Date.now(), playerId: 'p1', name: '', hero: 'knight', wins: 0, losses: 1, day: 1, build });
check('finish of a run the server never saw → 404', fake[0] === 404, JSON.stringify(fake[1]));
// 3 rating lie: two fights, claim 5000 → server ignores
const [s1, f1] = await post('/api/fight', { runId: 'sec-r', playerId: 'p2', day: 1, rating: 5000, build });
check('client rating ignored (server rating ~1000±32)', s1 === 200 && Math.abs(f1.rating - 1000) <= 32, `got ${f1.rating}`);
// 4 lie on finish: claim more fights than played
const lie = await post('/api/run/finish', { runId: 'sec-r', playerId: 'p2', name: '', hero: 'knight', wins: 3, losses: 0, day: 3, build });
check('finish claiming fights not played → 409', lie[0] === 409, JSON.stringify(lie[1]));
// 5 other player finish → 403
const other = await post('/api/run/finish', { runId: 'sec-r', playerId: 'p3', name: '', hero: 'knight', wins: f1.won ? 1 : 0, losses: f1.won ? 0 : 1, day: 1, build });
check('finish by another player → 403', other[0] === 403);
// 6 honest full run → reward from server counts
// a starter hero: always playable (a rotation hero is locked on some days, which made this check fail by date)
const s = newRun('knight', 999, 'sec-full-' + Date.now());
while (s.phase !== 'won' && s.phase !== 'dead') {
  if (s.phase === 'lastchance') { chooseLastChance(s, 'supply'); continue; }
  if (s.phase === 'mark') { applyMark(s, 0); continue; }
  botShopTurn(s, { prefer: [], reserve: 0, maxRerolls: 1 });
  const [st, f] = await post('/api/fight', { runId: s.id, playerId: 'p4', name: '', day: s.day, rating: s.rating, build: toBuild(s) });
  if (st !== 200) { console.log('fight failed', st, f); break; }
  s.rating = f.rating; recordResult(s, f.won, { opp: f.opponent.name, ai: f.opponent.ai, fightId: f.fightId });
}
const fin = await post('/api/run/finish', { runId: s.id, playerId: 'p4', name: '', hero: s.hero, wins: s.wins, losses: s.losses, day: s.day, build: toBuild(s) });
check('fighting after the run ended → 409', (await post('/api/fight', { runId: s.id, playerId: 'p4', name: '', day: s.day + 1, rating: 1000, build: toBuild(s) }))[0] === 409);
check('skipping ahead a day → 409', (await post('/api/fight', { runId: 'sec-skip-' + Date.now(), playerId: 'p5', day: 3, rating: 1000, build }))[0] === 409);
check('honest run gets its reward', fin[0] === 200 && fin[1].reward.stardust > 0, `w${s.wins} l${s.losses} → ${fin[1].reward?.stardust} ผงดาว`);
// 7 guided-tutorial fight: once per player, only on day 1 of a brand-new run, flag must be exactly true
{
  const pid = 'sec-tut-' + Date.now();
  const [t1, j1] = await post('/api/fight', { runId: pid + '-r1', playerId: pid, day: 1, rating: 1000, build, tutorial: true });
  check('tutorial fight: day 1 of a new run → training AI', t1 === 200 && j1.tutorial === true && j1.opponent.ai && j1.opponent.tier === 'easy', `won ${j1.won}`);
  const [t2, j2] = await post('/api/fight', { runId: pid + '-r2', playerId: pid, day: 1, rating: 1000, build, tutorial: true });
  check('tutorial fight: only once per player', t2 === 200 && !j2.tutorial);
  const [, j3] = await post('/api/fight', { runId: pid + '-r1', playerId: pid, day: 2, rating: 1000, build, tutorial: true });
  check('tutorial fight: not on day 2', !j3.tutorial);
  const [t4] = await post('/api/fight', { runId: pid + '-r1', playerId: pid, day: 1, rating: 1000, build, tutorial: true });
  check('tutorial fight: cannot re-fight day 1 → 409', t4 === 409);
  const [, j5] = await post('/api/fight', { runId: pid + '-r3', playerId: pid + 'x', day: 1, rating: 1000, build, tutorial: 'yes' });
  check('tutorial fight: flag must be exactly true', !j5.tutorial);
  // a tutorial win must not be farmable with fresh player ids: no rating gain, no stardust
  const fresh = 'sec-tf-' + Date.now();
  const [, jf] = await post('/api/fight', { runId: fresh + '-r', playerId: fresh, day: 1, rating: 1000, build, tutorial: true });
  check('tutorial fight: rating unchanged', jf.tutorial === true && jf.rating === 1000, `rating ${jf.rating}`);
  const [, fin] = await post('/api/run/finish', { runId: fresh + '-r', playerId: fresh, name: '', hero: 'knight', wins: jf.won ? 1 : 0, losses: jf.won ? 0 : 1, day: 1, build });
  // the same as a 0-win run: 5 stardust, at the casual rate (×0.5, rounded) since sim farm modes
  check('tutorial fight: its win earns no stardust (same as a 0-win casual run: 3)', !jf.won || fin?.reward?.stardust === Math.round(5 * 0.5), `stardust ${fin?.reward?.stardust}`);
}
// sim v14: implausible builds are rejected (and so never enter the snapshot pool)
{
  const t = 'sec-pl-' + Date.now();
  const eight = { hero: 'knight', skills: ['shield', 'stoneskin', 'cleanse', 'bulwark', 'strike', 'jab', 'feast', 'frost'].map((id) => ({ id, v: '' })) };
  const [s8] = await post('/api/fight', { runId: t + '-a', playerId: t, day: 1, rating: 1000, build: eight });
  check('8 skills on day 1 → 400', s8 === 400, `status ${s8}`);
  const lv3 = { hero: 'knight', skills: [{ id: 'bulwark', v: 'a1' }, { id: 'shield', v: '' }] };
  const [s3] = await post('/api/fight', { runId: t + '-b', playerId: t, day: 1, rating: 1000, build: lv3 });
  check('Lv3 on day 1 → 400', s3 === 400, `status ${s3}`);
}
// sim v15 (round 4): forge scenarios from the playtest, the hero bound to the run, day-by-day spending
{
  const t = 'sec-f4-' + Date.now();
  const d1forge = { hero: 'knight', skills: ['ignite', 'heavy', 'frost', 'shield'].map((id) => ({ id, v: '' })) };
  const [f1] = await post('/api/fight', { runId: t + '-a', playerId: t, day: 1, rating: 1000, build: d1forge });
  check('forge: day-1 build outside the hero shop → 400', f1 === 400, `status ${f1}`);
  const ok1 = { hero: 'knight', skills: [{ id: 'bulwark', v: '' }, { id: 'shield', v: '' }] };
  const [o1] = await post('/api/fight', { runId: t + '-b', playerId: t, day: 1, rating: 1000, build: ok1 });
  check('honest day-1 knight accepted', o1 === 200, `status ${o1}`);
  const [sw] = await post('/api/fight', { runId: t + '-b', playerId: t, day: 2, rating: 1000, build: { hero: 'pyro', skills: [{ id: 'inferno', v: '' }] } });
  check('switching hero mid-run → 400', sw === 400, `status ${sw}`);
  // day 2: the run has at most 13 gold in total; this build needs 7 (day 1) + 4 + 4 + 3 + 3 = 21
  const rich = { hero: 'knight', skills: [{ id: 'bulwark', v: 'a' }, { id: 'shield', v: 'a' }, { id: 'stoneskin', v: '' }] };
  const [sp] = await post('/api/fight', { runId: t + '-b', playerId: t, day: 2, rating: 1000, build: { ...rich, skills: [...rich.skills, { id: 'cleanse', v: '' }] } });
  check('forge: day-2 build the run could not pay for → 400', sp === 400, `status ${sp}`);
  const d8 = { hero: 'knight', skills: ['charge:a2', 'gear:b2', 'bulwark:a2', 'strike:a1', 'heavy:a2', 'glacier:b2', 'venom:b', 'ignite:a1'].map((x) => ({ id: x.split(':')[0], v: x.split(':')[1] })) };
  const [s8b] = await post('/api/fight', { runId: t + '-c', playerId: t, day: 1, rating: 1000, build: d8 });
  check('forge: the 102g day-8 build from the playtest on a fresh run → 400', s8b === 400, `status ${s8b}`);
}
// sim v17 (round 6): branch choice, stars and relics. Relic offers come from a server-only seed (security review).
{
  const t = 'sec-r6-' + Date.now();
  /** play a run on the server with the normal bot (it picks branches and relics), up to `upto` days; returns the run */
  const play = async (id: string, hero: string, upto: number, tweak?: (day: number, b: ReturnType<typeof toBuild>, offer: string[], s: ReturnType<typeof newRun>) => ReturnType<typeof toBuild> | null, act?: (s: ReturnType<typeof newRun>) => boolean | void) => {
    const s = newRun(hero, 4242, id);
    const res: { day: number; status: number; err?: string; offer?: string[] }[] = [];
    while (s.phase !== 'won' && s.phase !== 'dead' && s.day <= upto) {
      if (s.phase === 'lastchance') { chooseLastChance(s, 'supply'); continue; }
      if (s.phase === 'mark') { applyMark(s, 0); continue; }
      const offer = s.relicOffer?.slice();
      // act: an honest player's own moves (true = instead of the bot's shopping today)
      if (!act?.(s)) botDay(s, botRules([HEROES_BY_ID[hero].line], 'hard'));
      const honest = toBuild(s);
      const b = tweak?.(s.day, honest, offer ?? [], s) ?? honest;
      const [st, f] = await post('/api/fight', { runId: s.id, playerId: t, name: '', day: s.day, rating: s.rating, build: b });
      res.push({ day: s.day, status: st, err: f?.error, offer });
      if (st !== 200) break;
      if (Array.isArray(f.nextRelics)) s.relicNext = { day: s.day + 1, ids: f.nextRelics, ...(Array.isArray(f.nextRelicsRe) ? { re: f.nextRelicsRe } : {}) };
      s.online = true;
      for (const x of f.revealed ?? []) { const k = s.skills[x.idx]; if (k) { k.mark = x.mark; delete k.markHidden; } }
      s.rating = f.rating;
      recordResult(s, f.won, { opp: f.opponent.name, ai: f.opponent.ai, fightId: f.fightId }, f.result.winner === -1);
    }
    return { s, res };
  };
  // honest: the bot takes relics from the server's offer, chooses branches and buys stars → every day accepted
  const h = await play(t + '-h', 'pyro', 11);
  const relicsOwned = toBuild(h.s).relics ?? [];
  const stars = h.s.skills.reduce((n, k) => n + (k.star ?? 0), 0);
  check('honest run with relics, branch choice and stars: every day accepted', h.res.every((r) => r.status === 200), `days ${h.res.length} · relics ${relicsOwned.join(',') || '-'} · ★${stars} · ${h.res.find((r) => r.status !== 200)?.err ?? ''}`);
  check('the server sent the relic offers (picked relics came from them)', relicsOwned.length > 0 && h.res.filter((r) => RELIC_DAYS.includes(r.day)).every((r) => !r.offer || r.offer.length === 3), relicsOwned.join(','));
  // off-offer: on day 4 take a relic the server did not offer
  const off = await play(t + '-o', 'pyro', 4, (day, b, offer, st) => {
    if (day !== 4) return null;
    // not in the offer and not in its reroll either (sim v21: a reroll's relics are legal too)
    const re = (st.relicNext?.re ?? []).flat();
    const pick = RELICS.map((r) => r.id).find((id) => !offer.includes(id) && !re.includes(id))!;
    return { ...b, relics: [pick] };
  });
  const offDay4 = off.res.find((r) => r.day === 4);
  check('forge: a relic the server did not offer → 400', offDay4?.status === 400 && (offDay4.offer ?? []).length === 3, `status ${offDay4?.status} ${offDay4?.err ?? ''} · offered ${offDay4?.offer?.join(',')}`);
  // a relic added on a non-relic day (day 5)
  // skip the relic on day 4, then add one of day 4's offer on day 5 (still within the count cap)
  let offer4: string[] = [];
  // (sim v22: relic days 2, 4, 6 — skip on the first one, add on the day after)
  const R0 = RELIC_DAYS[0];
  const late = await play(t + '-l', 'pyro', R0 + 1, (day, b, offer) => {
    if (day === R0) { offer4 = offer; return { ...b, relics: [] }; }
    if (day === R0 + 1) return { ...b, relics: [offer4[0]] };
    return null;
  });
  const d5 = late.res.find((r) => r.day === R0 + 1);
  check(`forge: a relic added on a non-relic day (skipped on day ${R0}, added day ${R0 + 1}) → 400`, late.res.find((r) => r.day === R0)?.status === 200 && d5?.status === 400, `status ${d5?.status} ${d5?.err ?? ''}`);
  // a relic dropped / swapped later
  const swap = await play(t + '-s', 'pyro', 5, (day, b) => (day === 5 && b.relics?.length ? { ...b, relics: [] } : null));
  const d5s = swap.res.find((r) => r.day === 5);
  check('forge: a relic dropped later → 400', !toBuild(swap.s).relics?.length || d5s?.status === 400, `status ${d5s?.status}`);
  // relic forgery on day 1 and unknown ids
  const k1 = { hero: 'knight', skills: [{ id: 'bulwark', v: '' }, { id: 'shield', v: '' }] };
  const [r1] = await post('/api/fight', { runId: t + '-d1', playerId: t, day: 1, rating: 1000, build: { ...k1, relics: ['bastion'] } });
  check('forge: a relic on day 1 → 400', r1 === 400, `status ${r1}`);
  const [r2] = await post('/api/fight', { runId: t + '-d1b', playerId: t, day: 1, rating: 1000, build: { ...k1, relics: ['godmode'] } });
  check('forge: an unknown relic id → 400', r2 === 400, `status ${r2}`);
  // stars: only on Lv3, at most ★★★, from day 7, and they cost gold
  const [x1] = await post('/api/fight', { runId: t + '-st1', playerId: t, day: 1, rating: 1000, build: { hero: 'knight', skills: [{ id: 'bulwark', v: '', star: 1 }, { id: 'shield', v: '' }] } });
  check('forge: a star on a Lv1 skill → 400', x1 === 400, `status ${x1}`);
  const starForge = await play(t + '-st2', 'knight', 5, (day, b) => (day === 5 ? { ...b, skills: b.skills.map((k) => (k.v.length === 2 ? { ...k, star: 3 } : k)) } : null));
  const s5 = starForge.res.find((r) => r.day === 5);
  check('forge: stars before day 7 → 400', s5?.status === 400 || !toBuild(starForge.s).skills.some((k) => k.v.length === 2), `status ${s5?.status} ${s5?.err ?? ''}`);
  const star4 = await play(t + '-st3', 'knight', 9, (day, b) => (day === 9 ? { ...b, skills: b.skills.map((k) => (k.v.length === 2 ? { ...k, star: 4 } : k)) } : null));
  const s9 = star4.res.find((r) => r.day === 9);
  check('forge: ★★★★ → 400', s9?.status === 400, `status ${s9?.status} ${s9?.err ?? ''}`);
  const rich = await play(t + '-st4', 'knight', 8, (day, b) => (day === 8 ? { ...b, skills: b.skills.map((k) => (k.v.length === 2 ? { ...k, star: 3 } : k)) } : null));
  const s8 = rich.res.find((r) => r.day === 8);
  check('forge: ★★★ on every Lv3 skill on day 8 (unpaid) → 400', s8?.status === 400, `status ${s8?.status} ${s8?.err ?? ''}`);
  // branch choice: switching a Lv3 skill to its other branch is a sell + rebuy (must be paid for)
  const sw = await play(t + '-br', 'knight', 6, (day, b) => (day === 6 ? { ...b, skills: b.skills.map((k) => (k.v.length === 2 ? { ...k, v: (k.v[0] === 'a' ? 'b' : 'a') + k.v[1] } : k)) } : null));
  const s6 = sw.res.find((r) => r.day === 6);
  const lv3at6 = toBuild(sw.s).skills.filter((k) => k.v.length === 2).length;
  check('forge: every Lv3 switched to the other branch for free → 400', s6?.status === 400 || lv3at6 === 0, `status ${s6?.status} ${s6?.err ?? ''} · Lv3 skills switched ${lv3at6}`);

  // ---- round 7 (sim v18) ----
  // 1 free marks: once every skill is Lv3 the forged build marks everything without paying wishes → 400;
  //   an honest moon-wish mark (paid, at most 2 a run) is accepted
  const lv3Only = (s: ReturnType<typeof newRun>) => { for (let i = s.skills.length - 1; i >= 0; i--) if (lvOf(s.skills[i].v) < 3) sell(s, i); };
  // 2 marks (within the 2-a-run cap) on Lv3 skills but no wish gold paid: the ledger must refuse them
  const fm = await play(t + '-fm', 'knight', 9, (day, b) => {
    if (day !== 9) return null;
    let n = 0;
    return { ...b, skills: b.skills.map((k) => (k.v.length === 2 && n < 2 ? (n++, { ...k, mark: 'quick' as const }) : k)) };
  });
  const fm9 = fm.res.find((r) => r.day === 9);
  check('forge: 2 unpaid marks on Lv3 skills (ledger) → 400', fm9?.status === 400, `status ${fm9?.status} ${fm9?.err ?? ''}`);
  const fm3 = await play(t + '-fm3', 'knight', 9, (day, b) => (day === 9 ? { ...b, skills: b.skills.map((k) => ({ ...k, mark: 'echo' as const })) } : null));
  const fm39 = fm3.res.find((r) => r.day === 9);
  check('forge: marks on every skill → 400', fm39?.status === 400, `status ${fm39?.status} ${fm39?.err ?? ''}`);
  let wished = '';
  // from day 9 the player stops shopping, keeps only Lv3 skills and spends its gold on mark wishes
  const hw = await play(t + '-hw', 'knight', 12, undefined, (s) => {
    if (s.day < 9) return false;
    lv3Only(s);
    while (wishKind(s) === 'mark' && s.gold >= wishPrice(s)) { const w = wish(s); if ('mark' in w && w.mark) wished += w.mark + ' '; }
    return true;
  });
  check('honest: paid moon-wish marks are accepted (at most 2 a run)', hw.res.every((r) => r.status === 200) && (hw.s.wishMarks ?? 0) >= 1 && (hw.s.wishMarks ?? 0) <= 2, `marks ${wished || 'none (no gold)'} · ${hw.res.find((r) => r.status !== 200)?.err ?? 'all days 200'}`);
  // 2 relic-offer oracle: a future day or someone else's run gives the same answer for every relic
  const victim = h.s.id;
  const answers = new Set<string>();
  for (const r of RELICS.slice(0, 8)) {
    const [st, f] = await post('/api/fight', { runId: victim, playerId: t + '-other', day: 12, rating: 1000, build: { ...toBuild(h.s), relics: [r.id] } });
    answers.add(`${st} ${f?.error}`);
  }
  check('oracle: another player probing relics on a run id gets one answer (403) for every relic', answers.size === 1 && [...answers][0].startsWith('403'), [...answers].join(' | '));
  const own = await play(t + '-or', 'witch', 5);
  const fut = new Set<string>();
  for (const r of RELICS.slice(0, 10)) {
    const [st, f] = await post('/api/fight', { runId: own.s.id, playerId: t, day: 7, rating: 1000, build: { ...toBuild(own.s), relics: [...(toBuild(own.s).relics ?? []), r.id] } });
    fut.add(`${st} ${f?.error}`);
  }
  check('oracle: probing a future day gives one answer (409) for every relic', fut.size === 1 && [...fut][0].startsWith('409'), [...fut].join(' | '));
  // 3 finish with unpaid stars (gold cap fine, running spend not)
  const fb = toBuild(h.s);
  const [fs, fj] = await post('/api/run/finish', { runId: h.s.id, playerId: t, name: '', hero: fb.hero, wins: h.s.wins, losses: h.s.losses, day: h.s.day, build: { ...fb, skills: fb.skills.map((k) => (k.v.length === 2 ? { ...k, star: 3 } : k)) } });
  check('finish: a final build with unpaid ★★★ → 400', fs === 400, `status ${fs} ${fj?.error ?? ''}`);
  // 2b /finish is no relic oracle: a claim that does not match the fights on record gets one answer for every relic,
  //    and with a matching claim a bad relic and an unpaid build get the same error
  const fAns = new Set<string>();
  for (const r of RELICS.slice(0, 8)) {
    const [st, f] = await post('/api/run/finish', { runId: h.s.id, playerId: t, name: '', hero: fb.hero, wins: h.s.wins, losses: h.s.losses + 3, day: h.s.day + 3, build: { ...fb, relics: [...(fb.relics ?? []), r.id] } });
    fAns.add(`${st} ${f?.error}`);
  }
  check('finish oracle: a claim off the record gets one answer (409) for every relic', fAns.size === 1 && [...fAns][0].startsWith('409'), [...fAns].join(' | '));
  const [, br] = await post('/api/run/finish', { runId: h.s.id, playerId: t, name: '', hero: fb.hero, wins: h.s.wins, losses: h.s.losses, day: h.s.day, build: { ...fb, relics: [...(fb.relics ?? []).slice(0, 2), RELICS.find((r) => !(fb.relics ?? []).includes(r.id))!.id] } });
  check('finish oracle: a bad relic and an unpaid build get the same error', br?.error === fj?.error && fj?.error === 'implausible build', `${br?.error} / ${fj?.error}`);
  // round 8: mark kinds are the server's rolls; a wish mark needs the older skills at Lv3; a Lv3 branch swap loses the mark
  const MK = ['burn', 'echo', 'quick', 'steadfast'] as const;
  let honestKind = '';
  const wrongKind = await play(t + '-wk', 'knight', 12, (day, b) => {
    // replace the honest wish mark's kind with another kind
    const k = b.skills.find((x) => x.mark);
    if (!k || honestKind) return null;
    honestKind = k.mark!;
    return { ...b, skills: b.skills.map((x) => (x === k ? { ...x, mark: MK.find((m) => m !== k.mark)! } : x)) };
  }, (s) => {
    if (s.day < 9) return false;
    lv3Only(s);
    if (wishKind(s) === 'mark' && s.gold >= wishPrice(s)) wish(s);
    return true;
  });
  const wkRow = wrongKind.res.find((r) => r.status !== 200);
  check('forge: a wish mark of another kind than the server rolled → 400', !!honestKind && wkRow?.status === 400, `honest ${honestKind || 'none'} · ${wkRow?.status} ${wkRow?.err ?? ''}`);
  const lowOld = await play(t + '-lo', 'knight', 10, (day, b) => {
    if (day !== 10) return null;
    const lv3 = b.skills.find((x) => x.v.length === 2);
    const low = b.skills.find((x) => x.v.length < 2);
    if (!lv3 || !low) return null;
    return { ...b, skills: b.skills.map((x) => (x === lv3 ? { ...x, mark: 'quick' as const } : x)) };
  });
  const lo10 = lowOld.res.find((r) => r.day === 10);
  check('forge: a wish mark while an older skill is below Lv3 → 400', !lo10 || lo10.status === 400, `${lo10?.status} ${lo10?.err ?? ''}`);
  const swapMark = await play(t + '-sm', 'knight', 12, (day, b) => {
    const k = b.skills.find((x) => x.mark && x.v.length === 2);
    if (!k || day < 10) return null;
    return { ...b, skills: b.skills.map((x) => (x === k ? { ...x, v: (x.v[0] === 'a' ? 'b' : 'a') + x.v[1] } : x)) };
  }, (s) => {
    if (s.day < 9) return false;
    lv3Only(s);
    if (wishKind(s) === 'mark' && s.gold >= wishPrice(s)) wish(s);
    return true;
  });
  const smRow = swapMark.res.find((r) => r.status !== 200);
  check('forge: a mark kept through a Lv3 branch swap → 400', smRow?.status === 400, `${smRow?.day} ${smRow?.status} ${smRow?.err ?? ''}`);
  // round 9: no mark kinds ahead of time; a hidden mark the server can't place is rejected; honest hidden marks get revealed
  {
    const [, f1] = await post('/api/fight', { runId: t + '-nk', playerId: t, day: 1, rating: 1000, build: { hero: 'knight', skills: [{ id: 'bulwark', v: '' }, { id: 'shield', v: '' }] } });
    check('fight responses carry no mark kinds ahead of time', f1 && !('markKinds' in f1), Object.keys(f1 ?? {}).join(','));
    const [fh] = await post('/api/fight', { runId: t + '-nk', playerId: t, day: 2, rating: 1000, build: { hero: 'knight', skills: [{ id: 'bulwark', v: '', markHidden: 'oops' }, { id: 'shield', v: '' }] } });
    check('forge: a hidden mark of an unknown kind → 400', fh === 400, `status ${fh}`);
    let revealedKinds = '';
    const hid = await play(t + '-hd', 'knight', 11, undefined, (s) => {
      if (s.day < 9) return false;
      lv3Only(s);
      if (wishKind(s) === 'mark' && s.gold >= wishPrice(s)) wish(s);
      return true;
    });
    revealedKinds = hid.s.skills.filter((k) => k.mark).map((k) => k.mark).join(',');
    check('honest: a wish mark is carved hidden and the next fight reveals the server kind', hid.res.every((r) => r.status === 200) && !hid.s.skills.some((k) => k.markHidden) && revealedKinds.length > 0, `revealed ${revealedKinds || 'none'}`);
  }
  // round 9 security review: explicit kinds are no oracle; the source label is the server's call
  {
    const errs = new Set<string>();
    let hiddenOk = false;
    let lieOk = false;
    // the run meets random server opponents, so it may die before day 9 or never roll a mark wish: try a few seeds
    for (let attempt = 0; attempt < 5 && errs.size === 0; attempt++) {
    const id = t + '-or9-' + attempt;
    const s = newRun('knight', 4242 + attempt, id);
    while (s.phase !== 'won' && s.phase !== 'dead' && s.day <= 12) {
      if (s.phase === 'lastchance') { chooseLastChance(s, 'supply'); continue; }
      if (s.phase === 'mark') { applyMark(s, 0); continue; }
      if (s.day >= 9) lv3Only(s); else botDay(s, botRules(['shield'], 'hard'));
      if (s.day >= 9 && !hiddenOk && wishKind(s) === 'mark' && s.gold >= wishPrice(s)) {
        s.online = true;
        wish(s); // carved hidden
        const hb = toBuild(s);
        const idx = hb.skills.findIndex((k) => k.markHidden);
        // the same gained mark with each explicit kind: one answer for all four (one of them is the real roll)
        for (const m of ['burn', 'echo', 'quick', 'steadfast'] as const) {
          const [st, f] = await post('/api/fight', { runId: id, playerId: t, name: '', day: s.day, rating: 1000, build: { ...hb, skills: hb.skills.map((k, i) => (i === idx ? { id: k.id, v: k.v, ...(k.bonus ? { bonus: k.bonus } : {}), mark: m } : k)) } });
          errs.add(`${st} ${f?.error}`);
        }
        // a lying source label ('last' on a run that never had a last chance) changes nothing: accepted as a wish mark
        const [st2, f2] = await post('/api/fight', { runId: id, playerId: t, name: '', day: s.day, rating: 1000, build: { ...hb, skills: hb.skills.map((k, i) => (i === idx ? { ...k, markHidden: 'last' as const } : k)) } });
        lieOk = st2 === 200 && (f2.revealed ?? []).length === 1;
        hiddenOk = lieOk;
        if (st2 !== 200) break;
        for (const x of f2.revealed ?? []) { const k = s.skills[x.idx]; if (k) { k.mark = x.mark; delete k.markHidden; } }
        recordResult(s, f2.won, { opp: f2.opponent.name, ai: true }, f2.result.winner === -1);
        continue;
      }
      const [st, f] = await post('/api/fight', { runId: id, playerId: t, name: '', day: s.day, rating: s.rating, build: toBuild(s) });
      if (st !== 200) break;
      if (Array.isArray(f.nextRelics)) s.relicNext = { day: s.day + 1, ids: f.nextRelics, ...(Array.isArray(f.nextRelicsRe) ? { re: f.nextRelicsRe } : {}) };
      recordResult(s, f.won, { opp: f.opponent.name, ai: true }, f.result.winner === -1);
    }
    }
    check('oracle: a gained mark with an explicit kind gets one error for every kind', errs.size === 1 && [...errs][0].startsWith('400'), [...errs].join(' | '));
    check('a gained mark sent hidden is accepted, and a lying source label has no effect', hiddenOk && lieOk, `hidden ${hiddenOk}`);
  }
  // 4 the client's wish rules match the server's: no mark wish before every skill is Lv3
  const early = newRun('knight', 77, t + '-ew');
  early.day = 3; early.gold = 50;
  early.skills = [{ id: 'bulwark', v: 'a' }, { id: 'shield', v: 'b' }];
  check('client: a wish on an all-Lv2 build before day 4 gives no mark (the server would refuse it)', wishKind(early) === null, String(wishKind(early)));
}

// ---- the public site: waitlist, feedback, events, admin (site.ts) ----
{
  const tag = Date.now().toString(36);
  // a body over the limit (64 KB; 8 KB for an error report) is answered 413 with a small JSON error, on every route
  // that reads a body, and the connection is not dropped under the sender
  const raw = async (path: string, body: BodyInit, init: RequestInit = {}) => {
    try {
      const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body, ...init });
      return [r.status, await r.text()] as const;
    } catch (e) {
      return [0, String((e as Error).cause ?? e)] as const;
    }
  };
  const is413 = ([st, text]: readonly [number, string]) => st === 413 && text === '{"error":"too large"}';
  const bigJson = (n: number) => JSON.stringify({ text: 'x'.repeat(n) });
  const big = await raw('/api/feedback', bigJson(70_000));
  check('site: a 70 KB body → 413 {"error":"too large"}', is413(big), big.join(' '));
  const routes413 = ['/api/fight', '/api/run/finish', '/api/waitlist', '/api/events', '/api/profile/name', '/api/profile/look', '/api/farm', '/api/farm/hatch', '/api/vault', '/api/ranked/offer', '/api/tower/climb', '/api/tower/craft', '/api/market'];
  const all413 = await Promise.all(routes413.map((p) => raw(p, bigJson(70_000))));
  const not413 = routes413.filter((_, i) => !is413(all413[i]));
  check(`too large: every route that reads a body answers 413 (${routes413.length} routes)`, !not413.length, not413.join(' '));
  const err9 = await raw('/api/errors', bigJson(9_000));
  const err7 = await raw('/api/errors', JSON.stringify({ msg: 'sec big body ' + tag, stack: 'x'.repeat(7_000) }));
  check('too large: an error report over 8 KB → 413, one just under is taken', is413(err9) && err7[0] === 200, `${err9[0]} ${err7[0]}`);
  const padded = (n: number) => JSON.stringify({ v: 'sec-' + tag, events: [], pad: 'x'.repeat(n) });
  const pad = (bytes: number) => padded(bytes - padded(0).length);
  const at = await raw('/api/events', pad(64 * 1024));
  const past = await raw('/api/events', pad(64 * 1024 + 1));
  check('too large: a body of exactly 64 KB is read, one byte more → 413 (the limit did not move)', pad(64 * 1024).length === 64 * 1024 && at[0] === 200 && is413(past), `${at[0]} ${past[0]}`);
  // no content-length (a streamed body): the size is only known while it arrives
  const stream = (n: number) => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < n; i += 16_384) c.enqueue(new Uint8Array(Math.min(16_384, n - i)).fill(120)); c.close(); } });
  const chunked = await raw('/api/feedback', stream(200_000), { duplex: 'half' } as RequestInit);
  check('too large: a 200 KB body sent in chunks (no content-length) → 413', is413(chunked), chunked.join(' '));
  // far over the limit: the server answers at once and stops reading; the sender gets the 413 or (if it was still
  // sending when the connection was cut) a network error, and the server takes no harm
  const huge = await raw('/api/feedback', 'x'.repeat(8_000_000));
  const hugeStream = await raw('/api/feedback', stream(8_000_000), { duplex: 'half' } as RequestInit);
  check('too large: an 8 MB body → 413 (or the connection is cut), never read to the end', (is413(huge) || huge[0] === 0) && (is413(hugeStream) || hugeStream[0] === 0), `${huge[0]} ${hugeStream[0]}`);
  const alive = await fetch(BASE + '/api/version').then((r) => r.status).catch(() => 0);
  const [okAfter] = await post('/api/events', { v: 'sec-' + tag, events: [] });
  check('too large: the server answers normally afterwards', alive === 200 && okAfter === 200, `${alive} ${okAfter}`);
  // an admin route is refused for its missing token before any of its body is read
  const adminBig = await raw('/api/admin/announce', bigJson(70_000));
  check('too large: an admin route without a token is refused (401; 429 after many tries; 503 with no ADMIN_TOKEN set), body not read', [401, 429, 503].includes(adminBig[0]), String(adminBig[0]));
  // contact fields must look like what they claim to be (no markup or formulas reach the CSV)
  const [s1] = await post('/api/waitlist', { telegram: '=HYPERLINK("x")', consent: true });
  const [s2] = await post('/api/waitlist', { x: '<script>', consent: true });
  check('site: waitlist refuses markup and formulas in handles', s1 === 400 && s2 === 400, `${s1} ${s2}`);
  // events: a batch is capped and unknown names are dropped
  const [s3, e3] = await post('/api/events', { v: 'sec-' + tag, events: Array.from({ length: 100 }, () => ({ e: 'landing_view' })) });
  check('site: an events batch counts at most 30', s3 === 200 && e3.ok === 30, JSON.stringify(e3));
  const [, e4] = await post('/api/events', { v: 'sec-' + tag, events: [{ e: 'fight' }, { e: 'run_end' }, { e: 'waitlist' }] });
  check('site: the browser cannot fake server-side events (fight, run_end, waitlist)', e4.ok === 0, JSON.stringify(e4));
  // admin: no token, wrong token, then lockout after repeated wrong tokens
  const adm = (tok?: string) => fetch(BASE + '/api/admin/overview', { headers: tok ? { authorization: 'Bearer ' + tok } : {} }).then((r) => r.status);
  const a0 = await adm();
  check('site: admin API without a token is refused', a0 === 401 || a0 === 503, String(a0));
  if (a0 === 401) {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push(await adm('guess-' + tag + i));
    // earlier wrong tokens from this IP (e.g. e2e-site) count too: some 401s, then only 429s, never more than 10 401s
    const first429 = codes.indexOf(429);
    check('site: admin locks out after 10 wrong tokens', first429 >= 0 && first429 <= 10 && codes.slice(first429).every((c) => c === 429), codes.join(','));
    if (process.env.ADMIN_TOKEN) check('site: the right token still gets in during a lockout', (await adm(process.env.ADMIN_TOKEN)) === 200);
  }
  // frame-time summaries (web/app/perf.ts): numbers are clamped, text is stripped, and only known devices / tiers /
  // scenes reach the admin table
  const [, e5] = await post('/api/events', {
    v: 'sec-perf-' + tag,
    events: [
      { e: 'perf_summary', screen: 'combat', tier: 'low', device: 'tablet', p50: 1e12, p95: -5, secs: 1e12, longtasks: 1e12, mem: 'lots', note: 'x'.repeat(500) },
      { e: 'perf_summary', screen: '<img src=x onerror=alert(1)>', tier: 'low', device: 'tablet', p50: 16, p95: 20, secs: 60 },
      { e: 'perf_summary', screen: 'combat', tier: 'ultra', device: 'tablet', p50: 16, p95: 20, secs: 60 },
    ],
  });
  check('site: frame-time summaries are accepted', e5.ok === 3, JSON.stringify(e5));
  if (process.env.ADMIN_TOKEN) {
    const o = (await fetch(BASE + '/api/admin/overview', { headers: { authorization: 'Bearer ' + process.env.ADMIN_TOKEN } }).then((r) => r.json())) as {
      performance?: { device: string; tier: string; scene: string; count: number; minutes: number; p50: number; p95: number; longPerMin: number | null; mem: number | null }[];
    };
    const rows = (o.performance ?? []).filter((r) => r.device === 'tablet');
    const r = rows[0];
    check(
      'site: the admin frame-time table keeps the clamped row only (unknown scene and tier dropped)',
      rows.length === 1 && r.tier === 'low' && r.scene === 'combat' && r.count >= 1 && r.p50 <= 999 && r.p95 >= 0 && r.minutes <= 1440 && r.mem === null && r.longPerMin !== null && r.longPerMin < 100,
      JSON.stringify(rows),
    );
  }
  // waitlist sign-ups are rate limited per IP
  const codes: number[] = [];
  for (let i = 0; i < 42; i++) codes.push((await post('/api/waitlist', { telegram: `@sec_${tag}_${i}`, consent: true }))[0]);
  check('site: waitlist allows a few sign-ups per IP per hour, then 429', codes.includes(429) && codes.filter((c) => c === 200).length <= 40, codes.join(','));
}

// ---- Moon Points, titles and badges (routes/meta.ts, game/rank.ts): cosmetic, but only what was earned ----
{
  const get = async (u: string) => { const r = await fetch(BASE + u); return [r.status, await r.json()] as const; };
  const tag = 'sec-rank-' + Date.now().toString(36);
  const [l0] = await post('/api/profile/look', { playerId: tag, title: 'top10' });
  check('look: an unknown player is refused (no records from random ids)', l0 === 404, String(l0));
  const [l1] = await post('/api/profile/look', { playerId: '__proto__', title: '' });
  check('look: a "__proto__" id is just unknown', l1 === 404 || l1 === 400, String(l1));
  // p4 finished a run above: it is known, but has earned no top-10 title
  const [l2, j2] = await post('/api/profile/look', { playerId: 'p4', title: 'top10' });
  check('look: a title not earned is refused', l2 === 400, `${l2} ${JSON.stringify(j2)}`);
  const [l3] = await post('/api/profile/look', { playerId: 'p4', badges: ['tier', 'tower', 'tenwin', 'streak'] });
  check('look: more than 3 badges are refused', l3 === 400, String(l3));
  const [l4] = await post('/api/profile/look', { playerId: 'p4', badges: ['godmode'] });
  check('look: an unknown badge is refused', l4 === 400, String(l4));
  const [l5, j5] = await post('/api/profile/look', { playerId: 'p4', title: '' });
  check('look: "no title" is always allowed for a known player', l5 === 200 && j5.rank?.card?.title === null, `${l5} ${JSON.stringify(j5).slice(0, 120)}`);
  const [b1, jb] = await get('/api/leaderboard?period=moon&playerId=p4');
  check('moon board: no player ids in rows', b1 === 200 && !JSON.stringify(jb.rows).includes('"playerId"'), String(b1));
  const [b2, jt] = await get('/api/leaderboard?period=tower');
  check('tower tab: no player ids in rows', b2 === 200 && !JSON.stringify(jt.rows).includes('"id"'), String(b2));
  const [b3] = await get('/api/leaderboard?period=nope');
  check('leaderboard: an unknown period is refused', b3 === 400, String(b3));
  const [r1, jr] = await get('/api/rank');
  check('rank: works without a player (the table and the boost)', r1 === 200 && Array.isArray(jr.table) && typeof jr.mult === 'number', String(r1));
}
// a run from before a game update (src/shared/runVersion.ts): POST /api/run/finish { outdated: true } closes it from
// the server's own record; the Ranked ticket only comes back when the SERVER sees the run's version is an old one
{
  const P = 'sec-old-' + Date.now();
  const farm = async (pid: string) => (await (await fetch(`${BASE}/api/farm?playerId=${pid}`)).json()) as { free: number; tickets: number };
  const ranked = async (pid: string, runId: string) => {
    const [, o] = await post('/api/ranked/offer', { playerId: pid });
    return post('/api/fight', { runId, playerId: pid, day: 1, rating: 1000, build: aiBuild(o.heroes[0], 1, [], 7), seed: o.seed, mode: 'ranked' });
  };
  const close = (pid: string, runId: string) => post('/api/run/finish', { runId, playerId: pid, name: '', outdated: true });
  const [n1, nj] = await close(P, P + '-never');
  check('outdated close: a run the server never saw → a plain "nothing on record", nothing paid', n1 === 200 && nj.none === true && !nj.reward, String(n1) + ' ' + JSON.stringify(nj));
  // a current-version Ranked run: closing it "as outdated" is a give-up, never a refund
  const [f1, j1] = await ranked(P, P + '-r1');
  const before = await farm(P);
  const [o1] = await close(P + 'x', P + '-r1');
  check('outdated close: another player → 403', o1 === 403, String(o1));
  const [c1, r1] = await close(P, P + '-r1');
  const after = await farm(P);
  const want = Math.round((j1?.won ? 10 : 5) * 1.2); // 1 win or none, at the Ranked rate
  check('outdated close of a current run: settled like a give-up, no ticket back', f1 === 200 && c1 === 200 && r1.reward?.outdated === true && !r1.reward?.refund && r1.reward?.stardust === want && after.free + after.tickets === before.free + before.tickets, `${f1} ${c1} stardust ${r1.reward?.stardust}/${want} runs ${before.free + before.tickets}→${after.free + after.tickets}`);
  const [c2, r2] = await close(P, P + '-r1');
  check('outdated close: asked twice → the same answer, nothing paid again', c2 === 200 && r2.already === true && r2.reward?.stardust === r1.reward?.stardust && r2.reward?.mode === 'ranked' && (await farm(P)).tickets === after.tickets, `${c2} ${JSON.stringify(r2).slice(0, 100)}`);
  check('outdated close: the closed run takes no more fights → 409', (await post('/api/fight', { runId: P + '-r1', playerId: P, day: 2, rating: 1000, build }))[0] === 409);
  // with the test tools (TEST_TOOLS=on and ADMIN_TOKEN): a run whose server record is from an older run version
  const tool = (runId: string, rv: number, hero?: string) => fetch(BASE + '/api/admin/test-run-version', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (process.env.ADMIN_TOKEN ?? '') }, body: JSON.stringify({ runId, rv, ...(hero ? { hero } : {}) }) }).then((r) => r.status);
  const Q = P + 'q';
  const [f2] = await ranked(Q, Q + '-r1');
  const t = await tool(Q + '-r1', 1);
  if (t !== 200) console.log(`· outdated close with a really old run: skipped (the test tool answered ${t}: needs TEST_TOOLS=on and ADMIN_TOKEN)`);
  else {
    const b = await farm(Q);
    const [g1, gj] = await post('/api/fight', { runId: Q + '-r1', playerId: Q, day: 2, rating: 1000, build });
    check('old-version run: no more fights → 409 run_outdated', f2 === 200 && g1 === 409 && gj.code === 'run_outdated', `${g1} ${gj.code}`);
    const [c3, r3] = await close(Q, Q + '-r1');
    const a = await farm(Q);
    check('old-version Ranked run: closed, paid for its wins, the ticket comes back once', c3 === 200 && r3.reward?.refund === true && a.free + a.tickets === b.free + b.tickets + 1, `${c3} refund ${r3.reward?.refund} runs ${b.free + b.tickets}→${a.free + a.tickets}`);
    const [c4, r4] = await close(Q, Q + '-r1');
    check('old-version Ranked run: a second close pays and refunds nothing more', c4 === 200 && r4.already === true && (await farm(Q)).tickets === a.tickets, String(c4));
    // a client of an older run version (a tab left open across an update) cannot start or continue a run
    const [ov, oj] = await post('/api/fight', { runId: Q + '-oldtab', playerId: Q, day: 1, rating: 1000, build, rv: 1 });
    check('a client of an older run version cannot start a run → 409 run_outdated', ov === 409 && oj.code === 'run_outdated', `${ov} ${oj.code}`);
    // an update that removed the run's hero: the run is still closed and paid, the ticket still comes back
    const G = P + 'g';
    const [fg] = await ranked(G, G + '-r1');
    const bg = await farm(G);
    await tool(G + '-r1', 1, 'gonehero');
    const [cg, rg] = await close(G, G + '-r1');
    const ag = await farm(G);
    check('old-version run of a hero no longer in the game: closed, paid, ticket back', fg === 200 && cg === 200 && rg.reward?.stardust > 0 && rg.reward?.refund === true && ag.free + ag.tickets === bg.free + bg.tickets + 1, `${fg} ${cg} ${JSON.stringify(rg).slice(0, 120)}`);
    const [pg, pj] = [0, await (await fetch(`${BASE}/api/profile?playerId=${G}`)).json()];
    check('old-version run of a removed hero: the profile still answers', pg === 0 && pj.recent?.[0]?.hero === 'gonehero', JSON.stringify(pj.recent?.[0] ?? null).slice(0, 100));
    // a casual run of an old version: closed, and no ticket appears
    const [f3] = await post('/api/fight', { runId: Q + '-c1', playerId: Q, day: 1, rating: 1000, build });
    await tool(Q + '-c1', 1);
    const [c5, r5] = await close(Q, Q + '-c1');
    check('old-version Casual run: closed with no ticket', f3 === 200 && c5 === 200 && !r5.reward?.refund && (await farm(Q)).tickets === a.tickets, `${f3} ${c5}`);
  }
}

// ---- "While you were away" (routes/defense.ts): what saved builds did, per owner; display only ----
{
  const get = async (u: string) => { const r = await fetch(BASE + u); return [r.status, await r.json()] as const; };
  const P = 'sec-def-' + Date.now();
  const [g0, v0] = await get('/api/defense?playerId=' + P);
  check('defense: an unknown player gets zeros', g0 === 200 && v0.wins === 0 && v0.losses === 0 && v0.total?.wins === 0 && Array.isArray(v0.latest) && v0.latest.length === 0, JSON.stringify(v0));
  check('defense: a bad or missing player id → 400', (await get('/api/defense'))[0] === 400 && (await get('/api/defense?playerId=' + encodeURIComponent('a b<script>')))[0] === 400 && (await get('/api/defense?playerId=' + 'x'.repeat(200)))[0] === 400);
  check('defense seen: bad input → 400', (await post('/api/defense/seen', { playerId: P }))[0] === 400 && (await post('/api/defense/seen', { playerId: P, wins: -1, losses: 0 }))[0] === 400 && (await post('/api/defense/seen', { playerId: P, wins: '3', losses: 0 }))[0] === 400 && (await post('/api/defense/seen', { wins: 1, losses: 1 }))[0] === 400);
  // claiming to have seen results that do not exist creates no record and no results
  const [s1, j1] = await post('/api/defense/seen', { playerId: P, wins: 1e9, losses: 1e9 });
  const [, v1] = await get('/api/defense?playerId=' + P);
  check('defense seen: totals that do not exist change nothing', s1 === 200 && j1.total?.wins === 0 && v1.wins === 0 && v1.losses === 0 && v1.total.wins === 0 && v1.total.losses === 0, JSON.stringify(v1));
  // a real result: this player saves a build on days 1 to 3 (the same build each day is one the run can own), then
  // one other player starts runs and fights the same days until a fight meets one of them. Day 1 has many saved builds
  // from this suite and the pick among the closest is random, so it may take a few; days 2 and 3 have few. A player
  // never meets their own builds, so the attacker's runs do not crowd the pool.
  let f0 = 0;
  for (let day = 1; day <= 3; day++) {
    const [st] = await post('/api/fight', { runId: P + '-r', playerId: P, name: 'DefOwner', day, rating: 1000, build });
    if (day === 1) f0 = st;
    if (st !== 200) break;
  }
  let met = false;
  for (let i = 0; i < 8 && !met; i++) {
    for (let day = 1; day <= 3 && !met; day++) {
      const [st, f] = await post('/api/fight', { runId: `${P}-a${i}`, playerId: P + '-att', name: 'DefAtt', day, rating: 1000, build });
      if (st !== 200) break;
      met = !f.opponent.ai && f.opponent.name === 'DefOwner' && f.result.winner !== -1;
    }
  }
  const [, v2] = await get('/api/defense?playerId=' + P);
  if (!met) console.log(`· defense: no attacker met the owner's builds in 24 fights (a busy pool): the result checks are skipped (own fight ${f0})`);
  else {
    const e = v2.latest[0];
    check('defense: a fight against the saved build is one result for its owner', v2.wins + v2.losses === 1 && e?.fresh === true && e.day >= 1 && e.day <= 3 && e.hero === 'knight' && e.opp === 'DefAtt', JSON.stringify(v2));
    check('defense: the answer has no player id, run id or build of the other side', !JSON.stringify(v2).includes(P) && Object.keys(e).sort().join() === 'day,fresh,hero,n,opp,oppHero,rematch,t,won', JSON.stringify(e));
    const [, j2] = await post('/api/defense/seen', { playerId: P, ...v2.total });
    const [, j3] = await post('/api/defense/seen', { playerId: P, wins: 0, losses: 0 });
    check('defense seen: marks what was read, once, and never moves back', j2.wins + j2.losses === 0 && j2.latest[0].fresh === false && j3.wins + j3.losses === 0 && j3.total.wins + j3.total.losses === 1, JSON.stringify(j3));
  }
}

// ---- Moon Duel and the defense rematch (routes/duel.ts): one counted duel a day, only with my own saved builds ----
{
  const get = async (u: string) => { const r = await fetch(BASE + u); return [r.status, await r.json()] as const; };
  const farm = async (p: string) => (await get('/api/farm?playerId=' + p))[1];
  const P = 'sec-duel-' + Date.now();
  const O = P + '-o';
  check('duel: a bad or missing player id → 400', (await get('/api/duel'))[0] === 400 && (await get('/api/duel?playerId=' + encodeURIComponent('a b<script>')))[0] === 400 && (await post('/api/duel', { build: 'x' }))[0] === 400 && (await post('/api/duel', { playerId: '__proto__', build: 'x' }))[0] === 400);
  const [g0, v0] = await get('/api/duel?playerId=' + P);
  check('duel: a player with no saved build has nothing to pick', g0 === 200 && v0.done === false && v0.streak === 0 && Array.isArray(v0.builds) && v0.builds.length === 0, JSON.stringify(v0));
  check('duel: no build, a made-up build id, a build sent as an object → refused', (await post('/api/duel', { playerId: P }))[0] === 400 && (await post('/api/duel', { playerId: P, build: 'made-up' }))[0] === 404 && (await post('/api/duel', { playerId: P, build }))[0] === 400);
  // two players save a day-1 build each
  const [fa] = await post('/api/fight', { runId: P + '-r', playerId: P, name: 'DuelA', day: 1, rating: 1000, build });
  const [fb] = await post('/api/fight', { runId: O + '-r', playerId: O, name: 'DuelB', day: 1, rating: 1000, build });
  const [, v1] = await get('/api/duel?playerId=' + P);
  const [, vo] = await get('/api/duel?playerId=' + O);
  const mine = v1.builds?.[0]?.id;
  const theirs = vo.builds?.[0]?.id;
  check('duel: each player sees only their own saved build', fa === 200 && fb === 200 && v1.builds.length === 1 && vo.builds.length === 1 && mine !== theirs && !JSON.stringify(v1).includes(O), JSON.stringify(v1));
  check('duel: the saved build of another player cannot be my side → 404', (await post('/api/duel', { playerId: P, build: theirs }))[0] === 404 && (await get('/api/duel?playerId=' + P))[1].done === false);
  const before = await farm(P);
  const rank0 = (await get('/api/rank?playerId=' + P))[1];
  const [d1, j1] = await post('/api/duel', { playerId: P, build: mine });
  const after1 = await farm(P);
  const paid = j1.won ? 12 : 5;
  check('duel: the first duel of the day counts and pays a little wood, nothing else', d1 === 200 && j1.counted === true && j1.paid.wood === paid && after1.res.wood === before.res.wood + paid && after1.res.ore === before.res.ore && after1.res.crystal === before.res.crystal && after1.stardust === before.stardust && after1.tickets === before.tickets && after1.runsLeft === before.runsLeft && after1.free === before.free, JSON.stringify(j1.paid));
  check('duel: the answer has no player id and no run id', !JSON.stringify(j1).includes(P) && j1.streak === 1 && j1.done === true);
  const [d2, j2] = await post('/api/duel', { playerId: P, build: mine });
  const after2 = await farm(P);
  check('duel: a second duel the same day is practice and pays nothing', d2 === 200 && j2.counted === false && j2.paid.wood === 0 && after2.res.wood === after1.res.wood && j2.streak === 1, JSON.stringify(j2.paid));
  // many at once: still one counted duel
  const Q = P + '-q';
  await post('/api/fight', { runId: Q + '-r', playerId: Q, name: 'DuelQ', day: 1, rating: 1000, build });
  const qb = (await get('/api/duel?playerId=' + Q))[1].builds[0].id;
  const q0 = await farm(Q);
  const burst = await Promise.all(Array.from({ length: 8 }, () => post('/api/duel', { playerId: Q, build: qb })));
  const counted = burst.filter(([st, j]) => st === 200 && j.counted);
  const q1 = await farm(Q);
  check('duel: 8 duels sent at once → exactly one is counted and paid', counted.length === 1 && q1.res.wood - q0.res.wood === counted[0][1].paid.wood, `${counted.length} counted, wood +${q1.res.wood - q0.res.wood}`);
  check('duel: it moves no rank, and the run of the saved build takes no extra fight', JSON.stringify((await get('/api/rank?playerId=' + P))[1]) === JSON.stringify(rank0) && (await post('/api/fight', { runId: P + '-r', playerId: P, name: 'DuelA', day: 1, rating: 1000, build }))[0] === 409);
  check('rematch: an entry that is not there → 409; with a build, or a bad number → 400', (await post('/api/duel', { playerId: P, rematch: 424242 }))[0] === 409 && (await post('/api/duel', { playerId: P, rematch: 1, build: mine }))[0] === 400 && (await post('/api/duel', { playerId: P, rematch: -1 }))[0] === 400);
}

// ---- Moon Gift, the daily reward (routes/daily.ts): one claim a Bangkok day by the server's clock ----
{
  const get = async (u: string) => { const r = await fetch(BASE + u); return [r.status, await r.json()] as const; };
  const farm = async (p: string) => (await get('/api/farm?playerId=' + p))[1];
  const P = 'sec-daily-' + Date.now();
  check('daily: a bad or missing player id → 400', (await get('/api/daily'))[0] === 400 && (await get('/api/daily?playerId=' + encodeURIComponent('a b<script>')))[0] === 400 && (await post('/api/daily', {}))[0] === 400 && (await post('/api/daily', { playerId: '__proto__' }))[0] === 400);
  const [g0, v0] = await get('/api/daily?playerId=' + P);
  check('daily: a look creates nothing', g0 === 200 && v0.claimed === false && v0.n === 0 && (await farm(P)).stored === false);
  // many at once from one player: exactly one claim pays; a day or step in the body changes nothing
  const burst = await Promise.all(Array.from({ length: 8 }, () => post('/api/daily', { playerId: P, day: '2099-01-01', step: 6, now: Date.now() + 5 * 864e5 })));
  const paid = burst.filter(([st]) => st === 200);
  const f1 = await farm(P);
  check('daily: 8 claims sent at once → exactly one pays (step 1), the rest are 409', paid.length === 1 && burst.filter(([st, j]) => st === 409 && j.code === 'claimed').length === 7 && paid[0][1].paidStep === 0 && f1.res.wood === 30 + paid[0][1].got.wood && f1.tickets === 0, `${paid.length} paid, wood ${f1.res.wood}`);
  const [, v1] = await get('/api/daily?playerId=' + P);
  check('daily: after it the track says claimed, 1 claim, next step 2', v1.claimed === true && v1.n === 1 && v1.step === 1);
}
