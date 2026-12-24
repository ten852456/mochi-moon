// Stages fights for promo footage: the real engine (src/sim) is run over many seeds and the fights that read best on
// camera are kept (the player's side wins, its ultimate fires early, the fight is short, a big hit lands). The game
// plays them back on its own replay screen (record-v2.mjs serves them as /api/replay/<id> answers), so every frame is
// the real game; nothing is drawn or generated.
//
//   npx tsx tools/promo/stage.ts [--heroes witch,pyro,assassin] [--day 10] [--tries 400] > staged.json
import { aiBuild, randomAiBuild } from '../../src/sim/bot';
import { SIM_VERSION, TPS, simulate } from '../../src/sim/combat';
import { HEROES_BY_ID } from '../../src/sim/heroes';
import { SKILLS, SKILL_LIST } from '../../src/sim/skills';
import type { Line } from '../../src/sim/types';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? process.argv[i + 1] : d;
};
const heroes = arg('heroes', 'witch,pyro,assassin,chrono,knight').split(',').filter(Boolean);
const day = Number(arg('day', '10'));
const tries = Number(arg('tries', '400'));

const out: unknown[] = [];

// --pair witch:ice/poison — one hero, two builds: the bot's build for line A, and the same build with every line-A
// skill (not the hero's own) swapped for a line-B skill at the same level; connect bonuses dropped from both so only
// the line differs. Kept when both win the same opponent with the same seed (the depth shot).
const pair = arg('pair', '');
if (pair) {
  const [hero, lines] = pair.split(':');
  const [la, lb] = lines.split('/') as [Line, Line];
  const unique = HEROES_BY_ID[hero].unique;
  const ofLine = (l: Line) => SKILL_LIST.filter((d) => d.line === l && !d.hero).map((d) => d.id);
  let best: { score: number; recs: unknown[]; info: string } | null = null;
  for (let k = 1; k <= tries; k++) {
    const base = aiBuild(hero, day, [la], 7000 + k, 'hard');
    const a = { ...base, skills: base.skills.map((x) => ({ id: x.id, v: x.v, ...(x.star ? { star: x.star } : {}) })) };
    const swap = ofLine(lb);
    let n = 0;
    const b2 = { ...a, skills: a.skills.map((x) => (x.id !== unique && SKILLS[x.id]?.line === la && n < swap.length ? { ...x, id: swap[n++] } : x)) };
    if (n < 2) continue;
    const foe = randomAiBuild(Math.max(3, day - 2), 9000 + k, 'normal', hero);
    const seed = 100 + k;
    const r1 = simulate(a, foe, seed, day);
    const r2 = simulate(b2, foe, seed, day);
    if (r1.winner !== 0 || r2.winner !== 0) continue;
    if (!r1.events.some((e) => e.type === 'ult' && e.side === 0)) continue;
    const s1 = r1.ticks / TPS, s2 = r2.ticks / TPS;
    const score = -Math.abs(s1 - 13) - Math.abs(s2 - 13);
    if (!best || score > best.score) {
      const rec = (id: string, build: typeof a, sec: number) => ({ id, day, seed, a: { name: 'คุณ', build }, b: { name: `AI · ${HEROES_BY_ID[foe.hero]?.name ?? foe.hero}`, build: foe, ai: true }, winner: 0, v: SIM_VERSION, seconds: sec });
      best = { score, info: `${hero} ${la} ${s1.toFixed(1)} s / ${lb} ${s2.toFixed(1)} s vs ${foe.hero}, seed ${seed}, swapped ${n}`, recs: [rec('promo-pairA', a, s1), rec('promo-pairB', b2, s2)] };
    }
  }
  console.error(best ? best.info : 'no pair found');
  if (best) out.push(...best.recs);
}
for (const hero of heroes) {
  const line = HEROES_BY_ID[hero].line;
  let best: { score: number; rec: unknown; info: string } | null = null;
  for (let k = 1; k <= tries; k++) {
    const a = aiBuild(hero, day, [line], 7000 + k, 'hard');
    const b = randomAiBuild(Math.max(3, day - 2), 9000 + k, 'normal', hero);
    const seed = 100 + k;
    const r = simulate(a, b, seed, day);
    if (r.winner !== 0) continue;
    const ult = r.events.find((e) => e.type === 'ult' && e.side === 0) as { t: number; lv: number } | undefined;
    if (!ult) continue;
    const foeUlt = r.events.some((e) => e.type === 'ult' && e.side === 1);
    const sec = r.ticks / TPS;
    const ultSec = ult.t / TPS;
    const big = Math.max(0, ...r.events.filter((e) => e.type === 'damage' && e.side === 1).map((e) => (e as { amount: number }).amount));
    const hpLeft = r.events.at(-1)!.s.hp[0] / r.maxHp[0];
    // short, the ultimate in its first half, a big hit, a close finish, and the foe's ultimate too (drama)
    const score = (sec >= 9 && sec <= 22 ? 2 : 0) + (ultSec >= 3 && ultSec <= sec * 0.6 ? 2 : 0) + ult.lv + big / 40 + (hpLeft < 0.5 ? 1 : 0) + (foeUlt ? 1 : 0);
    if (!best || score > best.score) {
      best = {
        score,
        info: `${hero}: seed ${seed}, ${sec.toFixed(1)} s, ult Lv${ult.lv} at ${ultSec.toFixed(1)} s, biggest hit ${big}, hp left ${(hpLeft * 100).toFixed(0)}%, foe ${b.hero}${foeUlt ? ' (ult)' : ''}`,
        rec: { id: `promo-${hero}`, day, seed, a: { name: 'คุณ', build: a }, b: { name: `AI · ${HEROES_BY_ID[b.hero]?.name ?? b.hero}`, build: b, ai: true }, winner: 0, v: SIM_VERSION, ultAt: ultSec, seconds: sec },
      };
    }
  }
  if (best) {
    console.error(best.info);
    out.push(best.rec);
  } else console.error(`${hero}: no staged fight found`);
}
console.log(JSON.stringify(out, null, 1));
