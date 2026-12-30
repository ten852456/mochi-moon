// The 15-minute showcase of the new town (src/shared/showcase.ts): `npm run build`, then `npm run showcase`.
// http://localhost:18490/showcase is a new game for the next visitor. It has its own saves, never those of the game.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHOW_SCALE } from '../src/shared/showcase';

Object.assign(process.env, {
  PICK_MODE: 'on', TOWN_LOOP: 'on', SHOWCASE: 'on', FARM_TIME_SCALE: String(SHOW_SCALE),
  PORT: process.env.PORT ?? '18490', DATA_DIR: process.env.SHOWCASE_DIR ?? join(tmpdir(), 'mochi-showcase'),
});
await import('../src/server/index');
console.log(`showcase: http://localhost:${process.env.PORT}/showcase`);
