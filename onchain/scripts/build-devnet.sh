#!/usr/bin/env bash
# Build (and optionally deploy) mochi-game as SBPFv3 for any program id, from WSL / Linux.
#
# Why SBPFv3: devnet activated SIMD-0500 ("Disable deployment of SBPF v0, v1 and v2 programs") at epoch 1224
# (2026-12). Programs deployed before keep running, but every new deploy AND every upgrade must be SBPFv3.
# `anchor build` (Anchor 1.0.2) pins platform-tools v1.52, which cannot build v3, so this calls the Agave 4.x
# cargo-build-sbf (platform-tools v1.57) directly; with no IDL that is the same build.
#
#   onchain/scripts/build-devnet.sh <program-keypair.json> [deploy <payer-keypair.json>]
# Needs: Agave 4.x CLI on PATH (cargo-build-sbf 4.5+), Rust, node (for retarget.mjs), a C compiler.
# Works on a copy in ~/mochi-build (fast disk, and the repo keeps its program id).
set -euo pipefail
PK=${1:?program keypair}
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$(cd "$HERE/.." && pwd)
B="$HOME/mochi-build/onchain"
ID=$(solana-keygen pubkey "$PK")
mkdir -p "$B"
rm -rf "$B/programs" "$B/engine"
tar -C "$SRC" --exclude=./target --exclude='*/node_modules' --exclude='./engine/diff/*.txt' -cf - . | tar -C "$B" -xf -
node "$HERE/retarget.mjs" "$B" "$ID"
cd "$B"
cargo test -q -p mochi-game
cargo-build-sbf --manifest-path programs/mochi-game/Cargo.toml --arch v3 --sbf-out-dir target/deploy-v3
SO=target/deploy-v3/mochi_game.so
echo "built $SO ($(stat -c %s "$SO") bytes, e_flags $(od -A n -t u4 -j 48 -N 4 "$SO" | tr -d ' ') = SBPFv3)"
if [ "${2:-}" = deploy ]; then
  PAYER=${3:?payer keypair}
  solana program deploy "$SO" --program-id "$PK" -u devnet --keypair "$PAYER" --with-compute-unit-price 10000
  solana program show "$ID" -u devnet
fi
