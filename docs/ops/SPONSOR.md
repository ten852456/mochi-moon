# Sponsored test SOL (devnet)

Testers got stuck at the public faucet, so our server can pay a new player's setup instead. A player who opens
`/play?chain=1&sponsor=<code>` is filled up to 0.18 devnet SOL (the full setup needs 0.176) while they read the first
screens, and never sees the faucet step. Anything that goes wrong shows the faucet panel as before.

Code: `src/server/routes/sponsor.ts`, `src/web/features/chain/sponsor.ts`, `onboardUi.ts`; test `tests/sponsor-check.ts`.

## Set it up (the owner, in Railway → Variables; staging and live each on their own)

1. Make a wallet used for nothing else: `solana-keygen new -o sponsor.json`. Never commit it or paste it in a chat.
2. Send it devnet SOL (10 SOL pays for about 55 players).
3. `SPONSOR_KEY` = the content of `sponsor.json`. `SPONSOR_CODES` = `code:max wallets`, comma separated, for example
   `survey-x7k2:60`. `SPONSOR_DAILY` = wallets a day over all codes (default 60).
4. `/admin` → Sponsor shows the wallet, what is left, every grant, and an on / off button that needs no deploy.

## Rules

- One grant per wallet, ever (a later season's setup is the player's own); the server decides the amount. A grant is saved in `data/sponsor.json` (wallet
  address, code, time, amount, signature) before it is sent, so a retry or restart never pays twice.
- Devnet only: the network's genesis hash is checked. **Never use this for mainnet:** anyone with a code can make many
  wallets, and the SOL can be moved out. On mainnet the program itself would have to take a sponsor and pay it back.
- A code is not a secret for long: keep `max` near the number of people invited, and put it only in the link they get.
