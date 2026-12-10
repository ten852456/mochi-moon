// Stages fights for promo footage: the real engine (src/sim) is run over many seeds and the fights that read best on
// camera are kept (the player's side wins, its ultimate fires early, the fight is short, a big hit lands). The game
// plays them back on its own replay screen (record-v2.mjs serves them as /api/replay/<id> answers), so every frame is
// the real game; nothing is drawn or generated.
//
//   npx tsx tools/promo/stage.ts [--heroes witch,pyro,assassin] [--day 10] [--tries 400] > staged.json
import { aiBuild, randomAiBuild } from '../../src/sim/bot';
import { SIM_VERSION, TPS, simulate } from '../../src/sim/combat';
import { HEROES_BY_ID } from '../../src/sim/heroes';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? process.argv[i + 1] : d;
};
const heroes = arg('heroes', 'witch,pyro,assassin,chrono,knight').split(',');
const day = Number(arg('day', '10'));
const tries = Number(arg('tries', '400'));

const out: unknown[] = [];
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
