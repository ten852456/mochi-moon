// Dev-only: one Tower floor played by the real climb scene (towerScene.ts), to see a boss rig in a real fight.
// `npm run dev:client`, then open /rigs/climb.html?f=10 (5, 10, 15 or 20; ?norig=1 shows the emoji blob instead).
// ?f=all: the whole Tower, F1 up to where the team falls (the intro, every floor, the loot after each).
// Not part of the build.
import Phaser from 'phaser';
import { ZOOM } from '../app/view';
import { TowerScene, towerReady } from '../features/tower/towerScene';
import * as TW from '../../sim/tower';
import { aiBuild } from '../../sim/bot';
import { HEROES } from '../../sim/heroes';
import { Rng, hashSeed } from '../../sim/rng';
import { LINES } from '../../sim/types';
import type { TowerClimbView } from '../app/api';
import { RIG_H } from '../features/tower/bossRig';

const q = new URLSearchParams(location.search);
const whole = q.get('f') === 'all';
const n = whole ? 0 : Number(q.get('f') ?? 10);
const seed = Number(q.get('seed') ?? 1);
// ?norig=1: every monster as the emoji blob (the look before the rigs), for before / after measurements
if (q.get('norig') === '1') for (const k of Object.keys(RIG_H)) delete RIG_H[k];
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'stage',
  width: 640 * ZOOM,
  height: 300 * ZOOM,
  backgroundColor: '#231c48',
  antialias: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.NO_CENTER },
  scene: [TowerScene],
});
(window as unknown as { __game: Phaser.Game }).__game = game;

const heroes = ['knight', 'witch', 'assassin'];
const build = (hero: string, s: number) => {
  const h = HEROES.find((x) => x.id === hero)!;
  return aiBuild(hero, 9, [h.line, new Rng(s).pick(LINES.filter((l) => l !== h.line))], s, 'hard');
};
const team: TW.TowerTeam = {
  heroes: heroes.map((h, i) => ({ build: build(h, hashSeed('rig', seed, i)), seal: { line: (['shield', 'ice', 'hit'] as const)[i], grade: 'C', roll: 7, timing: 'early' }, kit: { tier: 2 } })) as TW.TowerTeam['heroes'],
  supplyRule: 'auto',
  supplies: { ration: 2, spareHeart: 1 },
};
const all = TW.floorsFor(1, seed);
const floors = whole ? all : all.filter((f) => f.n === n);
const c = TW.climb(team, floors, hashSeed('climb', seed), { band: 'full' });
const view = { day: seed, counted: false, seed, climb: c, team, floorsFull: all, rewards: { ore: 0, moonstone: 0, firstClear: [] } } as unknown as TowerClimbView;
towerReady.then((s) => {
  (window as unknown as { __tower: TowerScene }).__tower = s;
  s.play({ climb: view, info: all.map((f) => ({ n: f.n, mods: f.mods, monster: f.monster, kind: f.kind })) });
});
document.getElementById('stats')!.textContent = whole
  ? `the whole Tower · reached F${c.reached} of ${all.length}`
  : `F${n} ${floors[0]?.monster} · ${c.floors[0]?.cleared ? 'cleared' : 'not cleared'} · ${TW.fightSecs(c.floors[0])} s`;
