# Sponsored test SOL (devnet)

Testers got stuck at the public faucet, so our server pays every new player's setup until the sponsor wallet is empty:
the wallet is filled up to 0.18 devnet SOL (the full setup needs 0.176) while the player reads the first screens, and
the faucet step never shows. Anything that goes wrong shows the faucet panel as before.

Code: `src/server/routes/sponsor.ts`, `src/web/features/chain/sponsor.ts`, `onboardUi.ts`; test `tests/sponsor-check.ts`.

## Set it up (the owner, in Railway → Variables; staging and live each on their own)

1. Make a wallet used for nothing else: `solana-keygen new -o sponsor.json`. Never commit it or paste it in a chat.
2. Send it devnet SOL (10 SOL pays for about 55 players).
3. `SPONSOR_KEY` = the content of `sponsor.json`. Optional: `SPONSOR_DAILY` = the most wallets a day.
4. `/admin` → Sponsor shows the wallet, what is left, every grant, and an on / off button that needs no deploy.

## Rules

- One grant per wallet, ever (a later season's setup is the player's own); the server decides the amount. A grant is saved in `data/sponsor.json` (wallet
  address, time, amount, signature) before it is sent, so a retry or restart never pays twice.
- Devnet only: the network's genesis hash is checked. **Never use this for mainnet:** anyone can make many
  wallets, and the SOL can be moved out. On mainnet the program itself would have to take a sponsor and pay it back.
- At most 60 wallets a day per internet connection. Someone with many connections can still use the SOL up: watch
  `/admin`, set `SPONSOR_DAILY`, or turn it off.
