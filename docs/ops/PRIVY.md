# Privy: the email / Google wallet (chain mode)

The on-chain game offers two owner wallets on its wallet screen: Phantom and **Email or Google**, a Solana wallet that
Privy makes for a login. Code: `src/web/features/chain/privyWallet.ts` (Privy's plain client `@privy-io/js-sdk-core`,
no React), loaded only when a player picks it.

Status (2026-12-17, branch `feat/frictionless-onboarding-privy`): a dev Privy app's id is in `chain.json`. Tested on
devnet from `http://localhost:18173`: email login, the setup, the 7-day key approval on the game's own approval card,
and the silent reconnect after a reload. Google login: own Google OAuth client set in the dashboard, not tested yet.
Without a `privyAppId` the button shows "not set up on this site yet" and is off.

## What the owner sets up (Privy dashboard, https://dashboard.privy.io)

1. **Create an app** (one per environment is cleaner: dev / staging / prod). Copy its **App ID** (public, not a
   secret). The App Secret is not used by the game: never put it in the client or the repo.
2. **Login methods:** turn on **Email** (one-time code) and **Google**. Nothing else is used.
3. **Embedded wallets → Solana:** on. Wallet creation: "on login for users without wallets" or manual; the game makes
   the wallet itself on first login if there is none (`createSolanaWallet`). Leave Ethereum off.
4. **Allowed domains (App settings → Domains):** every origin that serves `/play`, for example
   `https://playmochimoon.com`, the staging origin, and for local work `http://localhost:5173` (Vite) and the port
   you use. Privy's wallet iframe refuses any other origin.
5. **Google OAuth redirect URLs:** the same origins with the path `/play/` (the game sends the player back to the page
   it left; it finishes the login from the `privy_oauth_code` / `privy_oauth_state` query).
6. **Wallet confirmation prompts:** none needed in the dashboard. The game shows its own approval screen before every
   signing (`onboardUi.ts confirmOwner`); the wallet signs without sending (`signTransaction`), and the game sends.
7. Put the App ID in `src/web/public/chain.json` (and the network's own copy on each deploy):
   ```json
   { "privyAppId": "<the App ID>" }
   ```

## What to check once the app exists (needs devnet, not done yet)

- Email login → a Solana address appears; reload → logged in again with no code.
- Google login → back on `/play/` and connected.
- The setup: one approval screen in the game, then the Solana setup and the TEE game-key approval go through (the
  TEE part is signed in advance; if its blockhash has expired by then, a second approval for the game key only).
- 7-day key renewal (one approval), log out (the wallet disconnects; Privy's session ends).

## Security notes

- The wallet's private key never reaches the game's page: it stays in Privy's iframe on Privy's origin.
- Privy's SDK keeps its **session tokens** (not wallet keys) in localStorage so a returning player stays logged in.
  The game's own key (the 7-day game key) is a non-extractable WebCrypto key in IndexedDB (`gameKey.ts`).
- The game key is accepted by the program's play instructions only, for at most 7 days (revocable); setup,
  name, logout and anything that moves SOL need the owner wallet. The program checks every signer.
