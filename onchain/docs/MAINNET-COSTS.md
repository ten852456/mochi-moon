# Mainnet costs: prices checked 2026-12-10, estimates, and a plan to cut them

Research only: nothing here is deployed or decided. The estimates are worked out from account sizes and the published
fee rules, not measured on mainnet. Re-measure with one devnet run (devnet rent now equals mainnet) before quoting.

## 1. Prices (checked 2026-12-10)

| Item | Price | Source |
|---|---|---|
| Account rent | **2,575 lamports per byte** + 128-byte overhead (read live: `getMinimumBalanceForRentExemption` on api.mainnet-beta.solana.com; 0 bytes = 329,600, 1,568 B = 4,367,200). FACTS had 5,080 on 2026-12-04: rent halved | mainnet RPC |
| Transaction inside a MagicBlock ER, the private (TEE) ER included | 0 ("Custom PER logic uses standard ER pricing") | [pricing](https://docs.magicblock.gg/pages/overview/additional-information/pricing) |
| Session fee | 0.003 SOL per delegated account, at undelegation, taken from the ~0.0028–0.0033 SOL deposit paid at delegation (leftover, usually none, goes back to the rent payer) | [fees and commits](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/introduction/fees-and-commit-economics) |
| Commit fee | first commit free, then 0.001 SOL per commit; without a delegated fee payer the 11th commit fails; with one, commits 1–25 free, then 0.001 SOL per committed account | same |
| Ephemeral account (exists only on the ER) | (bytes + 60) × 32 lamports, refundable | same |
| VRF | free on the ER queue (`DEFAULT_EPHEMERAL_QUEUE`, which `mochi-game` uses); 0.0005–0.0008 SOL per request on Solana | [VRF pricing](https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/introduction/pricing) |
| Solana transaction | 5,000 lamports per signature; recent priority fees 0 | mainnet RPC |
| Rebates | exist for high-volume apps, no published rate | [Solana Compass, validator v1.0](https://solanacompass.com/news/magicblock-releases-validator-v10-for-ephemeral-rollups-on-solana-with-new-session-and-commit-fees) |
| SOL price | not confirmed (sources from $75 to $245); USD below at **$100 / SOL**, scale it | |

## 2. Estimated costs with today's program

**Team, deploy:** program rent for 1,341,312 B = **3.45 SOL locked** while the program exists; the upload buffer holds
another 3.45 SOL until the deploy ends (hold ~6.9); ~1,300 write transactions ≈ 0.007 SOL. Every upgrade holds a
3.45 SOL buffer for its duration, plus rent for any growth.
**Team, per season:** a few tenths of a SOL (season accounts, ranking, monument, Tower board, pool and market shards:
rent plus a 0.003 session fee each when undelegated; operator transactions).

**Player** (delegated per wallet: Player + RunSecret each season; Profile, Tower and 3 Tower slices for good):

| When | Pays | Back | Gone or locked |
|---|---|---|---|
| First start (season accounts 0.0175, town + Tower 0.0142, 4 deposits ~0.012, delegation records ~0.004, browser key 0.01, name ~0.003) | ~0.061 SOL (FACTS at old rent: 0.0817) | 0.0175 after the season, 0.01 on logout, records at undelegation | ~0.025, of it 0.006 MagicBlock session fees per season |
| First counted Tower climb (3 × 8,920 B slices + 3 deposits) | ~0.081 SOL (old: 0.1449) | none | all |
| Each later season | ~0.025 | ~0.019 | ~0.006 session fees |

## 3. Plan to cut costs

🔒 = changes the on-chain program: deferred with the other on-chain work, needs JJ's review. None changes game rules.

Deploy (team):
1. Smaller program: `opt-level = "z"`, `lto = "fat"`, `codegen-units = 1`, strip; build without test features
   (`test_grant`, `local`). Every 100 KB saved = 0.26 SOL rent.
2. Deploy at the exact length; extend only when an upgrade grows it.
3. After every deploy: `solana program show --buffers`, close leftovers (a failed upload keeps ~3.45 SOL).
4. Fewer, batched upgrades (each holds a 3.45 SOL buffer).

Play (player), biggest first:
1. 🔒 Tower fight slices as ER-only ephemeral accounts (they never need Solana): ~0.081 → ~0.001 SOL.
2. 🔒 RunSecret as an ephemeral account: one session fee less per season (~0.003).
3. 🔒 Player account kept delegated across seasons, reset on the ER: per-season cost ~0, fewer approvals.
4. Browser key deposit 0.01 → what its few Solana transactions need (~0.002); measure first.
5. Keep one commit per account per season (stays free, no fee payer needed).
6. Team: bigger pool shards = fewer session fees per season.

With 1–3: a new player ~0.03 SOL to start, ~0.001 for the Tower, ~0 per season.
Option for the owner: a team sponsor wallet pays new players' setup (~$3 each with the cuts, mostly refundable rent;
the refunds would have to go back to the team: 🔒).

## 4. Still unknown

- How long MagicBlock keeps never-committed delegated state (Profile and Tower stay delegated with no end), and
  whether a player can ever take them back. Ask MagicBlock.
- Whether ephemeral accounts work in the private (TEE) ER with ephemeral-rollups-sdk 0.16.2: test locally before
  relying on cuts 1–2.
- The SOL price, and whether the 0.003 session fee changes again (it rose with validator v1.0, October 2026).
- Exact deposit and record sizes (MagicBlock's docs still compute with the old 6,960 rate): one devnet run.
