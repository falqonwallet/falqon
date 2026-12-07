#!/usr/bin/env bash
# Falcon-authorized swap prototype test: a throwaway local validator cloning Jupiter, PumpSwap, the FALQ mint and the
# FALQ/SOL pool from mainnet, a fresh deploy of the vault program, then tests/localnet-swap.ts.
# Needs FALQON_MAINNET_RPC_URL (from .dev.vars) and network access for the Jupiter build API.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.dev.vars; set +a
work="$(mktemp -d)"
trap 'kill "${validator:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT
# SWAP_SO + SWAP_DOMAIN test an exact prebuilt binary (e.g. the reproducible release); otherwise build for devnet.
if [[ -n "${SWAP_SO:-}" ]]; then
  domain="${SWAP_DOMAIN:?SWAP_DOMAIN required with SWAP_SO}"
  mkdir -p "$work/build" && cp "$SWAP_SO" "$work/build/falqon_vault.so"
else
  domain="$(tr -d '[:space:]' < .local-config/devnet/domain)"
  FALQON_DEPLOYMENT_DOMAIN="$domain" cargo build-sbf --manifest-path programs/falqon-vault/Cargo.toml \
    --tools-version v1.56 --arch v3 --sbf-out-dir "$work/build" >/dev/null
fi
clones=(Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf
  CSMnxon8fnnMfE28ZLiUyeRPkwBb4xVurmktWwiNn5DD ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw
  cKXoykhgMURNG38ab3bMYhH9cWdrr4E4t5TCu5CrWk2 HqBmrP4gzpbwq9qeabWP48C1nctG6iFxowaUmtgoh6dK
  76pv1B1ZhszrVCdTJtVxG6FLw4QHAQui1chChCvf3gaD 5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx
  6rVkF4HSgy1jrnC3HogfRgPHrq4CtLg5f11URpsC4i9D GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR)
args=(); for a in "${clones[@]}"; do args+=(--maybe-clone "$a"); done
solana-keygen new --no-bip39-passphrase --silent -o "$work/program.json"
solana-keygen new --no-bip39-passphrase --silent -o "$work/payer.json"
solana-test-validator --reset --quiet --ledger "$work/ledger" --bind-address 127.0.0.1 --url "$FALQON_MAINNET_RPC_URL" \
  --deactivate-feature LoaderV4WasAbandoned11111111111111111111111 \
  --clone-upgradeable-program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 \
  --clone-upgradeable-program pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA "${args[@]}" \
  --mint "$(solana-keygen pubkey "$work/payer.json")" >/dev/null 2>&1 &
validator=$!
for _ in $(seq 1 150); do solana cluster-version --url http://127.0.0.1:8899 >/dev/null 2>&1 && break; sleep 1; done
solana program deploy --url http://127.0.0.1:8899 --keypair "$work/payer.json" --program-id "$work/program.json" \
  "$work/build/falqon_vault.so" >/dev/null
SWAP_PROGRAM_ID="$(solana-keygen pubkey "$work/program.json")" SWAP_DOMAIN="$domain" node tests/localnet-swap.ts
