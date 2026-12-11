// The Rust engine in onchain/ must follow the TS game: its generated tables (data.rs, farm_data.rs, tower_data.rs, with
// SIM_VERSION, FARM_VERSION and TOWER_FIGHT_VERSION) must be what the codegens make from today's TS. A TS rules or data
// change that was not re-ported (npm run ts-to-rust) fails here, before the chain and the server disagree.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let bad = 0;
for (const g of ['codegen.mts', 'codegen-farm.mts', 'codegen-tower.mts']) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', `onchain/engine/${g}`], { cwd: root, env: { ...process.env, CODEGEN_CHECK: '1' }, encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) bad++;
  console.log(`${ok ? '✔' : '✗'} ${g}${ok ? ' matches the TS game' : ': ' + (r.stderr || r.stdout).trim().split('\n').slice(-3).join(' | ')}`);
}
if (bad) {
  console.error(`${bad} generated Rust file(s) are stale`);
  process.exit(1);
}
console.log('onchain engine in sync with the TS game');
