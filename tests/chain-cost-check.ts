// What a wallet's on-chain setup costs (src/web/features/chain/setupCost.ts): the client prices every setup step from
// these before the first wallet popup and refuses a step the wallet can't pay (nothing sent, no fee). Part of npm test.
// Rent rates: lamports per byte from getMinimumBalanceForRentExemption(0) / 128, read 2026-12-04:
// mainnet 650,240 / 128 = 5,080; devnet 329,600 / 128 = 2,575.
import * as SC from '../src/web/features/chain/setupCost';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const MAIN = 5080, DEV = 2575;
const sum = (c: SC.SetupCost, f: (l: SC.CostLine) => boolean) => c.lines.filter(f).reduce((s, l) => s + l.lamports, 0);

// ---------- the formulas, against the clusters' own answers ----------
check('rent = (bytes + 128) × rate: mainnet 6,360 B = 32,959,040 and 10,240 B = 52,669,440 (RPC answers)', SC.rentOf(MAIN, 6360) === 32_959_040 && SC.rentOf(MAIN, 10_240) === 52_669_440);
check('rent: devnet 6,360 B = 16,706,600 (RPC answer)', SC.rentOf(DEV, 6360) === 16_706_600);
check('delegation metadata bytes: Player 107, Profile 100, Tower 98, slice 105', [SC.dlpMetadata('player'), SC.dlpMetadata('profile'), SC.dlpMetadata('tower'), SC.dlpMetadata('slice')].join() === '107,100,98,105');
check('TEE permission prefund: 2 members 6,208, none 4,096 (= program test)', SC.permissionPrefund(2) === 6208 && SC.permissionPrefund(0) === 4096);

// ---------- a new wallet (TEE, mainnet): season account + secret + town + Tower, game key, 2 transactions ----------
const make: SC.Acct[] = ['player', 'secret', 'profile', 'tower'];
const fresh = SC.setupCost({ rate: MAIN, make, delegate: make, topUp: SC.SESSION_TOP_UP, txs: 2 });
// rent 62,463,680 + delegation records 9,245,600 + privacy 22,720 + game key 10,000,000 + fees 10,000
check('new wallet: 83,286,320 lamports leave the wallet (0.0833 SOL)', fresh.total === 83_286_320, `${fresh.total}`);
check('new wallet: it must hold the Player\'s delegation buffer on top (34,787,840), back in the same transaction', fresh.need === fresh.total + 34_787_840, `${fresh.need}`);
check('new wallet: 40,751,760 come back at season end (season account + secret: rent + delegation records)', sum(fresh, (l) => l.back === 'season end') === 40_751_760, `${sum(fresh, (l) => l.back === 'season end')}`);
check('new wallet: the game key\'s 0.01 SOL comes back on logout', sum(fresh, (l) => l.back === 'logout') === 10_000_000);
check('new wallet: no Tower fight storage at setup', !fresh.lines.some((l) => l.what.includes('fight storage')));

// ---------- the Tower's fight storage, before the first counted climb ----------
const slices = SC.setupCost({ rate: MAIN, make: ['slice', 'slice', 'slice'], delegate: ['slice', 'slice', 'slice'], topUp: 0, txs: 2 });
check('fight storage: 144,878,488 lamports (0.1449 SOL), kept for good', slices.total === 144_878_488 && sum(slices, (l) => l.back === 'kept') === 3 * (45_963_840 + 1_137_920 + 1_183_640), `${slices.total}`);
check('fight storage: needs one slice\'s buffer on top', slices.need === slices.total + 45_963_840);
// a retry after the slices were made (not delegated yet): delegation only
const retry = SC.setupCost({ rate: MAIN, make: [], delegate: ['slice', 'slice'], topUp: 0, txs: 1 });
check('fight storage retry: only what is missing is paid (2 delegations: no rent, no privacy prefund)', retry.total === 2 * (1_137_920 + 1_183_640) + 5000, `${retry.total}`);

// ---------- before / after (the same wallet, everything made at setup as before) ----------
const before = SC.setupCost({ rate: MAIN, make: [...make, 'slice', 'slice', 'slice'], delegate: [...make, 'slice', 'slice', 'slice'], topUp: SC.SESSION_TOP_UP, txs: 4 });
check('before: setup took 228,164,808 lamports (0.2282 SOL)', before.total === 228_164_808, `${before.total}`);
check('setup + first counted climb = the old setup (same accounts and fees, the storage paid later or never)', fresh.total + slices.total === before.total, `${fresh.total + slices.total} vs ${before.total}`);

// ---------- a returning wallet: a new season, last season's accounts closed in the same approval ----------
const back = 34_787_840 + 1_300_480 + 6208; // an ended season's two accounts: their rent + at most the prefund left
const ret = SC.setupCost({ rate: MAIN, make: ['player', 'secret'], delegate: ['player', 'secret'], topUp: 0, txs: 1, refund: back });
check('returning wallet: the new season costs what the old one gives back, less its delegation records and fees', ret.total === 1_137_920 * 2 + 1_193_800 * 2 + 6208 + 4096 + 5000 - 6208, `${ret.total}`);
check('a refund larger than the cost never asks for less than nothing', SC.setupCost({ rate: MAIN, make: [], delegate: [], topUp: 0, txs: 1, refund: 10 ** 9 }).need === 0);

// ---------- the message ----------
const t = SC.costText(fresh, 20_000_000);
check('the "not enough SOL" message shows what is needed, what the wallet has and the parts', t.startsWith('needs 0.1181 SOL, has 0.0200') && t.includes('season account: 0.0348 (back at season end)') && t.includes('game key (this browser): 0.0100 (back on logout)'), t.slice(0, 160));

if (fails) {
  console.error(`chain cost: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('chain cost: setup prices, refunds and the funding message behave');
