// What a wallet's on-chain setup costs (src/web/features/chain/setupCost.ts): the client prices every setup step from
// these before the first wallet popup and refuses a step the wallet can't pay (nothing sent, no fee). Part of npm test.
// Rent rates: lamports per byte from getMinimumBalanceForRentExemption(0) / 128: devnet 329,600 / 128 = 2,575 (read
// again 2026-12-15); mainnet 650,240 / 128 = 5,080 (2026-12-04). The MagicBlock delegation deposit is NOT at the live
// rate: 6,960 lamports per byte (DLP_RATE).
//
// The devnet numbers below are balance changes measured transaction by transaction on 2026-12-15 (fresh wallet
// 5W4nX7V3…, program CVDW5q…, season 6): the formulas must give them to the lamport. The totals with the season account
// or the Builds in them (layout 9, 2026-12-23) come from the same formulas; the local cost-e2e.mts checks the rent part
// against real balances, devnet has not run them yet.
import * as SC from '../src/web/features/chain/setupCost';

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✔' : '✘'} ${name} ${info}`);
};
const MAIN = 5080, DEV = 2575;
const sum = (c: SC.SetupCost, f: (l: SC.CostLine) => boolean) => c.lines.filter(f).reduce((s, l) => s + l.lamports, 0);

// ---------- the formulas ----------
check('rent = (bytes + 128) × rate: mainnet 6,360 B = 32,959,040 and 10,240 B = 52,669,440 (RPC answers)', SC.rentOf(MAIN, 6360) === 32_959_040 && SC.rentOf(MAIN, 10_240) === 52_669_440);
check('rent: devnet 6,360 B = 16,706,600 (RPC answer)', SC.rentOf(DEV, 6360) === 16_706_600);
check('delegation metadata bytes: Player 107, Profile 100, Tower 98, slice 105', [SC.dlpMetadata('player'), SC.dlpMetadata('profile'), SC.dlpMetadata('tower'), SC.dlpMetadata('slice')].join() === '107,100,98,105');
check('TEE permission prefund: 2 members 6,208, none 4,096 (= program test)', SC.permissionPrefund(2) === 6208 && SC.permissionPrefund(0) === 4096);
check('the delegation deposit is priced at 6,960 lamports per byte, whatever the cluster rent', SC.DLP_RATE === 6960);
check('name accounts: PlayerName 86 B + NameClaim 40 B', SC.SIZES.pname === 86 && SC.SIZES.nameClaim === 40);

// ---------- devnet, measured: each setup transaction to the lamport ----------
const tx1 = SC.setupCost({ rate: DEV, make: ['player', 'secret', 'builds', 'profile'], delegate: ['player', 'secret', 'builds', 'profile'], topUp: SC.SESSION_TOP_UP, txs: 1 });
check('devnet setup tx 1 (season account, secret, Builds, town, 4 delegations, the old 0.01 key top-up): 53,325,848 (layout 9: Player 7,816 B, Builds 1,848 B)', tx1.total === 53_325_848, `${tx1.total}`);
const tx2 = SC.setupCost({ rate: DEV, make: ['tower'], delegate: ['tower'], topUp: 0, txs: 1 });
check('devnet setup tx 2 (Tower + delegation): 12,928,208', tx2.total === 12_928_208, `${tx2.total}`);
const nm = SC.setupCost({ rate: DEV, make: ['name'], delegate: [], topUp: 0, txs: 1 });
check('devnet name claim: 988,650 (no TEE privacy, never delegated)', nm.total === 988_650 && !nm.lines.some((l) => l.what.includes('TEE')), `${nm.total}`);
const st1 = SC.setupCost({ rate: DEV, make: ['slice', 'slice', 'slice'], delegate: ['slice'], topUp: 0, txs: 1 });
const st2 = SC.setupCost({ rate: DEV, make: [], delegate: ['slice', 'slice'], topUp: 0, txs: 1 });
check('devnet Tower storage: 73,093,808 + 6,366,440', st1.total === 73_093_808 && st2.total === 6_366_440, `${st1.total} + ${st2.total}`);
const deposits = sum(SC.setupCost({ rate: DEV, make: [], delegate: ['player', 'secret', 'profile', 'tower'], topUp: 0, txs: 0 }), (l) => l.what.includes('deposit'));
check('devnet: 4 delegation deposits = 12,667,200 (measured)', deposits === 12_667_200, `${deposits}`);

// ---------- the new one-time setup (TEE, devnet, no game-key top-up) ----------
const base: SC.Acct[] = ['player', 'secret', 'builds', 'profile', 'tower'];
const onboard = SC.setupCost({ rate: DEV, make: [...base, 'name'], delegate: base, topUp: 0, txs: 3 });
check('devnet one-time setup (accounts + Tower + name, 3 transactions, 1 approval): 57,242,706 (0.0572 SOL)', onboard.total === 57_242_706, `${onboard.total}`);
check('it must hold the season account\'s delegation buffer on top (20,455,800), back in the same transaction', onboard.need === onboard.total + 20_455_800, `${onboard.need}`);
check('the game key gets nothing in TEE mode', !onboard.lines.some((l) => l.back === 'logout'));
const full = SC.setupCost({ rate: DEV, make: [...base, 'name', 'slice', 'slice', 'slice', 'gear'], delegate: [...base, 'slice', 'slice', 'slice', 'gear'], topUp: 0, txs: 5 });
check('devnet full setup (+ Tower fight storage and equipment, 5 transactions, still 1 approval): 142,592,490 (0.1426 SOL)', full.total === 142_592_490, `${full.total}`);
check('the funding guidance holds: 0.1 SOL covers the setup, 0.2 SOL the full setup', onboard.need < 0.1e9 && full.need < 0.2e9 && full.need > 0.1e9, `${SC.sol(onboard.need)} / ${SC.sol(full.need)}`);
check('the season account and secret rent come back at season end; the deposits are spent', sum(onboard, (l) => l.back === 'season end') === SC.rentOf(DEV, 7816) + SC.rentOf(DEV, 128) + SC.rentOf(DEV, 1848) && sum(onboard, (l) => l.what.includes('deposit')) === 12_667_200 + 459 * 6960);

// ---------- mainnet (rent 5,080; deposit rate the same) ----------
const mfresh = SC.setupCost({ rate: MAIN, make: base, delegate: base, topUp: 0, txs: 2 });
check('mainnet new wallet (no name, no key top-up): 95,512,416 lamports (0.0955 SOL)', mfresh.total === 95_512_416, `${mfresh.total}`);

// ---------- a returning wallet: a new season, last season's accounts closed in the same approval ----------
const back = SC.rentOf(MAIN, 7816) + SC.rentOf(MAIN, 128) + SC.rentOf(MAIN, 1848) + 6208;
const ret = SC.setupCost({ rate: MAIN, make: ['player', 'secret', 'builds'], delegate: ['player', 'secret', 'builds'], topUp: 0, txs: 1, refund: back });
check('returning wallet: the new season costs what the old one gives back, less its deposits and fees', ret.total === 459 * 6960 * 3 + 6208 + 4096 * 2 + 5000 - 6208, `${ret.total}`);
check('a refund larger than the cost never asks for less than nothing', SC.setupCost({ rate: MAIN, make: [], delegate: [], topUp: 0, txs: 1, refund: 10 ** 9 }).need === 0);

// ---------- the message ----------
const t = SC.costText(onboard, 20_000_000);
check('the "not enough SOL" message shows what is needed, what the wallet has and the parts', t.startsWith(`needs ${SC.sol(onboard.need)} SOL, has 0.0200`) && t.includes('season account: 0.0205 (back at season end)') && t.includes('name: 0.0010'), t.slice(0, 160));

if (fails) {
  console.error(`chain cost: ${fails} check(s) failed`);
  process.exit(1);
}
console.log('chain cost: setup prices, refunds and the funding message behave');
