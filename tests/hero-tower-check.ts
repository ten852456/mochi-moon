// The new town's Tower (src/shared/heroTower.ts, routes/roster.ts): the climb, the skill rule with stats, traits, loot, the board.
process.env.PICK_MODE = 'on';
process.env.TOWN_LOOP = 'on';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'mochi-htower-'));
const G = await import('../src/shared/roster');
const H = await import('../src/shared/heroTower');
const F = await import('../src/sim/farm');
const { towerFight } = await import('../src/sim/towerFight');
const { TPS } = await import('../src/sim/combat');
const { foeRun, teamOf } = await import('../src/sim/pick/run');
const { db } = await import('../src/server/store');
const { handleHeroBoard, handleRosterGet, handleRosterOp } = await import('../src/server/routes/roster');
type Climber = import('../src/shared/heroTower').Climber;
type TraitId = import('../src/shared/roster').TraitId;
type Hero = import('../src/shared/roster').Hero;
let bad = 0;
const ok = (c: unknown, what: string) => { if (!c) { bad++; console.log('FAIL', what); } };

const mk = (t: string, st: number, n = 1, tr: TraitId[] = []): Climber => ({ t, n, st, lv: 1, tr, iv: [0, 0, 0], build: teamOf(foeRun(12, n * 7, [t])) });
const team = [mk('knight', 2, 1), mk('witch', 2, 2), mk('pyro', 2, 3)];

// floors: 20, bosses at 5, 10, 15, 20, no monster three floors long
ok(H.TOWER_FLOORS_NOW.length === 20 && [5, 10, 15, 20].every((n) => H.TOWER_FLOORS_NOW[n - 1].kind !== 'normal'), 'the floors');
ok(H.TOWER_FLOORS_NOW.every((f, i, a) => !i || a[i - 1].monster !== f.monster), 'the same monster twice in a row');

// one climb: the same every time, each floor can be run again by itself (that is how it is shown), more stars get higher
const one = H.climb(team, 5);
ok(JSON.stringify(H.climb(team, 5)) === JSON.stringify(one), 'one seed, two climbs');
one.forEach((f, i) => { const r = towerFight(H.floorFight(team, f.n, f.s, one[i - 1])); ok(r.ticks === f.t && JSON.stringify(r.hp) === JSON.stringify(f.hp), `floor ${f.n} shows another fight`); });
const at = (st: number) => [1, 2, 3, 4, 5, 6].reduce((a, s) => a + H.climb(team.map((h) => ({ ...h, st })), s).filter((f) => f.ok).length, 0) / 6;
const high = [1, 3, 5].map(at);
ok(high[0] < high[1] && high[1] < high[2], `more stars, not higher: ${high}`);
ok(one.slice(0, -1).every((f) => f.ok), 'a lost floor in the middle');

// the skill rule: what each stat raises, measured on one skill
type Skill = [string, string];
const fight = (skills: Skill[], stats: { hp: number; atk: number; def: number }, more: Partial<Parameters<typeof towerFight>[0]> = {}, hero = 'luckycat') => {
  const build = { hero, board: skills.map(([id, v]) => ({ id, v, kind: 'skill' as const })), ult: false } as unknown as Parameters<typeof import('../src/sim/pick/board').buildOf>[0];
  return towerFight({ ...H.floorFight([{ ...mk(hero, 1), build }], 1, 1), foeDef: 0, foe: { hpP: 90_000_000, atkP: 50_000 }, ...more, heroes: [{ ...H.floorFight([{ ...mk(hero, 1), build }], 1, 1).heroes[0], stats }] });
};
const S = { hp: 1000, atk: 100, def: 100 };
const first = (r: ReturnType<typeof fight>, type: string, w: number, kind?: string) => r.events.find((e) => e.type === type && e.w === w && (!kind || (e as { kind?: string }).kind === kind)) as unknown as { amount: number; blocked?: number } | undefined;
const all = (e?: { amount: number; blocked?: number }) => (e ? e.amount + (e.blocked ?? 0) : 0);
const hit = (r: ReturnType<typeof fight>) => all(first(r, 'damage', 3, 'hit'));
const near = (a: number, b: number, why: string) => ok(b > 0 && Math.abs(a / b - 1) < 0.04, `${why}: ${a} and ${b}`);
near(hit(fight([['icelance', '']], { ...S, atk: 200 })), 2 * hit(fight([['icelance', '']], S)), 'a hit grows with Attack');
near(hit(fight([['icelance', '']], { ...S, def: 300 })), hit(fight([['icelance', '']], S)), 'a hit does not grow with Defense');
const burn = (r: ReturnType<typeof fight>) => all(first(r, 'damage', 3, 'burn'));
near(burn(fight([['ignite', '']], { ...S, atk: 300 })), 3 * burn(fight([['ignite', '']], S)), 'Burn grows with Attack');
const sh = (r: ReturnType<typeof fight>) => first(r, 'shield', 0)?.amount ?? 0;
near(sh(fight([['shield', '']], { ...S, def: 300 })), 3 * sh(fight([['shield', '']], S)), 'Shield grows with Defense');
near(sh(fight([['shield', '']], { ...S, atk: 300 })), sh(fight([['shield', '']], S)), 'Shield does not grow with Attack');
const heal = (r: ReturnType<typeof fight>) => first(r, 'heal', 0)?.amount ?? 0;
ok(heal(fight([['mend', '']], { ...S, hp: 3000 }, { foe: { hpP: 90_000_000, atkP: 2_100_000 } })) > 2 * heal(fight([['mend', '']], S, { foe: { hpP: 90_000_000, atkP: 700_000 } })), 'Heal grows with HP');
const frozen = (r: ReturnType<typeof fight>) => (r.events.find((e) => e.type === 'status' && e.status === 'freeze' && e.w === 3) as { value?: number } | undefined)?.value;
ok(!!frozen(fight([['frost', '']], S)) && frozen(fight([['frost', '']], { hp: 5000, atk: 500, def: 500 })) === frozen(fight([['frost', '']], S)), 'Freeze grew');
// Bash: the part from the shield already grew with Defense, so Attack must not raise it again
const bash = (atk: number) => hit(fight([['bulwark', '']], { ...S, atk }, {}, 'knight'));
ok(bash(1000) < 9.5 * bash(100), `the shield part of Bash grew with Attack: ${bash(100)} to ${bash(1000)}`);
// Defense: 500 halves a hit, takes less from Burn, nothing from a full Pierce
near(hit(fight([['icelance', '']], S, { foeDef: 500 })) * 2, hit(fight([['icelance', '']], S)), 'Defense on a hit');
const b0 = burn(fight([['ignite', '']], { ...S, atk: 1000 })), b1 = burn(fight([['ignite', '']], { ...S, atk: 1000 }, { foeDef: 500 }));
near(b1 / b0, 500 / 750, 'Defense on Burn');
near(hit(fight([['glacier', '']], S, { foeDef: 500 })), hit(fight([['glacier', '']], S)), 'Defense on a full Pierce');

// Tower traits
const plain = H.floorFight(team, 5, 9);
const with_ = (tr: TraitId[]) => H.floorFight(team.map((h) => ({ ...h, tr })), 5, 9);
ok(with_(['thick']).heroes[0].stats!.hp > plain.heroes[0].stats!.hp * 1.14, 'Thick Fur');
ok(towerFight(with_(['boss'])).ticks < towerFight(plain).ticks, 'Boss Hunter');
const firstCast = (x: typeof plain) => towerFight(x).events.find((e) => e.type === 'cast')!.t;
ok(firstCast(with_(['early'])) < firstCast(plain), 'Early Bird');
const hard = { foe: { ...plain.foe, atkP: 90_000_000 } };
ok(!towerFight({ ...plain, ...hard }).events.some((e) => e.type === 'heart') && towerFight({ ...with_(['wind']), ...hard }).events.filter((e) => e.type === 'heart').length === 3, 'Second Wind: once for each hero');
const hurt = { n: 3, ok: true, s: 1, t: 10, hp: [100, 0, 50], max: [1000, 1000, 1000] };
ok(JSON.stringify(H.rested(team, hurt)) === '[100,0,50]' && JSON.stringify(H.rested(team.map((h) => ({ ...h, tr: ['team' as const] })), hurt)) === '[250,0,200]', 'Team Heart');
ok(JSON.stringify(H.rested(team, { ...hurt, n: 5 })) === '[1000,0,1000]', 'the rest after a boss');

// the server: who may go, what they may see, what they bring home
const p = 'climber';
const op = (o: object) => { const r = handleRosterOp({ playerId: p, op: o }, '1.1.1.1'); return { status: r.status, j: r.json as any }; };
const look = () => (handleRosterGet(new URLSearchParams({ playerId: p })).json as any);
op({ op: 'pick', i: 0 });
const r0 = db.rosters[p];
r0.heroes = team.map((h) => ({ ...h, xp: 0 }) as Hero);
r0.heroes.push({ t: 'sage', n: 9, st: 0, lv: 1, xp: 0, tr: [] });
r0.seq = 9;
const keys = ['knight#1', 'witch#2', 'pyro#3'];
for (const t of [null, [], keys.slice(0, 2), ['knight#1', 'knight#1', 'pyro#3']]) ok(op({ op: 'climb', team: t }).status === 400, `a team of ${JSON.stringify(t)}`);
ok(op({ op: 'climb', team: ['knight#1', 'witch#2', 'sage#9'] }).status === 409, 'a rookie in the Tower');
ok(op({ op: 'climb', team: ['knight#1', 'witch#2', 'nobody#1'] }).status === 409, 'a stranger in the Tower');
ok(op({ op: 'home' }).status === 409, 'home from nowhere');
op({ op: 'train', hero: 'witch#2' });
ok(op({ op: 'climb', team: keys }).j.error === 'hero already in training' && !db.rosters[p].tower?.climb && db.rosters[p].heroes[1].at, 'up the Tower from training');
op({ op: 'rest', hero: 'witch#2' });
const go = op({ op: 'climb', team: keys });
ok(go.status === 200 && go.j.roster.tower.climb.floors.length === 0 && !JSON.stringify(go.j).includes('"seed"'), 'the climb is shown before it happens');
ok(op({ op: 'climb', team: keys }).status === 409, 'two climbs');
ok(op({ op: 'train', hero: 'witch#2' }).status === 409, 'training up in the Tower');
const c = db.rosters[p].tower!.climb!;
const back = (ms: number) => { c.at -= ms; };
const live = look().tower.climb;
ok(live.now?.n === 1 && live.now.s === c.floors[0].s && live.now.gone < 2000 && !live.rest && live.left <= H.fightMs(c.floors[0]), 'the first fight is on');
back(H.fightMs(c.floors[0]) + 1000);
const rest = look().tower.climb;
ok(rest.rest && !rest.now && rest.floors.length === 1 && rest.loot.wood > 0, 'the fight is won, they rest');
ok(Math.abs(H.floorMs(c.floors[0]) - (c.floors[0].t / TPS) * 1000 * H.IDLE) < 1, 'a floor takes as long as before');
back(H.floorMs(c.floors[0]) - H.fightMs(c.floors[0]));
ok(look().tower.climb.floors.length === 1 && look().tower.climb.now.n === 2 && !look().tower.climb.over, 'one floor later');
back(100 * 3_600_000);
ok(look().tower.climb.over && look().tower.climb.floors.length === c.floors.length, 'the climb is over');
const wood = db.farms[p].res.wood;
const eggs = db.farms[p].eggs.length;
const home = op({ op: 'home' });
const won = c.floors.filter((f) => f.ok).length;
ok(home.status === 200 && home.j.climbed.floor === won && home.j.climbed.record, 'home');
ok(db.farms[p].res.wood === Math.min(F.capOf(db.farms[p], 'wood'), wood + (home.j.climbed.loot.wood ?? 0)), 'the wood');
ok(db.farms[p].eggs.length === eggs + (home.j.climbed.loot.eggs?.length ?? 0) - home.j.climbed.missed && won >= 5 && home.j.climbed.loot.eggs.length >= 1, 'the first boss gives an egg');
ok(op({ op: 'home' }).status === 409, 'home twice');
ok(look().tower.top === won && look().tower.best.floor === won && !look().tower.climb, 'the record');
// the second time: no first-time gifts for the same floors
op({ op: 'climb', team: keys });
const c2 = db.rosters[p].tower!.climb!;
c2.at -= H.floorMs(c2.floors[0]) + 10;
const again = op({ op: 'home' });
ok(again.j.climbed.floor === 1 && !again.j.climbed.loot.stardust && !again.j.climbed.record && look().tower.best.floor === won, 'called home after one floor');

// the board: floor, then time, then heroes standing
const best = (floor: number, alive: number, t: number) => ({ floor, alive, t, at: 1, team: [] });
for (const [id, b] of [['b1', best(19, 3, 100)], ['b2', best(20, 1, 900)], ['b3', best(20, 3, 900)], ['b4', best(20, 1, 800)]] as const) db.rosters[id] = { ...G.newRoster(['knight'], 1, 1), tower: { top: 1, runs: 1, best: b } };
const rows = (handleHeroBoard(new URLSearchParams({ playerId: 'b1' })).json as any);
ok(JSON.stringify(rows.rows.slice(0, 4).map((x: any) => [x.best.floor, x.best.alive, x.best.t])) === '[[20,1,800],[20,3,900],[20,1,900],[19,3,100]]' && rows.mine.rank === 4 && rows.rows[3].me, 'the order of the board');
console.log(bad ? `hero tower: ${bad} problems` : 'hero tower: ok');
process.exit(bad ? 1 : 0);
