// Account store rules (src/shared/vault.ts, v5.1 build plan task 3). Part of npm test.
import * as V from '../src/shared/vault';
import type { Build } from '../src/sim/types';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const H = 3_600_000;
const T0 = Date.parse('2026-12-01T08:00:00+07:00'); // a Tuesday
const build = (hero: string): Build => ({ hero, skills: [] });
const run = (hero: string, line: V.RunEnd['line'], wins: number, id = hero + wins, mode: V.RunEnd['mode'] = 'casual'): V.RunEnd => ({ runId: id, hero, line, build: build(hero), wins, losses: 3, mode });

// clock
check('the test clock: scale 2 makes a 3.5-day week', V.weekOf(V.CLOCK_EPOCH + 3.5 * 24 * H, 2) === 1 && V.weekOf(V.CLOCK_EPOCH + 3.4 * 24 * H, 2) === 0);
check('a real week starts on a Bangkok Monday', V.weekOf(Date.parse('2026-12-07T00:00:00+07:00')) === 1 && V.weekOf(Date.parse('2026-12-06T23:59:00+07:00')) === 0);

// new store
{
  const v = V.newVault(T0);
  check('a new store: empty, equal play money, every line at rank 0', v.seals.length === 0 && v.testBalance === V.TEST_BALANCE && Object.values(v.lineRank).every((x) => x === 0));
}

// Seals
{
  const v = V.newVault(T0);
  const d = V.addSeal(v, { line: 'shield', grade: 'D', roll: 9, timing: 'early' }, T0);
  const c6 = V.addSeal(v, { line: 'burn', grade: 'C', roll: 6, timing: 'late' }, T0);
  const c7 = V.addSeal(v, { line: 'burn', grade: 'C', roll: 7, timing: 'late' }, T0);
  check('Seal uses: D 30, C 45', typeof d !== 'string' && d.uses === 30 && typeof c7 !== 'string' && c7.uses === 45);
  check('D is bound; C trades only at roll 7+', typeof d !== 'string' && !V.sealTradable(d) && typeof c6 !== 'string' && !V.sealTradable(c6) && typeof c7 !== 'string' && V.sealTradable(c7));
  check('a Seal adds 2 line rank', v.lineRank.shield === 2 && v.lineRank.burn === 4);
  check('bad Seals are refused', V.addSeal(v, { line: 'nope' as never, grade: 'D', roll: 5, timing: 'early' }, T0) === 'bad seal' && V.addSeal(v, { line: 'hit', grade: 'C', roll: 11, timing: 'early' }, T0) === 'bad seal');
  for (let i = v.seals.length; i < V.STASH_MAX; i++) V.addSeal(v, { line: 'hit', grade: 'D', roll: 5, timing: 'early' }, T0);
  check('the stash stops at 30', V.addSeal(v, { line: 'hit', grade: 'D', roll: 5, timing: 'early' }, T0) === 'stash full' && v.seals.length === V.STASH_MAX);
  const id = (c7 as V.Seal).id;
  check('equip needs an owned hero', V.applyVaultOp(v, { op: 'equip', id, hero: 'sage' }, ['knight'], T0) === 'hero not owned');
  check('equip a C7 Seal on Knight', V.applyVaultOp(v, { op: 'equip', id, hero: 'knight' }, ['knight'], T0) === null && (c7 as V.Seal).on === 'knight');
  check('…and it binds (no longer tradable)', !V.sealTradable(c7 as V.Seal));
  check('one Seal per hero', V.applyVaultOp(v, { op: 'equip', id: (c6 as V.Seal).id, hero: 'knight' }, ['knight'], T0) === 'slot taken');
  check('unequip frees the slot', V.applyVaultOp(v, { op: 'unequip', id }, ['knight'], T0) === null && V.applyVaultOp(v, { op: 'equip', id: (c6 as V.Seal).id, hero: 'knight' }, ['knight'], T0) === null);
  check('a worn-out Seal is gone', V.wear(v, id, 45, T0) === null && !v.seals.some((s) => s.id === id));
}

// Kit and supplies
{
  const v = V.newVault(T0);
  const t1 = V.addKit(v, { tier: 1 }, T0) as V.Kit;
  const t2 = V.addKit(v, { tier: 2 }, T0) as V.Kit;
  check('Kit: T1 bound, T2 tradable, 20 uses', !V.kitTradable(t1) && V.kitTradable(t2) && t2.uses === 20);
  check('T3 needs a line; T1/T2 take none', V.addKit(v, { tier: 3 }, T0) === 'bad kit' && V.addKit(v, { tier: 1, line: 'hit' }, T0) === 'bad kit' && typeof V.addKit(v, { tier: 3, line: 'ice' }, T0) !== 'string');
  V.applyVaultOp(v, { op: 'equip', id: t2.id, hero: 'pyro' }, ['pyro'], T0);
  check('worn T2 Kit cannot be traded', !V.kitTradable(t2));
  check('2 uses per climb', V.wear(v, t2.id, 2, T0) === null && t2.uses === 18);
  check('supplies: add, use, none left', V.addSupply(v, 'ration', 2, T0) === null && V.useSupply(v, 'ration', T0) === null && V.useSupply(v, 'ration', T0) === null && V.useSupply(v, 'ration', T0) === 'no supply');
  check('supplies cap at 20', V.addSupply(v, 'spareHeart', 21, T0) === 'supplies full');
}

// Moonstone
{
  const v = V.newVault(T0);
  check('weekly Moonstone: F20 + F25 = 2, then the cap', V.grantMoonstone(v, 1, 'weekly', true, T0) === 1 && V.grantMoonstone(v, 1, 'weekly', true, T0) === 1 && V.grantMoonstone(v, 1, 'weekly', true, T0) === 0);
  check('…tradable once the market is open', v.moonstone.tradable === 2 && v.moonstone.bound === 0);
  check('first clears are bound and outside the cap', V.grantMoonstone(v, 1, 'firstClear', true, T0) === 1 && v.moonstone.bound === 1);
  check('a new week counts again', V.grantMoonstone(v, 2, 'weekly', true, T0 + 7 * 24 * H) === 2);
  const w = V.newVault(T0);
  V.grantMoonstone(w, 2, 'weekly', false, T0);
  check('before the market every piece is bound', w.moonstone.bound === 2 && w.moonstone.tradable === 0);
  check('spending takes bound pieces first', V.spendMoonstone(v, 2, T0) === null && v.moonstone.bound === 0 && v.moonstone.tradable === 3);
  check('cannot spend more than held', V.spendMoonstone(v, 4, T0) === 'not enough moonstone');
  check('test clock: weekly cap resets after 3.5 days at scale 2', V.grantMoonstone(w, 1, 'weekly', false, T0 + 84 * H, 2) === 1);
}

// run end: line rank and the Hero Book
{
  const v = V.newVault(T0);
  const r1 = V.onRunEnd(v, run('knight', 'shield', 10), true, T0);
  check('a 10-win run: +3 line rank, first Save kept', r1.rank === 3 && r1.saved && v.saves.knight?.wins === 10);
  const r2 = V.onRunEnd(v, run('knight', 'shield', 4), true, T0);
  check('a later run waits as pending', !r2.saved && v.saves.knight.wins === 10 && v.pending.knight?.wins === 4);
  check('keep it: the Save is replaced', V.applyVaultOp(v, { op: 'keepSave', hero: 'knight' }, ['knight'], T0) === null && v.saves.knight.wins === 4 && !v.pending.knight);
  V.onRunEnd(v, run('sage', 'time', 6, 'sage-ranked', 'ranked'), false, T0);
  check('a Ranked run with a hero not owned stays pending', !v.saves.sage && v.pending.sage?.wins === 6 && v.pending.sage.mode === 'ranked');
  check('…and cannot be kept until the hero is adopted', V.applyVaultOp(v, { op: 'keepSave', hero: 'sage' }, ['knight'], T0) === 'hero not owned' && V.applyVaultOp(v, { op: 'keepSave', hero: 'sage' }, ['knight', 'sage'], T0) === null);
  for (let i = 0; i < 5; i++) V.onRunEnd(v, run('pyro', 'burn', 0, 'p' + i), true, T0);
  check('only the first 5 runs of a day count for line rank', v.lineRank.burn === 2, `burn ${v.lineRank.burn}`);
  V.onRunEnd(v, run('pyro', 'burn', 0, 'next'), true, T0 + 24 * H);
  check('…the next day counts again', v.lineRank.burn === 3);
  v.lineRank.ice = 29;
  check('C unlocks at line rank 30', !V.cUnlocked(v, 'ice') && (V.onRunEnd(v, run('witch', 'ice', 0), true, T0 + 24 * H), V.cUnlocked(v, 'ice')));
  check('the view lists the C lines and weekly Moonstone left', V.vaultView(v, T0).cLines.includes('ice') && V.vaultView(v, T0).moonstone.weekLeft === 2);
}

// a run's Seal (owner 2026-12-03): straight into the stash while it has room, free, no daily cap
{
  const v = V.newVault(T0);
  const rnd: [number, number] = [0.65, 0.9]; // roll 7, late
  check('2 wins: no Seal', !V.onRunEnd(v, run('knight', 'shield', 2), true, T0, 1, rnd).offer && v.seals.length === 0);
  const r3 = V.onRunEnd(v, run('knight', 'shield', 3, 'k3'), true, T0, 1, rnd);
  const s = v.seals.find((x) => x.id === r3.offer?.kept);
  check('3 wins: a D Seal of the hero line goes straight into the stash (no tray, no claim)', !!s && s.grade === 'D' && s.line === 'shield' && s.roll === 7 && s.timing === 'late' && v.tray.length === 0);
  const r4 = V.onRunEnd(v, run('pyro', 'burn', 4, 'p4'), true, T0, 1, [0, 0.1]);
  check('a second one the same day: also kept (no daily cap, nothing paid)', !!r4.offer?.kept && v.seals.length === 2 && v.seals.every((x) => !x.paid));
  check('claiming costs nothing', V.claimCost(v, 'C').stardust === 0 && V.claimCost(v, 'D').crystal === 0);
  V.onRunEnd(v, run('knight', 'shield', 1, 'r1', 'ranked'), true, T0, 1, rnd);
  check('Casual runs are counted, Ranked ones not (the first-runs offer guarantee)', v.casualRuns === 3 && V.vaultView(v, T0).casualRuns === 3);
  check('an old store with a Save counts as past the guarantee, a new one as 0', V.loadVault({ saves: { knight: {} } }, T0).casualRuns === 3 && V.loadVault({}, T0).casualRuns === 0 && V.loadVault({ casualRuns: 1, saves: { knight: {} } }, T0).casualRuns === 1);
  const cur = V.newVault(T0);
  cur.saves.knight = { hero: 'knight', runId: 'x', build: build('knight'), wins: 1, losses: 3, mode: 'casual', at: T0 };
  delete cur.casualRuns;
  const fresh = V.newVault(T0);
  V.onRunEnd(fresh, run('knight', 'shield', 2, 'rk', 'ranked'), true, T0);
  check('a new account that plays Ranked first keeps the guarantee (0 Casual runs, though it now has a Save)', fresh.casualRuns === 0 && !!fresh.saves.knight && V.vaultView(fresh, T0).casualRuns === 0);
  check('…also a current-version store that never went through loadVault (view and the next run)', V.vaultView(cur, T0).casualRuns === 3 && (V.onRunEnd(cur, run('pyro', 'burn', 1, 'c1'), true, T0), cur.casualRuns === 4));
}

// Seal tray: only when the stash is full (30); taking an offer in is free and has no daily cap
{
  const fill = (v: V.Vault) => {
    while (v.seals.length < V.STASH_MAX) V.addSeal(v, { line: 'hit', grade: 'D', roll: 5, timing: 'early' }, T0);
  };
  const v = V.newVault(T0);
  fill(v);
  const rnd: [number, number] = [0.65, 0.9]; // roll 7, late
  const r3 = V.onRunEnd(v, run('knight', 'shield', 3, 'k3'), true, T0, 1, rnd);
  check('full stash: 3 wins → a D offer waits in the tray (roll 7, late, 24 h)', !r3.offer?.kept && r3.offer?.grade === 'D' && r3.offer.line === 'shield' && r3.offer.roll === 7 && r3.offer.timing === 'late' && r3.offer.exp === T0 + 24 * H && v.tray.length === 1);
  const r5 = V.onRunEnd(v, run('pyro', 'burn', 6, 'p6'), true, T0, 1, [0, 0.1]);
  check('5+ wins before line rank 30: still D (roll 1, early)', r5.offer?.grade === 'D' && r5.offer.roll === 1 && r5.offer.timing === 'early');
  v.lineRank.ice = V.LINE_RANK_C - 1;
  const rc = V.onRunEnd(v, run('witch', 'ice', 5, 'w5'), true, T0, 1, [0.999, 0.5]);
  check('5 wins once this run brings the line to rank 30: C (roll 10)', rc.offer?.grade === 'C' && rc.offer.roll === 10);
  check('a tutorial win does not count for the Seal', !V.onRunEnd(v, run('duelist', 'dodge', 3, 'tut'), true, T0, 1, rnd, 2).offer);
  const r4 = V.onRunEnd(v, run('duelist', 'dodge', 4, 'd4'), true, T0, 1, rnd);
  check('a full tray (3) sends the new offer to the mailbox; the tray keeps its 3', v.tray.length === 3 && v.tray.some((o) => o.id === r3.offer!.id) && r4.offer?.mailed === true && v.mail.length === 1 && v.mail[0].id === r4.offer.id);
  check('the view shows the tray and the mailbox, free to take in', V.vaultView(v, T0).tray.length === 3 && V.vaultView(v, T0).mail.length === 1 && V.vaultView(v, T0).claim.left && V.vaultView(v, T0).tray.every((o) => o.cost.stardust === 0 && o.cost.crystal === 0));
  check('mail cannot be claimed', V.claimSeal(v, r4.offer!.id, { stardust: 0, crystal: 0 }, T0) === 'no such offer');
  check('…nor taken while the tray is full', V.applyVaultOp(v, { op: 'takeMail', id: r4.offer!.id }, [], T0) === 'tray full');
  check('a claim needs room in the stash', V.claimSeal(v, rc.offer!.id, { stardust: 0, crystal: 0 }, T0) === 'stash full');
  v.seals.pop();
  const ok = V.claimSeal(v, rc.offer!.id, { stardust: 0, crystal: 0 }, T0);
  check('…with room: the C Seal is in the stash for nothing, the offer left the tray', typeof ok !== 'string' && ok.cost.stardust === 0 && ok.cost.crystal === 0 && ok.seal.grade === 'C' && ok.seal.roll === 10 && !v.tray.some((o) => o.id === rc.offer!.id));
  check('the claim freed a spot: take the mail into the tray (it keeps its 24 h)', V.applyVaultOp(v, { op: 'takeMail', id: r4.offer!.id }, [], T0) === null && v.mail.length === 0 && v.tray.at(-1)!.id === r4.offer!.id && v.tray.at(-1)!.exp === r4.offer!.exp);
  v.seals.pop();
  const again = V.claimSeal(v, r4.offer!.id, { stardust: 0, crystal: 0 }, T0);
  check('no daily cap: a second claim the same day works', typeof again !== 'string' && V.vaultView(v, T0).claim.left);
  check('an offer past 24 h is gone', V.claimSeal(v, r5.offer!.id, { stardust: 999, crystal: 9 }, T0 + 48 * H + 1) === 'no such offer' && V.vaultView(v, T0 + 48 * H + 1).tray.length === 0);
  const w = V.newVault(T0);
  fill(w);
  const o = V.onRunEnd(w, run('knight', 'shield', 3, 'x'), true, T0, 2, rnd).offer!;
  check('test clock: the tray lasts 12 h at scale 2', o.exp === T0 + 12 * H && V.vaultView(w, T0, 2).tray[0].cost.stardust === 0);
  // delete from the tray, then take a mail
  const x = V.newVault(T0);
  fill(x);
  const ids = [0, 1, 2, 3, 4].map((i) => V.onRunEnd(x, run('knight', 'shield', 3, 'm' + i), true, T0, 1, rnd).offer!);
  check('5 offers: 3 in the tray, 2 in the mailbox', x.tray.length === 3 && x.mail.length === 2 && !!ids[3].mailed && !!ids[4].mailed);
  check('delete an offer from the tray', V.applyVaultOp(x, { op: 'discard', id: ids[0].id }, [], T0) === null && x.tray.length === 2);
  check('delete a mail', V.applyVaultOp(x, { op: 'discard', id: ids[4].id }, [], T0) === null && x.mail.length === 1);
  check('take the other mail into the freed spot', V.applyVaultOp(x, { op: 'takeMail', id: ids[3].id }, [], T0) === null && x.tray.length === 3 && x.mail.length === 0);
  check('a deleted or unknown offer → error', V.applyVaultOp(x, { op: 'discard', id: ids[0].id }, [], T0) === 'no such offer' && V.applyVaultOp(x, { op: 'takeMail', id: 'zz' }, [], T0) === 'no such offer');
  for (let i = 0; i < V.MAIL_MAX + 2; i++) V.onRunEnd(x, run('knight', 'shield', 3, 'n' + i), true, T0 + i, 1, rnd);
  check(`the mailbox holds ${V.MAIL_MAX} (the oldest mail goes)`, x.mail.length === V.MAIL_MAX && x.mail[0].runId === 'n2');
  check('mail past its 24 h is gone', V.vaultView(x, T0 + 25 * H).mail.length === 0);
  check('no rnd (old callers): no offer', !V.onRunEnd(V.newVault(T0), run('knight', 'shield', 9), true, T0).offer);
}

// test balance and old saves
{
  const v = V.newVault(T0);
  check('play money moves, never below 0', V.moveTestBalance(v, -600, T0) === null && V.moveTestBalance(v, -600, T0) === 'not enough balance' && v.testBalance === 400);
  const old = V.loadVault({ v: 0, seals: [{ id: 's1' }], lineRank: { hit: 7 } }, T0);
  check('an older store loads with defaults filled', old.v === V.VAULT_V && old.lineRank.hit === 7 && old.lineRank.time === 0 && old.supplies.ration === 0 && old.seals.length === 1);
  check('a broken store loads empty', V.loadVault('junk', T0).seals.length === 0);
  check('bad ops are refused', V.applyVaultOp(v, { op: 'nope' } as never, [], T0) === 'bad op' && V.applyVaultOp(v, null as never, [], T0) === 'bad op');
}

// Crack and the Seal glow
{
  const v = V.newVault(T0);
  const c = V.addSeal(v, { line: 'burn', grade: 'C', roll: 8, timing: 'early' }, T0) as V.Seal;
  const d = V.addSeal(v, { line: 'burn', grade: 'D', roll: 8, timing: 'early' }, T0) as V.Seal;
  check('Crack: needs Moonstone', V.crackSeal(v, c.id, 0, { crystal: 10 }, () => 1, T0) === 'not enough moonstone');
  V.grantMoonstone(v, 10, 'firstClear', false, T0);
  check('Crack: only C Seals', V.crackSeal(v, d.id, 0, { crystal: 10 }, () => 1, T0) === 'only C Seals of roll 3+ crack');
  check('Crack: needs crystal (3 at roll 8)', V.crackSeal(v, c.id, 0, { crystal: 2 }, () => 1, T0) === 'not enough crystal');
  const fail = V.crackSeal(v, c.id, 0.99, { crystal: 10 }, () => 1, T0);
  check('Crack: a failed step keeps the roll, costs 1 Moonstone, the next step costs 2', typeof fail !== 'string' && !fail.ok && fail.to === 8 && fail.cost.moonstone === 1 && V.crackCost(c).moonstone === 2 && v.moonstone.bound === 9);
  const win = V.crackSeal(v, c.id, 0, { crystal: 10 }, () => 7, T0);
  check('Crack: a success adds 1 roll and resets the doubling', typeof win !== 'string' && win.ok && c.roll === 9 && V.crackCost(c).moonstone === 1 && v.moonstone.bound === 7);
  const ten = V.crackSeal(v, c.id, 0, { crystal: 10 }, () => 42, T0);
  check('Crack: roll 10 is Bright with a serial', typeof ten !== 'string' && ten.ok && c.roll === 10 && c.bright === 42 && ten.bright === 42);
  check('Crack: a cracked C Seal is tradable', V.sealTradable({ ...c, bound: false }));
  check('Crack: no step past 10', V.crackSeal(v, c.id, 0, { crystal: 10 }, () => 1, T0) === 'already roll 10');
  check('Glow: costs 2 Moonstone once', V.glowSeal(v, c.id, T0) === null && c.glow === true && v.moonstone.bound === 4 && V.glowSeal(v, c.id, T0) === 'already glowing');
  check('the odds are shown for every step', [3, 4, 5, 6, 7, 8, 9].every((r) => V.CRACK_ODDS[r] > 0 && V.CRACK_ODDS[r] < 1));
}

// Overtime
check('Overtime: C7 = 1.2 h, roll scales it, D works at 60%', V.overtimeHours({ grade: 'C', roll: 7 }) === 1.2 && V.overtimeHours({ grade: 'C', roll: 10 }) === 1.7 && V.overtimeHours({ grade: 'D', roll: 7 }) === 0.7);
// merge 3→1 and dissolve
{
  const v = V.newVault(T0);
  const a = V.addSeal(v, { line: 'ice', grade: 'C', roll: 6, timing: 'late' }, T0) as V.Seal;
  const b = V.addSeal(v, { line: 'ice', grade: 'D', roll: 9, timing: 'early' }, T0) as V.Seal;
  const c = V.addSeal(v, { line: 'ice', grade: 'C', roll: 4, timing: 'early' }, T0) as V.Seal;
  const other = V.addSeal(v, { line: 'burn', grade: 'C', roll: 4, timing: 'early' }, T0) as V.Seal;
  check('merge: needs 3 Seals of one line', V.mergeSeals(v, [a.id, b.id, other.id], { crystal: 5 }, T0) === 'Seals of one line only');
  check('merge: needs crystal', V.mergeSeals(v, [a.id, b.id, c.id], { crystal: 0 }, T0) === 'not enough crystal');
  const m = V.mergeSeals(v, [a.id, b.id, c.id], { crystal: 5 }, T0);
  check('merge: a C Seal at the best C roll +1, the 3 are gone', typeof m !== 'string' && m.grade === 'C' && m.roll === 7 && m.timing === 'late' && !v.seals.some((s) => [a.id, b.id, c.id].includes(s.id)) && v.seals.length === 2);
  const hi = [9, 9, 8].map((r) => V.addSeal(v, { line: 'wind', grade: 'C', roll: r, timing: 'early' }, T0) as V.Seal);
  const m9 = V.mergeSeals(v, hi.map((s) => s.id), { crystal: 5 }, T0);
  check('merge: never above 9 (roll 10 comes only from Crack)', typeof m9 !== 'string' && m9.roll === 9);
  const paid = { ...(V.addSeal(v, { line: 'heal', grade: 'C', roll: 5, timing: 'early' }, T0) as V.Seal) };
  v.seals.find((s) => s.id === paid.id)!.paid = 150;
  check('dissolve: gives back half the stardust paid', V.dissolveSeal(v, paid.id, T0) === 75 && !v.seals.some((s) => s.id === paid.id));
  check('dissolve: a free Seal gives nothing back', V.dissolveSeal(v, other.id, T0) === 0);
  const tens = [10, 5, 4].map((r) => V.addSeal(v, { line: 'time', grade: 'C', roll: r, timing: 'early' }, T0) as V.Seal);
  check('merge: a roll-10 Seal does not merge', V.mergeSeals(v, tens.map((s) => s.id), { crystal: 5 }, T0) === 'a roll-10 Seal does not merge');
}

if (fails) {
  console.error(`vault check: ${fails} failed`);
  process.exit(1);
}
console.log('all vault checks passed');
